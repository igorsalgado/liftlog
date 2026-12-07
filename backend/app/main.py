from fastapi import APIRouter, FastAPI

from app.config import Settings, get_settings
from app.routers import health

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

    api = APIRouter(prefix=API_PREFIX)
    api.include_router(health.router)
    app.include_router(api)
    return app


app = create_app()
