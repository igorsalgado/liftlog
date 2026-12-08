"""Own session: HS256 JWT in the `session` cookie (CONTRACT section 8)."""

import datetime as dt

import jwt
from fastapi import Response

from app.config import Settings
from app.core.errors import ApiError

COOKIE_NAME = "session"
COOKIE_PATH = "/api"
_ALGORITHM = "HS256"


def create_session_token(user_id: str, settings: Settings, now: dt.datetime | None = None) -> str:
    issued = now or dt.datetime.now(dt.UTC)
    expires = issued + dt.timedelta(days=settings.session_days)
    claims = {"sub": user_id, "iat": int(issued.timestamp()), "exp": int(expires.timestamp())}
    return jwt.encode(claims, settings.jwt_secret.get_secret_value(), algorithm=_ALGORITHM)


def read_session_token(token: str | None, settings: Settings) -> str:
    """Return the user ID in the token, or raise 401 (`session_expired` / `not_authenticated`)."""
    if not token:
        raise _not_authenticated()
    try:
        claims = jwt.decode(
            token,
            settings.jwt_secret.get_secret_value(),
            algorithms=[_ALGORITHM],
            options={"require": ["sub", "iat", "exp"]},
        )
    except jwt.ExpiredSignatureError:
        raise ApiError(401, "session_expired", "Sessão expirada. Entre novamente.") from None
    except jwt.InvalidTokenError:
        raise _not_authenticated() from None
    sub = claims.get("sub")
    if not isinstance(sub, str) or not sub:
        raise _not_authenticated()
    return sub


def _not_authenticated() -> ApiError:
    return ApiError(401, "not_authenticated", "Não autenticado.")


def _cookie_secure(settings: Settings) -> bool:
    # Preview deployments are HTTPS too; only local development is plain HTTP.
    return settings.env != "development"


def set_session_cookie(response: Response, token: str, settings: Settings) -> None:
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=settings.session_days * 24 * 3600,
        path=COOKIE_PATH,
        httponly=True,
        samesite="lax",
        secure=_cookie_secure(settings),
    )


def clear_session_cookie(response: Response, settings: Settings) -> None:
    response.delete_cookie(
        COOKIE_NAME,
        path=COOKIE_PATH,
        httponly=True,
        samesite="lax",
        secure=_cookie_secure(settings),
    )
