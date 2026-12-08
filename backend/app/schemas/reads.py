"""Schemas of the read routes: `/exercises`, `/workouts`, `/records` (docs/API.md).

`weight_kg` reuses the sync type: an exact `Decimal` in Python, a JSON number on the wire.
"""

import datetime as dt
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict

from app.schemas.sync import Category, Reps, SetNumber, Uuid, WeightKg, WorkoutDate

_MIN_YEAR = 1970
_MAX_YEAR = 2999


def _within_supported_years(value: dt.date) -> dt.date:
    if not _MIN_YEAR <= value.year <= _MAX_YEAR:
        raise ValueError("date out of range")
    return value


# Query-string date: strict `YYYY-MM-DD`, years 1970..2999 (keeps window arithmetic safe).
QueryDate = Annotated[WorkoutDate, AfterValidator(_within_supported_years)]


class _Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class SetOut(_Out):
    set_number: SetNumber
    reps: Reps
    weight_kg: WeightKg


class ExerciseSuggestionOut(_Out):
    id: Uuid
    name: str
    category: Category
    last_sets: list[SetOut]
    last_date: dt.date | None


class WorkoutExerciseOut(_Out):
    exercise_id: Uuid
    name: str
    category: Category
    sets: list[SetOut]


class WorkoutOut(_Out):
    id: Uuid
    date: dt.date
    title: str
    exercise_count: int
    set_count: int
    exercises: list[WorkoutExerciseOut]


class RecordItemOut(_Out):
    exercise_id: Uuid
    name: str
    weight_kg: WeightKg
    reps: Reps
    date: dt.date


class CategoryRecordsOut(_Out):
    category: Category
    items: list[RecordItemOut]
