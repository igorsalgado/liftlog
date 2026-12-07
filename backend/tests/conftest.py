"""Shared fixtures: temporary file-based libSQL database, settings and API client."""

import os
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings, get_settings
from app.db import create_db_engine, get_session
from app.main import create_app


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    """Skip `integration` tests unless TEST_LIBSQL_URL points at a libSQL server."""
    if os.environ.get("TEST_LIBSQL_URL"):
        return
    skip = pytest.mark.skip(reason="TEST_LIBSQL_URL not set")
    for item in items:
        if "integration" in item.keywords:
            item.add_marker(skip)


@pytest.fixture(autouse=True)
def _clean_settings_cache() -> Iterator[None]:
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture
def libsql_server_url() -> str:
    return os.environ["TEST_LIBSQL_URL"]


@pytest.fixture
def db_url(tmp_path: Path) -> str:
    """URL of a throwaway file database (absolute POSIX path -> four slashes in total)."""
    return f"sqlite+libsql:///{tmp_path / 'test.db'}"


@pytest.fixture
def make_settings() -> Callable[..., Settings]:
    def factory(**overrides: object) -> Settings:
        return Settings(_env_file=None, **overrides)

    return factory


@pytest.fixture
def settings(db_url: str, make_settings: Callable[..., Settings]) -> Settings:
    return make_settings(database_url=db_url, version="test")


@pytest.fixture
def engine(settings: Settings) -> Iterator[Engine]:
    engine = create_db_engine(settings)
    yield engine
    engine.dispose()


@pytest.fixture
def make_client(settings: Settings) -> Callable[[Engine], TestClient]:
    def factory(engine: Engine) -> TestClient:
        app = create_app(settings)
        factory_ = sessionmaker(bind=engine, expire_on_commit=False)

        def override_session() -> Iterator[Session]:
            with factory_() as session:
                yield session

        app.dependency_overrides[get_session] = override_session
        return TestClient(app)

    return factory


@pytest.fixture
def client(engine: Engine, make_client: Callable[[Engine], TestClient]) -> TestClient:
    return make_client(engine)
