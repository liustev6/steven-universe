"""What the home tools expose (tools.md TL18): infra/services/tools-service/home.yaml, a reviewed file
installed by every deploy as /etc/tools-service/home.yaml. A device not listed doesn't exist for the tools.

    devices:
      - id: bedroom_light                       # the tools' name for it; later a grant segment (TL21)
        entity: switch.bedroom_bed_room_light_switch    # Home Assistant's entity
        name: bedroom light                     # as you say it
        area: bedroom                           # as you say it
        kind: switch                            # what can be done to it (TL17): its tool and class
"""

from __future__ import annotations

from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator

# Each kind and the Home Assistant domains it can drive (a light on/off is a switch to the tools).
KINDS: dict[str, tuple[str, ...]] = {"switch": ("switch", "light", "input_boolean")}


class Device(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str = Field(pattern=r"^[a-z][a-z0-9_]*$", max_length=40)
    entity: str = Field(pattern=r"^[a-z_]+\.[a-z0-9_]+$", max_length=100)
    name: str = Field(min_length=1, max_length=60)
    area: str = Field(min_length=1, max_length=40)
    kind: Literal["switch"]

    @model_validator(mode="after")
    def _domain_fits_kind(self) -> "Device":
        domain = self.entity.split(".", 1)[0]
        if domain not in KINDS[self.kind]:
            raise ValueError(f"{self.id}: a {self.kind} can't be a {domain}.* entity (allowed: {KINDS[self.kind]})")
        return self


class HomeFile(BaseModel):
    model_config = ConfigDict(extra="forbid")
    devices: list[Device] = Field(default_factory=list)

    @model_validator(mode="after")
    def _unique(self) -> "HomeFile":
        for field in ("id", "entity"):
            seen = [getattr(d, field) for d in self.devices]
            dupes = sorted({v for v in seen if seen.count(v) > 1})
            if dupes:
                raise ValueError(f"devices listed twice ({field}): {dupes}")
        return self


def load_devices(path: Path) -> list[Device]:
    """Every exposed device, validated; raises ValueError on any problem (the service won't start)."""
    try:
        raw = yaml.safe_load(path.read_text())
    except (OSError, yaml.YAMLError) as exc:
        raise ValueError(f"{path}: {exc}") from exc
    return HomeFile.model_validate(raw or {}).devices
