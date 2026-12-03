"""Codex's protocol, OpenAI's Responses API (`openai-responses`): refusals `{"error": {...}}`, usage in
the final `response.*` event."""

from __future__ import annotations

from typing import Any

from app.protocol import Protocol, UsageReader, as_int


class ResponsesUsage(UsageReader):
    """The `usage` of each `response.completed` / `.incomplete` / `.failed`."""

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
            "input_tokens": as_int(usage.get("input_tokens")),
            "cached_input_tokens": as_int((usage.get("input_tokens_details") or {}).get("cached_tokens")),
            "output_tokens": as_int(usage.get("output_tokens")),
            "reasoning_tokens": as_int((usage.get("output_tokens_details") or {}).get("reasoning_tokens")),
            "total_tokens": as_int(usage.get("total_tokens")),
        }
        for k, v in figures.items():                      # a stream may hold more than one response
            self.usage[k] = self.usage.get(k, 0) + v


RESPONSES = Protocol(
    name="openai-responses",
    pass_back=("content-type", "x-request-id", "x-codex-", "x-ratelimit-", "openai-", "retry-after"),
    request_id=("x-request-id",),
    # The ChatGPT plan's 5-hour and weekly windows, as its Codex endpoint sends them; not every x-codex-
    # header: x-codex-turn-state is a conversation's encrypted state, no plan figure.
    plan_headers=("x-codex-primary-", "x-codex-secondary-", "x-codex-plan-type", "x-codex-active-limit",
                  "x-codex-credits-"),
    agent_session_header=None,
    usage=ResponsesUsage,
    _refusal=lambda kind, message: {"error": {"type": kind, "code": kind, "message": message}},
)
