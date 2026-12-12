import logging
from typing import Annotated

from fastapi import APIRouter, Depends, Response
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.auth.deps import current_user, write_user
from app.auth.session import clear_session_cookie
from app.config import Settings, get_settings
from app.core.errors import ApiError
from app.db import get_session
from app.models import User
from app.schemas.sync import ExerciseRow, SetRow, WorkoutRow
from app.schemas.user import AccountCompletion, AccountExport, AccountUserOut, UserOut
from app.schemas.workout_plans import PlanOut
from app.services.account import collect_account_data, delete_user

# Logs carry only the user ID and the error type, never the account's data.
logger = logging.getLogger(__name__)

router = APIRouter(prefix="/me", tags=["me"])


@router.get("")
def read_me(user: Annotated[User, Depends(current_user)]) -> UserOut:
    return UserOut.model_validate(user)


@router.get("/export", response_class=JSONResponse)
def export_my_data(
    user: Annotated[User, Depends(current_user)],
    db: Annotated[Session, Depends(get_session)],
) -> JSONResponse:
    data = collect_account_data(db, user.id)
    payload = AccountExport(
        user=AccountUserOut.model_validate(user),
        exercises=[ExerciseRow.model_validate(row) for row in data.exercises],
        workouts=[WorkoutRow.model_validate(row) for row in data.workouts],
        sets=[SetRow.model_validate(row) for row in data.sets],
        workout_plans=[PlanOut.model_validate(row) for row in data.workout_plans],
        workout_completions=[
            AccountCompletion.model_validate(
                {"workout_id": row.id, "completed_at": row.completed_at}
            )
            for row in data.workouts
            if row.completed_at is not None
        ],
    )
    return JSONResponse(
        content=payload.model_dump(mode="json"),
        headers={
            "Content-Disposition": 'attachment; filename="treino-dados.json"',
            "Cache-Control": "no-store",
        },
    )


@router.delete("", status_code=204)
def delete_me(
    user: Annotated[User, Depends(write_user)],
    db: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> Response:
    user_id = user.id
    try:
        delete_user(db, user_id)
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.error("Account deletion failed user_id=%s error=%s", user_id, type(exc).__name__)
        raise ApiError(500, "internal_error", "Erro interno. Tente novamente.") from None
    logger.info("Account deleted user_id=%s", user_id)
    response = Response(status_code=204)
    clear_session_cookie(response, settings)
    return response
