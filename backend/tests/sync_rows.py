"""Builders for `/sync` request rows, shared by test_sync and test_isolation."""

import datetime as dt
import uuid
from typing import Any

from app.core.ids import exercise_id, workout_id

T0 = dt.datetime(2026, 12, 7, 10, 0, tzinfo=dt.UTC)
DAY = "2026-12-07"


def iso(minute: int = 0) -> str:
    """Client timestamp `minute` minutes after T0, as a client would send it."""
    stamp = T0 + dt.timedelta(minutes=minute)
    return stamp.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def exercise_row(
    user_id: str,
    name: str = "Supino reto",
    category: str = "peito",
    minute: int = 0,
    **overrides: Any,
) -> dict[str, Any]:
    row: dict[str, Any] = {
        "id": exercise_id(user_id, name),
        "name": name,
        "category": category,
        "updated_at": iso(minute),
        "deleted_at": None,
    }
    return row | overrides


def workout_row(user_id: str, date: str = DAY, minute: int = 0, **overrides: Any) -> dict[str, Any]:
    row: dict[str, Any] = {
        "id": workout_id(user_id, date),
        "date": date,
        "updated_at": iso(minute),
        "deleted_at": None,
    }
    return row | overrides


def set_row(workout: str, exercise: str, minute: int = 0, **overrides: Any) -> dict[str, Any]:
    row: dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "workout_id": workout,
        "exercise_id": exercise,
        "exercise_order": 0,
        "set_number": 1,
        "reps": 10,
        "weight_kg": 20.0,
        "updated_at": iso(minute),
        "deleted_at": None,
    }
    return row | overrides


def routine(
    user_id: str,
    n_sets: int = 2,
    minute: int = 0,
    date: str = DAY,
    name: str = "Supino reto",
) -> tuple[dict[str, Any], dict[str, Any], list[dict[str, Any]]]:
    """One exercise, one workout and `n_sets` sets, all consistent with each other."""
    exercise = exercise_row(user_id, name=name, minute=minute)
    workout = workout_row(user_id, date=date, minute=minute)
    sets = [
        set_row(workout["id"], exercise["id"], minute=minute, set_number=(number - 1) % 99 + 1)
        for number in range(1, n_sets + 1)
    ]
    return exercise, workout, sets


def payload(
    cursor: str | None = None,
    exercises: list[Any] | None = None,
    workouts: list[Any] | None = None,
    sets: list[Any] | None = None,
) -> dict[str, Any]:
    return {
        "cursor": cursor,
        "changes": {
            "exercises": exercises or [],
            "workouts": workouts or [],
            "sets": sets or [],
        },
    }
