# The benchmark's tools, pinned (built by compose.yaml from the repository root):
#   - Harbor and ReviewBench's run plugin, at REVIEWBENCH_SHA (the Harbor runtime PR's head, 2026-10-16)
#   - ReviewBench's judge at the same commit, with judge/claude-code-judge.patch (`--provider claude-code`);
#     its typecheck and tests run here, so a patch that no longer fits fails the build
#   - Claude Code, for the judge (reviewers get theirs from Harbor's claude-code agent, in each task container)
#   - the docker CLI with compose and buildx: Harbor starts task containers on CT 110's own Docker, through
#     its mounted socket, and builds its network-isolation sidecar with buildx
# No credentials: model calls go through the relay.
FROM node:22-bookworm-slim

ARG REVIEWBENCH_SHA=d15d84fa991dab914b3cf4e1c3e0c9b3ed909b53
ARG CLAUDE_CODE_VERSION=2.1.309

RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates curl gnupg jq python3 ripgrep \
 && install -m 0755 -d /etc/apt/keyrings \
 && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
 && echo "deb [signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" \
      > /etc/apt/sources.list.d/docker.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends docker-ce-cli docker-compose-plugin docker-buildx-plugin \
 && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:0.8.15 /uv /uvx /usr/local/bin/
ENV UV_TOOL_DIR=/opt/uv/tools UV_TOOL_BIN_DIR=/usr/local/bin UV_PYTHON_INSTALL_DIR=/opt/uv/python
RUN uv tool install --python 3.12 --with-executables-from harbor \
      "reviewbench-harbor @ git+https://github.com/review-bench/ReviewBench.git@${REVIEWBENCH_SHA}"

RUN npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}"

COPY experiments/python/reviewbench/judge/claude-code-judge.patch /opt/claude-code-judge.patch
RUN git init -q /opt/reviewbench \
 && cd /opt/reviewbench \
 && git fetch -q --depth 1 https://github.com/review-bench/ReviewBench.git "${REVIEWBENCH_SHA}" \
 && git checkout -q FETCH_HEAD \
 && git apply /opt/claude-code-judge.patch \
 && npm ci --no-audit --no-fund \
 && npm run -s typecheck \
 && PYTHON=/opt/uv/tools/reviewbench-harbor/bin/python npm run -s test:judge

ENV REVIEWBENCH_DIR=/opt/reviewbench
CMD ["sleep", "infinity"]
