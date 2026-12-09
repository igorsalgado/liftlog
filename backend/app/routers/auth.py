import logging
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, Header, Response
from sqlalchemy.orm import Session

from app.auth.deps import GoogleVerifier, get_google_verifier
from app.auth.google import GoogleIdentity
from app.auth.session import (
    COOKIE_NAME,
    clear_session_cookie,
    create_session_token,
    read_session_token,
    set_session_cookie,
)
from app.config import Settings, get_settings
from app.core.errors import ApiError
from app.db import get_session
from app.models.types import utcnow
from app.schemas.auth import DevLoginIn, GoogleLoginIn, LoginOut
from app.schemas.user import UserOut
from app.services.users import is_email_allowed, normalize_email, upsert_google_user

# Logs never carry e-mail, token or cookie (CONTRACT section 11); only user IDs and codes.
logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])
# Registered by `create_app` only when `dev_login_enabled` is true.
dev_router = APIRouter(prefix="/auth", tags=["auth"])


def _complete_login(
    identity: GoogleIdentity, response: Response, settings: Settings, db: Session
) -> LoginOut:
    if not is_email_allowed(identity.email, settings.allowed_emails):
        logger.warning("Login rejected: email_not_allowed")
        raise ApiError(403, "email_not_allowed", "Este e-mail não tem acesso ao app.")
    user = upsert_google_user(db, identity, utcnow())
    db.commit()
    set_session_cookie(response, create_session_token(user.id, settings), settings)
    logger.info("Login ok user_id=%s", user.id)
    return LoginOut(user=UserOut.model_validate(user))


@router.post("/google")
def login_google(
    body: GoogleLoginIn,
    response: Response,
    settings: Annotated[Settings, Depends(get_settings)],
    db: Annotated[Session, Depends(get_session)],
    verify: Annotated[GoogleVerifier, Depends(get_google_verifier)],
) -> LoginOut:
    return _complete_login(verify(body.credential), response, settings, db)


@router.post("/logout", status_code=204)
def logout(
    settings: Annotated[Settings, Depends(get_settings)],
    token: Annotated[str | None, Cookie(alias=COOKIE_NAME)] = None,
    x_expected_user: Annotated[str | None, Header()] = None,
) -> Response:
    if token and x_expected_user is not None:
        try:
            user_id = read_session_token(token, settings)
        except ApiError:
            # Missing or invalid sessions still return 204 and clear the cookie.
            pass
        else:
            if user_id != x_expected_user:
                raise ApiError(401, "not_authenticated", "Não autenticado.")
    response = Response(status_code=204)
    clear_session_cookie(response, settings)
    return response


@dev_router.post("/dev-login")
def dev_login(
    body: DevLoginIn,
    response: Response,
    settings: Annotated[Settings, Depends(get_settings)],
    db: Annotated[Session, Depends(get_session)],
) -> LoginOut:
    email = normalize_email(body.email)
    identity = GoogleIdentity(
        sub=f"dev:{email}",
        email=email,
        name=email.split("@")[0],
        picture=None,
        email_verified=True,
    )
    return _complete_login(identity, response, settings, db)
