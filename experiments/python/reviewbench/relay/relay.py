"""The benchmark's model relay, on the playground (CT 110): reviewers and the judge call model-provider
through it, without holding a credential.

  task container / judge ──http──▶ relay ──the playground's token──▶ model-provider ──▶ Claude / ChatGPT

model-provider wants an auth-service token that lives 10 minutes (model-provider.md MP3); a review or a
judge session can outlast one, and the playground's client secret stays host-only. So the relay holds
the secret, fetches and renews the token (service_auth.TokenClient), and adds it to every request; this
is the "local relay" model-provider.md Q2 names. It changes nothing else: model-provider checks the grant
and swaps in the plan's credential, and the answer streams back byte for byte.

  /{connection}/{path}   POST, GET, HEAD, for the connections in RELAY_CONNECTIONS (claude, chatgpt)
  /health                the relay is up (no model call)

Headers: the caller's `authorization` and `x-api-key` are dropped (Claude Code sends a placeholder),
hop-by-hop headers too; `X-Model-Caller` is set to RELAY_CALLER (model-provider's audit: who asked), and
a caller's `X-Model-Session` passes through. Everything else passes unchanged (`anthropic-*`, Codex's).

Environment: MODEL_PROVIDER_URL (https://models.lan.liustev6.ca), RELAY_CALLER (reviewbench),
RELAY_CONNECTIONS (claude,chatgpt), and service_auth's SERVICE_AUTH_ISSUER, SERVICE_AUTH_CLIENT_ID,
SERVICE_AUTH_CLIENT_SECRET_FILE.
"""

from __future__ import annotations

import os
from contextlib import asynccontextmanager

import httpx
from starlette.applications import Starlette
from starlette.background import BackgroundTask
from starlette.requests import Request
from starlette.responses import JSONResponse, Response, StreamingResponse
from starlette.routing import Route

# Never forwarded either way (RFC 9110 §7.6.1), plus what httpx sets itself.
HOP_BY_HOP = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection",
    "te", "trailer", "transfer-encoding", "upgrade", "host", "content-length",
}
# Never forwarded upstream: the caller's own credential, and the record header the relay sets itself.
DROPPED_REQUEST = HOP_BY_HOP | {"authorization", "x-api-key", "x-model-caller"}

# Long answers stream for minutes; only connecting and idle pool slots are bounded.
TIMEOUT = httpx.Timeout(connect=10.0, read=900.0, write=60.0, pool=30.0)


def build_app(
    upstream: str,
    auth: httpx.Auth,
    caller: str = "reviewbench",
    connections: frozenset[str] = frozenset({"claude", "chatgpt"}),
    transport: httpx.AsyncBaseTransport | None = None,
) -> Starlette:
    client = httpx.AsyncClient(base_url=upstream.rstrip("/"), auth=auth, timeout=TIMEOUT, transport=transport)

    async def health(_: Request) -> Response:
        return JSONResponse({"status": "ok", "connections": sorted(connections)})

    async def relay(request: Request) -> Response:
        connection = request.path_params["connection"]
        if connection not in connections:
            return JSONResponse({"error": f"no connection {connection!r} here"}, status_code=404)
        headers = {k: v for k, v in request.headers.items() if k.lower() not in DROPPED_REQUEST}
        headers["x-model-caller"] = caller
        upstream_request = client.build_request(
            request.method,
            f"/{connection}/{request.path_params['path']}",
            params=request.url.query or None,
            headers=headers,
            content=await request.body(),  # whole, so the auth's one retry on a 401 can resend it
        )
        try:
            answer = await client.send(upstream_request, stream=True)
        except httpx.HTTPError as exc:
            return JSONResponse({"error": f"model-provider unreachable ({type(exc).__name__})"}, status_code=502)
        return StreamingResponse(
            answer.aiter_raw(),
            status_code=answer.status_code,
            headers={k: v for k, v in answer.headers.items() if k.lower() not in HOP_BY_HOP},
            background=BackgroundTask(answer.aclose),
        )

    @asynccontextmanager
    async def lifespan(_: Starlette):
        yield
        await client.aclose()

    return Starlette(
        routes=[
            Route("/health", health, methods=["GET"]),
            Route("/{connection}/{path:path}", relay, methods=["GET", "POST", "HEAD"]),
        ],
        lifespan=lifespan,
    )


def app_from_env() -> Starlette:
    from service_auth import TokenClient

    tokens = TokenClient.from_env()
    return build_app(
        upstream=os.environ.get("MODEL_PROVIDER_URL", "https://models.lan.liustev6.ca"),
        auth=tokens.auth("model-provider"),
        caller=os.environ.get("RELAY_CALLER", "reviewbench"),
        connections=frozenset(c.strip() for c in os.environ.get("RELAY_CONNECTIONS", "claude,chatgpt").split(",") if c.strip()),
    )
