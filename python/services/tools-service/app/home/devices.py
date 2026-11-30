"""Which devices the home tools expose, derived from Home Assistant (tools.md TL18): nothing to list by hand.

A device is exposed when its entity is (HA's own default for its voice assistant):
  - of a kind the tools act on (KINDS: `switch` and `light` entities are the switch kind, on/off, reversible),
  - a main entity: no `entity_category` (a plug's LED switch is `config`, not a device),
  - neither hidden nor disabled in HA, and without the `no_agent` label (HA's way to opt one out).
Sensitive kinds (a garage door, a lock) are never derived: each needs its own kind here, with its tool
and confirmation (TL9, TL17), reviewed in code.

Everything else is HA's, read from its registries: the fixed id (the entity registry's id, unchanged by
renaming the entity or its entity id), the name, the area (the entity's, or its device's), the aliases.
Renaming, moving or adding a device in HA's UI is seen within REFRESH seconds, and at once when a call
finds an entity id gone (renamed).
"""

from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass
from typing import Callable

from app.home.hass import HomeAssistant, Registries

KINDS = {"switch": "switch", "light": "switch"}        # HA domain -> the tools' kind
OPT_OUT_LABEL = "no_agent"                              # the label id of a label named "no_agent"


@dataclass(frozen=True)
class Device:
    id: str                    # HA's entity registry id: fixed for the entity's life in HA
    entity: str                # its entity id now: what HA's API takes
    name: str                  # HA's name for it now
    area: str | None           # the area's name ("Bedroom")
    area_id: str | None        # the area's id (later: grants by room)
    kind: str
    aliases: tuple[str, ...] = ()


def exposed(entity: dict) -> bool:
    """Whether a registry entry is a device the tools expose (the module's rules)."""
    domain = entity["entity_id"].split(".", 1)[0]
    return (domain in KINDS and entity.get("entity_category") is None and entity.get("hidden_by") is None
            and entity.get("disabled_by") is None and OPT_OUT_LABEL not in (entity.get("labels") or []))


def registry_name(entity: dict, device: dict | None) -> str | None:
    """HA's name for an entity from its registries (when it has no state to give its friendly_name): your
    name for it; else, for an entity named by its integration after its device (`has_entity_name`), the
    device's name and the entity's own ("Washroom Plug", "Washroom Plug LED"); else the integration's."""
    if entity.get("name"):
        return entity["name"]
    device_name = device and (device.get("name_by_user") or device.get("name"))
    own = entity.get("original_name")
    if entity.get("has_entity_name") and device_name:
        return f"{device_name} {own}" if own else device_name
    return own or device_name


def derive(reg: Registries, states: dict[str, dict]) -> list[Device]:
    """The exposed devices, sorted by area and name (a stable list: the same HA, the same answer)."""
    devices = {d["id"]: d for d in reg.devices}
    area_names = {a["area_id"]: a["name"] for a in reg.areas}
    found = []
    for e in reg.entities:
        if not exposed(e):
            continue
        entity_id = e["entity_id"]
        device = devices.get(e.get("device_id"))
        area_id = e.get("area_id") or (device or {}).get("area_id")
        friendly = (states.get(entity_id) or {}).get("attributes", {}).get("friendly_name")
        aliases = ((reg.extended.get(entity_id) or {}).get("aliases")) or []
        found.append(Device(
            id=e["id"], entity=entity_id, name=friendly or registry_name(e, device) or entity_id,
            area=area_names.get(area_id), area_id=area_id, kind=KINDS[entity_id.split(".", 1)[0]],
            aliases=tuple(a for a in aliases if isinstance(a, str) and a.strip())))
    return sorted(found, key=lambda d: ((d.area or "").lower(), d.name.lower()))


class HomeDevices:
    """The exposed devices, re-derived from HA at most every `refresh` seconds (one WebSocket session and
    one states read), or sooner when asked (a call found an entity id gone), but never more often than
    every `min_refresh` seconds: an entity HA lists without a state mustn't make every call re-read."""

    def __init__(self, hass: HomeAssistant, *, refresh: float = 60, min_refresh: float = 10,
                 clock: Callable[[], float] = time.monotonic):
        self.hass, self.refresh, self.min_refresh, self.clock = hass, refresh, min_refresh, clock
        self._devices: list[Device] = []
        self._read_at: float | None = None
        self._lock = asyncio.Lock()

    def last(self) -> list[Device]:
        """The last list read, however old (empty before the first): for when HA can't be asked now."""
        return self._devices

    async def get(self, *, stale: bool = False) -> list[Device]:
        """The devices; `stale`: the caller found the list out of date, re-read it if allowed."""
        async with self._lock:
            age = None if self._read_at is None else self.clock() - self._read_at
            if age is None or age >= self.refresh or (stale and age >= self.min_refresh):
                reg = await self.hass.registries(exposed)
                self._devices = derive(reg, await self.hass.states())
                self._read_at = self.clock()
            return self._devices


def labels(devices: list[Device]) -> dict[str, Device]:
    """Each device by the name the model uses for it: HA's name, with the area added when two share a name
    ("Lamp (Bedroom)", "Lamp (Kitchen)"). Insertion order follows `devices`."""
    counts: dict[str, int] = {}
    for d in devices:
        counts[d.name.casefold()] = counts.get(d.name.casefold(), 0) + 1
    return {(f"{d.name} ({d.area or 'no area'})" if counts[d.name.casefold()] > 1 else d.name): d for d in devices}


def resolve(devices: list[Device], ref: str) -> list[Device]:
    """The devices `ref` names, ignoring case and spaces at the ends: its id, its label, its name or an
    alias. More than one: ambiguous (two "Lamp"s); none: unknown."""
    key = ref.strip().casefold()
    for match in (lambda lab, d: d.id.casefold() == key,
                  lambda lab, d: lab.casefold() == key,
                  lambda lab, d: d.name.casefold() == key or key in (a.casefold() for a in d.aliases)):
        found = [d for lab, d in labels(devices).items() if match(lab, d)]
        if found:
            return found
    return []
