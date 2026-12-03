"""Claude Code's protocol, Anthropic's Messages API (`anthropic-messages`): refusals
`{"type": "error", "error": {...}}`; usage in `message_start` and the last `message_delta`.
`anthropic-beta` and `anthropic-version` pass upstream verbatim (app.protocol drops neither)."""

from __future__ import annotations

from typing import Any

from app.protocol import Protocol, UsageReader, as_int


class MessagesUsage(UsageReader):
    """`message_start` carries the input (and cache) tokens; every `message_delta` carries the output
    tokens so far (cumulative: the last one counts, never a sum)."""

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
        for key in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"):
            if usage.get(key) is not None:
                self.usage[key] = as_int(usage[key])
        self.usage["total_tokens"] = sum(self.usage.get(k, 0) for k in (
            "input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"))


MESSAGES = Protocol(
    name="anthropic-messages",
    pass_back=("content-type", "request-id", "anthropic-", "retry-after", "x-should-retry"),
    request_id=("request-id",),
    plan_headers=("anthropic-ratelimit-unified-",),     # the Claude plan's windows
    agent_session_header="x-claude-code-session-id",
    usage=MessagesUsage,
    _refusal=lambda kind, message: {"type": "error", "error": {"type": kind, "message": message}},
)
