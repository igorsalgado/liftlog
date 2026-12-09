"""B-40: the server contract the History edit (ADR-16) relies on. No route or schema is new.

Editing a set is an ordinary `/sync` push of the same row with a newer `updated_at`
(and `deleted_at` for a removal). The data comes from `shared/fixtures/workouts_multi.json`,
loaded straight into the database; each test then edits it through `/sync` like a client.
"""

import datetime as dt
from collections.abc import Callable
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

import pytest
from conftest import FakeGoogle
from fastapi.testclient import TestClient
from sqlalchemy import Engine, func, select
from sqlalchemy.orm import Session
from sync_rows import iso, payload, routine, set_row
from test_export import EDITED_CASE_IDS, EDITED_CASES, MULTI, expected_bytes
from workout_fixtures import load_workouts_fixture, set_id

from app.core.ids import workout_id
from app.models import Workout, WorkoutSet

WINDOW = {"from": "2026-12-01", "to": "2026-12-31"}
# A client timestamp older than anything the fixture loader writes (BASE_TIME + ticks).
STALE = "2026-11-30T00:00:00.000Z"


@dataclass
class Lifter:
    client: TestClient
    user_id: str
    engine: Engine

    def sync(self, **kwargs: Any) -> dict[str, Any]:
        response = self.client.post("/api/v1/sync", json=payload(**kwargs))
        assert response.status_code == 200, response.text
        return response.json()

    def set_row(
        self, date: str, order: int, number: int, minute: int = 0, **changes: Any
    ) -> dict[str, Any]:
        """The stored set as a client would hold it, with `changes` applied on top.

        `updated_at` defaults to `iso(minute)`, which is newer than the fixture rows.
        """
        with Session(self.engine) as session:
            stored = session.get(WorkoutSet, set_id(self.user_id, date, order, number))
            assert stored is not None
            row = {
                "id": stored.id,
                "workout_id": stored.workout_id,
                "exercise_id": stored.exercise_id,
                "exercise_order": stored.exercise_order,
                "set_number": stored.set_number,
                "reps": stored.reps,
                "weight_kg": float(stored.weight_kg),
                "updated_at": iso(minute),
                "deleted_at": None,
            }
        return row | changes

    def stored(self, date: str, order: int, number: int) -> WorkoutSet:
        with Session(self.engine) as session:
            row = session.get(WorkoutSet, set_id(self.user_id, date, order, number))
            assert row is not None
            return row

    def workouts(self) -> list[dict[str, Any]]:
        response = self.client.get("/api/v1/workouts", params=WINDOW)
        assert response.status_code == 200
        return list(response.json())

    def records(self) -> dict[str, list[dict[str, Any]]]:
        response = self.client.get("/api/v1/records")
        assert response.status_code == 200
        return {group["category"]: group["items"] for group in response.json()}

    def export(self, days: int, today: str) -> bytes:
        response = self.client.get("/api/v1/export", params={"days": days, "today": today})
        assert response.status_code == 200
        return response.content


@pytest.fixture
def make_lifter(
    migrated_engine: Engine, make_client: Callable[..., TestClient], fake_google: FakeGoogle
) -> Callable[..., Lifter]:
    def factory(sub: str = "sub-ana", email: str = "ana@example.com") -> Lifter:
        fake_google.add(f"tok-{sub}", sub=sub, email=email, name=sub)
        client = make_client(migrated_engine, csrf=True)
        response = client.post("/api/v1/auth/google", json={"credential": f"tok-{sub}"})
        assert response.status_code == 200
        return Lifter(client, response.json()["user"]["id"], migrated_engine)

    return factory


@pytest.fixture
def ana(make_lifter: Callable[..., Lifter], migrated_engine: Engine) -> Lifter:
    lifter = make_lifter()
    with Session(migrated_engine) as session:
        load_workouts_fixture(session, lifter.user_id, MULTI)
    return lifter


def day_sets(lifter: Lifter, date: str, name: str) -> list[tuple[int, int, float]]:
    """(set_number, reps, weight) of one exercise in one day, as `/workouts` shows them."""
    [workout] = [item for item in lifter.workouts() if item["date"] == date]
    [exercise] = [item for item in workout["exercises"] if item["name"] == name]
    return [(s["set_number"], s["reps"], s["weight_kg"]) for s in exercise["sets"]]


# --- last write wins ----------------------------------------------------------------


def test_a_newer_edit_replaces_the_set_and_shows_everywhere(ana: Lifter) -> None:
    before = ana.sync()["cursor"]
    edit = ana.set_row("2026-12-07", 0, 2, reps=9, weight_kg=52.5)

    response = ana.sync(cursor=before, sets=[edit])

    assert response["rejected"] == []
    [echoed] = [row for row in response["changes"]["sets"] if row["id"] == edit["id"]]
    assert (echoed["reps"], echoed["weight_kg"], echoed["updated_at"]) == (9, 52.5, iso(0))
    assert (ana.stored("2026-12-07", 0, 2).reps, ana.stored("2026-12-07", 0, 2).weight_kg) == (
        9,
        Decimal("52.50"),
    )
    assert day_sets(ana, "2026-12-07", "Puxada alta") == [(1, 10, 45.0), (2, 9, 52.5)]
    [puxada] = [item for item in ana.records()["costas"] if item["name"] == "Puxada alta"]
    assert (puxada["weight_kg"], puxada["reps"], puxada["date"]) == (52.5, 9, "2026-12-07")
    assert "Puxada alta | 10×45 · 9×52,5 | 52,5 |" in ana.export(7, "2026-12-07").decode()


def test_an_older_or_equal_edit_is_ignored_and_the_stored_value_comes_back(ana: Lifter) -> None:
    newer = ana.set_row("2026-12-07", 0, 2, reps=9, weight_kg=52.5)
    ana.sync(sets=[newer])

    stale = newer | {"updated_at": iso(-5), "reps": 3, "weight_kg": 10.0}
    tie = newer | {"reps": 4, "weight_kg": 11.0}  # same updated_at as the stored row
    response = ana.sync(sets=[stale, tie])

    assert response["rejected"] == []
    [returned] = [row for row in response["changes"]["sets"] if row["id"] == newer["id"]]
    assert (returned["reps"], returned["weight_kg"], returned["updated_at"]) == (9, 52.5, iso(0))
    assert day_sets(ana, "2026-12-07", "Puxada alta")[1] == (2, 9, 52.5)


def test_an_undo_restores_the_old_values_only_with_a_newer_timestamp(ana: Lifter) -> None:
    """D-E3: the client bumps `updated_at` by at least 1 ms, otherwise the server ignores it."""
    original = ana.set_row("2026-12-07", 0, 2, minute=0)
    edited = original | {"reps": 9, "weight_kg": 52.5, "updated_at": "2026-12-07T10:00:00.100Z"}
    ana.sync(sets=[edited])

    same_ms = original | {"updated_at": "2026-12-07T10:00:00.100Z"}
    ana.sync(sets=[same_ms])
    assert ana.stored("2026-12-07", 0, 2).reps == 9  # lost the tie

    bumped = original | {"updated_at": "2026-12-07T10:00:00.101Z"}
    ana.sync(sets=[bumped])
    assert (ana.stored("2026-12-07", 0, 2).reps, ana.stored("2026-12-07", 0, 2).weight_kg) == (
        original["reps"],
        Decimal(str(original["weight_kg"])).quantize(Decimal("0.01")),
    )


# --- soft delete, renumbering, the workout survives ---------------------------------


def test_a_soft_deleted_set_is_pulled_back_and_leaves_every_read(
    make_lifter: Callable[..., Lifter], migrated_engine: Engine
) -> None:
    phone = make_lifter()
    with Session(migrated_engine) as session:
        load_workouts_fixture(session, phone.user_id, MULTI)
    tablet = make_lifter()  # same Google account: the same user on another device
    assert tablet.user_id == phone.user_id
    cursor = tablet.sync()["cursor"]

    gone = phone.set_row("2026-12-03", 0, 3, deleted_at=iso(1), updated_at=iso(1))
    assert phone.sync(sets=[gone])["rejected"] == []

    pulled = tablet.sync(cursor=cursor)
    [row] = [item for item in pulled["changes"]["sets"] if item["id"] == gone["id"]]
    assert (row["deleted_at"], row["updated_at"]) == (iso(1), iso(1))
    assert day_sets(phone, "2026-12-03", "Puxada alta") == [(1, 12, 40.0), (2, 10, 45.0)]
    body = phone.export(7, "2026-12-07").decode()
    assert "Puxada alta | 12×40 · 10×45 | 45 |" in body


def test_a_stale_delete_does_not_remove_a_newer_edit(ana: Lifter) -> None:
    edit = ana.set_row("2026-12-07", 0, 2, minute=10, reps=9)
    ana.sync(sets=[edit])
    ana.sync(sets=[edit | {"updated_at": iso(5), "deleted_at": iso(5)}])
    assert ana.stored("2026-12-07", 0, 2).deleted_at is None
    assert day_sets(ana, "2026-12-07", "Puxada alta")[1] == (2, 9, 50.0)


def test_a_later_edit_resurrects_a_concurrent_delete(ana: Lifter) -> None:
    """Accepted LWW risk (ADR-16): the greater `updated_at` wins, deleted or not."""
    ana.sync(sets=[ana.set_row("2026-12-07", 0, 2, minute=5, updated_at=iso(5), deleted_at=iso(5))])
    assert ana.stored("2026-12-07", 0, 2).deleted_at is not None

    ana.sync(sets=[ana.set_row("2026-12-07", 0, 2, minute=9, reps=7)])

    stored = ana.stored("2026-12-07", 0, 2)
    assert (stored.deleted_at, stored.reps) == (None, 7)


def test_renumbered_sets_round_trip(ana: Lifter) -> None:
    """Removing set 1 of 12-07 renumbers set 2 to 1, in the same push."""
    first = ana.set_row("2026-12-07", 0, 1, deleted_at=iso(1), updated_at=iso(1))
    second = ana.set_row("2026-12-07", 0, 2, minute=1, set_number=1)

    response = ana.sync(sets=[first, second])

    assert response["rejected"] == []
    returned = {row["id"]: row for row in response["changes"]["sets"]}
    assert returned[second["id"]]["set_number"] == 1
    assert returned[first["id"]]["deleted_at"] == iso(1)
    assert ana.stored("2026-12-07", 0, 2).set_number == 1
    assert day_sets(ana, "2026-12-07", "Puxada alta") == [(1, 8, 50.0)]

    other_device = ana.sync()  # a full pull sees the same numbering
    again = {row["id"]: row for row in other_device["changes"]["sets"]}
    assert (again[second["id"]]["set_number"], again[first["id"]]["deleted_at"]) == (1, iso(1))


def test_deleting_every_set_of_a_day_keeps_the_workout_but_hides_the_day(ana: Lifter) -> None:
    workouts_before = len(ana.workouts())
    gone = {"deleted_at": iso(2), "updated_at": iso(2)}
    # 12-05 has Agachamento (3 sets, order 0) and Puxada alta (2 sets, order 1).
    rows = [
        ana.set_row("2026-12-05", order, number, **gone)
        for order, number in ((0, 1), (0, 2), (0, 3), (1, 1), (1, 2))
    ]

    assert ana.sync(sets=rows)["rejected"] == []

    with Session(ana.engine) as session:
        workout = session.get(Workout, workout_id(ana.user_id, "2026-12-05"))
        assert workout is not None and workout.deleted_at is None
        live = session.scalar(
            select(func.count())
            .select_from(WorkoutSet)
            .where(WorkoutSet.workout_id == workout.id, WorkoutSet.deleted_at.is_(None))
        )
        assert live == 0
    assert [item["date"] for item in ana.workouts()] == ["2026-12-07", "2026-12-03"]  # newest first
    assert len(ana.workouts()) == workouts_before - 1
    body = ana.export(3, "2026-12-07").decode()
    assert "Sáb 05/12" not in body
    assert body.startswith("---\nperiodo: 2026-12-05 a 2026-12-07\ntreinos: 1\n")
    # The workout row is still there, so a set logged later that day shows the day again.
    exercise_id = ana.set_row("2026-12-05", 0, 1)["exercise_id"]
    revived = set_row(workout_id(ana.user_id, "2026-12-05"), exercise_id, minute=20)
    assert ana.sync(sets=[revived])["rejected"] == []
    assert "2026-12-05" in [item["date"] for item in ana.workouts()]


# --- isolation (AGENTS rule 1) ------------------------------------------------------


def test_editing_or_deleting_another_users_set_is_rejected_and_changes_nothing(
    make_lifter: Callable[..., Lifter], migrated_engine: Engine
) -> None:
    owner = make_lifter("sub-a", "a@example.com")
    intruder = make_lifter("sub-b", "b@example.com")
    with Session(migrated_engine) as session:
        load_workouts_fixture(session, owner.user_id, MULTI)
    mine = routine(intruder.user_id, n_sets=0, minute=-30)
    intruder.sync(exercises=[mine[0]], workouts=[mine[1]])

    victim = owner.set_row("2026-12-07", 0, 2)
    edit = victim | {
        "updated_at": iso(30),
        "reps": 1,
        "workout_id": mine[1]["id"],
        "exercise_id": mine[0]["id"],
    }
    delete = victim | {
        "updated_at": iso(31),
        "deleted_at": iso(31),
    }  # points at the owner's parents
    response = intruder.sync(sets=[edit, delete])

    assert [(item["id"], item["code"]) for item in response["rejected"]] == [
        (victim["id"], "foreign_owner"),
        (victim["id"], "foreign_owner"),
    ]
    assert response["changes"]["sets"] == []  # nothing of the owner leaks back
    stored = owner.stored("2026-12-07", 0, 2)
    assert (stored.user_id, stored.reps, stored.deleted_at) == (owner.user_id, 8, None)
    assert stored.updated_at < dt.datetime(2026, 12, 7, tzinfo=dt.UTC)  # untouched by the intruder
    assert day_sets(owner, "2026-12-07", "Puxada alta")[1] == (2, 8, 50.0)


# --- front/back export parity -------------------------------------------------------


def edit_the_history(lifter: Lifter) -> None:
    """What a user does in the History to `workouts_multi.json`, as one `/sync` push.

    12-03: second Puxada set corrected to 10x47,5, third removed, Rosca removed (all sets);
    12-05: every set removed (the day empties); 12-07: first Puxada set removed, the
    second renumbered to 1. The result is `workouts_edited.json`.
    """
    rows: list[dict[str, Any]] = []
    gone = {"deleted_at": iso(3), "updated_at": iso(3)}
    rows.append(lifter.set_row("2026-12-03", 0, 2, minute=3, weight_kg=47.5))
    rows.append(lifter.set_row("2026-12-03", 0, 3, **gone))
    rows += [lifter.set_row("2026-12-03", 1, number, **gone) for number in (1, 2)]
    for order, number in ((0, 1), (0, 2), (0, 3), (1, 1), (1, 2)):
        rows.append(lifter.set_row("2026-12-05", order, number, **gone))
    rows.append(lifter.set_row("2026-12-07", 0, 1, **gone))
    rows.append(lifter.set_row("2026-12-07", 0, 2, minute=3, set_number=1))
    response = lifter.sync(sets=rows)
    assert response["rejected"] == []


@pytest.mark.parametrize("case", EDITED_CASES, ids=EDITED_CASE_IDS)
def test_export_after_editing_through_sync_equals_the_fixture_loaded_directly(
    ana: Lifter, case: Any
) -> None:
    """The web side renders the same bytes from `workouts_edited.json` (markdown.spec.ts)."""
    edit_the_history(ana)
    assert ana.export(case.days, case.today) == expected_bytes(case.export)
    # The edited workout of 12-05 still exists, only without active sets.
    with Session(ana.engine) as session:
        assert session.get(Workout, workout_id(ana.user_id, "2026-12-05")) is not None
