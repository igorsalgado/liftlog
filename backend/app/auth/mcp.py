"""First-party OAuth grants for the LiftLog MCP resource."""

import hashlib
import hmac
import re
import time
from contextlib import contextmanager
from secrets import token_urlsafe
from typing import Annotated, Any, Literal
from urllib.parse import urlencode, urlsplit

import jwt
from fastapi import Depends, Request
from mcp.server.auth.provider import (
    AccessToken,
    AuthorizationCode,
    AuthorizationParams,
    AuthorizeError,
    RefreshToken,
    RegistrationError,
    TokenError,
    construct_redirect_uri,
)
from mcp.server.auth.routes import build_resource_metadata_url
from mcp.shared.auth import OAuthClientInformationFull, OAuthToken
from pydantic import AnyHttpUrl, AnyUrl, BaseModel, ValidationError
from sqlalchemy import select, update
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.config import MCP_CONSENT_PATH, Settings, get_settings
from app.core.errors import ApiError
from app.db import get_session, retry_read
from app.models import User

READ_SCOPE = "workouts:read"
DRAFT_SCOPE = "workout_drafts:write"
SUPPORTED_SCOPES = (READ_SCOPE, DRAFT_SCOPE)
LEGACY_SCOPE = [READ_SCOPE]
CODE_SECONDS = 300
ACCESS_SECONDS = 3600
REFRESH_SECONDS = 90 * 24 * 3600
OPEN_SESSION = contextmanager(get_session)


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


class ClientMetadata(BaseModel):
    redirect_uris: list[AnyUrl]
    client_name: str | None
    token_endpoint_auth_method: Literal["none", "client_secret_post", "client_secret_basic"]


class PendingAuthorization(BaseModel):
    client_id: str
    params: AuthorizationParams


class McpOAuth:
    """The SDK handles the wire protocol, including redirect matching and S256 PKCE.

    Clients are signed registrations. A user's two hashes support a pending code and one
    active connection. Conditional updates make code exchange and refresh single-use.
    """

    def __init__(self, settings: Settings, resource_url: AnyHttpUrl):
        self.resource_url = resource_url
        url = urlsplit(str(resource_url))
        self.issuer = AnyHttpUrl(f"{url.scheme}://{url.netloc}/")
        self._root_key = settings.jwt_secret.get_secret_value().encode()
        self._allowed_redirects = {str(uri) for uri in settings.mcp_redirect_uris}

    def _key(self, purpose: str) -> bytes:
        return hmac.digest(self._root_key, f"liftlog-mcp:{purpose}".encode(), "sha256")

    def _seal(self, purpose: str, claims: dict[str, Any], ttl: int | None = None) -> str:
        now = int(time.time())
        payload = {
            **claims,
            "iss": str(self.issuer),
            "aud": str(self.resource_url),
            "iat": now,
            "jti": token_urlsafe(24),
        }
        if ttl is not None:
            payload["exp"] = now + ttl
        return jwt.encode(payload, self._key(purpose), algorithm="HS256")

    def _open(self, purpose: str, token: str) -> dict[str, Any] | None:
        if len(token) > 8192:
            return None
        required = ["iss", "aud", "iat", "jti"]
        if purpose != "client":
            required.append("exp")
        try:
            return jwt.decode(
                token,
                self._key(purpose),
                algorithms=["HS256"],
                issuer=str(self.issuer),
                audience=str(self.resource_url),
                options={"require": required},
            )
        except jwt.InvalidTokenError:
            return None

    def _client_secret(self, client_id: str) -> str:
        return hmac.digest(self._key("client-secret"), client_id.encode(), "sha256").hex()

    async def register_client(self, client_info: OAuthClientInformationFull) -> None:
        redirects = client_info.redirect_uris or []
        if not redirects or any(str(uri) not in self._allowed_redirects for uri in redirects):
            raise RegistrationError("invalid_redirect_uri", "Callback OAuth não autorizado.")
        method = client_info.token_endpoint_auth_method or "client_secret_post"
        if method not in ("none", "client_secret_post", "client_secret_basic"):
            raise RegistrationError("invalid_client_metadata", "Autenticação de cliente inválida.")
        name = (client_info.client_name or "").strip()[:80] or None
        data = {
            "redirect_uris": list(dict.fromkeys(map(str, redirects))),
            "client_name": name,
            "token_endpoint_auth_method": method,
        }
        client_id = self._seal("client", data)
        client_info.client_id = client_id
        client_info.client_name = name
        client_info.scope = " ".join(SUPPORTED_SCOPES)
        client_info.client_secret = None if method == "none" else self._client_secret(client_id)

    async def get_client(self, client_id: str) -> OAuthClientInformationFull | None:
        return self._get_client(client_id)

    def _get_client(self, client_id: str) -> OAuthClientInformationFull | None:
        claims = self._open("client", client_id)
        if claims is None:
            return None
        metadata = ClientMetadata.model_validate(claims)
        if any(str(uri) not in self._allowed_redirects for uri in metadata.redirect_uris):
            return None
        return OAuthClientInformationFull(
            client_id=client_id,
            client_id_issued_at=claims["iat"],
            client_secret=(
                None
                if metadata.token_endpoint_auth_method == "none"
                else self._client_secret(client_id)
            ),
            redirect_uris=metadata.redirect_uris,
            client_name=metadata.client_name,
            token_endpoint_auth_method=metadata.token_endpoint_auth_method,
            scope=" ".join(SUPPORTED_SCOPES),
        )

    async def authorize(
        self, client: OAuthClientInformationFull, params: AuthorizationParams
    ) -> str:
        if params.resource not in (None, str(self.resource_url)):
            raise AuthorizeError("invalid_request", "Recurso OAuth inválido.")
        if not re.fullmatch(r"[A-Za-z0-9_-]{43}", params.code_challenge):
            raise AuthorizeError("invalid_request", "Desafio PKCE inválido.")
        if params.state is not None and len(params.state) > 1024:
            raise AuthorizeError("invalid_request", "Estado OAuth inválido.")
        assert client.client_id is not None
        pending = PendingAuthorization(client_id=client.client_id, params=params)
        request = self._seal("consent", pending.model_dump(mode="json"), CODE_SECONDS)
        return f"{str(self.issuer).rstrip('/')}{MCP_CONSENT_PATH}?{urlencode({'pedido': request})}"

    def load_consent(self, request: str) -> tuple[PendingAuthorization, OAuthClientInformationFull]:
        claims = self._open("consent", request)
        if claims is None:
            raise ApiError(400, "mcp_consent_expired", "Pedido inválido ou expirado.")
        try:
            pending = PendingAuthorization.model_validate(claims)
        except ValidationError as error:
            raise ApiError(400, "mcp_consent_expired", "Pedido inválido ou expirado.") from error
        client = self._get_client(pending.client_id)
        if client is None:
            raise ApiError(400, "mcp_client_invalid", "Conector OAuth inválido.")
        return pending, client

    def decide(
        self, db: Session, user: User, request: str, approve: bool, *, allow_drafts: bool
    ) -> str:
        pending, _ = self.load_consent(request)
        params = pending.params
        callback = str(params.redirect_uri)
        if not approve:
            return construct_redirect_uri(callback, error="access_denied", state=params.state)

        scopes = [READ_SCOPE]
        if allow_drafts and DRAFT_SCOPE in (params.scopes or []):
            scopes.append(DRAFT_SCOPE)
        code = self._seal(
            "code",
            {
                "sub": user.id,
                "client": pending.client_id,
                "redirect_uri": callback,
                "redirect_uri_provided_explicitly": params.redirect_uri_provided_explicitly,
                "code_challenge": params.code_challenge,
                "scopes": scopes,
            },
            CODE_SECONDS,
        )
        db.execute(update(User).where(User.id == user.id).values(mcp_pending_code_hash=_hash(code)))
        db.commit()
        return construct_redirect_uri(callback, code=code, state=params.state)

    async def load_authorization_code(
        self, client: OAuthClientInformationFull, authorization_code: str
    ) -> AuthorizationCode | None:
        claims = self._open("code", authorization_code)
        if claims is None or claims["client"] != client.client_id:
            return None
        return AuthorizationCode(
            code=authorization_code,
            client_id=claims["client"],
            subject=claims["sub"],
            scopes=claims.get("scopes", LEGACY_SCOPE),
            expires_at=claims["exp"],
            code_challenge=claims["code_challenge"],
            redirect_uri=AnyUrl(claims["redirect_uri"]),
            redirect_uri_provided_explicitly=claims["redirect_uri_provided_explicitly"],
            resource=str(self.resource_url),
        )

    def _exchange(
        self, subject: str, client_id: str, credential: str, scopes: list[str], *, is_refresh: bool
    ) -> OAuthToken:
        scopes = list(dict.fromkeys(scopes))
        scope = " ".join(scopes)
        claims = {"sub": subject, "client": client_id, "scopes": scopes}
        refresh = self._seal("refresh", claims, REFRESH_SECONDS)
        refresh_hash = _hash(refresh)
        access = self._seal("access", {**claims, "grant": refresh_hash}, ACCESS_SECONDS)

        expected = User.mcp_refresh_token_hash if is_refresh else User.mcp_pending_code_hash
        values: dict[str, str | None] = {
            "mcp_refresh_token_hash": refresh_hash,
            "mcp_granted_scopes": scope,
        }
        if not is_refresh:
            values["mcp_pending_code_hash"] = None
        with OPEN_SESSION() as db:
            updated = db.execute(
                update(User)
                .where(User.id == subject, expected == _hash(credential))
                .values(**values)
                .returning(User.id)
            ).scalar_one_or_none()
            db.commit()
        if updated is None:
            raise TokenError("invalid_grant", "Credencial expirada, usada ou revogada.")
        return OAuthToken(
            access_token=access,
            refresh_token=refresh,
            scope=scope,
            expires_in=ACCESS_SECONDS,
        )

    async def exchange_authorization_code(
        self, client: OAuthClientInformationFull, authorization_code: AuthorizationCode
    ) -> OAuthToken:
        assert authorization_code.subject is not None and client.client_id is not None
        return await run_in_threadpool(
            self._exchange,
            authorization_code.subject,
            client.client_id,
            authorization_code.code,
            authorization_code.scopes,
            is_refresh=False,
        )

    async def load_refresh_token(
        self, client: OAuthClientInformationFull, refresh_token: str
    ) -> RefreshToken | None:
        claims = self._open("refresh", refresh_token)
        if claims is None or claims["client"] != client.client_id:
            return None
        return RefreshToken(
            token=refresh_token,
            client_id=claims["client"],
            subject=claims["sub"],
            scopes=claims.get("scopes", LEGACY_SCOPE),
            expires_at=claims["exp"],
            resource=str(self.resource_url),
        )

    async def exchange_refresh_token(
        self, client: OAuthClientInformationFull, refresh_token: RefreshToken, scopes: list[str]
    ) -> OAuthToken:
        assert refresh_token.subject is not None and client.client_id is not None
        return await run_in_threadpool(
            self._exchange,
            refresh_token.subject,
            client.client_id,
            refresh_token.token,
            scopes,
            is_refresh=True,
        )

    def _access(self, db: Session, token: str) -> AccessToken | None:
        claims = self._open("access", token)
        if claims is None:
            return None

        user_id = retry_read(
            db,
            lambda: db.scalar(
                select(User.id).where(
                    User.id == claims["sub"], User.mcp_refresh_token_hash == claims["grant"]
                )
            ),
        )
        if user_id is None:
            return None
        return AccessToken(
            token=token,
            client_id=claims["client"],
            subject=user_id,
            scopes=claims.get("scopes", LEGACY_SCOPE),
            expires_at=claims["exp"],
            resource=str(self.resource_url),
            claims={"grant": claims["grant"]},
        )

    def _load_access_token(self, token: str) -> AccessToken | None:
        with OPEN_SESSION() as db:
            return self._access(db, token)

    async def load_access_token(self, token: str) -> AccessToken | None:
        return await run_in_threadpool(self._load_access_token, token)

    @staticmethod
    def _revoke(user_id: str, refresh_hash: str) -> None:
        with OPEN_SESSION() as db:
            db.execute(
                update(User)
                .where(User.id == user_id, User.mcp_refresh_token_hash == refresh_hash)
                .values(mcp_refresh_token_hash=None, mcp_granted_scopes=None)
            )
            db.commit()

    async def revoke_token(self, token: AccessToken | RefreshToken) -> None:
        assert token.subject is not None
        if isinstance(token, RefreshToken):
            refresh_hash = _hash(token.token)
        else:
            assert token.claims is not None
            refresh_hash = token.claims["grant"]
        await run_in_threadpool(self._revoke, token.subject, refresh_hash)


def require_mcp_identity(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
    db: Annotated[Session, Depends(get_session)],
) -> None:
    resource_url = settings.effective_mcp_url
    assert resource_url is not None
    parts = request.headers.get("authorization", "").split()
    provider: McpOAuth = request.app.state.mcp_oauth
    token = (
        provider._access(db, parts[1]) if len(parts) == 2 and parts[0].lower() == "bearer" else None
    )
    if token is None:
        metadata = build_resource_metadata_url(resource_url)
        advertised = " ".join(SUPPORTED_SCOPES)
        raise ApiError(
            401,
            "not_authenticated",
            "Acesse o LiftLog para autorizar a leitura dos treinos.",
            {
                "WWW-Authenticate": f'Bearer resource_metadata="{metadata}", scope="{advertised}"',
                "Cache-Control": "no-store",
            },
        )
    request.state.mcp_user_id = token.subject
    request.state.mcp_scopes = frozenset(token.scopes)
