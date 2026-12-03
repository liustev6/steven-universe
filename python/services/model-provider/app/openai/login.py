"""Your ChatGPT login, as Codex keeps it (auth.json): `Authorization: Bearer <access token>` and
`chatgpt-account-id`.

**CP1: a follower.** agent-service's broker owns the login (refreshes it, saves it to OpenBao);
model-provider only reads that copy, at start, every few minutes, and again when the upstream answers
401. It never refreshes: two refreshers would break each other (model-access.md MA2). CP2 makes
model-provider the owner, and the broker moves into this folder.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from datetime import UTC, datetime
from typing import Any

from app.credential import NotSignedIn
from app.openbao import OpenBaoReader, StoreError

logger = logging.getLogger(__name__)


def parse_login(bundle: str) -> tuple[str, str | None, str | None]:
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
                token, account, last = parse_login(bundle)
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

    async def run(self) -> None:
        """At start, then following."""
        await self.read()
        await self.follow()

    async def aclose(self) -> None:
        if hasattr(self.store, "aclose"):
            await self.store.aclose()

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


def from_connection(connection, settings, tokens) -> ChatGPTLogin:
    """CP1: agent-service's OpenBao copy, read as the role `model-provider` (read-only)."""
    reader = OpenBaoReader(settings.BAO_ADDR, settings.CHATGPT_LOGIN_PATH, tokens, role=settings.BAO_ROLE)
    return ChatGPTLogin(reader, reread_every=settings.LOGIN_REREAD_SECONDS,
                        reread_min=settings.LOGIN_REREAD_MIN_SECONDS)
