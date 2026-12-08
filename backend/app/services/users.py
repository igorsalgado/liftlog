"""User provisioning. Pure: knows nothing about FastAPI; the caller commits."""

import datetime as dt
import uuid
from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.google import GoogleIdentity
from app.models import User


def normalize_email(email: str) -> str:
    return email.strip().lower()


def is_email_allowed(email: str, allowed_emails: Iterable[str]) -> bool:
    """An empty allow-list means any verified account may enter."""
    allowed = {normalize_email(item) for item in allowed_emails if item.strip()}
    return not allowed or normalize_email(email) in allowed


def _find_by_sub(session: Session, google_sub: str) -> User | None:
    return session.execute(select(User).where(User.google_sub == google_sub)).scalar_one_or_none()


def _is_unique_violation(exc: Exception) -> bool:
    # The libSQL driver raises a plain `ValueError`, not `IntegrityError` (ADR-10).
    return isinstance(exc, ValueError | IntegrityError) and "UNIQUE constraint failed" in str(exc)


def upsert_google_user(session: Session, identity: GoogleIdentity, now: dt.datetime) -> User:
    """Find the user by `google_sub`; create (UUIDv4) or refresh profile and last login.

    Two first logins of the same account can race: both see no user and both insert, and
    the second hits the unique `google_sub`. That is recovered by rolling the session back
    and re-reading the user the winner created. So call this at the start of the unit of
    work (nothing else pending in the session), as the login routes do.
    """
    user = _find_by_sub(session, identity.sub)
    if user is None:
        try:
            user = User(
                id=str(uuid.uuid4()),
                google_sub=identity.sub,
                email=identity.email,
                name=identity.name,
                picture_url=identity.picture,
                created_at=now,
                last_login_at=now,
            )
            session.add(user)
            session.flush()
            return user
        except (ValueError, IntegrityError) as exc:
            if not _is_unique_violation(exc):
                raise
            session.rollback()
            user = _find_by_sub(session, identity.sub)
            if user is None:  # not the `google_sub` collision we expected
                raise
    user.email = identity.email
    user.name = identity.name
    user.picture_url = identity.picture
    user.last_login_at = now
    session.flush()
    return user
