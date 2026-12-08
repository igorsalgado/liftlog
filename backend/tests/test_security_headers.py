"""Security headers on every API response (CONTRACT section 11)."""

from collections.abc import Callable

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

BASE = {
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
}


def _client(settings: Settings) -> TestClient:
    return TestClient(create_app(settings))


def test_headers_on_success_error_and_unknown_routes(settings: Settings) -> None:
    client = _client(settings)
    for response in (
        client.get("/api/v1/health"),  # 200 or 503: either way it is an API response
        client.get("/api/v1/me"),  # 401
        client.get("/api/v1/nope"),  # 404
        client.post("/api/v1/sync", json={}),  # 403 (CSRF)
    ):
        for name, value in BASE.items():
            assert response.headers[name] == value, (response.url, name)


def test_no_hsts_in_development(settings: Settings) -> None:
    assert "Strict-Transport-Security" not in _client(settings).get("/api/v1/health").headers


def test_hsts_outside_development(make_settings: Callable[..., Settings]) -> None:
    for env in ("preview", "production"):
        settings = make_settings(
            env=env, jwt_secret="s" * 40, google_client_id="client-id", version="x"
        )
        response = _client(settings).get("/api/v1/me")
        assert response.headers["Strict-Transport-Security"] == "max-age=31536000"


def test_docs_page_keeps_the_other_headers_but_not_the_strict_csp(settings: Settings) -> None:
    response = _client(settings).get("/api/v1/docs")
    assert response.status_code == 200
    assert "Content-Security-Policy" not in response.headers
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["X-Content-Type-Options"] == "nosniff"


def test_middleware_keeps_the_route_headers_and_body(settings: Settings) -> None:
    response = _client(settings).get("/api/v1/openapi.json")
    assert response.headers["Content-Type"] == "application/json"
    assert response.headers["Content-Security-Policy"] == BASE["Content-Security-Policy"]
