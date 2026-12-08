import datetime as dt

import pytest
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.auth.google import GoogleIdentity
from app.models import User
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
