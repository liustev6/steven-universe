# Spec: model-provider (every model credential, one service, each agent in its own protocol)

**Status: proposed** (2026-12-02), not built. It takes over agent-service's auth broker
([model-access.md](agent-service/model-access.md)) and adds Claude. Related:
[auth-service.md](auth-service.md) (grants), [agent-service](agent-service/README.md) (the gateway,
the first caller), [secrets-manager.md](secrets-manager.md), [boot.md](boot.md),
[lxc-setup.md](../lxc-setup.md).

## What it is
**model-provider** is the one service that holds model credentials and talks to model providers. A
caller sends a model request in the protocol its agent already speaks, with its own auth-service
token. model-provider checks the token's grant, swaps it for the real credential, and relays the
request and its stream untouched:
- **Codex** speaks OpenAI's Responses API, paid by your ChatGPT plan (today's route A, moved here);
- **Claude Code** speaks Anthropic's Messages API, paid by your Claude plan, for your personal
  prototypes (MP12; an API key is the fallback).

It replaces the auth broker inside agent-service. agent-service's gateway keeps its job at the
sandbox's door (pairing, the profile's model, the turn's budget), and its model route now forwards to
model-provider instead of OpenAI. Other services can use the models too: doppelwerk (CT 111), the
code reviewer, is the next caller.

```
 sandbox: Codex ──Responses──▶ gateway /model (CT 107) ──Responses + agent-service's token──┐
          (later Claude Code ──Messages──▶ the same door)                                    │
 doppelwerk (CT 111): Claude Code or Codex ──its protocol + doppelwerk's token────────────┐  │
                                                                                          ▼  ▼
 ┌─ model-provider (CT 112, models.lan.liustev6.ca) ─────────────────────────────────────────────┐
 │  token ok? grant covers <connection>/<model>?  (auth-service token, aud=model-provider)       │
 │  /chatgpt/…  swap for your ChatGPT login ──HTTPS──▶ chatgpt.com/backend-api/codex  (Responses) │
 │  /claude/…   swap for your Claude token ──────────▶ api.anthropic.com               (Messages) │
 │  logins: refreshed here only, saved to OpenBao ──▶ OpenBao                                    │
 └───────────────────────────────────────────────────────────────────────────────────────────────┘
```

**No protocol is translated.** A connection is one provider with one credential, and each speaks
its own protocol: the Codex client calls a Responses connection, Claude Code a Messages one. The
body and the stream pass through byte for byte; model-provider reads only the `model` it asks for
and the usage in the stream, as the gateway does today.

## Concepts
| Term | Meaning |
|---|---|
| **Connection** | One provider account with one credential and one protocol: `chatgpt` (your ChatGPT plan, Responses, upstream `chatgpt.com/backend-api/codex`) and `claude` (your Claude plan, Messages, upstream `api.anthropic.com`). Later perhaps `anthropic` (an Anthropic API key, MP12's fallback), `openai` (an OpenAI API key) or a local model. Defined in `connections.yaml`, reviewed in git |
| **Protocol** | The wire format of a connection: `openai-responses` or `anthropic-messages`. It decides what model-provider reads (the model, the usage) and how it words a refusal |
| **Caller** | A service with an auth-service client and a grant at `model-provider`: agent-service, doppelwerk |
| **Model location** | `<connection>/<model>`, what a grant names: `chatgpt/gpt-5.5`; `chatgpt/` = every model of the connection |

## Decisions
| ID | Decision | Why |
|---|---|---|
| MP1 | **A standalone service on its own LXC** (CT 112, `models.lan.liustev6.ca`, port 443, LAN only), deployed by the pipeline. It's the only process that holds a model credential or calls a model provider. agent-service's broker moves here and is deleted from agent-service | A login has one owner (MA2), and more than one service now needs models: a second copy of the ChatGPT login (in doppelwerk) would break the first at its next refresh. The credentials leave the control plane |
| MP2 | **Native pass-through per connection, no translation.** `/{connection}/{path}` is relayed to the connection's upstream + `/{path}`: Codex's `base_url` is `https://models.lan.liustev6.ca/chatgpt` (it calls `/chatgpt/responses`); Claude Code's `ANTHROPIC_BASE_URL` is `https://models.lan.liustev6.ca/claude` (it calls `/claude/v1/messages`). Each agent is paired with a connection that speaks its protocol | Each agent is tuned to its own model's protocol, and translation loses what makes it work: Codex's encrypted reasoning items and freeform `apply_patch` tool, Claude's signed thinking blocks, prompt caching, beta headers. Nothing to translate means nothing to keep in step with two moving APIs |
| MP3 | **Callers authenticate with auth-service tokens** (`aud=model-provider`, `Authorization: Bearer`, the receiver side of service-auth): scope `models:call`; which models, as `authorization_details` of a new type **`model_access`** (RFC 9396; action `call`, prefix locations `<connection>/<model>`). **`requires_details`**: a grant must name its connections or models, and none named is no access, never all | The same mechanism as every service here (A5), reviewed in `policy.yaml`. The connection is part of the location, so "agent-service may use your ChatGPT plan, doppelwerk only Claude" is one line each |
| MP4 | **Grants are per calling service, not per end caller.** agent-service calls with **its own** token, not one exchanged for the turn's caller (unlike tools and files, TL4). Who asked is passed along for the record only: `X-Model-Caller` (the session's owner, e.g. `service:pi-server`) and `X-Model-Session`, logged, never checked | A turn can run for longer than its caller's 10-minute token (A4): a research or file task's model calls would fail half-way through, which is acceptable for an occasional tool call but not for the model. Which caller may use which model is agent-service's decision, by profile (MP14) |
| MP5 | **The model is checked against the grant on every request:** the top-level `model` of a JSON body (both protocols put it there). A body it can't read (not JSON, compressed) is refused when the request has one. A request without a body (`GET /chatgpt/models`) needs any grant on its connection | The grant is real only if the body can't name another model. Fails closed, as the gateway's pin does today |
| MP6 | **Refusals in the caller's protocol,** so the agent shows them instead of a parse error: OpenAI's `{"error": {...}}` on Responses connections, Anthropic's `{"type": "error", "error": {...}}` on Messages ones; **403, never 429** (both agents retry a 429). Its own routes (`/v1/…`) use RFC 9457 problem details, like the other services | An agent that can't read a refusal retries or hangs; one that reads it can say why it stopped |
| MP7 | **Headers by protocol.** Dropped before upstream: the caller's `authorization` and `x-api-key` (Claude Code's `apiKeyHelper` sends its value in both), hop-by-hop headers, `x-model-*`. Added: the connection's credential. Everything else the caller sends passes through unchanged, **`anthropic-version` and `anthropic-beta` verbatim, never allowlisted value by value** (Claude Code's own rule for gateways: "the set changes with Claude Code releases"), and the query string (`/v1/messages?beta=true`). Passed back: Responses: `content-type`, `x-request-id`, `x-codex-*`, `x-ratelimit-*`, `openai-*`, `retry-after`; Messages: `content-type`, `request-id`, `anthropic-*` (its rate-limit headers among them), `retry-after`, `x-should-retry`. **Upstream error bodies are relayed unmodified.** Requests upstream ask for `accept-encoding: identity` | Claude Code turns features on with beta headers and recovers from some errors by their exact wording; Codex reads its plan's usage from response headers. Dropping any of them breaks a feature quietly. Plain bytes let the usage be read without decompressing |
| MP8 | **Usage is read from each protocol's own stream** and logged per request: Responses' final event (`response.completed`/`.incomplete`/`.failed`, `usage`); Messages' `message_start` (input and cache tokens) and the **last** `message_delta` (output tokens: its counts are cumulative, so they're taken, not added up); a non-streamed body's `usage`. One audit line per request: client, `X-Model-Caller`, connection, model, status, tokens, duration, the request id. The latest plan snapshot each connection's headers carry is kept for the status page | What was spent, by whom, is known in one place for every provider. **Budgets stay where they are for now** (the gateway's per-turn meter, G14); a ledger and quotas per caller are a later step, needing storage (Open questions) |
| MP9 | **One owner per login, refreshed here only** (MA2–MA4 carried over): the ChatGPT login is refreshed by Codex in model-provider (every 6 hours, and on a 401), saved to OpenBao after each refresh (`kv/services/model-provider/chatgpt-login`; a policy that lets model-provider write it), restored at start from the newer of the disk's and OpenBao's copies. Signing in stays one-time, by device code, from a CLI on CT 112. **Static credentials** (an API key, a long-lived token) are ordinary deploy secrets (S4 files from OpenBao) | Refresh tokens rotate: two refreshers break each other. A static secret doesn't change, so the deployer's usual path fits |
| MP10 | **Personal use only** (MA5): the subscriptions pay only for your own services and apps, as your account. A service that would serve another person gets an API-key connection instead | Plans are personal; sharing one is account sharing |
| MP11 | **Streams are relayed without buffering**, over one kept-alive connection pool per upstream; the client's disconnect closes the upstream request. Budget: **≤ 5 ms added at the median** (one LAN hop and TLS), measured before the gateway switches over | Every voice turn pays this hop. The model's own first token is 1–2 s; the hop must stay invisible next to it |
| MP12 | **The `claude` connection uses your own Claude subscription** (your decision, 2026-12-02): the one-year token `claude setup-token` makes, signed in as you, kept as a static deploy secret (MP9) and sent as `Authorization: Bearer` upstream. **Only for your own personal, non-commercial prototypes** (MP10), and **only for the unmodified Claude Code binary** as the client: a grant on `claude/` goes only to callers that run Claude Code. **The fallback is an API key:** an `anthropic` connection (Claude Console, `x-api-key`) is the same code with another credential, and a caller moves to it by its grant and base URL ("Claude's credential" below) | Your plan pays, as ChatGPT's does for Codex, and the token needs no refresh: one secret a year, nothing like the ChatGPT login's rotation. Anthropic's terms are written for products and other people's credentials; this is one person, their own account, their own lab. The risk that their wording reaches further is yours to take, and switching is a configuration change |
| MP13 | **The network allows only its callers:** a Proxmox firewall on CT 112, as VM 200's: in, 443 from agent-service (CT 107), doppelwerk (CT 111), api-service (CT 106, the status page) and pve01 (diagnosis); out, DNS, auth-service (its keys), OpenBao, and HTTPS to the internet | It holds the most valuable credentials in the lab. Sandboxes can't reach it in any case (VM 200's firewall, R5); this is the same second wall for the LAN |
| MP14 | **agent-service picks the connection by profile:** a profile names its `engine` (`codex` today; `claude-code` once agent-runtime has it) and its `connection` (`chatgpt` today), which must speak the engine's protocol (checked when profiles load). Which caller may use which profile stays as it is (any `chat:write` caller, any profile); per-caller profiles are a later agent-service change | The engine and the connection come in pairs (MP2); the profile is already where the model is pinned (G5, G9) |

## API
| Route | What |
|---|---|
| `POST`/`GET` `/{connection}/{path}` | `models:call` with `model_access` covering `<connection>/<model>`: relayed to the connection's upstream (MP2–MP8). Streams as the upstream streams |
| `GET /v1/connections` | `models:call`: the connections the token may use, each with its protocol, the models its grant names and whether it's signed in. For a caller setting itself up |
| `GET /v1/status` | `status:read`, for the lab's status page: per connection, signed in, the login's age, saved to OpenBao, the latest plan snapshot (the 5-hour and weekly windows), requests and tokens since start. Counts only, never secrets or callers' content |
| `GET /health` | liveness, no token |

**Sign-in, on CT 112 only** (`ssh models-host model-provider login chatgpt`): a device code to
approve on your phone, as `python -m app.broker login` today. Status: `model-provider status`.

## Auth on each hop
| Hop | Credential | Checked by |
|---|---|---|
| sandbox → gateway `/model` | the session capability + `X-Sandbox-Id` (C7) | the gateway: the session, the profile's model, the turn's budget |
| gateway → model-provider | agent-service's token: `aud=model-provider`, `models:call`, `model_access` `chatgpt/` (later `claude/`); `X-Model-Caller`, `X-Model-Session` for the record | model-provider: signature, audience, the grant against the body's model |
| doppelwerk → model-provider | doppelwerk's own token, its grant (e.g. `claude/`) | the same |
| model-provider → OpenAI | your ChatGPT access token, `chatgpt-account-id` | OpenAI |
| model-provider → Anthropic | your `claude setup-token` token, `Authorization: Bearer` (MP12); with the fallback, an API key as `x-api-key` | Anthropic |
| api-service → model-provider | api-service's token, `status:read` | model-provider |

**An agent never holds the auth-service token.** Inside a sandbox it holds the capability (G3), and
the gateway adds agent-service's token. A service that runs an agent on its own host (doppelwerk)
adds its token the same way, by a local relay or a helper the agent calls for each request
(Open questions), so a 10-minute token never has to outlive its run.

**Policy** (`infra/services/auth-service/policy.yaml`, deployed by hand with auth-service):
```yaml
audiences:
  # Every model credential: one connection per provider account (docs/specs/model-provider.md).
  model-provider:
    scopes: [models:call, status:read]
    requires_details: true             # a grant names its connections or models; none = no access
    detail_types:
      model_access:
        actions: [call]
        location_syntax: prefix        # "<connection>/<model>"; "chatgpt/" = every model of the connection

clients:
  agent-service:
    grants:
      model-provider:                  # the sandboxes' model calls, through the gateway (MP4)
        scopes: [models:call]
        authorization_details:
          - {type: model_access, actions: [call], locations: ["chatgpt/"]}
  api-service:
    grants:
      model-provider: {scopes: [status:read]}
  doppelwerk:                          # when it's onboarded, with the connections it should use
    grants:
      model-provider:
        scopes: [models:call]
        authorization_details:
          - {type: model_access, actions: [call], locations: ["claude/"]}
```
The `smoke-test` client gets `models:call` on nothing it would pay for: its smoke test checks a
refused model (403 in the protocol's shape) and `/v1/connections`, never a real model call (A15:
a deploy mustn't spend your plan).

## Claude's credential
Checked against Claude Code's documentation on 2026-12-02 (sources below). MP12 follows your
decision; this section keeps the facts it was made against.

**The token:** `claude setup-token`, run once by you, prints "a one-year OAuth token" that
"authenticates with your Claude subscription" (Pro, Max, Ultra, Team or Enterprise). It isn't saved
anywhere by Claude Code. It goes straight into OpenBao (`kv/services/model-provider/claude_oauth_token`),
never into chat, a file in git or a log, and reaches CT 112 as a deploy secret. It has no refresh
token, so there's nothing to rotate between renewals; a calendar reminder renews it before the year
ends. A sandbox never sees it (MA1): model-provider adds it on the way out, as it does your ChatGPT
login.

**What the terms say** ("Legal and compliance", "Authentication and credential use"):
- Subscription logins (OAuth) are "designed to support ordinary use of Claude Code and other native
  Anthropic applications" by the plan's purchaser; "Advertised usage limits ... assume ordinary,
  individual usage of Claude Code and the Agent SDK".
- "Developers building products or services that interact with Claude's capabilities ... should use
  API key authentication through Claude Console or a supported cloud provider."
- "Anthropic does not permit third-party developers ... to route requests through Free, Pro, Max, or
  Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or
  intermediate Claude.ai credentials or session tokens".
- Allowed: "an end user signing in to the unmodified Claude Code binary with their own Claude
  subscription", and Claude Code's gateway docs expect a gateway to forward "the developer's claude.ai
  login".

**How MP12 stays inside its own limits:** your account only, your prototypes only, no one else's
requests (MP10); the unmodified Claude Code binary only, never the Agent SDK or another tool on this
connection; ordinary, individual amounts of use (the per-turn budget applies; quotas come with the
ledger). The last sentence quoted above isn't limited to serving others, which is the risk MP12
accepts. **If Anthropic objects, or the account is flagged:** the `anthropic` connection (an API
key) takes over by a grant and a base URL, without code changes.

**To check in step 4 (as C1 was for ChatGPT):** does Anthropic accept the token when model-provider
sends it, with Claude Code's own headers passed through? Claude Code adds what a subscription login
needs only when it holds the login itself; here it holds model-provider's caller token instead, so
any header the subscription path needs must be found and added by model-provider. That is answered
by a real request, not assumed.

**What Claude Code needs from model-provider** ("LLM gateway protocol"):

| Need | How model-provider meets it |
|---|---|
| `ANTHROPIC_BASE_URL` = the gateway; the credential as `ANTHROPIC_AUTH_TOKEN` (sent as `Authorization: Bearer`) or `apiKeyHelper` (a command whose output is sent in both `Authorization` and `x-api-key`, cached 5 minutes by default) | the caller's auth-service token rides in that header and is swapped for the key (MP7) |
| `POST /v1/messages` (as `/v1/messages?beta=true`); `POST /v1/messages/count_tokens`, optional | relayed; both carry `model`, checked against the grant (MP5) |
| `GET /v1/models`, only with `CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY=1`; a `HEAD /api/hello` warming probe | relayed with any grant on the connection; the probe may fail without harm |
| `anthropic-version`, `anthropic-beta` forwarded verbatim; body fields passed through; error bodies unmodified | MP7 |
| `anthropic-ratelimit-*`, `retry-after`, `x-should-retry` back to Claude Code; `text/event-stream` for streams | MP7 |

Claude Code also calls `api.anthropic.com` directly, outside `ANTHROPIC_BASE_URL`: the WebFetch tool's
domain check, the fast-mode check, feature flags and telemetry. In a sandbox none of these get out
(G4); its engine will set `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` and `skipWebFetchPreflight`
(the agent-runtime spec, later). It sends `x-claude-code-session-id` on every request, which
model-provider logs alongside `X-Model-Session`.

## What changes elsewhere
| Where | Change |
|---|---|
| **agent-service** | The gateway's model route forwards to `https://models.lan.liustev6.ca/<the profile's connection>` with agent-service's token (`TokenClient`, `aud=model-provider`) instead of OpenAI with the broker's headers. On a 401 it fetches a new token once. Its checks stay: pairing, the profile's model pin (a session narrower than the grant), the per-turn token meter (it still reads the Responses stream it relays). `app/broker/` is deleted, and with it agent-service's OpenBao write policy for the login. Its `/v1/status` drops `login`; api-service's status page reads model-provider's |
| **agent-runtime** | Nothing for Codex: its provider's `base_url` is still the gateway's `/model`. A Claude Code engine is its own spec later (protocol A is already engine-neutral) |
| **auth-service** | The `model-provider` audience and the grants above |
| **secrets-manager** | model-provider's role: read its deploy secrets, read and write its login; agent-service's login path retired after the cut-over |
| **boot.md, lxc-setup** | CT 112 in the container table, boot order 2 (before agent-service, 3) |

## Build order
| Step | What | Done when |
|---|---|---|
| 1 | This spec reviewed; the policy change | merged; auth-service deployed by hand, the diff shown |
| 2 | **model-provider with the `chatgpt` connection:** CT 112 (lxc-setup), the service (pass-through, grants, usage, status), its tests; deployed by hand, then the pipeline. The login restored from agent-service's OpenBao copy, **not refreshed yet** (a flag) | `/health`, `/v1/status` signed in; a real Responses call through it from CT 107 with agent-service's token; a refused model is a 403 Codex shows |
| 3 | **The cut-over**, right after agent-service's broker has refreshed (so neither needs to for hours): agent-service deployed with the gateway pointing at model-provider and its broker gone, then model-provider's refresh turned on | a Hey Pi turn answered through model-provider; the hop measured against MP11; agent-service holds no login (its OpenBao path read-only, then deleted); the next refresh saved by model-provider |
| 4 | **The `claude` connection:** your `claude setup-token` token in OpenBao (`kv/services/model-provider/claude_oauth_token`), delivered as a file; the "To check" question answered by a real request | Claude Code (unmodified, with a test client's token through `apiKeyHelper`) answers and edits a file through model-provider, on your plan; usage logged; a model outside the grant refused in Anthropic's shape |
| 5 | **doppelwerk as the second caller**: its client, its grant, its relay or helper | a review run end to end on doppelwerk, audited under `service:doppelwerk` |
| Later | the ledger and per-caller quotas (MA6's "across sessions"); admission by the plan's windows; a Claude Code engine in agent-runtime and the gateway's Messages meter; per-caller profiles in agent-service | each its own spec change |

## Open questions
| # | Question | Decides |
|---|---|---|
| Q1 | ~~Which Claude credential?~~ **Your subscription's `setup-token`, for personal prototypes** (MP12, your decision, 2026-12-02); an API key is the fallback | — |
| Q5 | Does Anthropic accept the setup-token from model-provider, and does it need a header Claude Code would add itself? ("To check in step 4") | step 4 |
| Q2 | How does an agent on a caller's own host present a token that refreshes? Claude Code: `apiKeyHelper` fetching the service's token (re-run every 5 minutes, below its 10-minute life). Codex reads its provider key from an environment variable once, so a local relay that adds the token, as the gateway does? | step 5 |
| Q3 | Where usage lives once it's more than log lines: a small PostgreSQL in model-provider, or the logs shipped somewhere? | the ledger and quotas |
| Q4 | Does the Codex endpoint carry the plan's windows in response headers (`x-codex-*`), or only in Codex's own notifications? | what `/v1/status` can show (MP8) |

## Not chosen
| Option | Why not |
|---|---|
| **Adapters between every protocol and every provider** | Three protocols on each side is up to nine translators, each losing the features MP2 lists; agents do worse on a model they weren't tuned for. If a cross pair is ever needed, LiteLLM is the standard hub (one common format, so one adapter per protocol), placed behind a connection |
| **LiteLLM's proxy as model-provider** | It translates, which we don't need, and brings its own keys, users and budgets alongside auth-service's grants. Subscription logins (ChatGPT's device code and refresh) aren't its model |
| **Delegated tokens per turn** (the caller's token exchanged, as for tools) | The caller's token lives 10 minutes and a turn can run longer (MP4) |
| **Keeping the broker in agent-service and letting others call its gateway** | The gateway is the sandboxes' door, keyed by session capabilities; a second kind of caller there mixes two trust models in one listener, and the login stays next to the control plane |
| **A copy of the login in each service** | Refresh rotation breaks every copy but the newest (MA2) |
| **A Cloudflare tunnel or any public route** | Model calls are LAN-internal; the phone reaches agents through api-service, never the models directly |

## Sources
- Codex: custom model providers (`base_url`, `env_key`, `wire_api`): <https://learn.chatgpt.com/docs/config-file/config-reference>
- Codex authentication and CI use of `auth.json`: <https://learn.chatgpt.com/docs/auth>, <https://learn.chatgpt.com/docs/auth/ci-cd-auth>
- OpenAI Responses API streaming events: <https://platform.openai.com/docs/api-reference/responses-streaming>
- Anthropic Messages API streaming (`message_start`, cumulative `message_delta` usage): <https://platform.claude.com/docs/en/build-with-claude/streaming>
- Anthropic rate-limit headers: <https://platform.claude.com/docs/en/api/rate-limits>
- Claude Code and gateways: <https://code.claude.com/docs/en/llm-gateway.md>, <https://code.claude.com/docs/en/llm-gateway-connect.md>, <https://code.claude.com/docs/en/llm-gateway-protocol.md>
- Claude Code authentication (precedence, `apiKeyHelper`, `setup-token`): <https://code.claude.com/docs/en/authentication.md>
- Claude Code legal and compliance (credential use): <https://code.claude.com/docs/en/legal-and-compliance.md>
- Claude Code network access and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`: <https://code.claude.com/docs/en/network-config.md>, <https://code.claude.com/docs/en/env-vars.md>
- RFC 9396 (authorization details), RFC 6750 (bearer tokens), RFC 9457 (problem details)
