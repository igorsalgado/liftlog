"""POST /sync (docs/SYNC.md). The first block follows the "Casos que precisam de teste" table."""

import datetime as dt
import re
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

import pytest
from conftest import FakeGoogle
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import Engine, delete, func, select
from sqlalchemy.orm import Session
from sync_rows import DAY, T0, exercise_row, iso, payload, routine, set_row, workout_row

from app.core.categories import CATEGORIES
from app.core.ids import exercise_id, workout_id
from app.models import Exercise, User, Workout, WorkoutSet
from app.schemas.sync import SetRow
from app.services import sync as sync_service
from app.services.sync import (
    CURSOR_SLACK,
    MAX_BATCH_ROWS,
    PULL_LIMIT,
    SyncResult,
    apply_sync,
)

URL = "/api/v1/sync"
MICROSECOND = dt.timedelta(microseconds=1)
ROW_TS = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$")
CURSOR_TS = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$")


@dataclass
class Device:
    """A logged-in client. Two devices of the same user share the user, not the cookie jar."""

    client: TestClient
    user_id: str

    def post(self, **kwargs: Any) -> Any:
        return self.client.post(URL, json=payload(**kwargs))

    def sync(self, **kwargs: Any) -> dict[str, Any]:
        response = self.post(**kwargs)
        assert response.status_code == 200, response.text
        return response.json()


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


def ids(rows: list[dict[str, Any]]) -> set[str]:
    return {row["id"] for row in rows}


def table[M: (Exercise, Workout, WorkoutSet)](engine: Engine, model: type[M]) -> list[M]:
    with Session(engine) as session:
        return list(session.scalars(select(model)))


# --- cases from docs/SYNC.md --------------------------------------------------------


def test_same_batch_twice_does_not_duplicate(device: Device, migrated_engine: Engine) -> None:
    exercise, workout, sets = routine(device.user_id)
    first = device.sync(exercises=[exercise], workouts=[workout], sets=sets)
    second = device.sync(
        cursor=first["cursor"], exercises=[exercise], workouts=[workout], sets=sets
    )

    assert first["rejected"] == second["rejected"] == []
    assert len(table(migrated_engine, Exercise)) == 1
    assert len(table(migrated_engine, Workout)) == 1
    assert len(table(migrated_engine, WorkoutSet)) == 2
    # Echoes of the first push are harmless: same ids, never new ones.
    assert ids(second["changes"]["sets"]) <= ids(sets)


def test_two_devices_creating_the_same_exercise_offline_share_one_row(
    make_device: Callable[..., Device], migrated_engine: Engine
) -> None:
    phone = make_device()
    tablet = make_device()
    assert phone.user_id == tablet.user_id

    phone_row = exercise_row(phone.user_id, name="Supino reto", minute=0)
    tablet_row = exercise_row(tablet.user_id, name="  supino   RETO ", minute=1)
    assert phone_row["id"] == tablet_row["id"]

    phone.sync(exercises=[phone_row])
    pulled = tablet.sync(exercises=[tablet_row])

    rows = table(migrated_engine, Exercise)
    assert len(rows) == 1
    assert rows[0].name == "supino   RETO"  # the newer edit won (name trimmed)
    assert [row["id"] for row in pulled["changes"]["exercises"]] == [phone_row["id"]]


def test_two_devices_saving_sets_on_the_same_day_share_one_workout(
    make_device: Callable[..., Device], migrated_engine: Engine
) -> None:
    phone = make_device()
    tablet = make_device()
    exercise, workout, phone_sets = routine(phone.user_id, n_sets=2)
    _, same_workout, tablet_sets = routine(tablet.user_id, n_sets=2, minute=5)
    assert same_workout["id"] == workout["id"]

    phone.sync(exercises=[exercise], workouts=[workout], sets=phone_sets)
    tablet.sync(exercises=[exercise], workouts=[same_workout], sets=tablet_sets)

    assert len(table(migrated_engine, Workout)) == 1
    assert len(table(migrated_engine, WorkoutSet)) == 4
    everything = phone.sync()
    assert ids(everything["changes"]["sets"]) == ids(phone_sets) | ids(tablet_sets)


def test_stale_edit_arriving_after_the_newer_one_is_ignored_and_the_newer_is_returned(
    device: Device, migrated_engine: Engine
) -> None:
    exercise, workout, _ = routine(device.user_id)
    newer = set_row(workout["id"], exercise["id"], minute=10, reps=12)
    older = newer | {"updated_at": iso(1), "reps": 8}

    device.sync(exercises=[exercise], workouts=[workout], sets=[newer])
    response = device.sync(sets=[older])

    assert response["rejected"] == []
    [stored] = table(migrated_engine, WorkoutSet)
    assert (stored.reps, stored.updated_at) == (12, T0 + dt.timedelta(minutes=10))
    [returned] = response["changes"]["sets"]
    assert (returned["reps"], returned["updated_at"]) == (12, iso(10))


def test_row_with_another_users_id_is_rejected_and_the_owner_is_untouched(
    make_device: Callable[..., Device], migrated_engine: Engine
) -> None:
    owner = make_device("sub-a", "a@example.com")
    intruder = make_device("sub-b", "b@example.com")
    exercise, workout, [owned] = routine(owner.user_id, n_sets=1)
    owner.sync(exercises=[exercise], workouts=[workout], sets=[owned])

    mine_exercise, mine_workout, _ = routine(intruder.user_id, n_sets=0, minute=20)
    hijack = owned | {
        "workout_id": mine_workout["id"],
        "exercise_id": mine_exercise["id"],
        "reps": 999,
        "updated_at": iso(30),
    }
    response = intruder.sync(exercises=[mine_exercise], workouts=[mine_workout], sets=[hijack])

    assert response["rejected"] == [{"entity": "sets", "id": owned["id"], "code": "foreign_owner"}]
    assert response["changes"]["sets"] == []
    with Session(migrated_engine) as session:
        stored = session.get(WorkoutSet, owned["id"])
        assert stored is not None
        assert (stored.user_id, stored.reps, stored.workout_id) == (
            owner.user_id,
            10,
            workout["id"],
        )


def test_set_pointing_to_another_users_exercise_is_rejected(
    make_device: Callable[..., Device], migrated_engine: Engine
) -> None:
    owner = make_device("sub-a", "a@example.com")
    intruder = make_device("sub-b", "b@example.com")
    foreign_exercise, _, _ = routine(owner.user_id, n_sets=0)
    owner.sync(exercises=[foreign_exercise])

    _, mine_workout, _ = routine(intruder.user_id, n_sets=0)
    bad = set_row(mine_workout["id"], foreign_exercise["id"])
    response = intruder.sync(workouts=[mine_workout], sets=[bad])

    assert response["rejected"] == [{"entity": "sets", "id": bad["id"], "code": "foreign_owner"}]
    assert table(migrated_engine, WorkoutSet) == []


def test_set_pointing_to_a_missing_parent_is_indistinguishable_from_a_foreign_one(
    device: Device, migrated_engine: Engine
) -> None:
    exercise, workout, _ = routine(device.user_id, n_sets=0)
    ghost = str(uuid.uuid4())
    sets = [
        set_row(workout["id"], ghost),  # missing exercise
        set_row(ghost, exercise["id"]),  # missing workout
    ]
    response = device.sync(exercises=[exercise], workouts=[workout], sets=sets)

    assert response["rejected"] == [
        {"entity": "sets", "id": row["id"], "code": "foreign_owner"} for row in sets
    ]
    assert table(migrated_engine, WorkoutSet) == []


def test_set_may_point_to_parents_created_in_the_same_batch(
    device: Device, migrated_engine: Engine
) -> None:
    exercise, workout, sets = routine(device.user_id, n_sets=3)
    response = device.sync(sets=sets, workouts=[workout], exercises=[exercise])
    assert response["rejected"] == []
    assert len(table(migrated_engine, WorkoutSet)) == 3


def test_pull_with_more_than_the_limit_pages_without_losing_or_repeating_rows(
    make_device: Callable[..., Device],
) -> None:
    phone = make_device()
    exercise, workout, sets = routine(phone.user_id, n_sets=PULL_LIMIT + 198)
    assert len(sets) == 1198  # 1198 sets + 1 exercise + 1 workout = 1200 rows
    pushed = ids([exercise, workout, *sets])

    # The server takes at most 500 rows per request, so the client sends three.
    phone.sync(exercises=[exercise], workouts=[workout], sets=sets[:498])
    phone.sync(sets=sets[498:998])
    phone.sync(sets=sets[998:])

    tablet = make_device()
    page1 = tablet.sync(cursor=None)
    rows1 = [
        *page1["changes"]["exercises"],
        *page1["changes"]["workouts"],
        *page1["changes"]["sets"],
    ]
    assert page1["has_more"] is True
    assert len(rows1) == PULL_LIMIT

    page2 = tablet.sync(cursor=page1["cursor"])
    rows2 = [
        *page2["changes"]["exercises"],
        *page2["changes"]["workouts"],
        *page2["changes"]["sets"],
    ]
    assert page2["has_more"] is False
    assert len(rows2) == 200

    assert ids(rows1).isdisjoint(ids(rows2))
    assert ids(rows1) | ids(rows2) == pushed


def test_set_deleted_offline_reaches_the_other_device(make_device: Callable[..., Device]) -> None:
    phone = make_device()
    tablet = make_device()
    exercise, workout, [kept, doomed] = routine(phone.user_id, n_sets=2)
    phone.sync(exercises=[exercise], workouts=[workout], sets=[kept, doomed])
    tablet_cursor = tablet.sync()["cursor"]

    phone.sync(sets=[doomed | {"deleted_at": iso(30), "updated_at": iso(30)}])

    pulled = tablet.sync(cursor=tablet_cursor)
    [deleted] = [row for row in pulled["changes"]["sets"] if row["id"] == doomed["id"]]
    assert deleted["deleted_at"] == iso(30)
    assert deleted["updated_at"] == iso(30)


# --- ids and per-row validation -----------------------------------------------------


def test_exercise_with_a_wrong_deterministic_id_is_rejected(
    device: Device, migrated_engine: Engine
) -> None:
    good = exercise_row(device.user_id, name="Remada")
    wrong = exercise_row(device.user_id, name="Supino reto", id=str(uuid.uuid4()))
    other_users = exercise_row(str(uuid.uuid4()), name="Agachamento")

    response = device.sync(exercises=[wrong, good, other_users])

    assert response["rejected"] == [
        {"entity": "exercises", "id": wrong["id"], "code": "invalid_id"},
        {"entity": "exercises", "id": other_users["id"], "code": "invalid_id"},
    ]
    assert [row.id for row in table(migrated_engine, Exercise)] == [good["id"]]


def test_workout_with_a_wrong_deterministic_id_is_rejected(
    device: Device, migrated_engine: Engine
) -> None:
    good = workout_row(device.user_id, date="2026-12-06")
    wrong_date = workout_row(device.user_id, date="2026-12-07") | {"date": "2026-12-08"}

    response = device.sync(workouts=[wrong_date, good])

    assert response["rejected"] == [
        {"entity": "workouts", "id": wrong_date["id"], "code": "invalid_id"}
    ]
    assert [row.id for row in table(migrated_engine, Workout)] == [good["id"]]


BAD_SET_CHANGES = {
    "reps_zero": {"reps": 0},
    "reps_too_big": {"reps": 1000},
    "reps_as_string": {"reps": "10"},
    "reps_as_float": {"reps": 10.0},
    "reps_as_bool": {"reps": True},
    "set_number_zero": {"set_number": 0},
    "set_number_100": {"set_number": 100},
    "negative_order": {"exercise_order": -1},
    "huge_order": {"exercise_order": 10**30},
    "weight_three_decimals": {"weight_kg": 20.125},
    "weight_negative": {"weight_kg": -1},
    "weight_over_max": {"weight_kg": 1000},
    "weight_as_string": {"weight_kg": "20"},
    "weight_null": {"weight_kg": None},
    "weight_bool": {"weight_kg": True},
    "timestamp_without_zone": {"updated_at": "2026-12-07T10:00:00"},
    "timestamp_garbage": {"updated_at": "ontem"},
    "timestamp_as_number": {"updated_at": 1765101600},
    "timestamp_out_of_range": {"updated_at": "0001-01-01T00:00:00Z"},
    "deleted_at_without_zone": {"deleted_at": "2026-12-07T10:00:00"},
    "workout_id_not_a_uuid": {"workout_id": "not-a-uuid"},
    "workout_id_uppercase": {"workout_id": "6F1C2A7E-3B0D-4E7A-9C55-0E1D2B3C4A01"},
}


@pytest.mark.parametrize("changes", BAD_SET_CHANGES.values(), ids=BAD_SET_CHANGES.keys())
def test_invalid_set_is_rejected_per_row_and_valid_rows_still_apply(
    changes: dict[str, Any], device: Device, migrated_engine: Engine
) -> None:
    exercise, workout, [good] = routine(device.user_id, n_sets=1)
    bad = set_row(workout["id"], exercise["id"], set_number=2) | changes

    response = device.sync(exercises=[exercise], workouts=[workout], sets=[bad, good])

    assert response["rejected"] == [{"entity": "sets", "id": bad["id"], "code": "validation_error"}]
    assert [row.id for row in table(migrated_engine, WorkoutSet)] == [good["id"]]
    assert len(table(migrated_engine, Exercise)) == 1


def test_sync_accepts_every_exercise_category(device: Device, migrated_engine: Engine) -> None:
    exercises = [
        exercise_row(device.user_id, name=f"Exercicio {category}", category=category)
        for category in CATEGORIES
    ]
    response = device.sync(exercises=exercises)

    assert response["rejected"] == []
    assert {row.category for row in table(migrated_engine, Exercise)} == set(CATEGORIES)


def test_invalid_exercises_and_workouts_are_rejected_per_row(
    device: Device, migrated_engine: Engine
) -> None:
    uid = device.user_id
    good_exercise = exercise_row(uid, name="Remada")
    good_workout = workout_row(uid, date="2026-12-06")
    bad_exercises = [
        exercise_row(uid, category="cardio"),
        exercise_row(uid, name="Rosca antiga", category="braco"),
        exercise_row(uid, name="Agachamento antigo", category="pernas"),
        exercise_row(uid, name="Prancha", category="core"),
        exercise_row(uid, name=""),
        exercise_row(uid, name="   "),
        exercise_row(uid, name="x" * 81),
        exercise_row(uid, name="\u0301"),  # nothing left after normalization
        exercise_row(uid, updated_at="2026-12-07T10:00:00"),
    ]
    bad_workouts = [
        workout_row(uid, date="2026-02-30"),
        workout_row(uid, date="07/12/2026"),
        workout_row(uid, date="2026-12-07T00:00:00"),
        workout_row(uid, updated_at="2026-12-07T10:00:00"),
    ]

    response = device.sync(
        exercises=[*bad_exercises, good_exercise], workouts=[*bad_workouts, good_workout]
    )

    assert {item["code"] for item in response["rejected"]} == {"validation_error"}
    assert len(response["rejected"]) == len(bad_exercises) + len(bad_workouts)
    assert [row.id for row in table(migrated_engine, Exercise)] == [good_exercise["id"]]
    assert [row.id for row in table(migrated_engine, Workout)] == [good_workout["id"]]


def test_rows_without_a_readable_id_are_rejected_with_a_null_id(device: Device) -> None:
    response = device.sync(
        exercises=["oops", 42, None, {}, {"id": 7}, {"id": "nope", "name": "x"}],
    )
    assert (
        response["rejected"]
        == [{"entity": "exercises", "id": None, "code": "validation_error"}] * 6
    )


def test_missing_lists_and_empty_body_are_accepted(device: Device) -> None:
    exercise = exercise_row(device.user_id)
    only_exercises = device.client.post(URL, json={"changes": {"exercises": [exercise]}})
    assert only_exercises.status_code == 200
    assert device.client.post(URL, json={}).status_code == 200
    assert device.client.post(URL, json={"cursor": None, "changes": {}}).status_code == 200


@pytest.mark.parametrize(
    "extra", [{"user_id": "someone-else"}, {"server_updated_at": "2000-01-01T00:00:00Z", "x": 1}]
)
def test_user_id_and_extra_fields_in_the_body_are_ignored(
    extra: dict[str, Any], make_device: Callable[..., Device], migrated_engine: Engine
) -> None:
    ana = make_device("sub-a", "a@example.com")
    bia = make_device("sub-b", "b@example.com")
    exercise, workout, [one] = routine(ana.user_id, n_sets=1)

    response = ana.sync(
        exercises=[exercise | extra | {"user_id": bia.user_id}],
        workouts=[workout | extra | {"user_id": bia.user_id}],
        sets=[one | extra | {"user_id": bia.user_id}],
    )

    assert response["rejected"] == []
    for model in (Exercise, Workout, WorkoutSet):
        assert {row.user_id for row in table(migrated_engine, model)} == {ana.user_id}
    assert bia.sync()["changes"] == {"exercises": [], "workouts": [], "sets": []}


# --- batch size, cursor, auth -------------------------------------------------------


def test_batch_over_the_limit_is_refused_as_a_whole(
    device: Device, migrated_engine: Engine
) -> None:
    exercise, workout, _ = routine(device.user_id, n_sets=0)
    junk = ["x"] * (MAX_BATCH_ROWS - 1)  # + 1 exercise + 1 workout = limit + 1
    response = device.post(exercises=[exercise, *junk], workouts=[workout])

    assert response.status_code == 400
    assert response.json() == {
        "detail": "Lote grande demais: envie no máximo 500 linhas por requisição.",
        "code": "batch_too_large",
    }
    assert table(migrated_engine, Exercise) == []


def test_batch_at_the_limit_is_accepted(device: Device) -> None:
    exercise, workout, sets = routine(device.user_id, n_sets=MAX_BATCH_ROWS - 2)
    response = device.sync(exercises=[exercise], workouts=[workout], sets=sets)
    assert response["rejected"] == []


@pytest.mark.parametrize(
    "cursor",
    ["not-a-date", "2026-12-07T21:00:00", "", 12345, "2026-13-45T00:00:00Z", {"a": 1}],
)
def test_malformed_cursor_is_a_validation_error(cursor: Any, device: Device) -> None:
    response = device.client.post(URL, json={"cursor": cursor, "changes": {}})
    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "validation_error"
    assert body["errors"][0]["field"] == "cursor"


def test_cursor_returned_has_microseconds_and_the_documented_one_is_accepted(
    device: Device,
) -> None:
    first = device.sync()
    assert CURSOR_TS.match(first["cursor"])
    assert device.post(cursor="2026-12-07T21:00:00.000Z").status_code == 200
    assert device.post(cursor="2026-12-07T21:00:00.123456Z").status_code == 200
    assert device.post(cursor=first["cursor"]).status_code == 200


def test_sync_requires_a_session(api: TestClient) -> None:
    response = api.post(URL, json=payload())
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


def test_sync_requires_the_csrf_header(device: Device) -> None:
    response = device.client.post(URL, json=payload(), headers={"X-Requested-With": "other"})
    assert response.status_code == 403
    assert response.json()["code"] == "csrf_header_missing"


# --- representation -----------------------------------------------------------------


def test_returned_rows_have_only_contract_fields_and_millisecond_utc_timestamps(
    device: Device,
) -> None:
    exercise, workout, [one] = routine(device.user_id, n_sets=1)
    # The client's clock may carry an offset; the server answers in UTC with a "Z".
    one["updated_at"] = "2026-12-07T07:00:00.5-03:00"
    one["deleted_at"] = "2026-12-07T07:30:00-03:00"
    response = device.sync(exercises=[exercise], workouts=[workout], sets=[one])

    changes = response["changes"]
    assert set(changes["exercises"][0]) == {"id", "name", "category", "updated_at", "deleted_at"}
    assert set(changes["workouts"][0]) == {"id", "date", "updated_at", "deleted_at"}
    assert set(changes["sets"][0]) == {
        "id",
        "workout_id",
        "exercise_id",
        "exercise_order",
        "set_number",
        "reps",
        "weight_kg",
        "updated_at",
        "deleted_at",
    }
    [returned] = changes["sets"]
    assert returned["updated_at"] == "2026-12-07T10:00:00.500Z"
    assert returned["deleted_at"] == "2026-12-07T10:30:00.000Z"
    assert ROW_TS.match(changes["exercises"][0]["updated_at"])
    assert changes["workouts"][0]["date"] == DAY


WEIGHTS = [0, 0.0, 0.07, 0.1, 20, 20.1, 33.33, 50.25, 62.5, 999.99, 1e1]


def test_weight_goes_in_as_a_number_comes_out_as_a_number_and_stays_exact(
    device: Device, migrated_engine: Engine
) -> None:
    exercise, workout, _ = routine(device.user_id, n_sets=0)
    rows = [
        set_row(workout["id"], exercise["id"], weight_kg=value, set_number=1 + i % 99)
        for i, value in enumerate(WEIGHTS)
    ]
    response = device.sync(exercises=[exercise], workouts=[workout], sets=rows)

    assert response["rejected"] == []
    by_id = {row["id"]: row for row in response["changes"]["sets"]}
    for sent in rows:
        weight = by_id[sent["id"]]["weight_kg"]
        assert isinstance(weight, int | float) and not isinstance(weight, bool)
        assert weight == sent["weight_kg"]
    with Session(migrated_engine) as session:
        for sent in rows:
            stored = session.get(WorkoutSet, sent["id"])
            assert stored is not None
            assert stored.weight_kg == Decimal(repr(float(sent["weight_kg"]))).quantize(
                Decimal("0.01")
            )


def test_weight_is_serialized_as_a_json_number_not_a_string(device: Device) -> None:
    exercise, workout, _ = routine(device.user_id, n_sets=0)
    one = set_row(workout["id"], exercise["id"], weight_kg=20.1)
    response = device.post(exercises=[exercise], workouts=[workout], sets=[one])
    assert '"weight_kg":20.1' in response.text.replace(" ", "")


@pytest.mark.parametrize("bad", [float("nan"), float("inf"), float("-inf"), Decimal("NaN")])
def test_non_finite_weight_is_a_validation_error(bad: object) -> None:
    row = set_row(str(uuid.uuid4()), str(uuid.uuid4()), weight_kg=bad)
    with pytest.raises(ValidationError):
        SetRow.model_validate(row)


def test_deleted_exercise_and_workout_sync_in_both_directions(
    make_device: Callable[..., Device],
) -> None:
    phone = make_device()
    tablet = make_device()
    exercise, workout, _ = routine(phone.user_id, n_sets=0)
    phone.sync(exercises=[exercise], workouts=[workout])
    cursor = tablet.sync()["cursor"]

    phone.sync(
        exercises=[exercise | {"deleted_at": iso(5), "updated_at": iso(5)}],
        workouts=[workout | {"deleted_at": iso(5), "updated_at": iso(5)}],
    )
    pulled = tablet.sync(cursor=cursor)

    assert [row["deleted_at"] for row in pulled["changes"]["exercises"]] == [iso(5)]
    assert [row["deleted_at"] for row in pulled["changes"]["workouts"]] == [iso(5)]

    # A newer edit without `deleted_at` brings the row back.
    restored = tablet.sync(exercises=[exercise | {"updated_at": iso(9)}])
    assert restored["changes"]["exercises"][0]["deleted_at"] is None


def test_equal_updated_at_keeps_the_stored_row(device: Device, migrated_engine: Engine) -> None:
    exercise, workout, _ = routine(device.user_id, n_sets=0)
    device.sync(exercises=[exercise], workouts=[workout])
    device.sync(exercises=[exercise | {"category": "costas"}])
    assert [row.category for row in table(migrated_engine, Exercise)] == ["peito"]


def test_failed_write_fails_the_whole_request_cleanly(
    device: Device, migrated_engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A database failure after rows were flushed: 500 with no details and nothing saved."""

    def broken(*_args: object, **_kwargs: object) -> None:
        raise ValueError("CHECK constraint failed: ck_sets_reps_range secret-detail")

    monkeypatch.setattr(sync_service, "_pull", broken)
    exercise, workout, sets = routine(device.user_id)
    response = device.post(exercises=[exercise], workouts=[workout], sets=sets)

    assert response.status_code == 500
    assert response.json() == {"detail": "Erro interno. Tente novamente.", "code": "internal_error"}
    assert "secret-detail" not in response.text
    for model in (Exercise, Workout, WorkoutSet):
        assert table(migrated_engine, model) == []


# --- service: server clock, ties and paging -----------------------------------------

NOW = dt.datetime(2026, 12, 7, 12, 0, 0, 123456, tzinfo=dt.UTC)
BASE = dt.datetime(2026, 12, 1, tzinfo=dt.UTC)


@pytest.fixture
def session(migrated_engine: Engine) -> Iterator[Session]:
    with Session(migrated_engine) as session:
        yield session


def new_user(session: Session) -> str:
    user = User(
        id=str(uuid.uuid4()),
        google_sub=f"sub-{uuid.uuid4()}",
        email="u@example.com",
        created_at=NOW,
        last_login_at=NOW,
    )
    session.add(user)
    session.flush()
    return user.id


def run(session: Session, user_id: str, **kwargs: Any) -> SyncResult:
    options: dict[str, Any] = {
        "cursor": None,
        "exercises": [],
        "workouts": [],
        "sets": [],
        "now": NOW,
    }
    return apply_sync(session, user_id, **(options | kwargs))


def seed_rows(
    session: Session, user_id: str, set_stamps: list[dt.datetime]
) -> tuple[Exercise, Workout, list[WorkoutSet]]:
    """An exercise and a workout at BASE, plus one set per stamp, written straight to the db."""
    exercise = Exercise(
        id=exercise_id(user_id, "Supino reto"),
        user_id=user_id,
        name="Supino reto",
        name_norm="supino reto",
        category="peito",
        created_at=BASE,
        updated_at=BASE,
        server_updated_at=BASE,
    )
    workout = Workout(
        id=workout_id(user_id, DAY),
        user_id=user_id,
        date=dt.date.fromisoformat(DAY),
        created_at=BASE,
        updated_at=BASE,
        server_updated_at=BASE,
    )
    sets = [
        WorkoutSet(
            id=str(uuid.uuid4()),
            user_id=user_id,
            workout_id=workout.id,
            exercise_id=exercise.id,
            exercise_order=0,
            set_number=1,
            reps=10,
            weight_kg=Decimal("20.00"),
            created_at=BASE,
            updated_at=BASE,
            server_updated_at=stamp,
        )
        for stamp in set_stamps
    ]
    session.add_all([exercise, workout])
    session.flush()
    session.add_all(sets)
    session.flush()
    return exercise, workout, sets


def result_ids(result: SyncResult) -> list[str]:
    return [row.id for row in (*result.exercises, *result.workouts, *result.sets)]


def test_every_written_row_gets_its_own_increasing_server_timestamp(session: Session) -> None:
    user_id = new_user(session)
    exercise, workout, sets = routine(user_id, n_sets=3)
    run(session, user_id, exercises=[exercise], workouts=[workout], sets=sets)

    stamps = [
        session.get(Exercise, exercise["id"]).server_updated_at,  # type: ignore[union-attr]
        session.get(Workout, workout["id"]).server_updated_at,  # type: ignore[union-attr]
        *(session.get(WorkoutSet, row["id"]).server_updated_at for row in sets),  # type: ignore[union-attr]
    ]
    assert stamps == [NOW + i * MICROSECOND for i in range(5)]


def test_new_stamps_go_above_the_greatest_existing_one_even_if_the_clock_is_behind(
    session: Session,
) -> None:
    user_id = new_user(session)
    ahead = NOW + dt.timedelta(hours=1)
    seed_rows(session, user_id, [ahead])
    exercise, workout, [one] = routine(user_id, n_sets=1, name="Remada", minute=1)

    run(session, user_id, exercises=[exercise], workouts=[workout], sets=[one])

    assert session.get(Exercise, exercise["id"]).server_updated_at == ahead + MICROSECOND  # type: ignore[union-attr]
    # The workout of DAY already existed at BASE with an older client timestamp: it is an
    # update, so it also gets a fresh stamp above everything.
    assert session.get(Workout, workout["id"]).server_updated_at == ahead + 2 * MICROSECOND  # type: ignore[union-attr]
    assert session.get(WorkoutSet, one["id"]).server_updated_at == ahead + 3 * MICROSECOND  # type: ignore[union-attr]


def test_server_timestamp_comes_from_the_server_clock_not_the_client(session: Session) -> None:
    user_id = new_user(session)
    exercise = exercise_row(user_id, updated_at="2026-01-01T00:00:00Z")
    run(session, user_id, exercises=[exercise])
    stored = session.get(Exercise, exercise["id"])
    assert stored is not None
    assert stored.server_updated_at == NOW
    assert stored.updated_at == dt.datetime(2026, 1, 1, tzinfo=dt.UTC)


def test_cursor_is_the_clock_minus_slack_when_everything_fits(session: Session) -> None:
    user_id = new_user(session)
    seed_rows(session, user_id, [BASE + i * MICROSECOND for i in range(5)])
    result = run(session, user_id)
    assert (result.cursor, result.has_more) == (NOW - CURSOR_SLACK, False)
    assert len(result_ids(result)) == 7


def test_cursor_never_moves_back_past_the_clients_cursor(session: Session) -> None:
    user_id = new_user(session)
    client_cursor = NOW - dt.timedelta(seconds=10)  # newer than NOW - CURSOR_SLACK
    result = run(session, user_id, cursor=client_cursor)
    assert (result.cursor, result.has_more) == (client_cursor, False)


def test_rows_committed_late_by_a_concurrent_push_are_not_skipped(session: Session) -> None:
    """Device A stamps a row just before B's `now` but commits after B's pull."""
    user_id = new_user(session)
    seed_rows(session, user_id, [BASE])
    first = run(session, user_id)  # B's pull: A's row is not visible yet

    late_stamp = NOW - dt.timedelta(seconds=1)  # stamped by A before B's `now`
    seed_rows_extra(session, user_id, late_stamp)  # ... and committed only now

    second = run(session, user_id, cursor=first.cursor, now=NOW + dt.timedelta(seconds=5))
    assert late_stamp > first.cursor
    assert any(row.server_updated_at == late_stamp for row in second.sets)


def test_pull_returns_only_rows_after_the_cursor(session: Session) -> None:
    user_id = new_user(session)
    _, _, sets = seed_rows(
        session, user_id, [BASE + i * dt.timedelta(minutes=1) for i in range(1, 4)]
    )
    result = run(session, user_id, cursor=sets[0].server_updated_at)
    assert sorted(row.id for row in result.sets) == sorted(row.id for row in sets[1:])
    assert result.exercises == [] and result.workouts == []


def test_exactly_the_limit_is_one_page_and_one_more_row_makes_a_second(session: Session) -> None:
    user_id = new_user(session)
    stamps = [BASE + dt.timedelta(seconds=1 + i) for i in range(PULL_LIMIT - 2)]  # + ex + wk
    seed_rows(session, user_id, stamps)
    exact = run(session, user_id)
    assert (len(result_ids(exact)), exact.has_more, exact.cursor) == (
        PULL_LIMIT,
        False,
        NOW - CURSOR_SLACK,
    )

    extra = BASE + dt.timedelta(days=1)
    seed_rows_extra(session, user_id, extra)
    page1 = run(session, user_id)
    assert (len(result_ids(page1)), page1.has_more) == (PULL_LIMIT, True)
    assert page1.cursor == stamps[-1]
    page2 = run(session, user_id, cursor=page1.cursor)
    assert (len(result_ids(page2)), page2.has_more, page2.cursor) == (
        1,
        False,
        NOW - CURSOR_SLACK,
    )


def seed_rows_extra(session: Session, user_id: str, stamp: dt.datetime) -> None:
    exercise = session.get(Exercise, exercise_id(user_id, "Supino reto"))
    workout = session.get(Workout, workout_id(user_id, DAY))
    assert exercise is not None and workout is not None
    session.add(
        WorkoutSet(
            id=str(uuid.uuid4()),
            user_id=user_id,
            workout_id=workout.id,
            exercise_id=exercise.id,
            exercise_order=0,
            set_number=1,
            reps=10,
            weight_kg=Decimal("20.00"),
            created_at=BASE,
            updated_at=BASE,
            server_updated_at=stamp,
        )
    )
    session.flush()


def test_tie_over_the_limit_is_never_split(session: Session) -> None:
    """1100 rows share one `server_updated_at`: the cut must send the whole group."""
    user_id = new_user(session)
    tie = BASE + dt.timedelta(hours=1)
    later = [tie + dt.timedelta(seconds=1 + i) for i in range(50)]
    exercise, workout, sets = seed_rows(session, user_id, [tie] * 1100 + later)
    everything = {exercise.id, workout.id} | {row.id for row in sets}

    page1 = run(session, user_id)
    assert page1.has_more is True
    assert page1.cursor == tie
    assert len(result_ids(page1)) == 2 + 1100  # past the limit, on purpose
    page2 = run(session, user_id, cursor=page1.cursor)
    assert (len(result_ids(page2)), page2.has_more) == (50, False)

    seen = result_ids(page1) + result_ids(page2)
    assert len(seen) == len(set(seen))
    assert set(seen) == everything


def test_limit_falling_inside_a_tie_group_extends_the_page_to_the_end_of_the_group(
    session: Session,
) -> None:
    user_id = new_user(session)
    t1 = BASE + dt.timedelta(hours=1)
    t2 = t1 + dt.timedelta(hours=1)
    t3 = t2 + dt.timedelta(hours=1)
    # 2 (exercise, workout) + 988 at t1 + 30 at t2: the 1000th row is in the middle of t2.
    _, _, sets = seed_rows(session, user_id, [t1] * 988 + [t2] * 30 + [t3] * 5)

    page1 = run(session, user_id)
    assert len(result_ids(page1)) == 2 + 988 + 30
    assert (page1.has_more, page1.cursor) == (True, t2)
    page2 = run(session, user_id, cursor=page1.cursor)
    assert len(result_ids(page2)) == 5
    assert page2.has_more is False
    assert set(result_ids(page1)).isdisjoint(result_ids(page2))
    assert {row.id for row in (*page1.sets, *page2.sets)} == {row.id for row in sets}


def test_rows_pushed_together_survive_paging_across_the_cut(session: Session) -> None:
    """One push of 500 rows, pulled in pages of ~1000 after more history: nothing is skipped."""
    user_id = new_user(session)
    seed_rows(session, user_id, [BASE + dt.timedelta(seconds=1 + i) for i in range(700)])
    exercise, workout, sets = routine(user_id, n_sets=480, minute=5, name="Remada")
    run(session, user_id, exercises=[exercise], workouts=[workout], sets=sets)

    page1 = run(session, user_id)
    page2 = run(session, user_id, cursor=page1.cursor)
    seen = result_ids(page1) + result_ids(page2)
    assert len(seen) == len(set(seen))
    assert {row["id"] for row in sets} <= set(seen)
    assert page1.has_more is True and page2.has_more is False


def test_counts_do_not_change_when_the_same_push_is_applied_twice(session: Session) -> None:
    user_id = new_user(session)
    exercise, workout, sets = routine(user_id, n_sets=4)
    first = run(session, user_id, exercises=[exercise], workouts=[workout], sets=sets)
    second = run(
        session,
        user_id,
        now=NOW + dt.timedelta(seconds=5),
        exercises=[exercise],
        workouts=[workout],
        sets=sets,
    )
    assert second.rejected == first.rejected == []
    for model, expected in ((Exercise, 1), (Workout, 1), (WorkoutSet, 4)):
        assert session.scalar(select(func.count()).select_from(model)) == expected
    # Nothing was rewritten, so the stamps are still the ones from the first push.
    assert max(row.server_updated_at for row in second.sets) < NOW + dt.timedelta(seconds=1)


# --- against the real libSQL server -------------------------------------------------


@pytest.mark.integration
def test_server_full_sync_push_and_pull(
    server_engine: Engine, make_client: Callable[..., TestClient], fake_google: FakeGoogle
) -> None:
    sub = f"it-{uuid.uuid4()}"
    fake_google.add("tok", sub=sub, email=f"{sub}@example.com", name="It")
    phone = make_client(server_engine, csrf=True)
    tablet = make_client(server_engine, csrf=True)
    user_id = phone.post("/api/v1/auth/google", json={"credential": "tok"}).json()["user"]["id"]
    tablet.post("/api/v1/auth/google", json={"credential": "tok"})

    try:
        exercise, workout, sets = routine(user_id, n_sets=2)
        bad = set_row(workout["id"], exercise["id"], reps=0)
        pushed = phone.post(
            URL, json=payload(exercises=[exercise], workouts=[workout], sets=[*sets, bad])
        )
        assert pushed.status_code == 200, pushed.text
        assert pushed.json()["rejected"] == [
            {"entity": "sets", "id": bad["id"], "code": "validation_error"}
        ]

        pulled = tablet.post(URL, json=payload()).json()
        assert ids(pulled["changes"]["exercises"]) == {exercise["id"]}
        assert ids(pulled["changes"]["workouts"]) == {workout["id"]}
        assert ids(pulled["changes"]["sets"]) == ids(sets)
        assert {row["weight_kg"] for row in pulled["changes"]["sets"]} == {20.0}
        assert pulled["has_more"] is False

        again = phone.post(
            URL,
            json=payload(
                cursor=pulled["cursor"], exercises=[exercise], workouts=[workout], sets=sets
            ),
        ).json()
        assert again["rejected"] == []
        with Session(server_engine) as session:
            assert (
                session.scalar(
                    select(func.count())
                    .select_from(WorkoutSet)
                    .where(WorkoutSet.user_id == user_id)
                )
                == 2
            )
    finally:
        with Session(server_engine) as session:
            session.execute(delete(User).where(User.id == user_id))
            session.commit()
