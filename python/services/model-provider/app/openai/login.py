"""Your ChatGPT login, as Codex keeps it (auth.json): `Authorization: Bearer <access token>` and
`chatgpt-account-id`. **model-provider owns it** (model-provider.md MP9, CP2 2.4): the broker that was
agent-service's, moved here.

- **One refresher** (model-access.md MA2): refresh tokens rotate, so only this process refreshes, and
  Codex does it (app/openai/codex.py), never this code. A refresh runs when the login's own
  `last_refresh` is `refresh_every` old (6 hours: restarts never reset the clock), and when the upstream
  answers 401; concurrent 401s share one refresh, and a failed one isn't retried for `refresh_min`.
  Another process in the container (`python -m app.openai refresh`) is kept out by a file lock.
- **Durable** (MA3): after each refresh the login is saved to OpenBao (`kv/services/model-provider/
  chatgpt-login`). At start the newest by `last_refresh` of the disk, that copy and the seed (agent-
  service's old copy, until 2.4e) is used, written to disk and saved if OpenBao's copy is older.
- Tokens are never logged or shown: the status has states and ages only.
"""

from __future__ import annotations

import asyncio
import contextlib
import fcntl
import json
import logging
import os
import time
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.credential import NotSignedIn
from app.openai.codex import codex_refresh
from app.openbao import OpenBaoStore, StoreError

logger = logging.getLogger(__name__)

NEVER = datetime.min.replace(tzinfo=UTC)


def parse_login(bundle: str) -> tuple[str, str | None, str | None]:
    """(access token, account id, last_refresh) from Codex's auth.json; NotSignedIn if it holds none."""
    try:
        auth = json.loads(bundle)
    except ValueError:
        raise NotSignedIn("the saved login isn't valid JSON") from None
    if not isinstance(auth, dict):
        raise NotSignedIn("the saved login isn't a JSON object")
    tokens = auth.get("tokens") or {}
    if auth.get("auth_mode") not in (None, "chatgpt") or not isinstance(tokens, dict) or not tokens.get("access_token"):
        raise NotSignedIn("the saved login holds no ChatGPT access token")
    return tokens["access_token"], tokens.get("account_id"), auth.get("last_refresh")


def refreshed(bundle: str | None) -> datetime:
    """A bundle's `last_refresh` (Codex writes it); unknown counts as oldest."""
    try:
        value = json.loads(bundle or "").get("last_refresh")
        when = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return when if when.tzinfo else when.replace(tzinfo=UTC)
    except (ValueError, AttributeError, TypeError):
        return NEVER


class ChatGPTLogin:
    def __init__(self, codex_home: Path, store: OpenBaoStore | None, *, seed: OpenBaoStore | None = None,
                 refresh_every: float = 6 * 3600, refresh_min: float = 10.0,
                 refresher: Callable[[Path], Awaitable[None]] = codex_refresh, clock=time.monotonic):
        self.codex_home, self.store, self.seed = codex_home, store, seed
        self.refresh_every, self.refresh_min = refresh_every, refresh_min
        self._refresher, self.clock = refresher, clock
        self._lock = asyncio.Lock()
        self._refreshed_at: float | None = None        # our clock, the last refresh that worked
        self._failed_at: float | None = None           # our clock, the last refresh that didn't
        self._saved: str | None = None                 # what OpenBao last received (or held at start)
        self._error: str | None = None                 # the last refresh's or save's failure
        self._parsed: tuple[tuple[int, int], tuple[str, str | None]] | None = None

    @property
    def auth_file(self) -> Path:
        return self.codex_home / "auth.json"

    # ---- per request -----------------------------------------------------------------------------
    async def headers(self) -> dict[str, str]:
        token, account = self._credentials()
        headers = {"authorization": f"Bearer {token}"}
        if account:
            headers["chatgpt-account-id"] = account
        return headers

    def _credentials(self) -> tuple[str, str | None]:
        """From the disk, parsed again only when the file changed (a refresh rewrites it)."""
        try:
            st = self.auth_file.stat()
        except FileNotFoundError:
            raise NotSignedIn(f"no login at {self.auth_file}: run `python -m app.openai login` once") from None
        key = (st.st_mtime_ns, st.st_size)
        if self._parsed is None or self._parsed[0] != key:
            token, account, _ = parse_login(self._read_disk() or "")
            self._parsed = (key, (token, account))
        return self._parsed[1]

    async def unauthorized(self) -> bool:
        """The upstream refused the token: refresh, once for all the requests that hit it together.
        True: worth one retry (a refresh worked just now, ours or a concurrent request's)."""
        asked = self.clock()
        async with self._lock:
            if self._refreshed_at is not None and (self._refreshed_at > asked
                                                   or asked - self._refreshed_at < self.refresh_min):
                return True                             # refreshed meanwhile, or moments ago: retry with it
            if self._failed_at is not None and asked - self._failed_at < self.refresh_min:
                return False                            # it just failed: don't hammer the token endpoint
            try:
                await self._refresh()
            except Exception as exc:                    # Codex's error, a broken login: the 401 is relayed
                self._failed_at, self._error = self.clock(), f"refresh failed: {type(exc).__name__}"
                logger.error("refreshing the ChatGPT login after a 401 failed (%s)", type(exc).__name__)
                return False
        await self.save()
        return True

    # ---- refresh ---------------------------------------------------------------------------------
    async def refresh(self) -> None:
        """Refresh now (the 6-hourly one, or `python -m app.openai refresh`), then save. Raises if Codex fails."""
        async with self._lock:
            await self._refresh()
        await self.save()

    async def _refresh(self) -> None:
        """Under the lock: one refresh, unless another process in the container refreshed meanwhile."""
        before = self._last_refresh()
        with self._file_lock() as locked:
            await locked
            if self._last_refresh() != before:          # `python -m app.openai refresh` did it
                logger.info("login refreshed by another process (last_refresh %s)", self._last_refresh())
            else:
                await self._refresher(self.codex_home)
                logger.info("login refreshed (last_refresh %s -> %s)", before, self._last_refresh())
        self._refreshed_at, self._failed_at = self.clock(), None
        if self._error and self._error.startswith("refresh failed"):
            self._error = None

    @contextlib.contextmanager
    def _file_lock(self):
        """An exclusive flock on CODEX_HOME/.refresh.lock, taken in a thread; yields the awaitable."""
        self.codex_home.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd = os.open(self.codex_home / ".refresh.lock", os.O_RDWR | os.O_CREAT, 0o600)
        try:
            yield asyncio.to_thread(fcntl.flock, fd, fcntl.LOCK_EX)
        finally:
            with contextlib.suppress(OSError):
                fcntl.flock(fd, fcntl.LOCK_UN)
            os.close(fd)

    def refresh_due(self) -> bool:
        """Signed in, and the login was last refreshed more than `refresh_every` ago (or we can't tell)."""
        disk = self._read_disk()
        if disk is None:
            return False
        return (datetime.now(UTC) - refreshed(disk)).total_seconds() >= self.refresh_every

    async def keep_fresh(self, tick: float = 600) -> None:
        """Every `tick`: not signed in on disk, try the restore again (OpenBao may have been sealed at
        start); due, refresh; otherwise catch OpenBao up with the disk (a login made by the CLI, or a
        save that failed)."""
        while True:
            await asyncio.sleep(tick)
            try:
                if self._read_disk() is None:
                    await self.restore()
                elif self.refresh_due():
                    await self.refresh()
                else:
                    await self.save()
            except Exception as exc:                    # the next 401 tries again; the status shows its age
                self._error = f"scheduled refresh failed: {type(exc).__name__}"
                logger.error("the scheduled refresh or save failed (%s)", type(exc).__name__)

    async def run(self) -> None:
        await self.restore()
        await self.keep_fresh()

    # ---- the durable copy in OpenBao (MA3) -------------------------------------------------------
    async def save(self) -> None:
        """Save the disk's login to OpenBao if it changed since the last save."""
        bundle = self._read_disk()
        if self.store is None or bundle is None or bundle == self._saved:
            return
        try:
            await self.store.save(bundle)
        except StoreError as exc:
            self._error = f"saving to OpenBao failed: {exc}"
            logger.error("couldn't save the login to OpenBao: %s (the disk's copy still works)", exc)
            return
        self._saved = bundle
        if self._error and self._error.startswith("saving"):
            self._error = None
        logger.info("login saved to OpenBao (kv/%s)", self.store.path)

    async def restore(self) -> None:
        """At start: the newest of the disk's copy, OpenBao's and the seed's (the disk wins a tie: it's
        the one in use), on disk; then OpenBao's copy brought up to date. The seed counts only when
        OpenBao's own copy could be read: an older seed must never overwrite a newer copy unseen."""
        disk = self._read_disk()
        own = seed = None
        own_read = False
        if self.store is not None:
            try:
                own, own_read = await self.store.load(), True
            except StoreError as exc:
                self._error = f"reading OpenBao failed: {exc}"
                logger.error("couldn't read the login from OpenBao: %s", exc)
        if self.seed is not None and own_read:
            try:
                seed = await self.seed.load()
            except StoreError as exc:                   # gone in 2.4e: expected from then on
                logger.info("the seed (kv/%s) wasn't read: %s", self.seed.path, exc)
        copies = [b for b in (disk, own, seed) if b is not None]
        if not copies:
            logger.warning("not signed in: run `python -m app.openai login` once on this host")
            return
        newest = max(copies, key=refreshed)             # max keeps the first of equals: the disk's
        source = "disk" if newest == disk else "OpenBao" if newest == own else "the seed"
        if newest != disk:
            self._write_disk(newest)
            logger.info("login restored from %s (last_refresh %s)", source, refreshed(newest).isoformat())
        if own_read:
            if newest == own:
                self._saved = own
                if self._error and self._error.startswith("reading"):
                    self._error = None
            else:
                await self.save()                       # OpenBao has none, or an older one

    # ---- the status page -------------------------------------------------------------------------
    def status(self) -> dict[str, Any]:
        try:
            self._credentials()
            signed_in = True
        except NotSignedIn:
            signed_in = False
        last = refreshed(self._read_disk())
        age = None if last == NEVER else round((datetime.now(UTC) - last).total_seconds() / 3600, 1)
        return {"kind": "chatgpt-login", "mode": "own", "signed_in": signed_in, "refreshed_hours_ago": age,
                "saved_to_openbao": self._saved is not None and self._saved == self._read_disk(),
                "error": self._error}

    async def aclose(self) -> None:
        for store in (self.store, self.seed):
            if store is not None:
                await store.aclose()

    # ---- the file --------------------------------------------------------------------------------
    def _read_disk(self) -> str | None:
        try:
            return self.auth_file.read_text()
        except FileNotFoundError:
            return None

    def _write_disk(self, bundle: str) -> None:
        """Atomically, readable by this process only."""
        self.codex_home.mkdir(mode=0o700, parents=True, exist_ok=True)
        tmp = self.auth_file.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(bundle)
        tmp.replace(self.auth_file)

    def _last_refresh(self) -> str | None:
        try:
            return json.loads(self._read_disk() or "{}").get("last_refresh")
        except (ValueError, AttributeError):
            return None


def stores(settings, tokens) -> tuple[OpenBaoStore, OpenBaoStore | None]:
    """Its own copy (read and write) and the seed (read only; none if the setting is empty)."""
    own = OpenBaoStore(settings.BAO_ADDR, settings.CHATGPT_LOGIN_PATH, tokens, role=settings.BAO_ROLE)
    seed = (OpenBaoStore(settings.BAO_ADDR, settings.CHATGPT_LOGIN_SEED_PATH, tokens, role=settings.BAO_ROLE)
            if settings.CHATGPT_LOGIN_SEED_PATH else None)
    return own, seed


def from_connection(connection, settings, tokens) -> ChatGPTLogin:
    own, seed = stores(settings, tokens)
    return ChatGPTLogin(settings.CODEX_HOME, own, seed=seed, refresh_every=settings.LOGIN_REFRESH_HOURS * 3600,
                        refresh_min=settings.LOGIN_REFRESH_MIN_SECONDS)
