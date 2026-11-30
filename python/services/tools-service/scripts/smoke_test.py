"""Smoke test against the running tools-service, both interfaces, with the real service_auth library.

Run by infra/deployment/deploy-target.sh (the Smoke test step) after every deploy, inside the just-built
image (it has service_auth, httpx and the MCP SDK) with host networking, so requests go through DNS,
ports 443 and 8443 and TLS exactly like a real caller's.

It authenticates as `smoke-test`, whose grant at tools-service is `weather/forecast` and `home/devices`
(auth-service policy.yaml): it must see those tools and only those, on the REST API and on MCP, and be
refused the others; it can read the home's devices but never switch one (a deploy turns nothing on or off). Open-Meteo or Home Assistant being down is reported, not failed: a deploy isn't rolled
back for a service it doesn't own. Home Assistant refusing the token is a failure: that's this deploy's.
"""

import asyncio
import sys
from pathlib import Path

import httpx
import httpx2
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from mcp.shared.exceptions import MCPError
from service_auth import TokenClient

ISSUER = "https://auth.lan.liustev6.ca"
API = "https://tools.lan.liustev6.ca"
MCP = "https://tools.lan.liustev6.ca:8443/mcp"
failures = 0


def check(name: str, ok: bool, detail: str = "") -> None:
    global failures
    failures += not ok
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f"  ({detail})" if detail else ""))


def weather_ok(status: int, name: str, detail: str) -> None:
    if status == 502:
        print(f"WARN  {name}: Open-Meteo unavailable, not a failure of this deploy  ({detail})")
    else:
        check(name, status == 200, detail)


def home_ok(ha: dict) -> bool:
    """Health's view of Home Assistant: the token present and accepted (a failure if not), HA reached
    (a warning if not). True when the home tools can be expected to answer."""
    if ha.get("configured") is False or (ha.get("reached") and not ha.get("token_accepted")):
        check("API: Home Assistant takes tools-service's token", False, str(ha))
        return False
    if not ha.get("reached"):
        print(f"WARN  API: Home Assistant unreachable, not a failure of this deploy  ({ha})")
        return False
    check("API: Home Assistant takes tools-service's token", True)
    return True


def devices_listed(body: dict) -> tuple[bool, str]:
    devices = body.get("devices") or []
    ok = bool(devices) and all({"id", "kind", "state"} <= d.keys() and "available" in d["state"] for d in devices)
    return ok, ", ".join(f"{d.get('id')}: {d.get('state')}" for d in devices)


async def main() -> int:
    tokens = TokenClient(ISSUER, "smoke-test", Path("/t/secret").read_text().strip())
    token = await tokens.token("tools-service")
    auth = {"Authorization": f"Bearer {token}"}

    async with httpx.AsyncClient(base_url=API, timeout=20) as api:
        r = await api.get("/health")
        health = r.json() if r.status_code == 200 else {}
        check("API: health", health.get("tools", 0) > 0, r.text[:160])
        home_up = home_ok(health.get("home_assistant") or {"configured": False})
        r = await api.get("/v1/tools")
        check("API: no token is refused", r.status_code == 401, str(r.status_code))
        r = await api.get("/v1/tools", headers=auth)
        names = [t["name"] for t in r.json().get("tools", [])] if r.status_code == 200 else []
        check("API: lists only its grant", names == ["weather/forecast", "home/devices"], str(names))
        r = await api.get("/v1/weather/forecast", params={"place": "Seattle, US", "days": 2}, headers=auth)
        weather_ok(r.status_code, "API: a forecast", f"{r.status_code} {r.text[:100]}")
        r = await api.get("/v1/weather/current", params={"place": "Seattle"}, headers=auth)
        check("API: a tool not granted is refused", r.status_code == 403, str(r.status_code))
        r = await api.get("/v1/home/devices", headers=auth)
        if home_up or r.status_code == 200:
            ok, detail = devices_listed(r.json()) if r.status_code == 200 else (False, f"{r.status_code} {r.text[:100]}")
            check("API: home devices with their state", ok, detail)
        else:
            print(f"WARN  API: home devices: Home Assistant unavailable  ({r.status_code})")
        device = (r.json().get("devices") or [{"id": "any"}])[0]["id"] if r.status_code == 200 else "any"
        r = await api.patch(f"/v1/home/devices/{device}", json={"on": True}, headers=auth)
        check("API: switching, not granted, is refused", r.status_code == 403, str(r.status_code))

    async with httpx2.AsyncClient(timeout=20) as raw:
        r = await raw.post(MCP, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        check("MCP: no token is refused", r.status_code == 401, str(r.status_code))

    async with Client(streamable_http_client(MCP, http_client=httpx2.AsyncClient(headers=auth, timeout=20))) as mcp:
        names = [t.name for t in (await mcp.list_tools()).tools]
        check("MCP: lists only its grant", names == ["weather_forecast", "home_devices"], str(names))
        result = await mcp.call_tool("weather_forecast", {"place": "Seattle, US", "days": 1})
        if result.is_error and "weather service" in result.content[0].text:
            weather_ok(502, "MCP: a forecast", result.content[0].text)
        else:
            check("MCP: a forecast", not result.is_error and bool(result.structured_content.get("days")),
                  result.content[0].text[:100])
        if home_up:
            result = await mcp.call_tool("home_devices", {})
            ok = not result.is_error and devices_listed(result.structured_content or {})[0]
            check("MCP: home devices", ok, "" if ok else result.content[0].text[:100])
        try:
            await mcp.call_tool("weather_current", {"place": "Seattle"})
            check("MCP: a tool not granted is refused", False, "it ran")
        except MCPError as e:
            check("MCP: a tool not granted is refused", "Unknown tool" in str(e), str(e))

    await tokens.aclose()
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
