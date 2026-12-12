"""Rule 1 (AGENTS.md): every data route returns only the logged-in user's data.

One section per route. Each new route with data adds its test here, with users A and B
logged in through separate clients (separate cookie jars).
"""

from collections.abc import Callable
from typing import Any

import pytest
from conftest import FakeGoogle
from fastapi.testclient import TestClient
from mcp_requests import call_draft, connect_owner, draft_payload, send_mcp
from sqlalchemy import Engine
from sync_rows import iso, payload, routine, set_row

from app.core.categories import CATEGORIES


@pytest.fixture
def two_users(
    migrated_engine: Engine, make_client: Callable[..., TestClient], fake_google: FakeGoogle
) -> tuple[TestClient, TestClient]:
    """Clients logged in as user A and user B, on the same database."""
    clients: list[TestClient] = []
    for name in ("A", "B"):
        fake_google.add(
            f"tok-{name}",
            sub=f"sub-{name}",
            email=f"{name.lower()}@example.com",
            name=f"User {name}",
        )
        client = make_client(migrated_engine, csrf=True)
        response = client.post("/api/v1/auth/google", json={"credential": f"tok-{name}"})
        assert response.status_code == 200
        clients.append(client)
    return clients[0], clients[1]


# --- GET /me ------------------------------------------------------------------------


def test_me_returns_only_own_data(two_users: tuple[TestClient, TestClient]) -> None:
    a, b = two_users
    me_a = a.get("/api/v1/me").json()
    me_b = b.get("/api/v1/me").json()
    assert (me_a["email"], me_a["name"]) == ("a@example.com", "User A")
    assert (me_b["email"], me_b["name"]) == ("b@example.com", "User B")
    assert me_a["id"] != me_b["id"]


def test_me_ignores_user_id_from_the_request(two_users: tuple[TestClient, TestClient]) -> None:
    a, b = two_users
    b_id = b.get("/api/v1/me").json()["id"]
    response = a.get("/api/v1/me", params={"user_id": b_id}, headers={"X-User-Id": b_id})
    assert response.json()["email"] == "a@example.com"


# --- POST /sync ---------------------------------------------------------------------


def _sync(client: TestClient, **kwargs: Any) -> dict[str, Any]:
    response = client.post("/api/v1/sync", json=payload(**kwargs))
    assert response.status_code == 200, response.text
    return response.json()


def _user_id(client: TestClient) -> str:
    return str(client.get("/api/v1/me").json()["id"])


def test_sync_does_not_pull_another_users_rows(two_users: tuple[TestClient, TestClient]) -> None:
    a, b = two_users
    exercise, workout, sets = routine(_user_id(a), n_sets=3)
    _sync(a, exercises=[exercise], workouts=[workout], sets=sets)
    assert len(_sync(a)["changes"]["sets"]) == 3

    for cursor in (None, "2000-01-01T00:00:00.000Z"):
        pulled = _sync(b, cursor=cursor)
        assert pulled["changes"] == {"exercises": [], "workouts": [], "sets": []}
        assert pulled["rejected"] == []


def test_sync_cannot_change_another_users_rows(two_users: tuple[TestClient, TestClient]) -> None:
    a, b = two_users
    a_id, b_id = _user_id(a), _user_id(b)
    exercise, workout, [owned] = routine(a_id, n_sets=1)
    _sync(a, exercises=[exercise], workouts=[workout], sets=[owned])

    b_exercise, b_workout, _ = routine(b_id, n_sets=0, minute=40)
    attempts = {
        # A's exercise and workout: the deterministic ID is derived from B's user ID, so it differs.
        "exercises": [
            exercise | {"name": "Supino reto", "category": "costas", "updated_at": iso(50)}
        ],
        "workouts": [workout | {"deleted_at": iso(50), "updated_at": iso(50)}],
        # A's set ID, even with B's own parents and a newer timestamp.
        "sets": [
            owned
            | {
                "workout_id": b_workout["id"],
                "exercise_id": b_exercise["id"],
                "reps": 1,
                "updated_at": iso(50),
            },
            # A new set, but hanging from A's exercise and workout.
            set_row(workout["id"], exercise["id"], minute=50),
        ],
    }
    response = _sync(
        b,
        exercises=[b_exercise, *attempts["exercises"]],
        workouts=[b_workout, *attempts["workouts"]],
        sets=attempts["sets"],
    )

    assert [(item["entity"], item["code"]) for item in response["rejected"]] == [
        ("exercises", "invalid_id"),
        ("workouts", "invalid_id"),
        ("sets", "foreign_owner"),
        ("sets", "foreign_owner"),
    ]
    # Nothing of A's reaches B, and A's data is exactly as A left it.
    assert ids_of(response["changes"]["sets"]) == set()
    assert ids_of(response["changes"]["exercises"]) == {b_exercise["id"]}
    after = _sync(a)["changes"]
    assert [(row["id"], row["category"], row["deleted_at"]) for row in after["exercises"]] == [
        (exercise["id"], "peito", None)
    ]
    assert [row["deleted_at"] for row in after["workouts"]] == [None]
    assert [(row["id"], row["reps"]) for row in after["sets"]] == [(owned["id"], 10)]


def ids_of(rows: list[dict[str, Any]]) -> set[str]:
    return {row["id"] for row in rows}


# --- GET /exercises, /workouts, /records --------------------------------------------


def _own_data(client: TestClient, **set_overrides: Any) -> dict[str, Any]:
    """Logs one exercise, one workout and two sets for the client's user through `/sync`."""
    exercise, workout, sets = routine(_user_id(client), n_sets=2, name="Supino reto")
    _sync(
        client,
        exercises=[exercise],
        workouts=[workout],
        sets=[row | set_overrides for row in sets],
    )
    return {"exercise": exercise, "workout": workout}


def test_exercises_return_only_own_data(two_users: tuple[TestClient, TestClient]) -> None:
    a, b = two_users
    mine = _own_data(a)
    assert [e["id"] for e in a.get("/api/v1/exercises").json()] == [mine["exercise"]["id"]]
    assert b.get("/api/v1/exercises").json() == []
    # B's search cannot find A's names, with or without `today`.
    assert b.get("/api/v1/exercises", params={"q": "supino"}).json() == []
    assert b.get("/api/v1/exercises", params={"q": "SUPINO", "today": "2026-12-31"}).json() == []
    # A user_id in the query string is ignored.
    assert b.get("/api/v1/exercises", params={"user_id": _user_id(a)}).json() == []


def test_exercises_with_the_same_name_do_not_mix(
    two_users: tuple[TestClient, TestClient],
) -> None:
    a, b = two_users
    mine = _own_data(a, reps=10, weight_kg=20.0)
    own = _own_data(b, reps=3, weight_kg=5.5)
    [item] = b.get("/api/v1/exercises", params={"q": "supino"}).json()
    assert item["id"] == own["exercise"]["id"] != mine["exercise"]["id"]
    assert item["last_sets"] == [
        {"set_number": 1, "reps": 3, "weight_kg": 5.5},
        {"set_number": 2, "reps": 3, "weight_kg": 5.5},
    ]


def test_workouts_return_only_own_data(two_users: tuple[TestClient, TestClient]) -> None:
    a, b = two_users
    mine = _own_data(a)
    window = {"from": "2026-12-01", "to": "2026-12-31"}
    assert [w["id"] for w in a.get("/api/v1/workouts", params=window).json()] == [
        mine["workout"]["id"]
    ]
    assert b.get("/api/v1/workouts", params=window).json() == []
    assert b.get("/api/v1/workouts", params={"user_id": _user_id(a), **window}).json() == []

    # Same date for B: B sees its own workout, with its own sets only.
    own = _own_data(b, reps=3)
    [seen] = b.get("/api/v1/workouts", params=window).json()
    assert seen["id"] == own["workout"]["id"] != mine["workout"]["id"]
    assert (seen["exercise_count"], seen["set_count"]) == (1, 2)
    assert {s["reps"] for s in seen["exercises"][0]["sets"]} == {3}


def test_mcp_workouts_and_connection_revocation_only_affect_the_token_owner(
    two_users: tuple[TestClient, TestClient], mcp_api: TestClient
) -> None:
    a, b = two_users
    _own_data(a, reps=10, weight_kg=100)
    _own_data(b, reps=3, weight_kg=5.5)
    token_a = connect_owner(mcp_api, "tok-A")["access_token"]
    token_b = connect_owner(mcp_api, "tok-B")["access_token"]

    window = {"from": "2026-12-01", "to": "2026-12-31"}
    for token, owner, other in ((token_a, a, b), (token_b, b, a)):
        reply = send_mcp(
            mcp_api,
            "tools/call",
            {"name": "list_workouts", "arguments": {**window, "user_id": _user_id(other)}},
            token=token,
        )
        assert reply.status_code == 200
        result = reply.json()["result"]
        assert result.get("isError") is False, result
        assert result["structuredContent"]["workouts"] == (
            owner.get("/api/v1/workouts", params=window).json()
        )

    assert mcp_api.delete("/api/v1/mcp/connection").status_code == 204
    assert send_mcp(mcp_api, "tools/list", token=token_b).status_code == 401
    assert send_mcp(mcp_api, "tools/list", token=token_a).status_code == 200
    mcp_api.cookies.clear()
    assert (
        mcp_api.get(
            "/api/v1/workouts", params=window, headers={"Authorization": f"Bearer {token_a}"}
        ).status_code
        == 401
    )


def test_export_contains_only_own_data(two_users: tuple[TestClient, TestClient]) -> None:
    a, b = two_users
    _own_data(a, reps=10, weight_kg=100.0)
    params = {"days": 7, "today": "2026-12-31"}

    mine = a.get("/api/v1/export", params={"days": 7, "today": "2026-12-07"})
    assert "Supino reto" in mine.text and "10×100" in mine.text

    seen = b.get("/api/v1/export", params={"days": 7, "today": "2026-12-07"})
    assert seen.status_code == 200
    assert "Supino reto" not in seen.text and "100" not in seen.text
    assert "treinos: 0\n" in seen.text
    # A user_id in the query string is ignored.
    spoof = b.get("/api/v1/export", params={**params, "user_id": _user_id(a)})
    assert "Supino reto" not in spoof.text

    # B's own lighter lift of the same exercise name is a first record for B only.
    _own_data(b, reps=3, weight_kg=5.5)
    own = b.get("/api/v1/export", params={"days": 1, "today": "2026-12-07"}).text
    assert "3×5,5 ×2" in own and "10×100" not in own
    assert "**RP:** Supino reto 5,5 kg × 3" in own


def test_records_return_only_own_data(two_users: tuple[TestClient, TestClient]) -> None:
    a, b = two_users
    _own_data(a, weight_kg=100.0)
    records_a = {g["category"]: g["items"] for g in a.get("/api/v1/records").json()}
    assert [i["weight_kg"] for i in records_a["peito"]] == [100.0]

    records_b = b.get("/api/v1/records").json()
    assert [g["category"] for g in records_b] == list(CATEGORIES)
    assert all(g["items"] == [] for g in records_b)

    # B's lighter lift of the same exercise name is B's record; A's stays untouched.
    _own_data(b, weight_kg=5.5)
    records_b = {g["category"]: g["items"] for g in b.get("/api/v1/records").json()}
    assert [i["weight_kg"] for i in records_b["peito"]] == [5.5]
    records_a = {g["category"]: g["items"] for g in a.get("/api/v1/records").json()}
    assert [i["weight_kg"] for i in records_a["peito"]] == [100.0]


# --- GET /me/export, DELETE /me -----------------------------------------------------


def test_account_export_contains_only_own_data(two_users: tuple[TestClient, TestClient]) -> None:
    a, b = two_users
    mine = _own_data(a)

    exported = a.get("/api/v1/me/export").json()
    assert exported["user"]["email"] == "a@example.com"
    assert [row["id"] for row in exported["exercises"]] == [mine["exercise"]["id"]]
    assert len(exported["sets"]) == 2

    seen = b.get("/api/v1/me/export", params={"user_id": _user_id(a)}).json()
    assert seen["user"]["email"] == "b@example.com"
    assert (seen["exercises"], seen["workouts"], seen["sets"]) == ([], [], [])

    # B's own data of the same name is B's alone.
    own = _own_data(b)
    seen = b.get("/api/v1/me/export").json()
    assert [row["id"] for row in seen["exercises"]] == [own["exercise"]["id"]]
    assert ids_of(seen["sets"]).isdisjoint(ids_of(exported["sets"]))


def test_deleting_an_account_never_touches_another_user(
    two_users: tuple[TestClient, TestClient],
) -> None:
    a, b = two_users
    a_id, b_id = _user_id(a), _user_id(b)
    _own_data(a)
    own = _own_data(b, reps=3)
    before = b.get("/api/v1/me/export").json()

    # A user_id in the query string or body is ignored: it is always the session's user.
    response = a.delete("/api/v1/me", params={"user_id": b_id}, headers={"X-User-Id": b_id})
    assert response.status_code == 204

    assert a.get("/api/v1/me").status_code == 401
    assert b.get("/api/v1/me").json()["id"] == b_id != a_id
    assert b.get("/api/v1/me/export").json() == before
    assert [e["id"] for e in b.get("/api/v1/exercises").json()] == [own["exercise"]["id"]]
    assert len(_sync(b)["changes"]["sets"]) == 2


def test_draft_api_and_completion_are_isolated(
    two_users: tuple[TestClient, TestClient],
    mcp_api: TestClient,
) -> None:
    a, b = two_users
    token_a = connect_owner(mcp_api, "tok-A", drafts=True)["access_token"]
    plan = call_draft(mcp_api, draft_payload(), token=token_a)["structuredContent"]
    mine = _own_data(a)["workout"]
    route = f"/api/v1/workout-plans/{plan['draft_id']}"
    assert a.get(route).status_code == 200
    assert b.get("/api/v1/workout-plans").json() == []
    assert b.get(route).status_code == 404
    assert (
        b.post(
            f"{route}/accept",
            json={
                "revision": 1,
                "planned_date": mine["date"],
                "payload": a.get(route).json()["payload"],
            },
        ).status_code
        == 404
    )
    assert b.post(f"{route}/discard", json={"revision": 1}).status_code == 404
    set_id = _sync(a)["changes"]["sets"][0]["id"]
    assert (
        b.post(
            f"{route}/complete",
            json={
                "revision": 1,
                "workout_id": mine["id"],
                "set_ids": [set_id],
            },
        ).status_code
        == 404
    )
    workout = f"/api/v1/workouts/{mine['id']}"
    assert b.get(f"{workout}/completion").status_code == 404
    assert b.post(f"{workout}/complete", json={"set_ids": [set_id]}).status_code == 404
