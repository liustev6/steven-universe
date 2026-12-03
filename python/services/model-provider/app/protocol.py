"""What every protocol has in common (MP6–MP8). Each provider's own shape lives in its folder:
app/openai/responses.py (Codex) and app/claude/messages.py (Claude Code); app/providers.py lists them.

Nothing here changes a byte of what's relayed: a usage reader watches the stream as it passes.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, Callable

from fastapi.responses import JSONResponse

# Never sent upstream, whatever the protocol: the caller's credential, our own headers, hop-by-hop
# headers (MP7).
DROP_REQUEST = {"host", "authorization", "x-api-key", "content-length", "connection", "keep-alive",
                "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "accept-encoding",
                "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "x-sandbox-id"}
DROP_REQUEST_PREFIXES = ("x-model-",)


def request_headers(incoming: dict[str, str]) -> dict[str, str]:
    """What the caller sent, minus what never goes upstream (MP7): everything else passes unchanged."""
    return {k: v for k, v in incoming.items()
            if k.lower() not in DROP_REQUEST and not k.lower().startswith(DROP_REQUEST_PREFIXES)}


def as_int(value: Any) -> int:
    return int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else 0


class UsageReader:
    """Reads server-sent events (or a JSON body) as they pass; `usage` once the response is over.
    A provider says where its usage is: `_sse_event` for each event, `_json` for a whole body."""

    def __init__(self) -> None:
        self._buffer = b""
        self._body = bytearray()
        self._sse: bool | None = None
        self.usage: dict[str, int] = {}

    def start(self, content_type: str) -> None:
        """Event stream or JSON, by the content type; without one (ChatGPT's Codex endpoint sends none),
        by the first bytes: `{` or `[` is JSON, anything else server-sent events."""
        kind = content_type.split(";")[0].strip().lower()
        if kind == "text/event-stream":
            self._sse = True
        elif kind == "application/json" or kind.endswith("+json"):
            self._sse = False
        else:
            self._sse = None

    def feed(self, chunk: bytes) -> None:
        if self._sse is None:
            first = chunk.lstrip()
            if not first:                                  # only whitespace so far: nothing to read yet
                return
            self._sse = not first.startswith((b"{", b"["))
        if self._sse is False:
            if len(self._body) < 1 << 20:                  # a JSON body's usage: kept up to 1 MiB
                self._body += chunk
            return
        self._buffer += chunk
        *lines, self._buffer = self._buffer.split(b"\n")
        for line in lines:
            line = line.rstrip(b"\r")
            if line.startswith(b"data:"):
                self._event(line[5:].strip())

    def finish(self) -> dict[str, int]:
        if self._sse is False and self._body:
            try:
                self._json(json.loads(bytes(self._body)))
            except (ValueError, TypeError, AttributeError):
                pass
        elif self._buffer.startswith(b"data:"):            # a last event without its newline
            self._event(self._buffer[5:].strip())
            self._buffer = b""
        return self.usage

    def _event(self, data: bytes) -> None:
        if not data or data == b"[DONE]":
            return
        try:
            event = json.loads(data)
        except ValueError:
            return
        if isinstance(event, dict):
            try:
                self._sse_event(event)
            except (TypeError, ValueError, AttributeError):
                pass

    def _sse_event(self, event: dict[str, Any]) -> None:
        raise NotImplementedError

    def _json(self, body: dict[str, Any]) -> None:
        raise NotImplementedError


@dataclass(frozen=True)
class Protocol:
    name: str                                           # as connections.yaml names it
    pass_back: tuple[str, ...]                          # response headers relayed to the caller (prefixes)
    request_id: tuple[str, ...]                         # where the upstream puts its request id
    plan_headers: tuple[str, ...]                       # the plan's windows (prefixes): figures, never secrets
    agent_session_header: str | None                    # the agent's own session id, for the audit line
    usage: Callable[[], UsageReader]
    _refusal: Callable[[str, str], dict[str, Any]]

    def refuse(self, status: int, kind: str, message: str, headers: dict[str, str] | None = None) -> JSONResponse:
        """A refusal of model-provider's own, in this protocol's error shape (MP6)."""
        return JSONResponse(self._refusal(kind, message), status_code=status, headers=headers)

    def passes_back(self, header: str) -> bool:
        return header.lower().startswith(self.pass_back)

    def is_plan_header(self, header: str) -> bool:
        return header.lower().startswith(self.plan_headers)
