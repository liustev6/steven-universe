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
import logging
import time
from collections import Counter
from dataclasses import dataclass
from typing import Callable

from app.home.hass import HomeAssistant, Registries

logger = logging.getLogger(__name__)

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
    every `min_refresh` seconds: an entity HA lists without a state mustn't make every call re-read.

    Listing the tools never waits on HA (`for_listing`, stale-while-revalidate): a stale list is served
    as it is and re-read in the background; only the first listing, with no list yet, waits, at most
    `listing_wait` seconds."""

    def __init__(self, hass: HomeAssistant, *, refresh: float = 60, min_refresh: float = 10,
                 listing_wait: float = 1.0, clock: Callable[[], float] = time.monotonic):
        self.hass, self.refresh, self.min_refresh, self.clock = hass, refresh, min_refresh, clock
        self.listing_wait = listing_wait
        self._devices: list[Device] = []
        self._read_at: float | None = None
        self._lock = asyncio.Lock()
        self._background: asyncio.Task | None = None

    def _age(self) -> float | None:
        return None if self._read_at is None else self.clock() - self._read_at

    async def get(self, *, stale: bool = False, now: bool = False) -> list[Device]:
        """The devices; `stale`: the caller found the list out of date, re-read it if allowed; `now`: re-read
        it whatever its age (an action about to go to an entity id HA no longer has)."""
        async with self._lock:
            age = self._age()
            if now or age is None or age >= self.refresh or (stale and age >= self.min_refresh):
                reg = await self.hass.registries(exposed)
                self._devices = derive(reg, await self.hass.states())
                self._read_at = self.clock()
            return self._devices

    async def for_listing(self) -> list[Device]:
        """The devices for a tool's definition, without waiting on HA (see the class)."""
        age = self._age()
        if age is not None and age < self.refresh:
            return self._devices
        if self._background is None or self._background.done():
            self._background = asyncio.create_task(self._refresh_quietly())
        if age is None:                                   # nothing to serve yet: wait a little for it
            try:
                await asyncio.wait_for(asyncio.shield(self._background), self.listing_wait)
            except TimeoutError:
                pass
        return self._devices

    async def _refresh_quietly(self) -> None:
        try:
            await self.get()
        except Exception as e:                             # a background task: logged, never raised
            logger.warning("re-reading Home Assistant's devices failed: %s", getattr(e, "message", type(e).__name__))


def _with_area(d: Device) -> str:
    return f"{d.name} ({d.area or 'no area'})"


def labels(devices: list[Device]) -> dict[str, Device]:
    """Each device by a name the model can use for it, one per device: HA's name; with the area when two
    share the name ("Lamp (Kitchen)"); with the entity id too when they share the area as well ("Lamp
    (Bedroom, switch.lamp_3)"). Insertion order follows `devices`."""
    names = Counter(d.name.casefold() for d in devices)
    named_in_area = Counter(_with_area(d).casefold() for d in devices)

    def label(d: Device) -> str:
        if names[d.name.casefold()] == 1:
            return d.name
        if named_in_area[_with_area(d).casefold()] == 1:
            return _with_area(d)
        return f"{d.name} ({d.area or 'no area'}, {d.entity})"

    return {label(d): d for d in devices}


def resolve(devices: list[Device], ref: str) -> list[Device]:
    """The devices `ref` names, ignoring case and spaces at the ends, tried in turn: an id, a label, a name
    with its area ("Lamp (Bedroom)"), a name or an alias. More than one: ambiguous; none: unknown."""
    key = ref.strip().casefold()
    by_label = {label.casefold(): d for label, d in labels(devices).items()}
    for match in (lambda d: d.id.casefold() == key,
                  lambda d: by_label.get(key) is d,
                  lambda d: _with_area(d).casefold() == key,
                  lambda d: d.name.casefold() == key or key in (a.casefold() for a in d.aliases)):
        found = [d for d in devices if match(d)]
        if found:
            return found
    return []
