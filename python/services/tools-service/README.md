# tools-service

The agents' tools, on CT 109 (`tools.lan.liustev6.ca`). One tool registry, two interfaces
([tools.md](../../../docs/specs/agent-service/tools.md) TL13):

| Port | Interface | For |
|---|---|---|
| 443 | REST API: `GET /v1/tools`, `GET /v1/weather/current?place=…`, `GET /v1/weather/forecast?place=…&days=…`, `GET /v1/home/devices`, `PATCH /v1/home/devices/{id}` (`{"on": true}`); `GET /health` (no token: up, and Home Assistant reached with the token) | apps: Hey Pi's dashboard (pi-server), the phone (through api-service) |
| 8443 | MCP, Streamable HTTP, at `/mcp` | agents: agent-service's gateway; MCP clients such as Claude Code |

Every request carries an auth-service token for `tools-service` with `tools:call`. What a caller may
use is its grant's `tool_access` locations (`weather/`, `pi/`, `home/`), the same on both interfaces: the
list shows only those tools, and anything else is refused (403 on the API, "Unknown tool" on MCP)
and audited. No details in a token means no tools.

| Tool | Location | MCP name |
|---|---|---|
| the weather now (Open-Meteo) | `weather/current` | `weather_current` |
| the daily forecast, 1–7 days | `weather/forecast` | `weather_forecast` |
| end Hey Pi's voice conversation (pi-server carries it out) | `pi/end_conversation` | `pi_end_conversation` |
| the home's devices with their live state, from Home Assistant | `home/devices` | `home_devices` |
| a switch or light on or off, by name (its choices: HA's switches when the tools are listed) | `home/switch_set` | `home_switch_set` |

**Code:** `app/registry.py` (each tool once, and the one call path: check, arguments, run, audit),
`app/access.py` (the decision), `app/api.py` and `app/mcp_server.py` (the two interfaces),
`app/<namespace>/`: one folder per tool namespace, its `tools.py` registering them (`app/weather/`: Open-Meteo in the dashboard's format; `app/pi/`: Hey Pi's own; `app/home/`: Home Assistant's
client and the devices derived from it), `app/main.py` (both listeners).

**Home Assistant** (TL16–TL22): the devices are derived from HA's registries (WebSocket API), not listed
here: every main `switch` and `light` entity, not hidden, not disabled, without the label `no_agent`
(`app/home/devices.py`); ids are HA's entity registry ids, names, areas and aliases HA's, re-read at most
every minute. States come from its REST API. The `agent` user's token comes from OpenBao (`kv/services/tools-service/home_assistant_token`) to
`/etc/tools-service/credentials/home_assistant_token` (mounted at `/run/secrets`), read at each request,
so a rotated token applies from the deploy that writes it. HA down: the home tools answer 502, health
says `reached: false`; the token refused: 500, `token_accepted: false`.

**Develop:**

    uv venv -p 3.11 .venv && uv pip install -p .venv -r requirements-dev.txt
    .venv/bin/python -m pytest -q

**Try it with Claude Code** (a token for a client granted tools at tools-service, 10 minutes):

    claude mcp add --transport http tools https://tools.lan.liustev6.ca:8443/mcp --header "Authorization: Bearer <token>"

**Deploy:** `infra/deployment/deploy.sh tools-service` (manifest: `infra/services/tools-service/`).
