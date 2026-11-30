"""Test helpers: a fake issuer signing real ES256 tokens (with tool_access details, as auth-service's
policy issues them), a fake Open-Meteo, a fake Home Assistant, and tools-service's two apps wired to them."""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from jwt.algorithms import ECAlgorithm
from service_auth.fastapi_auth import ServiceAuth
from service_auth.verifier import JWKSCache, TokenVerifier

from app.api import create_api
from app.home import tools as home_tools
from app.home.devices import HomeDevices
from app.home.hass import REFUSED, HomeAssistant
from app.mcp_server import create_mcp
from app.pi import tools as pi_tools
from app.registry import Registry, ToolError
from app.weather import tools as weather_tools
from app.weather.openmeteo import OpenMeteo

ISSUER = "https://auth.test"
MCP_URL = "http://testserver/mcp"
HA_TOKEN = "ha-test-token-0123456789"


def entity(reg_id: str, entity_id: str, device_id: str | None = None, **extra) -> dict:
    """An entity registry entry, as config/entity_registry/list gives it (the fields the tools read)."""
    return {"id": reg_id, "entity_id": entity_id, "device_id": device_id, "area_id": None, "entity_category": None,
            "hidden_by": None, "disabled_by": None, "labels": [], "name": None, "original_name": None,
            "platform": "test", **extra}


class FakeIssuer:
    def __init__(self):
        self.key = ec.generate_private_key(ec.SECP256R1())

    def handler(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/.well-known/oauth-authorization-server":
            return httpx.Response(200, json={"issuer": ISSUER, "jwks_uri": f"{ISSUER}/.well-known/jwks.json"})
        if request.url.path == "/.well-known/jwks.json":
            jwk = ECAlgorithm.to_jwk(self.key.public_key(), as_dict=True)
            return httpx.Response(200, json={"keys": [{**jwk, "kid": "k1", "alg": "ES256", "use": "sig"}]})
        return httpx.Response(404)

    def token(self, client: str, locations: list[str] | None, *, scope: str = "tools:call", aud: str = "tools-service",
              sub: str | None = None, act: dict | None = None) -> str:
        now = int(time.time())
        claims = {"iss": ISSUER, "sub": sub or f"service:{client}", "aud": aud, "client_id": client, "scope": scope,
                  "iat": now, "nbf": now, "exp": now + 600, "jti": uuid.uuid4().hex}
        if locations is not None:
            claims["authorization_details"] = [{"type": "tool_access", "actions": ["call"], "locations": locations}]
        if act:
            claims["act"] = act
        return jwt.encode(claims, self.key, algorithm="ES256", headers={"typ": "at+jwt", "kid": "k1"})


class FakeOpenMeteo:
    """Seattle, 北京 and nothing else; counts upstream calls (for the cache)."""

    def __init__(self):
        self.calls = 0
        self.down = False

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.calls += 1
        if self.down:
            return httpx.Response(503)
        q = request.url.params
        if request.url.host == "geocoding.test":
            places = {
                "Seattle": [{"name": "Seattle", "admin1": "Washington", "country": "United States", "country_code": "US",
                             "latitude": 47.6, "longitude": -122.3, "timezone": "America/Los_Angeles"}],
                "Portland": [{"name": "Portland", "admin1": "Maine", "country": "United States", "country_code": "US",
                              "latitude": 43.7, "longitude": -70.3, "timezone": "America/New_York"},
                             {"name": "Portland", "admin1": "Oregon", "country": "United States", "country_code": "US",
                              "latitude": 45.5, "longitude": -122.7, "timezone": "America/Los_Angeles"}],
                "北京": [{"name": "北京", "admin1": "北京市", "country": "中国", "country_code": "CN",
                         "latitude": 39.9, "longitude": 116.4, "timezone": "Asia/Shanghai"}],
            }
            found = places.get(q["name"])
            return httpx.Response(200, json={"results": found} if found else {"generationtime_ms": 0.1})
        if "current" in q:
            return httpx.Response(200, json={"current": {
                "time": "2026-11-26T09:00", "temperature_2m": 11.0, "apparent_temperature": 6.6,
                "relative_humidity_2m": 81, "precipitation": 0.6, "weather_code": 61, "wind_speed_10m": 26.8, "is_day": 1}})
        days = int(q["forecast_days"])
        return httpx.Response(200, json={"daily": {
            "time": [f"2026-11-{26 + i}" for i in range(days)], "weather_code": [63, 2, 0][:days],
            "temperature_2m_max": [13.1, 8.9, 7.0][:days], "temperature_2m_min": [8.7, 7.8, 2.0][:days],
            "precipitation_probability_max": [100, 20, 0][:days], "precipitation_sum": [16.6, 0.2, 0.0][:days],
            "wind_speed_10m_max": [29.2, 45.0, 10.0][:days],
            "sunrise": ["2026-11-26T07:30"] * days, "sunset": ["2026-11-26T16:22"] * days}})


class FakeHomeAssistant:
    """HA as tools-service sees it: REST (/api/, /api/states) and the registry commands (WebSocket), the
    token checked. Three exposed devices and one of each kind of entity the rules leave out."""

    def __init__(self):
        self.entities = [
            entity("reg-light", "switch.bedroom_bed_room_light_switch", "dev-bot"),       # the SwitchBot
            entity("reg-plug", "switch.bedroom_washroom_plug", "dev-plug"),
            entity("reg-led", "switch.bedroom_washroom_plug_led", "dev-plug", entity_category="config"),
            entity("reg-kitchen", "light.kitchen", "dev-k", area_id="kitchen"),          # its own area
            entity("reg-hidden", "switch.hidden", hidden_by="user"),
            entity("reg-disabled", "switch.disabled", disabled_by="integration"),
            entity("reg-opted-out", "switch.server_power", labels=["no_agent"]),
            entity("reg-temp", "sensor.bedroom_temperature", "dev-bot"),
            entity("reg-garage", "cover.garage_door"),                                   # sensitive: never derived
        ]
        self.devices = [{"id": "dev-bot", "area_id": "bedroom"}, {"id": "dev-plug", "area_id": "bedroom"},
                        {"id": "dev-k", "area_id": "living_room"}]
        self.areas = [{"area_id": "bedroom", "name": "Bedroom"}, {"area_id": "kitchen", "name": "Kitchen"},
                      {"area_id": "living_room", "name": "Living Room"}]
        self.aliases = {"switch.bedroom_bed_room_light_switch": ["bedroom light", None]}
        self.states = {
            "switch.bedroom_bed_room_light_switch": ("on", "Bed Room Light Switch"),
            "switch.bedroom_washroom_plug": ("off", "Washroom Plug"),
            "switch.bedroom_washroom_plug_led": ("on", "Washroom Plug LED"),
            "light.kitchen": ("unavailable", "Kitchen Light"),
            "sensor.bedroom_temperature": ("21.5", "Bedroom Temperature"),
            "cover.garage_door": ("closed", "Garage Door"),
        }
        self.requests: list[httpx.Request] = []
        self.commands: list[dict] = []
        self.actions: list[tuple[str, str]] = []           # (service, entity_id), as HA received them
        self.down = False
        self.slow = False                                   # actions time out
        self.stall = 0.0                                    # seconds each registry read hangs (a slow HA)

    def rename(self, old: str, new: str, name: str) -> None:
        """As HA's UI does: the entity id and the name change; the registry id stays."""
        next(e for e in self.entities if e["entity_id"] == old)["entity_id"] = new
        self.states[new] = (self.states.pop(old)[0], name)

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.down:
            raise httpx.ConnectTimeout("timed out", request=request)
        if request.headers.get("authorization") != f"Bearer {HA_TOKEN}":
            return httpx.Response(401, text="401: Unauthorized")
        if request.url.path == "/api/":
            return httpx.Response(200, json={"message": "API running."})
        if request.url.path == "/api/states":
            return httpx.Response(200, json=[self.state_object(e) for e in self.states])
        if request.url.path.startswith("/api/states/"):
            entity_id = request.url.path.removeprefix("/api/states/")
            if entity_id not in self.states:
                return httpx.Response(404, json={"message": "Entity not found."})
            return httpx.Response(200, json=self.state_object(entity_id))
        if request.method == "POST" and request.url.path.startswith("/api/services/"):
            if self.slow:
                raise httpx.ReadTimeout("timed out", request=request)
            domain, service = request.url.path.removeprefix("/api/services/").split("/")
            entity_id = json.loads(request.content)["entity_id"]
            self.actions.append((f"{domain}.{service}", entity_id))
            if entity_id.split(".")[0] != domain or service not in ("turn_on", "turn_off"):
                return httpx.Response(400, json={"message": "bad service"})
            old, name = self.states[entity_id]
            new = "on" if service == "turn_on" else "off"
            if old in ("unavailable", "unknown") or old == new:
                return httpx.Response(200, json=[])          # nothing changed: HA lists no states
            self.states[entity_id] = (new, name)
            return httpx.Response(200, json=[self.state_object(entity_id)])
        return httpx.Response(404, json={"message": "Not found"})

    def state_object(self, entity_id: str) -> dict:
        state, name = self.states[entity_id]
        return {"entity_id": entity_id, "state": state, "attributes": {"friendly_name": name}}

    def command(self, type_: str, **fields):
        self.commands.append({"type": type_, **fields})
        if type_ == "config/entity_registry/list":
            return [dict(e) for e in self.entities]
        if type_ == "config/device_registry/list":
            return self.devices
        if type_ == "config/area_registry/list":
            return self.areas
        if type_ == "config/entity_registry/get_entries":
            return {i: {"entity_id": i, "aliases": self.aliases.get(i, [])} for i in fields["entity_ids"]}
        raise AssertionError(type_)

    def connect(self, hass: HomeAssistant):
        """hass.websocket() without a socket (the real protocol: test_hass_websocket.py)."""
        fake = self

        class Commands:
            async def command(self, type_: str, **fields):
                return fake.command(type_, **fields)

        @asynccontextmanager
        async def websocket():
            token = hass._token()
            if fake.stall:
                await asyncio.sleep(fake.stall)
            if fake.down:
                raise ToolError("Home Assistant is unreachable (ConnectionRefusedError)")
            if token != HA_TOKEN:
                raise ToolError(REFUSED, 500)
            yield Commands()

        hass.websocket = websocket


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def issuer() -> FakeIssuer:
    return FakeIssuer()


@pytest.fixture
def upstream() -> FakeOpenMeteo:
    return FakeOpenMeteo()


@pytest.fixture
def weather(upstream) -> OpenMeteo:
    http = httpx.AsyncClient(transport=httpx.MockTransport(upstream.handler))
    return OpenMeteo(http, geocoding_url="https://geocoding.test/v1/search", forecast_url="https://forecast.test/v1/forecast")


@pytest.fixture
def home() -> FakeHomeAssistant:
    return FakeHomeAssistant()


@pytest.fixture
def token_file(tmp_path) -> Path:
    path = tmp_path / "home_assistant_token"
    path.write_text(HA_TOKEN + "\n")
    return path


@pytest.fixture
def hass(home, token_file) -> HomeAssistant:
    http = httpx.AsyncClient(base_url="http://ha.test", transport=httpx.MockTransport(home.handler))
    h = HomeAssistant(http, token_file)
    home.connect(h)
    return h


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def home_devices(hass, clock) -> HomeDevices:
    return HomeDevices(hass, refresh=60, min_refresh=10, listing_wait=0.2, clock=clock)


@pytest.fixture
def registry(weather, hass, home_devices) -> Registry:
    r = Registry()
    weather_tools.register(r, weather)
    pi_tools.register(r)
    home_tools.register(r, hass, home_devices)
    return r


@pytest.fixture
def verifier(issuer) -> TokenVerifier:
    http = httpx.AsyncClient(transport=httpx.MockTransport(issuer.handler))
    return TokenVerifier(issuer=ISSUER, audience="tools-service", jwks=JWKSCache(ISSUER, http=http))


@pytest.fixture
def api(registry, verifier, hass):
    with TestClient(create_api(registry, ServiceAuth(verifier), revision="test",
                               checks={"home_assistant": hass.health})) as c:
        yield c


@pytest.fixture
def mcp(registry, verifier):
    return create_mcp(registry, verifier, issuer=ISSUER, resource_url=MCP_URL, allowed_hosts=["testserver"],
                      revision="test")


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}
