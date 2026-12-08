from fastapi import APIRouter, Depends, FastAPI

from app.config import Settings, get_settings
from app.core.csrf import require_csrf_header
from app.core.errors import register_error_handlers
from app.routers import auth, exercises, export, health, me, records, sync, workouts

API_PREFIX = "/api/v1"


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    expose_docs = settings.env != "production"
    app = FastAPI(
        title=settings.app_name,
        version=settings.version,
        docs_url=f"{API_PREFIX}/docs" if expose_docs else None,
        redoc_url=None,
        openapi_url=f"{API_PREFIX}/openapi.json" if expose_docs else None,
    )
    # Routes read settings through this dependency, so tests/instances stay consistent.
    app.dependency_overrides[get_settings] = lambda: settings
    register_error_handlers(app)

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
    api.include_router(records.router)
    api.include_router(export.router)
    app.include_router(api)
    return app


app = create_app()
