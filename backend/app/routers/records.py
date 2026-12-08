from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth.deps import current_user
from app.db import get_session
from app.models import User
from app.schemas.reads import CategoryRecordsOut
from app.services.records import read_records

router = APIRouter(tags=["records"])


@router.get("/records")
def get_records(
    user: Annotated[User, Depends(current_user)],
    db: Annotated[Session, Depends(get_session)],
) -> list[CategoryRecordsOut]:
    return [CategoryRecordsOut.model_validate(item) for item in read_records(db, user.id)]
