"""Regression tests for the `/sync` latency work (docs/specs/latencia-banco.md).

The sync service now writes with multi-row Core INSERTs, stamps the server clock without a
query in the middle of a mutation, checks parent ownership with one UNION query and limits
the pull globally before loading the selected rows. Each test pins one risk of that rewrite.
"""

import datetime as dt
import logging
import re
import uuid
from collections.abc import Callable, Iterator
from decimal import Decimal
from typing import Any

import pytest
from conftest import FakeGoogle
from fastapi.testclient import TestClient
from sqlalchemy import Engine, func, insert, select
from sqlalchemy.orm import Session
from sync_rows import exercise_row, iso, payload, routine, set_row, workout_row
from test_sync import BASE, NOW, Device, new_user, result_ids, run, seed_rows, table

from app.models import Exercise, Workout, WorkoutSet
from app.services import sync as sync_service
from app.services.sync import PULL_LIMIT

MICROSECOND = dt.timedelta(microseconds=1)
STMTS = re.compile(r"path=(?P<path>\S+) status=(?P<status>\d+) db_stmts=(?P<stmts>\d+)")


@pytest.fixture
def session(migrated_engine: Engine) -> Iterator[Session]:
    with Session(migrated_engine) as session:
        yield session


@pytest.fixture
def make_device(
    migrated_engine: Engine, make_client: Callable[..., TestClient], fake_google: FakeGoogle
) -> Callable[..., Device]:
    def factory(sub: str = "sub-ana", email: str = "ana@example.com") -> Device:
        fake_google.add(f"tok-{sub}", sub=sub, email=email, name=sub)
        client = make_client(migrated_engine, csrf=True)
        response = client.post("/api/v1/auth/google", json={"credential": f"tok-{sub}"})
        assert response.status_code == 200
        return Device(client, response.json()["user"]["id"])

    return factory


@pytest.fixture
def device(make_device: Callable[..., Device]) -> Device:
    return make_device()


def stamps_of(session: Session, user_id: str) -> list[dt.datetime]:
    """Every `server_updated_at` of the user, across the three tables."""
    session.expire_all()
    return [
        value
        for model in (Exercise, Workout, WorkoutSet)
        for value in session.scalars(
            select(model.server_updated_at).where(model.user_id == user_id)
        )
    ]


# --- a set whose parent is created in the same request -------------------------------


def test_set_pointing_to_a_new_workout_and_a_stored_exercise_is_accepted(
    device: Device, migrated_engine: Engine
) -> None:
    exercise, workout, _ = routine(device.user_id, n_sets=0)
    device.sync(exercises=[exercise])  # the exercise exists from an earlier request

    new_day = workout_row(device.user_id, date="2026-12-08")
    one = set_row(new_day["id"], exercise["id"])
    response = device.sync(workouts=[new_day], sets=[one])

    assert response["rejected"] == []
    assert [row.id for row in table(migrated_engine, WorkoutSet)] == [one["id"]]


def test_set_pointing_to_a_new_exercise_and_a_stored_workout_is_accepted(
    device: Device, migrated_engine: Engine
) -> None:
    _, workout, _ = routine(device.user_id, n_sets=0)
    device.sync(workouts=[workout])

    new_exercise = exercise_row(device.user_id, name="Remada", category="costas")
    one = set_row(workout["id"], new_exercise["id"])
    response = device.sync(exercises=[new_exercise], sets=[one])

    assert response["rejected"] == []
    assert len(table(migrated_engine, WorkoutSet)) == 1


def test_set_whose_parent_was_rejected_in_the_same_request_is_rejected_too(
    device: Device, migrated_engine: Engine
) -> None:
    """The parent had a wrong deterministic id, so it was never inserted for the set to find."""
    exercise, workout, _ = routine(device.user_id, n_sets=0)
    wrong_workout = workout | {"id": str(uuid.uuid4())}
    one = set_row(wrong_workout["id"], exercise["id"])

    response = device.sync(exercises=[exercise], workouts=[wrong_workout], sets=[one])

    assert response["rejected"] == [
        {"entity": "workouts", "id": wrong_workout["id"], "code": "invalid_id"},
        {"entity": "sets", "id": one["id"], "code": "foreign_owner"},
    ]
    assert table(migrated_engine, WorkoutSet) == []


# --- parent owned by another user, through the UNION ownership query ----------------


@pytest.fixture
def owner_and_intruder(
    make_device: Callable[..., Device],
) -> tuple[Device, Device, dict[str, Any], dict[str, Any]]:
    owner = make_device("sub-a", "a@example.com")
    intruder = make_device("sub-b", "b@example.com")
    exercise, workout, _ = routine(owner.user_id, n_sets=0)
    owner.sync(exercises=[exercise], workouts=[workout])
    return owner, intruder, exercise, workout


def test_union_check_rejects_a_foreign_workout_even_with_own_exercise(
    owner_and_intruder: tuple[Device, Device, dict[str, Any], dict[str, Any]],
    migrated_engine: Engine,
) -> None:
    _, intruder, _, foreign_workout = owner_and_intruder
    mine = exercise_row(intruder.user_id, name="Remada", category="costas")
    bad = set_row(foreign_workout["id"], mine["id"])
    good_workout = workout_row(intruder.user_id, date="2026-12-09")
    good = set_row(good_workout["id"], mine["id"])

    response = intruder.sync(exercises=[mine], workouts=[good_workout], sets=[bad, good])

    assert response["rejected"] == [{"entity": "sets", "id": bad["id"], "code": "foreign_owner"}]
    assert [row.id for row in table(migrated_engine, WorkoutSet)] == [good["id"]]


def test_union_check_rejects_a_foreign_exercise_even_with_own_workout(
    owner_and_intruder: tuple[Device, Device, dict[str, Any], dict[str, Any]],
    migrated_engine: Engine,
) -> None:
    _, intruder, foreign_exercise, _ = owner_and_intruder
    mine = workout_row(intruder.user_id, date="2026-12-09")
    bad = set_row(mine["id"], foreign_exercise["id"])

    response = intruder.sync(workouts=[mine], sets=[bad])

    assert response["rejected"] == [{"entity": "sets", "id": bad["id"], "code": "foreign_owner"}]
    assert table(migrated_engine, WorkoutSet) == []


def test_ownership_query_with_only_workouts_or_only_exercises_in_the_batch(
    owner_and_intruder: tuple[Device, Device, dict[str, Any], dict[str, Any]],
) -> None:
    """Sets always carry both parents, so both UNION parts run; a missing part must not break."""
    owner, _, exercise, workout = owner_and_intruder
    one = set_row(workout["id"], exercise["id"])
    assert owner.sync(sets=[one])["rejected"] == []


def test_a_foreign_parent_does_not_reveal_whether_it_exists(
    owner_and_intruder: tuple[Device, Device, dict[str, Any], dict[str, Any]],
) -> None:
    _, intruder, foreign_exercise, foreign_workout = owner_and_intruder
    mine = workout_row(intruder.user_id, date="2026-12-09")
    ghost = str(uuid.uuid4())
    sets = [set_row(mine["id"], foreign_exercise["id"]), set_row(mine["id"], ghost)]
    sets.append(set_row(foreign_workout["id"], ghost))

    response = intruder.sync(workouts=[mine], sets=sets)

    assert {item["code"] for item in response["rejected"]} == {"foreign_owner"}
    assert len(response["rejected"]) == 3


# --- duplicate ids in one batch ------------------------------------------------------


@pytest.mark.parametrize("order", [(5, 9, 2), (9, 5, 2), (2, 5, 9)], ids=str)
def test_duplicate_ids_in_one_batch_keep_the_newest_updated_at(
    order: tuple[int, int, int], session: Session
) -> None:
    user_id = new_user(session)
    categories = {5: "peito", 9: "costas", 2: "ombro"}  # the winner is the minute-9 one
    exercises = [exercise_row(user_id, category=categories[m], minute=m) for m in order]
    workouts = [
        workout_row(user_id, minute=m, deleted_at=iso(m) if m == 9 else None) for m in order
    ]
    exercise_key, workout_key = exercises[0]["id"], workouts[0]["id"]
    set_key = str(uuid.uuid4())
    sets = [set_row(workout_key, exercise_key, minute=m, id=set_key, reps=m) for m in order]

    result = run(session, user_id, exercises=exercises, workouts=workouts, sets=sets)

    assert result.rejected == []
    assert session.get(Exercise, exercise_key).category == "costas"  # type: ignore[union-attr]
    assert session.get(Workout, workout_key).deleted_at is not None  # type: ignore[union-attr]
    stored_set = session.get(WorkoutSet, set_key)
    assert stored_set is not None and stored_set.reps == 9
    assert session.scalar(select(func.count()).select_from(WorkoutSet)) == 1


def test_duplicate_ids_against_a_stored_row_apply_in_order_of_updated_at(
    session: Session,
) -> None:
    user_id = new_user(session)
    exercise, workout, [one] = routine(user_id, n_sets=1, minute=1)
    run(session, user_id, exercises=[exercise], workouts=[workout], sets=[one])

    later = {**one, "reps": 20, "updated_at": iso(8)}
    middle = {**one, "reps": 15, "updated_at": iso(4)}
    result = run(session, user_id, now=NOW + dt.timedelta(seconds=1), sets=[later, middle])

    assert result.rejected == []
    stored = session.get(WorkoutSet, one["id"])
    assert stored is not None
    assert (stored.reps, stored.updated_at) == (20, dt.datetime(2026, 12, 7, 10, 8, tzinfo=dt.UTC))


def test_server_timestamps_stay_unique_and_increasing_with_duplicates_and_updates(
    session: Session,
) -> None:
    user_id = new_user(session)
    exercise, workout, sets = routine(user_id, n_sets=3, minute=1)
    run(session, user_id, exercises=[exercise], workouts=[workout], sets=sets)
    before = max(stamps_of(session, user_id))

    # Updates of stored rows, duplicates of one of them, and new rows with duplicates.
    new_exercise = exercise_row(user_id, name="Remada", category="costas", minute=2)
    fresh = [set_row(workout["id"], new_exercise["id"], minute=2, reps=5 + n) for n in range(3)]
    batch_sets = [
        *(row | {"updated_at": iso(10 + n), "reps": 30 + n} for n, row in enumerate(sets)),
        sets[0] | {"updated_at": iso(20), "reps": 99},
        sets[0] | {"updated_at": iso(15), "reps": 98},
        *fresh,
        fresh[0] | {"updated_at": iso(9), "reps": 77},
    ]
    result = run(
        session,
        user_id,
        now=NOW + dt.timedelta(seconds=2),
        exercises=[new_exercise, exercise | {"updated_at": iso(12), "category": "costas"}],
        workouts=[workout | {"updated_at": iso(12)}],
        sets=batch_sets,
    )

    assert result.rejected == []
    stamps = stamps_of(session, user_id)
    assert len(stamps) == len(set(stamps)) == 2 + 1 + 6  # no two rows share a stamp
    # All 9 rows were written by this push: every stamp is above all earlier ones, in a
    # run of distinct microsecond steps from the server clock.
    written = sorted(stamp for stamp in stamps if stamp > before)
    assert len(written) == 9
    assert written[0] == NOW + dt.timedelta(seconds=2)
    assert all(later > earlier for earlier, later in zip(written, written[1:], strict=False))
    assert session.get(WorkoutSet, sets[0]["id"]).reps == 99  # type: ignore[union-attr]
    assert session.get(WorkoutSet, fresh[0]["id"]).reps == 77  # the newest duplicate won


# --- pull pagination: ties at the cut ------------------------------------------------


def bulk_rows(
    session: Session,
    user_id: str,
    *,
    exercises: int,
    workouts: int,
    sets: int,
    stamp: dt.datetime,
    first_day: dt.date = dt.date(2001, 1, 1),
) -> list[str]:
    """Insert rows sharing one `server_updated_at`; returns every new row id."""
    exercise_rows = [
        {
            "id": str(uuid.uuid4()),
            "user_id": user_id,
            "name": f"Ex {stamp.isoformat()} {n}",
            "name_norm": f"ex {stamp.isoformat()} {n}",
            "category": "peito",
            "created_at": BASE,
            "updated_at": BASE,
            "server_updated_at": stamp,
        }
        for n in range(exercises)
    ]
    workout_rows = [
        {
            "id": str(uuid.uuid4()),
            "user_id": user_id,
            "date": first_day + dt.timedelta(days=n),
            "created_at": BASE,
            "updated_at": BASE,
            "server_updated_at": stamp,
        }
        for n in range(workouts)
    ]
    if exercise_rows:
        session.execute(insert(Exercise), exercise_rows)
    if workout_rows:
        session.execute(insert(Workout), workout_rows)
    set_rows: list[dict[str, Any]] = []
    if sets:
        session.flush()
        set_rows = [
            {
                "id": str(uuid.uuid4()),
                "user_id": user_id,
                "workout_id": _anchor(session, user_id, Workout),
                "exercise_id": _anchor(session, user_id, Exercise),
                "exercise_order": 0,
                "set_number": 1,
                "reps": 10,
                "weight_kg": Decimal("20.00"),
                "created_at": BASE,
                "updated_at": BASE,
                "server_updated_at": stamp,
            }
            for _ in range(sets)
        ]
        session.execute(insert(WorkoutSet), set_rows)
    session.flush()
    return [row["id"] for row in (*exercise_rows, *workout_rows, *set_rows)]


def _anchor(session: Session, user_id: str, model: type[Exercise] | type[Workout]) -> str:
    found = session.scalar(select(model.id).where(model.user_id == user_id).limit(1))
    assert found is not None
    return found


def walk(session: Session, user_id: str) -> list[list[str]]:
    """Pull page after page, as a client does, until `has_more` is false."""
    pages: list[list[str]] = []
    cursor: dt.datetime | None = None
    for _ in range(10):
        result = run(session, user_id, cursor=cursor)
        pages.append(result_ids(result))
        if not result.has_more:
            return pages
        cursor = result.cursor
    raise AssertionError("pull did not finish")


@pytest.mark.parametrize(
    ("exercises", "workouts", "sets"),
    [(600, 300, 300), (1100, 50, 50), (50, 50, 1100), (350, 350, 350)],
    ids=["tie-across-all-tables", "ex-table-truncated", "sets-table-truncated", "even-thirds"],
)
def test_a_tie_group_spanning_the_three_tables_is_never_split_at_the_cut(
    exercises: int, workouts: int, sets: int, session: Session
) -> None:
    user_id = new_user(session)
    tie = BASE + dt.timedelta(hours=1)
    # Parents with older stamps so the tie group is exactly the rows under test.
    old = bulk_rows(session, user_id, exercises=1, workouts=1, sets=0, stamp=BASE)
    everything = set(old)
    everything |= set(
        bulk_rows(
            session,
            user_id,
            exercises=exercises,
            workouts=workouts,
            sets=sets,
            stamp=tie,
            first_day=dt.date(2002, 1, 1),
        )
    )
    after = tie + dt.timedelta(hours=1)
    everything |= set(bulk_rows(session, user_id, exercises=0, workouts=0, sets=40, stamp=after))

    pages = walk(session, user_id)

    seen = [row_id for page in pages for row_id in page]
    assert len(seen) == len(set(seen)), "a row was sent twice"
    assert set(seen) == everything, "a row was skipped"
    assert len(pages) == 2
    assert len(pages[0]) >= PULL_LIMIT  # the tie group extends the page past the limit


def test_pagination_with_ties_scattered_over_the_limit_loses_nothing(session: Session) -> None:
    user_id = new_user(session)
    seed = bulk_rows(session, user_id, exercises=1, workouts=1, sets=0, stamp=BASE)
    everything = set(seed)
    for hours in range(1, 8):
        stamp = BASE + dt.timedelta(hours=hours)
        everything |= set(
            bulk_rows(session, user_id, exercises=0, workouts=0, sets=370, stamp=stamp)
        )

    seen = [row_id for page in walk(session, user_id) for row_id in page]

    assert len(seen) == len(set(seen))
    assert set(seen) == everything


# --- multi-row INSERT with Decimal and UTCDateTime values ----------------------------


def push_500(session: Session) -> tuple[str, list[dict[str, Any]]]:
    user_id = new_user(session)
    exercise, workout, _ = routine(user_id, n_sets=0)
    rows = []
    for n in range(498):
        row = set_row(
            workout["id"],
            exercise["id"],
            set_number=n % 99 + 1,
            reps=n % 999 + 1,
            weight_kg=float(Decimal(n * 201) / 100 % Decimal("999.99")),
            updated_at=f"2026-12-07T10:{n // 60 % 60:02d}:{n % 60:02d}.{n % 1000:03d}Z",
            deleted_at=iso(300) if n % 7 == 0 else None,
        )
        rows.append(row)
    result = run(session, user_id, exercises=[exercise], workouts=[workout], sets=rows)
    assert result.rejected == []
    return user_id, rows


def check_500(session: Session, user_id: str, rows: list[dict[str, Any]]) -> None:
    session.expire_all()
    stored = {
        row.id: row
        for row in session.scalars(select(WorkoutSet).where(WorkoutSet.user_id == user_id))
    }
    assert len(stored) == 498
    for position, sent in enumerate(rows):
        row = stored[sent["id"]]
        assert row.weight_kg == Decimal(repr(sent["weight_kg"])).quantize(Decimal("0.01"))
        assert isinstance(row.weight_kg, Decimal)
        assert row.reps == sent["reps"] and row.set_number == sent["set_number"]
        assert row.updated_at == dt.datetime.fromisoformat(sent["updated_at"])
        assert (row.deleted_at is not None) == (position % 7 == 0)
        assert row.created_at == NOW and row.user_id == user_id
        assert row.server_updated_at == NOW + (2 + position) * MICROSECOND  # input order


def test_a_batch_at_the_limit_goes_in_as_one_multi_row_insert_with_exact_values(
    session: Session,
) -> None:
    user_id, rows = push_500(session)
    check_500(session, user_id, rows)


@pytest.mark.integration
def test_server_accepts_the_500_row_insert(server_engine: Engine) -> None:
    """6000 bound parameters in one statement against the real libSQL server."""
    with Session(server_engine) as session:
        user_id, rows = push_500(session)
        check_500(session, user_id, rows)
        session.rollback()  # the user and rows were never committed


# --- rollback ------------------------------------------------------------------------


def break_inserts_of(monkeypatch: pytest.MonkeyPatch, model: type) -> dict[str, bool]:
    """Make the multi-row INSERT of `model` fail like the driver does (a bare ValueError).

    Returns a switch: set `["on"] = False` to let the same code path work again.
    """
    real = sync_service._insert_many
    switch = {"on": True}

    def failing(session: Session, target: type, values: list[dict[str, Any]]) -> None:
        if switch["on"] and target is model:
            raise ValueError("CHECK constraint failed: secret-detail")
        real(session, target, values)  # type: ignore[arg-type]

    monkeypatch.setattr(sync_service, "_insert_many", failing)
    return switch


def test_failure_of_the_set_insert_rolls_back_the_earlier_core_inserts(
    device: Device, migrated_engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    break_inserts_of(monkeypatch, WorkoutSet)
    exercise, workout, sets = routine(device.user_id)

    response = device.post(exercises=[exercise], workouts=[workout], sets=sets)

    assert response.status_code == 500
    assert "secret-detail" not in response.text
    for model in (Exercise, Workout, WorkoutSet):
        assert table(migrated_engine, model) == []


def test_failure_after_updates_and_inserts_restores_the_stored_rows_and_the_retry_works(
    device: Device, migrated_engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    exercise, workout, [one, two] = routine(device.user_id)
    device.sync(exercises=[exercise], workouts=[workout], sets=[one, two])
    before = {
        row.id: (row.reps, row.server_updated_at) for row in table(migrated_engine, WorkoutSet)
    }

    extra = exercise_row(device.user_id, name="Remada", category="costas", minute=3)
    batch = {
        "exercises": [extra],
        "sets": [
            one | {"reps": 50, "updated_at": iso(5)},  # an UPDATE flushed with the inserts
            set_row(workout["id"], extra["id"], minute=3),
        ],
    }
    switch = break_inserts_of(monkeypatch, WorkoutSet)
    assert device.post(**batch).status_code == 500

    after = {
        row.id: (row.reps, row.server_updated_at) for row in table(migrated_engine, WorkoutSet)
    }
    assert after == before
    assert [row.name for row in table(migrated_engine, Exercise)] == ["Supino reto"]

    switch["on"] = False  # the same push, now healthy, applies in full: nothing half done
    assert device.sync(**batch)["rejected"] == []
    assert {row.name for row in table(migrated_engine, Exercise)} == {"Supino reto", "Remada"}
    assert len(table(migrated_engine, WorkoutSet)) == 3


# --- a newer update is restamped above the user's maximum ----------------------------


def test_newer_updates_of_stored_rows_get_stamps_above_the_users_maximum(
    session: Session,
) -> None:
    user_id = new_user(session)
    ahead = NOW + dt.timedelta(hours=2)
    exercise, workout, [one] = seed_rows(session, user_id, [ahead])  # the max is a set's
    sent_exercise = exercise_row(user_id, name="Supino reto", category="costas", minute=1)
    sent_workout = workout_row(user_id, minute=1)
    sent_set = set_row(workout.id, exercise.id, minute=1, id=one.id, reps=11)

    run(session, user_id, exercises=[sent_exercise], workouts=[sent_workout], sets=[sent_set])

    assert session.get(Exercise, exercise.id).server_updated_at == ahead + MICROSECOND  # type: ignore[union-attr]
    assert session.get(Workout, workout.id).server_updated_at == ahead + 2 * MICROSECOND  # type: ignore[union-attr]
    assert session.get(WorkoutSet, one.id).server_updated_at == ahead + 3 * MICROSECOND  # type: ignore[union-attr]


def test_an_ignored_older_update_is_not_restamped(session: Session) -> None:
    user_id = new_user(session)
    exercise, workout, [one] = seed_rows(session, user_id, [BASE + dt.timedelta(days=1)])
    stale = set_row(workout.id, exercise.id, id=one.id, reps=3, updated_at="2026-11-01T00:00:00Z")

    result = run(session, user_id, sets=[stale])

    assert result.rejected == []
    assert session.get(WorkoutSet, one.id).server_updated_at == BASE + dt.timedelta(days=1)  # type: ignore[union-attr]
    assert session.get(WorkoutSet, one.id).reps == 10  # type: ignore[union-attr]


def test_pull_keeps_a_final_timestamp_shared_by_all_entities(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(sync_service, "PULL_LIMIT", 2)
    user_id = new_user(session)
    exercise, workout, sets = seed_rows(session, user_id, [BASE] * 3)

    result = run(session, user_id)

    assert not result.has_more
    assert set(result_ids(result)) == {exercise.id, workout.id, *(row.id for row in sets)}


def test_expected_account_mismatch_never_reads_or_persists_changes(
    device: Device, make_device: Callable[..., Device]
) -> None:
    other = make_device("sub-bia", "bia@example.com")
    exercise, workout, sets = routine(device.user_id, n_sets=1)
    headers = {"X-Expected-User": other.user_id}
    changes = payload(exercises=[exercise], workouts=[workout], sets=sets)

    response = device.client.post("/api/v1/sync", headers=headers, json=changes)
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"
    assert device.sync()["changes"] == {"exercises": [], "workouts": [], "sets": []}
    assert device.client.get("/api/v1/me/export", headers=headers).status_code == 401
    assert device.client.delete("/api/v1/me", headers=headers).status_code == 401
    response = device.client.post("/api/v1/auth/logout", headers=headers)
    assert response.status_code == 401
    assert "set-cookie" not in response.headers
    assert device.client.get("/api/v1/me").status_code == 200

    response = device.client.post(
        "/api/v1/sync", headers={"X-Expected-User": device.user_id}, json=changes
    )
    assert response.status_code == 200
    assert response.json()["changes"]["sets"][0]["id"] == sets[0]["id"]


def test_updates_over_a_clock_that_is_behind_still_move_forward_for_the_pull(
    session: Session,
) -> None:
    """A client that already pulled the old stamp must see the edit on its next pull."""
    user_id = new_user(session)
    exercise, workout, [one] = seed_rows(session, user_id, [NOW + dt.timedelta(minutes=5)])
    old_stamp = one.server_updated_at

    result = run(
        session,
        user_id,
        cursor=old_stamp,
        sets=[set_row(workout.id, exercise.id, id=one.id, reps=12)],
    )

    assert [row.id for row in result.sets] == [one.id]
    assert result.sets[0].server_updated_at > old_stamp


# --- statement budget (read through the telemetry counter) ---------------------------


def last_stmts(caplog: pytest.LogCaptureFixture, path: str) -> int:
    matches = [STMTS.search(record.getMessage()) for record in caplog.records]
    counts = [int(m["stmts"]) for m in matches if m and m["path"] == path and m["status"] == "200"]
    assert counts, f"no log line for {path}"
    return counts[-1]


def test_pull_only_sync_runs_exactly_two_statements(
    device: Device, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="app.request")
    # User lookup + one SELECT for the global page, even when all three entities exist.
    exercise, workout, sets = routine(device.user_id, n_sets=3)
    device.sync(exercises=[exercise], workouts=[workout], sets=sets)
    response = device.sync()
    assert {entity: len(rows) for entity, rows in response["changes"].items()} == {
        "exercises": 1,
        "workouts": 1,
        "sets": 3,
    }
    assert last_stmts(caplog, "/sync") == 2


def test_small_pushes_stay_within_their_statement_budget(
    device: Device, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="app.request")
    exercise, workout, sets = routine(device.user_id, n_sets=3)

    device.sync(exercises=[exercise], workouts=[workout], sets=sets)
    first = last_stmts(caplog, "/sync")

    more = [set_row(workout["id"], exercise["id"], minute=5, set_number=n) for n in (4, 5, 6)]
    device.sync(sets=more)
    only_sets = last_stmts(caplog, "/sync")

    device.sync(sets=[sets[0] | {"reps": 5, "updated_at": iso(9)}])
    edit = last_stmts(caplog, "/sync")

    # Measured after B-57. Raising a number needs a reason: each statement costs 2 round trips.
    assert first <= 12  # 1 exercise, 1 workout, 3 new sets
    assert only_sets <= 8  # 3 new sets under existing parents
    assert edit <= 8  # one edited set (a history correction)
