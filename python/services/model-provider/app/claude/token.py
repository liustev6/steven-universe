"""Your Claude plan's token (`claude setup-token`, one year; MP12): a host-only file, mode 600,
`Authorization: Bearer`. Read at each request, so a renewal needs no restart."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.credential import NotSignedIn


class TokenFile:
    def __init__(self, path: Path):
        self.path = path

    def _read(self) -> str:
        try:
            token = self.path.read_text().strip()
        except OSError:
            token = ""
        if not token:
            raise NotSignedIn(f"no token at {self.path}")
        return token

    async def headers(self) -> dict[str, str]:
        return {"authorization": f"Bearer {self._read()}"}

    async def unauthorized(self) -> bool:
        return False                                       # nothing to refresh: a person renews it

    def status(self) -> dict[str, Any]:
        try:
            self._read()
            present = True
        except NotSignedIn:
            present = False
        return {"kind": "token-file", "signed_in": present}

    async def run(self) -> None:
        return None                                        # nothing to do in the background

    async def aclose(self) -> None:
        return None


def from_connection(connection, settings, tokens) -> TokenFile:
    return TokenFile(connection.token_file)
