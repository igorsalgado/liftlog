"""Auth flow: Google login, session cookie, allow-list, CSRF header, dev login, errors."""

import datetime as dt
import logging
from collections.abc import Callable

import jwt
import pytest
from conftest import TEST_JWT_SECRET, FakeGoogle
from fastapi import Request
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import Engine, text

from app.auth.session import create_session_token
from app.config import Settings
from app.core.csrf import require_csrf_header
from app.core.errors import ApiError
from app.main import create_app

ME = "/api/v1/me"
GOOGLE = "/api/v1/auth/google"
LOGOUT = "/api/v1/auth/logout"
DEV_LOGIN = "/api/v1/auth/dev-login"
Maker = Callable[..., TestClient]


def _count_users(engine: Engine) -> int:
    with engine.connect() as connection:
        return connection.execute(text("SELECT COUNT(*) FROM users")).scalar_one()


def _set_cookie(response) -> str:  # type: ignore[no-untyped-def]
    values = response.headers.get_list("set-cookie")
    assert len(values) == 1
    return values[0]


def _login(api: TestClient, fake_google: FakeGoogle, **identity: object) -> dict:
    fake_google.add("good", **identity)  # type: ignore[arg-type]
    response = api.post(GOOGLE, json={"credential": "good"})
    assert response.status_code == 200, response.text
    return response.json()["user"]


# --- Google login -------------------------------------------------------------------


def test_google_login_creates_user_and_sets_cookie(
    api: TestClient, fake_google: FakeGoogle, migrated_engine: Engine
) -> None:
    fake_google.add("good", sub="sub-1", email="ana@example.com", name="Ana")
    response = api.post(GOOGLE, json={"credential": "good"})

    assert response.status_code == 200
    user = response.json()["user"]
    assert set(user) == {"id", "email", "name", "picture_url"}
    assert user["email"] == "ana@example.com"
    assert user["name"] == "Ana"
    assert user["picture_url"] == "https://img.example/ana.png"
    assert _count_users(migrated_engine) == 1

    cookie = _set_cookie(response).lower()
    assert cookie.startswith("session=")
    assert "httponly" in cookie
    assert "samesite=lax" in cookie
    assert "path=/api" in cookie
    assert f"max-age={30 * 24 * 3600}" in cookie
    assert "secure" not in cookie  # development is plain HTTP

    assert api.get(ME).json() == user  # the cookie authenticates the next request


@pytest.mark.parametrize(("env", "secure"), [("preview", True), ("production", True)])
def test_cookie_is_secure_outside_development(
    env: str,
    secure: bool,
    settings: Settings,
    migrated_engine: Engine,
    make_client: Maker,
    fake_google: FakeGoogle,
) -> None:
    variant = settings.model_copy(update={"env": env})
    api = make_client(migrated_engine, variant, csrf=True)
    fake_google.add("good")
    cookie = _set_cookie(api.post(GOOGLE, json={"credential": "good"})).lower()
    assert ("secure" in cookie.replace("samesite", "")) is secure
    assert "httponly" in cookie


def test_session_days_controls_max_age(
    settings: Settings, migrated_engine: Engine, make_client: Maker, fake_google: FakeGoogle
) -> None:
    api = make_client(migrated_engine, settings.model_copy(update={"session_days": 2}), csrf=True)
    fake_google.add("good")
    cookie = _set_cookie(api.post(GOOGLE, json={"credential": "good"})).lower()
    assert f"max-age={2 * 24 * 3600}" in cookie


def test_second_login_updates_profile_without_duplicating(
    api: TestClient, fake_google: FakeGoogle, migrated_engine: Engine
) -> None:
    first = _login(api, fake_google, sub="sub-1", email="old@example.com", name="Old")
    second = _login(api, fake_google, sub="sub-1", email="new@example.com", name="New")

    assert second["id"] == first["id"]
    assert second["email"] == "new@example.com"
    assert second["name"] == "New"
    assert _count_users(migrated_engine) == 1
    with migrated_engine.connect() as connection:
        last_login = connection.execute(text("SELECT last_login_at FROM users")).scalar_one()
    assert last_login is not None


def test_unverified_email_is_rejected(api: TestClient, fake_google: FakeGoogle) -> None:
    fake_google.add("unverified", email_verified=False)
    response = api.post(GOOGLE, json={"credential": "unverified"})
    assert response.status_code == 401
    assert response.json()["code"] == "invalid_google_token"


def test_unknown_token_is_rejected(api: TestClient, migrated_engine: Engine) -> None:
    response = api.post(GOOGLE, json={"credential": "garbage"})
    assert response.status_code == 401
    assert response.json() == {
        "detail": "Token inválido.",
        "code": "invalid_google_token",
    }
    assert _count_users(migrated_engine) == 0


# --- allow-list ---------------------------------------------------------------------


def _allow_list_client(
    settings: Settings, engine: Engine, make_client: Maker, allowed: list[str]
) -> TestClient:
    return make_client(engine, settings.model_copy(update={"allowed_emails": allowed}), csrf=True)


def test_email_outside_allow_list_is_forbidden_and_not_created(
    settings: Settings, migrated_engine: Engine, make_client: Maker, fake_google: FakeGoogle
) -> None:
    api = _allow_list_client(settings, migrated_engine, make_client, ["boss@example.com"])
    fake_google.add("good", email="ana@example.com")
    response = api.post(GOOGLE, json={"credential": "good"})
    assert response.status_code == 403
    assert response.json()["code"] == "email_not_allowed"
    assert "set-cookie" not in response.headers
    assert _count_users(migrated_engine) == 0


def test_email_in_allow_list_enters_case_insensitively(
    settings: Settings, migrated_engine: Engine, make_client: Maker, fake_google: FakeGoogle
) -> None:
    api = _allow_list_client(settings, migrated_engine, make_client, [" Ana@Example.COM "])
    fake_google.add("good", email="ana@example.com")
    assert api.post(GOOGLE, json={"credential": "good"}).status_code == 200
    assert _count_users(migrated_engine) == 1


def test_empty_allow_list_admits_any_verified_account(
    api: TestClient, fake_google: FakeGoogle
) -> None:
    _login(api, fake_google, email="anyone@example.org")


# --- session ------------------------------------------------------------------------


def test_me_without_cookie_is_unauthenticated(api: TestClient) -> None:
    response = api.get(ME)
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


def test_expired_session(api: TestClient, fake_google: FakeGoogle, settings: Settings) -> None:
    user = _login(api, fake_google)
    api.cookies.clear()
    long_ago = dt.datetime.now(dt.UTC) - dt.timedelta(days=settings.session_days + 1)
    token = create_session_token(user["id"], settings, now=long_ago)
    response = api.get(ME, headers={"Cookie": f"session={token}"})
    assert response.status_code == 401
    assert response.json()["code"] == "session_expired"


def test_tampered_cookie(api: TestClient, fake_google: FakeGoogle, settings: Settings) -> None:
    user = _login(api, fake_google)
    api.cookies.clear()
    header, payload, _ = create_session_token(user["id"], settings).split(".")
    forged = f"{header}.{payload}.{'A' * 43}"
    response = api.get(ME, headers={"Cookie": f"session={forged}"})
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


def test_cookie_signed_with_another_secret(
    api: TestClient, fake_google: FakeGoogle, settings: Settings
) -> None:
    user = _login(api, fake_google)
    api.cookies.clear()
    other = settings.model_copy(update={"jwt_secret": SecretStr("another-secret-" + "y" * 40)})
    token = create_session_token(user["id"], other)
    response = api.get(ME, headers={"Cookie": f"session={token}"})
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


def test_unsigned_token_is_rejected(
    api: TestClient, fake_google: FakeGoogle, settings: Settings
) -> None:
    user = _login(api, fake_google)
    api.cookies.clear()
    now = int(dt.datetime.now(dt.UTC).timestamp())
    token = jwt.encode(
        {"sub": user["id"], "iat": now, "exp": now + 3600}, key=None, algorithm="none"
    )
    response = api.get(ME, headers={"Cookie": f"session={token}"})
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


def test_token_without_expiry_is_rejected(
    api: TestClient, fake_google: FakeGoogle, settings: Settings
) -> None:
    user = _login(api, fake_google)
    api.cookies.clear()
    token = jwt.encode(
        {"sub": user["id"]}, settings.jwt_secret.get_secret_value(), algorithm="HS256"
    )
    response = api.get(ME, headers={"Cookie": f"session={token}"})
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


def test_session_of_deleted_user_is_unauthenticated(
    api: TestClient, fake_google: FakeGoogle, migrated_engine: Engine
) -> None:
    _login(api, fake_google)
    with migrated_engine.begin() as connection:
        connection.execute(text("DELETE FROM users"))
    response = api.get(ME)
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


@pytest.mark.parametrize(
    "headers",
    [{}, {"X-Expected-User": "other"}, {"X-Expected-User": "other", "Cookie": "session=bad"}],
)
def test_logout_clears_cookie_even_without_session(
    api: TestClient, headers: dict[str, str]
) -> None:
    response = api.post(LOGOUT, headers=headers)
    assert response.status_code == 204
    assert response.content == b""
    cookie = _set_cookie(response).lower()
    assert cookie.startswith("session=")
    assert "max-age=0" in cookie
    assert "path=/api" in cookie


def test_logout_ends_the_session(api: TestClient, fake_google: FakeGoogle) -> None:
    _login(api, fake_google)
    assert api.get(ME).status_code == 200
    assert api.post(LOGOUT).status_code == 204
    assert api.get(ME).status_code == 401


# --- CSRF header --------------------------------------------------------------------


@pytest.mark.parametrize("headers", [{}, {"X-Requested-With": "XMLHttpRequest"}])
@pytest.mark.parametrize("path", [LOGOUT, GOOGLE])
def test_post_without_csrf_header_is_forbidden(
    client: TestClient, path: str, headers: dict[str, str]
) -> None:
    # Checked before body validation: the empty body would otherwise be a 400.
    response = client.post(path, headers=headers)
    assert response.status_code == 403
    assert response.json()["code"] == "csrf_header_missing"


@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE"])
def test_csrf_dependency_guards_every_write_method(method: str) -> None:
    request = Request({"type": "http", "method": method, "headers": []})
    with pytest.raises(ApiError) as caught:
        require_csrf_header(request)
    assert (caught.value.status_code, caught.value.code) == (403, "csrf_header_missing")
    ok = Request({"type": "http", "method": method, "headers": [(b"x-requested-with", b"treino")]})
    require_csrf_header(ok)


def test_csrf_dependency_is_global_on_the_api_router(settings: Settings) -> None:
    app = create_app(settings.model_copy(update={"dev_login_enabled": True}))
    for route in app.routes:
        path = getattr(route, "path", "")
        if path.startswith("/api/v1/") and "docs" not in path and "openapi" not in path:
            dependants = [d.call for d in route.dependant.dependencies]  # type: ignore[attr-defined]
            assert require_csrf_header in dependants, path


def test_reads_do_not_need_csrf_header(client: TestClient) -> None:
    assert client.get("/api/v1/health").status_code in (200, 503)
    assert client.get(ME).status_code == 401  # reached auth, not blocked by CSRF


# --- dev login ----------------------------------------------------------------------


def _dev_client(settings: Settings, engine: Engine, make_client: Maker, **update: object):
    update.setdefault("dev_login_enabled", True)
    return make_client(engine, settings.model_copy(update=update), csrf=True)


def test_dev_login_creates_session(
    settings: Settings, migrated_engine: Engine, make_client: Maker
) -> None:
    api = _dev_client(settings, migrated_engine, make_client)
    response = api.post(DEV_LOGIN, json={"email": "  Dev@Example.com "})
    assert response.status_code == 200
    assert response.json()["user"]["email"] == "dev@example.com"
    assert "session=" in _set_cookie(response)
    assert api.get(ME).json()["email"] == "dev@example.com"
    with migrated_engine.connect() as connection:
        sub = connection.execute(text("SELECT google_sub FROM users")).scalar_one()
    assert sub == "dev:dev@example.com"
    # Logging in again does not duplicate.
    api.post(DEV_LOGIN, json={"email": "dev@example.com"})
    assert _count_users(migrated_engine) == 1


def test_dev_login_route_missing_when_disabled(api: TestClient, migrated_engine: Engine) -> None:
    response = api.post(DEV_LOGIN, json={"email": "dev@example.com"})
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"
    assert _count_users(migrated_engine) == 0


def test_dev_login_respects_allow_list(
    settings: Settings, migrated_engine: Engine, make_client: Maker
) -> None:
    api = _dev_client(settings, migrated_engine, make_client, allowed_emails=["boss@example.com"])
    response = api.post(DEV_LOGIN, json={"email": "dev@example.com"})
    assert response.status_code == 403
    assert response.json()["code"] == "email_not_allowed"
    assert _count_users(migrated_engine) == 0
    assert api.post(DEV_LOGIN, json={"email": "BOSS@example.com"}).status_code == 200


@pytest.mark.parametrize("email", ["", "not-an-email", "a@b", "a b@c.com", "@x.com"])
def test_dev_login_rejects_invalid_email(
    settings: Settings, migrated_engine: Engine, make_client: Maker, email: str
) -> None:
    api = _dev_client(settings, migrated_engine, make_client)
    response = api.post(DEV_LOGIN, json={"email": email})
    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"


# --- error format -------------------------------------------------------------------


def test_validation_error_becomes_400_without_echoing_input(api: TestClient) -> None:
    response = api.post(GOOGLE, json={"credential": ""})
    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "validation_error"
    assert body["detail"] == "Dados inválidos."
    assert body["errors"] == [{"field": "credential", "code": "string_too_short"}]

    missing = api.post(GOOGLE, json={}).json()
    assert missing["errors"] == [{"field": "credential", "code": "missing"}]


def test_unknown_route_uses_api_error_format(api: TestClient) -> None:
    response = api.get("/api/v1/nope")
    assert response.status_code == 404
    assert response.json() == {"detail": "Recurso não encontrado.", "code": "not_found"}


# --- startup validation -------------------------------------------------------------

GOOD_PROD = {"env": "production", "jwt_secret": "s" * 40, "google_client_id": "client-id"}


def test_production_accepts_valid_config(make_settings: Callable[..., Settings]) -> None:
    assert make_settings(**GOOD_PROD).env == "production"


@pytest.mark.parametrize(
    ("override", "message"),
    [
        ({"dev_login_enabled": True}, "DEV_LOGIN_ENABLED"),
        ({"jwt_secret": ""}, "JWT_SECRET must be set"),
        ({"jwt_secret": "   "}, "JWT_SECRET must be set"),
        ({"jwt_secret": "troque-por-openssl-rand-hex-32"}, "placeholder"),
        ({"jwt_secret": "x" * 31}, "at least 32"),
        ({"google_client_id": ""}, "GOOGLE_CLIENT_ID"),
    ],
)
def test_production_rejects_unsafe_config(
    make_settings: Callable[..., Settings], override: dict[str, object], message: str
) -> None:
    with pytest.raises(ValueError, match=message):
        make_settings(**{**GOOD_PROD, **override})


def test_create_app_fails_in_production_with_dev_login(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ENV", "production")
    monkeypatch.setenv("DEV_LOGIN_ENABLED", "true")
    monkeypatch.setenv("JWT_SECRET", "s" * 40)
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "client-id")
    with pytest.raises(ValueError, match="DEV_LOGIN_ENABLED"):
        create_app()


def test_empty_secret_in_development_is_ephemeral_and_warns(
    make_settings: Callable[..., Settings], caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.WARNING, logger="app.config"):
        first = make_settings(env="development", jwt_secret="")
        second = make_settings(env="development", jwt_secret="")
    assert len(first.jwt_secret.get_secret_value()) >= 32
    assert first.jwt_secret.get_secret_value() != second.jwt_secret.get_secret_value()
    assert "ephemeral" in caplog.text


GOOD_PREVIEW = {"env": "preview", "jwt_secret": "s" * 40}


@pytest.mark.parametrize(
    ("override", "message"),
    [
        ({"jwt_secret": ""}, "JWT_SECRET must be set when ENV=preview"),
        ({"jwt_secret": "troque-por-openssl-rand-hex-32"}, "placeholder"),
        ({"jwt_secret": "x" * 31}, "at least 32"),
    ],
)
def test_preview_requires_a_real_jwt_secret(
    make_settings: Callable[..., Settings], override: dict[str, object], message: str
) -> None:
    # Serverless previews: an ephemeral secret would differ per instance.
    with pytest.raises(ValueError, match=message):
        make_settings(**{**GOOD_PREVIEW, **override})


def test_preview_allows_dev_login_without_google_client_id(
    make_settings: Callable[..., Settings],
) -> None:
    settings = make_settings(**GOOD_PREVIEW, dev_login_enabled=True, google_client_id="")
    assert settings.env == "preview"
    assert settings.dev_login_enabled is True


def test_configured_secret_is_kept_and_silent(
    make_settings: Callable[..., Settings], caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.WARNING, logger="app.config"):
        secret = make_settings(jwt_secret=TEST_JWT_SECRET).jwt_secret
        assert secret.get_secret_value() == TEST_JWT_SECRET
    assert caplog.text == ""


# --- logs carry no PII --------------------------------------------------------------


def test_logs_do_not_contain_email_or_tokens(
    settings: Settings,
    migrated_engine: Engine,
    make_client: Maker,
    fake_google: FakeGoogle,
    caplog: pytest.LogCaptureFixture,
) -> None:
    email = "secret.person@example.com"
    credential = "credential-token-123"
    fake_google.add(credential, email=email, name="Secret Person")
    ok = make_client(migrated_engine, settings, csrf=True)
    denied = make_client(
        migrated_engine, settings.model_copy(update={"allowed_emails": ["x@y.com"]}), csrf=True
    )
    with caplog.at_level(logging.DEBUG):
        login = ok.post(GOOGLE, json={"credential": credential})
        forbidden = denied.post(GOOGLE, json={"credential": credential})
        ok.get(ME)
        ok.get(ME, headers={"Cookie": "session=garbage.value.here"})
    assert login.status_code == 200
    assert forbidden.status_code == 403

    session_token = ok.cookies.get("session")
    assert session_token
    for secret in (email, "Secret Person", credential, session_token, "garbage.value.here"):
        assert secret not in caplog.text
    assert "Login ok user_id=" in caplog.text
    assert "email_not_allowed" in caplog.text
