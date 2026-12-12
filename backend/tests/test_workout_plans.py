from typing import Any
from uuid import uuid4

from conftest import FakeGoogle
from fastapi.testclient import TestClient
from mcp_requests import (
    RESOURCE_URL,
    call_draft,
    call_workouts,
    connect_owner,
    draft_payload,
    exchange_code,
    grant_code,
    register_oauth_client,
    send_mcp,
)
from sync_rows import DAY, payload, routine

from app.config import MCP_OAUTH_PATH

PLANS = "/api/v1/workout-plans"


def test_draft_requires_opt_in_and_refresh_cannot_escalate(
    mcp_api: TestClient, fake_google: FakeGoogle
) -> None:
    fake_google.add("owner")
    assert mcp_api.post("/api/v1/auth/google", json={"credential": "owner"}).status_code == 200
    client = register_oauth_client(mcp_api)
    requested = grant_code(mcp_api, client["client_id"], request_drafts=True)
    read = exchange_code(mcp_api, client, requested).json()
    assert read["scope"] == "workouts:read"
    result = call_draft(mcp_api, draft_payload(), token=read["access_token"])
    assert result["isError"] and "insufficient_scope" in result["content"][0]["text"]
    refresh = {
        "grant_type": "refresh_token",
        "client_id": client["client_id"],
        "resource": RESOURCE_URL,
    }
    invalid = mcp_api.post(
        f"{MCP_OAUTH_PATH}/token",
        data=refresh | {"refresh_token": read["refresh_token"], "scope": "workout_drafts:write"},
    )
    assert invalid.json()["error"] == "invalid_scope"

    approved = grant_code(mcp_api, client["client_id"], request_drafts=True, allow_drafts=True)
    write = exchange_code(mcp_api, client, approved).json()
    assert write["scope"] == "workouts:read workout_drafts:write"
    tools = send_mcp(mcp_api, "tools/list", token=write["access_token"]).json()["result"]["tools"]
    assert [tool["name"] for tool in tools] == ["list_workouts", "create_workout_draft"]
    assert tools[1]["inputSchema"]["additionalProperties"] is False
    assert mcp_api.get("/api/v1/mcp/connection").json()["scopes"] == write["scope"].split()
    narrowed = mcp_api.post(
        f"{MCP_OAUTH_PATH}/token",
        data=refresh | {"refresh_token": write["refresh_token"], "scope": "workouts:read"},
    ).json()
    assert narrowed["scope"] == "workouts:read"
    assert call_draft(mcp_api, draft_payload(), token=narrowed["access_token"])["isError"]
    assert send_mcp(mcp_api, "tools/list", token=write["access_token"]).status_code == 401


def approve(client: TestClient, plan: dict[str, Any], day: str = DAY):
    return client.post(
        f"{PLANS}/{plan['id']}/accept",
        json={"revision": plan["revision"], "planned_date": day, "payload": plan["payload"]},
    )


def test_accept_and_complete_with_actual_sets_and_retries(
    mcp_api: TestClient, fake_google: FakeGoogle
) -> None:
    fake_google.add("owner")
    token = connect_owner(mcp_api, "owner", drafts=True)["access_token"]
    draft = draft_payload()
    first = call_draft(mcp_api, draft, token=token)["structuredContent"]
    again = call_draft(mcp_api, draft | {"name": " Peito  e tríceps "}, token=token)[
        "structuredContent"
    ]
    assert first == again
    assert (
        "idempotency_conflict"
        in call_draft(mcp_api, draft | {"name": "Outro"}, token=token)["content"][0]["text"]
    )
    invalid = call_draft(mcp_api, draft | {"user_id": "qualquer"}, token=token)
    assert invalid["isError"] and "user_id (extra_forbidden)" in invalid["content"][0]["text"]
    other = call_draft(mcp_api, draft | {"idempotency_key": "other"}, token=token)[
        "structuredContent"
    ]

    initial = mcp_api.get(f"{PLANS}/{first['draft_id']}").json()
    response = approve(mcp_api, initial)
    assert response.status_code == 200, response.text
    applied = response.json()
    assert applied["status"] == "planned" and applied["revision"] == 2
    assert approve(mcp_api, initial).json() == applied
    assert call_draft(mcp_api, draft, token=token)["structuredContent"]["status"] == "planned"
    second = mcp_api.get(f"{PLANS}/{other['draft_id']}").json()
    conflict = approve(mcp_api, second)
    assert conflict.status_code == 409 and conflict.json()["code"] == "plan_date_taken"
    assert conflict.json()["plan"]["id"] == second["id"]

    owner = mcp_api.get("/api/v1/me").json()["id"]
    exercise, workout, [set_row] = routine(owner, n_sets=1)
    proof = {"revision": 2, "workout_id": workout["id"], "set_ids": [set_row["id"]]}
    route = f"{PLANS}/{applied['id']}"
    assert mcp_api.post(f"{route}/complete", json=proof).json()["code"] == "plan_requires_set"
    assert (
        call_workouts(mcp_api, DAY, DAY, token=token).json()["result"]["structuredContent"][
            "workouts"
        ]
        == []
    )
    assert (
        mcp_api.post(
            "/api/v1/sync", json=payload(exercises=[exercise], workouts=[workout], sets=[set_row])
        ).status_code
        == 200
    )
    assert mcp_api.post(f"{route}/discard", json={"revision": 2}).json()["code"] == "plan_has_sets"
    response = mcp_api.post(f"{route}/complete", json=proof)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["status"] == "completed" and result["workout_id"] == workout["id"]
    assert mcp_api.post(f"{route}/complete", json=proof).json() == result
    logged = call_workouts(mcp_api, DAY, DAY, token=token).json()["result"]["structuredContent"][
        "workouts"
    ]
    assert logged[0]["exercises"][0]["sets"] == [{"set_number": 1, "reps": 10, "weight_kg": 20.0}]

    assert mcp_api.delete("/api/v1/mcp/connection").status_code == 204
    assert mcp_api.get(f"{PLANS}/{applied['id']}").json()["status"] == "completed"


def test_cancel_releases_reserved_date_and_manual_completion_is_durable(
    mcp_api: TestClient, fake_google: FakeGoogle
) -> None:
    fake_google.add("owner")
    token = connect_owner(mcp_api, "owner", drafts=True)["access_token"]
    new = call_draft(mcp_api, draft_payload(), token=token)["structuredContent"]
    ref = f"{PLANS}/{new['draft_id']}"
    plan = mcp_api.get(ref).json()
    assert approve(mcp_api, plan).status_code == 200
    assert mcp_api.post(f"{ref}/discard", json={"revision": 2}).json()["planned_date"] is None

    owner = mcp_api.get("/api/v1/me").json()["id"]
    exercise, workout, [set_row] = routine(owner, n_sets=1)
    assert (
        mcp_api.post(
            "/api/v1/sync", json=payload(exercises=[exercise], workouts=[workout], sets=[set_row])
        ).status_code
        == 200
    )
    route = f"/api/v1/workouts/{workout['id']}"
    assert (
        mcp_api.post(f"{route}/complete", json={"set_ids": [str(uuid4())]}).json()["code"]
        == "workout_requires_set"
    )
    completed = mcp_api.post(f"{route}/complete", json={"set_ids": [set_row["id"]]}).json()
    assert completed["completed_at"]
    assert mcp_api.get(f"{route}/completion").json() == completed
    assert mcp_api.post(f"{route}/complete", json={"set_ids": [set_row["id"]]}).json() == completed

    other = call_draft(mcp_api, draft_payload(idempotency_key="other"), token=token)[
        "structuredContent"
    ]
    same_day = mcp_api.get(f"{PLANS}/{other['draft_id']}").json()
    assert approve(mcp_api, same_day).json()["code"] == "workout_already_completed"
    assert approve(mcp_api, same_day, "2026-12-08").json()["status"] == "planned"
