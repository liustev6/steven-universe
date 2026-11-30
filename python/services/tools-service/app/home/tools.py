"""The home tools, under home/ (tools.md TL16–TL20): our own, over Home Assistant's REST API.

    home/devices        read: every exposed device (home.yaml) with its live state      GET /v1/home/devices
    home/switch_set     reversible: a switch on or off (5.8)                             PATCH /v1/home/devices/{id}
"""

from __future__ import annotations

import asyncio

from pydantic import BaseModel, ConfigDict

from app.home.devices import Device
from app.home.hass import HomeAssistant
from app.registry import Registry, Tool

# The tool that acts on each kind (TL17); shown on a device once that tool exists.
KIND_TOOLS = {"switch": "home/switch_set"}
_NO_STATE = ("unavailable", "unknown")


class Devices(BaseModel):
    model_config = ConfigDict(extra="forbid")


def switch_state(state: dict | None) -> dict:
    """A switch's state as the tools give it: on or off, and whether HA can reach it right now."""
    if state is None:                                   # in home.yaml but not (or no longer) in HA
        return {"on": None, "available": False}
    value = state.get("state")
    return {"on": value == "on" if value not in _NO_STATE else None, "available": value not in _NO_STATE}


def register(registry: Registry, hass: HomeAssistant, devices: list[Device]) -> None:
    async def list_devices(args: Devices) -> dict:
        states = await asyncio.gather(*(hass.state(d.entity) for d in devices))
        return {"devices": [
            {"id": d.id, "name": d.name, "area": d.area, "kind": d.kind, "state": switch_state(s),
             "tool": KIND_TOOLS[d.kind] if registry.get(KIND_TOOLS[d.kind]) else None}
            for d, s in zip(devices, states)]}

    registry.add(Tool(
        location="home/devices", title="Home devices", arguments=Devices, run=list_devices,
        api_path="/v1/home/devices",
        description=("Every device in the home you can see or control: its id, name, area (room), kind, its "
                     "state right now (a switch: on true/false; available false when Home Assistant can't reach "
                     "it) and the tool that acts on it. Use it for 'is the bedroom light on?', 'what's on?'."),
    ))
