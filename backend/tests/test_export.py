"""B-11: Markdown export (`app.services.export_md` and `GET /export`).

Every `shared/fixtures/export_*.md` is compared byte for byte. Mapping (docs/TESTING.md):
the fixture name says the workouts file, `today` and `days` it was generated from.
"""

import datetime as dt
from collections.abc import Callable
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from conftest import FakeGoogle
from fastapi.testclient import TestClient
from sqlalchemy import Engine, update
from sqlalchemy.orm import Session
from workout_fixtures import FIXTURES_DIR, add_set, load_workouts_fixture

from app.models import Exercise, User, Workout, WorkoutSet
from app.services.export_md import build_export, export_filename, format_weight, render_export

SINGLE = "workouts_2026-12-07.json"
MULTI = "workouts_multi.json"
EDITED = "workouts_edited.json"


@dataclass(frozen=True)
class Case:
    export: str
    workouts: str
    today: str
    days: int


CASES = [
    Case("export_single_days1.md", SINGLE, "2026-12-07", 1),
    Case("export_multi_days1.md", MULTI, "2026-12-07", 1),
    Case("export_multi_days3.md", MULTI, "2026-12-07", 3),
    Case("export_multi_days7.md", MULTI, "2026-12-07", 7),
    Case("export_multi_empty_day.md", MULTI, "2026-12-08", 1),
    Case("export_multi_empty_period.md", MULTI, "2026-12-20", 3),
    # B-40: `workouts_multi.json` after editing the History (see test_history_edit.py).
    Case("export_edited_days3.md", EDITED, "2026-12-05", 3),
    Case("export_edited_days7.md", EDITED, "2026-12-07", 7),
]
CASE_IDS = [case.export for case in CASES]
EDITED_CASES = [case for case in CASES if case.workouts == EDITED]
EDITED_CASE_IDS = [case.export for case in EDITED_CASES]


def expected_bytes(name: str) -> bytes:
    return (FIXTURES_DIR / name).read_bytes()


def test_every_export_fixture_is_covered() -> None:
    on_disk = sorted(p.name for p in Path(FIXTURES_DIR).glob("export_*.md"))
    assert on_disk == sorted(CASE_IDS)


def test_fixtures_use_lf_and_one_trailing_newline() -> None:
    for name in CASE_IDS:
        data = expected_bytes(name)
        assert b"\r" not in data
        assert data.endswith(b"\n") and not data.endswith(b"\n\n")


# --- pure formatting ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("weight", "text"),
    [
        ("30", "30"),
        ("30.00", "30"),
        ("2.5", "2,5"),
        ("12.25", "12,25"),
        ("12.50", "12,5"),
        ("0.5", "0,5"),
        ("100", "100"),
    ],
)
def test_format_weight(weight: str, text: str) -> None:
    assert format_weight(Decimal(weight)) == text


@pytest.mark.parametrize(
    ("today", "days", "name"),
    [
        ("2026-12-07", 1, "treino-2026-12-07.md"),
        ("2026-12-07", 7, "treinos-2026-12-01_07.md"),
        ("2026-12-03", 3, "treinos-2026-12-01_03.md"),
        ("2026-12-02", 7, "treinos-2026-11-26_2026-12-02.md"),
    ],
)
def test_export_filename(today: str, days: int, name: str) -> None:
    assert export_filename(dt.date.fromisoformat(today), days) == name


def test_render_rejects_unsupported_days() -> None:
    with pytest.raises(ValueError):
        render_export([], [], dt.date(2026, 12, 7), 2)


# --- fixtures through the service -----------------------------------------------------


@pytest.mark.parametrize("case", CASES, ids=CASE_IDS)
def test_service_matches_the_fixture_byte_for_byte(migrated_engine: Engine, case: Case) -> None:
    with Session(migrated_engine) as session:
        session.add(User(id="user-1", google_sub="s", email="a@example.com", name="A"))
        session.commit()
        load_workouts_fixture(session, "user-1", case.workouts)
        text = build_export(session, "user-1", dt.date.fromisoformat(case.today), case.days)
    assert text.encode("utf-8") == expected_bytes(case.export)


# --- route ----------------------------------------------------------------------------


@dataclass
class Me:
    client: TestClient
    user_id: str
    engine: Engine

    def get(self, **params: Any) -> Any:
        return self.client.get("/api/v1/export", params=params)

    def load(self, fixture: str) -> None:
        with Session(self.engine) as session:
            load_workouts_fixture(session, self.user_id, fixture)


@pytest.fixture
def ana(
    migrated_engine: Engine, make_client: Callable[..., TestClient], fake_google: FakeGoogle
) -> Me:
    fake_google.add("tok-ana", sub="sub-ana", email="ana@example.com", name="Ana")
    client = make_client(migrated_engine, csrf=True)
    response = client.post("/api/v1/auth/google", json={"credential": "tok-ana"})
    assert response.status_code == 200
    return Me(client, response.json()["user"]["id"], migrated_engine)


@pytest.mark.parametrize("case", CASES, ids=CASE_IDS)
def test_route_body_matches_the_fixture(ana: Me, case: Case) -> None:
    ana.load(case.workouts)
    response = ana.get(days=case.days, today=case.today)
    assert response.status_code == 200, response.text
    assert response.content == expected_bytes(case.export)


def test_route_headers(ana: Me) -> None:
    ana.load(MULTI)
    single = ana.get(days=1, today="2026-12-07")
    assert single.headers["content-type"] == "text/markdown; charset=utf-8"
    assert single.headers["content-disposition"] == 'attachment; filename="treino-2026-12-07.md"'
    week = ana.get(days=7, today="2026-12-07")
    assert week.headers["content-disposition"] == (
        'attachment; filename="treinos-2026-12-01_07.md"'
    )


@pytest.mark.parametrize(("days", "start"), [(30, "2026-11-08"), (90, "2026-09-09")])
def test_long_export_period_uses_full_dates(ana: Me, days: int, start: str) -> None:
    ana.load(MULTI)
    response = ana.get(days=days, today="2026-12-07")
    assert response.status_code == 200
    assert f"{start} a 2026-12-07" in response.text
    assert response.headers["content-disposition"] == (
        f'attachment; filename="treinos-{start}_2026-12-07.md"'
    )


def test_route_for_a_new_user_is_the_empty_day(ana: Me) -> None:
    response = ana.get(days=1, today="2026-12-08")
    assert response.content == expected_bytes("export_multi_empty_day.md")


@pytest.mark.parametrize("days", ["0", "2", "4", "8", "-1", "abc", ""])
def test_route_rejects_bad_days(ana: Me, days: str) -> None:
    response = ana.get(days=days, today="2026-12-07")
    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"


@pytest.mark.parametrize("today", ["2026-13-01", "07/12/2026", "2026-12-7", "x", "", "1969-12-31"])
def test_route_rejects_malformed_today(ana: Me, today: str) -> None:
    response = ana.get(days=1, today=today)
    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"


def test_route_requires_days_and_today(ana: Me) -> None:
    for params in ({}, {"days": 1}, {"today": "2026-12-07"}):
        response = ana.get(**params)
        assert response.status_code == 400
        assert response.json()["code"] == "validation_error"


def test_route_requires_a_session(api: TestClient) -> None:
    response = api.get("/api/v1/export", params={"days": 1, "today": "2026-12-07"})
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


# --- same exclusions as B-10 ----------------------------------------------------------

DELETED_AT = dt.datetime(2026, 12, 8, tzinfo=dt.UTC)


def test_deleted_rows_are_not_exported(ana: Me) -> None:
    ana.load(MULTI)
    with Session(ana.engine) as session:
        session.execute(
            update(Exercise)
            .where(Exercise.user_id == ana.user_id, Exercise.name == "Rosca direta")
            .values(deleted_at=DELETED_AT)
        )
        session.execute(
            update(Workout)
            .where(Workout.user_id == ana.user_id, Workout.date == dt.date(2026, 12, 5))
            .values(deleted_at=DELETED_AT)
        )
        session.commit()
    body = ana.get(days=7, today="2026-12-07").content.decode("utf-8")
    assert "Rosca direta" not in body
    assert "Sáb 05/12" not in body

    with Session(ana.engine) as session:
        session.execute(
            update(WorkoutSet)
            .where(WorkoutSet.user_id == ana.user_id)
            .values(deleted_at=DELETED_AT)
        )
        session.commit()
    empty = ana.get(days=7, today="2026-12-07").content.decode("utf-8")
    assert "treinos: 0\ncategorias: []\n" in empty
    assert "_Nenhum treino no período._" in empty


def test_a_day_without_a_record_prints_a_dash(ana: Me) -> None:
    with Session(ana.engine) as session:
        for day, weight in (("2026-12-01", 50), ("2026-12-02", 40)):
            add_set(
                session,
                ana.user_id,
                date=day,
                name="Supino",
                category="peito",
                reps=8,
                weight_kg=weight,
            )
        session.commit()
    body = ana.get(days=1, today="2026-12-02").content.decode("utf-8")
    assert body.endswith("| Peito | Supino | 8×40 | 40 |\n\n**RP:** —\n")
