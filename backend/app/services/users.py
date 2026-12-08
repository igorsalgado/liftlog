"""User provisioning. Pure: knows nothing about FastAPI; the caller commits."""

import datetime as dt
import uuid
from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.google import GoogleIdentity
from app.models import User


def normalize_email(email: str) -> str:
    return email.strip().lower()


def is_email_allowed(email: str, allowed_emails: Iterable[str]) -> bool:
    """An empty allow-list means any verified account may enter."""
    allowed = {normalize_email(item) for item in allowed_emails if item.strip()}
    return not allowed or normalize_email(email) in allowed


def upsert_google_user(session: Session, identity: GoogleIdentity, now: dt.datetime) -> User:
    """Find the user by `google_sub`; create (UUIDv4) or refresh profile and last login."""
    user = session.execute(select(User).where(User.google_sub == identity.sub)).scalar_one_or_none()
    if user is None:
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
    else:
        user.email = identity.email
        user.name = identity.name
        user.picture_url = identity.picture
        user.last_login_at = now
    session.flush()
    return user
