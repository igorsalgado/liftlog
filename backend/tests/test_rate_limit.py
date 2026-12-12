"""Per-user write rate limit (ADR-11): the limiter itself and how the API applies it."""

import threading
from collections.abc import Callable

import pytest
from conftest import FakeClock, FakeGoogle
from fastapi import Request
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sync_rows import payload

from app.auth.deps import throttle_writes
from app.config import Settings
from app.core.rate_limit import SlidingWindowLimiter
from app.main import create_app

SYNC = "/api/v1/sync"
ME = "/api/v1/me"
Maker = Callable[..., TestClient]


# --- the limiter --------------------------------------------------------------------


def test_limiter_allows_up_to_the_limit_then_reports_the_wait() -> None:
    clock = FakeClock()
    limiter = SlidingWindowLimiter(3, window_seconds=60, clock=clock)
    assert [limiter.hit("a") for _ in range(3)] == [None, None, None]
    assert limiter.hit("a") == 60
    clock.advance(10.5)
    assert limiter.hit("a") == 50  # rounded up: 49.5 s left
    assert limiter.hit("b") is None  # keys do not share a budget


def test_limiter_window_slides() -> None:
    clock = FakeClock()
    limiter = SlidingWindowLimiter(2, window_seconds=60, clock=clock)
    assert limiter.hit("a") is None  # t=0
    clock.advance(30)
    assert limiter.hit("a") is None  # t=30
    assert limiter.hit("a") == 30
    clock.advance(30)  # t=60: the first hit left the window, the second did not
    assert limiter.hit("a") is None
    assert limiter.hit("a") == 30


def test_rejected_requests_do_not_extend_the_block() -> None:
    clock = FakeClock()
    limiter = SlidingWindowLimiter(1, window_seconds=60, clock=clock)
    assert limiter.hit("a") is None
    for _ in range(20):
        clock.advance(2)
        assert limiter.hit("a") is not None
    clock.advance(20)  # 60 s after the only counted hit
    assert limiter.hit("a") is None


def test_limiter_is_thread_safe() -> None:
    limiter = SlidingWindowLimiter(100, window_seconds=60, clock=FakeClock())
    allowed: list[int] = []

    def worker() -> None:
        allowed.append(sum(limiter.hit("a") is None for _ in range(50)))

    threads = [threading.Thread(target=worker) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sum(allowed) == 100


def test_limiter_forgets_idle_keys() -> None:
    clock = FakeClock()
    limiter = SlidingWindowLimiter(1, window_seconds=60, clock=clock)
    for number in range(1100):
        limiter.hit(f"user-{number}")
    clock.advance(61)
    limiter.hit("fresh")
    assert len(limiter._hits) == 1


# --- the API ------------------------------------------------------------------------


@pytest.fixture
def limited_settings(settings: Settings) -> Settings:
    return settings.model_copy(update={"rate_limit_per_minute": 3})


def _login(client: TestClient, fake_google: FakeGoogle, name: str) -> None:
    fake_google.add(f"tok-{name}", sub=f"sub-{name}", email=f"{name}@example.com", name=name)
    response = client.post("/api/v1/auth/google", json={"credential": f"tok-{name}"})
    assert response.status_code == 200


@pytest.fixture
def limited(
    migrated_engine: Engine,
    make_client: Maker,
    limited_settings: Settings,
    fake_google: FakeGoogle,
) -> TestClient:
    client = make_client(migrated_engine, limited_settings, csrf=True)
    _login(client, fake_google, "ana")
    return client


def test_sync_over_the_limit_gets_429_with_retry_after(
    limited: TestClient, fake_clock: FakeClock
) -> None:
    for _ in range(3):
        assert limited.post(SYNC, json=payload()).status_code == 200
    response = limited.post(SYNC, json=payload())

    assert response.status_code == 429
    assert response.json() == {
        "detail": "Muitas requisições. Aguarde um instante e tente novamente.",
        "code": "rate_limited",
    }
    assert response.headers["Retry-After"] == "60"
    fake_clock.advance(25)
    assert limited.post(SYNC, json=payload()).headers["Retry-After"] == "35"

    fake_clock.advance(35)
    assert limited.post(SYNC, json=payload()).status_code == 200


def test_reads_are_not_limited(limited: TestClient) -> None:
    for _ in range(10):
        assert limited.get(ME).status_code == 200
    assert limited.get("/api/v1/me/export").status_code == 200
    assert limited.post(SYNC, json=payload()).status_code == 200


def test_the_limit_is_per_user(
    migrated_engine: Engine,
    make_client: Maker,
    limited_settings: Settings,
    fake_google: FakeGoogle,
) -> None:
    ana = make_client(migrated_engine, limited_settings, csrf=True)
    bia = TestClient(ana.app, headers={"X-Requested-With": "treino"})  # same app, same limiter
    _login(ana, fake_google, "ana")
    _login(bia, fake_google, "bia")
    for _ in range(3):
        ana.post(SYNC, json=payload())
    assert ana.post(SYNC, json=payload()).status_code == 429
    assert bia.post(SYNC, json=payload()).status_code == 200


def test_two_devices_of_one_user_share_the_budget(
    migrated_engine: Engine,
    make_client: Maker,
    limited_settings: Settings,
    fake_google: FakeGoogle,
    fake_clock: FakeClock,
) -> None:
    app_client = make_client(migrated_engine, limited_settings, csrf=True)
    _login(app_client, fake_google, "ana")
    token = app_client.cookies["session"]
    other_device = TestClient(app_client.app, headers={"X-Requested-With": "treino"})
    other_device.cookies.set("session", token, path="/api")
    for _ in range(2):
        assert app_client.post(SYNC, json=payload()).status_code == 200
    assert other_device.post(SYNC, json=payload()).status_code == 200
    assert app_client.post(SYNC, json=payload()).status_code == 429
    assert other_device.post(SYNC, json=payload()).status_code == 429


def test_delete_me_counts_against_the_limit(limited: TestClient) -> None:
    for _ in range(3):
        limited.post(SYNC, json=payload())
    response = limited.delete(ME)
    assert response.status_code == 429
    assert response.json()["code"] == "rate_limited"
    # Still a user: the request was refused before touching anything.
    assert limited.get(ME).status_code == 200


def test_missing_csrf_header_is_refused_before_the_limiter(limited: TestClient) -> None:
    for _ in range(3):
        limited.post(SYNC, json=payload())
    response = limited.post(SYNC, json=payload(), headers={"X-Requested-With": "other"})
    assert response.status_code == 403


def test_unauthenticated_writes_do_not_reach_the_limiter(
    migrated_engine: Engine, make_client: Maker, limited_settings: Settings
) -> None:
    client = make_client(migrated_engine, limited_settings, csrf=True)
    for _ in range(5):
        assert client.post(SYNC, json=payload()).status_code == 401


def test_default_limit_is_60(make_settings: Callable[..., Settings]) -> None:
    assert make_settings().rate_limit_per_minute == 60
    with pytest.raises(ValueError):
        make_settings(rate_limit_per_minute=0)


def test_every_write_route_with_a_session_is_rate_limited(settings: Settings) -> None:
    """A new write route must use `write_user`, or be listed here as unauthenticated.

    Behavioral check (no router internals): replace the throttle with a recorder, call every
    write path that OpenAPI lists, and see which ones went through it.
    """
    unauthenticated = {
        "/api/v1/auth/google",
        "/api/v1/auth/logout",
        "/api/v1/auth/dev-login",
    }
    app = create_app(settings.model_copy(update={"dev_login_enabled": True}))
    throttled: set[str] = set()

    def recorder(request: Request) -> None:
        throttled.add(request.url.path)

    app.dependency_overrides[throttle_writes] = recorder
    client = TestClient(app, headers={"X-Requested-With": "treino"})

    write_paths: set[str] = set()
    for path, operations in app.openapi()["paths"].items():
        for method in operations.keys() & {"post", "put", "patch", "delete"}:
            if path in unauthenticated:
                continue
            write_paths.add(path)
            client.request(method.upper(), path)  # 401: no session, after the throttle ran
    assert write_paths >= {SYNC, ME}
    assert write_paths >= {
        "/api/v1/workouts/{workout_id}/complete",
        "/api/v1/workout-plans/{plan_id}/accept",
        "/api/v1/workout-plans/{plan_id}/complete",
        "/api/v1/workout-plans/{plan_id}/discard",
    }
    assert throttled == write_paths
