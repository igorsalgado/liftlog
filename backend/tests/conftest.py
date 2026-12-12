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


def _settings_env_names() -> set[str]:
    """Every environment variable `Settings` reads (field names and validation aliases)."""
    names: set[str] = set()
    for name, field in Settings.model_fields.items():
        names.add(name.upper())
        alias = field.validation_alias
        choices = getattr(alias, "choices", [alias] if isinstance(alias, str) else [])
        names.update(str(choice).upper() for choice in choices)
    return names


@pytest.fixture(autouse=True)
def _isolate_from_container_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Compose injects the developer's `.env` into the container; tests must not see it.

    Without this, e.g. `DEV_LOGIN_ENABLED=true` in a local `.env` breaks the production
    config tests. Only `TEST_LIBSQL_URL` (not a Settings field) survives.
    """
    for name in _settings_env_names():
        monkeypatch.delenv(name, raising=False)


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
        # Far above what any test does; rate-limit tests lower it explicitly.
        rate_limit_per_minute=100_000,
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


class FakeClock:
    """Manual monotonic clock for the rate limiter: time only moves when a test says so."""

    def __init__(self) -> None:
        self.now = 1_000.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


@pytest.fixture
def fake_clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def make_client(
    settings: Settings, fake_google: FakeGoogle, fake_clock: FakeClock
) -> Callable[..., TestClient]:
    """Build an API client on `engine`; pass `settings` to use a variant, `csrf=False` to omit
    the `X-Requested-With` header. Each call has its own cookie jar."""

    def factory(engine: Engine, settings: Settings = settings, *, csrf: bool = False) -> TestClient:
        # A new app means a new limiter: nothing carries over between clients or tests.
        app = create_app(settings, clock=fake_clock)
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
def mcp_api(
    migrated_engine: Engine,
    make_client: Callable[..., TestClient],
    settings: Settings,
) -> Iterator[TestClient]:
    config = settings.model_dump() | {
        "mcp_mode": "oauth",
        "mcp_resource_url": "https://testserver/api/v1/mcp",
        "mcp_oauth_issuer": "https://auth.example.com",
        "mcp_introspection_url": "https://auth.example.com/oauth/introspect",
        "mcp_introspection_client_id": "test-resource",
        "mcp_introspection_client_secret": "test-secret",
    }
    with make_client(migrated_engine, Settings(_env_file=None, **config)) as client:
        yield client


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
    libsql_server_url: str,
    make_settings: Callable[..., Settings],
    alembic_config: Config,
    monkeypatch: pytest.MonkeyPatch,
) -> Iterator[Engine]:
    """Engine on the libSQL server (integration), with the schema brought to head first.

    Upgrading here (idempotent) keeps integration tests independent of execution order: a
    fresh `db-test` has no tables until some test migrates it.
    """
    monkeypatch.setenv("DATABASE_URL", libsql_server_url)
    command.upgrade(alembic_config, "head")
    engine = create_db_engine(make_settings(database_url=libsql_server_url))
    yield engine
    engine.dispose()
