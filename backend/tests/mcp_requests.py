"""Helpers for exercising MCP over the real HTTP endpoint."""

from typing import Any

from fastapi.testclient import TestClient
from httpx import Response

from app.config import MCP_PATH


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
