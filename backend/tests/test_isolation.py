"""Rule 1 (AGENTS.md): every data route returns only the logged-in user's data.

One section per route. Each new route with data adds its test here, with users A and B
logged in through separate clients (separate cookie jars).
"""

from collections.abc import Callable

import pytest
from conftest import FakeGoogle
from fastapi.testclient import TestClient
from sqlalchemy import Engine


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
