"""OpenBao, read-only: where a provider's login is kept (secrets-manager). No provider logic here."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx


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
