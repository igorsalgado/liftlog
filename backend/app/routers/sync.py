import logging
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth.deps import write_user
from app.core.errors import ApiError
from app.core.telemetry import set_sync_stats
from app.db import get_session
from app.models import User
from app.models.types import utcnow
from app.schemas.sync import (
    ExerciseRow,
    RejectedRow,
    SetRow,
    SyncChangesOut,
    SyncRequest,
    SyncResponse,
    WorkoutRow,
    format_cursor,
)
from app.services.sync import MAX_BATCH_ROWS, BatchTooLarge, SyncResult, apply_sync

# Logs carry only the user ID and the error type: never row contents or driver messages.
logger = logging.getLogger(__name__)

router = APIRouter(tags=["sync"])


def _to_response(result: SyncResult) -> SyncResponse:
    return SyncResponse(
        cursor=format_cursor(result.cursor),
        changes=SyncChangesOut(
            exercises=[ExerciseRow.model_validate(row) for row in result.exercises],
            workouts=[WorkoutRow.model_validate(row) for row in result.workouts],
            sets=[SetRow.model_validate(row) for row in result.sets],
        ),
        rejected=[
            RejectedRow(entity=item.entity, id=item.id, code=item.code)  # type: ignore[arg-type]
            for item in result.rejected
        ],
        has_more=result.has_more,
    )


@router.post("/sync")
def sync(
    body: SyncRequest,
    user: Annotated[User, Depends(write_user)],
    db: Annotated[Session, Depends(get_session)],
) -> SyncResponse:
    try:
        result = apply_sync(
            db,
            user.id,
            cursor=body.cursor,
            exercises=body.changes.exercises,
            workouts=body.changes.workouts,
            sets=body.changes.sets,
            now=utcnow(),
        )
        db.commit()
        response = _to_response(result)
        set_sync_stats(
            len(body.changes.exercises) + len(body.changes.workouts) + len(body.changes.sets),
            len(result.exercises) + len(result.workouts) + len(result.sets),
            result.has_more,
        )
        return response
    except BatchTooLarge:
        raise ApiError(
            400,
            "batch_too_large",
            f"Lote grande demais: envie no máximo {MAX_BATCH_ROWS} linhas por requisição.",
        ) from None
    except Exception as exc:
        # All or nothing: whatever failed (driver ValueError included), leave no partial state
        # and tell the client nothing about the cause.
        db.rollback()
        logger.error("Sync failed user_id=%s error=%s", user.id, type(exc).__name__)
        raise ApiError(500, "internal_error", "Erro interno. Tente novamente.") from None
