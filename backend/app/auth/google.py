"""Google ID token verification (CONTRACT section 8).

Kept free of FastAPI so it can be reused and replaced in tests through the
`get_google_verifier` dependency (see `app.auth.deps`).
"""

import logging
from dataclasses import dataclass

from google.auth.transport import requests as google_requests
from google.oauth2 import id_token

from app.core.errors import ApiError

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class GoogleIdentity:
    sub: str
    email: str
    name: str | None
    picture: str | None
    email_verified: bool


def _invalid() -> ApiError:
    return ApiError(401, "invalid_google_token", "Não foi possível validar o login do Google.")


def verify_google_token(credential: str, client_id: str) -> GoogleIdentity:
    """Validate an ID token and return the identity, or raise `401 invalid_google_token`.

    `verify_oauth2_token` checks signature, issuer and expiry, and the audience against
    `client_id`. Without a client ID it would skip the audience check, so a missing
    configuration fails closed instead.
    """
    if not client_id:
        logger.error("GOOGLE_CLIENT_ID is not configured; Google login is unavailable")
        raise ApiError(503, "google_not_configured", "Login com Google indisponível.")
    try:
        claims = id_token.verify_oauth2_token(
            credential, google_requests.Request(), audience=client_id
        )
    except Exception as exc:
        # Log only the exception type: the library message may echo token contents.
        logger.warning("Google token rejected (%s)", type(exc).__name__)
        raise _invalid() from None

    sub = claims.get("sub")
    email = claims.get("email")
    if not isinstance(sub, str) or not sub or not isinstance(email, str) or not email:
        logger.warning("Google token rejected (missing sub or email)")
        raise _invalid()
    if claims.get("email_verified") not in (True, "true"):
        logger.warning("Google token rejected (e-mail not verified)")
        raise _invalid()
    return GoogleIdentity(
        sub=sub,
        email=email.strip(),
        name=claims.get("name"),
        picture=claims.get("picture"),
        email_verified=True,
    )
