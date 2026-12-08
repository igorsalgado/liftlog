from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine

from app.config import Settings
from app.db import create_db_engine, get_engine
from app.main import create_app


def test_health_ok(client: TestClient) -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "db": "ok", "version": "test"}


def test_health_db_error_returns_503_without_leaking(
    make_client: Callable[[Engine], TestClient],
) -> None:
    broken = create_engine("sqlite+libsql:///nonexistent-dir-xyz/secret-path/db.sqlite")
    response = make_client(broken).get("/api/v1/health")
    assert response.status_code == 503
    assert response.json() == {"status": "error", "db": "error", "version": "test"}
    assert "secret-path" not in response.text


def test_health_unconfigured_database_returns_503(
    make_settings: Callable[..., Settings], monkeypatch: pytest.MonkeyPatch
) -> None:
    # The default engine reads get_settings() directly, so clear the env var as well.
    monkeypatch.setenv("DATABASE_URL", "")
    get_engine.cache_clear()
    client = TestClient(create_app(make_settings(database_url="", version="x")))
    response = client.get("/api/v1/health")
    assert response.status_code == 503
    assert response.json()["db"] == "error"


@pytest.mark.integration
def test_health_ok_against_libsql_server(
    libsql_server_url: str,
    make_settings: Callable[..., Settings],
    make_client: Callable[[Engine], TestClient],
) -> None:
    engine = create_db_engine(make_settings(database_url=libsql_server_url))
    try:
        response = make_client(engine).get("/api/v1/health")
    finally:
        engine.dispose()
    assert response.status_code == 200
    assert response.json()["db"] == "ok"


def test_docs_enabled_outside_production(make_settings: Callable[..., Settings]) -> None:
    client = TestClient(create_app(make_settings(env="development")))
    assert client.get("/api/v1/docs").status_code == 200
    assert client.get("/api/v1/openapi.json").status_code == 200


def test_docs_disabled_in_production(make_settings: Callable[..., Settings]) -> None:
    client = TestClient(
        create_app(
            make_settings(env="production", jwt_secret="p" * 40, google_client_id="client-id")
        )
    )
    assert client.get("/api/v1/docs").status_code == 404
    assert client.get("/api/v1/openapi.json").status_code == 404
    assert client.get("/api/v1/redoc").status_code == 404
