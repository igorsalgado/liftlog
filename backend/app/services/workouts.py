"""Workout history (`GET /workouts`). Knows nothing about FastAPI; the caller owns the session."""

import datetime as dt
from dataclasses import dataclass
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Exercise, Workout, WorkoutSet
from app.services.workout_title import workout_title

DEFAULT_WINDOW_DAYS = 30
MAX_WINDOW_DAYS = 366


class InvalidPeriod(Exception):
    """`from > to`, or a window longer than `MAX_WINDOW_DAYS` days."""


@dataclass(frozen=True, slots=True)
class SetView:
    set_number: int
    reps: int
    weight_kg: Decimal


@dataclass(frozen=True, slots=True)
class ExerciseView:
    exercise_id: str
    name: str
    category: str
    sets: list[SetView]


@dataclass(frozen=True, slots=True)
class WorkoutView:
    id: str
    date: dt.date
    title: str
    exercise_count: int
    set_count: int
    exercises: list[ExerciseView]


def utc_today() -> dt.date:
    """Fallback when the client does not say its local date (the server has no time zone)."""
    return dt.datetime.now(dt.UTC).date()


def resolve_period(
    date_from: dt.date | None, date_to: dt.date | None, today: dt.date
) -> tuple[dt.date, dt.date]:
    """Inclusive window. Missing `to` -> `today`; missing `from` -> 29 days before `to`
    (30 days counting both ends). Raises `InvalidPeriod` for `from > to` or > 366 days."""
    end = date_to or today
    start = date_from or end - dt.timedelta(days=DEFAULT_WINDOW_DAYS - 1)
    if start > end or (end - start).days + 1 > MAX_WINDOW_DAYS:
        raise InvalidPeriod
    return start, end


def list_workouts(
    db: Session, user_id: str, date_from: dt.date, date_to: dt.date
) -> list[WorkoutView]:
    """Workouts in `[date_from, date_to]`, newest first, in a single query.

    Only active sets of active exercises count; a workout left with no such set is omitted.
    The category of an exercise is its current one.
    """
    rows = db.execute(
        select(
            Workout.id,
            Workout.date,
            WorkoutSet.exercise_order,
            WorkoutSet.exercise_id,
            Exercise.name,
            Exercise.category,
            WorkoutSet.set_number,
            WorkoutSet.reps,
            WorkoutSet.weight_kg,
        )
        .join(Workout, WorkoutSet.workout_id == Workout.id)
        .join(Exercise, WorkoutSet.exercise_id == Exercise.id)
        .where(
            WorkoutSet.user_id == user_id,
            Workout.user_id == user_id,
            Exercise.user_id == user_id,
            WorkoutSet.deleted_at.is_(None),
            Workout.deleted_at.is_(None),
            Exercise.deleted_at.is_(None),
            Workout.date >= date_from,
            Workout.date <= date_to,
        )
        .order_by(
            Workout.date.desc(),
            WorkoutSet.exercise_order,
            WorkoutSet.set_number,
            WorkoutSet.id,
        )
    )

    # Rows arrive sorted by (date desc, exercise_order, set_number), so first-seen order of
    # the dict keys is the display order and the categories are already in title order.
    workouts: dict[str, tuple[dt.date, dict[tuple[int, str], ExerciseView]]] = {}
    categories: dict[str, list[str]] = {}
    for row in rows:
        _, exercises = workouts.setdefault(row.id, (row.date, {}))
        view = exercises.get((row.exercise_order, row.exercise_id))
        if view is None:
            view = ExerciseView(row.exercise_id, row.name, row.category, [])
            exercises[(row.exercise_order, row.exercise_id)] = view
        view.sets.append(SetView(row.set_number, row.reps, row.weight_kg))
        categories.setdefault(row.id, []).append(row.category)

    result: list[WorkoutView] = []
    for workout_id, (date, exercises) in workouts.items():
        exercise_views = list(exercises.values())
        result.append(
            WorkoutView(
                id=workout_id,
                date=date,
                title=workout_title(categories[workout_id]),
                exercise_count=len(exercise_views),
                set_count=sum(len(item.sets) for item in exercise_views),
                exercises=exercise_views,
            )
        )
    return result
