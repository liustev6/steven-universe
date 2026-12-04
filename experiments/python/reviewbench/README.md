# ReviewBench on the playground

How well does an AI code reviewer find real issues in pull requests? [ReviewBench](https://github.com/review-bench/ReviewBench)
(MIT) measures it: 219 frozen PRs with human-validated findings (25 of them are its test set), a reviewer
that writes findings, and a judge that matches them against the reference and classifies the rest.

## The question
**Baseline:** Claude Code as the reviewer, and Claude Code as the judge, both on your Claude plan through
model-provider (`claude/`). What precision and recall does it get on the test set, then on all 219, and what
does a PR cost in plan usage? Later reviewers (Codex on `chatgpt/`, doppels) are scored by the same judge.

## Setup

```
CT 110
├─ relay  (compose)  holds the playground's secret; adds its model-provider token to every call
│    ▲ http://<docker bridge>:8790            ▲ http://relay:8790
├─ task containers (Harbor, one per PR)       │
│    Claude Code reviews; allowlist: the relay only
└─ bench  (compose)  Harbor + ReviewBench's judge (patched) + Claude Code; starts the task containers
                     through CT 110's Docker socket, then judges their findings
relay ──playground token──▶ model-provider (claude/) ──your setup-token──▶ Anthropic
```

| Part | What | Why |
|---|---|---|
| `relay/` | Forwards `/claude/*` and `/chatgpt/*` to model-provider with the playground's token (`service_auth`, renewed every 10 minutes); drops the caller's `authorization`/`x-api-key`; `X-Model-Caller: reviewbench` | A review can outlast a 10-minute token, and the client secret stays host-only. model-provider.md Q2's "local relay" |
| `judge/claude-code-judge.patch` | ReviewBench's judge, `--provider claude-code`: its matcher and classifier run as `claude -p` sessions (judge prompts appended to Claude Code's own; matcher no tools, classifier `Read, Grep, Glob`; `--bare`, so no hooks or CLAUDE.md from a PR's checkout). Prompts, parsing and scoring unchanged; with tests | `claude/` answers only Claude Code itself (model-provider.md MP12, Q5); ReviewBench's judge otherwise calls the API through the pi SDK with its own system prompt |
| `bench/` | The image (pinned: ReviewBench `d15d84f`, Harbor through its runtime, Claude Code 2.1.309, uv 0.8.15); `tasks.py`: the test set as task patterns, and a job's findings collected for the judge | Nothing installed on CT 110 itself |
| `run.sh` | Every step below | |

**Pinned:** ReviewBench at `d15d84fa991dab914b3cf4e1c3e0c9b3ed909b53` (its Harbor runtime PR, 2026-10-16), the
published dataset `review-bench/reviewbench-public@v1`. Its reviewer and judge are separate: Harbor runs the
reviews with verification off (the dataset's own verifier wants an Anthropic API key), then the judge runs
here on the collected findings.

## Running it
On CT 110, in tmux (a run survives a dropped SSH), from `/srv/src/steven-universe/experiments/python/reviewbench`:

    ./run.sh up                                           # build and start; once, and after a change here
    ./run.sh check                                        # no model call
    ./run.sh isolation                                    # no model call
    ./run.sh review cc-opus5-smoke claude-opus-5 -l 1     # one PR
    ./run.sh judge  cc-opus5-smoke claude-opus-5
    ./run.sh review cc-opus5-test claude-opus-5 --test-set
    ./run.sh judge  cc-opus5-test claude-opus-5

**Where results live:** on CT 110's disk under `/srv/experiments/reviewbench` (bind-mounted into the bench at the
same path), so a container that dies loses nothing:

| Path | What |
|---|---|
| `jobs/<job>/` | Harbor's trials: each PR's findings (`artifacts/work/out/findings.json`), Claude Code's log, `result.json` |
| `findings/<job>/` | the findings collected for the judge, one `<pr_key>.json` per PR |
| `scores/<job>/` | `results.json` (the numbers), `results.details.json` (per finding), the judge's checkpoint |
| `claude-judge/` | the judge's Claude Code transcripts |
| `logs/<job>.log`, `.run.sh`, `.done` | a run's whole output, the exact script that ran it, when it finished |
| `audit/<job>.audit.log` | model-provider's audit lines for the run (`caller: reviewbench`), copied from CT 112 |

Run a long job in tmux like `logs/cc-opus5-test.run.sh` (review, then judge, teed to `logs/`). If the bench
dies mid-run, finished PRs stay in `jobs/`; rerun the missing ones under a new job name with `-i`.

**Codex as the reviewer:** `AGENT=codex ./run.sh review <job> <model> …` runs Harbor's `codex` agent through
`chatgpt/` (your ChatGPT plan) instead of Claude Code through `claude/`; the judge stays the same. Models are
your plan's (`gpt-6.2-sol`, `gpt-6.1-sol`, …: `GET /chatgpt/models` through the relay lists them). Hey Pi and the
agents use `chatgpt/` too, so a Codex batch shares their windows.

`N=4 ./run.sh …` runs more PRs at once (default 2). Extra Harbor flags go after the model
(`--effort high`, `--agent-timeout-multiplier 2`); extra judge flags after the judge's model.

**Read before a long run:**
- **The plan's windows are shared** with Hey Pi and the agents (docs/playground.md). Each PR is one review
  session and two judge sessions, and every Claude Code call starts with ~22k cached tokens (CP3 3.4). Watch
  model-provider's status page (the 5-hour and weekly windows) after the test set, before the full 219.
- **Every call is in model-provider's audit** as `client: playground`, `caller: reviewbench`, with Claude Code's
  session id: the usage per PR comes from there.
- **A PR whose review failed is missing, not zero.** `judge` prints what it couldn't collect; the judge scores
  only the PRs it has. Rerun those with `-i '*rb-public-<pr_key>'` under a new job name.
- **One round per job** (`-k 1`): collect keeps one findings file per PR.

## Stages
Each stage answers one question, costs about ten times the one before, and starts only when the one before
passed. A new reviewer (Codex, a doppel) goes through stages 1 to 3 again, judged the same way.

| Stage | Run | The question | Model spend |
|---|---|---|---|
| 0, readiness | `up`, `check`, `isolation` | Does the setup work on CT 110 (below, checks 1 and 2)? | none |
| 1, one PR | `review <job> <model> -l 1`, `judge` | Does the model path work for the reviewer and the judge (checks 3 and 4)? | 1 PR |
| 2, test set | `review <job> <model> --test-set`, `judge` | The baseline on 25 PRs, and a PR's cost in plan usage | 25 PRs |
| 3, full | `review` without `-l` or `--test-set`, `judge`, overnight | The baseline on all 219 | 219 PRs |
| 4, repeats | stage 3 twice more, each its own job | How much a score moves between runs (mean and spread of the three) | 2 × 219 PRs |

Before stage 3, check model-provider's status page: the 5-hour and weekly windows after stage 2 say whether
219 PRs fit, and when. Repeats are separate jobs, not `-k 3`: `collect` keeps one findings file per PR.

## First-run checks (stages 0 and 1)
Each is a guess until a run shows it, in this order:
1. ✅ `check`: Harbor's network isolation works in an LXC, and a container on Docker's bridge reaches the relay.
   *2026-12-04: the relay up; `claude/` through it 200 (models listed, nothing spent); the relay reached from
   the bridge at 172.17.0.1, 200; Harbor's isolation check "supported" on CT 110's kernel.*
2. ✅ `isolation`: Harbor's trial folders mount correctly through the socket (the data folder is at the same path
   inside the bench as on CT 110), and a task container can reach nothing outside its allowlist.
   *2026-12-04 (`isolation-20261204-075213`, 50 s): "Reviewer isolation, blocked egress, and empty findings
   checks passed", no trial exception; `collect` read its `artifacts/work/out/findings.json`. Two fixes on the
   way: Harbor builds its egress sidecar with buildx (now in the bench image), and its preflight wants the
   dataset verifier's `RB_HARBOR_JUDGE_KEY` even with verification off (`run.sh` sets a placeholder; nothing
   reads it). The metric table's "Failed 1" is the unscored PR, expected with verification off.*
3. ✅ The one-PR review: Harbor's `claude-code` agent installs Claude Code in the task container (its setup may need
   the network before the allowlist applies), and reaches `claude/` through the relay by IP on port 8790.
   *2026-12-04 (`cc-opus5-smoke2`, 6 min 12 s, no exception, 7 findings): 32 `/v1/messages`, all 200, audited
   as `client: playground`, `caller: reviewbench`, one Claude Code session. One fix: `run.sh` passes the bare
   model ID, since with a base URL Harbor hands `-m` to Claude Code as written and `anthropic/claude-opus-5`
   is a 404 at Anthropic (`cc-opus5-smoke`).*
4. ✅ The one-PR judge: `--bare` with `--append-system-prompt` still sends Claude Code's own first system line.
   If model-provider's audit shows a 429 `Error`, set `RB_CLAUDE_BARE=0` in compose.yaml's bench environment
   (it then loads user settings only) and say so in the results.
   *2026-12-04: no 429; 22 `/v1/messages`, all 200, in two sessions (matcher, classifier), ~1.5 min; the
   classifier read the checkout 22 times with its read-only tools.*

## What the numbers are and aren't
- **Internal only.** The judge is Claude on your plan, through Claude Code's harness, not ReviewBench's API judge
  (Opus 5, adaptive thinking, an 8,192-token budget): scores aren't comparable to the public leaderboard.
- **Same-family bias:** Claude judging Claude. Fine for a baseline; when other reviewers are compared, keep this
  judge fixed for all of them, and cross-check a sample with the public judge if the ranking matters.
- **Read:** `scores/<job>/results.json` (also printed): `grounded` precision and recall (against the reference
  findings) and `augmented` (unmatched findings the judge found valid also count). Macro averages per PR;
  micro pools the counts.

## Results
Each run: the job, the reviewer and judge models and effort, precision and recall (grounded and augmented,
micro), PRs scored of PRs run, plan usage per PR from the audit, anything that failed. GP/GR: grounded precision
and recall; AP/AR: augmented. Usage is tokens per PR from model-provider's audit (cache read / cache written /
output; uncached input is under 100 in both).

| Date | Stage | Job | Reviewer / judge | PRs scored | GP | GR | AP | AR | Review usage | Judge usage |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-04 | 1 | `cc-opus5-smoke2` | Claude Code `claude-opus-5`, default effort / Claude Code `claude-opus-5` | 1 of 1 | 80.0% | 53.8% | 85.7% | 60.0% | 1.83M / 88k / 24k | 376k / 43k / 7.5k |
| 2026-12-04 | 2 | `cc-opus5-test` | Claude Code `claude-opus-5`, default effort / Claude Code `claude-opus-5` | 25 of 25 | 88.9% | 35.5% | 91.7% | 46.6% | 1.62M / 78k / 24k | 450k / 46k / 4.1k |
| 2026-12-04 | 2 | `codex-gpt62sol-test` | Codex `gpt-6.2-sol`, high effort / Claude Code `claude-opus-5` | 25 of 25 | 86.1% | 33.2% | 90.6% | 47.3% | 0.80M in / 6.4k out (OpenAI's counts, cached input included) | not separated |
| 2026-12-04 | 1 | `codex-gpt62sol-smoke` | Codex `gpt-6.2-sol`, default effort / Claude Code `claude-opus-5` | 1 of 1 | 75.0% | 46.2% | 80.0% | 50.0% | 285k / 34k uncached / 1.6k (OpenAI's counts: cached input / other input / output) | not separated |

**Codex, the test set (N=4, 17:41 to 18:12 UTC):** reviews 20.6 min, judging 9.8 min, 25 of 25 with no
failure. 213 findings: 99 matched true positives, 16 matched reference false positives, 94 valid new, 4 invalid.
Against Claude Code on the same 25 PRs and judge: a little lower grounded precision and recall (86.1% and 33.2%
to 88.9% and 35.5%), the same augmented recall (47.3% to 46.6%), in half the time (2.4 min agent time per PR,
median, to 5.3) and under half the input tokens. Per minute of agent time Codex gave 3.27 valid findings to
Claude Code's 1.28, and found 1.98 reference issues to 0.91. Pooled recall by severity, Claude Code and Codex:
high 47% and 50%, medium 52% and 54%, low 21% and 15%. Each wins on some PRs: neither is ahead on all.
The results page (a private Claude artifact, `ReviewBench Test Set Results`) charts both runs from
`report/{summary,severity,per_pr}.json`, made by `logs/extract.py` on CT 110. The 405s on `/responses` from
Codex's WebSocket attempts were 175 of 571 chatgpt/ calls.

**Codex, stage 1 (the same PR as Claude's, `konturio/disaster-ninja-fe#1230`):** the path works: 1 min 21 s, no
exception, 5 findings (3 matched true positives, 1 matched a reference false positive, 1 valid new). The audit:
12 `/responses` with `gpt-6.2-sol`, all 200, `client: playground`, `caller: reviewbench`, one session; also 7
`/responses` 405s with no model, Codex trying a connection the relay doesn't upgrade (likely its WebSocket
transport) before falling back to HTTP, harmless. Only 115 reasoning tokens: at its default effort Codex barely
thought; the public Codex entry runs `high`, so the test set should too (`--effort high`).

**Stage 2 (the test set, N=4, 16:12 to 17:01 UTC):** reviews 41 min, judging 8 min, no trial exception and no
judge error. 193 findings against 352 reference issues: 104 matched true positives, 13 matched reference false
positives, 73 new ones the judge found valid, 3 invalid. So the reviewer is precise (~89% of what it says is a
real issue) and finds about a third of the reference issues (about half, counting its valid new ones). Recall
falls with severity: high 55.6%, medium 49.7%, low 25.7% (grounded, macro). Per PR, grounded recall runs from
12% to 86%, median 36%. The audit: 898 calls, all 200, all `claude-opus-5`; 56M tokens, 2.2M per PR, so all 219
would be ~490M.

**Stage 1 (one PR, `konturio/disaster-ninja-fe#1230`):** 7 findings against 13 reference issues: 4 matched true
positives, 1 matched a reference false positive, 2 new ones the judge found valid, none invalid. One PR says the
path works, not how good the reviewer is. About 2.4M tokens per PR in all, nearly all of them cache reads: the
test set is ~60M, all 219 ~520M. How much of the plan's windows that is, the status page says after stage 2.

## Conclusion
_Not yet._
