"""Loads `shared/fixtures/workouts_*.json` into the database for one user.

Used by the read tests (B-10) and the Markdown export tests (B-11). Mapping of the fixture:
- `exercise_order` = index of the exercise in the workout; `set_number` = index + 1;
- exercise and workout IDs come from `app.core.ids` (deterministic, per user);
- `weight_kg` is an exact `Decimal` (the JSON is parsed with `parse_float=Decimal`);
- `created_at` grows in fixture order (workout, exercise, set), so "the oldest" is well defined.
"""

import datetime as dt
import json
import uuid
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from app.core.ids import NS_WORKOUT, exercise_id, normalize, workout_id
from app.models import Exercise, Workout, WorkoutSet

FIXTURES_DIR = Path(__file__).resolve().parents[2] / "shared" / "fixtures"
BASE_TIME = dt.datetime(2026, 12, 1, 8, 0, tzinfo=dt.UTC)


def read_fixture(name: str) -> dict[str, Any]:
    with (FIXTURES_DIR / name).open(encoding="utf-8") as handle:
        data: dict[str, Any] = json.load(handle, parse_float=Decimal)
    return data


def set_id(user_id: str, date: str, exercise_order: int, set_number: int) -> str:
    """Deterministic set ID (real clients use UUIDv4; tests want stable ones)."""
    return str(uuid.uuid5(NS_WORKOUT, f"set:{user_id}:{date}:{exercise_order}:{set_number}"))


def ensure_exercise(
    session: Session, user_id: str, name: str, category: str, *, at: dt.datetime = BASE_TIME
) -> str:
    """Create the exercise if missing (flushed, not committed) and return its ID."""
    eid = exercise_id(user_id, name)
    if session.get(Exercise, eid) is None:
        session.add(
            Exercise(
                id=eid,
                user_id=user_id,
                name=name,
                name_norm=normalize(name),
                category=category,
                created_at=at,
                updated_at=at,
                server_updated_at=at,
            )
        )
        session.flush()
    return eid


def ensure_workout(
    session: Session, user_id: str, date: str, *, at: dt.datetime = BASE_TIME
) -> str:
    wid = workout_id(user_id, date)
    if session.get(Workout, wid) is None:
        session.add(
            Workout(
                id=wid,
                user_id=user_id,
                date=dt.date.fromisoformat(date),
                created_at=at,
                updated_at=at,
                server_updated_at=at,
            )
        )
        session.flush()
    return wid


def add_set(
    session: Session,
    user_id: str,
    *,
    date: str,
    name: str,
    category: str,
    reps: int,
    weight_kg: Decimal | str | int,
    exercise_order: int = 0,
    set_number: int = 1,
    created_at: dt.datetime = BASE_TIME,
) -> str:
    """Add one set (creating its exercise and workout if needed); flushed, not committed."""
    eid = ensure_exercise(session, user_id, name, category)
    wid = ensure_workout(session, user_id, date)
    sid = set_id(user_id, date, exercise_order, set_number)
    session.add(
        WorkoutSet(
            id=sid,
            user_id=user_id,
            workout_id=wid,
            exercise_id=eid,
            exercise_order=exercise_order,
            set_number=set_number,
            reps=reps,
            weight_kg=Decimal(weight_kg),
            created_at=created_at,
            updated_at=created_at,
            server_updated_at=created_at,
        )
    )
    session.flush()
    return sid


def load_workouts_fixture(session: Session, user_id: str, name: str) -> None:
    """Insert every workout of `shared/fixtures/<name>` for `user_id` and commit."""
    tick = 0
    for workout in read_fixture(name)["workouts"]:
        for order, exercise in enumerate(workout["exercises"]):
            for index, (reps, weight) in enumerate(exercise["sets"]):
                tick += 1
                add_set(
                    session,
                    user_id,
                    date=workout["date"],
                    name=exercise["name"],
                    category=exercise["category"],
                    reps=reps,
                    weight_kg=Decimal(weight),
                    exercise_order=order,
                    set_number=index + 1,
                    created_at=BASE_TIME + dt.timedelta(seconds=tick),
                )
    session.commit()
