import pytest

from app.config import Settings


def test_allowed_emails_split_by_comma(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ALLOWED_EMAILS", "a@x.com, b@y.com ,")
    assert Settings(_env_file=None).allowed_emails == ["a@x.com", "b@y.com"]


def test_allowed_emails_empty_means_empty_list(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ALLOWED_EMAILS", "")
    assert Settings(_env_file=None).allowed_emails == []


def test_version_from_git_sha(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("GIT_SHA", raising=False)
    monkeypatch.setenv("VERCEL_GIT_COMMIT_SHA", "deadbeef")
    assert Settings(_env_file=None).version == "deadbeef"


def test_ignores_extra_vars(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VITE_APP_NAME", "x")
    monkeypatch.setenv("DEV_LOGIN_ENABLED", "true")
    assert Settings(_env_file=None).dev_login_enabled is True
