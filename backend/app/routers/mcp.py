"""Stateless Streamable HTTP transport for read-only workout queries."""

import datetime as dt
import logging
from collections.abc import Callable
from functools import partial
from typing import Annotated
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import Depends, FastAPI, Request, Response
from mcp.server.auth.handlers.metadata import MetadataHandler
from mcp.server.auth.routes import (
    build_metadata,
    cors_middleware,
    create_auth_routes,
    create_protected_resource_routes,
)
from mcp.server.auth.settings import ClientRegistrationOptions, RevocationOptions
from mcp.server.fastmcp import Context, FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from pydantic import AnyHttpUrl, BaseModel, Field
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import MutableHeaders
from starlette.routing import Mount, Route
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.auth.deps import current_user
from app.auth.mcp import READ_SCOPE, McpOAuth, require_mcp_identity
from app.config import MCP_OAUTH_PATH, MCP_PATH, Settings
from app.db import get_session, retry_read
from app.models import User
from app.schemas.reads import QueryDate, WorkoutOut
from app.services import workouts as workout_service

logger = logging.getLogger(__name__)


class WorkoutResults(BaseModel):
    request_id: str
    workouts: list[WorkoutOut]


def _load_workouts(
    db: Session, user_id: str, date_from: dt.date, date_to: dt.date
) -> list[WorkoutOut]:
    rows = retry_read(db, lambda: workout_service.list_workouts(db, user_id, date_from, date_to))
    return [WorkoutOut.model_validate(row) for row in rows]


def create_server(settings: Settings, resource_url: AnyHttpUrl) -> FastMCP:
    resource = urlsplit(str(resource_url))
    server = FastMCP(
        settings.app_name,
        streamable_http_path=MCP_PATH,
        stateless_http=True,
        json_response=True,
        transport_security=TransportSecuritySettings(
            allowed_hosts=[resource.netloc],
            allowed_origins=[f"{resource.scheme}://{resource.netloc}"],
        ),
    )

    @server.tool(annotations=ToolAnnotations(readOnlyHint=True))
    async def list_workouts(
        date_from: Annotated[QueryDate, Field(validation_alias="from")],
        date_to: Annotated[QueryDate, Field(validation_alias="to")],
        ctx: Context,
    ) -> WorkoutResults:
        """Consulta treinos sincronizados no período informado, com início e fim inclusivos."""
        try:
            workout_service.resolve_period(date_from, date_to, date_to)
        except workout_service.InvalidPeriod:
            raise ToolError(
                f"Informe um período válido de até {workout_service.MAX_WINDOW_DAYS} dias."
            ) from None

        request = ctx.request_context.request
        load: Callable[[dt.date, dt.date], list[WorkoutOut]] = request.state.mcp_load_workouts
        try:
            workouts = await run_in_threadpool(load, date_from, date_to)
        except Exception as exc:
            logger.error("MCP workout read failed: %s", type(exc).__name__)
            raise ToolError("Não foi possível consultar o histórico.") from None
        request_id = str(uuid4())
        logger.info("MCP workout read request_id=%s", request_id)
        return WorkoutResults(request_id=request_id, workouts=workouts)

    # Initialises the SDK session manager. FastAPI owns the lifespan and the authenticated route.
    server.streamable_http_app()
    return server


class _McpResponse(Response):
    def __init__(self, handler: ASGIApp):
        super().__init__()
        self.handler = handler

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        async def send_uncached(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["Cache-Control"] = "no-store"
            await send(message)

        await self.handler(scope, receive, send_uncached)


def register_routes(app: FastAPI, settings: Settings, server: FastMCP, oauth: McpOAuth) -> None:
    registration = ClientRegistrationOptions(
        enabled=True, valid_scopes=[READ_SCOPE], default_scopes=[READ_SCOPE]
    )
    revocation = RevocationOptions(enabled=True)
    auth_routes = create_auth_routes(
        oauth,
        issuer_url=oauth.issuer,
        client_registration_options=registration,
        revocation_options=revocation,
    )
    oauth_base = AnyHttpUrl(f"{str(oauth.issuer).rstrip('/')}{MCP_OAUTH_PATH}")
    metadata = build_metadata(oauth_base, None, registration, revocation)
    metadata.issuer = oauth.issuer
    metadata.token_endpoint_auth_methods_supported = [
        "none",
        "client_secret_basic",
        "client_secret_post",
    ]
    app.router.routes.append(
        Route(
            "/.well-known/oauth-authorization-server",
            endpoint=cors_middleware(MetadataHandler(metadata).handle, ["GET", "OPTIONS"]),
            methods=["GET", "OPTIONS"],
        )
    )
    # The existing PWA service worker excludes /api from navigation fallback,
    # including OAuth redirects opened by an already installed version.
    app.router.routes.append(
        Mount(
            MCP_OAUTH_PATH,
            routes=[route for route in auth_routes if not route.path.startswith("/.well-known")],
        )
    )
    app.router.routes.extend(
        create_protected_resource_routes(
            resource_url=oauth.resource_url,
            authorization_servers=[oauth.issuer],
            scopes_supported=[READ_SCOPE],
            resource_name=settings.app_name,
        )
    )

    @app.api_route(
        MCP_PATH,
        methods=["GET", "POST", "DELETE"],
        dependencies=[Depends(require_mcp_identity)],
        include_in_schema=False,
    )
    async def authenticated_transport(
        request: Request,
        user: Annotated[User, Depends(current_user)],
        db: Annotated[Session, Depends(get_session)],
    ) -> Response:
        request.state.mcp_load_workouts = partial(_load_workouts, db, user.id)
        return _McpResponse(server.session_manager.handle_request)
