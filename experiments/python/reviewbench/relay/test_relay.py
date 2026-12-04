"""The relay against a fake model-provider (no network, no auth-service): python -m pytest -q relay/"""

import json

import httpx
from starlette.testclient import TestClient

from relay import build_app


class Chunks(httpx.AsyncByteStream):
    """An answer that streams, as model-provider's do (a Response built from bytes is already read)."""

    def __init__(self, *chunks: bytes):
        self.chunks = chunks

    async def __aiter__(self):
        for chunk in self.chunks:
            yield chunk


def streamed(status: int, *chunks: bytes, headers: dict | None = None) -> httpx.Response:
    return httpx.Response(status, headers=headers or {}, stream=Chunks(*chunks))


def streamed_json(status: int, body) -> httpx.Response:
    return streamed(status, json.dumps(body).encode(), headers={"content-type": "application/json"})


class FakeTokens(httpx.Auth):
    """Like service_auth's: a Bearer token, and on a 401 a new one and one retry."""

    def __init__(self):
        self.issued = 0

    async def async_auth_flow(self, request):
        self.issued += 1
        request.headers["Authorization"] = f"Bearer token-{self.issued}"
        response = yield request
        if response.status_code == 401:
            self.issued += 1
            request.headers["Authorization"] = f"Bearer token-{self.issued}"
            yield request


def relay_with(handler, **kwargs):
    seen = []

    def record(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request, len(seen))

    app = build_app("http://models.test", FakeTokens(), transport=httpx.MockTransport(record), **kwargs)
    return TestClient(app), seen


def test_a_request_goes_through_with_the_playground_token_and_nothing_of_the_callers():
    def answer(request, n):
        return streamed(200, b"event: message_start\n", b"data: {}\n\n",
                        headers={"request-id": "req_1", "content-type": "text/event-stream"})

    client, seen = relay_with(answer)
    r = client.post(
        "/claude/v1/messages?beta=true",
        content=b'{"model": "claude-opus-5"}',
        headers={"x-api-key": "placeholder", "authorization": "Bearer placeholder",
                 "anthropic-version": "2023-06-01", "anthropic-beta": "x-1", "x-model-session": "trial-7",
                 "x-model-caller": "spoofed"},
    )

    assert r.status_code == 200
    assert r.content == b"event: message_start\ndata: {}\n\n"
    assert r.headers["request-id"] == "req_1"
    [up] = seen
    assert up.url.path == "/claude/v1/messages" and up.url.query == b"beta=true"
    assert up.headers["authorization"] == "Bearer token-1"
    assert "x-api-key" not in up.headers
    assert up.headers["x-model-caller"] == "reviewbench"
    assert up.headers["x-model-session"] == "trial-7"
    assert up.headers["anthropic-version"] == "2023-06-01" and up.headers["anthropic-beta"] == "x-1"
    assert up.content == b'{"model": "claude-opus-5"}'


def test_a_stale_token_is_renewed_once_and_the_body_sent_again():
    sent = []  # as each attempt arrived (httpx retries the same request object)

    def answer(request, n):
        sent.append((request.headers["authorization"], request.read()))
        return streamed_json(401 if n == 1 else 200, {"ok": n})

    client, _ = relay_with(answer)
    r = client.post("/chatgpt/responses", content=b'{"model": "gpt-5.5"}')

    assert r.status_code == 200 and r.json() == {"ok": 2}
    assert sent == [("Bearer token-1", b'{"model": "gpt-5.5"}'), ("Bearer token-2", b'{"model": "gpt-5.5"}')]


def test_upstream_errors_come_back_unmodified():
    def answer(request, n):
        return streamed_json(403, {"type": "error", "error": {"type": "permission_error"}})

    client, _ = relay_with(answer)
    r = client.post("/claude/v1/messages", content=b"{}")
    assert r.status_code == 403 and r.json()["error"]["type"] == "permission_error"


def test_only_the_configured_connections_are_relayed():
    client, seen = relay_with(lambda request, n: httpx.Response(200), connections=frozenset({"claude"}))
    assert client.post("/chatgpt/responses", content=b"{}").status_code == 404
    assert client.get("/other/v1/models").status_code == 404
    assert seen == []
    assert client.get("/health").json() == {"status": "ok", "connections": ["claude"]}


def test_model_provider_unreachable_is_a_502():
    def answer(request, n):
        raise httpx.ConnectError("refused", request=request)

    client, _ = relay_with(answer)
    assert client.post("/claude/v1/messages", content=b"{}").status_code == 502
