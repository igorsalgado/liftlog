import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, inspect

DOMAIN_TABLES = {"users", "exercises", "workouts", "sets"}


def test_upgrade_head_on_temp_file_db(
    db_url: str, alembic_config: Config, engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_URL", db_url)
    command.upgrade(alembic_config, "head")
    assert set(inspect(engine).get_table_names()) >= DOMAIN_TABLES


def test_upgrade_downgrade_upgrade_on_temp_file_db(
    db_url: str, alembic_config: Config, engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_URL", db_url)
    command.upgrade(alembic_config, "head")
    command.downgrade(alembic_config, "base")
    assert not DOMAIN_TABLES & set(inspect(engine).get_table_names())
    command.upgrade(alembic_config, "head")
    assert set(inspect(engine).get_table_names()) >= DOMAIN_TABLES


def test_models_match_migration(
    db_url: str, alembic_config: Config, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_URL", db_url)
    command.upgrade(alembic_config, "head")
    command.check(alembic_config)


@pytest.mark.integration
def test_upgrade_head_against_libsql_server(
    libsql_server_url: str, alembic_config: Config, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_URL", libsql_server_url)
    command.upgrade(alembic_config, "head")
    command.check(alembic_config)


@pytest.mark.integration
def test_round_trip_against_libsql_server(
    server_engine: Engine,
    libsql_server_url: str,
    alembic_config: Config,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Destructive: the server has a single database, so refuse to run if it holds data."""
    monkeypatch.setenv("DATABASE_URL", libsql_server_url)
    command.upgrade(alembic_config, "head")
    with server_engine.connect() as connection:
        rows = connection.exec_driver_sql("SELECT COUNT(*) FROM users").scalar()
    if rows:
        pytest.fail("db has users; refusing to downgrade the shared dev database")
    try:
        command.downgrade(alembic_config, "base")
        assert not DOMAIN_TABLES & set(inspect(server_engine).get_table_names())
    finally:
        command.upgrade(alembic_config, "head")
    assert set(inspect(server_engine).get_table_names()) >= DOMAIN_TABLES
