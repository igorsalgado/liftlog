"""Browser consent, OAuth code and refresh exchange, and MCP over HTTP."""

from urllib.parse import parse_qs, urlsplit

import pytest
from conftest import FakeGoogle
from fastapi.testclient import TestClient
from mcp_requests import (
    RESOURCE_URL,
    authorization_request,
    call_workouts,
    connect_owner,
    exchange_code,
    grant_code,
    register_oauth_client,
    send_mcp,
)
from pydantic import ValidationError

from app.config import MCP_OAUTH_PATH, MCP_PATH, Settings
from app.main import create_app


def test_oauth_discovery_and_registration(mcp_api: TestClient) -> None:
    response = send_mcp(mcp_api, "tools/list")
    assert response.status_code == 401
    metadata_path = f"/.well-known/oauth-protected-resource{MCP_PATH}"
    assert f"https://testserver{metadata_path}" in response.headers["WWW-Authenticate"]
    resource = mcp_api.get(metadata_path).json()
    assert resource["resource"] == RESOURCE_URL
    assert resource["authorization_servers"] == ["https://testserver/"]
    assert resource["scopes_supported"] == ["workouts:read", "workout_drafts:write"]
    issuer = mcp_api.get("/.well-known/oauth-authorization-server").json()
    assert issuer["authorization_endpoint"] == f"https://testserver{MCP_OAUTH_PATH}/authorize"
    assert issuer["token_endpoint"] == f"https://testserver{MCP_OAUTH_PATH}/token"
    assert issuer["registration_endpoint"] == f"https://testserver{MCP_OAUTH_PATH}/register"
    assert issuer["code_challenge_methods_supported"] == ["S256"]
    assert "none" in issuer["token_endpoint_auth_methods_supported"]
    assert (
        mcp_api.post(
            f"{MCP_OAUTH_PATH}/register",
            json={"redirect_uris": ["https://malicious.example/callback"]},
        ).json()["error"]
        == "invalid_redirect_uri"
    )


def test_consent_requires_the_browser_session_and_can_be_denied(
    mcp_api: TestClient, fake_google: FakeGoogle
) -> None:
    oauth_client = register_oauth_client(mcp_api)
    response = authorization_request(mcp_api, oauth_client["client_id"])
    assert response.status_code == 302
    location = urlsplit(response.headers["location"])
    assert location.path == "/integracoes"
    request = parse_qs(location.query)["pedido"][0]
    assert mcp_api.get("/api/v1/mcp/connection", params={"request": request}).status_code == 401
    fake_google.add("owner")
    assert mcp_api.post("/api/v1/auth/google", json={"credential": "owner"}).status_code == 200
    assert send_mcp(mcp_api, "tools/list").status_code == 401
    details = mcp_api.get("/api/v1/mcp/connection", params={"request": request})
    assert details.json() == {
        "connected": False,
        "scopes": [],
        "drafts_requested": False,
        "client_name": "Test Agent",
        "callback_host": "agent.example",
    }
    body = {"request": request, "approve": True}
    assert (
        mcp_api.post(
            "/api/v1/mcp/connection/consent", json=body, headers={"X-Requested-With": "invalid"}
        ).status_code
        == 403
    )
    wrong_owner = mcp_api.post(
        "/api/v1/mcp/connection/consent", json=body, headers={"X-Expected-User": "another-account"}
    )
    assert wrong_owner.status_code == 401
    denied = mcp_api.post("/api/v1/mcp/connection/consent", json=body | {"approve": False})
    assert parse_qs(urlsplit(denied.json()["redirect_url"]).query) == {
        "error": ["access_denied"],
        "state": ["agent-state"],
    }
    assert mcp_api.get("/api/v1/mcp/connection").json() == {"connected": False, "scopes": []}


@pytest.mark.parametrize("method", ["none", "client_secret_post"])
def test_pkce_code_exchange_is_single_use(
    mcp_api: TestClient, fake_google: FakeGoogle, method: str
) -> None:
    fake_google.add("owner")
    assert mcp_api.post("/api/v1/auth/google", json={"credential": "owner"}).status_code == 200
    oauth_client = register_oauth_client(mcp_api, method)
    code = grant_code(mcp_api, oauth_client["client_id"])
    invalid = exchange_code(mcp_api, oauth_client, code, code_verifier="wrong-verifier")
    assert invalid.json()["error"] == "invalid_grant"
    other_client = register_oauth_client(mcp_api)
    assert exchange_code(mcp_api, other_client, code).json()["error"] == "invalid_grant"
    valid = exchange_code(mcp_api, oauth_client, code)
    assert valid.status_code == 200, valid.text
    assert valid.headers["Cache-Control"] == "no-store"
    assert valid.json()["scope"] == "workouts:read"
    assert exchange_code(mcp_api, oauth_client, code).json()["error"] == "invalid_grant"


def test_refresh_rotates_access_and_owner_revocation_stops_the_connector(
    mcp_api: TestClient, fake_google: FakeGoogle
) -> None:
    fake_google.add("owner")
    assert mcp_api.post("/api/v1/auth/google", json={"credential": "owner"}).status_code == 200
    oauth_client = register_oauth_client(mcp_api)
    code = grant_code(mcp_api, oauth_client["client_id"])
    first = exchange_code(mcp_api, oauth_client, code).json()
    request = {
        "grant_type": "refresh_token",
        "client_id": oauth_client["client_id"],
        "refresh_token": first["refresh_token"],
        "resource": RESOURCE_URL,
    }
    renewed = mcp_api.post(f"{MCP_OAUTH_PATH}/token", data=request)
    assert renewed.status_code == 200, renewed.text
    assert mcp_api.post(f"{MCP_OAUTH_PATH}/token", data=request).json()["error"] == "invalid_grant"
    assert send_mcp(mcp_api, "tools/list", token=first["access_token"]).status_code == 401
    access = renewed.json()["access_token"]
    assert send_mcp(mcp_api, "tools/list", token=access).status_code == 200

    assert mcp_api.delete("/api/v1/mcp/connection").status_code == 204
    assert mcp_api.get("/api/v1/mcp/connection").json() == {"connected": False, "scopes": []}
    assert send_mcp(mcp_api, "tools/list", token=access).status_code == 401
    assert (
        mcp_api.post(
            f"{MCP_OAUTH_PATH}/token",
            data=request | {"refresh_token": renewed.json()["refresh_token"]},
        ).json()["error"]
        == "invalid_grant"
    )


def test_mcp_tool_discovery_and_empty_workout_window(
    mcp_api: TestClient, fake_google: FakeGoogle
) -> None:
    fake_google.add("owner")
    token = connect_owner(mcp_api, "owner")["access_token"]
    initialized = send_mcp(
        mcp_api,
        "initialize",
        {
            "protocolVersion": "2025-11-25",
            "clientInfo": {"name": "test", "version": "1"},
            "capabilities": {},
        },
        token=token,
    ).json()["result"]
    assert initialized["serverInfo"]["name"] == "LiftLog"
    [tool] = send_mcp(mcp_api, "tools/list", token=token).json()["result"]["tools"]
    assert tool["name"] == "list_workouts"
    assert tool["annotations"]["readOnlyHint"]
    assert set(tool["inputSchema"]["properties"]) == {"from", "to"}
    first = call_workouts(mcp_api, "2026-12-07", "2026-12-13", token=token)
    second = call_workouts(mcp_api, "2026-12-07", "2026-12-13", token=token)
    assert first.headers["Cache-Control"] == "no-store"
    data = first.json()["result"]["structuredContent"]
    assert data["workouts"] == []
    assert data["request_id"] != second.json()["result"]["structuredContent"]["request_id"]
    assert (
        send_mcp(mcp_api, "tools/list", token=token, origin="https://untrusted.example").status_code
        == 403
    )


@pytest.mark.parametrize(
    ("start", "end"),
    [("2026-12-07", "2026-12-01"), ("2025-01-01", "2026-12-01"), ("07/12/2026", "2026-12-08")],
)
def test_invalid_period_is_a_tool_error(
    mcp_api: TestClient, fake_google: FakeGoogle, start: str, end: str
) -> None:
    fake_google.add("owner")
    token = connect_owner(mcp_api, "owner")["access_token"]
    assert call_workouts(mcp_api, start, end, token=token).json()["result"]["isError"] is True


def test_mcp_uses_the_canonical_production_url() -> None:
    settings = Settings(
        _env_file=None,
        env="production",
        google_client_id="test.apps.googleusercontent.com",
        jwt_secret="x" * 40,
    )
    with TestClient(create_app(settings)) as client:
        resource = client.get(f"/.well-known/oauth-protected-resource{MCP_PATH}").json()
    assert resource["resource"] == "https://meu-liftlog.vercel.app/api/v1/mcp"


def test_deployed_mcp_rejects_insecure_resource_urls() -> None:
    with pytest.raises(ValidationError, match="MCP URLs must use HTTPS"):
        Settings(_env_file=None, env="preview", mcp_resource_url=f"http://localhost{MCP_PATH}")
