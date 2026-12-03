"""Test helpers: a fake issuer signing real ES256 tokens (model_access details, as auth-service's policy
issues them), fake upstreams that stream like OpenAI's and Anthropic's, a fake OpenBao copy of the
login, and model-provider's app wired to them."""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from jwt.algorithms import ECAlgorithm
from service_auth.fastapi_auth import ServiceAuth
from service_auth.verifier import JWKSCache, TokenVerifier

from app.api import create_app
from app.connections import Connection
from app.claude.token import TokenFile
from app.openai.login import ChatGPTLogin

ISSUER = "https://auth.test"
ACCESS_TOKEN = "chatgpt-access-token-0123456789"
NEW_ACCESS_TOKEN = "chatgpt-access-token-refreshed-9876543210"
CLAUDE_TOKEN = "sk-ant-oat01-claude-token-0123456789"
SECRETS = (ACCESS_TOKEN, NEW_ACCESS_TOKEN, CLAUDE_TOKEN)


class FakeIssuer:
    def __init__(self):
        self.key = ec.generate_private_key(ec.SECP256R1())

    def handler(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/.well-known/oauth-authorization-server":
            return httpx.Response(200, json={"issuer": ISSUER, "jwks_uri": f"{ISSUER}/.well-known/jwks.json"})
        if request.url.path == "/.well-known/jwks.json":
            jwk = ECAlgorithm.to_jwk(self.key.public_key(), as_dict=True)
            return httpx.Response(200, json={"keys": [{**jwk, "kid": "k1", "alg": "ES256", "use": "sig"}]})
        return httpx.Response(404)

    def token(self, client: str = "agent-service", locations: list[str] | None = ("chatgpt/",), *,
              scope: str = "models:call", aud: str = "model-provider") -> str:
        now = int(time.time())
        claims = {"iss": ISSUER, "sub": f"service:{client}", "aud": aud, "client_id": client, "scope": scope,
                  "iat": now, "nbf": now, "exp": now + 600, "jti": uuid.uuid4().hex}
        if locations is not None:
            claims["authorization_details"] = [{"type": "model_access", "actions": ["call"],
                                                "locations": list(locations)}]
        return jwt.encode(claims, self.key, algorithm="ES256", headers={"typ": "at+jwt", "kid": "k1"})


def sse(*events: dict) -> list[bytes]:
    """Server-sent events, one chunk each, as the providers stream them."""
    return [f"event: {e.get('type', 'message')}\ndata: {json.dumps(e)}\n\n".encode() for e in events]


def responses_stream(total: int = 120) -> list[bytes]:
    return sse({"type": "response.created", "response": {"id": "r1"}},
               {"type": "response.output_text.delta", "delta": "Hello"},
               {"type": "response.completed", "response": {"id": "r1", "usage": {
                   "input_tokens": total - 20, "input_tokens_details": {"cached_tokens": 64},
                   "output_tokens": 20, "output_tokens_details": {"reasoning_tokens": 8}, "total_tokens": total}}})


def messages_stream() -> list[bytes]:
    return sse({"type": "message_start", "message": {"id": "m1", "usage": {
                   "input_tokens": 10, "cache_read_input_tokens": 300, "cache_creation_input_tokens": 50,
                   "output_tokens": 1}}},
               {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Hi"}},
               {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 15}},
               {"type": "message_delta", "delta": {}, "usage": {"output_tokens": 42}},
               {"type": "message_stop"})


@dataclass
class Upstream:
    """Answers with queued responses (a stream by default) and records what it was sent."""
    requests: list[httpx.Request] = field(default_factory=list)
    answers: list = field(default_factory=list)
    stream: list[bytes] = field(default_factory=responses_stream)
    headers: dict[str, str] = field(default_factory=lambda: {
        "content-type": "text/event-stream", "x-request-id": "req-1", "x-codex-primary-used-percent": "3",
        "set-cookie": "session=upstream", "openai-processing-ms": "12"})
    fail: Exception | None = None                      # raised instead of answering

    async def handler(self, request: httpx.Request) -> httpx.Response:
        await request.aread()
        self.requests.append(request)
        if self.fail is not None:
            raise self.fail
        status, headers, chunks = 200, self.headers, self.stream
        if self.answers:                                   # a queued answer, streamed like a real one
            answer = self.answers.pop(0)
            status, headers, chunks = answer.status_code, answer.headers, [answer.content]

        async def body():
            for chunk in chunks:
                yield chunk
        return httpx.Response(status, headers=headers, content=body())


class FakeStore:
    """agent-service's OpenBao copy of the login (it owns it; model-provider only reads)."""
    path = "services/agent-service/codex_auth"

    def __init__(self, token: str | None = ACCESS_TOKEN):
        self.loads = 0
        self.bundle = self.login(token) if token else None

    @staticmethod
    def login(token: str, last: str = "2026-12-02T08:00:00Z") -> str:
        return json.dumps({"auth_mode": "chatgpt", "last_refresh": last,
                           "tokens": {"access_token": token, "refresh_token": "never-read-here", "account_id": "acct"}})

    async def load(self) -> str | None:
        self.loads += 1
        return self.bundle


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@dataclass
class Rig:
    client: TestClient
    issuer: FakeIssuer
    chatgpt: Upstream
    claude: Upstream
    store: FakeStore
    login: ChatGPTLogin
    clock: Clock

    def auth(self, *locations: str, **kw) -> dict[str, str]:
        token = self.issuer.token(locations=locations or ("chatgpt/",), **kw)
        return {"authorization": f"Bearer {token}"}


@pytest.fixture
def rig(tmp_path: Path) -> Rig:
    issuer, store, clock = FakeIssuer(), FakeStore(), Clock()
    chatgpt = Upstream()
    claude = Upstream(stream=messages_stream(), headers={
        "content-type": "text/event-stream", "request-id": "req_claude", "anthropic-ratelimit-unified-status": "allowed",
        "x-should-retry": "false"})
    token_file = tmp_path / "claude_oauth_token"
    token_file.write_text(CLAUDE_TOKEN + "\n")
    connections = {
        "chatgpt": Connection("chatgpt", "openai-responses", "https://chatgpt.test/backend-api/codex", "chatgpt-login"),
        "claude": Connection("claude", "anthropic-messages", "https://anthropic.test", "token-file", token_file),
    }
    login = ChatGPTLogin(store, reread_min=10, clock=clock)
    credentials = {"chatgpt": login, "claude": TokenFile(token_file)}
    upstreams = {"chatgpt": httpx.AsyncClient(transport=httpx.MockTransport(chatgpt.handler)),
                 "claude": httpx.AsyncClient(transport=httpx.MockTransport(claude.handler))}
    http = httpx.AsyncClient(transport=httpx.MockTransport(issuer.handler))
    verifier = TokenVerifier(issuer=ISSUER, audience="model-provider", jwks=JWKSCache(ISSUER, http=http))
    app = create_app(connections, credentials, upstreams, ServiceAuth(verifier), max_request_bytes=4096,
                     revision="test")
    with TestClient(app) as client:
        yield Rig(client, issuer, chatgpt, claude, store, login, clock)


def run(coro):
    return asyncio.run(coro)
