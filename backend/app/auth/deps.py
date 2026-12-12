"""Auth dependencies. `current_user` is the only way a route obtains the user ID."""

from collections.abc import Callable
from functools import partial
from typing import Annotated

from fastapi import Cookie, Depends, Header, Request
from sqlalchemy.orm import Session

from app.auth.google import GoogleIdentity, verify_google_token
from app.auth.session import COOKIE_NAME, read_session_token
from app.config import Settings, get_settings
from app.core.errors import ApiError
from app.core.telemetry import set_user_id
from app.db import get_session, retry_read
from app.models import User

GoogleVerifier = Callable[[str], GoogleIdentity]


def get_google_verifier(settings: Annotated[Settings, Depends(get_settings)]) -> GoogleVerifier:
    """Overridable in tests (`app.dependency_overrides`) so they never call Google."""
    return partial(verify_google_token, client_id=settings.google_client_id)


def _session_user_id(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
    token: Annotated[str | None, Cookie(alias=COOKIE_NAME)] = None,
    x_expected_user: Annotated[str | None, Header()] = None,
) -> str:
    # Set only by the dedicated MCP route's bearer-token dependency.
    user_id = getattr(request.state, "mcp_user_id", None) or read_session_token(token, settings)
    # Tabs can share a cookie while keeping a different account in their in-memory state.
    if x_expected_user is not None and x_expected_user != user_id:
        raise ApiError(401, "not_authenticated", "Não autenticado.")
    return user_id


def current_user(
    user_id: Annotated[str, Depends(_session_user_id)],
    db: Annotated[Session, Depends(get_session)],
) -> User:
    user = retry_read(db, lambda: db.get(User, user_id))
    if user is None:  # account deleted after the cookie was issued
        raise ApiError(401, "not_authenticated", "Não autenticado.")
    set_user_id(user.id)
    return user


def throttle_writes(
    request: Request,
    user_id: Annotated[str, Depends(_session_user_id)],
) -> None:
    """Counts one write request against the session user's budget (ADR-11).

    Runs before the user lookup, so a client over the limit does not reach the database.
    """
    retry_after = request.app.state.rate_limiter.hit(user_id)
    if retry_after is not None:
        raise ApiError(
            429,
            "rate_limited",
            "Muitas requisições. Aguarde um instante e tente novamente.",
            headers={"Retry-After": str(retry_after)},
        )


def write_user(
    _throttle: Annotated[None, Depends(throttle_writes)],
    user: Annotated[User, Depends(current_user)],
) -> User:
    """`current_user` for routes that change data: same user, plus the per-user rate limit."""
    return user
