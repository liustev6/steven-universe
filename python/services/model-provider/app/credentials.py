"""What model-provider adds on the way out (MP9): each connection's credential.

    ChatGPTLogin   your ChatGPT login, as Codex keeps it (auth.json): `Authorization: Bearer <access
                   token>` and `chatgpt-account-id`. **CP1: a follower.** agent-service's broker owns
                   the login (refreshes it, saves it to OpenBao); model-provider only reads that copy,
                   at start, every few minutes, and again when the upstream answers 401. It never
                   refreshes: two refreshers would break each other (model-access.md MA2). CP2 makes
                   model-provider the owner.
    TokenFile      a static token from a file (a deploy secret), `Authorization: Bearer` (CP3: Claude).

Credentials never leave this module except as the headers of an upstream request: never in a log,
an error or a status (the status shows ages and states only).
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Protocol

import httpx

logger = logging.getLogger(__name__)


class NotSignedIn(RuntimeError):
    """No usable credential for a connection."""


class Credential(Protocol):
    async def headers(self) -> dict[str, str]: ...        # raises NotSignedIn
    async def unauthorized(self) -> bool: ...              # after an upstream 401: True if worth one retry
    def status(self) -> dict[str, Any]: ...


# ---- OpenBao, read-only ------------------------------------------------------------------------------
class StoreError(Exception):
    pass


class OpenBaoReader:
    """Reads one secret: logs in to OpenBao as `role` with an auth-service token (aud=secrets-manager),
    reads, and revokes the OpenBao token (it would expire in 10 minutes anyway)."""

    def __init__(self, addr: str, path: str, tokens, *, role: str, auth_path: str = "auth-service",
                 audience: str = "secrets-manager", http: httpx.AsyncClient | None = None):
        self._base, self.path = addr.rstrip("/") + "/v1", path
        self._tokens, self._role, self._auth_path, self._audience = tokens, role, auth_path, audience
        self._http = http or httpx.AsyncClient(timeout=15.0)

    async def aclose(self) -> None:
        await self._http.aclose()

    async def load(self) -> str | None:
        async with self._session() as bao:
            try:
                r = await self._http.get(f"{self._base}/kv/data/{self.path}", headers=bao)
            except httpx.HTTPError as exc:
                raise StoreError(f"OpenBao unreachable ({type(exc).__name__})") from None
        if r.status_code == 404:
            return None
        if r.status_code != 200:
            raise StoreError(f"reading kv/{self.path}: OpenBao answered {r.status_code}")
        try:
            return r.json()["data"]["data"]["value"]
        except (KeyError, TypeError, ValueError):
            raise StoreError(f"kv/{self.path} has no field 'value'") from None

    @asynccontextmanager
    async def _session(self) -> AsyncIterator[dict[str, str]]:
        token = await self._login()
        try:
            yield {"X-Vault-Token": token}
        finally:
            try:
                await self._http.post(f"{self._base}/auth/token/revoke-self", headers={"X-Vault-Token": token})
            except httpx.HTTPError:
                pass

    async def _login(self) -> str:
        try:
            jwt = await self._tokens.token(self._audience)
        except Exception as exc:                           # TokenRequestError, network
            raise StoreError(f"auth-service token for {self._audience}: {type(exc).__name__}") from None
        try:
            r = await self._http.post(f"{self._base}/auth/{self._auth_path}/login",
                                      json={"role": self._role, "jwt": jwt})
        except httpx.HTTPError as exc:
            raise StoreError(f"OpenBao unreachable ({type(exc).__name__})") from None
        if r.status_code == 503:
            raise StoreError("OpenBao is sealed")
        if r.status_code != 200:
            raise StoreError(f"OpenBao login refused ({r.status_code})")
        return r.json()["auth"]["client_token"]


# ---- the ChatGPT login, followed ---------------------------------------------------------------------
def _parse_login(bundle: str) -> tuple[str, str | None, str | None]:
    """(access token, account id, last_refresh) from Codex's auth.json; NotSignedIn if it holds none."""
    try:
        auth = json.loads(bundle)
    except ValueError:
        raise NotSignedIn("the saved login isn't valid JSON") from None
    tokens = (auth.get("tokens") or {}) if isinstance(auth, dict) else {}
    if auth.get("auth_mode") not in (None, "chatgpt") or not tokens.get("access_token"):
        raise NotSignedIn("the saved login holds no ChatGPT access token")
    return tokens["access_token"], tokens.get("account_id"), auth.get("last_refresh")


class ChatGPTLogin:
    def __init__(self, store, *, reread_every: float = 300.0, reread_min: float = 10.0, clock=time.monotonic):
        self.store, self.reread_every, self.reread_min, self.clock = store, reread_every, reread_min, clock
        self._token: str | None = None
        self._account: str | None = None
        self._last_refresh: str | None = None              # the owner's, from the bundle
        self._read_at: float | None = None                 # our clock, at the last read
        self._read_ok_at: datetime | None = None
        self._error: str | None = None
        self._lock = asyncio.Lock()

    async def read(self) -> bool:
        """Read the owner's copy now. True if the access token changed."""
        async with self._lock:
            self._read_at = self.clock()
            try:
                bundle = await self.store.load()
                if bundle is None:
                    raise NotSignedIn(f"nothing saved at kv/{self.store.path}: the owner hasn't signed in")
                token, account, last = _parse_login(bundle)
            except (StoreError, NotSignedIn) as exc:
                self._error = str(exc)
                logger.error("reading the ChatGPT login failed: %s", exc)
                return False
            changed = token != self._token
            self._token, self._account, self._last_refresh = token, account, last
            self._read_ok_at, self._error = datetime.now(UTC), None
            if changed:
                logger.info("ChatGPT login read (owner's last refresh %s)", last)
            return changed

    async def headers(self) -> dict[str, str]:
        if self._token is None:
            await self.read()
        if self._token is None:
            raise NotSignedIn(self._error or "no ChatGPT login")
        headers = {"authorization": f"Bearer {self._token}"}
        if self._account:
            headers["chatgpt-account-id"] = self._account
        return headers

    async def unauthorized(self) -> bool:
        """The upstream refused the token: the owner may have refreshed since our last read."""
        if self._read_at is not None and self.clock() - self._read_at < self.reread_min:
            return False
        return await self.read()

    async def follow(self) -> None:
        """Every `reread_every`: catch up with the owner's refreshes before a request finds them."""
        while True:
            await asyncio.sleep(self.reread_every)
            try:
                await self.read()
            except Exception:                              # logged; the next request tries again
                logger.exception("re-reading the ChatGPT login failed")

    def status(self) -> dict[str, Any]:
        return {"kind": "chatgpt-login", "mode": "follow", "signed_in": self._token is not None,
                "last_refresh": self._last_refresh,
                "read_at": self._read_ok_at.isoformat() if self._read_ok_at else None, "error": self._error}


# ---- a static token -----------------------------------------------------------------------------------
class TokenFile:
    """A token in a file (a deploy secret, mode 600), read at each request: a renewal needs no restart."""

    def __init__(self, path: Path):
        self.path = path

    def _read(self) -> str:
        try:
            token = self.path.read_text().strip()
        except OSError:
            token = ""
        if not token:
            raise NotSignedIn(f"no token at {self.path}")
        return token

    async def headers(self) -> dict[str, str]:
        return {"authorization": f"Bearer {self._read()}"}

    async def unauthorized(self) -> bool:
        return False                                       # nothing to refresh: a person renews it

    def status(self) -> dict[str, Any]:
        try:
            self._read()
            present = True
        except NotSignedIn:
            present = False
        return {"kind": "token-file", "signed_in": present}
