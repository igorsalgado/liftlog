"""Column types that make SQLite/libSQL storage explicit and lossless."""

import datetime as dt
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import Integer, String
from sqlalchemy.engine import Dialect
from sqlalchemy.types import TypeDecorator

_UTC_FORMAT = "%Y-%m-%dT%H:%M:%S.%fZ"
_CENTS = Decimal("0.01")


def utcnow() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


class UTCDateTime(TypeDecorator[dt.datetime]):
    """Timezone-aware datetime stored as fixed-width UTC text.

    SQLite has no time zone, so values are written as `YYYY-MM-DDTHH:MM:SS.ffffffZ`
    (always 6 fractional digits). Fixed width makes lexicographic order equal
    chronological order, which the sync pull (`server_updated_at > cursor`) relies on.
    """

    impl = String(27)
    cache_ok = True

    def process_bind_param(self, value: dt.datetime | None, dialect: Dialect) -> str | None:
        if value is None:
            return None
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("UTCDateTime requires a timezone-aware datetime")
        return value.astimezone(dt.UTC).strftime(_UTC_FORMAT)

    def process_result_value(self, value: str | None, dialect: Dialect) -> dt.datetime | None:
        if value is None:
            return None
        return dt.datetime.strptime(value, _UTC_FORMAT).replace(tzinfo=dt.UTC)


class WeightKg(TypeDecorator[Decimal]):
    """Weight in kg as `Decimal` with 2 places, stored as integer hundredths of a kg.

    SQLite has no exact decimal type (`Numeric` would become a float and emit a
    warning). An integer keeps comparisons and `ORDER BY` exact for the RP query.
    The physical value is therefore `kg * 100` (50.25 kg -> 5025).
    """

    impl = Integer
    cache_ok = True

    def process_bind_param(self, value: Any, dialect: Dialect) -> int | None:
        if value is None:
            return None
        if isinstance(value, float):
            raise TypeError("WeightKg does not accept float; pass Decimal, int or str")
        cents = (Decimal(value) / _CENTS).to_integral_value(rounding=ROUND_HALF_UP)
        return int(cents)

    def process_result_value(self, value: int | None, dialect: Dialect) -> Decimal | None:
        if value is None:
            return None
        return (Decimal(value) * _CENTS).quantize(_CENTS)
