"""The ChatGPT login's commands, run inside model-provider's container on CT 112:

    docker compose exec model-provider python -m app.openai login     sign in once (device code)
    docker compose exec model-provider python -m app.openai status    signed in? how old? saved?
    docker compose exec model-provider python -m app.openai refresh   refresh now (Codex), then save

`login` prints a URL and a one-time code to approve on your phone, then saves the login to OpenBao, so a
rebuilt host comes back signed in. The running service reads the disk at each request, so it uses a new
login at once. Tokens are never printed.
"""

from __future__ import annotations

import argparse
import asyncio
import json

from app.config import Settings


async def _login_and_stores():
    from service_auth import TokenClient

    from app.openai.login import ChatGPTLogin, stores

    settings = Settings()
    own, seed = stores(settings, TokenClient.from_env())
    return ChatGPTLogin(settings.CODEX_HOME, own, seed=seed), settings


async def login() -> None:
    from app.openai.codex import device_login

    settings = Settings()
    plan = await device_login(settings.CODEX_HOME)
    chatgpt, _ = await _login_and_stores()
    try:
        await chatgpt.save()
    finally:
        await chatgpt.aclose()
    status = chatgpt.status()
    print(f"Signed in (plan: {plan}). Saved to OpenBao: {'yes' if status['saved_to_openbao'] else 'NO'}.")


async def status() -> None:
    chatgpt, _ = await _login_and_stores()
    try:
        await chatgpt.restore()
    finally:
        await chatgpt.aclose()
    print(json.dumps(chatgpt.status(), indent=2))


async def refresh() -> None:
    chatgpt, _ = await _login_and_stores()
    try:
        await chatgpt.restore()
        await chatgpt.refresh()
    finally:
        await chatgpt.aclose()
    print(json.dumps(chatgpt.status(), indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.openai", description="model-provider's ChatGPT login")
    parser.add_argument("command", choices=["login", "status", "refresh"])
    asyncio.run({"login": login, "status": status, "refresh": refresh}[parser.parse_args().command]())


if __name__ == "__main__":
    main()
