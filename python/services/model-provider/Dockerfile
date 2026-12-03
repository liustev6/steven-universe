# syntax=docker/dockerfile:1
# model-provider image. Build context is python/ so the shared library is available:
#   docker build -f services/model-provider/Dockerfile python/
# (compose.yaml in this directory does this for you.) Spec: docs/specs/model-provider.md.

FROM python:3.11-slim AS build
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /venv
COPY services/model-provider/requirements.txt /tmp/requirements.txt
RUN /venv/bin/pip install -r /tmp/requirements.txt
COPY libs/service-auth /tmp/service-auth
RUN /venv/bin/pip install "/tmp/service-auth[fastapi]"

FROM python:3.11-slim
ARG REVISION=unknown
LABEL org.opencontainers.image.title="model-provider" \
      org.opencontainers.image.source="https://github.com/liustev6/steven-universe" \
      org.opencontainers.image.revision="${REVISION}"
# HOME on the tmpfs: the codex binary may write caches there (the root filesystem is read-only).
ENV PATH=/venv/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOME=/tmp \
    MODELS_REVISION=${REVISION}

# Fixed uid/gid: /etc/model-provider (the certificate) on the host is owned by 10001.
RUN groupadd --system --gid 10001 models \
 && useradd --system --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin models

COPY --from=build /venv /venv
WORKDIR /app
COPY services/model-provider/app ./app

# Runs as uid 10001 (compose.yaml). 8443: the API and the relay (host 443).
USER 10001:10001
EXPOSE 8443

# Liveness over loopback. The certificate is for models.lan.liustev6.ca, not 127.0.0.1, so this one
# probe skips verification; it sends nothing secret.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["python", "-c", "import ssl, urllib.request; urllib.request.urlopen('https://127.0.0.1:8443/health', context=ssl._create_unverified_context(), timeout=4)"]

CMD ["python", "-m", "app.main"]
