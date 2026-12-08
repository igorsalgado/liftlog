import datetime as dt

import pytest
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.auth.google import GoogleIdentity
from app.models import User
from app.services import users as users_service
from app.services.users import is_email_allowed, upsert_google_user

T0 = dt.datetime(2026, 12, 7, 10, 0, tzinfo=dt.UTC)
T1 = T0 + dt.timedelta(days=1)


@pytest.mark.parametrize(
    ("email", "allowed", "expected"),
    [
        ("a@x.com", [], True),
        ("a@x.com", ["", "  "], True),
        ("a@x.com", ["A@X.com"], True),
        (" a@x.com ", [" a@x.com "], True),
        ("a@x.com", ["b@x.com"], False),
    ],
)
def test_is_email_allowed(email: str, allowed: list[str], expected: bool) -> None:
    assert is_email_allowed(email, allowed) is expected


def test_upsert_creates_then_updates(migrated_engine: Engine) -> None:
    with Session(migrated_engine) as session:
        created = upsert_google_user(session, GoogleIdentity("s", "a@x.com", "A", None, True), T0)
        session.commit()
        assert len(created.id) == 36
        assert created.created_at == T0
        assert created.last_login_at == T0

        updated = upsert_google_user(
            session, GoogleIdentity("s", "b@x.com", "B", "https://p", True), T1
        )
        session.commit()
        assert updated.id == created.id
        assert (updated.email, updated.name, updated.picture_url) == ("b@x.com", "B", "https://p")
        assert updated.created_at == T0
        assert updated.last_login_at == T1
        assert len(session.scalars(select(User)).all()) == 1


def test_first_login_race_rereads_the_user_created_by_the_winner(
    migrated_engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Two first logins of one `google_sub`: this one found no user, the other inserted first.

    The real driver raises `ValueError("UNIQUE constraint failed: ...")` on the second insert.
    """
    with Session(migrated_engine) as winner:
        created = upsert_google_user(winner, GoogleIdentity("s", "a@x.com", "A", None, True), T0)
        winner.commit()
        winner_id = created.id

    real_find = users_service._find_by_sub
    calls: list[str] = []

    def stale_first_read(session: Session, google_sub: str) -> User | None:
        calls.append(google_sub)
        return None if len(calls) == 1 else real_find(session, google_sub)

    monkeypatch.setattr(users_service, "_find_by_sub", stale_first_read)

    with Session(migrated_engine) as loser:
        user = upsert_google_user(loser, GoogleIdentity("s", "b@x.com", "B", None, True), T1)
        loser.commit()
        assert user.id == winner_id
        assert (user.email, user.name, user.last_login_at) == ("b@x.com", "B", T1)

    assert len(calls) == 2
    with Session(migrated_engine) as session:
        assert len(session.scalars(select(User)).all()) == 1


def test_other_constraint_errors_are_not_swallowed(
    migrated_engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Only the `google_sub` collision is recovered; if the re-read finds nothing, it re-raises."""
    with Session(migrated_engine) as winner:
        upsert_google_user(winner, GoogleIdentity("s", "a@x.com", "A", None, True), T0)
        winner.commit()

    monkeypatch.setattr(users_service, "_find_by_sub", lambda *_: None)
    with Session(migrated_engine) as loser, pytest.raises(ValueError, match="UNIQUE"):
        upsert_google_user(loser, GoogleIdentity("s", "b@x.com", "B", None, True), T1)
