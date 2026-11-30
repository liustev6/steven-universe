"""tools-service → Home Assistant (tools.md TL22): HA's REST API with the `agent` user's long-lived token.

    GET  /api/                       is it up, and does it take the token (health)
    GET  /api/states/<entity>        one device's state

The token is a file (`/run/secrets/home_assistant_token`, delivered from OpenBao by every deploy), read at
each request: a rotated token (home-assistant.md "Operating it") applies from the deploy that writes it,
which doesn't restart the container for a changed secret. It's sent only as the Authorization header to
Home Assistant: never logged, never in an error or a result.
Every request has the client's 3-second timeout, so a slow or down HA never holds a voice turn.
"""

from __future__ import annotations

from pathlib import Path

import httpx

from app.registry import ToolError


class HomeAssistant:
    def __init__(self, http: httpx.AsyncClient, token_file: Path):
        self.http = http                                   # base_url = Home Assistant, timeout 3 s
        self.token_file = token_file

    def _token(self) -> str | None:
        try:
            return self.token_file.read_text().strip() or None
        except OSError:
            return None

    async def _get(self, path: str) -> httpx.Response:
        token = self._token()
        if token is None:
            raise ToolError("Home Assistant isn't set up for tools-service (no token)", 503)
        try:
            r = await self.http.get(path, headers={"Authorization": f"Bearer {token}"})
        except httpx.HTTPError as e:
            raise ToolError(f"Home Assistant is unreachable ({type(e).__name__})") from None
        if r.status_code in (401, 403):
            raise ToolError("Home Assistant refused tools-service's token", 500)
        return r

    async def state(self, entity: str) -> dict | None:
        """The entity's state object (`state`, `attributes`, `last_changed`), or None if HA has no such entity."""
        r = await self._get(f"/api/states/{entity}")
        if r.status_code == 404:
            return None
        if r.status_code != 200:
            raise ToolError(f"Home Assistant answered {r.status_code}")
        return r.json()

    async def health(self) -> dict:
        """For tools-service's /health: is HA reached, and does it accept the token. Never raises."""
        try:
            r = await self._get("/api/")
        except ToolError as e:
            return {"configured": e.status != 503, "reached": e.status == 500, "token_accepted": False}
        return {"configured": True, "reached": True, "token_accepted": r.status_code == 200}
