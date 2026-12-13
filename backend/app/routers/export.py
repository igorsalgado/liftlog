from typing import Annotated

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.auth.deps import current_user
from app.core.errors import ApiError
from app.db import get_session
from app.models import User
from app.schemas.reads import QueryDate
from app.services import export_md

router = APIRouter(tags=["export"])


@router.get("/export", response_class=Response)
def get_export(
    user: Annotated[User, Depends(current_user)],
    db: Annotated[Session, Depends(get_session)],
    days: Annotated[int, Query()],
    today: Annotated[QueryDate, Query()],
) -> Response:
    if days not in export_md.VALID_DAYS:
        periods = ", ".join(str(period) for period in export_md.VALID_DAYS)
        raise ApiError(400, "validation_error", f"Período inválido. Use {periods} dias.")
    content = export_md.build_export(db, user.id, today, days)
    filename = export_md.export_filename(today, days)
    return Response(
        content=content,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
