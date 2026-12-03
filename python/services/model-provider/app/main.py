"""model-provider's process (model-provider.md): one listener, container 8443 (host 443).

At start: the connections (connections.yaml), one kept-alive upstream pool and one credential each,
made by its provider (app/providers.py), then each credential's background work (`run()`: the ChatGPT
login is restored and kept fresh; a sealed OpenBao mustn't keep the service down, and requests until then
answer 503 in their protocol). Nothing here is specific to a provider.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import signal

import httpx
import uvicorn
from service_auth import TokenClient
from service_auth.fastapi_auth import ServiceAuth

from app import connections as conns
from app import providers
from app.api import AUDIENCE, create_app
from app.config import Settings
from app.credential import Credential

logger = logging.getLogger("app.main")


class Listener(uvicorn.Server):
    """Signals are handled in serve(), so a stop closes the upstream pools too."""

    @contextlib.contextmanager
    def capture_signals(self):
        yield


async def serve(settings: Settings) -> None:
    connections = conns.load(settings.CONNECTIONS_FILE)
    tokens = TokenClient.from_env()                    # SERVICE_AUTH_ISSUER, _CLIENT_ID, _CLIENT_SECRET_FILE
    credentials: dict[str, Credential] = {
        c.name: providers.CREDENTIALS[c.credential](c, settings, tokens) for c in connections.values()}
    timeout = httpx.Timeout(settings.CONNECT_TIMEOUT_SECONDS, read=settings.READ_TIMEOUT_SECONDS)
    upstreams = {name: httpx.AsyncClient(timeout=timeout, limits=httpx.Limits(max_keepalive_connections=20),
                                         headers={"user-agent": "steven-universe-model-provider"})
                 for name in connections}
    app = create_app(connections, credentials, upstreams, ServiceAuth.from_env(AUDIENCE),
                     max_request_bytes=settings.MAX_REQUEST_BYTES, revision=settings.REVISION)
    server = Listener(uvicorn.Config(
        app, host="0.0.0.0", port=settings.PORT, lifespan="off", log_config=None, access_log=False,
        server_header=False, timeout_graceful_shutdown=5,
        ssl_certfile=str(settings.TLS_DIR / "cert.pem"), ssl_keyfile=str(settings.TLS_DIR / "key.pem")))
    logger.info("connections: %s", ", ".join(f"{c.name} ({c.protocol})" for c in connections.values()))

    def stop() -> None:
        logger.info("stopping")
        server.should_exit = True

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, stop)
    background = [asyncio.create_task(cred.run(), name=f"{name} credential") for name, cred in credentials.items()]
    try:
        await server.serve()
    finally:
        for t in background:
            t.cancel()
        for client in upstreams.values():
            await client.aclose()
        for cred in credentials.values():
            await cred.aclose()
        await tokens.aclose()
        logger.info("stopped")


def main() -> None:
    settings = Settings()
    logging.basicConfig(level=settings.LOG_LEVEL, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)   # its request lines carry URLs, never needed here
    asyncio.run(serve(settings))


if __name__ == "__main__":
    main()
