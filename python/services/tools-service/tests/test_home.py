"""The home tools (tools.md TL18–TL22): home.yaml, Home Assistant's client, home/devices on both interfaces."""

import json
import logging
from pathlib import Path

import pytest

from app.home.devices import load_devices
from tests.conftest import HA_TOKEN, bearer
from tests.test_mcp import anyio_backend, session  # noqa: F401  (the fixture, used by @pytest.mark.anyio)

REPO = Path(__file__).resolve().parents[4]


def write(tmp_path, text: str) -> Path:
    path = tmp_path / "home.yaml"
    path.write_text(text)
    return path


def test_the_deployed_home_yaml_is_valid():
    devices = load_devices(REPO / "infra/services/tools-service/home.yaml")
    assert devices and all(d.kind == "switch" for d in devices)


@pytest.mark.parametrize("text, error", [
    ("devices:\n  - {id: a, entity: switch.a, name: a, area: x, kind: switch}\n"
     "  - {id: a, entity: switch.b, name: b, area: x, kind: switch}\n", r"listed twice \(id\)"),
    ("devices:\n  - {id: a, entity: lock.front, name: a, area: x, kind: switch}\n", "can't be a lock"),
    ("devices:\n  - {id: a, entity: switch.a, name: a, area: x, kind: garage}\n", "kind"),
    ("devices:\n  - {id: Bad-Id, entity: switch.a, name: a, area: x, kind: switch}\n", "id"),
    ("devices:\n  - {id: a, entity: ../api/config, name: a, area: x, kind: switch}\n", "entity"),
    ("devices:\n  - {id: a, entity: switch.a, name: a, area: x, kind: switch, extra: 1}\n", "extra"),
])
def test_a_bad_home_yaml_stops_the_service(tmp_path, text, error):
    with pytest.raises(ValueError, match=error):
        load_devices(write(tmp_path, text))


def test_no_file_stops_the_service(tmp_path):
    with pytest.raises(ValueError):
        load_devices(tmp_path / "missing.yaml")


def test_devices_with_their_live_state(api, issuer, home):
    r = api.get("/v1/home/devices", headers=bearer(issuer.token("pi-server", ["home/devices"])))
    assert r.status_code == 200
    assert r.json()["devices"] == [
        {"id": "bedroom_light", "name": "bedroom light", "area": "bedroom", "kind": "switch",
         "state": {"on": True, "available": True}, "tool": None},          # home/switch_set: 5.8
        {"id": "kitchen_light", "name": "kitchen light", "area": "kitchen", "kind": "switch",
         "state": {"on": None, "available": False}, "tool": None},         # HA can't reach it
        {"id": "gone", "name": "old plug", "area": "hall", "kind": "switch",
         "state": {"on": None, "available": False}, "tool": None},         # not in HA (any more)
    ]
    assert all(req.headers["authorization"] == f"Bearer {HA_TOKEN}" for req in home.requests)
    assert sorted(req.url.path for req in home.requests) == [
        "/api/states/light.kitchen", "/api/states/switch.bedroom_light", "/api/states/switch.removed_from_ha"]


def test_a_switch_off(api, issuer, home):
    home.states["switch.bedroom_light"] = "off"
    r = api.get("/v1/home/devices", headers=bearer(issuer.token("pi-server", ["home/"])))
    assert r.json()["devices"][0]["state"] == {"on": False, "available": True}


def test_not_granted_is_403(api, issuer, home):
    r = api.get("/v1/home/devices", headers=bearer(issuer.token("pi-server", ["weather/"])))
    assert r.status_code == 403 and home.requests == []


def test_home_assistant_down_is_502_and_health_says_so(api, issuer, home):
    home.down = True
    r = api.get("/v1/home/devices", headers=bearer(issuer.token("pi-server", ["home/"])))
    assert r.status_code == 502 and "unreachable" in r.json()["detail"]
    h = api.get("/health").json()
    assert h["status"] == "healthy"                                       # a leaf: its tools fail, not the service
    assert h["home_assistant"] == {"configured": True, "reached": False, "token_accepted": False}


def test_a_refused_token_is_500_and_never_shown(api, issuer, token_file, caplog):
    token_file.write_text("revoked-token-abcdef")
    caplog.set_level(logging.DEBUG)
    r = api.get("/v1/home/devices", headers=bearer(issuer.token("pi-server", ["home/"])))
    assert r.status_code == 500 and r.json()["detail"] == "Home Assistant refused tools-service's token"
    assert api.get("/health").json()["home_assistant"] == {"configured": True, "reached": True, "token_accepted": False}
    for secret in ("revoked-token-abcdef", HA_TOKEN):
        assert secret not in r.text and secret not in caplog.text


def test_no_token_file_is_503(api, issuer, token_file):
    token_file.unlink()
    r = api.get("/v1/home/devices", headers=bearer(issuer.token("pi-server", ["home/"])))
    assert r.status_code == 503
    assert api.get("/health").json()["home_assistant"] == {"configured": False, "reached": False, "token_accepted": False}


def test_a_rotated_token_applies_without_a_restart(api, issuer, home, token_file):
    token_file.write_text("old-token")
    h = bearer(issuer.token("pi-server", ["home/"]))
    assert api.get("/v1/home/devices", headers=h).status_code == 500
    token_file.write_text(HA_TOKEN)                                       # the deploy writes the new one
    assert api.get("/v1/home/devices", headers=h).status_code == 200


def test_the_audit_line_has_no_device_states(api, issuer, caplog):
    caplog.set_level(logging.INFO, logger="tools_service.audit")
    api.get("/v1/home/devices", headers=bearer(issuer.token("pi-server", ["home/"])))
    line = json.loads(caplog.records[-1].getMessage())
    assert line["tool"] == "home/devices" and line["outcome"] == "ok" and "bedroom" not in caplog.text


@pytest.mark.anyio
async def test_home_devices_over_mcp(mcp, issuer):
    server, client = await session(mcp, issuer.token("pi-server", ["home/"]))
    async with server.session_manager.run():
        async with client:
            tools = (await client.list_tools()).tools
            result = await client.call_tool("home_devices", {})
    assert [t.name for t in tools] == ["home_devices"] and tools[0].annotations.read_only_hint is True
    assert not result.is_error
    assert [d["id"] for d in result.structured_content["devices"]] == ["bedroom_light", "kitchen_light", "gone"]
