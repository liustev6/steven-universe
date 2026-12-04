"""The parts on their own: usage readers, header rules, the owned login, OpenBao, connections.yaml."""

from __future__ import annotations

import asyncio
import json
import stat
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest

from app import connections, providers
from app.claude.messages import MessagesUsage
from app.claude.token import TokenFile
from app.credential import NotSignedIn
from app.openai.login import ChatGPTLogin, refreshed
from app.openai.responses import ResponsesUsage
from app.openbao import OpenBaoStore, StoreError
from app.protocol import request_headers
from tests.conftest import (ACCESS_TOKEN, NEW_ACCESS_TOKEN, Clock, FakeCodex, FakeStore, messages_stream,
                            responses_stream, run, write_login)

INFRA = Path(__file__).resolve().parents[4] / "infra/services/model-provider/connections.yaml"


# ---- usage readers ------------------------------------------------------------------------------------
def read(reader, chunks, content_type="text/event-stream"):
    reader.start(content_type)
    for c in chunks:
        reader.feed(c)
    return reader.finish()


@pytest.mark.parametrize("split", [None, 1, 7])
def test_responses_usage_survives_any_chunking(split):
    data = b"".join(responses_stream())
    chunks = [data] if split is None else [data[i:i + split] for i in range(0, len(data), split)]
    assert read(ResponsesUsage(), chunks)["total_tokens"] == 120


@pytest.mark.parametrize("split", [None, 1, 5])
def test_messages_usage_survives_any_chunking_and_takes_the_last_delta(split):
    data = b"".join(messages_stream()).replace(b"\n", b"\r\n")        # CRLF is legal SSE too
    chunks = [data] if split is None else [data[i:i + split] for i in range(0, len(data), split)]
    assert read(MessagesUsage(), chunks) == {"input_tokens": 10, "cache_read_input_tokens": 300,
                                              "cache_creation_input_tokens": 50, "output_tokens": 42,
                                              "total_tokens": 402}


def test_a_last_event_without_its_newline_still_counts():
    data = b"".join(responses_stream()).rstrip(b"\n")
    assert read(ResponsesUsage(), [data])["total_tokens"] == 120


def test_json_bodies_and_junk():
    body = json.dumps({"id": "m", "usage": {"input_tokens": 3, "output_tokens": 4}}).encode()
    assert read(MessagesUsage(), [body[:5], body[5:]], "application/json")["total_tokens"] == 7
    assert read(ResponsesUsage(), [b"<html>oops"], "text/html") == {}
    assert read(ResponsesUsage(), [b"data: [DONE]\n\ndata: {not json\n\ndata: 5\n\n"]) == {}
    assert read(ResponsesUsage(), [b'data: {"type": "response.completed", "response": {"usage": "x"}}\n\n']) == {}


def test_two_responses_in_one_stream_add_up():
    assert read(ResponsesUsage(), responses_stream(100) + responses_stream(50))["total_tokens"] == 150


def test_request_headers_drop_credentials_and_hop_by_hop():
    kept = request_headers({"Authorization": "Bearer x", "X-Api-Key": "k", "Host": "models", "Connection": "keep-alive",
                            "X-Model-Caller": "a", "X-Forwarded-For": "1.2.3.4", "Anthropic-Beta": "a,b",
                            "content-type": "application/json", "User-Agent": "codex"})
    assert kept == {"Anthropic-Beta": "a,b", "content-type": "application/json", "User-Agent": "codex"}


# ---- the ChatGPT login, owned (MP9, MA2, MA3) -----------------------------------------------------------
def ago(hours: float) -> str:
    return (datetime.now(UTC) - timedelta(hours=hours)).isoformat().replace("+00:00", "Z")


@pytest.fixture
def home(tmp_path):
    return tmp_path / "codex-home"


def test_headers_carry_the_token_and_account_and_follow_the_file(home):
    write_login(home)
    login = ChatGPTLogin(home, None)
    assert run(login.headers()) == {"authorization": f"Bearer {ACCESS_TOKEN}", "chatgpt-account-id": "acct"}
    write_login(home, NEW_ACCESS_TOKEN, ago(0))              # rewritten (the CLI's refresh, a new size)
    assert run(login.headers())["authorization"] == f"Bearer {NEW_ACCESS_TOKEN}"


@pytest.mark.parametrize("content", [None, "not json", "[]", json.dumps({"auth_mode": "apikey", "tokens": {"access_token": "k"}}),
                                     json.dumps({"tokens": {}})])
def test_no_usable_login(home, content):
    if content is not None:
        home.mkdir(parents=True)
        (home / "auth.json").write_text(content)
    login = ChatGPTLogin(home, None)
    with pytest.raises(NotSignedIn):
        run(login.headers())
    assert login.status()["signed_in"] is False


def test_a_refresh_is_saved_to_openbao(home):
    write_login(home)
    store, codex = FakeStore(), FakeCodex()
    login = ChatGPTLogin(home, store, refresher=codex)
    run(login.refresh())
    assert run(login.headers())["authorization"] == f"Bearer {NEW_ACCESS_TOKEN}"
    assert json.loads(store.bundle)["tokens"]["access_token"] == NEW_ACCESS_TOKEN
    run(login.save())
    assert store.saves == 1                                    # unchanged: not saved again
    assert login.status()["saved_to_openbao"] is True


def test_concurrent_401s_refresh_once(home):
    """Five requests hit an expired token together: one refresh (refresh tokens rotate), all retry."""
    write_login(home)
    codex = FakeCodex()
    login = ChatGPTLogin(home, FakeStore(), refresher=codex)

    async def five():
        return await asyncio.gather(*(login.unauthorized() for _ in range(5)))
    assert run(five()) == [True] * 5 and codex.calls == 1


def test_a_failed_refresh_is_rate_limited(home):
    write_login(home)
    clock, codex = Clock(), FakeCodex(fail=RuntimeError("no"))
    login = ChatGPTLogin(home, FakeStore(), refresher=codex, refresh_min=10, clock=clock)
    assert run(login.unauthorized()) is False and codex.calls == 1
    clock.now += 5
    assert run(login.unauthorized()) is False and codex.calls == 1
    assert login.status()["error"] == "refresh failed: RuntimeError"
    clock.now += 10
    codex.fail = None
    assert run(login.unauthorized()) is True and codex.calls == 2
    assert login.status()["error"] is None


def test_a_failed_save_is_not_fatal(home):
    write_login(home)
    store = FakeStore()
    store.broken = True
    login = ChatGPTLogin(home, store, refresher=FakeCodex())
    run(login.refresh())
    assert run(login.headers())["authorization"] == f"Bearer {NEW_ACCESS_TOKEN}"     # the model keeps working
    status = login.status()
    assert status["saved_to_openbao"] is False and status["error"].startswith("saving to OpenBao failed")


def test_a_refresh_by_another_process_is_reused(home):
    """`python -m app.openai refresh` ran while the service waited for the file lock: no second refresh."""
    write_login(home)
    codex = FakeCodex()
    login = ChatGPTLogin(home, FakeStore(), refresher=codex)

    async def scenario():
        import fcntl
        import os
        home.mkdir(parents=True, exist_ok=True)
        fd = os.open(home / ".refresh.lock", os.O_RDWR | os.O_CREAT, 0o600)
        fcntl.flock(fd, fcntl.LOCK_EX)                          # the CLI holds the lock
        task = asyncio.create_task(login.refresh())
        await asyncio.sleep(0.05)
        write_login(home, NEW_ACCESS_TOKEN, ago(0))             # ... and refreshes
        fcntl.flock(fd, fcntl.LOCK_UN)
        os.close(fd)
        await task
    run(scenario())
    assert codex.calls == 0 and run(login.headers())["authorization"] == f"Bearer {NEW_ACCESS_TOKEN}"


def test_keep_fresh_follows_the_logins_own_age(home):
    """A restart (a new process) doesn't reset the clock: the login's last_refresh decides."""
    write_login(home, last=ago(7))
    codex = FakeCodex()
    login = ChatGPTLogin(home, FakeStore(), refresh_every=6 * 3600, refresher=codex)
    assert login.refresh_due()

    async def tick():
        keeper = asyncio.create_task(login.keep_fresh(tick=0.02))
        await asyncio.sleep(0.2)
        keeper.cancel()
    run(tick())
    assert codex.calls == 1 and not login.refresh_due()        # once: the new login is 0 h old


def test_a_login_made_by_the_cli_is_saved_by_the_running_service(home):
    store = FakeStore()
    login = ChatGPTLogin(home, store)
    write_login(home, last=ago(1))                             # the CLI signed in

    async def tick():
        keeper = asyncio.create_task(login.keep_fresh(tick=0.02))
        await asyncio.sleep(0.1)
        keeper.cancel()
    run(tick())
    assert json.loads(store.bundle)["tokens"]["access_token"] == ACCESS_TOKEN


def test_restore_takes_the_newest_of_disk_openbao_and_the_seed(home):
    write_login(home, "disk", ago(5))
    own, seed = FakeStore("own", ago(3)), FakeStore("seed", ago(1))
    login = ChatGPTLogin(home, own, seed=seed)
    run(login.restore())
    assert run(login.headers())["authorization"] == "Bearer seed"
    assert stat.S_IMODE(login.auth_file.stat().st_mode) == 0o600
    assert json.loads(own.bundle)["tokens"]["access_token"] == "seed" and own.saves == 1   # OpenBao caught up
    assert login.status()["saved_to_openbao"] is True


def test_restore_never_goes_back_to_an_older_copy(home):
    write_login(home, "disk", ago(0))
    own, seed = FakeStore("own", ago(2)), FakeStore("seed", ago(9))
    login = ChatGPTLogin(home, own, seed=seed)
    run(login.restore())
    assert run(login.headers())["authorization"] == "Bearer disk"
    assert json.loads(own.bundle)["tokens"]["access_token"] == "disk"


def test_restore_from_its_own_copy_saves_nothing(home):
    own = FakeStore("own", ago(1))
    login = ChatGPTLogin(home, own, seed=FakeStore("seed", ago(30)))
    run(login.restore())
    assert run(login.headers())["authorization"] == "Bearer own" and own.saves == 0
    assert login.status()["saved_to_openbao"] is True


def test_a_seed_that_cant_be_read_is_ignored(home):
    """2.4e removes the seed's read from the policy: OpenBao answers 403, and that's fine."""
    seed = FakeStore("seed", ago(1))
    seed.broken = True
    own = FakeStore("own", ago(2))
    login = ChatGPTLogin(home, own, seed=seed)
    run(login.restore())
    assert run(login.headers())["authorization"] == "Bearer own" and login.status()["error"] is None


def test_the_seed_is_not_used_when_its_own_copy_cant_be_read(home):
    """OpenBao's own copy unknown (sealed): an older seed mustn't win, nor be saved over it."""
    own, seed = FakeStore("own", ago(2)), FakeStore("seed", ago(1))
    own.broken = True
    login = ChatGPTLogin(home, own, seed=seed)
    run(login.restore())
    assert seed.loads == 0 and own.saves == 0
    assert login.status()["signed_in"] is False and login.status()["error"].startswith("reading OpenBao failed")


def test_not_signed_in_at_start_is_restored_on_a_later_tick(home):
    own = FakeStore("own", ago(1))
    own.broken = True
    login = ChatGPTLogin(home, own)
    run(login.restore())
    own.broken = False                                        # unsealed

    async def tick():
        keeper = asyncio.create_task(login.keep_fresh(tick=0.02))
        await asyncio.sleep(0.1)
        keeper.cancel()
    run(tick())
    assert run(login.headers())["authorization"] == "Bearer own"


def test_signed_out_everywhere(home):
    login = ChatGPTLogin(home, FakeStore(), seed=FakeStore())
    run(login.restore())
    assert login.status() == {"kind": "chatgpt-login", "mode": "own", "signed_in": False, "refreshed_hours_ago": None,
                              "saved_to_openbao": False, "error": None}


def test_the_status_shows_no_secret(home):
    write_login(home, last=ago(2))
    status = ChatGPTLogin(home, FakeStore()).status()
    assert status["signed_in"] and status["refreshed_hours_ago"] == 2.0
    assert ACCESS_TOKEN not in json.dumps(status) and "never-read-here" not in json.dumps(status)


def test_last_refresh_unknown_counts_as_oldest():
    assert refreshed(None) < refreshed(FakeStore.login("t"))
    assert refreshed(json.dumps({"last_refresh": "2026-12-02T08:00:00"})).tzinfo is not None


def test_token_file(tmp_path):
    path = tmp_path / "token"
    f = TokenFile(path)
    assert f.status()["signed_in"] is False
    with pytest.raises(NotSignedIn):
        run(f.headers())
    path.write_text("tok\n")
    assert run(f.headers()) == {"authorization": "Bearer tok"} and f.status() == {"kind": "token-file", "signed_in": True}
    assert run(f.unauthorized()) is False


# ---- OpenBao -------------------------------------------------------------------------------------------
class Tokens:
    def __init__(self):
        self.audiences = []

    async def token(self, audience):
        self.audiences.append(audience)
        return "auth-service-jwt"


class Bao:
    """OpenBao's side: JWT login, KV v2 read and write at one path, revoke-self."""

    def __init__(self, path="services/model-provider/chatgpt-login"):
        self.path, self.kv, self.calls, self.sealed, self.read_only = path, None, [], False, False

    def __call__(self, r: httpx.Request) -> httpx.Response:
        self.calls.append((r.method, r.url.path, r.headers.get("x-vault-token"),
                           json.loads(r.content) if r.content else None))
        if self.sealed:
            return httpx.Response(503)
        if r.url.path == "/v1/auth/auth-service/login":
            return httpx.Response(200, json={"auth": {"client_token": "bao-token"}})
        if r.url.path == "/v1/auth/token/revoke-self":
            return httpx.Response(204)
        if r.url.path != f"/v1/kv/data/{self.path}":
            return httpx.Response(403)
        if r.method == "GET":
            return httpx.Response(404) if self.kv is None else httpx.Response(200, json={"data": {"data": self.kv}})
        if self.read_only:
            return httpx.Response(403)
        self.kv = json.loads(r.content)["data"]
        return httpx.Response(200, json={"data": {"version": 1}})


def store(bao: Bao, path="services/model-provider/chatgpt-login", tokens=None) -> OpenBaoStore:
    return OpenBaoStore("https://bao.test:8200/", path, tokens or Tokens(), role="model-provider",
                        http=httpx.AsyncClient(transport=httpx.MockTransport(bao)))


def test_openbao_store_round_trip_one_token_per_operation():
    bao, tokens = Bao(), Tokens()
    s = store(bao, tokens=tokens)
    assert run(s.load()) is None
    run(s.save("the-bundle"))
    assert run(s.load()) == "the-bundle" and bao.kv == {"value": "the-bundle"}
    assert set(tokens.audiences) == {"secrets-manager"}
    assert bao.calls[:3] == [
        ("POST", "/v1/auth/auth-service/login", None, {"role": "model-provider", "jwt": "auth-service-jwt"}),
        ("GET", "/v1/kv/data/services/model-provider/chatgpt-login", "bao-token", None),
        ("POST", "/v1/auth/token/revoke-self", "bao-token", None)]
    assert sum(1 for c in bao.calls if c[1] == "/v1/auth/token/revoke-self") == 3


def test_openbao_store_errors():
    bao = Bao()
    bao.sealed = True
    with pytest.raises(StoreError, match="sealed"):
        run(store(bao).load())
    with pytest.raises(StoreError, match="403"):
        run(store(Bao(), path="services/agent-service/codex_auth").load())      # outside the policy
    bao = Bao()
    bao.read_only = True
    with pytest.raises(StoreError, match="writing .* 403"):
        run(store(bao).save("x"))

    def down(r):
        raise httpx.ConnectError("no route")
    s = OpenBaoStore("https://bao.test", "p", Tokens(), role="r", http=httpx.AsyncClient(transport=httpx.MockTransport(down)))
    with pytest.raises(StoreError, match="unreachable"):
        run(s.save("x"))


# ---- connections.yaml ---------------------------------------------------------------------------------
def test_the_deployed_connections_file_loads():
    loaded = connections.load(INFRA)
    assert list(loaded) == ["chatgpt", "claude"]
    assert loaded["chatgpt"].upstream == "https://chatgpt.com/backend-api/codex"
    claude = loaded["claude"]
    assert (claude.protocol, claude.upstream, claude.credential) == (
        "anthropic-messages", "https://api.anthropic.com", "token-file")
    assert claude.token_file == Path("/run/secrets/claude_oauth_token")      # compose.yaml's mount of the deploy secret


GOOD = {"protocol": "anthropic-messages", "upstream": "https://api.anthropic.com/", "credential": "token-file",
        "token_file": "/run/secrets/claude_oauth_token"}


def test_a_token_file_connection():
    c = connections.parse({"connections": {"claude": GOOD}})["claude"]
    assert c.upstream == "https://api.anthropic.com" and c.token_file == Path("/run/secrets/claude_oauth_token")


@pytest.mark.parametrize("data", [
    None, {"connections": {}}, {"connections": []},
    {"connections": {"v1": GOOD}}, {"connections": {"Claude": GOOD}}, {"connections": {"claude": "x"}},
    {"connections": {"claude": {**GOOD, "protocol": "ollama"}}},
    {"connections": {"claude": {**GOOD, "upstream": "http://api.anthropic.com"}}},
    {"connections": {"claude": {**GOOD, "credential": "chatgpt-login"}}},
    {"connections": {"claude": {k: v for k, v in GOOD.items() if k != "token_file"}}},
    {"connections": {"claude": {**GOOD, "api_key": "x"}}},
])
def test_bad_connections_are_refused(data):
    with pytest.raises(connections.ConfigError):
        connections.parse(data)


# ---- the providers' registry --------------------------------------------------------------------------
def test_each_credential_kind_is_made_by_its_provider(tmp_path):
    from types import SimpleNamespace
    settings = SimpleNamespace(BAO_ADDR="https://bao.test", BAO_ROLE="model-provider", CODEX_HOME=tmp_path / "home",
                               CHATGPT_LOGIN_PATH="services/model-provider/chatgpt-login",
                               CHATGPT_LOGIN_SEED_PATH="services/agent-service/codex_auth",
                               LOGIN_REFRESH_HOURS=6, LOGIN_REFRESH_MIN_SECONDS=10)
    chatgpt = connections.Connection("chatgpt", "openai-responses", "https://x", "chatgpt-login")
    claude = connections.Connection("claude", "anthropic-messages", "https://y", "token-file", tmp_path / "t")
    login = providers.CREDENTIALS["chatgpt-login"](chatgpt, settings, Tokens())
    assert isinstance(login, ChatGPTLogin) and isinstance(login.store, OpenBaoStore)
    assert login.store.path == "services/model-provider/chatgpt-login" and login.seed.path == "services/agent-service/codex_auth"
    assert login.codex_home == tmp_path / "home" and login.refresh_every == 6 * 3600
    run(login.aclose())
    login = providers.CREDENTIALS["chatgpt-login"](chatgpt, SimpleNamespace(**{**vars(settings), "CHATGPT_LOGIN_SEED_PATH": ""}),
                                                   Tokens())
    assert login.seed is None                                  # after 2.4e: no seed
    run(login.aclose())
    token = providers.CREDENTIALS["token-file"](claude, settings, Tokens())
    assert isinstance(token, TokenFile) and token.path == tmp_path / "t"
    run(token.run())
    assert set(providers.CREDENTIALS) == set(connections.CREDENTIALS)
    assert set(providers.PROTOCOLS) == set(connections.PROTOCOLS) == {"openai-responses", "anthropic-messages"}


def test_the_login_restores_at_start_then_keeps_fresh(tmp_path):
    async def scenario():
        own = FakeStore("own", "2026-12-02T08:00:00Z")
        login = ChatGPTLogin(tmp_path / "home", own, refresher=FakeCodex())
        task = asyncio.create_task(login.run())
        await asyncio.sleep(0.05)
        task.cancel()
        return own.loads, login.status()["signed_in"]

    loads, signed_in = run(scenario())
    assert signed_in and loads == 1


def test_the_process_module_imports():
    import app.main  # noqa: F401  (its wiring is provider-agnostic: providers.CREDENTIALS)


# ---- ChatGPT's Codex endpoint: no content type (seen 2026-12-03) ---------------------------------------
@pytest.mark.parametrize("content_type", ["", "application/octet-stream"])
def test_a_stream_without_its_content_type_is_still_read(content_type):
    data = b"".join(responses_stream())
    assert read(ResponsesUsage(), [b"\n", data[:9], data[9:]], content_type)["total_tokens"] == 120


def test_a_json_body_without_its_content_type_is_still_read():
    body = json.dumps({"usage": {"input_tokens": 3, "output_tokens": 4}}).encode()
    assert read(MessagesUsage(), [b"  ", body], "")["total_tokens"] == 7


def test_only_the_plans_figures_are_plan_headers():
    from app.openai.responses import RESPONSES
    assert RESPONSES.is_plan_header("X-Codex-Primary-Used-Percent") and RESPONSES.is_plan_header("x-codex-plan-type")
    assert not RESPONSES.is_plan_header("x-codex-turn-state")
