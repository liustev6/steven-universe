"""The home tools (tools.md TL18–TL22): the devices derived from Home Assistant, home/devices on both interfaces."""

import json
import logging

import pytest

from app.home.devices import derive
from app.home.hass import Registries
from tests.conftest import HA_TOKEN, bearer, entity
from tests.test_mcp import anyio_backend, session  # noqa: F401  (the fixture, used by @pytest.mark.anyio)

BEDROOM_LIGHT = {"id": "reg-light", "name": "Bed Room Light Switch", "area": "Bedroom", "kind": "switch",
                 "state": {"on": True, "available": True}, "tool": "home/switch_set", "aliases": ["bedroom light"]}
WASHROOM_PLUG = {"id": "reg-plug", "name": "Washroom Plug", "area": "Bedroom", "kind": "switch",
                 "state": {"on": False, "available": True}, "tool": "home/switch_set"}
KITCHEN_LIGHT = {"id": "reg-kitchen", "name": "Kitchen Light", "area": "Kitchen", "kind": "switch",
                 "state": {"on": None, "available": False}, "tool": "home/switch_set"}


def devices(api, issuer, locations=("home/",)):
    r = api.get("/v1/home/devices", headers=bearer(issuer.token("pi-server", list(locations))))
    assert r.status_code == 200, r.text
    return r.json()["devices"]


def registry_reads(home) -> int:
    return sum(c["type"] == "config/entity_registry/list" for c in home.commands)


def test_the_devices_are_derived_from_home_assistant(api, issuer, home):
    # The switch and the light, by area then name; the light's area is its own (Kitchen), not its device's.
    # Not listed: the plug's LED switch (config), hidden, disabled, the no_agent label, a sensor, the garage.
    assert devices(api, issuer, ["home/devices"]) == [BEDROOM_LIGHT, WASHROOM_PLUG, KITCHEN_LIGHT]
    aliases = [c for c in home.commands if c["type"] == "config/entity_registry/get_entries"]
    assert aliases == [{"type": "config/entity_registry/get_entries", "entity_ids": [
        "switch.bedroom_bed_room_light_switch", "switch.bedroom_washroom_plug", "light.kitchen"]}]


def test_the_registries_are_read_at_most_every_minute(api, issuer, home, clock):
    devices(api, issuer)
    devices(api, issuer)
    assert registry_reads(home) == 1
    clock.now += 61
    devices(api, issuer)
    assert registry_reads(home) == 2


def test_a_device_added_in_ha_shows_within_a_minute(api, issuer, home, clock):
    devices(api, issuer)
    home.entities.append(entity("reg-fan", "switch.office_fan"))
    home.states["switch.office_fan"] = ("off", "Office Fan")
    assert "reg-fan" not in [d["id"] for d in devices(api, issuer)]
    clock.now += 61
    assert "reg-fan" in [d["id"] for d in devices(api, issuer)]


def test_a_rename_in_ha_keeps_the_device(api, issuer, home, clock):
    devices(api, issuer)
    home.rename("switch.bedroom_washroom_plug", "switch.bathroom_fan", "Bathroom Fan")
    # Right after another read, the stale entity id is tolerated (no re-read storm): unavailable for now.
    plug = next(d for d in devices(api, issuer) if d["id"] == "reg-plug")
    assert plug["state"]["available"] is False
    clock.now += 11                                       # past min_refresh: the missing entity id re-reads
    plug = next(d for d in devices(api, issuer) if d["id"] == "reg-plug")
    assert plug == {**WASHROOM_PLUG, "name": "Bathroom Fan"}
    assert registry_reads(home) == 2


def test_without_a_state_the_name_is_ha_s_from_the_registries():
    # HA's naming: yours; else the device's name (+ the entity's own) for has_entity_name; else the integration's.
    reg = Registries(
        entities=[entity("r1", "switch.plug", "d1", has_entity_name=True),                      # a main entity
                  entity("r2", "switch.plug_2", "d1", has_entity_name=True, original_name="Outlet 2"),
                  entity("r3", "switch.heater", "d2", original_name="Heater"),
                  entity("r4", "switch.renamed", "d1", has_entity_name=True, name="Desk lamp"),
                  entity("r5", "light.nowhere")],
        devices=[{"id": "d1", "area_id": "bedroom", "name": "Washroom Plug", "name_by_user": None},
                 {"id": "d2", "area_id": None, "name": "Old heater", "name_by_user": "Heater box"}],
        areas=[{"area_id": "bedroom", "name": "Bedroom"}])
    found = {d.id: (d.name, d.area) for d in derive(reg, states={})}
    assert found == {"r1": ("Washroom Plug", "Bedroom"), "r2": ("Washroom Plug Outlet 2", "Bedroom"),
                     "r3": ("Heater", None), "r4": ("Desk lamp", "Bedroom"), "r5": ("light.nowhere", None)}


def test_not_granted_is_403(api, issuer, home):
    r = api.get("/v1/home/devices", headers=bearer(issuer.token("pi-server", ["weather/"])))
    assert r.status_code == 403 and home.requests == [] and home.commands == []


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


def test_a_rotated_token_applies_without_a_restart(api, issuer, token_file):
    token_file.write_text("old-token")
    h = bearer(issuer.token("pi-server", ["home/"]))
    assert api.get("/v1/home/devices", headers=h).status_code == 500
    token_file.write_text(HA_TOKEN)                                       # the deploy writes the new one
    assert api.get("/v1/home/devices", headers=h).status_code == 200


def test_the_audit_line_has_no_device_data(api, issuer, caplog):
    caplog.set_level(logging.INFO, logger="tools_service.audit")
    api.get("/v1/home/devices", headers=bearer(issuer.token("pi-server", ["home/"])))
    line = json.loads(caplog.records[-1].getMessage())
    assert line["tool"] == "home/devices" and line["outcome"] == "ok" and "Bedroom" not in caplog.text


@pytest.mark.anyio
async def test_home_devices_over_mcp(mcp, issuer):
    server, client = await session(mcp, issuer.token("pi-server", ["home/"]))
    async with server.session_manager.run():
        async with client:
            tools = (await client.list_tools()).tools
            result = await client.call_tool("home_devices", {})
    assert [t.name for t in tools] == ["home_devices", "home_switch_set"] and tools[0].annotations.read_only_hint is True
    assert not result.is_error
    assert result.structured_content["devices"] == [BEDROOM_LIGHT, WASHROOM_PLUG, KITCHEN_LIGHT]
