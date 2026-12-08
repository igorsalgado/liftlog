from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth.deps import current_user
from app.core.errors import ApiError
from app.db import get_session
from app.models import User
from app.schemas.reads import QueryDate, WorkoutOut
from app.services import workouts as workouts_service

router = APIRouter(tags=["workouts"])


@router.get("/workouts")
def get_workouts(
    user: Annotated[User, Depends(current_user)],
    db: Annotated[Session, Depends(get_session)],
    date_from: Annotated[QueryDate | None, Query(alias="from")] = None,
    date_to: Annotated[QueryDate | None, Query(alias="to")] = None,
    today: Annotated[QueryDate | None, Query()] = None,
) -> list[WorkoutOut]:
    try:
        start, end = workouts_service.resolve_period(
            date_from, date_to, today or workouts_service.utc_today()
        )
    except workouts_service.InvalidPeriod:
        raise ApiError(
            400,
            "invalid_period",
            f"Período inválido: informe from <= to e no máximo "
            f"{workouts_service.MAX_WINDOW_DAYS} dias.",
        ) from None
    workouts = workouts_service.list_workouts(db, user.id, start, end)
    return [WorkoutOut.model_validate(item) for item in workouts]
