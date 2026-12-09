"""Per-request database statement counter, `Server-Timing` header and one log line (B-58).

Every statement the driver runs costs network round trips (docs/features/latencia-banco),
so the count is the number to watch. The log line carries only the route template, the
status, counts, durations and the internal user ID: no query string, body or e-mail.
"""

import logging
import time
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any

from sqlalchemy import Engine, event
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

logger = logging.getLogger("app.request")


@dataclass
class RequestStats:
    stmts: int = 0
    db_ms: float = 0.0
    user_id: str | None = None
    sync: str = ""


# The sync routes run in the threadpool with a copy of the context; the copy still points
# at this same mutable object, so counts made in worker threads are seen by the middleware.
_current: ContextVar[RequestStats | None] = ContextVar("request_stats", default=None)


def current_stats() -> RequestStats | None:
    return _current.get()


def set_user_id(user_id: str) -> None:
    stats = _current.get()
    if stats is not None:
        stats.user_id = user_id


def set_sync_stats(pushed: int, pulled: int, has_more: bool) -> None:
    stats = _current.get()
    if stats is not None:
        stats.sync = f" sync_in={pushed} sync_out={pulled} sync_more={int(has_more)}"


def install_statement_counter(engine: Engine) -> None:
    """Count every statement (and its time) on `engine` against the current request."""

    @event.listens_for(engine, "before_cursor_execute")
    def _before(
        _conn: Any, _cursor: Any, _stmt: Any, _params: Any, context: Any, _many: Any
    ) -> None:
        context._liftlog_started = time.perf_counter()

    @event.listens_for(engine, "after_cursor_execute")
    def _after(
        _conn: Any, _cursor: Any, _stmt: Any, _params: Any, context: Any, _many: Any
    ) -> None:
        stats = _current.get()
        if stats is not None:
            stats.stmts += 1
            stats.db_ms += (time.perf_counter() - context._liftlog_started) * 1000


if not logger.handlers and not logging.getLogger().handlers:
    # Serverless/uvicorn leave the root logger unconfigured, which would drop INFO lines.
    logger.addHandler(logging.StreamHandler())
logger.setLevel(logging.INFO)


class RequestStatsMiddleware:
    """Pure ASGI middleware, outermost, so `total` covers the whole request."""

    def __init__(self, app: ASGIApp, *, server_timing: bool) -> None:
        self.app = app
        self._server_timing = server_timing

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        stats = RequestStats()
        token = _current.set(stats)
        started = time.perf_counter()
        status = 500

        async def send_wrapper(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                if self._server_timing:
                    total = (time.perf_counter() - started) * 1000
                    MutableHeaders(scope=message).append(
                        "Server-Timing", f"db;dur={stats.db_ms:.1f}, total;dur={total:.1f}"
                    )
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            _current.reset(token)
            route = scope.get("route")
            logger.info(
                "request method=%s path=%s status=%s db_stmts=%d db_ms=%.1f "
                "total_ms=%.1f user_id=%s%s",
                scope.get("method"),
                getattr(route, "path", "unmatched"),
                status,
                stats.stmts,
                stats.db_ms,
                (time.perf_counter() - started) * 1000,
                stats.user_id or "-",
                stats.sync,
            )
