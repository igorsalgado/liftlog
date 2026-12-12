"""Account-level operations: deletion and the full data export (LGPD). Pure; the caller commits."""

from dataclasses import dataclass

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.models import Exercise, User, Workout, WorkoutPlan, WorkoutSet


@dataclass(frozen=True)
class AccountData:
    exercises: list[Exercise]
    workouts: list[Workout]
    sets: list[WorkoutSet]
    workout_plans: list[WorkoutPlan]


def delete_user(session: Session, user_id: str) -> None:
    """Delete the user; the database cascade (`ON DELETE CASCADE`) removes everything they own.

    A Core DELETE on purpose: the ORM would load and delete children one by one, and the
    guarantee we rely on is the one from the schema (`PRAGMA foreign_keys=ON`).
    """
    session.execute(delete(User).where(User.id == user_id))


def collect_account_data(session: Session, user_id: str) -> AccountData:
    """Every row the user owns, tombstones included, in a stable order."""
    return AccountData(
        exercises=list(
            session.scalars(
                select(Exercise)
                .where(Exercise.user_id == user_id)
                .order_by(Exercise.created_at, Exercise.id)
            )
        ),
        workouts=list(
            session.scalars(
                select(Workout).where(Workout.user_id == user_id).order_by(Workout.date, Workout.id)
            )
        ),
        workout_plans=list(
            session.scalars(
                select(WorkoutPlan)
                .where(WorkoutPlan.user_id == user_id)
                .order_by(WorkoutPlan.created_at, WorkoutPlan.id)
            )
        ),
        sets=list(
            session.scalars(
                select(WorkoutSet)
                .where(WorkoutSet.user_id == user_id)
                .order_by(
                    WorkoutSet.workout_id,
                    WorkoutSet.exercise_order,
                    WorkoutSet.set_number,
                    WorkoutSet.id,
                )
            )
        ),
    )
