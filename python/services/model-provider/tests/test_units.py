"""The parts on their own: usage readers, header rules, the followed login, the OpenBao reader,
connections.yaml."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest

from app import connections, providers
from app.claude.messages import MessagesUsage
from app.claude.token import TokenFile
from app.credential import NotSignedIn
from app.openai.login import ChatGPTLogin
from app.openai.responses import ResponsesUsage
from app.openbao import OpenBaoReader, StoreError
from app.protocol import request_headers
from tests.conftest import ACCESS_TOKEN, NEW_ACCESS_TOKEN, Clock, FakeStore, messages_stream, responses_stream, run

INFRA = Path(__file__).resolve().parents[4] / "infra/services/model-provider/connections.yaml"


# ---- usage readers ------------------------------------------------------------------------------------
def read(reader, chunks, content_type="text/event-stream"):
    reader.start(content_type)
    for c in chunks:
        reader.feed(c)
    return reader.finish()


@pytest.mark.parametrize("split", [None, 1, 7])
def test_responses_usage_survives_any_chunking(split):
    data = b"".join(responses_stream())
    chunks = [data] if split is None else [data[i:i + split] for i in range(0, len(data), split)]
    assert read(ResponsesUsage(), chunks)["total_tokens"] == 120


@pytest.mark.parametrize("split", [None, 1, 5])
def test_messages_usage_survives_any_chunking_and_takes_the_last_delta(split):
    data = b"".join(messages_stream()).replace(b"\n", b"\r\n")        # CRLF is legal SSE too
    chunks = [data] if split is None else [data[i:i + split] for i in range(0, len(data), split)]
    assert read(MessagesUsage(), chunks) == {"input_tokens": 10, "cache_read_input_tokens": 300,
                                              "cache_creation_input_tokens": 50, "output_tokens": 42,
                                              "total_tokens": 402}


def test_a_last_event_without_its_newline_still_counts():
    data = b"".join(responses_stream()).rstrip(b"\n")
    assert read(ResponsesUsage(), [data])["total_tokens"] == 120


def test_json_bodies_and_junk():
    body = json.dumps({"id": "m", "usage": {"input_tokens": 3, "output_tokens": 4}}).encode()
    assert read(MessagesUsage(), [body[:5], body[5:]], "application/json")["total_tokens"] == 7
    assert read(ResponsesUsage(), [b"<html>oops"], "text/html") == {}
    assert read(ResponsesUsage(), [b"data: [DONE]\n\ndata: {not json\n\ndata: 5\n\n"]) == {}
    assert read(ResponsesUsage(), [b'data: {"type": "response.completed", "response": {"usage": "x"}}\n\n']) == {}


def test_two_responses_in_one_stream_add_up():
    assert read(ResponsesUsage(), responses_stream(100) + responses_stream(50))["total_tokens"] == 150


def test_request_headers_drop_credentials_and_hop_by_hop():
    kept = request_headers({"Authorization": "Bearer x", "X-Api-Key": "k", "Host": "models", "Connection": "keep-alive",
                            "X-Model-Caller": "a", "X-Forwarded-For": "1.2.3.4", "Anthropic-Beta": "a,b",
                            "content-type": "application/json", "User-Agent": "codex"})
    assert kept == {"Anthropic-Beta": "a,b", "content-type": "application/json", "User-Agent": "codex"}


# ---- the ChatGPT login, followed ----------------------------------------------------------------------
def test_follower_reads_and_reports_without_the_token():
    store, clock = FakeStore(), Clock()
    login = ChatGPTLogin(store, clock=clock)
    assert login.status()["signed_in"] is False
    assert run(login.headers()) == {"authorization": f"Bearer {ACCESS_TOKEN}", "chatgpt-account-id": "acct"}
    status = login.status()
    assert status["signed_in"] and status["mode"] == "follow" and status["last_refresh"] == "2026-12-02T08:00:00Z"
    assert ACCESS_TOKEN not in json.dumps(status)


def test_follower_picks_up_the_owners_refresh_and_rate_limits_rereads():
    store, clock = FakeStore(), Clock()
    login = ChatGPTLogin(store, reread_min=10, clock=clock)
    run(login.read())
    store.bundle = FakeStore.login(NEW_ACCESS_TOKEN)
    clock.now += 5
    assert run(login.unauthorized()) is False and store.loads == 1      # too soon
    clock.now += 6
    assert run(login.unauthorized()) is True and store.loads == 2
    assert run(login.headers())["authorization"] == f"Bearer {NEW_ACCESS_TOKEN}"
    clock.now += 60
    assert run(login.unauthorized()) is False                            # read again, nothing new


@pytest.mark.parametrize("bundle", [None, "not json", json.dumps({"auth_mode": "apikey", "OPENAI_API_KEY": "k"}),
                                    json.dumps({"tokens": {}})])
def test_no_usable_login_is_not_signed_in(bundle):
    store = FakeStore()
    store.bundle = bundle
    login = ChatGPTLogin(store)
    with pytest.raises(NotSignedIn):
        run(login.headers())
    assert login.status()["error"]


def test_a_failed_reread_keeps_the_last_good_token():
    store, clock = FakeStore(), Clock()
    login = ChatGPTLogin(store, clock=clock)
    run(login.read())

    async def broken():
        raise StoreError("OpenBao is sealed")
    store.load = broken
    assert run(login.read()) is False
    assert run(login.headers())["authorization"] == f"Bearer {ACCESS_TOKEN}"
    assert login.status()["error"] == "OpenBao is sealed"


def test_token_file(tmp_path):
    path = tmp_path / "token"
    f = TokenFile(path)
    assert f.status()["signed_in"] is False
    with pytest.raises(NotSignedIn):
        run(f.headers())
    path.write_text("tok\n")
    assert run(f.headers()) == {"authorization": "Bearer tok"} and f.status() == {"kind": "token-file", "signed_in": True}
    assert run(f.unauthorized()) is False


# ---- the OpenBao reader -------------------------------------------------------------------------------
class Tokens:
    def __init__(self):
        self.audiences = []

    async def token(self, audience):
        self.audiences.append(audience)
        return "auth-service-jwt"


def bao(answers: dict[str, httpx.Response]):
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.path, request.headers.get("x-vault-token"),
                     json.loads(request.content) if request.content else None))
        return answers.get(request.url.path, httpx.Response(404))
    return seen, httpx.AsyncClient(transport=httpx.MockTransport(handler))


def test_openbao_reader_logs_in_reads_and_revokes():
    login = httpx.Response(200, json={"auth": {"client_token": "bao-token"}})
    secret = httpx.Response(200, json={"data": {"data": {"value": FakeStore.login(ACCESS_TOKEN)}}})
    seen, http = bao({"/v1/auth/auth-service/login": login,
                      "/v1/kv/data/services/agent-service/codex_auth": secret,
                      "/v1/auth/token/revoke-self": httpx.Response(204)})
    tokens = Tokens()
    reader = OpenBaoReader("https://bao.test/", "services/agent-service/codex_auth", tokens, role="model-provider",
                           http=http)
    assert json.loads(run(reader.load()))["tokens"]["access_token"] == ACCESS_TOKEN
    assert tokens.audiences == ["secrets-manager"]
    assert seen == [("POST", "/v1/auth/auth-service/login", None, {"role": "model-provider", "jwt": "auth-service-jwt"}),
                    ("GET", "/v1/kv/data/services/agent-service/codex_auth", "bao-token", None),
                    ("POST", "/v1/auth/token/revoke-self", "bao-token", None)]


def test_openbao_reader_errors():
    _, http = bao({"/v1/auth/auth-service/login": httpx.Response(503)})
    with pytest.raises(StoreError, match="sealed"):
        run(OpenBaoReader("https://bao.test", "p", Tokens(), role="r", http=http).load())
    _, http = bao({"/v1/auth/auth-service/login": httpx.Response(200, json={"auth": {"client_token": "t"}})})
    assert run(OpenBaoReader("https://bao.test", "p", Tokens(), role="r", http=http).load()) is None   # 404
    _, http = bao({"/v1/auth/auth-service/login": httpx.Response(200, json={"auth": {"client_token": "t"}}),
                   "/v1/kv/data/p": httpx.Response(403)})
    with pytest.raises(StoreError, match="403"):
        run(OpenBaoReader("https://bao.test", "p", Tokens(), role="r", http=http).load())


# ---- connections.yaml ---------------------------------------------------------------------------------
def test_the_deployed_connections_file_loads():
    loaded = connections.load(INFRA)
    assert list(loaded) == ["chatgpt"]
    assert loaded["chatgpt"].upstream == "https://chatgpt.com/backend-api/codex"


GOOD = {"protocol": "anthropic-messages", "upstream": "https://api.anthropic.com/", "credential": "token-file",
        "token_file": "/run/secrets/claude_oauth_token"}


def test_a_token_file_connection():
    c = connections.parse({"connections": {"claude": GOOD}})["claude"]
    assert c.upstream == "https://api.anthropic.com" and c.token_file == Path("/run/secrets/claude_oauth_token")


@pytest.mark.parametrize("data", [
    None, {"connections": {}}, {"connections": []},
    {"connections": {"v1": GOOD}}, {"connections": {"Claude": GOOD}}, {"connections": {"claude": "x"}},
    {"connections": {"claude": {**GOOD, "protocol": "ollama"}}},
    {"connections": {"claude": {**GOOD, "upstream": "http://api.anthropic.com"}}},
    {"connections": {"claude": {**GOOD, "credential": "chatgpt-login"}}},
    {"connections": {"claude": {k: v for k, v in GOOD.items() if k != "token_file"}}},
    {"connections": {"claude": {**GOOD, "api_key": "x"}}},
])
def test_bad_connections_are_refused(data):
    with pytest.raises(connections.ConfigError):
        connections.parse(data)


# ---- the providers' registry --------------------------------------------------------------------------
def test_each_credential_kind_is_made_by_its_provider(tmp_path):
    from types import SimpleNamespace
    settings = SimpleNamespace(BAO_ADDR="https://bao.test", CHATGPT_LOGIN_PATH="services/agent-service/codex_auth",
                               BAO_ROLE="model-provider", LOGIN_REREAD_SECONDS=300, LOGIN_REREAD_MIN_SECONDS=10)
    chatgpt = connections.Connection("chatgpt", "openai-responses", "https://x", "chatgpt-login")
    claude = connections.Connection("claude", "anthropic-messages", "https://y", "token-file", tmp_path / "t")
    login = providers.CREDENTIALS["chatgpt-login"](chatgpt, settings, Tokens())
    assert isinstance(login, ChatGPTLogin) and isinstance(login.store, OpenBaoReader)
    assert login.store.path == "services/agent-service/codex_auth"
    token = providers.CREDENTIALS["token-file"](claude, settings, Tokens())
    assert isinstance(token, TokenFile) and token.path == tmp_path / "t"
    run(login.aclose())
    run(token.run())
    assert set(providers.CREDENTIALS) == set(connections.CREDENTIALS)
    assert set(providers.PROTOCOLS) == set(connections.PROTOCOLS) == {"openai-responses", "anthropic-messages"}


def test_the_login_reads_at_start_then_follows():
    import asyncio

    async def scenario():
        store = FakeStore()
        login = ChatGPTLogin(store, reread_every=0.01)
        task = asyncio.create_task(login.run())
        await asyncio.sleep(0.05)
        task.cancel()
        return store.loads, login.status()["signed_in"]

    loads, signed_in = run(scenario())
    assert signed_in and loads >= 2


def test_the_process_module_imports():
    import app.main  # noqa: F401  (its wiring is provider-agnostic: providers.CREDENTIALS)


# ---- ChatGPT's Codex endpoint: no content type (seen 2026-12-03) ---------------------------------------
@pytest.mark.parametrize("content_type", ["", "application/octet-stream"])
def test_a_stream_without_its_content_type_is_still_read(content_type):
    data = b"".join(responses_stream())
    assert read(ResponsesUsage(), [b"\n", data[:9], data[9:]], content_type)["total_tokens"] == 120


def test_a_json_body_without_its_content_type_is_still_read():
    body = json.dumps({"usage": {"input_tokens": 3, "output_tokens": 4}}).encode()
    assert read(MessagesUsage(), [b"  ", body], "")["total_tokens"] == 7


def test_only_the_plans_figures_are_plan_headers():
    from app.openai.responses import RESPONSES
    assert RESPONSES.is_plan_header("X-Codex-Primary-Used-Percent") and RESPONSES.is_plan_header("x-codex-plan-type")
    assert not RESPONSES.is_plan_header("x-codex-turn-state")
