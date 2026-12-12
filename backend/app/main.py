import time
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI

from app.auth.mcp import McpOAuth
from app.config import Settings, get_settings
from app.core.csrf import require_csrf_header
from app.core.errors import register_error_handlers
from app.core.rate_limit import SlidingWindowLimiter
from app.core.security_headers import SecurityHeadersMiddleware
from app.core.telemetry import RequestStatsMiddleware
from app.routers import (
    auth,
    exercises,
    export,
    health,
    mcp,
    mcp_consent,
    me,
    records,
    sync,
    workout_plans,
    workouts,
)

API_PREFIX = "/api/v1"
DOCS_PATH = f"{API_PREFIX}/docs"


def create_app(
    settings: Settings | None = None, *, clock: Callable[[], float] = time.monotonic
) -> FastAPI:
    """`clock` feeds the rate limiter (monotonic seconds); tests inject a fake one."""
    settings = settings or get_settings()
    expose_docs = settings.env != "production"
    resource_url = settings.effective_mcp_url
    mcp_server = mcp.create_server(settings, resource_url) if resource_url else None
    oauth = McpOAuth(settings, resource_url) if resource_url else None

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        if mcp_server is None:
            yield
        else:
            async with mcp_server.run():
                yield

    app = FastAPI(
        title=settings.app_name,
        version=settings.version,
        docs_url=DOCS_PATH if expose_docs else None,
        redoc_url=None,
        openapi_url=f"{API_PREFIX}/openapi.json" if expose_docs else None,
        lifespan=lifespan,
    )
    # Routes read settings through this dependency, so tests/instances stay consistent.
    app.dependency_overrides[get_settings] = lambda: settings
    # One limiter per app instance, i.e. per process (ADR-11); `write_user` reads it from here.
    app.state.rate_limiter = SlidingWindowLimiter(settings.rate_limit_per_minute, clock=clock)
    register_error_handlers(app)
    app.add_middleware(
        SecurityHeadersMiddleware,
        hsts=settings.env != "development",
        # Swagger UI (non-production only) loads its assets from a CDN and runs inline
        # scripts, which the API's `default-src 'none'` would block.
        csp_exempt_prefixes=(DOCS_PATH,) if expose_docs else (),
    )
    # Added last = outermost: `total` and the statement counter cover everything else.
    app.add_middleware(
        RequestStatsMiddleware,
        server_timing=settings.env != "production" or settings.server_timing,
    )

    # CSRF header is enforced here for every router, so no route has to remember it.
    api = APIRouter(prefix=API_PREFIX, dependencies=[Depends(require_csrf_header)])
    api.include_router(health.router)
    api.include_router(auth.router)
    if settings.dev_login_enabled:
        api.include_router(auth.dev_router)
    api.include_router(me.router)
    api.include_router(sync.router)
    api.include_router(exercises.router)
    api.include_router(workouts.router)
    api.include_router(workout_plans.router)
    api.include_router(records.router)
    api.include_router(export.router)
    if oauth is not None:
        app.state.mcp_oauth = oauth
        api.include_router(mcp_consent.create_router(oauth))
    app.include_router(api)
    if mcp_server is not None and oauth is not None:
        mcp.register_routes(app, settings, mcp_server, oauth)
    return app


app = create_app()
