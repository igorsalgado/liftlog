"""Database engine, session factory and FastAPI session dependency.

The engine is created lazily so the app can be imported without a configured database.
"""

import logging
from collections.abc import Callable, Iterator
from functools import lru_cache
from typing import Any

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.core.telemetry import install_statement_counter

logger = logging.getLogger(__name__)

_NATIVE_PREFIX = "sqlite+libsql://"


def to_sqlalchemy_url(database_url: str) -> str:
    """Convert a Turso/libSQL `DATABASE_URL` into a SQLAlchemy URL (see docs/DEPLOY.md)."""
    url = database_url.strip()
    if url.startswith(_NATIVE_PREFIX):
        return url
    for prefix, secure in (("libsql://", "true"), ("https://", "true"), ("http://", "false")):
        if url.startswith(prefix):
            host = url[len(prefix) :].rstrip("/")
            if not host:
                break
            return f"{_NATIVE_PREFIX}{host}?secure={secure}"
    raise ValueError(
        "Unsupported DATABASE_URL: expected libsql://, https://, http:// or sqlite+libsql://"
    )


def build_connect_args(settings: Settings) -> dict[str, Any]:
    """Driver arguments; the auth token is only sent when configured."""
    token = settings.turso_auth_token.get_secret_value()
    if token:
        return {"auth_token": token}
    return {}


def enable_foreign_keys(dbapi_connection: Any, _record: Any = None) -> None:
    """SQLite only enforces FKs (and ON DELETE CASCADE) with this PRAGMA, per connection."""
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("PRAGMA foreign_keys=ON")
    finally:
        cursor.close()


def create_db_engine(settings: Settings) -> Engine:
    if not settings.database_url.strip():
        raise RuntimeError("DATABASE_URL is not set; configure it (no file-based default).")
    engine = create_engine(
        to_sqlalchemy_url(settings.database_url),
        connect_args=build_connect_args(settings),
        # No pre-ping: the HTTP driver keeps no connection state worth probing, and the probe
        # cost 2 extra round trips per request (B-56). A failed first read is retried instead.
        pool_pre_ping=False,
    )
    event.listen(engine, "connect", enable_foreign_keys)
    install_statement_counter(engine)
    return engine


@lru_cache
def get_engine() -> Engine:
    """Process-wide engine, built on first use. Override in tests."""
    return create_db_engine(get_settings())


class _LazyEngineSession(Session):
    """Session that resolves the engine on first use, not when it is created.

    This keeps engine/config errors inside the route (e.g. health can answer 503).
    """

    def get_bind(self, *args: Any, **kwargs: Any) -> Engine:  # type: ignore[override]
        return get_engine()


def get_session() -> Iterator[Session]:
    """One session per request, always closed at the end."""
    with _LazyEngineSession(expire_on_commit=False) as session:
        yield session


def retry_read[T](session: Session, operation: Callable[[], T]) -> T:
    """Run a read-only `operation`, retrying once if the driver fails (B-56).

    Replaces `pool_pre_ping`: a transient connection failure on the first read of a request
    is retried after a rollback. Never use it around writes. The libSQL driver reports
    connection failures as a bare `ValueError`, not as a DBAPI error, so both are caught.
    """
    try:
        return operation()
    except (DBAPIError, ValueError) as exc:
        logger.warning("Read failed (%s); retrying once", type(exc).__name__)
        session.rollback()
        return operation()
