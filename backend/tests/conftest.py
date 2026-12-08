"""Shared fixtures: temporary file-based libSQL database, settings and API client."""

import os
import time
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session, sessionmaker

from app.auth.deps import get_google_verifier
from app.auth.google import GoogleIdentity
from app.config import Settings, get_settings
from app.core.errors import ApiError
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


SERVER_WAIT_SECONDS = 15


@pytest.fixture(scope="session")
def _libsql_server_ready() -> None:
    """Wait until the integration server answers `SELECT 1` (it has no healthcheck)."""
    url = os.environ.get("TEST_LIBSQL_URL")
    if not url:
        return
    deadline = time.monotonic() + SERVER_WAIT_SECONDS
    last_error: Exception | None = None
    while time.monotonic() < deadline:
        engine = create_db_engine(Settings(_env_file=None, database_url=url))
        try:
            with engine.connect() as connection:
                connection.execute(text("SELECT 1"))
            return
        except Exception as exc:
            last_error = exc
            time.sleep(0.5)
        finally:
            engine.dispose()
    pytest.fail(
        f"libSQL server at {url} did not answer SELECT 1 "
        f"within {SERVER_WAIT_SECONDS}s: {last_error!r}",
        pytrace=False,
    )


@pytest.fixture
def libsql_server_url(_libsql_server_ready: None) -> str:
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


TEST_JWT_SECRET = "test-secret-" + "x" * 40
TEST_CLIENT_ID = "test-client-id.apps.googleusercontent.com"
CSRF_HEADERS = {"X-Requested-With": "treino"}


@pytest.fixture
def settings(db_url: str, make_settings: Callable[..., Settings]) -> Settings:
    # Explicit values keep tests independent of the container's environment variables.
    return make_settings(
        database_url=db_url,
        version="test",
        env="development",
        jwt_secret=TEST_JWT_SECRET,
        google_client_id=TEST_CLIENT_ID,
        dev_login_enabled=False,
        allowed_emails=[],
    )


@pytest.fixture
def engine(settings: Settings) -> Iterator[Engine]:
    engine = create_db_engine(settings)
    yield engine
    engine.dispose()


class FakeGoogle:
    """Stands in for `verify_google_token`: maps credentials to identities, never calls Google."""

    def __init__(self) -> None:
        self._identities: dict[str, GoogleIdentity] = {}

    def add(
        self,
        credential: str,
        *,
        sub: str = "sub-1",
        email: str = "ana@example.com",
        name: str | None = "Ana",
        picture: str | None = "https://img.example/ana.png",
        email_verified: bool = True,
    ) -> str:
        self._identities[credential] = GoogleIdentity(sub, email, name, picture, email_verified)
        return credential

    def __call__(self, credential: str) -> GoogleIdentity:
        identity = self._identities.get(credential)
        if identity is None or not identity.email_verified:
            raise ApiError(401, "invalid_google_token", "Token inválido.")
        return identity


@pytest.fixture
def fake_google() -> FakeGoogle:
    return FakeGoogle()


@pytest.fixture
def make_client(settings: Settings, fake_google: FakeGoogle) -> Callable[..., TestClient]:
    """Build an API client on `engine`; pass `settings` to use a variant, `csrf=False` to omit
    the `X-Requested-With` header. Each call has its own cookie jar."""

    def factory(engine: Engine, settings: Settings = settings, *, csrf: bool = False) -> TestClient:
        app = create_app(settings)
        factory_ = sessionmaker(bind=engine, expire_on_commit=False)

        def override_session() -> Iterator[Session]:
            with factory_() as session:
                yield session

        app.dependency_overrides[get_session] = override_session
        app.dependency_overrides[get_google_verifier] = lambda: fake_google
        return TestClient(app, headers=CSRF_HEADERS if csrf else None)

    return factory


@pytest.fixture
def client(engine: Engine, make_client: Callable[..., TestClient]) -> TestClient:
    return make_client(engine)


@pytest.fixture
def api(migrated_engine: Engine, make_client: Callable[..., TestClient]) -> TestClient:
    """Client on a migrated database, sending the CSRF header by default."""
    return make_client(migrated_engine, csrf=True)


@pytest.fixture
def alembic_config() -> Config:
    backend_dir = Path(__file__).resolve().parents[1]
    config = Config(str(backend_dir / "alembic.ini"))
    config.set_main_option("script_location", str(backend_dir / "alembic"))
    return config


@pytest.fixture
def migrated_engine(
    engine: Engine, db_url: str, alembic_config: Config, monkeypatch: pytest.MonkeyPatch
) -> Engine:
    """Engine on a throwaway file database with `alembic upgrade head` applied."""
    monkeypatch.setenv("DATABASE_URL", db_url)
    command.upgrade(alembic_config, "head")
    return engine


@pytest.fixture
def server_engine(
    libsql_server_url: str, make_settings: Callable[..., Settings]
) -> Iterator[Engine]:
    """Engine on the libSQL server (integration). The schema must be at head."""
    engine = create_db_engine(make_settings(database_url=libsql_server_url))
    yield engine
    engine.dispose()
