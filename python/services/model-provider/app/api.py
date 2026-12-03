"""model-provider's HTTP API (model-provider.md "API").

    POST|GET|HEAD /{connection}/{path}   relayed to the connection's upstream, in its own protocol (MP2–MP8)
    GET /v1/connections                  the connections this token may use (models:call)
    GET /v1/status                       credentials, counts and the latest plan figures (status:read)
    GET /health                          liveness, no token

The relay, per request: the token (an auth-service token, aud=model-provider); the grant against the
model the body names (MP5); the caller's credential swapped for the connection's (MP7); the upstream's
answer streamed back unbuffered, its usage read as it passes (MP8); one audit line. A 401 from the
upstream asks the credential (the ChatGPT login refreshes) and retries once if it says so. Refusals of our own are in the connection's
protocol (MP6): 403, never 429, which both agents would retry.
"""

from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass, field
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from service_auth import Principal
from service_auth.fastapi_auth import ServiceAuth
from starlette.background import BackgroundTask

from app import access
from app.connections import Connection
from app.credential import Credential, NotSignedIn
from app.protocol import Protocol, request_headers
from app.providers import FALLBACK, PROTOCOLS

logger = logging.getLogger(__name__)
audit = logging.getLogger("model_provider.audit")

AUDIENCE = "model-provider"


@dataclass
class Counts:
    requests: int = 0
    refused: int = 0
    tokens: int = 0
    plan: dict[str, str] = field(default_factory=dict)        # the latest plan figures the upstream sent


def problem(status: int, title: str, detail: str, headers: dict[str, str] | None = None) -> JSONResponse:
    """RFC 9457, for model-provider's own routes."""
    return JSONResponse({"type": "about:blank", "title": title, "status": status, "detail": detail},
                        status_code=status, media_type="application/problem+json", headers=headers)


async def read_limited(request: Request, limit: int) -> bytes | None:
    """The body, or None past `limit` (without reading the rest into memory)."""
    declared = request.headers.get("content-length")
    if declared is not None and declared.isdigit() and int(declared) > limit:
        return None
    chunks, size = [], 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            return None
        chunks.append(chunk)
    return b"".join(chunks)


def requested_model(request: Request, body: bytes) -> tuple[str | None, str | None]:
    """(model, None), or (None, why it can't be read). Fails closed (MP5)."""
    if request.headers.get("content-encoding", "identity").strip().lower() not in ("", "identity"):
        return None, "the request body is compressed, so its model can't be checked"
    try:
        parsed = json.loads(body)
    except ValueError:
        return None, "the request body isn't JSON, so its model can't be checked"
    model = parsed.get("model") if isinstance(parsed, dict) else None
    if not isinstance(model, str) or not model:
        return None, "the request names no model"
    return model, None


def create_app(connections: dict[str, Connection], credentials: dict[str, Credential],
               upstreams: dict[str, httpx.AsyncClient], auth: ServiceAuth, *, max_request_bytes: int = 16 << 20,
               revision: str = "unknown") -> FastAPI:
    app = FastAPI(title="model-provider", docs_url=None, redoc_url=None, openapi_url=None)
    counts = {name: Counts() for name in connections}

    async def principal(request: Request) -> Principal | HTTPException:
        try:
            return await auth.authenticate(request)
        except HTTPException as exc:
            return exc

    # ---- model-provider's own routes ----------------------------------------------------------------
    @app.get("/health")
    async def health() -> dict[str, Any]:
        return {"status": "healthy", "revision": revision}

    @app.get("/v1/connections")
    async def list_connections(request: Request):
        p = await principal(request)
        if isinstance(p, HTTPException):
            return problem(p.status_code, "Unauthorized" if p.status_code == 401 else "Unavailable", str(p.detail), p.headers)
        if access.SCOPE not in p.scopes:
            return problem(403, "Forbidden", f"this route needs the scope {access.SCOPE}")
        return {"connections": [
            {"name": c.name, "protocol": c.protocol, "path": f"/{c.name}", "models": access.models(p, c.name),
             "signed_in": credentials[c.name].status().get("signed_in", False)}
            for c in connections.values() if access.may_use(p, c.name)]}

    @app.get("/v1/status")
    async def status(request: Request):
        p = await principal(request)
        if isinstance(p, HTTPException):
            return problem(p.status_code, "Unauthorized" if p.status_code == 401 else "Unavailable", str(p.detail), p.headers)
        if access.STATUS_SCOPE not in p.scopes:
            return problem(403, "Forbidden", f"this route needs the scope {access.STATUS_SCOPE}")
        states = {name: credentials[name].status() for name in connections}
        ok = all(st.get("signed_in", False) for st in states.values())      # api-service's status page reads it
        return {"ok": ok, "revision": revision, "connections": {
            name: {"protocol": c.protocol, "credential": states[name],
                   "requests": counts[name].requests, "refused": counts[name].refused,
                   "tokens": counts[name].tokens, "plan": counts[name].plan}
            for name, c in connections.items()}}

    # ---- the relay -------------------------------------------------------------------------------------
    @app.api_route("/{connection}/{path:path}", methods=["GET", "POST", "HEAD"])
    async def relay(connection: str, path: str, request: Request):
        started = time.monotonic()
        conn = connections.get(connection)
        proto: Protocol = PROTOCOLS[conn.protocol] if conn else FALLBACK
        record = {"connection": connection, "path": f"/{path}", "client": None,
                  "caller": request.headers.get("x-model-caller"), "session": request.headers.get("x-model-session"),
                  "agent_session": request.headers.get(proto.agent_session_header) if proto.agent_session_header
                  else None, "model": None}

        def refused(status: int, kind: str, message: str, headers: dict[str, str] | None = None) -> JSONResponse:
            if conn:
                counts[connection].refused += 1
            audit.info(json.dumps({**record, "status": status, "refused": kind, "detail": message,
                                   "duration_ms": round((time.monotonic() - started) * 1000)}))
            return proto.refuse(status, kind, message, headers)

        if conn is None:
            return refused(404, "not_found_error", f"no connection {connection!r} here")
        p = await principal(request)
        if isinstance(p, HTTPException):
            kind = "authentication_error" if p.status_code == 401 else "api_error"
            return refused(p.status_code, kind, str(p.detail), p.headers)
        record["client"] = p.service
        body = await read_limited(request, max_request_bytes)
        if body is None:
            return refused(413, "request_too_large", f"a request is at most {max_request_bytes} bytes")
        if body:
            model, why = requested_model(request, body)
            record["model"] = model
            if model is None:
                return refused(403, "permission_error", why or "unreadable request")
            if not access.may_call(p, connection, model):
                return refused(403, "permission_error", f"{p.service} may not use {connection}/{model}")
        elif not access.may_use(p, connection):
            return refused(403, "permission_error", f"{p.service} may not use the connection {connection!r}")

        credential, upstream = credentials[connection], upstreams[connection]
        url = f"{conn.upstream}/{path}" + (f"?{request.url.query}" if request.url.query else "")
        headers = {**request_headers(dict(request.headers)), "accept-encoding": "identity"}

        async def send() -> httpx.Response:
            req = upstream.build_request(request.method, url, headers={**headers, **await credential.headers()},
                                         content=body)
            return await upstream.send(req, stream=True)

        try:
            resp = await send()
            if resp.status_code == 401 and await credential.unauthorized():   # refreshed: once more
                await resp.aclose()
                resp = await send()
        except NotSignedIn as exc:
            logger.error("%s: %s", connection, exc)
            return refused(503, "api_error", f"model-provider has no usable credential for {connection!r}")
        except httpx.TimeoutException:
            return refused(504, "api_error", f"the upstream of {connection!r} didn't answer in time")
        except httpx.HTTPError as exc:
            logger.warning("%s: upstream unreachable (%s)", connection, type(exc).__name__)
            return refused(502, "api_error", f"the upstream of {connection!r} couldn't be reached")

        c = counts[connection]
        c.requests += 1
        for k, v in resp.headers.items():
            if proto.is_plan_header(k):
                c.plan[k.lower()] = v
        reader = proto.usage()
        reader.start(resp.headers.get("content-type", ""))
        request_id = next((resp.headers[h] for h in proto.request_id if h in resp.headers), None)

        async def stream():
            try:
                async for chunk in resp.aiter_raw():
                    reader.feed(chunk)
                    yield chunk
            finally:
                usage = reader.finish()
                c.tokens += usage.get("total_tokens", 0)
                audit.info(json.dumps({**record, "status": resp.status_code, "request_id": request_id,
                                       "usage": usage or None,
                                       "duration_ms": round((time.monotonic() - started) * 1000)}))

        back = {k: v for k, v in resp.headers.items() if proto.passes_back(k)}
        if request.method == "HEAD":
            await resp.aclose()
            return Response(status_code=resp.status_code, headers=back)
        return StreamingResponse(stream(), status_code=resp.status_code, headers=back,
                                 background=BackgroundTask(resp.aclose))

    return app
