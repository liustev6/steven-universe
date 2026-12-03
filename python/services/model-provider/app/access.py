"""The access decision (model-provider.md MP3, MP5). auth-service puts what a caller may use in its
token; this module only reads it.

A model may be called when the token has the scope `models:call` AND a `model_access` detail with the
action `call` on a location covering `<connection>/<model>` (`chatgpt/` covers every model of the
connection; `chatgpt/gpt-5.5` only that one). An allowlist: no detail, no model, never all of them
(auth-service refuses to mint such a token anyway: `requires_details`).
"""

from __future__ import annotations

from service_auth import Principal

SCOPE = "models:call"
STATUS_SCOPE = "status:read"
DETAIL_TYPE = "model_access"


def granted(principal: Principal) -> tuple[str, ...]:
    """The locations this token may call; () when it may call nothing."""
    if SCOPE not in principal.scopes:
        return ()
    locations: list[str] = []
    for detail in principal.authorization_details:
        if detail.get("type") == DETAIL_TYPE and "call" in (detail.get("actions") or ()):
            locations.extend(loc for loc in detail.get("locations") or () if isinstance(loc, str) and loc)
    return tuple(locations)


def covers(grant: str, location: str) -> bool:
    """auth-service's prefix rule: a location ending in "/" covers what's under it; else only itself."""
    return location.startswith(grant) if grant.endswith("/") else location == grant


def may_call(principal: Principal, connection: str, model: str) -> bool:
    return any(covers(g, f"{connection}/{model}") for g in granted(principal))


def may_use(principal: Principal, connection: str) -> bool:
    """Any grant on the connection: enough for a request that names no model (`GET /chatgpt/models`)."""
    return any(g.startswith(f"{connection}/") for g in granted(principal))


def models(principal: Principal, connection: str) -> list[str]:
    """What the grant names on a connection, for `/v1/connections`: `*` for every model."""
    out = []
    for g in granted(principal):
        if g == f"{connection}/":
            out.append("*")
        elif g.startswith(f"{connection}/"):
            out.append(g[len(connection) + 1:])
    return sorted(set(out))
