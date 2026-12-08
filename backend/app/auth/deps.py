"""Auth dependencies. `current_user` is the only way a route obtains the user ID."""

from collections.abc import Callable
from functools import partial
from typing import Annotated

from fastapi import Cookie, Depends
from sqlalchemy.orm import Session

from app.auth.google import GoogleIdentity, verify_google_token
from app.auth.session import COOKIE_NAME, read_session_token
from app.config import Settings, get_settings
from app.core.errors import ApiError
from app.db import get_session
from app.models import User

GoogleVerifier = Callable[[str], GoogleIdentity]


def get_google_verifier(settings: Annotated[Settings, Depends(get_settings)]) -> GoogleVerifier:
    """Overridable in tests (`app.dependency_overrides`) so they never call Google."""
    return partial(verify_google_token, client_id=settings.google_client_id)


def current_user(
    settings: Annotated[Settings, Depends(get_settings)],
    db: Annotated[Session, Depends(get_session)],
    token: Annotated[str | None, Cookie(alias=COOKIE_NAME)] = None,
) -> User:
    user_id = read_session_token(token, settings)
    user = db.get(User, user_id)
    if user is None:  # account deleted after the cookie was issued
        raise ApiError(401, "not_authenticated", "Não autenticado.")
    return user
