import datetime as dt
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from decimal import Decimal

import pytest
from sqlalchemy import Engine, delete, func, select, text
from sqlalchemy.exc import StatementError
from sqlalchemy.orm import Session

from app.core.categories import CATEGORIES
from app.core.ids import exercise_id, workout_id
from app.models import Exercise, User, Workout, WorkoutSet

# libsql_experimental raises a bare ValueError for constraint violations (it does not map
# them to the DB-API IntegrityError), so SQLAlchemy lets it through unwrapped.
DriverConstraintError = ValueError

NOW = dt.datetime(2026, 12, 7, 12, 30, 45, 123456, tzinfo=dt.UTC)


def make_user(**overrides: object) -> User:
    user_id = str(uuid.uuid4())
    values: dict[str, object] = {
        "id": user_id,
        "google_sub": f"sub-{user_id}",
        "email": f"{user_id}@example.com",
    }
    values.update(overrides)
    return User(**values)


def make_exercise(user: User, name: str = "Supino reto", **overrides: object) -> Exercise:
    values: dict[str, object] = {
        "id": exercise_id(user.id, name),
        "user_id": user.id,
        "name": name,
        "name_norm": name.lower(),
        "category": "peito",
        "updated_at": NOW,
        "server_updated_at": NOW,
    }
    values.update(overrides)
    return Exercise(**values)


def make_workout(user: User, date: dt.date = dt.date(2026, 12, 7), **overrides: object) -> Workout:
    values: dict[str, object] = {
        "id": workout_id(user.id, date),
        "user_id": user.id,
        "date": date,
        "updated_at": NOW,
        "server_updated_at": NOW,
    }
    values.update(overrides)
    return Workout(**values)


def make_set(user: User, workout: Workout, exercise: Exercise, **overrides: object) -> WorkoutSet:
    values: dict[str, object] = {
        "id": str(uuid.uuid4()),
        "user_id": user.id,
        "workout_id": workout.id,
        "exercise_id": exercise.id,
        "exercise_order": 0,
        "set_number": 1,
        "reps": 8,
        "weight_kg": Decimal("50.25"),
        "updated_at": NOW,
        "server_updated_at": NOW,
    }
    values.update(overrides)
    return WorkoutSet(**values)


def seed(session: Session) -> tuple[User, Exercise, Workout, WorkoutSet]:
    user = make_user()
    session.add(user)
    session.flush()
    exercise = make_exercise(user)
    workout = make_workout(user)
    session.add_all([exercise, workout])
    session.flush()
    row = make_set(user, workout, exercise)
    session.add(row)
    session.flush()
    return user, exercise, workout, row


def count(session: Session, model: type) -> int:
    return session.scalar(select(func.count()).select_from(model)) or 0


@contextmanager
def rolled_back(engine: Engine) -> Iterator[Session]:
    with Session(engine, expire_on_commit=False) as session:
        yield session
        session.rollback()


def test_foreign_keys_pragma_is_on(migrated_engine: Engine) -> None:
    with migrated_engine.connect() as connection:
        assert connection.execute(text("PRAGMA foreign_keys")).scalar() == 1


def test_insert_and_read_back(migrated_engine: Engine) -> None:
    with Session(migrated_engine) as session:
        user, exercise, workout, row = seed(session)
        session.commit()
        ids = (user.id, exercise.id, workout.id, row.id)

    with Session(migrated_engine) as session:
        assert session.get(User, ids[0]) is not None
        assert session.get(Exercise, ids[1]).name == "Supino reto"  # type: ignore[union-attr]
        assert session.get(Workout, ids[2]).date == dt.date(2026, 12, 7)  # type: ignore[union-attr]
        loaded = session.get(WorkoutSet, ids[3])
        assert loaded is not None
        assert (loaded.reps, loaded.set_number, loaded.exercise_order) == (8, 1, 0)
        assert loaded.deleted_at is None


def test_created_at_defaults_to_now_in_utc(migrated_engine: Engine) -> None:
    before = dt.datetime.now(dt.UTC)
    with Session(migrated_engine) as session:
        user = make_user()
        session.add(user)
        session.commit()
        session.expire_all()
        created = session.get(User, user.id).created_at  # type: ignore[union-attr]
    assert created.tzinfo is not None
    assert created.utcoffset() == dt.timedelta(0)
    assert before <= created <= dt.datetime.now(dt.UTC)


@pytest.mark.parametrize("category", ["braco", "pernas", "core", "bíceps", "", "PEITO"])
def test_check_rejects_invalid_category(migrated_engine: Engine, category: str) -> None:
    with rolled_back(migrated_engine) as session:
        user = make_user()
        session.add(user)
        session.flush()
        session.add(make_exercise(user, category=category))
        with pytest.raises(DriverConstraintError, match="ck_exercises_category"):
            session.flush()


@pytest.mark.parametrize("category", CATEGORIES)
def test_check_accepts_valid_categories(migrated_engine: Engine, category: str) -> None:
    with rolled_back(migrated_engine) as session:
        user = make_user()
        session.add(user)
        session.flush()
        session.add(make_exercise(user, category=category))
        session.flush()


@pytest.mark.parametrize("reps", [0, 1000, -1])
def test_check_rejects_invalid_reps(migrated_engine: Engine, reps: int) -> None:
    with rolled_back(migrated_engine) as session:
        user, exercise, workout, _ = seed(session)
        session.add(make_set(user, workout, exercise, reps=reps, set_number=2))
        with pytest.raises(DriverConstraintError, match="ck_sets_reps_range"):
            session.flush()


@pytest.mark.parametrize("reps", [1, 999])
def test_check_accepts_reps_bounds(migrated_engine: Engine, reps: int) -> None:
    with rolled_back(migrated_engine) as session:
        user, exercise, workout, _ = seed(session)
        session.add(make_set(user, workout, exercise, reps=reps, set_number=2))
        session.flush()


@pytest.mark.parametrize(
    "weight", [Decimal("-0.01"), Decimal("-1"), Decimal(1000), Decimal("1000.00")]
)
def test_check_rejects_invalid_weight(migrated_engine: Engine, weight: Decimal) -> None:
    with rolled_back(migrated_engine) as session:
        user, exercise, workout, _ = seed(session)
        session.add(make_set(user, workout, exercise, weight_kg=weight, set_number=2))
        with pytest.raises(DriverConstraintError, match="ck_sets_weight_kg_range"):
            session.flush()


@pytest.mark.parametrize("weight", [Decimal(0), Decimal("999.99")])
def test_check_accepts_weight_bounds(migrated_engine: Engine, weight: Decimal) -> None:
    with rolled_back(migrated_engine) as session:
        user, exercise, workout, _ = seed(session)
        session.add(make_set(user, workout, exercise, weight_kg=weight, set_number=2))
        session.flush()


def test_unique_exercise_name_per_user(migrated_engine: Engine) -> None:
    with rolled_back(migrated_engine) as session:
        user = make_user()
        session.add(user)
        session.flush()
        session.add(make_exercise(user, "Supino reto", name_norm="supino reto"))
        session.flush()
        session.add(
            make_exercise(user, "Supino Reto", id=str(uuid.uuid4()), name_norm="supino reto")
        )
        with pytest.raises(DriverConstraintError, match="name_norm"):
            session.flush()


def test_same_exercise_name_allowed_for_other_user(migrated_engine: Engine) -> None:
    with rolled_back(migrated_engine) as session:
        first, second = make_user(), make_user()
        session.add_all([first, second])
        session.flush()
        session.add_all(
            [
                make_exercise(first, name_norm="supino reto"),
                make_exercise(second, name_norm="supino reto"),
            ]
        )
        session.flush()
        assert count(session, Exercise) == 2


def test_unique_workout_date_per_user(migrated_engine: Engine) -> None:
    with rolled_back(migrated_engine) as session:
        first, second = make_user(), make_user()
        session.add_all([first, second])
        session.flush()
        session.add(make_workout(first))
        session.add(make_workout(second))
        session.flush()
        session.add(make_workout(first, id=str(uuid.uuid4())))
        with pytest.raises(DriverConstraintError, match="date"):
            session.flush()


def test_unique_google_sub(migrated_engine: Engine) -> None:
    with rolled_back(migrated_engine) as session:
        session.add(make_user(google_sub="same"))
        session.flush()
        session.add(make_user(google_sub="same"))
        with pytest.raises(DriverConstraintError, match="google_sub"):
            session.flush()


def test_foreign_key_is_enforced(migrated_engine: Engine) -> None:
    with rolled_back(migrated_engine) as session:
        user, exercise, workout, _ = seed(session)
        session.add(make_set(user, workout, exercise, workout_id=str(uuid.uuid4()), set_number=2))
        with pytest.raises(DriverConstraintError, match="FOREIGN KEY"):
            session.flush()


def test_deleting_user_cascades(migrated_engine: Engine) -> None:
    with Session(migrated_engine) as session:
        user, *_ = seed(session)
        other, *_ = seed(session)
        session.commit()
        user_id, other_id = user.id, other.id

    with Session(migrated_engine) as session:
        # Core DELETE: the cascade must come from the database, not from the ORM.
        session.execute(delete(User).where(User.id == user_id))
        session.commit()

    with Session(migrated_engine) as session:
        for model in (User, Exercise, Workout, WorkoutSet):
            assert count(session, model) == 1
            assert session.scalar(select(model.user_id if model is not User else model.id)) == (
                other_id
            )


def test_deleting_workout_cascades_to_sets_only(migrated_engine: Engine) -> None:
    with Session(migrated_engine) as session:
        _, _, workout, _ = seed(session)
        session.commit()
        session.execute(delete(Workout).where(Workout.id == workout.id))
        session.commit()
        assert count(session, WorkoutSet) == 0
        assert count(session, Exercise) == 1


def test_exercise_with_sets_cannot_be_deleted(migrated_engine: Engine) -> None:
    with rolled_back(migrated_engine) as session:
        _, exercise, _, _ = seed(session)
        with pytest.raises(DriverConstraintError, match="FOREIGN KEY"):
            session.execute(delete(Exercise).where(Exercise.id == exercise.id))


def test_timestamps_round_trip_aware_utc_with_microseconds(migrated_engine: Engine) -> None:
    with Session(migrated_engine) as session:
        user, _, workout, _ = seed(session)
        workout.deleted_at = NOW
        session.commit()
        wid = workout.id

    with Session(migrated_engine) as session:
        loaded = session.get(Workout, wid)
        assert loaded is not None
        for value in (loaded.updated_at, loaded.server_updated_at, loaded.deleted_at):
            assert value == NOW
            assert value.tzinfo is not None
            assert value.utcoffset() == dt.timedelta(0)
            assert value.microsecond == 123456


def test_timestamp_with_offset_is_stored_as_utc(migrated_engine: Engine) -> None:
    local = dt.datetime(2026, 12, 7, 9, 30, tzinfo=dt.timezone(dt.timedelta(hours=-3)))
    with Session(migrated_engine) as session:
        user = make_user(last_login_at=local)
        session.add(user)
        session.commit()
        uid = user.id

    with migrated_engine.connect() as connection:
        raw = connection.execute(
            text("SELECT last_login_at FROM users WHERE id = :id"), {"id": uid}
        ).scalar()
    assert raw == "2026-12-07T12:30:00.000000Z"


def test_naive_datetime_is_rejected(migrated_engine: Engine) -> None:
    with rolled_back(migrated_engine) as session:
        session.add(make_user(last_login_at=dt.datetime(2026, 12, 7, 12, 0)))
        with pytest.raises(StatementError, match="timezone-aware"):
            session.flush()


def test_text_order_matches_chronological_order(migrated_engine: Engine) -> None:
    moments = [
        dt.datetime(2026, 12, 7, 12, 0, 0, tzinfo=dt.UTC),
        dt.datetime(2026, 12, 7, 12, 0, 0, 1, tzinfo=dt.UTC),
        dt.datetime(2026, 12, 7, 12, 0, 0, 999999, tzinfo=dt.UTC),
        dt.datetime(2026, 12, 7, 12, 0, 1, tzinfo=dt.UTC),
        dt.datetime(2027, 1, 1, tzinfo=dt.UTC),
    ]
    with Session(migrated_engine) as session:
        user = make_user()
        session.add(user)
        session.flush()
        for index, moment in enumerate(reversed(moments)):
            day = dt.date(2026, 1, 1) + dt.timedelta(days=index)
            session.add(make_workout(user, day, server_updated_at=moment))
        session.commit()

        ordered = session.scalars(
            select(Workout.server_updated_at).order_by(Workout.server_updated_at)
        )
        assert list(ordered) == moments

        cursor = moments[1]
        newer = session.scalars(
            select(Workout.server_updated_at).where(Workout.server_updated_at > cursor)
        )
        assert sorted(newer) == moments[2:]


@pytest.mark.parametrize(
    ("given", "expected"),
    [
        (Decimal("50"), Decimal("50.00")),
        (50, Decimal("50.00")),
        ("42.5", Decimal("42.50")),
        (Decimal("50.255"), Decimal("50.26")),
        (Decimal("50.254"), Decimal("50.25")),
        (Decimal("999.99"), Decimal("999.99")),
        (Decimal(0), Decimal("0.00")),
    ],
)
def test_weight_round_trips_as_decimal_with_two_places(
    migrated_engine: Engine, given: object, expected: Decimal
) -> None:
    with Session(migrated_engine) as session:
        user, exercise, workout, _ = seed(session)
        row = make_set(user, workout, exercise, weight_kg=given, set_number=2)
        session.add(row)
        session.commit()
        row_id = row.id

    with Session(migrated_engine) as session:
        loaded = session.get(WorkoutSet, row_id)
        assert loaded is not None
        assert isinstance(loaded.weight_kg, Decimal)
        assert loaded.weight_kg == expected
        assert loaded.weight_kg.as_tuple().exponent == -2


def test_weight_rejects_float(migrated_engine: Engine) -> None:
    with rolled_back(migrated_engine) as session:
        user, exercise, workout, _ = seed(session)
        session.add(make_set(user, workout, exercise, weight_kg=50.25, set_number=2))
        with pytest.raises(StatementError, match="float"):
            session.flush()


def test_weight_orders_numerically_for_rp_query(migrated_engine: Engine) -> None:
    with Session(migrated_engine) as session:
        user, exercise, workout, _ = seed(session)
        for number, weight in enumerate(["9.50", "100", "42.25"], start=2):
            session.add(
                make_set(user, workout, exercise, weight_kg=Decimal(weight), set_number=number)
            )
        session.commit()
        top = session.scalar(select(WorkoutSet.weight_kg).order_by(WorkoutSet.weight_kg.desc()))
        assert top == Decimal("100.00")


@pytest.mark.integration
def test_server_foreign_keys_and_cascade(server_engine: Engine) -> None:
    """The cascade behind DELETE /me (B-12) must work on the real libsql-server."""
    with Session(server_engine, expire_on_commit=False) as session:
        user, exercise, workout, row = seed(session)
        session.commit()
        user_id = user.id

    try:
        with Session(server_engine, expire_on_commit=False) as session:
            assert session.execute(text("PRAGMA foreign_keys")).scalar() == 1
            session.add(
                make_set(user, workout, exercise, workout_id=str(uuid.uuid4()), set_number=2)
            )
            with pytest.raises(DriverConstraintError, match="FOREIGN KEY"):
                session.flush()
            session.rollback()

            session.execute(delete(User).where(User.id == user_id))
            session.commit()

        with Session(server_engine, expire_on_commit=False) as session:
            for model in (Exercise, Workout, WorkoutSet):
                remaining = session.scalar(
                    select(func.count()).select_from(model).where(model.user_id == user_id)
                )
                assert remaining == 0
    finally:
        with Session(server_engine, expire_on_commit=False) as session:
            session.execute(delete(User).where(User.id == user_id))
            session.commit()


@pytest.mark.integration
def test_server_round_trips_types(server_engine: Engine) -> None:
    with Session(server_engine) as session:
        user, _, workout, row = seed(session)
        session.commit()
        user_id, wid, rid = user.id, workout.id, row.id
    try:
        with Session(server_engine) as session:
            assert session.get(Workout, wid).server_updated_at == NOW  # type: ignore[union-attr]
            assert session.get(WorkoutSet, rid).weight_kg == Decimal("50.25")  # type: ignore[union-attr]
    finally:
        with Session(server_engine) as session:
            session.execute(delete(User).where(User.id == user_id))
            session.commit()
