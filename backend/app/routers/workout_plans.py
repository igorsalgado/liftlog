from typing import Annotated

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.auth.deps import current_user, write_user
from app.db import get_session, retry_read
from app.models import User, WorkoutPlan
from app.schemas.workout_plans import AcceptPlan, CompletePlan, PlanDecision, PlanOut, Uuid
from app.services import workout_plans as service

router = APIRouter(prefix="/workout-plans", tags=["workout plans"])
ReadUser = Annotated[User, Depends(current_user)]
WriteUser = Annotated[User, Depends(write_user)]
Db = Annotated[Session, Depends(get_session)]


@router.get("", response_model=list[PlanOut])
def list_plans(user: ReadUser, db: Db, response: Response) -> list[WorkoutPlan]:
    response.headers["Cache-Control"] = "no-store"
    statement = service.owned_plans(user.id).order_by(WorkoutPlan.created_at.desc(), WorkoutPlan.id)
    return retry_read(db, lambda: list(db.scalars(statement)))


@router.get("/{plan_id}", response_model=PlanOut)
def read_plan(plan_id: Uuid, user: ReadUser, db: Db, response: Response) -> WorkoutPlan:
    response.headers["Cache-Control"] = "no-store"
    return retry_read(db, lambda: service.get_plan(db, user.id, plan_id))


@router.post("/{plan_id}/accept", response_model=PlanOut)
def accept_plan(plan_id: Uuid, body: AcceptPlan, user: WriteUser, db: Db) -> WorkoutPlan:
    return service.accept(db, user.id, plan_id, body)


@router.post("/{plan_id}/complete", response_model=PlanOut)
def complete_plan(plan_id: Uuid, body: CompletePlan, user: WriteUser, db: Db) -> WorkoutPlan:
    return service.complete(db, user.id, plan_id, body)


@router.post("/{plan_id}/discard", response_model=PlanOut)
def discard_plan(plan_id: Uuid, body: PlanDecision, user: WriteUser, db: Db) -> WorkoutPlan:
    return service.discard(db, user.id, plan_id, body.revision)
