"""CSRF mitigation for state-changing routes (CONTRACT section 11).

`SameSite=Lax` plus a custom header: a cross-site form or simple fetch cannot set
`X-Requested-With`, and a cross-origin request carrying it needs a CORS preflight,
which this API never grants.
"""

from fastapi import Request

from app.core.errors import ApiError

CSRF_HEADER = "X-Requested-With"
CSRF_VALUE = "treino"
_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


def require_csrf_header(request: Request) -> None:
    """Global dependency of the `/api/v1` router; safe methods are exempt."""
    if request.method in _SAFE_METHODS:
        return
    if request.headers.get(CSRF_HEADER) != CSRF_VALUE:
        raise ApiError(403, "csrf_header_missing", "Cabeçalho de segurança ausente.")
