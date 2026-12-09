from collections.abc import Callable

import pytest
from sqlalchemy import Engine, event, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.pool import QueuePool

from app import db
from app.config import Settings
from app.db import (
    build_connect_args,
    create_db_engine,
    is_dead_connection_error,
    retry_read,
    to_sqlalchemy_url,
)


@pytest.mark.parametrize(
    ("database_url", "expected"),
    [
        ("libsql://db-user.turso.io", "sqlite+libsql://db-user.turso.io?secure=true"),
        ("http://localhost:8080", "sqlite+libsql://localhost:8080?secure=false"),
        ("http://db:8080", "sqlite+libsql://db:8080?secure=false"),
        ("https://db-user.turso.io", "sqlite+libsql://db-user.turso.io?secure=true"),
        (
            "sqlite+libsql://db-user.turso.io?secure=true",
            "sqlite+libsql://db-user.turso.io?secure=true",
        ),
        ("sqlite+libsql:///tmp/test.db", "sqlite+libsql:///tmp/test.db"),
    ],
)
def test_to_sqlalchemy_url(database_url: str, expected: str) -> None:
    assert to_sqlalchemy_url(database_url) == expected


@pytest.mark.parametrize(
    "database_url", ["", "sqlite:///x.db", "postgresql://h/db", "ftp://h", "http://", "host:8080"]
)
def test_to_sqlalchemy_url_rejects_unsupported(database_url: str) -> None:
    with pytest.raises(ValueError, match="Unsupported DATABASE_URL"):
        to_sqlalchemy_url(database_url)


def test_empty_database_url_fails_clearly(make_settings: Callable[..., Settings]) -> None:
    with pytest.raises(RuntimeError, match="DATABASE_URL is not set"):
        create_db_engine(make_settings(database_url=""))


def test_connect_args_only_with_token(make_settings: Callable[..., Settings]) -> None:
    assert build_connect_args(make_settings(turso_auth_token="")) == {}
    assert build_connect_args(make_settings(turso_auth_token="t")) == {"auth_token": "t"}


def test_engine_executes_on_temp_file(engine) -> None:  # type: ignore[no-untyped-def]
    with engine.connect() as connection:
        assert connection.execute(text("SELECT 1")).scalar() == 1


def test_engine_has_no_pre_ping(engine) -> None:  # type: ignore[no-untyped-def]
    # B-56: the probe cost 2 extra round trips per request over the HTTP driver.
    assert engine.pool._pre_ping is False


class _FlakySession:
    def __init__(self) -> None:
        self.rollbacks = 0

    def rollback(self) -> None:
        self.rollbacks += 1


def _flaky(failures: int, error: Exception) -> tuple[Callable[[], str], list[int]]:
    calls: list[int] = []

    def operation() -> str:
        calls.append(1)
        if len(calls) <= failures:
            raise error
        return "ok"

    return operation, calls


@pytest.mark.parametrize(
    "error", [ValueError("Hrana: connection refused"), DBAPIError("s", {}, OSError())]
)
def test_retry_read_retries_once_after_a_driver_failure(error: Exception) -> None:
    session = _FlakySession()
    operation, calls = _flaky(1, error)
    assert retry_read(session, operation) == "ok"  # type: ignore[arg-type]
    assert len(calls) == 2
    assert session.rollbacks == 1


def test_retry_read_gives_up_after_the_second_failure() -> None:
    session = _FlakySession()
    operation, calls = _flaky(5, ValueError("down"))
    with pytest.raises(ValueError, match="down"):
        retry_read(session, operation)  # type: ignore[arg-type]
    assert len(calls) == 2


def test_retry_read_does_not_retry_other_errors() -> None:
    session = _FlakySession()
    operation, calls = _flaky(5, RuntimeError("bug"))
    with pytest.raises(RuntimeError):
        retry_read(session, operation)  # type: ignore[arg-type]
    assert len(calls) == 1
    assert session.rollbacks == 0


# --- Connection recovery (concurrent sync took the API down until restart) ---


def test_remote_engine_uses_a_thread_safe_queue_pool(
    make_settings: Callable[..., Settings],
) -> None:
    # The sqlite dialect would pick SingletonThreadPool for a non-file URL: max 5 connections,
    # closing ones other threads still use. Building the engine opens no connection.
    engine = create_db_engine(make_settings(database_url="http://db:8080"))
    assert isinstance(engine.pool, QueuePool)


@pytest.mark.parametrize(
    "message",
    [
        'Hrana: `api error: `status=400 Bad Request, body={"message":"The stream has expired '
        'due to inactivity","code":"STREAM_EXPIRED"}``',
        'Hrana: `stream error: `Error { message: "Transaction timed out", '
        'code: "TRANSACTION_TIMEOUT" }``',
        "Hrana: `http error: connection reset by peer`",
    ],
)
def test_libsql_stream_failures_count_as_dead_connections(message: str) -> None:
    assert is_dead_connection_error(ValueError(message))


@pytest.mark.parametrize(
    "error", [ValueError("UNIQUE constraint failed: sets.id"), RuntimeError("bug")]
)
def test_ordinary_errors_keep_the_connection(error: Exception) -> None:
    assert not is_dead_connection_error(error)


def _count_connects(engine: Engine) -> list[int]:
    connects: list[int] = []
    event.listen(engine, "connect", lambda *_: connects.append(1))
    return connects


def test_a_dead_libsql_connection_is_replaced_not_reused(engine: Engine) -> None:
    connects = _count_connects(engine)
    failures = ['Hrana: `api error: `{"code":"STREAM_EXPIRED"}``']

    def fail_once(*_: object) -> None:
        if failures:
            raise ValueError(failures.pop())

    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))
        event.listen(engine, "before_cursor_execute", fail_once)
        with pytest.raises(ValueError, match="STREAM_EXPIRED"):
            connection.execute(text("SELECT 1"))
        assert connection.invalidated

    with engine.connect() as connection:
        assert connection.execute(text("SELECT 1")).scalar() == 1
    assert len(connects) == 2  # the broken connection was thrown away


def test_an_idle_connection_is_replaced_at_checkout(
    engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    connects = _count_connects(engine)
    for _ in range(2):
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    assert len(connects) == 1  # reused while fresh

    monkeypatch.setattr(db, "MAX_IDLE_SECONDS", -1.0)
    with engine.connect() as connection:
        assert connection.execute(text("SELECT 1")).scalar() == 1
    assert len(connects) == 2  # the server would have expired its stream
