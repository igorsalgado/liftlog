"""Schemas of `POST /sync` (docs/SYNC.md, docs/API.md).

Incoming rows are validated one by one by the sync service (`ExerciseRow.model_validate`
and friends), so a bad row is rejected without failing the whole request. That is why the
request carries the rows as loose items. The same row classes serialize the rows sent back.

Rules shared by every row:
- Unknown fields (notably `user_id`) are ignored: a row always goes to the session user.
- Timestamps must carry a time zone. Output: UTC ISO 8601 with milliseconds and `Z`.
- `weight_kg` is a JSON number in and out; in Python it is an exact `Decimal` (2 places).
"""

import datetime as dt
import math
import re
import uuid
from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    PlainSerializer,
    StringConstraints,
    field_validator,
)

from app.core.categories import CATEGORIES
from app.core.ids import normalize

# Bounds that keep every timestamp safely formattable (fixed-width text in the database)
# and convertible between zones. Real clients are nowhere near them.
_MIN_YEAR = 1970
_MAX_YEAR = 2999

_CENTS = Decimal("0.01")
_MAX_WEIGHT = Decimal("999.99")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_CURSOR_FORMAT = "%Y-%m-%dT%H:%M:%S.%fZ"


def _canonical_uuid(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError("expected a UUID string")
    try:
        parsed = uuid.UUID(value)
    except ValueError:
        raise ValueError("invalid UUID") from None
    if str(parsed) != value:
        raise ValueError("UUID must be lowercase with hyphens")
    return value


def is_canonical_uuid(value: Any) -> bool:
    try:
        _canonical_uuid(value)
    except ValueError:
        return False
    return True


def parse_timestamp(value: Any) -> dt.datetime:
    """ISO 8601 string (or aware datetime) with a time zone -> aware UTC datetime."""
    if isinstance(value, str):
        try:
            parsed = dt.datetime.fromisoformat(value)
        except ValueError:
            raise ValueError("invalid timestamp") from None
    elif isinstance(value, dt.datetime):
        parsed = value
    else:
        raise ValueError("expected an ISO 8601 timestamp")
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError("timestamp must include a time zone")
    try:
        utc = parsed.astimezone(dt.UTC)
    except OverflowError:
        raise ValueError("timestamp out of range") from None
    if not _MIN_YEAR <= utc.year <= _MAX_YEAR:
        raise ValueError("timestamp out of range")
    return utc


def format_timestamp(value: dt.datetime) -> str:
    """Row timestamps: `2026-12-07T21:15:03.120Z`."""
    return value.astimezone(dt.UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def format_cursor(value: dt.datetime) -> str:
    """Cursor: same shape with microseconds (`...03.120456Z`), the server's own precision."""
    return value.astimezone(dt.UTC).strftime(_CURSOR_FORMAT)


def _iso_date(value: Any) -> dt.date:
    if isinstance(value, dt.datetime):
        raise ValueError("expected a date, not a datetime")
    if isinstance(value, dt.date):
        return value
    if not isinstance(value, str) or not _DATE_RE.match(value):
        raise ValueError("expected YYYY-MM-DD")
    return dt.date.fromisoformat(value)


def _weight(value: Any) -> Decimal:
    """JSON number -> exact 2-place `Decimal`, without arithmetic on floats.

    `repr(float)` is the shortest string that round-trips, i.e. the digits the client
    wrote, so `Decimal(repr(20.1))` is exactly `20.1` (never `20.10000000000000142...`).
    """
    if isinstance(value, bool):
        raise ValueError("weight_kg must be a number")
    if isinstance(value, Decimal):
        number = value
    elif isinstance(value, int):
        number = Decimal(value)
    elif isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError("weight_kg must be finite")
        number = Decimal(repr(value))
    else:
        raise ValueError("weight_kg must be a number")
    if not number.is_finite() or number < 0 or number > _MAX_WEIGHT:
        raise ValueError("weight_kg must be between 0 and 999.99")
    exponent = number.as_tuple().exponent
    if not isinstance(exponent, int) or exponent < -2:
        raise ValueError("weight_kg allows at most 2 decimal places")
    return Decimal("0.00") if number == 0 else number.quantize(_CENTS)


def _category(value: Any) -> str:
    if value not in CATEGORIES:
        raise ValueError("unknown category")
    return value


Uuid = Annotated[str, BeforeValidator(_canonical_uuid)]
Timestamp = Annotated[
    dt.datetime,
    BeforeValidator(parse_timestamp),
    PlainSerializer(format_timestamp, return_type=str, when_used="json"),
]
# Pydantic serializes Decimal as a JSON *string*; the contract wants a number.
WeightKg = Annotated[
    Decimal,
    BeforeValidator(_weight),
    PlainSerializer(float, return_type=float, when_used="json"),
]
Category = Annotated[str, BeforeValidator(_category)]
WorkoutDate = Annotated[dt.date, BeforeValidator(_iso_date)]
# Strict ints: no "5", no 5.0, no True. The upper bounds keep values inside what the
# database stores, since the driver would fail the whole request on an overflow.
SmallInt = Annotated[int, Field(strict=True, ge=0, le=9999)]
Reps = Annotated[int, Field(strict=True, ge=1, le=999)]
SetNumber = Annotated[int, Field(strict=True, ge=1, le=99)]


class _Row(BaseModel):
    # Extra fields (user_id, server_updated_at, ...) are dropped, never trusted.
    model_config = ConfigDict(extra="ignore", from_attributes=True)


class ExerciseRow(_Row):
    id: Uuid
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    category: Category
    updated_at: Timestamp
    deleted_at: Timestamp | None = None

    @field_validator("name")
    @classmethod
    def _name_has_a_normal_form(cls, value: str) -> str:
        # `name_norm` is a String(80) and is part of the deterministic ID.
        if not 1 <= len(normalize(value)) <= 80:
            raise ValueError("name has no usable normalized form")
        return value


class WorkoutRow(_Row):
    id: Uuid
    date: WorkoutDate
    updated_at: Timestamp
    deleted_at: Timestamp | None = None


class SetRow(_Row):
    id: Uuid
    workout_id: Uuid
    exercise_id: Uuid
    exercise_order: SmallInt
    set_number: SetNumber
    reps: Reps
    weight_kg: WeightKg
    updated_at: Timestamp
    deleted_at: Timestamp | None = None


class SyncChangesIn(BaseModel):
    """Loose items: each one is validated on its own by the service."""

    exercises: list[Any] = []
    workouts: list[Any] = []
    sets: list[Any] = []


class SyncRequest(BaseModel):
    """`cursor` is opaque: the client stores what the server returned and sends it back.

    Never build, compare or do arithmetic on it (the server may change its shape).
    """

    cursor: dt.datetime | None = None
    changes: SyncChangesIn = SyncChangesIn()

    @field_validator("cursor", mode="before")
    @classmethod
    def _cursor_is_a_timestamp(cls, value: Any) -> dt.datetime | None:
        return None if value is None else parse_timestamp(value)


Entity = Literal["exercises", "workouts", "sets"]
RejectCode = Literal["validation_error", "invalid_id", "foreign_owner"]


class RejectedRow(BaseModel):
    entity: Entity
    id: str | None
    code: RejectCode


class SyncChangesOut(BaseModel):
    exercises: list[ExerciseRow]
    workouts: list[WorkoutRow]
    sets: list[SetRow]


class SyncResponse(BaseModel):
    cursor: str
    changes: SyncChangesOut
    rejected: list[RejectedRow]
    has_more: bool
