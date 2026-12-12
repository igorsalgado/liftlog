"""Stateless Streamable HTTP transport for read-only workout queries."""

import datetime as dt
import logging
import os
from collections.abc import Callable
from decimal import Decimal
from functools import partial
from typing import Annotated
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import Depends, FastAPI, Request, Response
from mcp.server.auth.routes import create_protected_resource_routes
from mcp.server.fastmcp import Context, FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.auth.deps import current_user
from app.auth.mcp import READ_SCOPE, require_mcp_identity
from app.config import MCP_PATH, Settings
from app.db import get_session, retry_read
from app.models import User
from app.schemas.reads import QueryDate, SetOut, WorkoutExerciseOut, WorkoutOut
from app.services import workouts as workout_service

logger = logging.getLogger(__name__)


class WorkoutResults(BaseModel):
    request_id: str
    workouts: list[WorkoutOut]


def _demo_workouts(date_from: dt.date, date_to: dt.date) -> list[WorkoutOut]:
    workouts = []
    for date, weight, identifier in (
        (dt.date(2026, 12, 3), 62.5, "00000000-0000-0000-0000-000000000003"),
        (dt.date(2026, 11, 26), 60, "00000000-0000-0000-0000-000000000002"),
    ):
        if date_from <= date <= date_to:
            workouts.append(
                WorkoutOut(
                    id=identifier,
                    date=date,
                    title="Treino de peito",
                    exercise_count=1,
                    set_count=1,
                    exercises=[
                        WorkoutExerciseOut(
                            exercise_id="00000000-0000-0000-0000-000000000001",
                            name="Supino reto",
                            category="peito",
                            sets=[SetOut(set_number=1, reps=8, weight_kg=Decimal(weight))],
                        )
                    ],
                )
            )
    return workouts


def _load_workouts(
    db: Session, user_id: str, date_from: dt.date, date_to: dt.date
) -> list[WorkoutOut]:
    rows = retry_read(db, lambda: workout_service.list_workouts(db, user_id, date_from, date_to))
    return [WorkoutOut.model_validate(row) for row in rows]


def _transport_security(settings: Settings) -> TransportSecuritySettings:
    if settings.mcp_resource_url:
        resource = urlsplit(str(settings.mcp_resource_url))
        return TransportSecuritySettings(
            allowed_hosts=[resource.netloc],
            allowed_origins=[f"{resource.scheme}://{resource.netloc}"],
        )

    local_hosts = ["localhost", "localhost:*", "127.0.0.1", "127.0.0.1:*"]
    vercel_hosts = [host for var in ("VERCEL_URL", "VERCEL_BRANCH_URL") if (host := os.getenv(var))]
    return TransportSecuritySettings(
        allowed_hosts=[*local_hosts, *vercel_hosts],
        allowed_origins=[
            *(f"http://{host}" for host in local_hosts),
            *(f"https://{host}" for host in vercel_hosts),
        ],
    )


def create_server(settings: Settings) -> FastMCP:
    demo = settings.effective_mcp_mode == "demo"
    server = FastMCP(
        f"{settings.app_name} (demonstração)" if demo else settings.app_name,
        streamable_http_path=MCP_PATH,
        stateless_http=True,
        json_response=True,
        transport_security=_transport_security(settings),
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

        request_id = str(uuid4())
        if demo:
            workouts = _demo_workouts(date_from, date_to)
            logger.info("mcp_demo list_workouts request_id=%s", request_id)
        else:
            request = ctx.request_context.request
            load: Callable[[dt.date, dt.date], list[WorkoutOut]] = request.state.mcp_load_workouts
            try:
                workouts = await run_in_threadpool(load, date_from, date_to)
            except Exception as exc:
                logger.error("MCP workout read failed: %s", type(exc).__name__)
                raise ToolError("Não foi possível consultar o histórico.") from None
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


def register_routes(app: FastAPI, settings: Settings, server: FastMCP) -> None:
    methods = ["GET", "POST", "DELETE"]
    handler = server.session_manager.handle_request
    if settings.effective_mcp_mode == "demo":

        @app.api_route(MCP_PATH, methods=methods, include_in_schema=False)
        async def demo_transport() -> Response:
            return _McpResponse(handler)

        return

    assert settings.mcp_resource_url is not None and settings.mcp_oauth_issuer is not None
    app.router.routes.extend(
        create_protected_resource_routes(
            resource_url=settings.mcp_resource_url,
            authorization_servers=[settings.mcp_oauth_issuer],
            scopes_supported=[READ_SCOPE],
            resource_name=settings.app_name,
        )
    )

    @app.api_route(
        MCP_PATH,
        methods=methods,
        dependencies=[Depends(require_mcp_identity)],
        include_in_schema=False,
    )
    async def authenticated_transport(
        request: Request,
        user: Annotated[User, Depends(current_user)],
        db: Annotated[Session, Depends(get_session)],
    ) -> Response:
        request.state.mcp_load_workouts = partial(_load_workouts, db, user.id)
        return _McpResponse(handler)
