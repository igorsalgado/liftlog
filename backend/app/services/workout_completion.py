import logging

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models import Exercise, Workout, WorkoutPlan, WorkoutSet
from app.models.types import utcnow
from app.schemas.sync import format_timestamp

logger = logging.getLogger(__name__)


def get_workout(db: Session, user_id: str, workout_id: str) -> Workout:
    workout = db.scalar(
        select(Workout).where(
            Workout.id == workout_id,
            Workout.user_id == user_id,
            Workout.deleted_at.is_(None),
        )
    )
    if workout is None:
        raise ApiError(404, "not_found", "Treino não encontrado.")
    return workout


def complete(db: Session, user_id: str, workout_id: str, set_ids: list[str]) -> str:
    workout = get_workout(db, user_id, workout_id)
    if workout.completed_at is not None:
        return workout.completed_at
    active_set = (
        select(WorkoutSet.id)
        .join(Exercise, Exercise.id == WorkoutSet.exercise_id)
        .where(
            WorkoutSet.user_id == user_id,
            WorkoutSet.workout_id == workout_id,
            WorkoutSet.id.in_(set_ids),
            WorkoutSet.deleted_at.is_(None),
            Exercise.user_id == user_id,
            Exercise.deleted_at.is_(None),
        )
        .exists()
    )
    planned = (
        select(WorkoutPlan.id)
        .where(
            WorkoutPlan.user_id == user_id,
            WorkoutPlan.planned_date == workout.date,
            WorkoutPlan.status == "planned",
        )
        .exists()
    )
    changed = db.scalar(
        update(Workout)
        .where(
            Workout.id == workout_id,
            Workout.user_id == user_id,
            Workout.deleted_at.is_(None),
            Workout.completed_at.is_(None),
            active_set,
            ~planned,
        )
        .values(completed_at=format_timestamp(utcnow()))
        .returning(Workout.completed_at)
    )
    if changed is not None:
        db.commit()
        logger.info("Workout completed workout_id=%s", workout_id)
        return changed
    db.rollback()
    workout = get_workout(db, user_id, workout_id)
    if workout.completed_at is not None:
        return workout.completed_at
    if db.scalar(select(planned)):
        raise ApiError(409, "active_workout_plan", "Conclua o plano de IA deste treino.")
    raise ApiError(409, "workout_requires_set", "Registre e sincronize pelo menos uma série.")
