"""Rule 1 (AGENTS.md): every data route returns only the logged-in user's data.

One section per route. Each new route with data adds its test here, with users A and B
logged in through separate clients (separate cookie jars).
"""

from collections.abc import Callable
from typing import Any

import pytest
from conftest import FakeGoogle
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sync_rows import iso, payload, routine, set_row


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
