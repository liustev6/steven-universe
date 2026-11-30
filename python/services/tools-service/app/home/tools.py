"""The home tools, under home/ (tools.md TL16–TL20): our own, over Home Assistant's API.

    home/devices        read: every exposed device with its live state                   GET /v1/home/devices
    home/switch_set     reversible: a switch or light on or off                          PATCH /v1/home/devices/{id}

home/switch_set's definition is made when the tools are listed (TL19): its `device` argument's choices are
the switches HA has now (names; the area added when two share one), and its description names each with
its area and aliases, all from the devices cache (a minute old, served stale while it's re-read: listing
never waits on HA). Names, areas and aliases only:
never a state, which would be stale within seconds and change the prompt every session. Its first
sentence names no device: agent-service copies that sentence into the session's instructions, which stay
the same from session to session. The call checks the device again against the current list.
"""

from __future__ import annotations

import json

from pydantic import BaseModel, ConfigDict, Field
from service_auth import Principal

from app.home.devices import Device, HomeDevices, labels, resolve
from app.home.hass import HomeAssistant
from app.registry import Listing, Registry, Tool, ToolError

# The tool that acts on each kind (TL17).
KIND_TOOLS = {"switch": "home/switch_set"}
_NO_STATE = ("unavailable", "unknown")
SWITCH_SET = "Turn a switch or light on or off, by its name, and answer with its new state."


class Devices(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SwitchSet(BaseModel):
    model_config = ConfigDict(extra="forbid")
    device: str = Field(min_length=1, max_length=120, description="The switch, by its name as listed.")
    on: bool = Field(description="true: turn it on; false: turn it off.")


def switch_state(state: dict | None) -> dict:
    """A switch's state as the tools give it: on or off, and whether HA can reach it right now."""
    value = (state or {}).get("state", "unavailable")      # no state: HA lists it but hasn't loaded it
    return {"on": value == "on" if value not in _NO_STATE else None, "available": value not in _NO_STATE}


def register(registry: Registry, hass: HomeAssistant, home: HomeDevices) -> None:
    def describe(d: Device, state: dict | None) -> dict:
        tool = KIND_TOOLS[d.kind]
        out = {"id": d.id, "name": (state or {}).get("attributes", {}).get("friendly_name") or d.name,
               "area": d.area, "kind": d.kind, "state": switch_state(state),
               "tool": tool if registry.get(tool) else None}
        if d.aliases:
            out["aliases"] = list(d.aliases)
        return out

    async def list_devices(args: Devices) -> dict:
        devices = await home.get()
        states = await hass.states()
        if any(d.entity not in states for d in devices):    # renamed (a new entity id) or removed in HA
            devices = await home.get(stale=True)
        return {"devices": [describe(d, states.get(d.entity)) for d in devices]}

    async def switches(*, stale: bool = False) -> list[Device]:
        return [d for d in await home.get(stale=stale) if d.kind == "switch"]

    async def switch_set(args: SwitchSet) -> dict:
        found = resolve(await switches(), args.device)
        if not found:                                        # renamed or added since the list was read
            found = resolve(await switches(stale=True), args.device)
        if not found:
            names = ", ".join(labels(await switches())) or "none"
            raise ToolError(f"unknown device {args.device!r}; the switches are: {names}", 404)
        if len(found) > 1:
            named = {d.id: label for label, d in labels(await switches()).items()}
            raise ToolError(f"{args.device!r} is more than one device; say which: "
                            + ", ".join(named.get(d.id, d.name) for d in found), 409)
        d = found[0]
        if await hass.state(d.entity) is None:               # its entity id renamed in HA since the list was read
            d = next((x for x in await home.get(now=True) if x.id == d.id), None)
            if d is None:
                raise ToolError(f"{found[0].name} is no longer in Home Assistant", 404)
        changed = await hass.turn(d.entity, args.on)
        state = next((s for s in changed if s.get("entity_id") == d.entity), None) or await hass.state(d.entity)
        now = switch_state(state)
        return {"id": d.id, "name": d.name, "area": d.area, "requested": {"on": args.on}, "state": now,
                "done": now["on"] == args.on}

    async def switch_set_listing(principal: Principal) -> Listing:
        devices = [d for d in await home.for_listing() if d.kind == "switch"]   # never waits on HA
        schema = SwitchSet.model_json_schema()
        if not devices:
            return Listing(SWITCH_SET + " Call home_devices first for the devices' names.", schema)
        named = labels(devices)
        schema["properties"]["device"]["enum"] = list(named)
        parts = []
        for label, d in named.items():
            extra = ([d.area] if d.area and label == d.name else []) + \
                    [f"also {json.dumps(a, ensure_ascii=False)}" for a in d.aliases]
            parts.append(f"{label} ({'; '.join(extra)})" if extra else label)
        return Listing(f"{SWITCH_SET} The switches: {', '.join(parts)}.", schema)

    registry.add(Tool(
        location="home/devices", title="Home devices", arguments=Devices, run=list_devices,
        api_path="/v1/home/devices",
        description=("Every device in the home you can see or control: its id, name, area (room), kind, its "
                     "state right now (a switch: on true/false; available false when Home Assistant can't reach "
                     "it) and the tool that acts on it. Use it for 'is the bedroom light on?', 'what's on?'."),
    ))
    registry.add(Tool(
        location="home/switch_set", title="Switch on or off", arguments=SwitchSet, run=switch_set,
        read_only=False, destructive=False, api_path="/v1/home/devices/{device}", api_method="PATCH",
        listing=switch_set_listing,
        description=SWITCH_SET + " Call home_devices first for the devices' names.",
    ))
