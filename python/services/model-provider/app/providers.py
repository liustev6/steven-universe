"""The providers model-provider knows, by the names connections.yaml uses. Each provider's code lives
in its own folder (app/openai/, app/claude/); this is the only place that lists them."""

from __future__ import annotations

from typing import Callable

from app.claude import token as claude_token
from app.claude.messages import MESSAGES
from app.credential import Credential
from app.openai import login as openai_login
from app.openai.responses import RESPONSES
from app.protocol import Protocol

PROTOCOLS: dict[str, Protocol] = {p.name: p for p in (RESPONSES, MESSAGES)}
FALLBACK = RESPONSES                                   # the shape of a refusal on an unknown connection

# credential kind -> its constructor: (connection, settings, auth-service token client) -> Credential
CREDENTIALS: dict[str, Callable[..., Credential]] = {
    "chatgpt-login": openai_login.from_connection,
    "token-file": claude_token.from_connection,
}
