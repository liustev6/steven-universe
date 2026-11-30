"""The home tools, under home/ (tools.md TL16–TL20): our own, over Home Assistant's API.

    home/devices        read: every exposed device with its live state                   GET /v1/home/devices
    home/switch_set     reversible: a switch on or off (5.8)                             PATCH /v1/home/devices/{id}
"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict

from app.home.devices import Device, HomeDevices
from app.home.hass import HomeAssistant
from app.registry import Registry, Tool

# The tool that acts on each kind (TL17); shown on a device once that tool exists.
KIND_TOOLS = {"switch": "home/switch_set"}
_NO_STATE = ("unavailable", "unknown")


class Devices(BaseModel):
    model_config = ConfigDict(extra="forbid")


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

    registry.add(Tool(
        location="home/devices", title="Home devices", arguments=Devices, run=list_devices,
        api_path="/v1/home/devices",
        description=("Every device in the home you can see or control: its id, name, area (room), kind, its "
                     "state right now (a switch: on true/false; available false when Home Assistant can't reach "
                     "it) and the tool that acts on it. Use it for 'is the bedroom light on?', 'what's on?'."),
    ))
