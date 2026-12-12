"""Helpers for exercising MCP over the real HTTP endpoint."""

from base64 import urlsafe_b64encode
from hashlib import sha256
from typing import Any
from urllib.parse import parse_qs, urlsplit

from fastapi.testclient import TestClient
from httpx import Response

from app.config import MCP_OAUTH_PATH, MCP_PATH

CALLBACK = "https://agent.example/callback"
RESOURCE_URL = f"https://testserver{MCP_PATH}"
VERIFIER = "test-verifier-with-at-least-forty-three-characters"
CHALLENGE = urlsafe_b64encode(sha256(VERIFIER.encode()).digest()).decode().rstrip("=")


def register_oauth_client(client: TestClient, method: str = "none") -> dict[str, Any]:
    response = client.post(
        f"{MCP_OAUTH_PATH}/register",
        json={
            "redirect_uris": [CALLBACK],
            "client_name": "Test Agent",
            "token_endpoint_auth_method": method,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def authorization_request(client: TestClient, client_id: str, **params: str) -> Response:
    return client.get(
        f"{MCP_OAUTH_PATH}/authorize",
        params={
            "client_id": client_id,
            "redirect_uri": CALLBACK,
            "response_type": "code",
            "code_challenge": CHALLENGE,
            "code_challenge_method": "S256",
            "scope": "workouts:read",
            "resource": RESOURCE_URL,
            "state": "agent-state",
            **params,
        },
        follow_redirects=False,
    )


def grant_code(
    client: TestClient, client_id: str, *, request_drafts: bool = False, allow_drafts: bool = False
) -> str:
    scopes = "workouts:read workout_drafts:write" if request_drafts else "workouts:read"
    response = authorization_request(client, client_id, scope=scopes)
    assert response.status_code == 302, response.text
    request = parse_qs(urlsplit(response.headers["location"]).query)["pedido"][0]
    approved = client.post(
        "/api/v1/mcp/connection/consent",
        json={"request": request, "approve": True, "allow_drafts": allow_drafts},
    )
    assert approved.status_code == 200, approved.text
    callback = urlsplit(approved.json()["redirect_url"])
    assert callback.hostname == "agent.example"
    assert parse_qs(callback.query)["state"] == ["agent-state"]
    return parse_qs(callback.query)["code"][0]


def exchange_code(
    client: TestClient, oauth_client: dict[str, Any], code: str, **extra: str
) -> Response:
    data = {
        "grant_type": "authorization_code",
        "client_id": oauth_client["client_id"],
        "code": code,
        "code_verifier": VERIFIER,
        "redirect_uri": CALLBACK,
        "resource": RESOURCE_URL,
    }
    if oauth_client.get("client_secret"):
        data["client_secret"] = oauth_client["client_secret"]
    return client.post(f"{MCP_OAUTH_PATH}/token", data=data | extra)


def connect_owner(client: TestClient, google_token: str, *, drafts: bool = False) -> dict[str, Any]:
    assert client.post("/api/v1/auth/google", json={"credential": google_token}).status_code == 200
    oauth_client = register_oauth_client(client)
    code = grant_code(client, oauth_client["client_id"], request_drafts=drafts, allow_drafts=drafts)
    token = exchange_code(client, oauth_client, code)
    assert token.status_code == 200, token.text
    return token.json()


def send_mcp(
    client: TestClient,
    method: str,
    params: dict[str, Any] | None = None,
    *,
    token: str | None = None,
    origin: str | None = None,
) -> Response:
    headers = {"Accept": "application/json, text/event-stream"}
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    if origin is not None:
        headers["Origin"] = origin
    message = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}
    return client.post(MCP_PATH, json=message, headers=headers)


def call_workouts(
    client: TestClient, date_from: str, date_to: str, *, token: str | None = None
) -> Response:
    return send_mcp(
        client,
        "tools/call",
        {"name": "list_workouts", "arguments": {"from": date_from, "to": date_to}},
        token=token,
    )


def call_draft(client: TestClient, arguments: dict[str, Any], *, token: str) -> dict[str, Any]:
    response = send_mcp(
        client,
        "tools/call",
        {"name": "create_workout_draft", "arguments": arguments},
        token=token,
    )
    assert response.status_code == 200, response.text
    return response.json()["result"]


def draft_payload(**overrides: Any) -> dict[str, Any]:
    return {
        "schema_version": 1,
        "idempotency_key": "sample",
        "name": "Peito e tríceps",
        "suggested_date": "2026-12-07",
        "exercises": [
            {
                "name": "Supino reto",
                "category": "peito",
                "target": {
                    "sets": 3,
                    "reps_min": 8,
                    "reps_max": 12,
                    "weight_kg": 0,
                },
            },
            {"name": "Tríceps na polia", "category": "triceps"},
        ],
    } | overrides
