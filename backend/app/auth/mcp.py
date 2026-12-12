"""Verify OAuth access tokens for the MCP resource against a configured issuer."""

import time
from typing import Annotated
from urllib.parse import quote_plus

import requests
from fastapi import Depends, Request
from mcp.server.auth.routes import build_resource_metadata_url
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.core.errors import ApiError
from app.db import get_session, retry_read
from app.models import User

READ_SCOPE = "workouts:read"


def _challenge(settings: Settings, error: str | None = None) -> dict[str, str]:
    assert settings.mcp_resource_url is not None
    metadata_url = build_resource_metadata_url(settings.mcp_resource_url)
    value = f'Bearer resource_metadata="{metadata_url}", scope="{READ_SCOPE}"'
    if error is not None:
        value += f', error="{error}"'
    return {"WWW-Authenticate": value, "Cache-Control": "no-store"}


def _introspect(token: str, settings: Settings) -> dict[str, object]:
    try:
        response = requests.post(
            str(settings.mcp_introspection_url),
            data={"token": token, "token_type_hint": "access_token"},
            auth=(
                quote_plus(settings.mcp_introspection_client_id),
                quote_plus(settings.mcp_introspection_client_secret.get_secret_value()),
            ),
            timeout=5,
            allow_redirects=False,
        )
        if response.status_code != 200:
            raise ValueError("introspection failed")
        claims = response.json()
        if not isinstance(claims, dict):
            raise ValueError("invalid introspection response")
        return claims
    except (requests.RequestException, ValueError) as exc:
        raise ApiError(503, "mcp_auth_unavailable", "Serviço de autorização indisponível.") from exc


def require_mcp_identity(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
    db: Annotated[Session, Depends(get_session)],
) -> None:
    """Accept only bearer credentials issued for this resource and an existing account."""
    parts = request.headers.get("authorization", "").split()
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise ApiError(401, "not_authenticated", "Não autenticado.", _challenge(settings))

    claims = _introspect(parts[1], settings)
    audience = claims.get("aud")
    audiences = audience if isinstance(audience, list) else [audience]
    issuer = claims.get("iss")
    expiry = claims.get("exp")
    google_sub = claims.get("google_sub")
    if (
        claims.get("active") is not True
        or str(settings.mcp_resource_url) not in audiences
        or (
            issuer is not None
            and issuer
            not in (str(settings.mcp_oauth_issuer), str(settings.mcp_oauth_issuer).rstrip("/"))
        )
        or type(expiry) is not int
        or expiry <= time.time()
        or not isinstance(google_sub, str)
        or not 1 <= len(google_sub) <= 255
    ):
        raise ApiError(
            401, "not_authenticated", "Não autenticado.", _challenge(settings, "invalid_token")
        )

    scope = claims.get("scope")
    if not isinstance(scope, str) or READ_SCOPE not in scope.split():
        raise ApiError(
            403,
            "insufficient_scope",
            "Acesso aos treinos não autorizado.",
            _challenge(settings, "insufficient_scope"),
        )

    user_id = retry_read(
        db, lambda: db.scalar(select(User.id).where(User.google_sub == google_sub))
    )
    if user_id is None:
        raise ApiError(
            401, "not_authenticated", "Não autenticado.", _challenge(settings, "invalid_token")
        )
    request.state.mcp_user_id = user_id
