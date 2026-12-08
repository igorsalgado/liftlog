"""Exercise catalog with the last values used (`GET /exercises`). Pure of FastAPI."""

import datetime as dt
from dataclasses import dataclass, field

from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session

from app.core.ids import normalize
from app.models import Exercise, Workout, WorkoutSet
from app.services.workouts import SetView


@dataclass(frozen=True, slots=True)
class ExerciseSuggestion:
    id: str
    name: str
    category: str
    last_sets: list[SetView] = field(default_factory=list)
    last_date: dt.date | None = None


def _active_sets_of(user_id: str) -> list[object]:
    """Conditions for active sets in active workouts (the query must join `Workout`)."""
    return [
        WorkoutSet.user_id == user_id,
        Workout.user_id == user_id,
        WorkoutSet.deleted_at.is_(None),
        Workout.deleted_at.is_(None),
    ]


def list_exercises(
    db: Session, user_id: str, *, q: str | None = None, today: dt.date | None = None
) -> list[ExerciseSuggestion]:
    """Active exercises of the user, most recently used first (3 queries, no N+1).

    - `q`: keeps names whose normalized form contains `normalize(q)`.
    - Order: date of the latest workout with an active set of the exercise (any date,
      today included), newest first; ties and never-used exercises by normalized name.
    - `last_sets` / `last_date`: sets of the latest workout containing the exercise on a date
      before `today`. Without `today`, the latest workout of any date.
    """
    stmt = select(Exercise.id, Exercise.name, Exercise.name_norm, Exercise.category).where(
        Exercise.user_id == user_id, Exercise.deleted_at.is_(None)
    )
    needle = normalize(q) if q else ""
    if needle:
        stmt = stmt.where(Exercise.name_norm.contains(needle, autoescape=True))
    exercises = db.execute(stmt).all()
    if not exercises:
        return []
    ids = [row.id for row in exercises]

    last_used = {
        row.exercise_id: row.last_date
        for row in db.execute(
            select(WorkoutSet.exercise_id, func.max(Workout.date).label("last_date"))
            .join(Workout, WorkoutSet.workout_id == Workout.id)
            .where(*_active_sets_of(user_id), WorkoutSet.exercise_id.in_(ids))
            .group_by(WorkoutSet.exercise_id)
        )
    }

    before = select(
        WorkoutSet.exercise_id.label("exercise_id"), func.max(Workout.date).label("last_date")
    ).join(Workout, WorkoutSet.workout_id == Workout.id)
    before = before.where(*_active_sets_of(user_id), WorkoutSet.exercise_id.in_(ids))
    if today is not None:
        before = before.where(Workout.date < today)
    latest = before.group_by(WorkoutSet.exercise_id).subquery()

    last_sets: dict[str, list[SetView]] = {}
    last_dates: dict[str, dt.date] = {}
    for row in db.execute(
        select(
            WorkoutSet.exercise_id,
            Workout.date,
            WorkoutSet.set_number,
            WorkoutSet.reps,
            WorkoutSet.weight_kg,
        )
        .join(Workout, WorkoutSet.workout_id == Workout.id)
        .join(
            latest,
            and_(
                latest.c.exercise_id == WorkoutSet.exercise_id, latest.c.last_date == Workout.date
            ),
        )
        .where(*_active_sets_of(user_id))
        .order_by(WorkoutSet.exercise_id, WorkoutSet.set_number, WorkoutSet.id)
    ):
        last_dates[row.exercise_id] = row.date
        last_sets.setdefault(row.exercise_id, []).append(
            SetView(row.set_number, row.reps, row.weight_kg)
        )

    ordered = sorted(
        exercises,
        key=lambda row: (
            row.id not in last_used,
            -(last_used[row.id].toordinal()) if row.id in last_used else 0,
            row.name_norm,
            row.id,
        ),
    )
    return [
        ExerciseSuggestion(
            id=row.id,
            name=row.name,
            category=row.category,
            last_sets=last_sets.get(row.id, []),
            last_date=last_dates.get(row.id),
        )
        for row in ordered
    ]
