# The benchmark's model relay (relay.py). Built by compose.yaml from the repository root, for service_auth:
#   docker build -f experiments/python/reviewbench/relay/Dockerfile -t reviewbench-relay .
# Runs as root: the playground's client secret is root-only on CT 110 (600) and mounted read-only.
FROM python:3.12-slim-bookworm

RUN pip install --no-cache-dir "starlette==1.10.0" "uvicorn==0.54.0" "httpx==0.28.1" "pyjwt[crypto]==2.15.1"
COPY python/libs/service-auth /opt/service-auth
RUN pip install --no-cache-dir --no-deps /opt/service-auth

COPY experiments/python/reviewbench/relay/relay.py /opt/relay/relay.py
WORKDIR /opt/relay
CMD ["uvicorn", "relay:app_from_env", "--factory", "--host", "0.0.0.0", "--port", "8790", "--no-access-log"]
