#!/usr/bin/env bash
# On the playground (CT 110): ReviewBench with Claude Code as reviewer and as judge, on your Claude plan
# through model-provider (README.md). Run from this folder in the repository's checkout.
#
#   run.sh up                    build and start the relay and the bench (compose.yaml)
#   run.sh check                 relay up; claude/ through it; a task container reaches it; Harbor's
#                                network-isolation check. No model is called
#   run.sh isolation             ReviewBench's no-model agent on one PR: proves a task container holds no
#                                judge secret and can't reach a host outside its allowlist. No model is called
#   run.sh review <job> <model> [--test-set] [harbor args...]
#                                Claude Code reviews (Harbor's claude-code agent) through claude/, or with
#                                AGENT=codex, Codex (Harbor's codex agent) through chatgpt/; verification off
#   run.sh judge <job> <model> [judge args...]
#                                the job's findings collected, then judged by Claude Code
#   run.sh shell | logs | down
#
# Results, on CT 110's disk: $DATA/jobs/<job>/ (Harbor), findings/<job>/, scores/<job>/results.json.
# N (default 2) is how many PRs run at once, in reviews and in judging: the plan's windows are shared.
set -euo pipefail
cd "$(dirname "$0")"
export DATA=${DATA:-/srv/experiments/reviewbench}
export RELAY_BIND=${RELAY_BIND:-$(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}')}
N=${N:-2}
DATASET=review-bench/reviewbench-public@v1

compose() { docker compose -f compose.yaml "$@"; }
bench() { compose exec -T bench "$@"; }
# Harbor's preflight wants the dataset verifier's variable set even with --disable-verification. The
# verifier never runs here (the judge runs after, on collected findings), so nothing reads this value.
NO_VERIFIER=RB_HARBOR_JUDGE_KEY=unused-verification-is-off

usage() { sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 64; }

case "${1:-}" in
  up)
    mkdir -p "$DATA"/{jobs,findings,scores,repos,home,tmp,claude-judge}
    compose up -d --build
    ;;
  check)
    bench curl -fsS http://relay:8790/health && echo
    bench curl -sS -o /dev/null -w "claude/ through the relay (lists models, spends nothing): %{http_code}\n" \
      -H "anthropic-version: 2023-06-01" http://relay:8790/claude/v1/models
    docker run --rm --entrypoint curl reviewbench-bench -sS -o /dev/null \
      -w "a container on Docker's bridge reaches the relay at $RELAY_BIND: %{http_code}\n" "http://$RELAY_BIND:8790/health"
    bench /opt/uv/tools/reviewbench-harbor/bin/python -c "
from harbor.environments.docker.docker import DockerEnvironment as D
print('Harbor network isolation:', 'supported' if D._egress_control_kernel_support() else 'NOT supported')"
    ;;
  isolation)
    job="isolation-$(date +%Y%m%d-%H%M%S)"
    bench env "$NO_VERIFIER" harbor run -d "$DATASET" -a reviewbench_harbor.smoke_agent:EmptyReviewAgent -e docker \
      --disable-verification -l 1 -k 1 -n 1 --jobs-dir "$DATA/jobs" --job-name "$job" --yes
    bench sh -c "cat '$DATA/jobs/$job'/*/agent/isolation.txt"
    ;;
  review)
    [ $# -ge 3 ] || usage
    job=$2 model=$3
    shift 3
    filters=()
    if [ "${1:-}" = "--test-set" ]; then
      shift
      while read -r pattern; do filters+=(-i "$pattern"); done \
        < <(bench python3 /exp/bench/tasks.py test-set /opt/reviewbench)
    fi
    # The reviewer reaches its connection at the relay's bridge address, the only host in its allowlist, with a
    # placeholder credential the relay replaces. The model is the bare ID: with a base URL set, Harbor passes
    # -m to Claude Code as written, and "anthropic/claude-opus-5" is a 404 at Anthropic.
    agent=${AGENT:-claude-code}
    case "$agent" in
      claude-code)
        agent_env=(--ae "ANTHROPIC_BASE_URL=http://$RELAY_BIND:8790/claude"
                   --ae ANTHROPIC_AUTH_TOKEN=relay-adds-the-token
                   --ae CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1) ;;
      codex)
        # Harbor writes the base URL into Codex's config.toml and runs it with an API key (here a placeholder).
        agent_env=(--ae "OPENAI_BASE_URL=http://$RELAY_BIND:8790/chatgpt"
                   --ae OPENAI_API_KEY=relay-adds-the-token) ;;
      *) echo "AGENT is claude-code (default) or codex" >&2; exit 64 ;;
    esac
    # The bench's own ANTHROPIC_* are the judge's (http://relay:8790, a name task containers can't resolve).
    bench env -u ANTHROPIC_BASE_URL -u ANTHROPIC_API_KEY -u OPENAI_BASE_URL -u OPENAI_API_KEY "$NO_VERIFIER" \
      harbor run -d "$DATASET" -a "$agent" -m "$model" -e docker --disable-verification \
        --allow-agent-host "$RELAY_BIND" "${agent_env[@]}" \
        -n "$N" -k 1 --jobs-dir "$DATA/jobs" --job-name "$job" --yes "${filters[@]}" "$@"
    ;;
  judge)
    [ $# -ge 3 ] || usage
    job=$2 model=$3
    shift 3
    bench python3 /exp/bench/tasks.py collect "$DATA/jobs/$job" "$DATA/findings/$job"
    bench mkdir -p "$DATA/scores/$job"
    compose exec -T -w /opt/reviewbench bench npm run -s judge -- \
      --candidate "$DATA/findings/$job" --provider claude-code --model "$model" \
      --output "$DATA/scores/$job/results.json" --repo-dir "$DATA/repos" --concurrency "$N" "$@"
    ;;
  shell) compose exec bench bash ;;
  logs)  compose logs -f relay ;;
  down)  compose down ;;
  *)     usage ;;
esac
