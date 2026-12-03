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

    # The ChatGPT login (MP9, CP2 2.4): owned here, refreshed by Codex in this process only (MA2), saved
    # to OpenBao after each refresh; at start the newest of the disk, its own copy and the seed.
    BAO_ADDR: str = "https://bao.lan.liustev6.ca:8200"
    BAO_ROLE: str = "model-provider"
    CODEX_HOME: Path = Path("/var/lib/model-provider/codex-home")   # auth.json, rewritten by Codex
    CHATGPT_LOGIN_PATH: str = "services/model-provider/chatgpt-login"
    CHATGPT_LOGIN_SEED_PATH: str = ""                      # agent-service's old copy until 2.4e; empty: none
    LOGIN_REFRESH_HOURS: float = 6.0                       # by the login's own last_refresh
    LOGIN_REFRESH_MIN_SECONDS: float = 10.0                # after a failed refresh, no other before this

    # Upstream: one pool per connection, kept alive (MP11). Reads are long: a model may think.
    CONNECT_TIMEOUT_SECONDS: float = 10.0
    READ_TIMEOUT_SECONDS: float = 600.0
    MAX_REQUEST_BYTES: int = 16 << 20                      # one model request, the whole context

    LOG_LEVEL: str = "INFO"
    REVISION: str = "unknown"                              # the image's commit (Dockerfile)
