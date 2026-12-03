"""The model route: `/model/{path}` to OpenAI's Responses API with your login (C11), within budget (C13).

Two ways to the model (model-provider.md CP2):
- **through model-provider** (`AGENT_MODEL_PROVIDER_URL` set): the upstream is model-provider's
  `chatgpt` connection; the upstream client carries agent-service's own token (`TokenClient.auth`,
  renewed once on model-provider's 401), and the route adds who asked, `X-Model-Caller` (the session's
  owner) and `X-Model-Session`, recorded there (MP4). No login header leaves agent-service.
- **direct** (empty, the rollback): OpenAI with the broker's headers.

A pass-through with four jobs:
- swap the capability for the real credential (the broker's headers, or model-provider's token); an
  upstream 401 refreshes the login once (the broker owns it in both ways, until CP2's 2.4) and retries;
- enforce the profile's pinned model, failing closed on a body it can't read;
- refuse once the running turn is over its token budget (one `error {code: budget}` to the caller);
- count the tokens of every response it relays: the `usage` of the Responses API's final event.
  OpenAI's figures, never the sandbox's, so a compromised sandbox can't spend past its budget.

Refusals use OpenAI's error shape, so Codex shows the message, and 403, not 429: Codex retries a 429.
"""

from __future__ import annotations

import json
import logging
from typing import Any

import httpx
from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, StreamingResponse
from starlette.background import BackgroundTask

from service_auth.errors import TokenRequestError

from app.broker import ModelLogin, NotSignedIn
from app.gateway.pairing import read_limited
from app.protocol import events as b
from app.sessions import Live, Sessions

logger = logging.getLogger(__name__)

MODEL_MAX_BYTES = 16 << 20                              # one model request (the whole context)
# Never forwarded upstream: the sandbox's credential, the proxy's stamp, hop-by-hop headers, and
# model-provider's caller headers (only the route sets them: a sandbox can't name another caller).
DROP_HEADERS = {"host", "authorization", "x-api-key", "chatgpt-account-id", "content-length", "connection",
                "accept-encoding", "x-sandbox-id", "x-forwarded-for", "x-real-ip", "x-model-caller",
                "x-model-session"}
# Passed back to Codex: content, request ids, and the plan's usage and rate-limit figures.
PASS_PREFIXES = ("content-type", "content-encoding", "retry-after", "x-request-id", "x-codex-", "x-ratelimit-",
                 "openai-")
FINAL_EVENTS = (b"response.completed", b"response.incomplete", b"response.failed")


def build_router(sessions: Sessions, login: ModelLogin, upstream: httpx.AsyncClient, runtime, *,
                 via_provider: bool = False) -> APIRouter:
    """`via_provider`: `upstream` is model-provider's connection, its client carrying agent-service's token."""
    router = APIRouter()

    @router.api_route("/model/{path:path}", methods=["GET", "POST"])
    async def model(path: str, request: Request, live: Live = Depends(runtime)):
        profile = sessions.profiles[live.profile]
        if live.turn_tokens >= profile.limits.max_turn_tokens:
            await over_budget(live, profile.limits.max_turn_tokens)
            return refuse(403, "budget_exceeded",
                          f"this turn has used its {profile.limits.max_turn_tokens} tokens (the profile's budget)")
        body = await read_limited(request, MODEL_MAX_BYTES)
        wrong = wrong_model(request, body, profile.model)
        if wrong is not None:
            logger.warning("session %s: model %r refused (the profile allows %r)", live.session_id, wrong,
                           profile.model)
            return refuse(403, "model_not_allowed", f"this session may only use {profile.model}")

        headers = {k: v for k, v in request.headers.items() if k.lower() not in DROP_HEADERS}
        headers["accept-encoding"] = "identity"      # plain bytes back: relayed untouched, and readable

        def credential() -> dict[str, str]:
            if via_provider:
                return {"x-model-caller": live.owner, "x-model-session": str(live.session_id)}
            return login.headers()

        async def send() -> httpx.Response:
            req = upstream.build_request(request.method, f"/{path}", params=request.query_params,
                                         headers={**headers, **credential()}, content=body)
            return await upstream.send(req, stream=True)

        try:
            resp = await send()
            if resp.status_code == 401:              # the login expired: refresh once, then retry
                await resp.aclose()
                await login.refresh()
                resp = await send()
        except NotSignedIn as exc:
            logger.error("model route: %s", exc)
            return refuse(503, "no_login", "the gateway has no model login")
        except TokenRequestError as exc:              # through model-provider: no token from auth-service
            logger.error("model route: no token for model-provider (%s)", exc)
            return refuse(503, "no_token", "the gateway couldn't get a token for the model provider")
        except httpx.HTTPError as exc:
            logger.warning("model route: upstream unreachable (%r)", exc)
            return refuse(502, "upstream_unreachable", "the model provider couldn't be reached")

        counter = UsageCounter()

        async def relay():
            try:
                async for chunk in resp.aiter_raw():
                    counter.feed(chunk)
                    yield chunk
            finally:
                live.turn_tokens += counter.tokens
                logger.info("session %s: model %s /%s -> %s (%d tokens; turn %d/%d)", live.session_id,
                            request.method, path, resp.status_code, counter.tokens, live.turn_tokens,
                            profile.limits.max_turn_tokens)

        passthrough = {k: v for k, v in resp.headers.items() if k.lower().startswith(PASS_PREFIXES)}
        return StreamingResponse(relay(), status_code=resp.status_code, headers=passthrough,
                                 background=BackgroundTask(resp.aclose))

    async def over_budget(live: Live, limit: int) -> None:
        """Tell the caller once per turn (an `error` event); the runtime's turn then fails on the 403."""
        if live.over_budget:
            return
        live.over_budget = True
        logger.warning("session %s: turn over its token budget (%d)", live.session_id, limit)
        await sessions.log.append(live.session_id, [b.new_event(
            b.Error(code=b.ErrorCode.BUDGET, message=f"this turn used its {limit} tokens"), turn_id=live.turn_id)])

    return router


def wrong_model(request: Request, body: bytes, allowed: str | None) -> str | None:
    """The model a request asks for, if the profile pins another one. Fails closed: a body the
    gateway can't read (compressed, not JSON) counts as wrong when a model is pinned."""
    if allowed is None or request.method != "POST" or not body:
        return None
    if request.headers.get("content-encoding", "identity").lower() != "identity":
        return "(unreadable: compressed)"
    try:
        asked = json.loads(body).get("model")
    except (ValueError, AttributeError):
        return "(unreadable)"
    return None if asked == allowed else str(asked)


def refuse(status: int, kind: str, message: str) -> JSONResponse:
    """An error in OpenAI's shape, so Codex shows the message."""
    return JSONResponse({"error": {"type": kind, "message": message}}, status_code=status)


class UsageCounter:
    """Reads the Responses API's server-sent events as they pass and adds up the `usage` of each
    response's final event. The bytes themselves are relayed untouched."""

    def __init__(self) -> None:
        self.tokens = 0
        self._buffer = b""

    def feed(self, chunk: bytes) -> None:
        self._buffer += chunk
        *lines, self._buffer = self._buffer.split(b"\n")
        for line in lines:
            if line.startswith(b"data:") and any(e in line for e in FINAL_EVENTS):
                self._count(line[5:])

    def _count(self, data: bytes) -> None:
        try:
            event: dict[str, Any] = json.loads(data)
            usage = (event.get("response") or {}).get("usage") or {}
            self.tokens += int(usage.get("total_tokens") or 0)
        except (ValueError, TypeError, AttributeError):
            pass
