"""Smoke test against the running model-provider, with the real service_auth library.

Run by infra/deployment/deploy-target.sh (the Smoke test step) after every deploy, inside the just-built
image (it has service_auth and httpx) with host networking, so requests go through DNS, port 443 and TLS
exactly like a real caller's.

It never calls a model (model-provider.md, CP rule 3: a deploy mustn't spend a plan). It authenticates as
`smoke-test`, whose grant at model-provider is `chatgpt/smoke-test`, a model no request uses, and
`status:read` (auth-service policy.yaml). So it checks that: a token is required; a real model is refused
before anything reaches the upstream, in OpenAI's error shape; `/v1/connections` shows only its grant;
`/v1/status` answers. The ChatGPT login not being readable is reported, not failed: it's agent-service's
login, followed (CP1), and OpenBao may be sealed.
"""

import asyncio
import sys
from pathlib import Path

import httpx
from service_auth import TokenClient

ISSUER = "https://auth.lan.liustev6.ca"
URL = "https://models.lan.liustev6.ca"
failures = 0


def check(name: str, ok: bool, detail: str = "") -> None:
    global failures
    failures += not ok
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f"  ({detail})" if detail else ""))


def openai_error(r: httpx.Response) -> str | None:
    try:
        return r.json()["error"]["type"]
    except (ValueError, KeyError, TypeError):
        return None


async def main() -> int:
    tokens = TokenClient(ISSUER, "smoke-test", Path("/t/secret").read_text().strip())
    async with httpx.AsyncClient(base_url=URL, timeout=15) as http:
        r = await http.get("/health")
        check("health", r.status_code == 200 and r.json().get("status") == "healthy", r.text[:120])

        r = await http.post("/chatgpt/responses", json={"model": "gpt-5.5", "input": "hi"})
        check("no token: 401 in OpenAI's shape", r.status_code == 401 and openai_error(r) == "authentication_error",
              f"{r.status_code} {r.text[:120]}")

        token = await tokens.token("model-provider")
        auth = {"authorization": f"Bearer {token}"}
        r = await http.post("/chatgpt/responses", headers=auth, json={"model": "gpt-5.5", "input": "hi"})
        check("a model outside the grant: 403 in OpenAI's shape, nothing sent upstream",
              r.status_code == 403 and openai_error(r) == "permission_error", f"{r.status_code} {r.text[:160]}")

        r = await http.post("/nowhere/responses", headers=auth, json={"model": "x"})
        check("an unknown connection: 404", r.status_code == 404, str(r.status_code))

        r = await http.get("/v1/connections", headers=auth)
        listed = r.json().get("connections") if r.status_code == 200 else None
        check("/v1/connections shows only its grant",
              listed == [{"name": "chatgpt", "protocol": "openai-responses", "path": "/chatgpt",
                          "models": ["smoke-test"], "signed_in": listed[0]["signed_in"]}] if listed else False,
              str(listed))

        r = await http.get("/v1/status", headers=auth)
        check("/v1/status", r.status_code == 200 and "chatgpt" in r.json().get("connections", {}), str(r.status_code))
        if r.status_code == 200:
            login = r.json()["connections"]["chatgpt"]["credential"]
            if login.get("signed_in"):
                check("the ChatGPT login is followed", True, f"owner's last refresh {login.get('last_refresh')}")
            else:
                print(f"WARN  the ChatGPT login isn't readable yet, not a failure of this deploy  ({login.get('error')})")
    await tokens.aclose()
    print(f"{'OK' if not failures else 'FAILED'}: {failures} failure(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
