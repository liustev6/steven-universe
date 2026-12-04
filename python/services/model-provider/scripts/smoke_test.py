"""Smoke test against the running model-provider, with the real service_auth library.

Run by infra/deployment/deploy-target.sh (the Smoke test step) after every deploy, inside the just-built
image (it has service_auth and httpx) with host networking, so requests go through DNS, port 443 and TLS
exactly like a real caller's.

It never calls a model (model-provider.md, CP rule 3: a deploy mustn't spend a plan). It authenticates as
`smoke-test`, whose grant at model-provider is `chatgpt/smoke-test` and `claude/smoke-test`, models no
request uses, and `status:read` (auth-service policy.yaml). So it checks that: a token is required; a real
model is refused before anything reaches the upstream, in each connection's own error shape;
`/v1/connections` shows only its grant; `/v1/status` answers. On `claude` it also lists the models
(`GET /v1/models`, which spends nothing): Anthropic accepting the plan's token through model-provider.
The ChatGPT login not being signed in is reported, not failed: model-provider restores it from OpenBao,
which may be sealed after a reboot.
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


def anthropic_error(r: httpx.Response) -> str | None:
    try:
        body = r.json()
        return body["error"]["type"] if body.get("type") == "error" else None
    except (ValueError, KeyError, TypeError, AttributeError):
        return None


CLAUDE = {"anthropic-version": "2023-06-01"}
CLAUDE_BODY = {"model": "claude-opus-5-5", "max_tokens": 8, "messages": [{"role": "user", "content": "hi"}]}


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

        r = await http.post("/claude/v1/messages", json=CLAUDE_BODY, headers=CLAUDE)
        check("claude, no token: 401 in Anthropic's shape",
              r.status_code == 401 and anthropic_error(r) == "authentication_error", f"{r.status_code} {r.text[:120]}")

        r = await http.post("/claude/v1/messages", json=CLAUDE_BODY, headers={**auth, **CLAUDE})
        check("claude, a model outside the grant: 403 in Anthropic's shape, nothing sent upstream",
              r.status_code == 403 and anthropic_error(r) == "permission_error", f"{r.status_code} {r.text[:160]}")

        r = await http.get("/claude/v1/models", headers={**auth, **CLAUDE})
        ids = [m.get("id") for m in r.json().get("data", [])] if r.status_code == 200 else []
        check("claude: Anthropic takes the plan's token through model-provider (GET /v1/models, nothing spent)",
              r.status_code == 200 and bool(ids), f"{len(ids)} models" if ids else f"{r.status_code} {r.text[:160]}")

        r = await http.get("/v1/connections", headers=auth)
        listed = r.json().get("connections") if r.status_code == 200 else None
        shape = [{k: c[k] for k in ("name", "protocol", "path", "models")} for c in listed or []]
        check("/v1/connections shows only its grant",
              shape == [{"name": "chatgpt", "protocol": "openai-responses", "path": "/chatgpt", "models": ["smoke-test"]},
                        {"name": "claude", "protocol": "anthropic-messages", "path": "/claude", "models": ["smoke-test"]}],
              str(listed))

        r = await http.get("/v1/status", headers=auth)
        conns = r.json().get("connections", {}) if r.status_code == 200 else {}
        check("/v1/status", r.status_code == 200 and {"chatgpt", "claude"} <= set(conns), str(r.status_code))
        if conns:
            login = conns["chatgpt"]["credential"]
            if login.get("signed_in"):
                check("the ChatGPT login is signed in", True, f"refreshed {login.get('refreshed_hours_ago')} h ago")
            else:
                print(f"WARN  the ChatGPT login isn't signed in yet, not a failure of this deploy  ({login.get('error')})")
            check("the Claude token is present", conns.get("claude", {}).get("credential", {}).get("signed_in") is True)
    await tokens.aclose()
    print(f"{'OK' if not failures else 'FAILED'}: {failures} failure(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
