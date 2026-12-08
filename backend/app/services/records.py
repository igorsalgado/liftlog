"""Personal records (RP), calculated and never stored (docs/CONTRACT.md section 3).

The rules are pure functions over `SetFact` rows; `load_set_facts` loads them. Everything
here only sees active data: sets, workouts and exercises with `deleted_at` are left out.

Rules:
- RP of an exercise: highest weight; tie -> more reps; tie -> the oldest (workout date, then
  `created_at`, then `id` so the result never depends on row order).
- RP broken on a day: the exercise's top weight that day is strictly greater than on any
  earlier day. The first record of an exercise counts.
"""

import datetime as dt
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.categories import CATEGORIES
from app.models import Exercise, Workout, WorkoutSet


@dataclass(frozen=True, slots=True)
class SetFact:
    """One active set with the date of its workout."""

    id: str
    exercise_id: str
    date: dt.date
    created_at: dt.datetime
    reps: int
    weight_kg: Decimal


@dataclass(frozen=True, slots=True)
class ExerciseInfo:
    id: str
    name: str
    name_norm: str
    category: str


@dataclass(frozen=True, slots=True)
class RecordItem:
    exercise_id: str
    name: str
    weight_kg: Decimal
    reps: int
    date: dt.date


@dataclass(frozen=True, slots=True)
class CategoryRecords:
    category: str
    items: list[RecordItem]


def _record_key(fact: SetFact) -> tuple[Decimal, int, dt.date, dt.datetime, str]:
    return (-fact.weight_kg, -fact.reps, fact.date, fact.created_at, fact.id)


def _day_best_key(fact: SetFact) -> tuple[Decimal, int, dt.datetime, str]:
    return (-fact.weight_kg, -fact.reps, fact.created_at, fact.id)


def personal_records(facts: Iterable[SetFact]) -> dict[str, SetFact]:
    """The record set of each exercise, keyed by `exercise_id`."""
    best: dict[str, SetFact] = {}
    for fact in facts:
        current = best.get(fact.exercise_id)
        if current is None or _record_key(fact) < _record_key(current):
            best[fact.exercise_id] = fact
    return best


def records_by_category(
    facts: Iterable[SetFact], exercises: Mapping[str, ExerciseInfo]
) -> list[CategoryRecords]:
    """Always the 5 categories in the fixed order; items by weight desc, reps desc, name.

    The category is the exercise's current one. Facts of unknown exercises are ignored.
    """
    buckets: dict[str, list[tuple[ExerciseInfo, SetFact]]] = {c: [] for c in CATEGORIES}
    for exercise_id, fact in personal_records(facts).items():
        info = exercises.get(exercise_id)
        if info is not None:
            buckets[info.category].append((info, fact))
    result: list[CategoryRecords] = []
    for category, entries in buckets.items():
        entries.sort(key=lambda e: (-e[1].weight_kg, -e[1].reps, e[0].name_norm, e[0].id))
        items = [
            RecordItem(info.id, info.name, fact.weight_kg, fact.reps, fact.date)
            for info, fact in entries
        ]
        result.append(CategoryRecords(category, items))
    return result


def records_broken_on(facts: Iterable[SetFact], day: dt.date) -> dict[str, SetFact]:
    """Exercises that set a record on `day`, with the best set of that day.

    Keyed by `exercise_id`. The best set of the day is the highest weight, then the most
    reps. Facts dated after `day` are ignored. Used by the Markdown export (B-11).
    """
    day_best: dict[str, SetFact] = {}
    earlier_max: dict[str, Decimal] = {}
    for fact in facts:
        if fact.date == day:
            current = day_best.get(fact.exercise_id)
            if current is None or _day_best_key(fact) < _day_best_key(current):
                day_best[fact.exercise_id] = fact
        elif fact.date < day:
            previous = earlier_max.get(fact.exercise_id)
            if previous is None or fact.weight_kg > previous:
                earlier_max[fact.exercise_id] = fact.weight_kg
    return {
        exercise_id: best
        for exercise_id, best in day_best.items()
        if exercise_id not in earlier_max or best.weight_kg > earlier_max[exercise_id]
    }


def load_set_facts(db: Session, user_id: str) -> list[SetFact]:
    """All active sets of the user whose workout and exercise are active too (one query)."""
    rows = db.execute(
        select(
            WorkoutSet.id,
            WorkoutSet.exercise_id,
            Workout.date,
            WorkoutSet.created_at,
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
        )
    )
    return [SetFact(*row) for row in rows]


def load_exercise_infos(db: Session, user_id: str) -> dict[str, ExerciseInfo]:
    """Active exercises of the user, keyed by ID."""
    rows = db.execute(
        select(Exercise.id, Exercise.name, Exercise.name_norm, Exercise.category).where(
            Exercise.user_id == user_id, Exercise.deleted_at.is_(None)
        )
    )
    return {row.id: ExerciseInfo(*row) for row in rows}


def read_records(db: Session, user_id: str) -> list[CategoryRecords]:
    """`GET /records`: two queries, grouped in memory."""
    return records_by_category(load_set_facts(db, user_id), load_exercise_infos(db, user_id))
