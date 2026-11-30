"""HA's WebSocket API, for real: a local server speaking its protocol (auth_required, auth, auth_ok or
auth_invalid, then numbered commands answered by `result` messages), and the client's registries() on it."""

import asyncio
import json
import logging

import httpx
import pytest
from websockets.asyncio.server import serve

from app.home.devices import exposed
from app.home.hass import HomeAssistant
from app.registry import ToolError
from tests.conftest import HA_TOKEN, FakeHomeAssistant
from tests.test_mcp import anyio_backend  # noqa: F401


def ha_server(fake: FakeHomeAssistant, *, delay: float = 0.0, refuse: set[str] = frozenset()):
    async def handler(ws):
        await ws.send(json.dumps({"type": "auth_required", "ha_version": "2026.11.0"}))
        auth = json.loads(await ws.recv())
        if auth.get("access_token") != HA_TOKEN:
            await ws.send(json.dumps({"type": "auth_invalid", "message": "Invalid access token or password"}))
            return
        await ws.send(json.dumps({"type": "auth_ok", "ha_version": "2026.11.0"}))
        async for raw in ws:
            msg = json.loads(raw)
            await asyncio.sleep(delay)
            await ws.send(json.dumps({"id": msg["id"], "type": "event", "event": {}}))   # not ours: skipped
            if msg["type"] in refuse:
                reply = {"id": msg["id"], "type": "result", "success": False,
                         "error": {"code": "unauthorized", "message": "Unauthorized"}}
            else:
                fields = {k: v for k, v in msg.items() if k not in ("id", "type")}
                reply = {"id": msg["id"], "type": "result", "success": True,
                         "result": fake.command(msg["type"], **fields)}
            await ws.send(json.dumps(reply))
    quiet = logging.getLogger("tests.ha_server")        # the fake's own frame log would show the token it's sent
    quiet.setLevel(logging.INFO)
    return serve(handler, "127.0.0.1", 0, logger=quiet)


def client(port: int, token_file, timeout: float = 3.0) -> HomeAssistant:
    return HomeAssistant(httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}"), token_file, timeout=timeout)


def port_of(server) -> int:
    return next(iter(server.sockets)).getsockname()[1]


@pytest.mark.anyio
async def test_the_registries_over_the_websocket(token_file, caplog):
    caplog.set_level(logging.DEBUG)
    fake = FakeHomeAssistant()
    async with ha_server(fake) as server:
        hass = client(port_of(server), token_file)
        assert hass.ws_url == f"ws://127.0.0.1:{port_of(server)}/api/websocket"
        reg = await hass.registries(exposed)
    assert [e["id"] for e in reg.entities] == [e["id"] for e in fake.entities]
    assert reg.areas == fake.areas and reg.devices == fake.devices
    assert reg.extended["switch.bedroom_bed_room_light_switch"]["aliases"] == ["bedroom light", None]
    assert HA_TOKEN not in caplog.text                      # not even websockets' frame log at DEBUG


@pytest.mark.anyio
async def test_a_refused_token(token_file):
    token_file.write_text("revoked")
    async with ha_server(FakeHomeAssistant()) as server:
        with pytest.raises(ToolError) as e:
            await client(port_of(server), token_file).registries(exposed)
    assert e.value.status == 500 and "revoked" not in e.value.message


@pytest.mark.anyio
async def test_a_refused_command_names_it(token_file):
    async with ha_server(FakeHomeAssistant(), refuse={"config/area_registry/list"}) as server:
        with pytest.raises(ToolError, match=r"refused config/area_registry/list \(unauthorized\)") as e:
            await client(port_of(server), token_file).registries(exposed)
    assert e.value.status == 502


@pytest.mark.anyio
async def test_too_slow_is_unreachable(token_file):
    async with ha_server(FakeHomeAssistant(), delay=0.5) as server:
        with pytest.raises(ToolError, match="unreachable") as e:
            await client(port_of(server), token_file, timeout=0.3).registries(exposed)
    assert e.value.status == 502


@pytest.mark.anyio
async def test_nothing_listening_is_unreachable(token_file):
    async with ha_server(FakeHomeAssistant()) as server:
        port = port_of(server)
    with pytest.raises(ToolError, match="unreachable"):
        await client(port, token_file).registries(exposed)
