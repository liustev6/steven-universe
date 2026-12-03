"""What a connection's credential looks like to the relay (MP9). Each provider's own lives in its folder:
app/openai/login.py (your ChatGPT login) and app/claude/token.py (your Claude plan's setup-token).

Credentials never leave their module except as the headers of an upstream request: never in a log,
an error or a status (a status shows ages and states only).
"""

from __future__ import annotations

from typing import Any, Protocol


class NotSignedIn(RuntimeError):
    """No usable credential for a connection."""


class Credential(Protocol):
    """Made by its provider's `from_connection(connection, settings, tokens)` (app/providers.py)."""

    async def headers(self) -> dict[str, str]: ...        # raises NotSignedIn
    async def unauthorized(self) -> bool: ...              # after an upstream 401: True if worth one retry
    def status(self) -> dict[str, Any]: ...
    async def run(self) -> None: ...                       # its background work while the service runs
    async def aclose(self) -> None: ...
