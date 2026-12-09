"""B-58: the request log line and the `Server-Timing` header (app/core/telemetry.py)."""

import logging
import re
from collections.abc import Callable

import pytest
from conftest import FakeGoogle
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sync_rows import payload, routine

from app.config import Settings

HEADER = re.compile(r"^db;dur=\d+\.\d, total;dur=\d+\.\d$")
LINE = re.compile(
    r"^request method=(?P<method>[A-Z]+) path=(?P<path>\S+) status=(?P<status>\d+) "
    r"db_stmts=(?P<stmts>\d+) db_ms=\d+\.\d total_ms=\d+\.\d user_id=(?P<user>\S+)"
    r"(?: sync_in=(?P<sync_in>\d+) sync_out=(?P<sync_out>\d+) sync_more=(?P<sync_more>[01]))?$"
)
SECRET_EMAIL = "pii.person@example.com"
SECRET_NAME = "Pessoa Sigilosa"


def request_lines(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [r.getMessage() for r in caplog.records if r.name == "app.request"]


@pytest.fixture
def logged_in(
    migrated_engine: Engine, make_client: Callable[..., TestClient], fake_google: FakeGoogle
) -> tuple[TestClient, str]:
    fake_google.add("tok-secret", sub="google-sub-secret", email=SECRET_EMAIL, name=SECRET_NAME)
    client = make_client(migrated_engine, csrf=True)
    response = client.post("/api/v1/auth/google", json={"credential": "tok-secret"})
    assert response.status_code == 200
    return client, response.json()["user"]["id"]


# --- the log line --------------------------------------------------------------------


def test_the_log_line_has_no_personal_data_and_carries_only_the_internal_user_id(
    logged_in: tuple[TestClient, str], caplog: pytest.LogCaptureFixture
) -> None:
    client, user_id = logged_in
    caplog.set_level(logging.INFO, logger="app.request")
    exercise, workout, sets = routine(user_id, name="Supino Sigiloso")

    client.get("/api/v1/me")
    client.get("/api/v1/exercises", params={"q": "supino sigiloso", "today": "2026-12-07"})
    client.post("/api/v1/sync", json=payload(exercises=[exercise], workouts=[workout], sets=sets))
    client.get("/api/v1/export", params={"days": 1, "today": "2026-12-07"})

    lines = request_lines(caplog)
    assert len(lines) == 4
    everything = "\n".join(lines)
    for secret in (
        SECRET_EMAIL,
        SECRET_NAME,
        "google-sub-secret",
        "tok-secret",
        "Sigiloso",
        "sigiloso",
        "q=",
        "today",
        "2026-12-07",  # a query value or a body field must never reach the log
        "weight",
        "cookie",
        "treino",  # the CSRF header value and the session cookie name
    ):
        assert secret.lower() not in everything.lower(), secret
    for line in lines:
        match = LINE.match(line)
        assert match is not None, line
        assert match["user"] == user_id
        if match["path"] == "/sync":
            assert match["sync_in"] == match["sync_out"] == str(2 + len(sets))
            assert match["sync_more"] == "0"


def test_unauthenticated_and_unmatched_requests_log_a_dash_and_no_url_data(
    api: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="app.request")
    api.get("/api/v1/me", params={"token": "do-not-log"})
    api.get("/api/v1/does/not/exist/123", params={"email": SECRET_EMAIL})

    me, missing = (LINE.match(line) for line in request_lines(caplog))
    assert me is not None and missing is not None
    assert (me["path"], me["status"], me["user"]) == ("/me", "401", "-")
    assert (missing["path"], missing["status"], missing["user"]) == ("unmatched", "404", "-")
    text = "\n".join(request_lines(caplog))
    assert "do-not-log" not in text and "123" not in text and SECRET_EMAIL not in text


def test_the_path_is_the_route_template_not_the_requested_url(
    logged_in: tuple[TestClient, str], caplog: pytest.LogCaptureFixture
) -> None:
    client, _ = logged_in
    caplog.set_level(logging.INFO, logger="app.request")
    client.get("/api/v1/workouts", params={"from": "2026-12-01", "to": "2026-12-31"})
    client.get("/api/v1/records?x=1")

    paths = [LINE.match(line)["path"] for line in request_lines(caplog)]  # type: ignore[index]
    assert paths == ["/workouts", "/records"]


def test_the_counter_counts_each_request_on_its_own(
    logged_in: tuple[TestClient, str], caplog: pytest.LogCaptureFixture
) -> None:
    client, _ = logged_in
    caplog.set_level(logging.INFO, logger="app.request")
    for _ in range(3):
        assert client.get("/api/v1/health").status_code == 200

    counts = [int(LINE.match(line)["stmts"]) for line in request_lines(caplog)]  # type: ignore[index]
    assert counts == [1, 1, 1]  # not 1, 2, 3: nothing leaks between requests


def test_empty_period_export_and_records_stay_within_statement_budget(
    logged_in: tuple[TestClient, str], caplog: pytest.LogCaptureFixture
) -> None:
    client, user_id = logged_in
    exercise, workout, sets = routine(user_id, name="Supino")
    assert (
        client.post(
            "/api/v1/sync", json=payload(exercises=[exercise], workouts=[workout], sets=sets)
        ).status_code
        == 200
    )
    caplog.set_level(logging.INFO, logger="app.request")
    caplog.clear()

    assert (
        client.get("/api/v1/export", params={"days": 3, "today": "2026-12-30"}).status_code == 200
    )
    assert client.get("/api/v1/records").status_code == 200

    counts = [int(LINE.match(line)["stmts"]) for line in request_lines(caplog)]  # type: ignore[index]
    assert counts == [2, 2]


# --- Server-Timing -------------------------------------------------------------------


@pytest.mark.parametrize(
    ("env", "flag", "present"),
    [
        ("development", False, True),
        ("preview", False, True),
        ("production", False, False),
        ("production", True, True),
    ],
)
def test_server_timing_header_depends_on_the_environment(
    env: str,
    flag: bool,
    present: bool,
    settings: Settings,
    migrated_engine: Engine,
    make_client: Callable[..., TestClient],
) -> None:
    variant = settings.model_copy(update={"env": env, "server_timing": flag})
    client = make_client(migrated_engine, variant, csrf=True)

    response = client.get("/api/v1/health")

    assert response.status_code == 200
    header = response.headers.get("server-timing")
    if present:
        assert header is not None and HEADER.match(header), header
    else:
        assert header is None


def test_server_timing_is_also_sent_on_error_responses(api: TestClient) -> None:
    for response in (api.get("/api/v1/me"), api.get("/api/v1/does-not-exist")):
        assert response.status_code in (401, 404)
        assert HEADER.match(response.headers["server-timing"])


def test_server_timing_carries_no_identifiers(
    logged_in: tuple[TestClient, str],
) -> None:
    client, user_id = logged_in
    header = client.get("/api/v1/me").headers["server-timing"]
    assert user_id not in header and SECRET_EMAIL not in header
