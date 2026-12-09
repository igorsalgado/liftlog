import logging
from typing import Annotated

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.db import get_session, retry_read

logger = logging.getLogger(__name__)

router = APIRouter(tags=["health"])


@router.get("/health")
def health(
    settings: Annotated[Settings, Depends(get_settings)],
    session: Annotated[Session, Depends(get_session)],
) -> JSONResponse:
    try:
        retry_read(session, lambda: session.execute(text("SELECT 1")))
    except Exception as exc:
        # Log only the exception type: driver messages may embed connection details.
        logger.error("Health check failed: database unreachable (%s)", type(exc).__name__)
        return JSONResponse(
            status_code=503,
            content={"status": "error", "db": "error", "version": settings.version},
        )
    return JSONResponse(content={"status": "ok", "db": "ok", "version": settings.version})
