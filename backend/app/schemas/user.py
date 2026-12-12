from pydantic import BaseModel, ConfigDict

from app.schemas.sync import ExerciseRow, SetRow, Timestamp, Uuid, WorkoutRow
from app.schemas.workout_plans import PlanOut


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    email: str
    name: str | None
    picture_url: str | None


class AccountUserOut(UserOut):
    created_at: Timestamp


class AccountCompletion(BaseModel):
    workout_id: Uuid
    completed_at: Timestamp


class AccountExport(BaseModel):
    """`GET /me/export`: everything the user owns, in the same row shapes `/sync` uses."""

    user: AccountUserOut
    exercises: list[ExerciseRow]
    workouts: list[WorkoutRow]
    sets: list[SetRow]
    workout_plans: list[PlanOut]
    workout_completions: list[AccountCompletion]
