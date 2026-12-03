"""Connections (model-provider.md "Concepts"): one provider account, one credential, one protocol.

Read from connections.yaml (reviewed in git, infra/services/model-provider/):

    connections:
      chatgpt:
        protocol: openai-responses
        upstream: https://chatgpt.com/backend-api/codex
        credential: chatgpt-login

A connection's name is the first segment of its routes (`/chatgpt/responses`) and of its grants'
locations (`chatgpt/gpt-5.5`).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

import yaml

from app import providers

PROTOCOLS = tuple(providers.PROTOCOLS)
CREDENTIALS = tuple(providers.CREDENTIALS)
NAME = re.compile(r"^[a-z][a-z0-9-]{0,31}$")
RESERVED = {"v1", "health"}                                # model-provider's own routes


@dataclass(frozen=True)
class Connection:
    name: str
    protocol: str
    upstream: str                                          # no trailing slash
    credential: str
    token_file: Path | None = None                         # credential: token-file


class ConfigError(ValueError):
    pass


def parse(data: object) -> dict[str, Connection]:
    if not isinstance(data, dict) or not isinstance(data.get("connections"), dict):
        raise ConfigError("connections.yaml needs a `connections` mapping")
    out: dict[str, Connection] = {}
    for name, c in data["connections"].items():
        where = f"connection {name!r}"
        if not isinstance(name, str) or not NAME.match(name) or name in RESERVED:
            raise ConfigError(f"{where}: a name is lowercase letters, digits and dashes, not {sorted(RESERVED)}")
        if not isinstance(c, dict):
            raise ConfigError(f"{where}: needs protocol, upstream and credential")
        unknown = set(c) - {"protocol", "upstream", "credential", "token_file"}
        if unknown:
            raise ConfigError(f"{where}: unknown keys {sorted(unknown)}")
        if c.get("protocol") not in PROTOCOLS:
            raise ConfigError(f"{where}: protocol is one of {PROTOCOLS}")
        if c.get("credential") not in CREDENTIALS:
            raise ConfigError(f"{where}: credential is one of {CREDENTIALS}")
        upstream = c.get("upstream")
        if not isinstance(upstream, str) or not upstream.startswith("https://"):
            raise ConfigError(f"{where}: upstream is an https:// URL")
        token_file = c.get("token_file")
        if (c["credential"] == "token-file") != bool(token_file):
            raise ConfigError(f"{where}: token_file goes with credential token-file, and only with it")
        out[name] = Connection(name, c["protocol"], upstream.rstrip("/"), c["credential"],
                               Path(token_file) if token_file else None)
    if not out:
        raise ConfigError("connections.yaml defines no connection")
    return out


def load(path: Path) -> dict[str, Connection]:
    return parse(yaml.safe_load(path.read_text()))
