"""Deterministic IDs shared with the front end (docs/DATA_MODEL.md, ADR-05).

The same inputs must give the same IDs as `web/src/domain/ids.ts`; both sides are
checked against `shared/fixtures/ids.json`.
"""

import datetime as dt
import re
import unicodedata
import uuid

NS_EXERCISE = uuid.UUID("6f1c2a7e-3b0d-4e7a-9c55-0e1d2b3c4a01")
NS_WORKOUT = uuid.UUID("6f1c2a7e-3b0d-4e7a-9c55-0e1d2b3c4a02")

_WHITESPACE = re.compile(r"\s+")


def normalize(name: str) -> str:
    """Lowercase, strip accents (NFKD, drop combining marks), collapse spaces, trim."""
    decomposed = unicodedata.normalize("NFKD", name.lower())
    without_marks = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return _WHITESPACE.sub(" ", without_marks).strip()


def exercise_id(user_id: str, name: str) -> str:
    return str(uuid.uuid5(NS_EXERCISE, f"{user_id}:{normalize(name)}"))


def workout_id(user_id: str, date: dt.date | str) -> str:
    """`date` is the local workout date, as `datetime.date` or `YYYY-MM-DD`."""
    day = date.isoformat() if isinstance(date, dt.date) else date
    return str(uuid.uuid5(NS_WORKOUT, f"{user_id}:{day}"))
