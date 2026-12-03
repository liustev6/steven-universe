"""The relay (model-provider.md MP2–MP8): what reaches the upstream, what comes back, and every refusal
in its connection's own protocol."""

from __future__ import annotations

import asyncio
import json
import logging

import httpx
import pytest
from service_auth.fastapi_auth import ServiceAuth
from service_auth.verifier import JWKSCache, TokenVerifier

from app.api import create_app
from app.connections import Connection
from app.openai.login import ChatGPTLogin
from tests.conftest import (ACCESS_TOKEN, ISSUER, NEW_ACCESS_TOKEN, SECRETS, FakeCodex, FakeIssuer, FakeStore,
                            messages_stream, responses_stream, write_login)

CODEX_BODY = {"model": "gpt-5.5", "input": "hi", "stream": True}
CLAUDE_BODY = {"model": "claude-opus-5-5", "max_tokens": 64, "messages": [{"role": "user", "content": "hi"}]}


def audits(caplog) -> list[dict]:
    return [json.loads(r.getMessage()) for r in caplog.records if r.name == "model_provider.audit"]


def openai_error(r: httpx.Response) -> str:
    body = r.json()
    assert set(body) == {"error"}, body
    return body["error"]["type"]


def anthropic_error(r: httpx.Response) -> str:
    body = r.json()
    assert body["type"] == "error", body
    return body["error"]["type"]


# ---- relayed as is ------------------------------------------------------------------------------------
def test_a_codex_stream_is_relayed_byte_for_byte(rig):
    r = rig.client.post("/chatgpt/responses", headers=rig.auth(), json=CODEX_BODY)
    assert r.status_code == 200
    assert r.content == b"".join(responses_stream())
    assert r.headers["content-type"].startswith("text/event-stream")


def test_the_callers_credential_is_swapped_for_the_connections(rig):
    sent = {**rig.auth(), "x-api-key": "callers-key", "x-model-caller": "agent-service",
            "x-model-session": "s1", "session_id": "codex-session", "originator": "codex_exec"}
    rig.client.post("/chatgpt/responses?x=1", headers=sent, json=CODEX_BODY)
    (req,) = rig.chatgpt.requests
    assert str(req.url) == "https://chatgpt.test/backend-api/codex/responses?x=1"
    assert req.headers["authorization"] == f"Bearer {ACCESS_TOKEN}"
    assert req.headers["chatgpt-account-id"] == "acct"
    assert "x-api-key" not in req.headers
    assert not any(k.lower().startswith("x-model-") for k in req.headers)
    assert req.headers["session_id"] == "codex-session" and req.headers["originator"] == "codex_exec"
    assert req.headers["accept-encoding"] == "identity"
    assert json.loads(req.content) == CODEX_BODY


def test_claude_headers_pass_verbatim_both_ways(rig):
    beta = "claude-code-20250219,oauth-2025-04-20,interleaved-thinking-2025-05-14"
    r = rig.client.post("/claude/v1/messages?beta=true", json=CLAUDE_BODY,
                        headers={**rig.auth("claude/"), "anthropic-version": "2023-06-01", "anthropic-beta": beta,
                                 "x-claude-code-session-id": "cc-1"})
    assert r.status_code == 200
    assert r.content == b"".join(messages_stream())
    (req,) = rig.claude.requests
    assert str(req.url) == "https://anthropic.test/v1/messages?beta=true"
    assert req.headers["anthropic-beta"] == beta and req.headers["anthropic-version"] == "2023-06-01"
    assert req.headers["authorization"].endswith("claude-token-0123456789")
    assert r.headers["anthropic-ratelimit-unified-status"] == "allowed"
    assert r.headers["x-should-retry"] == "false" and r.headers["request-id"] == "req_claude"


def test_only_the_protocols_response_headers_come_back(rig):
    r = rig.client.post("/chatgpt/responses", headers=rig.auth(), json=CODEX_BODY)
    assert r.headers["x-codex-primary-used-percent"] == "3"
    assert r.headers["x-request-id"] == "req-1" and r.headers["openai-processing-ms"] == "12"
    assert "set-cookie" not in r.headers


def test_an_upstream_error_body_is_relayed_unmodified(rig):
    body = {"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}}
    rig.claude.answers.append(httpx.Response(529, json=body, headers={"x-should-retry": "true"}))
    r = rig.client.post("/claude/v1/messages", headers=rig.auth("claude/"), json=CLAUDE_BODY)
    assert r.status_code == 529 and r.json() == body and r.headers["x-should-retry"] == "true"


def test_a_request_without_a_body_needs_any_grant_on_the_connection(rig):
    assert rig.client.get("/chatgpt/models?client_version=1", headers=rig.auth("chatgpt/gpt-5.5")).status_code == 200
    r = rig.client.get("/chatgpt/models", headers=rig.auth("claude/"))
    assert r.status_code == 403 and openai_error(r) == "permission_error"


def test_head_answers_headers_only(rig):
    r = rig.client.head("/claude/api/hello", headers=rig.auth("claude/"))
    assert r.status_code == 200 and r.content == b""
    assert rig.claude.requests[0].method == "HEAD"


# ---- usage and the audit line -------------------------------------------------------------------------
def test_usage_is_read_as_it_passes_and_audited(rig, caplog):
    caplog.set_level(logging.INFO)
    rig.client.post("/chatgpt/responses", json=CODEX_BODY,
                    headers={**rig.auth(), "x-model-caller": "agent-service", "x-model-session": "s1"})
    rig.client.post("/claude/v1/messages", headers={**rig.auth("claude/"), "x-claude-code-session-id": "cc-1"},
                    json=CLAUDE_BODY)
    codex, claude = audits(caplog)
    assert codex["usage"] == {"input_tokens": 100, "cached_input_tokens": 64, "output_tokens": 20,
                              "reasoning_tokens": 8, "total_tokens": 120}
    assert codex | {"usage": None, "duration_ms": 0} == {
        "connection": "chatgpt", "path": "/responses", "client": "agent-service", "caller": "agent-service",
        "session": "s1", "agent_session": None, "model": "gpt-5.5", "status": 200, "request_id": "req-1",
        "usage": None, "duration_ms": 0}
    # message_delta's output count is cumulative: the last one (42), never a sum
    assert claude["usage"] == {"input_tokens": 10, "cache_read_input_tokens": 300,
                               "cache_creation_input_tokens": 50, "output_tokens": 42, "total_tokens": 402}
    assert claude["agent_session"] == "cc-1" and claude["request_id"] == "req_claude"

    status = rig.client.get("/v1/status", headers=rig.auth(scope="status:read")).json()["connections"]
    assert status["chatgpt"]["tokens"] == 120 and status["claude"]["tokens"] == 402
    assert status["chatgpt"]["plan"] == {"x-codex-primary-used-percent": "3"}
    assert status["claude"]["plan"] == {"anthropic-ratelimit-unified-status": "allowed"}


# ---- refusals, each in its protocol's shape (MP6) -------------------------------------------------------
def test_no_token(rig):
    r = rig.client.post("/chatgpt/responses", json=CODEX_BODY)
    assert r.status_code == 401 and openai_error(r) == "authentication_error"
    r = rig.client.post("/claude/v1/messages", json=CLAUDE_BODY)
    assert r.status_code == 401 and anthropic_error(r) == "authentication_error"
    assert not rig.chatgpt.requests and not rig.claude.requests


def test_a_token_for_another_audience(rig):
    r = rig.client.post("/chatgpt/responses", headers=rig.auth(aud="tools-service"), json=CODEX_BODY)
    assert r.status_code == 401 and openai_error(r) == "authentication_error"


def test_a_model_outside_the_grant_is_403_never_429(rig):
    r = rig.client.post("/chatgpt/responses", headers=rig.auth("chatgpt/smoke-test"), json=CODEX_BODY)
    assert r.status_code == 403 and openai_error(r) == "permission_error"
    r = rig.client.post("/claude/v1/messages", headers=rig.auth("chatgpt/"), json=CLAUDE_BODY)
    assert r.status_code == 403 and anthropic_error(r) == "permission_error"
    assert not rig.chatgpt.requests and not rig.claude.requests


def test_a_grant_is_a_prefix_only_when_it_ends_in_a_slash(rig):
    ok = rig.client.post("/chatgpt/responses", headers=rig.auth("chatgpt/gpt-5.5"), json=CODEX_BODY)
    assert ok.status_code == 200
    r = rig.client.post("/chatgpt/responses", headers=rig.auth("chatgpt/gpt-5"), json=CODEX_BODY)
    assert r.status_code == 403


def test_the_scope_is_needed_as_well_as_the_detail(rig):
    r = rig.client.post("/chatgpt/responses", headers=rig.auth("chatgpt/", scope="status:read"), json=CODEX_BODY)
    assert r.status_code == 403 and openai_error(r) == "permission_error"


@pytest.mark.parametrize("content, headers", [
    (b"\x1f\x8b compressed", {"content-encoding": "gzip"}),
    (b"not json", {}),
    (b'{"input": "no model"}', {}),
    (b'["a list"]', {}),
    (b'{"model": 5}', {}),
])
def test_an_unreadable_model_fails_closed(rig, content, headers):
    r = rig.client.post("/chatgpt/responses", headers={**rig.auth(), "content-type": "application/json", **headers},
                        content=content)
    assert r.status_code == 403 and openai_error(r) == "permission_error"
    assert not rig.chatgpt.requests


def test_an_unknown_connection(rig):
    r = rig.client.post("/nowhere/responses", headers=rig.auth(), json=CODEX_BODY)
    assert r.status_code == 404 and openai_error(r) == "not_found_error"


def test_a_request_too_large(rig):
    r = rig.client.post("/claude/v1/messages", headers=rig.auth("claude/"),
                        json={**CLAUDE_BODY, "system": "x" * 5000})
    assert r.status_code == 413 and anthropic_error(r) == "request_too_large"
    assert not rig.claude.requests


def test_not_signed_in_is_503(rig, caplog):
    rig.login.auth_file.unlink()
    r = rig.client.post("/chatgpt/responses", headers=rig.auth(), json=CODEX_BODY)
    assert r.status_code == 503 and openai_error(r) == "api_error"
    assert not rig.chatgpt.requests


def test_upstream_unreachable_is_502_and_slow_is_504(rig):
    rig.chatgpt.fail = httpx.ConnectError("refused")
    r = rig.client.post("/chatgpt/responses", headers=rig.auth(), json=CODEX_BODY)
    assert r.status_code == 502 and openai_error(r) == "api_error"
    rig.claude.fail = httpx.ReadTimeout("slow")
    r = rig.client.post("/claude/v1/messages", headers=rig.auth("claude/"), json=CLAUDE_BODY)
    assert r.status_code == 504 and anthropic_error(r) == "api_error"


def test_refusals_are_counted_and_audited(rig, caplog):
    caplog.set_level(logging.INFO)
    rig.client.post("/chatgpt/responses", headers=rig.auth("chatgpt/smoke-test"), json=CODEX_BODY)
    (line,) = audits(caplog)
    assert line["status"] == 403 and line["refused"] == "permission_error" and line["model"] == "gpt-5.5"
    status = rig.client.get("/v1/status", headers=rig.auth(scope="status:read")).json()
    assert status["connections"]["chatgpt"]["refused"] == 1


# ---- the owned login and an upstream 401 ----------------------------------------------------------------
def test_a_401_refreshes_saves_and_retries_once(rig):
    rig.chatgpt.answers.append(httpx.Response(401, json={"detail": "token expired"}))
    r = rig.client.post("/chatgpt/responses", headers=rig.auth(), json=CODEX_BODY)
    assert r.status_code == 200 and rig.codex.calls == 1
    assert [q.headers["authorization"] for q in rig.chatgpt.requests] == [
        f"Bearer {ACCESS_TOKEN}", f"Bearer {NEW_ACCESS_TOKEN}"]
    assert json.loads(rig.store.bundle)["tokens"]["access_token"] == NEW_ACCESS_TOKEN   # saved to OpenBao
    assert rig.store.saves == 1


def test_a_401_after_the_refresh_is_relayed_not_retried_again(rig):
    rig.chatgpt.answers += [httpx.Response(401, json={"detail": "no"}), httpx.Response(401, json={"detail": "still no"})]
    r = rig.client.post("/chatgpt/responses", headers=rig.auth(), json=CODEX_BODY)
    assert r.status_code == 401 and r.json() == {"detail": "still no"}
    assert len(rig.chatgpt.requests) == 2 and rig.codex.calls == 1


def test_a_failed_refresh_relays_the_401_and_is_not_retried_at_once(rig):
    rig.codex.fail = RuntimeError("codex says no")
    rig.chatgpt.answers.append(httpx.Response(401, json={"detail": "token expired"}))
    r = rig.client.post("/chatgpt/responses", headers=rig.auth(), json=CODEX_BODY)
    assert r.status_code == 401 and r.json() == {"detail": "token expired"} and rig.codex.calls == 1
    rig.clock.now += 1
    rig.chatgpt.answers.append(httpx.Response(401, json={}))
    rig.client.post("/chatgpt/responses", headers=rig.auth(), json=CODEX_BODY)
    assert rig.codex.calls == 1                                                     # too soon to try again
    rig.clock.now += 60
    rig.codex.fail = None
    rig.chatgpt.answers.append(httpx.Response(401, json={}))
    assert rig.client.post("/chatgpt/responses", headers=rig.auth(), json=CODEX_BODY).status_code == 200
    assert rig.codex.calls == 2
    status = rig.client.get("/v1/status", headers=rig.auth(scope="status:read")).json()
    assert status["connections"]["chatgpt"]["credential"]["error"] is None


# ---- model-provider's own routes ------------------------------------------------------------------------
def test_health_needs_no_token(rig):
    assert rig.client.get("/health").json() == {"status": "healthy", "revision": "test"}


def test_connections_lists_only_the_grant(rig):
    r = rig.client.get("/v1/connections", headers=rig.auth("chatgpt/smoke-test"))
    assert r.json() == {"connections": [{"name": "chatgpt", "protocol": "openai-responses", "path": "/chatgpt",
                                         "models": ["smoke-test"], "signed_in": True}]}
    r = rig.client.get("/v1/connections", headers=rig.auth("chatgpt/", "claude/"))
    assert [(c["name"], c["models"], c["signed_in"]) for c in r.json()["connections"]] == [
        ("chatgpt", ["*"], True), ("claude", ["*"], True)]


def test_status_is_ok_only_when_every_connection_is_signed_in(rig):
    status = rig.client.get("/v1/status", headers=rig.auth(scope="status:read")).json()
    assert status["ok"] is True
    assert status["connections"]["chatgpt"]["credential"]["mode"] == "own"
    rig.login.auth_file.unlink()
    assert rig.client.get("/v1/status", headers=rig.auth(scope="status:read")).json()["ok"] is False


def test_own_routes_need_their_scope_and_answer_problems(rig):
    r = rig.client.get("/v1/status", headers=rig.auth())                         # models:call only
    assert r.status_code == 403 and r.headers["content-type"] == "application/problem+json"
    r = rig.client.get("/v1/connections", headers=rig.auth(scope="status:read"))
    assert r.status_code == 403
    assert rig.client.get("/v1/status").status_code == 401


def test_no_credential_in_any_answer_or_log(rig, caplog):
    caplog.set_level(logging.DEBUG)
    rig.client.post("/chatgpt/responses", headers=rig.auth(), json=CODEX_BODY)
    rig.client.post("/claude/v1/messages", headers=rig.auth("claude/"), json=CLAUDE_BODY)
    rig.chatgpt.fail = httpx.ConnectError(f"refused {ACCESS_TOKEN}")   # even an error quoting it
    rig.client.post("/chatgpt/responses", headers=rig.auth(), json=CODEX_BODY)
    answers = [rig.client.get("/v1/status", headers=rig.auth(scope="status:read")).text,
               rig.client.get("/v1/connections", headers=rig.auth("chatgpt/", "claude/")).text]
    for secret in SECRETS:
        assert secret not in caplog.text
        assert not any(secret in a for a in answers)


# ---- a caller that hangs up ---------------------------------------------------------------------------
def test_a_caller_hanging_up_closes_the_upstream_stream(tmp_path):
    """Drives the ASGI app by hand: the caller disconnects after the first chunk; the upstream's
    stream must be closed (not left streaming a long answer nobody reads)."""

    async def scenario():
        issuer, closed, release = FakeIssuer(), asyncio.Event(), asyncio.Event()
        home = tmp_path / "codex-home"

        async def endless():
            try:
                yield b'data: {"type": "response.created"}\n\n'
                await release.wait()                       # a long answer still being generated
                yield b"never"
            finally:
                closed.set()

        def upstream(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=endless())

        conn = Connection("chatgpt", "openai-responses", "https://chatgpt.test/backend-api/codex", "chatgpt-login")
        http = httpx.AsyncClient(transport=httpx.MockTransport(issuer.handler))
        auth = ServiceAuth(TokenVerifier(issuer=ISSUER, audience="model-provider", jwks=JWKSCache(ISSUER, http=http)))
        write_login(home)
        app = create_app({"chatgpt": conn}, {"chatgpt": ChatGPTLogin(home, FakeStore(), refresher=FakeCodex())},
                         {"chatgpt": httpx.AsyncClient(transport=httpx.MockTransport(upstream))}, auth)

        body = json.dumps(CODEX_BODY).encode()
        first_chunk, inbox = asyncio.Event(), [{"type": "http.request", "body": body, "more_body": False}]

        async def receive():
            if inbox:
                return inbox.pop(0)
            await first_chunk.wait()
            return {"type": "http.disconnect"}

        async def send(message):
            if message["type"] == "http.response.body" and message.get("body"):
                first_chunk.set()

        scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST",
                 "scheme": "https", "path": "/chatgpt/responses", "raw_path": b"/chatgpt/responses",
                 "query_string": b"", "root_path": "", "server": ("test", 443), "client": ("10.0.0.1", 5000),
                 "headers": [(b"authorization", f"Bearer {issuer.token()}".encode()),
                             (b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]}
        await asyncio.wait_for(app(scope, receive, send), timeout=5)
        await asyncio.wait_for(closed.wait(), timeout=5)

    asyncio.run(scenario())


def test_chatgpts_stream_without_a_content_type_is_metered(rig, caplog):
    caplog.set_level(logging.INFO)
    rig.chatgpt.headers = {"x-codex-primary-used-percent": "1", "x-codex-turn-state": "gAAAA-opaque"}
    r = rig.client.post("/chatgpt/responses", headers=rig.auth(), json=CODEX_BODY)
    assert r.status_code == 200 and r.content == b"".join(responses_stream())
    (line,) = audits(caplog)
    assert line["usage"]["total_tokens"] == 120
    plan = rig.client.get("/v1/status", headers=rig.auth(scope="status:read")).json()["connections"]["chatgpt"]["plan"]
    assert plan == {"x-codex-primary-used-percent": "1"}
