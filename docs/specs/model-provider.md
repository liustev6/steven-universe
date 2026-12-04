# Spec: model-provider (every model credential, one service, each agent in its own protocol)

**Status: done** (2026-12-04): CP1–CP3 built ("Checkpoints"); `chatgpt` and `claude` live. It takes over agent-service's auth broker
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
- **Claude Code** speaks Anthropic's Messages API, paid by your Claude plan: a convenient way to use
  your own Claude usage in your personal prototypes (MP12).

It replaces the auth broker inside agent-service. agent-service's gateway keeps its job at the
sandbox's door (pairing, the profile's model, the turn's budget), and its model route now forwards to
model-provider instead of OpenAI. Other services can use the models too, each with its own token and
grant: the playground (CT 110) is one.

```
 sandbox: Codex ──Responses──▶ gateway /model (CT 107) ──Responses + agent-service's token──┐
          (later Claude Code ──Messages──▶ the same door)                                    │
 the playground (CT 110): experiments ──its protocol + the playground's token─────────────┐  │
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
| **Connection** | One provider account with one credential and one protocol: `chatgpt` (your ChatGPT plan, Responses, upstream `chatgpt.com/backend-api/codex`) and `claude` (your Claude plan, Messages, upstream `api.anthropic.com`). Later perhaps `openai` (an OpenAI API key) or a local model. Defined in `connections.yaml`, reviewed in git |
| **Protocol** | The wire format of a connection: `openai-responses` or `anthropic-messages`. It decides what model-provider reads (the model, the usage) and how it words a refusal |
| **Caller** | A service with an auth-service client and a grant at `model-provider`: agent-service, the playground |
| **Model location** | `<connection>/<model>`, what a grant names: `chatgpt/gpt-5.5`; `chatgpt/` = every model of the connection |

## Decisions
| ID | Decision | Why |
|---|---|---|
| MP1 | **A standalone service on its own LXC** (CT 112, `models.lan.liustev6.ca`, port 443, LAN only), deployed by the pipeline. It's the only process that holds a model credential or calls a model provider. agent-service's broker moves here and is deleted from agent-service | A login has one owner (MA2), and more than one service now needs models: a second copy of the ChatGPT login (in another service) would break the first at its next refresh. The credentials leave the control plane |
| MP2 | **Native pass-through per connection, no translation.** `/{connection}/{path}` is relayed to the connection's upstream + `/{path}`: Codex's `base_url` is `https://models.lan.liustev6.ca/chatgpt` (it calls `/chatgpt/responses`); Claude Code's `ANTHROPIC_BASE_URL` is `https://models.lan.liustev6.ca/claude` (it calls `/claude/v1/messages`). Each agent is paired with a connection that speaks its protocol | Each agent is tuned to its own model's protocol, and translation loses what makes it work: Codex's encrypted reasoning items and freeform `apply_patch` tool, Claude's signed thinking blocks, prompt caching, beta headers. Nothing to translate means nothing to keep in step with two moving APIs |
| MP3 | **Callers authenticate with auth-service tokens** (`aud=model-provider`, `Authorization: Bearer`, the receiver side of service-auth): scope `models:call`; which models, as `authorization_details` of a new type **`model_access`** (RFC 9396; action `call`, prefix locations `<connection>/<model>`). An allowlist, checked by model-provider: a token without a `model_access` detail calls no model, never all. (Not auth-service's `requires_details`: it would refuse api-service's `status:read` grant, which names no model and needs none) | The same mechanism as every service here (A5), reviewed in `policy.yaml`. The connection is part of the location, so "agent-service may use your ChatGPT plan, the playground only Claude" is one line each |
| MP4 | **Grants are per calling service, not per end caller.** agent-service calls with **its own** token, not one exchanged for the turn's caller (unlike tools and files, TL4). Who asked is passed along for the record only: `X-Model-Caller` (the session's owner, e.g. `service:pi-server`) and `X-Model-Session`, logged, never checked | A turn can run for longer than its caller's 10-minute token (A4): a research or file task's model calls would fail half-way through, which is acceptable for an occasional tool call but not for the model. Which caller may use which model is agent-service's decision, by profile (MP14) |
| MP5 | **The model is checked against the grant on every request:** the top-level `model` of a JSON body (both protocols put it there). A body it can't read (not JSON, compressed) is refused when the request has one. A request without a body (`GET /chatgpt/models`) needs any grant on its connection | The grant is real only if the body can't name another model. Fails closed, as the gateway's pin does today |
| MP6 | **Refusals in the caller's protocol,** so the agent shows them instead of a parse error: OpenAI's `{"error": {...}}` on Responses connections, Anthropic's `{"type": "error", "error": {...}}` on Messages ones; **403, never 429** (both agents retry a 429). Its own routes (`/v1/…`) use RFC 9457 problem details, like the other services | An agent that can't read a refusal retries or hangs; one that reads it can say why it stopped |
| MP7 | **Headers by protocol.** Dropped before upstream: the caller's `authorization` and `x-api-key` (Claude Code's `apiKeyHelper` sends its value in both), hop-by-hop headers, `x-model-*`. Added: the connection's credential. Everything else the caller sends passes through unchanged, **`anthropic-version` and `anthropic-beta` verbatim, never allowlisted value by value** (Claude Code's own rule for gateways: "the set changes with Claude Code releases"), and the query string (`/v1/messages?beta=true`). Passed back: Responses: `content-type`, `x-request-id`, `x-codex-*`, `x-ratelimit-*`, `openai-*`, `retry-after`; Messages: `content-type`, `request-id`, `anthropic-*` (its rate-limit headers among them), `retry-after`, `x-should-retry`. **Upstream error bodies are relayed unmodified.** Requests upstream ask for `accept-encoding: identity` | Claude Code turns features on with beta headers and recovers from some errors by their exact wording; Codex reads its plan's usage from response headers. Dropping any of them breaks a feature quietly. Plain bytes let the usage be read without decompressing |
| MP8 | **Usage is read from each protocol's own stream** and logged per request: Responses' final event (`response.completed`/`.incomplete`/`.failed`, `usage`); Messages' `message_start` (input and cache tokens) and the **last** `message_delta` (output tokens: its counts are cumulative, so they're taken, not added up); a non-streamed body's `usage`. One audit line per request: client, `X-Model-Caller`, connection, model, status, tokens, duration, the request id. The latest plan snapshot each connection's headers carry is kept for the status page | What was spent, by whom, is known in one place for every provider. **Budgets stay where they are for now** (the gateway's per-turn meter, G14); a ledger and quotas per caller are a later step, needing storage (Open questions) |
| MP9 | **One owner per login, refreshed here only** (MA2–MA4 carried over): the ChatGPT login is refreshed by Codex in model-provider (every 6 hours, and on a 401), saved to OpenBao after each refresh (`kv/services/model-provider/chatgpt-login`; a policy that lets model-provider write it), restored at start from the newer of the disk's and OpenBao's copies. Signing in stays one-time, by device code, from a CLI on CT 112. **Static credentials** (an API key, a long-lived token) are ordinary deploy secrets (S4 files from OpenBao) | Refresh tokens rotate: two refreshers break each other. A static secret doesn't change, so the deployer's usual path fits |
| MP10 | **Personal use only** (MA5): the subscriptions pay only for your own services and apps, as your account. A service that would serve another person gets an API-key connection instead | Plans are personal; sharing one is account sharing |
| MP11 | **Streams are relayed without buffering**, over one kept-alive connection pool per upstream; the client's disconnect closes the upstream request. Budget: **≤ 5 ms added at the median** (one LAN hop and TLS), measured before the gateway switches over | Every voice turn pays this hop. The model's own first token is 1–2 s; the hop must stay invisible next to it |
| MP12 | **The `claude` connection uses your own Claude subscription** (your decision, 2026-12-02): the one-year token `claude setup-token` makes, signed in as you, kept as a static deploy secret (MP9) and sent as `Authorization: Bearer` upstream. **Only for your own personal, non-commercial prototypes** (MP10), and **only for the unmodified Claude Code binary** as the client: a grant on `claude/` goes only to callers that run Claude Code. **No API-key route is planned:** if Anthropic rules this use out, the `claude` connection is removed (its grants, its secret, its route), not replaced ("Claude's credential" below) | The point is convenience: your own Claude usage, from your own prototypes, as ChatGPT's plan already serves Codex. The token needs no refresh: one secret a year, nothing like the ChatGPT login's rotation. Anthropic's terms are written for products and other people's credentials; this is one person, their own account, their own lab. The risk that their wording reaches further is yours to take |
| MP13 | **No firewall for now** (your decision, 2026-12-02): CT 112 is reachable from the LAN like the other services; every call still needs an auth-service token with a grant, and sandboxes can't reach it (VM 200's firewall, R5). Was: a Proxmox firewall letting in only its callers | Keep it simple while the callers change (agent-service, the playground); the grant is the access control. Revisit if it ever holds a credential worth a second wall, or a caller outside the LAN appears |
| MP14 | **agent-service picks the connection by profile:** a profile names its `engine` (`codex` today; `claude-code` once agent-runtime has it) and its `connection` (`chatgpt` today), which must speak the engine's protocol (checked when profiles load). Which caller may use which profile stays as it is (any `chat:write` caller, any profile); per-caller profiles are a later agent-service change | The engine and the connection come in pairs (MP2); the profile is already where the model is pinned (G5, G9) |

## API
| Route | What |
|---|---|
| `POST`/`GET` `/{connection}/{path}` | `models:call` with `model_access` covering `<connection>/<model>`: relayed to the connection's upstream (MP2–MP8). Streams as the upstream streams |
| `GET /v1/connections` | `models:call`: the connections the token may use, each with its protocol, the models its grant names and whether it's signed in. For a caller setting itself up |
| `GET /v1/status` | `status:read`, for the lab's status page: per connection, signed in, the login's age, saved to OpenBao, the latest plan snapshot (the 5-hour and weekly windows), requests and tokens since start. Counts only, never secrets or callers' content |
| `GET /health` | liveness, no token |

**Sign-in, on CT 112 only** (in `/opt/steven-universe/python/services/model-provider`:
`docker compose exec model-provider python -m app.openai login`): a device code to approve on your
phone, saved to OpenBao at once. `… python -m app.openai status` shows it (never a token), and
`… refresh` refreshes it now.

## Auth on each hop
| Hop | Credential | Checked by |
|---|---|---|
| sandbox → gateway `/model` | the session capability + `X-Sandbox-Id` (C7) | the gateway: the session, the profile's model, the turn's budget |
| gateway → model-provider | agent-service's token: `aud=model-provider`, `models:call`, `model_access` `chatgpt/` (later `claude/`); `X-Model-Caller`, `X-Model-Session` for the record | model-provider: signature, audience, the grant against the body's model |
| playground → model-provider | the playground's own token, its grant (`chatgpt/`, `claude/` for Claude Code, 2026-12-04) | the same |
| model-provider → OpenAI | your ChatGPT access token, `chatgpt-account-id` | OpenAI |
| model-provider → Anthropic | your `claude setup-token` token, `Authorization: Bearer` (MP12) | Anthropic |
| api-service → model-provider | api-service's token, `status:read` | model-provider |

**An agent never holds the auth-service token.** Inside a sandbox it holds the capability (G3), and
the gateway adds agent-service's token. A service that ran an agent on its own host would add its
token the same way, by a local relay or a helper the agent calls for each request, so a 10-minute token
never has to outlive its run (not planned: Q2).

**Policy** (`infra/services/auth-service/policy.yaml`, deployed by hand with auth-service):
```yaml
audiences:
  # Every model credential: one connection per provider account (docs/specs/model-provider.md).
  model-provider:
    scopes: [models:call, status:read]   # no requires_details: status:read names no model (MP3)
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
  model-provider:                      # its own login in OpenBao (MP9)
    grants:
      secrets-manager: {scopes: [secrets:read]}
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
accepts. **If Anthropic objects, or the account is flagged:** the `claude` connection is removed.
No API-key connection is planned in its place.

**To check in CP3 (as C1 was for ChatGPT):** does Anthropic accept the token when model-provider
sends it, with Claude Code's own headers passed through? Claude Code adds what a subscription login
needs only when it holds the login itself; here it holds model-provider's caller token instead, so
any header the subscription path needs must be found and added by model-provider. That is answered
by a real request, not assumed. **Answered in 3.2:** nothing needs adding; Anthropic checks the system prompt's
first line, which Claude Code sends itself (Q5).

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

## Checkpoints
**How this works** (as agent-service's [tracker](agent-service/tracker.md)): a checkpoint (CP) is one
slice that works end to end and retires a named risk; it's done when its "done when" is **measured**,
not when the code exists. Sub-checkpoints are written only for the CP being built; later ones stay one
line until they start. When a CP is done: its date and commit here, its sub-checkpoints collapsed, its
measured results moved into the decisions. **Status:** ✅ done · 🟡 in progress · ⏳ not started.

**Rules for every CP:**
1. **No credential leaves model-provider:** never in a response, an error, a log line or a sandbox;
   checked again at each CP, not assumed.
2. **Every hop authenticated:** a request without a valid token, or outside its grant, is refused in
   the caller's protocol (MP6), and the refusal is tested.
3. **No real model call in a deploy's smoke test** (A15): it mustn't spend a plan.
4. **Each CP ends with a demo you run yourself.**

| CP | Status | Built | Risk it retires | Done when |
|---|---|---|---|---|
| 0 | ✅ 2026-12-02 (`7905a8e`) | the design: this spec | building the wrong thing | the spec is agreed |
| 1 | ✅ 2026-12-03 | **model-provider with the `chatgpt` connection, beside agent-service:** CT 112, the service, the policy; the login only **followed** (read from agent-service's OpenBao copy, never refreshed here), so agent-service stays the login's one owner | does a relay keep Codex's protocol intact, fast enough, with grants that hold? | a real Responses stream through model-provider with agent-service's token, byte-identical to the direct one; added latency measured against MP11 (≤ 5 ms median); a model outside the grant and a missing token refused in OpenAI's shape; no token in its logs; deployed by the pipeline with its smoke test |
| 2 | ✅ 2026-12-03 (`0932cef`, `80ef049`, `faf2e1f`) | **the cut-over:** the gateway forwards to model-provider; agent-service's broker deleted; model-provider becomes the login's owner (refresh, save), the broker landing in `app/openai/` (everything specific to a provider lives in its folder, `app/openai/`, `app/claude/`; the rest knows none) | one owner of the login through the move; one more hop on every voice turn | a Hey Pi turn answered through model-provider; its next refresh saved by model-provider; agent-service holds no login (its OpenBao path deleted); the status page shows the login from model-provider |
| 3 | ✅ 2026-12-04 (`209f3f9`, `d8eeced`) | **the `claude` connection** on your plan (MP12) | does Anthropic take the token from a relay (Q5)? | Claude Code on your Mac, unmodified, through model-provider (`apiKeyHelper` with a test client's token) answers and edits a file on your plan; usage read from the Messages stream; a model outside the grant refused in Anthropic's shape |
| Later | ⏳ | the ledger and per-caller quotas (Q3); admission by the plan's windows (MA6); a Claude Code engine in agent-runtime with the gateway's Messages meter; per-caller profiles in agent-service | | each its own spec change |

```
CP1 ─▶ CP2 ─▶ CP3
```

### CP1, model-provider beside agent-service
**Following the login, not owning it:** agent-service's broker keeps refreshing and saving the login
to `kv/services/agent-service/codex_auth` (MA3). In CP1 model-provider only **reads** that copy (a
read-only OpenBao policy), uses its access token, and on a 401 re-reads it once; it never refreshes.
Two refreshers would break each other (MA2); a follower can't. CP2 turns the follower into the owner.

| # | Status | What | Done when |
|---|---|---|---|
| 1.1 | ✅ | **The policy:** the `model-provider` audience (`models:call`, `status:read`, `model_access`; not `requires_details`, MP3); the `model-provider` client (`secrets:read`); grants: agent-service `chatgpt/`, api-service `status:read`, smoke-test a model no request uses (`chatgpt/smoke-test`) and `status:read`. A PR; auth-service deployed by hand | the policy check passes; the deploy's diff shows exactly these; a smoke-test token carries `model_access` |
| 1.2 | ✅ | **The service, with tests:** `python/services/model-provider/`: the relay (`/{connection}/{path}`, streams unbuffered, MP2, MP7, MP11), the grant check on the body's model (MP5), refusals in OpenAI's shape (MP6), the Responses usage reader and the audit line (MP8), `/v1/connections`, `/v1/status`, `/health`; `connections.yaml`; the login follower; the Messages pieces (usage reader, refusal shape) built and tested now, used in CP3 | its tests pass in CI, among them: a stream relayed byte for byte, split chunks, a client disconnect closing the upstream, every refusal's shape, no credential in any response or log |
| 1.3 | ✅ | **CT 112** ([lxc-setup](../lxc-setup.md) part 1): the container, Docker, the DHCP reservation, `models.lan.liustev6.ca` in Cloudflare, `models-host` over SSH, boot order 2 in [boot.md](boot.md) | the container survives a reboot with Docker up; the name resolves |
| 1.4 | ✅ | **Its configuration and secrets:** `infra/services/model-provider/` (`deploy.yaml`, `config.env`, `connections.yaml`); its OpenBao role, reading agent-service's login copy (`tofu apply`); its auth-service client secret | `tofu plan` shows only the new role; the secret is a host-only file |
| 1.5 | ✅ | **First deploy by hand, then the pipeline:** the certificate, the smoke test (no model call: a refused model, `/v1/connections`, `/v1/status`), the deployer's allowlist and pinned host key | `https://models.lan.liustev6.ca/health` answers; a push deploys it and the smoke test passes |
| 1.6 | — | ~~**The firewall** on CT 112~~: dropped, MP13 (your decision, 2026-12-02) | — |
| 1.7 | ✅ | **Measured, from CT 107** (as CP2's 2.3, 2026-12-03): a real Responses call with agent-service's token, through model-provider and directly, compared; the added latency over 20 calls; a refused model, a missing token; the logs searched for the token | CP1's "done when" |

**Progress (2026-12-02):** 1.1 auth-service deployed with the policy (8 clients; its smoke test passed).
1.2 merged (#12), CI green, image built. 1.3 CT 112 at 192.168.50.129 (MAC `BC:24:11:2D:9A:05`): Docker,
console autologin, `onboot` order 2, survives a reboot, `models.lan.liustev6.ca` resolves, in
[boot.md](boot.md); **the DHCP reservation is still to confirm**. 1.4 the client secret is a host-only file;
`tofu apply` added the role `model-provider` (read-only on agent-service's login). 1.5 deployed by hand
(certificate until 2027-03-02; smoke test 6/6); the login is followed (first read 01:56 UTC on 2026-12-03),
no credential in its log. **Priority (2026-12-02): agent-service through model-provider first** (CP2's
2.1–2.3); 1.5's pipeline follows, 1.6's firewall is dropped (MP13), and 1.7's measurement is CP2's 2.3, on real traffic.

**Progress (2026-12-03):** 1.3 done: the DHCP reservation is set. 1.5 done: CT 112 is in the deployer's
allowlist (its host key pinned, checked through pve01 and from CT 105), the deployer's key on it runs the
wrapper only (a shell command, another service and forwarding all refused), and `pipeline: true`: its
first pipeline deploy (`22ed2ec`) passed its smoke test (7/7) and is in the deployer's audit log. CP1 is
left with 1.7, measured in CP2's 2.3.

### CP2, the cut-over: routing first, then the login
Two moves, each undone on its own. **Routing:** the gateway forwards to model-provider while
agent-service's broker still owns the login and model-provider follows it, as in CP1; going back is one
line of agent-service's config. **The login:** it moves only once turns run through model-provider.

| # | Status | What | Done when |
|---|---|---|---|
| 2.1 | ✅ | **The gateway through model-provider** (an agent-service PR, #13): with `AGENT_MODEL_PROVIDER_URL` set, the model route forwards to `<url>/chatgpt` with agent-service's own token (`TokenClient.auth("model-provider")`: fetched, cached, renewed once on model-provider's 401), `X-Model-Caller` (the session's owner) and `X-Model-Session`, and never the login's headers. Empty: today's direct route with the broker's headers (the rollback). Its checks stay: pairing, the profile's model pin, the per-turn meter. An upstream 401 still has the broker refresh: it's the owner | its tests: both modes; the token sent and the login not; the caller headers; model-provider's 401 renews the token once |
| 2.2 | ✅ | **Switched on:** `AGENT_MODEL_PROVIDER_URL=https://models.lan.liustev6.ca` in agent-service's `config.env`, deployed | a Hey Pi turn answered; model-provider's audit line has `client: agent-service`, `caller: service:pi-server`, the session and the usage; agent-service's meter counts the same tokens |
| 2.3 | ✅ | **Measured** (CP1's 1.7, on real traffic): the same request direct and through model-provider, compared byte for byte apart from ids; the added latency over 20 calls | MP11: ≤ 5 ms median added; CP1's "done when" but the pipeline (1.5) |
| 2.4 | ✅ | **The login moves:** the broker in model-provider's `app/openai/`, its write policy (`kv/services/model-provider/chatgpt-login`), seeded from agent-service's copy, sign-in by device code on CT 112; then agent-service's broker deleted, its OpenBao path and policy retired, its `/v1/status` without `login`, the status page reading model-provider's | its next refresh saved by model-provider; agent-service holds no login |

**2.4's steps.** Refresh tokens rotate, so at no moment may both services refresh (MA2). agent-service
stops first; for the minutes between the two deploys nobody refreshes (the token lasts days, a refresh
is due every 6 hours), and model-provider then takes over from the copy agent-service left.

| # | Status | What | Done when |
|---|---|---|---|
| 2.4a | ✅ | **OpenBao** (`tofu apply`, yours): model-provider's policy may read and write `kv/services/model-provider/chatgpt-login`, and still read agent-service's copy (the seed) | `tofu plan` shows only that policy changed |
| 2.4b | ✅ | **agent-service without a login:** `app/broker/` deleted, and with it the direct route (`AGENT_MODEL_UPSTREAM`), `CODEX_HOME`, the OpenBao client; the model route only through model-provider (an upstream 401 is model-provider's to handle; its own 401 still renews agent-service's token once); `/v1/status` without `login`. Pushed and deployed **alone, first** | its tests pass; deployed, a Hey Pi turn answered; its log has no refresh |
| 2.4c | ✅ | **model-provider owns the login:** the broker in `app/openai/` (Codex refreshes it, MA2: every 6 hours by the login's own `last_refresh`, and on an upstream 401, one at a time; saved to its path after each refresh; at start the newest of its disk, its path and the seed); `python -m app.openai login` (device code) and `status` on CT 112; the Codex SDK in its image; its disk on a volume; `/v1/status` with `ok`. Pushed after 2.4b is live | its tests pass; deployed, its log shows the login restored from the seed and saved to its own path; a Hey Pi turn answered |
| 2.4d | ✅ | **The status page reads model-provider's** `/v1/status` (api-service's targets; it already holds `status:read` there) | the page shows model-provider, signed in |
| 2.4e | ✅ | **Retired:** a refresh by model-provider (`python -m app.openai refresh`, or the next 6-hourly one) saved to its path; then agent-service's OpenBao role, policy and `secrets-manager` grant removed, model-provider's read of the seed removed (`tofu apply`, the policy), the old secret and CT 107's `auth.json` deleted | CP2's "done when": its next refresh saved by model-provider; agent-service holds no login |

**Progress (2026-12-03):** 2.1 merged (#13), deployed by the pipeline. 2.2 on (#14): agent-service logs
`the model: through model-provider`; a real turn (`agent ask -p pi`, 1.8 s) is in model-provider's audit as
`client: agent-service, caller: service:agent-cli` with its session. Open: the audit's `usage` was null,
because ChatGPT's Codex endpoint sends no `content-type` (fixed in #15), so the meters' match is still to
check, and a turn from Hey Pi itself (`caller: service:pi-server`). Beside CP2: the playground is a client
(`chatgpt/`, #14), its first call audited as `client: playground`.

**2.2 done (2026-12-03):** after #15 the meters match (a turn: 8,554 tokens in model-provider's audit and in
agent-service's); Hey Pi's own turns are audited as `caller: service:pi-server`. Hey Pi's time to first text
through model-provider is unchanged: a session's first turn 1.16–1.26 s (before: 0.95–1.7 s); later turns
2.6–5.6 s, by the answer (before: 2.5–8.9 s).

**2.3 done (2026-12-03), and with it CP1:** from inside agent-service's container on CT 107, the same
requests alternately direct (the broker's login as it sits on disk, read only) and through model-provider
(agent-service's token):
- **Added latency: ~0.5 ms.** model-provider's own round trip from CT 107, token checked, no upstream:
  0.5 ms median over 100 calls (p90 0.6; `/health` 0.4). Calls ChatGPT refuses (400, no plan spent, 40
  pairs): direct 307 ms median, through 304.5 ms; paired difference 8.1 ms median, the medians' -2.5 ms:
  ChatGPT's own jitter (p10–p90 ~250–430 ms) hides a hop that small, so MP11's ≤ 5 ms is met by the hop's
  measurement, not by these. Real streams (`gpt-6-luna`, 20 pairs): headers 571 vs 607 ms, first text
  1,090 vs 1,059 ms, done 1,232 vs 1,215 ms, all within that jitter.
- **The protocol unchanged:** the refused body identical byte for byte (300 bytes, ids masked); the 20 real
  streams' events the same sequence of types and keys both ways; the same headers reach Codex (the
  browser and CDN headers model-provider drops, `strict-transport-security`, `nel`, `x-models-etag`…,
  agent-service's gateway drops too: both pass the same prefixes). Neither has a `content-type`.
- **No credential in its log:** 206 lines, no JWT, no `Bearer`, no `refresh_token`, no account id.
- Refusals in OpenAI's shape (a model outside the grant, a missing token): its smoke test, every deploy.

**2.4a–2.4d done (2026-12-03):** `tofu apply` changed only `model-provider-login`. agent-service went
first, alone (`0932cef`): deployed by the pipeline, a turn through model-provider (2.5 s), no login in its
log. Then model-provider (`80ef049`): at start "login restored from the seed (last_refresh 04:37:12)",
then "login saved to OpenBao (kv/services/model-provider/chatgpt-login)"; a turn answered (2.3 s); the
status page lists model-provider `ok`, `mode: own`, `signed_in`, `saved_to_openbao`, with the plan's
figures. Left: 2.4e, after model-provider's first own refresh (the login 6 hours old).

**2.4e done, and with it CP2 (2026-12-03):** model-provider's own first refresh at 10:42:22 UTC
(`last_refresh` 04:37 → 10:42), saved to `kv/services/model-provider/chatgpt-login` 0.1 s later; a turn
answered with the new token. Then: model-provider redeployed without the seed (`faf2e1f`); auth-service
deployed by hand without agent-service's `secrets-manager` grant; `tofu apply` destroyed agent-service's
role and policy `agent-service-login` and dropped the seed's read from `model-provider-login`; the old
secret `kv/services/agent-service/codex_auth` deleted; CT 107's `/var/lib/agent-service/codex-home` deleted
(no other Codex `auth.json` on CT 107). pve01's `setup.sh` reinstalled: its last step reads
model-provider's login. A turn through model-provider after all of it: 2.2 s; agent-service's log has no
OpenBao or login line. **agent-service holds no login.** Next: CP3, the `claude` connection.

**Resolved by 2.4 (was a known limit):** when ChatGPT refuses the access token, agent-service's broker refreshes and
saves, but model-provider answers 401 until it re-reads the copy: at once on the next 401 if its last
read is over 10 s old, else within 5 minutes. Rare: the broker refreshes every 6 hours, long before the
token expires, and the follower picks that up within 5 minutes. Since 2.4 model-provider refreshes on the
401 itself and retries once.

### CP3, the `claude` connection
Your Claude plan through model-provider, for the unmodified Claude Code binary (MP12), first from your
Mac. Built in CP1 already: the Messages protocol (refusals in Anthropic's shape, the usage reader, the
plan's `anthropic-ratelimit-unified-*` figures, `x-claude-code-session-id` in the audit) and the
`token-file` credential. Left: the token, what the subscription path needs (Q5), the connection, a caller.

**Your normal `claude` is untouched:** routing Claude Code through model-provider is a separate command,
`claude-lab` (its own `--settings`: `ANTHROPIC_BASE_URL`, `apiKeyHelper`), never `~/.claude/settings.json`,
which every Claude Code on this Mac reads.

| # | Status | What | Done when |
|---|---|---|---|
| 3.1 | ✅ | **The token in OpenBao** (yours): `claude setup-token` on the Mac, its output read hidden and piped into `kv/services/model-provider/claude_oauth_token` (never shown, never in a file); `deploy.yaml` declares it, delivered to `/etc/model-provider/credentials/claude_oauth_token` (owner 10001, 600); `tofu apply` lets the deployer read it (the generated policies) | `tofu plan` shows only `deployer` and `service-model-provider` changed; the secret's metadata exists |
|  |  | *Done 2026-12-04: the secret in OpenBao, `tofu apply`, deployed by the pipeline: 108 bytes, 10001, 600, read by the container as `/run/secrets/claude_oauth_token`* | |
| 3.2 | ✅ | **Q5, one real request** (as C1 was for ChatGPT): from inside model-provider's container on CT 112, the token read from its file, a minimal `POST /v1/messages` (`claude-haiku-5-5`, `max_tokens` 8), varying one thing at a time | 200 with usage; what it needed recorded here (Q5 answered) |
|  |  | *Done 2026-12-04. **The token goes in `authorization: Bearer`** (as `x-api-key`: 401 `invalid x-api-key`). **No beta header is needed** (`oauth-2025-04-20` changes nothing). **What decides is the system prompt: it must begin with Claude Code's own first block, `You are Claude Code, Anthropic's official CLI for Claude.`** (as a string, or the first of several blocks); without it, with or without the beta: **429 `rate_limit_error`, message `Error`**, not a 401. A 200 passes back the plan's `anthropic-ratelimit-unified-*` (5h, 7d, overage, status, reset). So the subscription path is for Claude Code itself, which sends that line: model-provider adds nothing but the credential (MP7 as written), and a caller that isn't Claude Code gets a 429 that looks like a rate limit* | |
| 3.3 | ✅ | **The connection:** `claude` in `connections.yaml` (`https://api.anthropic.com`, `token-file`); nothing added on the way out (3.2: Bearer is enough, no beta); `HEAD /api/hello` and `GET /v1/models` relayed; the smoke test lists `claude`'s models through model-provider (`GET /v1/models`: spends nothing, and a wrong token is a 401, so it checks the token end to end) and checks a refused model on `claude/` (smoke-test's grant `claude/smoke-test`); tests | its tests pass; deployed by the pipeline, the smoke test passes; the status page shows `claude` signed in |
|  |  | *Done 2026-12-04 (`877154e` smoke-test's grant `claude/smoke-test`, auth-service deployed by hand; `209f3f9` the connection, by the pipeline). The smoke test, 11 checks: `claude`'s refusals in Anthropic's shape (401 without a token, 403 for a model outside the grant, nothing sent upstream); `GET /claude/v1/models` through model-provider answered by Anthropic (14 models); `/v1/connections` lists both; the status page shows `claude` signed in. `HEAD /api/hello` relayed: in the tests (Anthropic answers it 200, with or without a token)* | |
| 3.4 | ✅ | **The caller, your Mac:** one auth-service client for the Mac, `steven-mac` (your decision, 2026-12-04: `speech-test-client` renamed, its speech and agent grants kept, plus `models:call` on `claude/`; auth-service deployed by hand); a new secret in `~/.config/steven-mac/secret` (600, piped from auth-service, never shown), the old client disabled; in `python/services/model-provider/claude-lab/`: `model-provider-token`, the `apiKeyHelper` (client credentials, RFC 6749 §4.4, standard library only: prints a 10-minute token; Claude Code re-runs it every 5 minutes), and `claude-lab` (`claude --settings` with `ANTHROPIC_BASE_URL` and the helper, other Anthropic credentials removed from its environment) | `claude-lab -p "say OK"` answers |
|  |  | *Done 2026-12-04 (`d8eeced`; auth-service deployed by hand, `speech-test-client` disabled). The helper's token: `sub=service:steven-mac`, `aud=model-provider`, `models:call` on `claude/`, 600 s. `claude-lab -p "say OK"` answered `OK` in 4 s; model-provider's audit: `client: steven-mac`, `claude`, `/v1/messages`, `claude-opus-5-5`, 200, Claude Code's session id, usage read from the stream (22,861 tokens written to the cache, 4 out). So Claude Code in `apiKeyHelper` mode sends its own system line (3.2's condition) and nothing else was needed. No token in model-provider's log* | |
| 3.5 | ✅ | ~~**The demo** (yours): `claude-lab` answers and edits a file on your plan~~ **Not run** (your decision, 2026-12-04): 3.4's call already showed the path end to end, and a refusal can't show with `steven-mac`, whose grant is every model of `claude/`; refusals in Anthropic's shape are checked by the smoke test on every deploy (3.3) | — |

## Open questions
| # | Question | Decides |
|---|---|---|
| Q1 | ~~Which Claude credential?~~ **Your subscription's `setup-token`, for personal prototypes** (MP12, your decision, 2026-12-02); if it's ever ruled out, the connection is removed | — |
| Q5 | ~~Does Anthropic accept the setup-token from model-provider, and does it need a header Claude Code would add itself?~~ **Yes, from a relay, as `Bearer`, no beta header; the request's system prompt must begin with Claude Code's own line, which Claude Code sends itself (else 429 `Error`)** (CP3 3.2, 2026-12-04) | — |
| Q2 | ~~How does an agent on a caller's own host present a token that refreshes?~~ **Not planned** (your decision, 2026-12-03): the checkpoints stop at CP3; doppelwerk (CT 111) is temporary, not a caller. If a host-side agent ever needs models: Claude Code's `apiKeyHelper` fetching the service's token, or a local relay for Codex | — |
| Q3 | Where usage lives once it's more than log lines: a small PostgreSQL in model-provider, or the logs shipped somewhere? | the ledger and quotas |
| Q4 | ~~Does the Codex endpoint carry the plan's windows in response headers?~~ **Yes** (seen 2026-12-03): `x-codex-primary-*` (the 5-hour window: used %, reset), `x-codex-secondary-*` (the week), `x-codex-plan-type`, `x-codex-active-limit`, `x-codex-credits-*`; also `x-codex-turn-state`, a conversation's encrypted state, not a figure. No `content-type`, no `x-request-id` | — |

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
