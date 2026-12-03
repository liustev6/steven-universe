"""The two protocols model-provider relays (MP2, MP6–MP8), each in its own shape:

    openai-responses     Codex          refusals {"error": {...}}; usage in the final response.* event
    anthropic-messages   Claude Code    refusals {"type": "error", "error": {...}}; usage in message_start
                                        and the last message_delta (its counts are cumulative)

Nothing here changes a byte of what's relayed: the usage readers watch the stream as it passes.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, Callable

from fastapi.responses import JSONResponse

# Never sent upstream: the caller's credential, our own headers, hop-by-hop headers (MP7).
DROP_REQUEST = {"host", "authorization", "x-api-key", "content-length", "connection", "keep-alive",
                "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "accept-encoding",
                "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "x-sandbox-id"}
DROP_REQUEST_PREFIXES = ("x-model-",)


class UsageReader:
    """Reads server-sent events (or a JSON body) as they pass; `tokens` once the response is over."""

    def __init__(self) -> None:
        self._buffer = b""
        self._body = bytearray()
        self._sse: bool | None = None
        self.usage: dict[str, int] = {}

    def start(self, content_type: str) -> None:
        self._sse = content_type.split(";")[0].strip().lower() == "text/event-stream"

    def feed(self, chunk: bytes) -> None:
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


def _int(value: Any) -> int:
    return int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else 0


class ResponsesUsage(UsageReader):
    """OpenAI's Responses API: the `usage` of each `response.completed` / `.incomplete` / `.failed`."""

    FINAL = ("response.completed", "response.incomplete", "response.failed")

    def _sse_event(self, event: dict[str, Any]) -> None:
        if event.get("type") in self.FINAL:
            self._add((event.get("response") or {}).get("usage"))

    def _json(self, body: dict[str, Any]) -> None:
        self._add(body.get("usage"))

    def _add(self, usage: Any) -> None:
        if not isinstance(usage, dict):
            return
        figures = {
            "input_tokens": _int(usage.get("input_tokens")),
            "cached_input_tokens": _int((usage.get("input_tokens_details") or {}).get("cached_tokens")),
            "output_tokens": _int(usage.get("output_tokens")),
            "reasoning_tokens": _int((usage.get("output_tokens_details") or {}).get("reasoning_tokens")),
            "total_tokens": _int(usage.get("total_tokens")),
        }
        for k, v in figures.items():                      # a stream may hold more than one response
            self.usage[k] = self.usage.get(k, 0) + v


class MessagesUsage(UsageReader):
    """Anthropic's Messages API: `message_start` carries the input (and cache) tokens; every
    `message_delta` carries the output tokens so far (cumulative: the last one counts, never a sum)."""

    def _sse_event(self, event: dict[str, Any]) -> None:
        kind = event.get("type")
        if kind == "message_start":
            self._set((event.get("message") or {}).get("usage"))
        elif kind == "message_delta":
            self._set(event.get("usage"))

    def _json(self, body: dict[str, Any]) -> None:
        self._set(body.get("usage"))

    def _set(self, usage: Any) -> None:
        if not isinstance(usage, dict):
            return
        for ours, theirs in (("input_tokens", "input_tokens"), ("cache_read_input_tokens", "cache_read_input_tokens"),
                             ("cache_creation_input_tokens", "cache_creation_input_tokens"),
                             ("output_tokens", "output_tokens")):
            if theirs in usage and usage[theirs] is not None:
                self.usage[ours] = _int(usage[theirs])
        self.usage["total_tokens"] = sum(self.usage.get(k, 0) for k in (
            "input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"))


@dataclass(frozen=True)
class Protocol:
    name: str
    pass_back: tuple[str, ...]                          # response headers relayed to the caller (prefixes)
    request_id: tuple[str, ...]                         # where the upstream puts its request id
    usage: Callable[[], UsageReader]
    _refusal: Callable[[str, str], dict[str, Any]]

    def refuse(self, status: int, kind: str, message: str, headers: dict[str, str] | None = None) -> JSONResponse:
        """A refusal of model-provider's own, in this protocol's error shape (MP6)."""
        return JSONResponse(self._refusal(kind, message), status_code=status, headers=headers)

    def passes_back(self, header: str) -> bool:
        return header.lower().startswith(self.pass_back)


OPENAI_RESPONSES = Protocol(
    name="openai-responses",
    pass_back=("content-type", "x-request-id", "x-codex-", "x-ratelimit-", "openai-", "retry-after"),
    request_id=("x-request-id",),
    usage=ResponsesUsage,
    _refusal=lambda kind, message: {"error": {"type": kind, "code": kind, "message": message}},
)

ANTHROPIC_MESSAGES = Protocol(
    name="anthropic-messages",
    pass_back=("content-type", "request-id", "anthropic-", "retry-after", "x-should-retry"),
    request_id=("request-id",),
    usage=MessagesUsage,
    _refusal=lambda kind, message: {"type": "error", "error": {"type": kind, "message": message}},
)

PROTOCOLS = {p.name: p for p in (OPENAI_RESPONSES, ANTHROPIC_MESSAGES)}


def request_headers(incoming: dict[str, str]) -> dict[str, str]:
    """What the caller sent, minus what never goes upstream (MP7): everything else passes unchanged,
    `anthropic-beta` and `anthropic-version` verbatim."""
    return {k: v for k, v in incoming.items()
            if k.lower() not in DROP_REQUEST and not k.lower().startswith(DROP_REQUEST_PREFIXES)}
