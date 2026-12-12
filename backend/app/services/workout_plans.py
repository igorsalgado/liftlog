import hashlib
import logging
from uuid import uuid4

from sqlalchemy import Select, Update, select, update
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.core.ids import exercise_id, workout_id
from app.models import Exercise, Workout, WorkoutPlan, WorkoutSet
from app.models.types import utcnow
from app.schemas.sync import format_timestamp
from app.schemas.workout_plans import AcceptPlan, CompletePlan, DraftInput, PlanContent, PlanOut

logger = logging.getLogger(__name__)


def owned_plans(user_id: str) -> Select[tuple[WorkoutPlan]]:
    return select(WorkoutPlan).where(WorkoutPlan.user_id == user_id)


def get_plan(db: Session, user_id: str, plan_id: str) -> WorkoutPlan:
    plan = db.scalar(
        owned_plans(user_id)
        .where(WorkoutPlan.id == plan_id)
        .execution_options(populate_existing=True)
    )
    if plan is None:
        raise ApiError(404, "not_found", "Proposta de treino não encontrada.")
    return plan


def create_draft(db: Session, user_id: str, body: DraftInput) -> WorkoutPlan:
    content = body.model_dump(
        mode="json", exclude={"schema_version", "idempotency_key", "suggested_date"}
    )
    request_hash = hashlib.sha256(body.model_dump_json().encode()).hexdigest()
    new_id = str(uuid4())
    db.execute(
        insert(WorkoutPlan)
        .values(
            id=new_id,
            user_id=user_id,
            source="ai",
            status="draft",
            revision=1,
            schema_version=body.schema_version,
            payload=content,
            suggested_date=body.suggested_date,
            idempotency_key=body.idempotency_key,
            request_hash=request_hash,
        )
        .on_conflict_do_nothing(index_elements=[WorkoutPlan.user_id, WorkoutPlan.idempotency_key])
    )
    plan = db.scalars(
        owned_plans(user_id).where(WorkoutPlan.idempotency_key == body.idempotency_key)
    ).one()
    if plan.request_hash != request_hash:
        db.rollback()
        raise ApiError(409, "idempotency_conflict", "Chave já usada em uma proposta diferente.")
    db.commit()
    logger.info("Workout plan received plan_id=%s status=%s", plan.id, plan.status)
    return plan


def conflict(plan: WorkoutPlan, code: str, detail: str) -> ApiError:
    return ApiError(
        409, code, detail, context={"plan": PlanOut.model_validate(plan).model_dump(mode="json")}
    )


def _changed(plan: WorkoutPlan) -> ApiError:
    return conflict(
        plan, "plan_changed", "A proposta mudou. Confira o estado atual e tente novamente."
    )


def _transition(plan: WorkoutPlan, revision: int) -> Update:
    return (
        update(WorkoutPlan)
        .where(
            WorkoutPlan.id == plan.id,
            WorkoutPlan.user_id == plan.user_id,
            WorkoutPlan.revision == revision,
            WorkoutPlan.status == plan.status,
        )
        .values(revision=revision + 1)
        .execution_options(synchronize_session=False)
    )


def _finish_change(db: Session, plan_id: str, user_id: str, action: str) -> WorkoutPlan:
    db.commit()
    plan = get_plan(db, user_id, plan_id)
    logger.info("Workout plan %s plan_id=%s status=%s", action, plan_id, plan.status)
    return plan


def accept(db: Session, user_id: str, plan_id: str, body: AcceptPlan) -> WorkoutPlan:
    plan = get_plan(db, user_id, plan_id)
    payload = body.payload.model_dump(mode="json")
    if (
        plan.status in ("planned", "completed")
        and plan.planned_date == body.planned_date
        and plan.payload == payload
    ):
        return plan
    if plan.status != "draft" or plan.revision != body.revision:
        raise _changed(plan)
    completed_workout = (
        select(Workout.id)
        .where(
            Workout.user_id == user_id,
            Workout.date == body.planned_date,
            Workout.deleted_at.is_(None),
            Workout.completed_at.is_not(None),
        )
        .exists()
    )
    occupied = owned_plans(user_id).where(WorkoutPlan.planned_date == body.planned_date).exists()
    applied = db.scalar(
        _transition(plan, body.revision)
        .where(~occupied, ~completed_workout)
        .values(status="planned", planned_date=body.planned_date, payload=payload)
        .returning(WorkoutPlan.id)
    )
    if applied is None:
        db.rollback()
        plan = get_plan(db, user_id, plan_id)
        if (
            plan.status in ("planned", "completed")
            and plan.planned_date == body.planned_date
            and plan.payload == payload
        ):
            return plan
        if plan.status != "draft" or plan.revision != body.revision:
            raise _changed(plan)
        if db.scalar(select(completed_workout)):
            raise conflict(
                plan,
                "workout_already_completed",
                "O treino dessa data já foi concluído. Escolha outro dia.",
            )
        raise conflict(
            plan, "plan_date_taken", "Já existe um plano de IA nessa data. Escolha outro dia."
        )
    return _finish_change(db, plan_id, user_id, "accepted")


def _active_sets(plan: WorkoutPlan) -> Select[tuple[str]]:
    target_ids = [
        exercise_id(plan.user_id, item.name)
        for item in PlanContent.model_validate(plan.payload).exercises
    ]
    return (
        select(WorkoutSet.id)
        .join(Workout, Workout.id == WorkoutSet.workout_id)
        .join(Exercise, Exercise.id == WorkoutSet.exercise_id)
        .where(
            WorkoutSet.user_id == plan.user_id,
            WorkoutSet.deleted_at.is_(None),
            Workout.user_id == plan.user_id,
            Workout.date == plan.planned_date,
            Workout.deleted_at.is_(None),
            Exercise.user_id == plan.user_id,
            Exercise.deleted_at.is_(None),
            WorkoutSet.exercise_id.in_(target_ids),
        )
    )


def complete(db: Session, user_id: str, plan_id: str, body: CompletePlan) -> WorkoutPlan:
    plan = get_plan(db, user_id, plan_id)
    if plan.status == "completed" and plan.workout_id == body.workout_id:
        return plan
    if plan.status != "planned" or plan.revision != body.revision or plan.planned_date is None:
        raise _changed(plan)
    if body.workout_id != workout_id(user_id, plan.planned_date):
        raise conflict(plan, "wrong_workout", "Selecione o treino registrado na data deste plano.")
    evidence = (
        _active_sets(plan)
        .where(WorkoutSet.workout_id == body.workout_id, WorkoutSet.id.in_(body.set_ids))
        .exists()
    )
    completed_at = utcnow()
    applied = db.scalar(
        _transition(plan, body.revision)
        .where(evidence)
        .values(status="completed", workout_id=body.workout_id, completed_at=completed_at)
        .returning(WorkoutPlan.id)
    )
    if applied is None:
        db.rollback()
        plan = get_plan(db, user_id, plan_id)
        if plan.status == "completed" and plan.workout_id == body.workout_id:
            return plan
        if plan.status != "planned" or plan.revision != body.revision:
            raise _changed(plan)
        raise conflict(
            plan, "plan_requires_set", "Registre e sincronize uma série de um exercício do plano."
        )
    db.execute(
        update(Workout)
        .where(
            Workout.id == body.workout_id,
            Workout.user_id == user_id,
        )
        .values(completed_at=format_timestamp(completed_at))
    )
    return _finish_change(db, plan_id, user_id, "completed")


def discard(db: Session, user_id: str, plan_id: str, revision: int) -> WorkoutPlan:
    plan = get_plan(db, user_id, plan_id)
    if plan.status == "discarded":
        return plan
    if plan.status not in ("draft", "planned") or plan.revision != revision:
        raise _changed(plan)
    statement = _transition(plan, revision).values(status="discarded", planned_date=None)
    if plan.status == "planned":
        statement = statement.where(~_active_sets(plan).exists())
    if db.scalar(statement.returning(WorkoutPlan.id)) is None:
        db.rollback()
        plan = get_plan(db, user_id, plan_id)
        if plan.status == "discarded":
            return plan
        if plan.status not in ("draft", "planned") or plan.revision != revision:
            raise _changed(plan)
        raise conflict(plan, "plan_has_sets", "Já há séries registradas para este plano.")
    return _finish_change(db, plan_id, user_id, "discarded")
