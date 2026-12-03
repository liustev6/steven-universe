# model-provider

The models, on CT 112 (`models.lan.liustev6.ca`): every model credential behind one service, relayed
in each provider's own protocol ([model-provider.md](../../../docs/specs/model-provider.md)). It is
the only process that holds a model credential or calls a model provider.

| Route | What | Token |
|---|---|---|
| `POST\|GET\|HEAD /{connection}/{path}` | relayed to the connection's upstream + `/{path}`, unchanged and streamed: Codex's `base_url` is `https://models.lan.liustev6.ca/chatgpt`, Claude Code's `ANTHROPIC_BASE_URL` `https://models.lan.liustev6.ca/claude` | `models:call` and a `model_access` detail covering `<connection>/<model>` |
| `GET /v1/connections` | the connections this token may use, and which models | `models:call` |
| `GET /v1/status` | per connection: the credential's state (never the credential), requests, refusals, tokens, the latest plan figures | `status:read` |
| `GET /health` | up | none |

**Connections** (`infra/services/model-provider/connections.yaml`): a name, a protocol, an upstream and a credential.

| Connection | Protocol | Credential |
|---|---|---|
| `chatgpt` | `openai-responses` (Codex) | your ChatGPT login. **CP1: followed**: agent-service owns it and saves it to OpenBao after each refresh; model-provider reads that copy (role `model-provider`, read-only) at start, every 5 minutes, and once more when the upstream answers 401. It never refreshes |
| `claude` (CP3) | `anthropic-messages` (Claude Code) | your Claude plan's `claude setup-token`, a host-only file read at each request |

**Per request:** the token is checked; the body's top-level `model` is checked against the grant
(fails closed: a compressed, non-JSON or model-less body is refused); the caller's `authorization`,
`x-api-key` and `x-model-*` headers are dropped and the connection's credential added; everything
else (`anthropic-beta`, `anthropic-version`, Codex's headers) passes verbatim. The answer streams back
byte for byte, its usage read as it passes, then one audit line (`model_provider.audit`: connection,
path, client, `X-Model-Caller`, `X-Model-Session`, model, status, request id, usage, duration).
Refusals of our own are in the connection's protocol (OpenAI's `{"error": {...}}`, Anthropic's
`{"type": "error", ...}`): 401, 403 (a model outside the grant: never 429, which both agents retry),
404, 413, 502, 503 (not signed in), 504. Upstream errors are relayed unmodified.

**Code:** one folder per provider, everything specific to it; the rest knows no provider.

| Where | What |
|---|---|
| `app/openai/` | `responses.py`: Codex's protocol (header rules, refusal shape, usage reader); `login.py`: your ChatGPT login (CP1 follows it; CP2's broker lands here) |
| `app/claude/` | `messages.py`: Claude Code's protocol; `token.py`: your Claude plan's setup-token |
| `app/providers.py` | the one list of providers, by the names `connections.yaml` uses |
| `app/protocol.py`, `app/credential.py` | what every protocol and credential has (the base classes, the headers never sent upstream) |
| `app/api.py`, `app/access.py` | the routes and the relay; the grant decision |
| `app/openbao.py`, `app/connections.py`, `app/config.py`, `app/main.py` | OpenBao (read-only), connections.yaml, settings, the process |

**Develop:**

    uv venv -p 3.11 .venv && uv pip install -p .venv -r requirements-dev.txt
    .venv/bin/python -m pytest -q

**Deploy:** `infra/deployment/deploy.sh model-provider` (manifest: `infra/services/model-provider/`).
The smoke test never calls a model: its grant is `chatgpt/smoke-test`, a model no request uses.
