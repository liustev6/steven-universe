"""home/switch_set (tools.md 5.8, TL17, TL19, TL20): its definition made from HA's devices when the tools are
listed, the call by name, alias or id on both interfaces, and what it refuses."""

import time

import pytest
from pydantic import BaseModel

from app.home.tools import SWITCH_SET
from app.registry import Registry, Tool, listing
from tests.conftest import bearer, entity
from tests.test_mcp import anyio_backend, session  # noqa: F401

LIGHT, PLUG, KITCHEN = "switch.bedroom_bed_room_light_switch", "switch.bedroom_washroom_plug", "light.kitchen"


async def list_and_call(mcp, token, *calls, running: bool = False):
    """The tools as listed for `token`, and each call's result. `running`: the caller already runs the MCP
    session manager (it runs once per app: tests listing twice run it themselves)."""
    server, client = await session(mcp, token)

    async def go():
        async with client:
            tools = {t.name: t for t in (await client.list_tools()).tools}
            return tools, [await client.call_tool(name, args) for name, args in calls]

    if running:
        return await go()
    async with server.session_manager.run():
        return await go()


def patch(api, issuer, device, body, locations=("home/",)):
    return api.patch(f"/v1/home/devices/{device}", json=body, headers=bearer(issuer.token("pi-server", list(locations))))


@pytest.mark.anyio
async def test_the_definition_is_made_from_ha_s_devices(mcp, issuer):
    tools, _ = await list_and_call(mcp, issuer.token("pi-server", ["home/"]))
    t = tools["home_switch_set"]
    assert t.input_schema["properties"]["device"]["enum"] == ["Bed Room Light Switch", "Washroom Plug", "Kitchen Light"]
    assert t.input_schema["required"] == ["device", "on"] and t.input_schema["additionalProperties"] is False
    assert t.description == (SWITCH_SET + ' The switches: Bed Room Light Switch (Bedroom; also "bedroom light"), '
                             "Washroom Plug (Bedroom), Kitchen Light (Kitchen).")
    # agent-service copies the first sentence into the instructions: it names no device (the same every session)
    assert t.description.split(". ")[0] + "." == SWITCH_SET
    assert t.annotations.read_only_hint is False and t.annotations.destructive_hint is False


@pytest.mark.anyio
async def test_the_definition_follows_ha(mcp, issuer, home, clock, home_devices):
    token = issuer.token("pi-server", ["home/"])
    async with mcp[0].session_manager.run():
        await list_and_call(mcp, token, running=True)
        home.rename(PLUG, "switch.bathroom_fan", "Bathroom Fan")
        home.entities.append(entity("reg-desk", "switch.desk_lamp"))
        home.states["switch.desk_lamp"] = ("off", "Desk Lamp")
        clock.now += 61
        stale, _ = await list_and_call(mcp, token, running=True)    # served at once, re-read behind it
        await home_devices._background
        tools, _ = await list_and_call(mcp, token, running=True)
    enum = lambda t: t["home_switch_set"].input_schema["properties"]["device"]["enum"]  # noqa: E731
    assert enum(stale) == ["Bed Room Light Switch", "Washroom Plug", "Kitchen Light"]
    assert enum(tools) == ["Desk Lamp", "Bathroom Fan", "Bed Room Light Switch", "Kitchen Light"]  # no area first


@pytest.mark.anyio
async def test_ha_down_while_listing(mcp, issuer, home, clock):
    token = issuer.token("pi-server", ["weather/", "home/"])
    async with mcp[0].session_manager.run():
        await list_and_call(mcp, token, running=True)       # a list read while HA was up
        home.down = True
        clock.now += 61
        tools, _ = await list_and_call(mcp, token, running=True)
    assert "Washroom Plug" in tools["home_switch_set"].input_schema["properties"]["device"]["enum"]   # the last list


@pytest.mark.anyio
async def test_listing_never_waits_on_a_slow_ha(mcp, issuer, home, clock, home_devices):
    token = issuer.token("pi-server", ["weather/", "home/"])
    async with mcp[0].session_manager.run():
        home.stall = 2.0                                     # HA answers, but slowly
        started = time.monotonic()
        tools, _ = await list_and_call(mcp, token, running=True)
        assert time.monotonic() - started < 1.0              # the first listing waits at most listing_wait (0.2 s)
        assert "enum" not in tools["home_switch_set"].input_schema["properties"]["device"]
        assert {"weather_current", "weather_forecast", "home_devices"} <= set(tools)
        home.stall = 0.0
        home_devices._background.cancel()
        await list_and_call(mcp, token, running=True)        # a new read starts
        await home_devices._background
        clock.now += 61                                      # stale: and HA slow again
        home.stall = 2.0
        started = time.monotonic()
        tools, _ = await list_and_call(mcp, token, running=True)
        assert time.monotonic() - started < 1.0              # stale served at once, no wait at all
        assert "Washroom Plug" in tools["home_switch_set"].input_schema["properties"]["device"]["enum"]
        home_devices._background.cancel()


@pytest.mark.anyio
async def test_ha_down_before_any_list_still_lists_the_tools(mcp, issuer, home):
    home.down = True
    tools, _ = await list_and_call(mcp, issuer.token("pi-server", ["weather/", "home/"]))
    assert set(tools) == {"weather_current", "weather_forecast", "home_devices", "home_switch_set"}
    t = tools["home_switch_set"]
    assert "enum" not in t.input_schema["properties"]["device"] and "Call home_devices first" in t.description


@pytest.mark.anyio
async def test_switch_by_name_and_by_alias(mcp, issuer, home):
    _, (off, on) = await list_and_call(mcp, issuer.token("pi-server", ["home/"]),
                                       ("home_switch_set", {"device": "Bed Room Light Switch", "on": False}),
                                       ("home_switch_set", {"device": "  BEDROOM light ", "on": True}))
    assert home.actions == [("switch.turn_off", LIGHT), ("switch.turn_on", LIGHT)]
    assert off.structured_content == {"id": "reg-light", "name": "Bed Room Light Switch", "area": "Bedroom",
                                      "requested": {"on": False}, "state": {"on": False, "available": True}, "done": True}
    assert on.structured_content["state"] == {"on": True, "available": True}


def test_patch_by_id_and_its_state_after(api, issuer, home):
    r = patch(api, issuer, "reg-plug", {"on": True})
    assert r.status_code == 200 and r.json()["state"] == {"on": True, "available": True} and r.json()["done"]
    assert home.actions == [("switch.turn_on", PLUG)]
    r = patch(api, issuer, "reg-plug", {"on": True})          # already on: HA changes nothing, the state is read
    assert r.json()["done"] and r.json()["state"]["on"] is True
    assert api.get("/v1/home/devices", headers=bearer(issuer.token("pi-server", ["home/"]))).json()["devices"][1]["state"]["on"]


def test_a_light_is_switched_as_a_light_and_unreachable_is_not_done(api, issuer, home):
    r = patch(api, issuer, "reg-kitchen", {"on": True})
    assert home.actions == [("light.turn_on", KITCHEN)]
    assert r.status_code == 200 and r.json()["done"] is False and r.json()["state"]["available"] is False


def test_bad_requests(api, issuer, home):
    h = bearer(issuer.token("pi-server", ["home/"]))
    assert api.patch("/v1/home/devices/reg-plug", content=b"on", headers=h).status_code == 400
    assert api.patch("/v1/home/devices/reg-plug", json=[True], headers=h).status_code == 400
    assert patch(api, issuer, "reg-plug", {}).status_code == 400
    assert patch(api, issuer, "reg-plug", {"on": True, "brightness": 50}).status_code == 400
    r = patch(api, issuer, "nope", {"on": True})
    assert r.status_code == 404 and "Bed Room Light Switch, Washroom Plug, Kitchen Light" in r.json()["detail"]
    assert patch(api, issuer, "reg-led", {"on": False}).status_code == 404      # not exposed (config): unknown
    assert home.actions == []


@pytest.mark.anyio
async def test_unknown_over_mcp_tells_the_model_the_names(mcp, issuer, home):
    _, (r,) = await list_and_call(mcp, issuer.token("pi-server", ["home/"]),
                                  ("home_switch_set", {"device": "garage", "on": True}))
    assert r.is_error and "unknown device 'garage'; the switches are: Bed Room Light Switch" in r.content[0].text
    assert home.actions == []


def test_two_devices_with_one_name_and_area(api, issuer, home):
    # Three lamps: two in the bedroom, one in the kitchen. Each keeps its own label; none is lost.
    for reg_id, entity_id, area in (("reg-lamp-1", "switch.lamp_1", "bedroom"), ("reg-lamp-3", "switch.lamp_3", "bedroom"),
                                    ("reg-lamp-2", "switch.lamp_2", "kitchen")):
        home.entities.append(entity(reg_id, entity_id, area_id=area))
        home.states[entity_id] = ("off", "Lamp")
    tools = api.get("/v1/tools", headers=bearer(issuer.token("c", ["home/"]))).json()["tools"]
    enum = next(t for t in tools if t["name"] == "home/switch_set")["arguments"]["properties"]["device"]["enum"]
    assert enum[:3] == ["Bed Room Light Switch", "Lamp (Bedroom, switch.lamp_1)", "Lamp (Bedroom, switch.lamp_3)"]
    assert "Lamp (Kitchen)" in enum
    for ambiguous in ("lamp", "Lamp (Bedroom)"):
        r = patch(api, issuer, ambiguous, {"on": True})
        assert r.status_code == 409 and "Lamp (Bedroom, switch.lamp_1), Lamp (Bedroom, switch.lamp_3)" in r.json()["detail"]
    assert patch(api, issuer, "lamp (bedroom, switch.lamp_3)", {"on": True}).status_code == 200
    assert patch(api, issuer, "reg-lamp-1", {"on": True}).status_code == 200      # every one reachable by id
    assert home.actions == [("switch.turn_on", "switch.lamp_3"), ("switch.turn_on", "switch.lamp_1")]


def test_two_devices_with_one_name(api, issuer, home):
    home.entities.append(entity("reg-lamp-1", "switch.lamp_1", area_id="bedroom"))
    home.entities.append(entity("reg-lamp-2", "switch.lamp_2", area_id="kitchen"))
    home.states.update({"switch.lamp_1": ("off", "Lamp"), "switch.lamp_2": ("off", "Lamp")})
    r = patch(api, issuer, "lamp", {"on": True})
    assert r.status_code == 409 and "Lamp (Bedroom), Lamp (Kitchen)" in r.json()["detail"]
    assert patch(api, issuer, "Lamp (Kitchen)", {"on": True}).status_code == 200
    assert home.actions == [("switch.turn_on", "switch.lamp_2")]


def test_switching_by_id_right_after_a_rename_uses_the_new_entity_id(api, issuer, home):
    patch(api, issuer, "reg-plug", {"on": True})             # the list read, with the old entity id
    home.rename(PLUG, "switch.bathroom_fan", "Bathroom Fan")
    r = patch(api, issuer, "reg-plug", {"on": False})        # at once: within min_refresh, within the minute
    assert r.status_code == 200 and r.json()["done"] and r.json()["name"] == "Bathroom Fan"
    assert home.actions[-1] == ("switch.turn_off", "switch.bathroom_fan")


def test_a_device_removed_from_ha_is_not_switched(api, issuer, home):
    patch(api, issuer, "reg-plug", {"on": True})
    home.entities = [e for e in home.entities if e["id"] != "reg-plug"]
    del home.states[PLUG]
    r = patch(api, issuer, "reg-plug", {"on": False})
    assert r.status_code == 404 and "no longer in Home Assistant" in r.json()["detail"]
    assert home.actions == [("switch.turn_on", PLUG)]


def test_a_device_renamed_in_ha_is_found_by_its_new_name(api, issuer, home, clock):
    patch(api, issuer, "reg-plug", {"on": True})             # the list read
    home.rename(PLUG, "switch.bathroom_fan", "Bathroom Fan")
    clock.now += 11                                          # past min_refresh
    r = patch(api, issuer, "Bathroom Fan", {"on": False})
    assert r.status_code == 200 and home.actions[-1] == ("switch.turn_off", "switch.bathroom_fan")


def test_not_granted_cannot_switch(api, issuer, home):
    assert patch(api, issuer, "reg-plug", {"on": True}, locations=["home/devices"]).status_code == 403
    tools = api.get("/v1/tools", headers=bearer(issuer.token("smoke-test", ["home/devices"]))).json()["tools"]
    assert [t["name"] for t in tools] == ["home/devices"] and home.actions == []


def test_the_api_lists_the_same_definition(api, issuer):
    tools = {t["name"]: t for t in api.get("/v1/tools", headers=bearer(issuer.token("c", ["home/"]))).json()["tools"]}
    t = tools["home/switch_set"]
    assert t["api"] == "PATCH /v1/home/devices/{device}" and t["read_only"] is False
    assert "Washroom Plug" in t["arguments"]["properties"]["device"]["enum"] and "The switches:" in t["description"]


def test_ha_too_slow_to_confirm_is_504(api, issuer, home):
    home.slow = True
    r = patch(api, issuer, "reg-plug", {"on": True})
    assert r.status_code == 504 and "may still happen" in r.json()["detail"]


@pytest.mark.anyio
async def test_a_failing_listing_hook_gives_the_static_definition(caplog):
    class Args(BaseModel):
        x: int

    async def broken(principal):
        raise RuntimeError("boom")

    async def run(args):
        return {}

    tool = Tool(location="t/x", title="x", description="Static.", arguments=Args, run=run, listing=broken)
    Registry().add(tool)
    listed = await listing(tool, principal=None)
    assert listed.description == "Static." and listed.input_schema["required"] == ["x"]
