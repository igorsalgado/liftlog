from typing import Annotated

from fastapi import APIRouter, Depends

from app.auth.deps import current_user
from app.models import User
from app.schemas.user import UserOut

router = APIRouter(prefix="/me", tags=["me"])


@router.get("")
def read_me(user: Annotated[User, Depends(current_user)]) -> UserOut:
    return UserOut.model_validate(user)
