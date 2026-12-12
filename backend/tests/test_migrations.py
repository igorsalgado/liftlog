import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, inspect

DOMAIN_TABLES = {"users", "exercises", "workouts", "sets", "workout_plans"}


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


def test_mcp_upgrade_preserves_existing_user_after_a_partial_attempt(
    db_url: str, alembic_config: Config, engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_URL", db_url)
    command.upgrade(alembic_config, "7b0c5705c549")
    with engine.begin() as db:
        db.exec_driver_sql(
            "INSERT INTO users (id, google_sub, email, created_at) "
            "VALUES ('owner', 'sub-owner', 'owner@example.com', '2026-12-12T00:00:00.000000Z')"
        )
        db.exec_driver_sql("ALTER TABLE users ADD COLUMN mcp_pending_code_hash TEXT")

    command.upgrade(alembic_config, "head")
    with engine.connect() as db:
        row = db.exec_driver_sql(
            "SELECT email, mcp_pending_code_hash, mcp_refresh_token_hash "
            "FROM users WHERE id='owner'"
        ).one()
    assert row == ("owner@example.com", None, None)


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


def test_workout_plans_upgrade_preserves_existing_workouts(
    db_url: str, alembic_config: Config, engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_URL", db_url)
    command.upgrade(alembic_config, "6a92f1ec94c0")
    stamp = "2026-12-12T00:00:00.000000Z"
    with engine.begin() as db:
        db.exec_driver_sql(
            "INSERT INTO users (id, google_sub, email, created_at, mcp_refresh_token_hash) "
            "VALUES ('owner', 'sub-owner', 'owner@example.com', ?, 'legacy-refresh')",
            (stamp,),
        )
        db.exec_driver_sql(
            "INSERT INTO workouts (id, user_id, date, created_at, updated_at, server_updated_at) "
            "VALUES ('day', 'owner', '2026-12-12', ?, ?, ?)",
            (stamp, stamp, stamp),
        )
        db.exec_driver_sql(
            "INSERT INTO exercises (id, user_id, name, name_norm, category, "
            "created_at, updated_at, server_updated_at) "
            "VALUES ('exercise', 'owner', 'Supino', 'supino', 'peito', ?, ?, ?)",
            (stamp, stamp, stamp),
        )
        db.exec_driver_sql(
            "INSERT INTO sets (id, user_id, workout_id, exercise_id, exercise_order, set_number, "
            "reps, weight_kg, created_at, updated_at, server_updated_at) "
            "VALUES ('set', 'owner', 'day', 'exercise', 0, 1, 8, 5500, ?, ?, ?)",
            (stamp, stamp, stamp),
        )
        db.exec_driver_sql("ALTER TABLE users ADD COLUMN mcp_granted_scopes TEXT")
    command.upgrade(alembic_config, "head")
    with engine.connect() as db:
        assert db.exec_driver_sql(
            "SELECT mcp_refresh_token_hash, mcp_granted_scopes FROM users"
        ).one() == ("legacy-refresh", None)
        assert db.exec_driver_sql("SELECT id, completed_at FROM workouts").one() == ("day", None)
        assert db.exec_driver_sql("SELECT reps, weight_kg FROM sets").one() == (8, 5500)
