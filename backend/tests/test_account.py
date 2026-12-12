"""Account routes: `DELETE /me` (cascade, session end) and `GET /me/export` (LGPD export)."""

import logging
import uuid
from collections.abc import Callable
from typing import Any

import pytest
from conftest import FakeGoogle
from fastapi.testclient import TestClient
from sqlalchemy import Engine, delete, func, select
from sqlalchemy.orm import Session
from sync_rows import iso, payload, routine

from app.config import Settings
from app.models import Exercise, User, Workout, WorkoutSet

ME = "/api/v1/me"
EXPORT = "/api/v1/me/export"
SYNC = "/api/v1/sync"
GOOGLE = "/api/v1/auth/google"
Maker = Callable[..., TestClient]
OWNED = (Exercise, Workout, WorkoutSet)


def _login(client: TestClient, fake_google: FakeGoogle, name: str = "ana") -> str:
    fake_google.add(f"tok-{name}", sub=f"sub-{name}", email=f"{name}@example.com")
    response = client.post(GOOGLE, json={"credential": f"tok-{name}"})
    assert response.status_code == 200, response.text
    return str(response.json()["user"]["id"])


def _push_routine(client: TestClient, user_id: str, n_sets: int = 2, **kwargs: Any) -> None:
    exercise, workout, sets = routine(user_id, n_sets=n_sets, **kwargs)
    response = client.post(SYNC, json=payload(exercises=[exercise], workouts=[workout], sets=sets))
    assert response.status_code == 200, response.text
    assert response.json()["rejected"] == []


def _counts(engine: Engine, user_id: str) -> dict[str, int]:
    with Session(engine) as session:
        counts = {
            model.__name__: session.scalar(
                select(func.count()).select_from(model).where(model.user_id == user_id)
            )
            for model in OWNED
        }
        counts["User"] = session.scalar(
            select(func.count()).select_from(User).where(User.id == user_id)
        )
    return {name: int(value or 0) for name, value in counts.items()}


# --- DELETE /me ---------------------------------------------------------------------


def test_delete_me_removes_the_user_and_only_their_data(
    migrated_engine: Engine, make_client: Maker, fake_google: FakeGoogle
) -> None:
    ana = make_client(migrated_engine, csrf=True)
    bia = make_client(migrated_engine, csrf=True)
    ana_id, bia_id = _login(ana, fake_google, "ana"), _login(bia, fake_google, "bia")
    _push_routine(ana, ana_id, n_sets=3)
    _push_routine(bia, bia_id, n_sets=2)
    assert _counts(migrated_engine, ana_id) == {
        "Exercise": 1, "Workout": 1, "WorkoutSet": 3, "User": 1,
    }  # fmt: skip

    response = ana.delete(ME)

    assert response.status_code == 204
    assert response.content == b""
    assert _counts(migrated_engine, ana_id) == dict.fromkeys(
        ("Exercise", "Workout", "WorkoutSet", "User"), 0
    )
    assert _counts(migrated_engine, bia_id) == {
        "Exercise": 1, "Workout": 1, "WorkoutSet": 2, "User": 1,
    }  # fmt: skip
    assert bia.get(ME).json()["id"] == bia_id


def test_delete_me_clears_the_cookie_like_logout(api: TestClient, fake_google: FakeGoogle) -> None:
    _login(api, fake_google)
    deleted = api.delete(ME)
    logout = api.post("/api/v1/auth/logout")
    cookie = deleted.headers["set-cookie"]
    assert cookie == logout.headers["set-cookie"]
    assert cookie.startswith('session=""') or cookie.startswith("session=;")
    assert "Max-Age=0" in cookie
    assert "Path=/api" in cookie
    assert "HttpOnly" in cookie


def test_old_cookie_is_refused_after_deletion(api: TestClient, fake_google: FakeGoogle) -> None:
    _login(api, fake_google)
    token = api.cookies["session"]
    assert api.delete(ME).status_code == 204

    for method, url in (("GET", ME), ("GET", EXPORT), ("POST", SYNC), ("DELETE", ME)):
        response = api.request(method, url, headers={"Cookie": f"session={token}"}, json=None)
        assert response.status_code == 401, (method, url)
        assert response.json()["code"] == "not_authenticated"


def test_delete_me_requires_a_session_and_the_csrf_header(
    migrated_engine: Engine, make_client: Maker, fake_google: FakeGoogle
) -> None:
    anonymous = make_client(migrated_engine, csrf=True)
    assert anonymous.delete(ME).status_code == 401

    ana = make_client(migrated_engine, csrf=False)
    fake_google.add("tok", sub="s", email="ana@example.com")
    login = ana.post(GOOGLE, json={"credential": "tok"}, headers={"X-Requested-With": "treino"})
    assert login.status_code == 200
    refused = ana.delete(ME)
    assert refused.status_code == 403
    assert refused.json()["code"] == "csrf_header_missing"
    assert ana.get(ME).status_code == 200  # nothing was deleted


def test_a_deleted_user_can_sign_up_again_with_a_clean_slate(
    api: TestClient, fake_google: FakeGoogle, migrated_engine: Engine
) -> None:
    first_id = _login(api, fake_google)
    _push_routine(api, first_id)
    api.delete(ME)

    second_id = _login(api, fake_google)
    assert second_id != first_id
    assert api.get(EXPORT).json()["exercises"] == []


@pytest.mark.integration
def test_delete_me_cascade_on_the_libsql_server(
    server_engine: Engine, make_client: Maker, fake_google: FakeGoogle
) -> None:
    run = uuid.uuid4().hex[:8]
    ana = make_client(server_engine, csrf=True)
    bia = make_client(server_engine, csrf=True)
    ana_id = _login(ana, fake_google, f"ana-{run}")
    bia_id = _login(bia, fake_google, f"bia-{run}")
    try:
        _push_routine(ana, ana_id, n_sets=3)
        _push_routine(bia, bia_id, n_sets=2)

        assert ana.delete(ME).status_code == 204

        assert _counts(server_engine, ana_id) == dict.fromkeys(
            ("Exercise", "Workout", "WorkoutSet", "User"), 0
        )
        assert _counts(server_engine, bia_id) == {
            "Exercise": 1, "Workout": 1, "WorkoutSet": 2, "User": 1,
        }  # fmt: skip
    finally:
        with Session(server_engine) as session:
            session.execute(delete(User).where(User.id.in_([ana_id, bia_id])))
            session.commit()


# --- GET /me/export -----------------------------------------------------------------


def test_export_has_the_user_and_all_rows_including_tombstones(
    api: TestClient, fake_google: FakeGoogle
) -> None:
    user_id = _login(api, fake_google)
    exercise, workout, [kept, removed] = routine(user_id, n_sets=2)
    kept |= {"set_number": 1, "weight_kg": 20.1}
    removed |= {"set_number": 2, "deleted_at": iso(5), "updated_at": iso(5)}
    old_exercise = routine(user_id, n_sets=0, name="Remada")[0] | {"deleted_at": iso(6)}
    api.post(
        SYNC,
        json=payload(exercises=[exercise, old_exercise], workouts=[workout], sets=[kept, removed]),
    )

    response = api.get(EXPORT)

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert response.headers["content-disposition"] == 'attachment; filename="treino-dados.json"'
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert list(body) == [
        "user",
        "exercises",
        "workouts",
        "sets",
        "workout_plans",
        "workout_completions",
    ]
    assert set(body["user"]) == {"id", "email", "name", "picture_url", "created_at"}
    assert body["user"]["id"] == user_id
    assert body["user"]["email"] == "ana@example.com"
    assert body["user"]["created_at"].endswith("Z")

    # Same row shape as `/sync`, tombstones included.
    pulled = api.post(SYNC, json=payload()).json()["changes"]
    for entity in ("exercises", "workouts", "sets"):
        assert sorted(body[entity], key=lambda r: r["id"]) == sorted(
            pulled[entity], key=lambda r: r["id"]
        )
    assert len(body["exercises"]) == 2
    assert [row["deleted_at"] is not None for row in body["sets"]].count(True) == 1
    assert {row["weight_kg"] for row in body["sets"]} == {20.1, 20.0}
    assert '"weight_kg":20.1' in response.text.replace(" ", "")  # a JSON number, not "20.10"
    rows = [row for entity in ("exercises", "workouts", "sets") for row in body[entity]]
    assert all("user_id" not in row and "server_updated_at" not in row for row in rows)


def test_export_of_an_empty_account(api: TestClient, fake_google: FakeGoogle) -> None:
    _login(api, fake_google)
    body = api.get(EXPORT).json()
    assert all(
        body[key] == []
        for key in ("exercises", "workouts", "sets", "workout_plans", "workout_completions")
    )


def test_export_requires_a_session(api: TestClient) -> None:
    response = api.get(EXPORT)
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


# --- logs carry no PII --------------------------------------------------------------


def test_account_flows_log_no_email_token_or_row_content(
    settings: Settings,
    migrated_engine: Engine,
    make_client: Maker,
    fake_google: FakeGoogle,
    caplog: pytest.LogCaptureFixture,
) -> None:
    dev_settings = settings.model_copy(
        update={"dev_login_enabled": True, "rate_limit_per_minute": 2}
    )
    email, name, credential = "private.person@example.com", "Private Person", "cred-abc-123"
    fake_google.add(credential, sub="sub-priv", email=email, name=name)
    google = make_client(migrated_engine, dev_settings, csrf=True)
    dev = make_client(migrated_engine, dev_settings, csrf=True)
    dev_email = "dev.person@example.com"

    with caplog.at_level(logging.DEBUG):
        user_id = google.post(GOOGLE, json={"credential": credential}).json()["user"]["id"]
        dev.post("/api/v1/auth/dev-login", json={"email": dev_email})
        exercise, workout, sets = routine(user_id, name="Exercicio Secreto")
        google.post(SYNC, json=payload(exercises=[exercise], workouts=[workout], sets=sets))
        google.post(SYNC, json={"changes": "boom"})  # validation error
        google.get(ME)
        google.get(EXPORT)
        google.get(ME, headers={"Cookie": "session=garbage.value.here"})
        google.post(SYNC, json=payload())  # 429
        token = google.cookies["session"]
        deleted = google.delete(ME)

    assert deleted.status_code == 429  # budget of 2 is spent: still no PII in the log
    google.cookies.clear()
    fake_google.add("again", sub="sub-priv", email=email, name=name)
    with caplog.at_level(logging.DEBUG):
        fresh = make_client(migrated_engine, settings, csrf=True)
        fresh.post(GOOGLE, json={"credential": "again"})
        assert fresh.delete(ME).status_code == 204

    for secret in (
        email,
        name,
        dev_email,
        credential,
        token,
        dev.cookies["session"],
        "garbage.value.here",
        "Exercicio Secreto",
        settings.jwt_secret.get_secret_value(),
    ):
        assert secret not in caplog.text
    assert "Account deleted user_id=" in caplog.text


def test_secrets_never_show_in_settings_repr(settings: Settings) -> None:
    text = repr(settings) + str(settings) + str(settings.model_dump())
    assert settings.jwt_secret.get_secret_value() not in text
    assert "**********" in text
