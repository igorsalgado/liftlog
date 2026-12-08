"""`verify_google_token` with the Google library mocked: no network."""

from typing import Any

import pytest

from app.auth import google
from app.core.errors import ApiError

CLIENT_ID = "client-id"


def _claims(**overrides: Any) -> dict[str, Any]:
    return {
        "sub": "123",
        "email": " Ana@Example.com ",
        "email_verified": True,
        "name": "Ana",
        "picture": "https://img.example/a.png",
        **overrides,
    }


def _patch(monkeypatch: pytest.MonkeyPatch, result: Any) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    def fake(token: str, request: object, audience: str | None = None) -> dict[str, Any]:
        calls.append({"token": token, "audience": audience})
        if isinstance(result, Exception):
            raise result
        return result

    monkeypatch.setattr(google.id_token, "verify_oauth2_token", fake)
    return calls


def test_valid_token_returns_identity_and_checks_audience(monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _patch(monkeypatch, _claims())
    identity = google.verify_google_token("tok", CLIENT_ID)
    assert calls == [{"token": "tok", "audience": CLIENT_ID}]
    assert identity.sub == "123"
    assert identity.email == "Ana@Example.com"
    assert identity.name == "Ana"
    assert identity.picture == "https://img.example/a.png"
    assert identity.email_verified is True


def test_library_error_is_hidden(monkeypatch: pytest.MonkeyPatch) -> None:
    _patch(monkeypatch, ValueError("Token expired, leaking-detail"))
    with pytest.raises(ApiError) as caught:
        google.verify_google_token("tok", CLIENT_ID)
    assert caught.value.status_code == 401
    assert caught.value.code == "invalid_google_token"
    assert "leaking-detail" not in caught.value.detail
    assert caught.value.__suppress_context__


@pytest.mark.parametrize(
    "claims",
    [
        _claims(email_verified=False),
        _claims(email_verified=None),
        _claims(email_verified="false"),
        _claims(sub=""),
        _claims(email=""),
    ],
)
def test_incomplete_or_unverified_claims_are_rejected(
    monkeypatch: pytest.MonkeyPatch, claims: dict[str, Any]
) -> None:
    _patch(monkeypatch, claims)
    with pytest.raises(ApiError) as caught:
        google.verify_google_token("tok", CLIENT_ID)
    assert caught.value.code == "invalid_google_token"


def test_string_true_email_verified_is_accepted(monkeypatch: pytest.MonkeyPatch) -> None:
    _patch(monkeypatch, _claims(email_verified="true"))
    assert google.verify_google_token("tok", CLIENT_ID).email_verified is True


def test_missing_client_id_fails_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _patch(monkeypatch, _claims())
    with pytest.raises(ApiError) as caught:
        google.verify_google_token("tok", "")
    assert caught.value.status_code == 503
    assert calls == []  # never validated without an audience
