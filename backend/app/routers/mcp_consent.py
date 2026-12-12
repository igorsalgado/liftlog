"""Account-owner approval and revocation through the regular browser session."""

from typing import Annotated
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.auth.deps import current_user, write_user
from app.auth.mcp import DRAFT_SCOPE, READ_SCOPE, McpOAuth
from app.db import get_session
from app.models import User


class ConsentDecision(BaseModel):
    request: Annotated[str, Field(min_length=1, max_length=8192)]
    approve: bool
    allow_drafts: bool = False


def create_router(oauth: McpOAuth) -> APIRouter:
    router = APIRouter(prefix="/mcp/connection", tags=["mcp"])

    @router.get("")
    def read_connection(
        response: Response,
        user: Annotated[User, Depends(current_user)],
        request: Annotated[str | None, Query(min_length=1, max_length=8192)] = None,
    ) -> dict[str, str | bool | list[str] | None]:
        response.headers["Cache-Control"] = "no-store"
        connected = user.mcp_refresh_token_hash is not None
        scopes = (user.mcp_granted_scopes or READ_SCOPE).split() if connected else []
        if request is None:
            return {"connected": connected, "scopes": scopes}
        pending, client = oauth.load_consent(request)
        return {
            "connected": connected,
            "scopes": scopes,
            "drafts_requested": DRAFT_SCOPE in (pending.params.scopes or []),
            "client_name": client.client_name,
            "callback_host": urlsplit(str(pending.params.redirect_uri)).hostname,
        }

    @router.post("/consent")
    def consent(
        body: ConsentDecision,
        response: Response,
        user: Annotated[User, Depends(write_user)],
        db: Annotated[Session, Depends(get_session)],
    ) -> dict[str, str]:
        response.headers["Cache-Control"] = "no-store"
        return {
            "redirect_url": oauth.decide(
                db, user, body.request, body.approve, allow_drafts=body.allow_drafts
            )
        }

    @router.delete("", status_code=204)
    def revoke(
        user: Annotated[User, Depends(write_user)],
        db: Annotated[Session, Depends(get_session)],
    ) -> Response:
        db.execute(
            update(User)
            .where(User.id == user.id)
            .values(
                mcp_pending_code_hash=None, mcp_refresh_token_hash=None, mcp_granted_scopes=None
            )
        )
        db.commit()
        return Response(status_code=204, headers={"Cache-Control": "no-store"})

    return router
