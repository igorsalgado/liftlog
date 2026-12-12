"""MCP transport, simulation and authorization contract."""

import time
from collections.abc import Iterator
from typing import Any

import pytest
import requests
from fastapi.testclient import TestClient
from mcp_requests import call_workouts, send_mcp
from pydantic import ValidationError

from app.config import MCP_PATH, Settings
from app.main import create_app


@pytest.fixture
def demo_mcp() -> Iterator[TestClient]:
    settings = Settings(_env_file=None, mcp_mode="demo")
    with TestClient(create_app(settings), base_url="http://localhost") as client:
        yield client


def test_demo_supports_discovery_and_repeatable_workout_reads(demo_mcp: TestClient) -> None:
    initialized = send_mcp(
        demo_mcp,
        "initialize",
        {
            "protocolVersion": "2025-11-25",
            "clientInfo": {"name": "test", "version": "1"},
            "capabilities": {},
        },
    ).json()["result"]
    assert "demonstração" in initialized["serverInfo"]["name"]
    [tool] = send_mcp(demo_mcp, "tools/list").json()["result"]["tools"]
    assert tool["name"] == "list_workouts"
    assert tool["annotations"]["readOnlyHint"]
    assert set(tool["inputSchema"]["properties"]) == {"from", "to"}

    first = call_workouts(demo_mcp, "2026-11-23", "2026-12-06")
    second = call_workouts(demo_mcp, "2026-11-23", "2026-12-06")
    assert first.headers["Cache-Control"] == "no-store"
    result = first.json()["result"]
    assert result.get("isError") is False, result
    data = result["structuredContent"]
    assert data["request_id"] != second.json()["result"]["structuredContent"]["request_id"]
    assert [
        (workout["date"], workout["exercises"][0]["sets"][0]["weight_kg"])
        for workout in data["workouts"]
    ] == [("2026-12-03", 62.5), ("2026-11-26", 60)]


def test_demo_empty_window_and_untrusted_origin(demo_mcp: TestClient) -> None:
    empty = call_workouts(demo_mcp, "2026-12-07", "2026-12-13").json()["result"]
    assert empty["structuredContent"]["workouts"] == []
    assert send_mcp(demo_mcp, "tools/list", origin="https://untrusted.example").status_code == 403


@pytest.mark.parametrize(
    ("start", "end"),
    [("2026-12-07", "2026-12-01"), ("2025-01-01", "2026-12-01"), ("07/12/2026", "2026-12-08")],
)
def test_invalid_period_is_a_tool_error(demo_mcp: TestClient, start: str, end: str) -> None:
    result = call_workouts(demo_mcp, start, end).json()["result"]
    assert result["isError"] is True


def test_oauth_advertises_discovery_and_requires_a_token(mcp_api: TestClient) -> None:
    response = send_mcp(mcp_api, "tools/list")
    assert response.status_code == 401
    metadata_path = f"/.well-known/oauth-protected-resource{MCP_PATH}"
    assert f"https://testserver{metadata_path}" in response.headers["WWW-Authenticate"]
    metadata = mcp_api.get(metadata_path).json()
    assert metadata["resource"] == f"https://testserver{MCP_PATH}"
    assert metadata["authorization_servers"] == ["https://auth.example.com/"]
    assert metadata["scopes_supported"] == ["workouts:read"]


def test_introspection_posts_only_to_the_configured_issuer(
    mcp_api: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def inactive(url: str, **kwargs: Any) -> requests.Response:
        assert url == "https://auth.example.com/oauth/introspect"
        assert kwargs["auth"] == ("test-resource", "test-secret")
        assert kwargs["data"] == {"token": "revoked-token", "token_type_hint": "access_token"}
        assert kwargs["allow_redirects"] is False
        assert kwargs["timeout"] > 0
        response = requests.Response()
        response.status_code = 200
        response._content = b'{"active":false}'
        return response

    monkeypatch.setattr("app.auth.mcp.requests.post", inactive)
    assert send_mcp(mcp_api, "tools/list", token="revoked-token").status_code == 401


@pytest.mark.parametrize(
    ("patch", "status"),
    [
        ({"active": False}, 401),
        ({"aud": "https://other.example/api/v1/mcp"}, 401),
        ({"iss": "https://other.example"}, 401),
        ({"exp": 0}, 401),
        ({"scope": "workouts:write"}, 403),
        ({"google_sub": None}, 401),
        ({}, 401),  # A token for someone with no LiftLog account.
    ],
)
def test_oauth_rejects_ineligible_credentials(
    mcp_api: TestClient, monkeypatch: pytest.MonkeyPatch, patch: dict[str, Any], status: int
) -> None:
    claims = {
        "active": True,
        "aud": f"https://testserver{MCP_PATH}",
        "iss": "https://auth.example.com",
        "scope": "workouts:read",
        "exp": int(time.time()) + 60,
        "google_sub": "unknown-user",
    } | patch
    monkeypatch.setattr("app.auth.mcp._introspect", lambda *_: claims)
    assert send_mcp(mcp_api, "tools/list", token="test-token").status_code == status


def test_demo_cannot_enable_itself_in_production() -> None:
    with pytest.raises(ValidationError, match="MCP_MODE=demo"):
        Settings(_env_file=None, env="production", mcp_mode="demo")


def test_mcp_is_off_by_default_in_production() -> None:
    settings = Settings(
        _env_file=None,
        env="production",
        google_client_id="test.apps.googleusercontent.com",
        jwt_secret="x" * 40,
    )
    with TestClient(create_app(settings)) as client:
        assert send_mcp(client, "tools/list").status_code == 404
