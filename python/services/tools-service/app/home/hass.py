"""tools-service → Home Assistant (tools.md TL22), as the `agent` user with its long-lived token.

    REST       GET  /api/                         is it up, and does it take the token (health)
               GET  /api/states                   every entity's state and name
               GET  /api/states/<entity>          one entity's state
               POST /api/services/<domain>/turn_on|turn_off   an action (5.8): the states it changed
    WebSocket  /api/websocket                     the registries: which entities exist, their fixed ids,
                                                  areas, categories, labels, aliases (TL18). REST has none
                                                  of these, and HA's template API needs an administrator

The registry commands used are HA's read-only lists (`config/{entity,device,area}_registry/list`,
`config/entity_registry/get_entries`): none needs an administrator, which the `agent` user isn't.

The token is a file (`/run/secrets/home_assistant_token`, delivered from OpenBao by every deploy), read at
each request: a rotated token (home-assistant.md "Operating it") applies from the deploy that writes it,
which doesn't restart the container for a changed secret. It goes only to Home Assistant (the
Authorization header, the WebSocket's auth message): never logged, never in an error or a result.
Every read is bounded by the timeout (3 s), so a slow or down HA never holds a voice turn. An action has
its own (8 s): HA answers it once the device has (a Bluetooth press, its retries included).
"""

from __future__ import annotations

import asyncio
import itertools
import json
import logging
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, AsyncIterator, Callable

import httpx
from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import WebSocketException

from app.registry import ToolError

# websockets logs every frame at DEBUG, the auth message (and its token) among them: its logger stays at INFO
# whatever the service's level.
_WS_LOG = logging.getLogger("app.home.websocket")
_WS_LOG.setLevel(logging.INFO)
REFUSED = "Home Assistant refused tools-service's token"


@dataclass(frozen=True)
class Registries:
    entities: list[dict[str, Any]]                       # config/entity_registry/list
    devices: list[dict[str, Any]]                        # config/device_registry/list
    areas: list[dict[str, Any]]                          # config/area_registry/list
    extended: dict[str, dict[str, Any] | None] = field(default_factory=dict)   # get_entries: aliases


class Commands:
    """One authenticated WebSocket connection: HA's commands, answered in order (no subscriptions)."""

    def __init__(self, ws: ClientConnection):
        self.ws, self._ids = ws, itertools.count(1)

    async def _receive(self) -> dict:
        return json.loads(await self.ws.recv())

    async def authenticate(self, token: str) -> None:
        if (await self._receive()).get("type") != "auth_required":
            raise ValueError("no auth_required")
        await self.ws.send(json.dumps({"type": "auth", "access_token": token}))
        if (await self._receive()).get("type") != "auth_ok":
            raise ToolError(REFUSED, 500)

    async def command(self, type_: str, **fields) -> Any:
        msg_id = next(self._ids)
        await self.ws.send(json.dumps({"id": msg_id, "type": type_, **fields}))
        while True:
            reply = await self._receive()
            if reply.get("id") == msg_id and reply.get("type") == "result":
                break
        if not reply.get("success"):
            code = (reply.get("error") or {}).get("code", "error")
            raise ToolError(f"Home Assistant refused {type_} ({code})")
        return reply["result"]


class HomeAssistant:
    def __init__(self, http: httpx.AsyncClient, token_file: Path, *, timeout: float = 3.0,
                 action_timeout: float = 8.0):
        self.http = http                                   # base_url = Home Assistant, the same timeout
        self.token_file, self.timeout, self.action_timeout = token_file, timeout, action_timeout
        self.ws_url = str(http.base_url.copy_with(scheme={"https": "wss"}.get(http.base_url.scheme, "ws"),
                                                  path="/api/websocket"))

    def _token(self) -> str:
        try:
            token = self.token_file.read_text().strip()
        except OSError:
            token = ""
        if not token:
            raise ToolError("Home Assistant isn't set up for tools-service (no token)", 503)
        return token

    async def _request(self, method: str, path: str, **kwargs) -> httpx.Response:
        token = self._token()
        try:
            r = await self.http.request(method, path, headers={"Authorization": f"Bearer {token}"}, **kwargs)
        except httpx.TimeoutException as e:
            if method == "POST":
                raise ToolError("Home Assistant didn't confirm the action in time: it may still happen", 504) from None
            raise ToolError(f"Home Assistant is unreachable ({type(e).__name__})") from None
        except httpx.HTTPError as e:
            raise ToolError(f"Home Assistant is unreachable ({type(e).__name__})") from None
        if r.status_code in (401, 403):
            raise ToolError(REFUSED, 500)
        return r

    async def _get(self, path: str) -> httpx.Response:
        return await self._request("GET", path)

    async def state(self, entity: str) -> dict | None:
        """One entity's state object, or None if HA has no such entity."""
        r = await self._get(f"/api/states/{entity}")
        if r.status_code == 404:
            return None
        if r.status_code != 200:
            raise ToolError(f"Home Assistant answered {r.status_code}")
        return r.json()

    async def turn(self, entity: str, on: bool) -> list[dict]:
        """`<domain>.turn_on` or `turn_off` on one entity; HA answers once done, with the states it changed
        (none when the entity already was so)."""
        domain = entity.split(".", 1)[0]
        r = await self._request("POST", f"/api/services/{domain}/{'turn_on' if on else 'turn_off'}",
                                json={"entity_id": entity}, timeout=self.action_timeout)
        if r.status_code != 200:
            raise ToolError(f"Home Assistant refused the action ({r.status_code})")
        return r.json()

    async def states(self) -> dict[str, dict]:
        """Every entity's state object (`state`, `attributes.friendly_name`, ...), by entity id."""
        r = await self._get("/api/states")
        if r.status_code != 200:
            raise ToolError(f"Home Assistant answered {r.status_code}")
        return {s["entity_id"]: s for s in r.json()}

    @asynccontextmanager
    async def websocket(self) -> AsyncIterator[Commands]:
        """An authenticated WebSocket session; the whole session within the timeout."""
        token = self._token()
        try:
            async with asyncio.timeout(self.timeout):
                async with connect(self.ws_url, logger=_WS_LOG, open_timeout=None, close_timeout=1,
                                   max_size=2**24, user_agent_header="steven-universe-tools-service") as ws:
                    commands = Commands(ws)
                    await commands.authenticate(token)
                    yield commands
        except ToolError:
            raise
        except (OSError, TimeoutError, WebSocketException, ValueError, KeyError) as e:
            raise ToolError(f"Home Assistant is unreachable ({type(e).__name__})") from None

    async def registries(self, wanted: Callable[[dict], bool]) -> Registries:
        """The entity, device and area registries, and the extended entries (aliases) of the `wanted` entities."""
        async with self.websocket() as ha:
            entities = await ha.command("config/entity_registry/list")
            devices = await ha.command("config/device_registry/list")
            areas = await ha.command("config/area_registry/list")
            ids = [e["entity_id"] for e in entities if wanted(e)]
            extended = await ha.command("config/entity_registry/get_entries", entity_ids=ids) if ids else {}
        return Registries(entities, devices, areas, extended)

    async def health(self) -> dict:
        """For tools-service's /health: is HA reached, and does it accept the token. Never raises."""
        try:
            r = await self._get("/api/")
        except ToolError as e:
            return {"configured": e.status != 503, "reached": e.status == 500, "token_accepted": False}
        return {"configured": True, "reached": True, "token_accepted": r.status_code == 200}
