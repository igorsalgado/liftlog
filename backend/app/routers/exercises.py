from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth.deps import current_user
from app.db import get_session
from app.models import User
from app.schemas.reads import ExerciseSuggestionOut, QueryDate
from app.services.exercises import list_exercises

router = APIRouter(tags=["exercises"])


@router.get("/exercises")
def get_exercises(
    user: Annotated[User, Depends(current_user)],
    db: Annotated[Session, Depends(get_session)],
    q: Annotated[str | None, Query(max_length=200)] = None,
    today: Annotated[QueryDate | None, Query()] = None,
) -> list[ExerciseSuggestionOut]:
    items = list_exercises(db, user.id, q=q, today=today)
    return [ExerciseSuggestionOut.model_validate(item) for item in items]
