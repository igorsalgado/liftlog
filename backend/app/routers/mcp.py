"""Stateless Streamable HTTP transport for LiftLog workout tools."""

import datetime as dt
import logging
from typing import Annotated, Any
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
from mcp.server.lowlevel import Server
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import CallToolResult, TextContent, Tool, ToolAnnotations
from pydantic import AnyHttpUrl, BaseModel, Field, ValidationError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import MutableHeaders
from starlette.routing import Mount, Route
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.auth.deps import current_user
from app.auth.mcp import DRAFT_SCOPE, READ_SCOPE, SUPPORTED_SCOPES, McpOAuth, require_mcp_identity
from app.config import MCP_OAUTH_PATH, MCP_PATH, Settings
from app.core.errors import ApiError
from app.db import get_session, retry_read
from app.models import User
from app.schemas.reads import QueryDate, WorkoutOut
from app.schemas.workout_plans import DraftInput, DraftResult
from app.services import workout_plans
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


class WorkoutWindow(BaseModel):
    date_from: QueryDate = Field(alias="from")
    date_to: QueryDate = Field(alias="to")


READ_TOOL = Tool(
    name="list_workouts",
    description="Consulta treinos sincronizados no período informado, com início e fim inclusivos.",
    inputSchema=WorkoutWindow.model_json_schema(),
    outputSchema=WorkoutResults.model_json_schema(mode="serialization"),
    annotations=ToolAnnotations(readOnlyHint=True),
)
DRAFT_TOOL = Tool(
    name="create_workout_draft",
    description=(
        "Envia uma proposta para a pessoa revisar no LiftLog. "
        "Reutilize a mesma idempotency_key ao repetir a requisição."
    ),
    inputSchema=DraftInput.model_json_schema(),
    outputSchema=DraftResult.model_json_schema(mode="serialization"),
    annotations=ToolAnnotations(
        readOnlyHint=False, destructiveHint=False, idempotentHint=True, openWorldHint=False
    ),
)


def _tool_error(code: str, detail: str) -> CallToolResult:
    return CallToolResult(
        isError=True, content=[TextContent(type="text", text=f"{code}: {detail}")]
    )


def create_server(settings: Settings, resource_url: AnyHttpUrl) -> StreamableHTTPSessionManager:
    resource = urlsplit(str(resource_url))
    server = Server(settings.app_name)

    @server.list_tools()
    async def list_tools() -> list[Tool]:
        scopes = server.request_context.request.state.mcp_scopes
        return [
            tool
            for scope, tool in ((READ_SCOPE, READ_TOOL), (DRAFT_SCOPE, DRAFT_TOOL))
            if scope in scopes
        ]

    @server.call_tool(validate_input=False)
    async def call_tool(name: str, arguments: dict[str, Any]) -> dict[str, Any] | CallToolResult:
        state = server.request_context.request.state
        if name not in (READ_TOOL.name, DRAFT_TOOL.name):
            return _tool_error("unknown_tool", "Ferramenta desconhecida.")
        scope = READ_SCOPE if name == READ_TOOL.name else DRAFT_SCOPE
        if scope not in state.mcp_scopes:
            return _tool_error("insufficient_scope", f"Reconecte o LiftLog e autorize {scope}.")
        db, user_id = state.mcp_db, state.mcp_user_id
        try:
            if name == READ_TOOL.name:
                window = WorkoutWindow.model_validate(arguments)
                workout_service.resolve_period(window.date_from, window.date_to, window.date_to)
                workouts = await run_in_threadpool(
                    _load_workouts, db, user_id, window.date_from, window.date_to
                )
                request_id = str(uuid4())
                logger.info("MCP workout read request_id=%s", request_id)
                return WorkoutResults(request_id=request_id, workouts=workouts).model_dump(
                    mode="json"
                )

            draft = DraftInput.model_validate(arguments)
            limiter = state.mcp_rate_limiter
            if limiter.hit(user_id) is not None:
                return _tool_error("rate_limited", "Muitas requisições. Aguarde e tente novamente.")
            plan = await run_in_threadpool(workout_plans.create_draft, db, user_id, draft)
            return DraftResult(
                draft_id=plan.id,
                status=plan.status,
                source=plan.source,
                created_at=plan.created_at,
            ).model_dump(mode="json")
        except ValidationError as exc:
            fields = ", ".join(
                ".".join(map(str, err["loc"])) + " (" + err["type"] + ")"
                for err in exc.errors(include_input=False, include_context=False)[:10]
            )
            return _tool_error("validation_error", fields)
        except workout_service.InvalidPeriod:
            return _tool_error(
                "invalid_period",
                f"Informe um período válido de até {workout_service.MAX_WINDOW_DAYS} dias.",
            )
        except ApiError as exc:
            return _tool_error(exc.code, exc.detail)
        except Exception as exc:
            logger.error("MCP tool failed name=%s error=%s", name, type(exc).__name__)
            return _tool_error("internal_error", "Não foi possível executar a ferramenta.")

    return StreamableHTTPSessionManager(
        server,
        stateless=True,
        json_response=True,
        security_settings=TransportSecuritySettings(
            allowed_hosts=[resource.netloc],
            allowed_origins=[f"{resource.scheme}://{resource.netloc}"],
        ),
    )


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


def register_routes(
    app: FastAPI, settings: Settings, server: StreamableHTTPSessionManager, oauth: McpOAuth
) -> None:
    registration = ClientRegistrationOptions(
        enabled=True, valid_scopes=list(SUPPORTED_SCOPES), default_scopes=[READ_SCOPE]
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
            scopes_supported=list(SUPPORTED_SCOPES),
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
        request.state.mcp_db = db
        request.state.mcp_user_id = user.id
        request.state.mcp_rate_limiter = app.state.rate_limiter
        return _McpResponse(server.handle_request)
