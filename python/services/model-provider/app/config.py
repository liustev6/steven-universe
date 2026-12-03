"""model-provider settings (environment: MODELS_*; service-auth reads SERVICE_AUTH_*).

Every deploy installs infra/services/model-provider/config.env as /etc/model-provider/config.env and
connections.yaml next to it. Spec: docs/specs/model-provider.md.
"""

from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="MODELS_", extra="ignore")

    PORT: int = 8443                                       # host 443
    TLS_DIR: Path = Path("/etc/model-provider/tls")
    CONNECTIONS_FILE: Path = Path("/etc/model-provider/connections.yaml")

    # The ChatGPT login (MP9). CP1 follows agent-service's copy and never refreshes it: one owner (MA2).
    BAO_ADDR: str = "https://bao.lan.liustev6.ca:8200"
    BAO_ROLE: str = "model-provider"
    CHATGPT_LOGIN_PATH: str = "services/agent-service/codex_auth"
    LOGIN_REREAD_SECONDS: float = 300.0                    # re-read the owner's copy this often
    LOGIN_REREAD_MIN_SECONDS: float = 10.0                 # and on a 401, at most this often

    # Upstream: one pool per connection, kept alive (MP11). Reads are long: a model may think.
    CONNECT_TIMEOUT_SECONDS: float = 10.0
    READ_TIMEOUT_SECONDS: float = 600.0
    MAX_REQUEST_BYTES: int = 16 << 20                      # one model request, the whole context

    LOG_LEVEL: str = "INFO"
    REVISION: str = "unknown"                              # the image's commit (Dockerfile)
