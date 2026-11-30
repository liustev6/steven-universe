"""The REST API (host 443), for apps: Hey Pi's dashboard through pi-server, the phone through
api-service (tools.md TL13). The same tools, check and audit as MCP (app.registry.call).

    GET /health                                   liveness, and what it depends on (no token)
    GET /v1/tools                                 the tools this token may call
    GET /v1/weather/current?place=…               weather/current
    GET /v1/weather/forecast?place=…&days=…       weather/forecast
    GET /v1/home/devices                          home/devices
    PATCH /v1/home/devices/{device}  {"on": …}    home/switch_set (the device's id, name or alias)

Every route but /health needs a token for tools-service with `tools:call`; each tool route also needs
its tool granted (403 otherwise). Errors are RFC 9457 problem details.
"""

from __future__ import annotations

import asyncio
from typing import Awaitable, Callable

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from service_auth import Principal
from service_auth.fastapi_auth import ServiceAuth

from app.access import SCOPE
from app.registry import Denied, Registry, Tool, ToolError, call, listing


def problem(status: int, title: str, detail: str, **extra) -> JSONResponse:
    return JSONResponse({"type": "about:blank", "title": title, "status": status, "detail": detail, **extra},
                        status_code=status, media_type="application/problem+json")


async def describe(tool: Tool, p: Principal) -> dict:
    listed = await listing(tool, p)
    return {"name": tool.location, "mcp_name": tool.mcp_name, "title": tool.title, "description": listed.description,
            "read_only": tool.read_only, "api": f"{tool.api_method} {tool.api_path}" if tool.api_path else None,
            "arguments": listed.input_schema}


async def arguments(tool: Tool, request: Request) -> dict:
    """GET: the query's parameters. Otherwise the JSON body (an object), and the path's parameters over it."""
    if tool.api_method == "GET":
        return dict(request.query_params)
    try:
        body = await request.json()
    except ValueError:
        raise ValueError("the body must be JSON") from None
    if not isinstance(body, dict):
        raise ValueError("the body must be a JSON object")
    return {**body, **request.path_params}


def create_api(registry: Registry, auth: ServiceAuth, *, revision: str,
               checks: dict[str, Callable[[], Awaitable[dict]]] | None = None) -> FastAPI:
    """`checks`: what /health reports on besides itself (Home Assistant: reached, the token accepted).
    They inform and never make tools-service unhealthy: a tool's service down is that tool's error."""
    app = FastAPI(title="tools-service", docs_url=None, redoc_url=None, openapi_url=None)
    caller = auth.require(SCOPE)
    checks = checks or {}

    @app.get("/health")
    async def health():
        results = await asyncio.gather(*(check() for check in checks.values()))
        return {"status": "healthy", "version": revision, "tools": len(registry), **dict(zip(checks, results))}

    @app.get("/v1/tools")
    async def tools(p: Principal = Depends(caller)):
        return {"tools": [await describe(t, p) for t in registry.visible_to(p)]}

    def route(tool: Tool):
        async def handler(request: Request, p: Principal = Depends(caller)):
            try:
                args = await arguments(tool, request)
            except ValueError as e:
                return problem(400, "Bad Request", str(e))
            try:
                return await call(registry, tool.location, p, args, interface="api")
            except Denied:
                return problem(403, "Forbidden", f"this token may not call {tool.location}")
            except ValidationError as e:
                return problem(400, "Bad Request", "invalid arguments",
                               errors=[{"field": ".".join(map(str, err["loc"])), "message": err["msg"]} for err in e.errors()])
            except ToolError as e:
                return problem(e.status, "Tool failed", e.message)
        return handler

    for tool in registry:
        if tool.api_path:
            app.add_api_route(tool.api_path, route(tool), methods=[tool.api_method], name=tool.location)
    return app
