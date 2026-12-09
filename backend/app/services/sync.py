"""Offline sync (docs/SYNC.md). Pure: knows nothing about FastAPI; the caller commits.

`apply_sync` pushes the client's rows (exercises -> workouts -> sets, last-write-wins on
the client's `updated_at`) and then pulls everything newer than the cursor.

Validation is done entirely in Python *before* anything is written: the libSQL driver
raises `ValueError` (not `IntegrityError`) on constraint failures, so a database
constraint can never be the mechanism that rejects a row. If a write still fails, the
exception propagates; the caller must roll the whole transaction back (no partial state).
"""

import datetime as dt
from dataclasses import dataclass, field
from typing import Any, TypeVar

from pydantic import BaseModel, ValidationError
from sqlalchemy import func, insert, literal, select, union_all
from sqlalchemy.orm import Session

from app.core.ids import exercise_id, normalize, workout_id
from app.models import Exercise, Workout, WorkoutSet
from app.schemas.sync import ExerciseRow, SetRow, WorkoutRow, is_canonical_uuid

MAX_BATCH_ROWS = 500
PULL_LIMIT = 1000
# A concurrent push from another device may have stamped rows with a time before our
# `now` but not committed yet; a cursor of `now` would skip them forever. Handing back
# `now - CURSOR_SLACK` re-sends recent rows instead (harmless: the pull is idempotent).
# It must exceed the longest possible transaction: Vercel's maxDuration is 30 s.
CURSOR_SLACK = dt.timedelta(seconds=60)
_MICROSECOND = dt.timedelta(microseconds=1)

_Model = Exercise | Workout | WorkoutSet
_Row = TypeVar("_Row", bound=BaseModel)


class BatchTooLarge(Exception):
    """More than `MAX_BATCH_ROWS` rows (summed over the three lists) in one request."""


@dataclass(frozen=True)
class Rejection:
    entity: str
    id: str | None
    code: str  # validation_error | invalid_id | foreign_owner


@dataclass
class SyncResult:
    exercises: list[Exercise]
    workouts: list[Workout]
    sets: list[WorkoutSet]
    rejected: list[Rejection]
    cursor: dt.datetime
    has_more: bool


class _ServerClock:
    """Hands out strictly increasing `server_updated_at` values for one push.

    Every written row gets its own timestamp (`now`, `now + 1us`, ...), always above the
    user's greatest existing one. Ties are what would let a paginated pull skip rows.
    """

    def __init__(self, session: Session, user_id: str, now: dt.datetime) -> None:
        self._session = session
        self._user_id = user_id
        self._now = now
        self._next: dt.datetime | None = None

    def stamp(self) -> dt.datetime:
        if self._next is None:
            # No autoflush: this runs in the middle of mutating a row, and a flush here
            # would emit the UPDATE in two pieces. Pending changes carry no stamp above
            # what this clock hands out, so ignoring them cannot lower the maximum.
            with self._session.no_autoflush:
                latest = _latest_server_updated_at(self._session, self._user_id)
            self._next = (
                self._now if latest is None or latest < self._now else latest + _MICROSECOND
            )
        value = self._next
        self._next = value + _MICROSECOND
        return value


@dataclass
class _Push:
    session: Session
    user_id: str
    clock: _ServerClock
    now: dt.datetime
    rejected: list[Rejection] = field(default_factory=list)

    def reject(self, entity: str, row_id: str | None, code: str) -> None:
        self.rejected.append(Rejection(entity, row_id, code))

    def parse(self, model: type[_Row], entity: str, raw: Any) -> _Row | None:
        try:
            return model.model_validate(raw)
        except ValidationError:
            self.reject(entity, _readable_id(raw), "validation_error")
            return None


def apply_sync(
    session: Session,
    user_id: str,
    *,
    cursor: dt.datetime | None,
    exercises: list[Any],
    workouts: list[Any],
    sets: list[Any],
    now: dt.datetime,
) -> SyncResult:
    """Push then pull. `now` is the server clock, read once by the caller (aware, UTC)."""
    if len(exercises) + len(workouts) + len(sets) > MAX_BATCH_ROWS:
        raise BatchTooLarge
    push = _Push(session, user_id, _ServerClock(session, user_id, now), now)
    _push_exercises(push, exercises)
    _push_workouts(push, workouts)
    _push_sets(push, sets)
    session.flush()
    pulled = _pull(session, user_id, cursor)
    return SyncResult(
        exercises=pulled.exercises,
        workouts=pulled.workouts,
        sets=pulled.sets,
        rejected=push.rejected,
        # Truncated page: resume right after the last row sent (guarantees progress).
        # Otherwise `now - CURSOR_SLACK` (never moving back past the client's cursor), so
        # writes from a concurrent, not yet committed transaction are seen next time.
        cursor=(pulled.last_server_updated_at if pulled.has_more else _final_cursor(cursor, now)),
        has_more=pulled.has_more,
    )


# --- push ---------------------------------------------------------------------------


def _readable_id(raw: Any) -> str | None:
    if isinstance(raw, dict) and is_canonical_uuid(raw.get("id")):
        return str(raw["id"])
    return None


def _load[M: _Model](session: Session, model: type[M], ids: set[str]) -> dict[str, M]:
    if not ids:
        return {}
    return {row.id: row for row in session.scalars(select(model).where(model.id.in_(ids)))}


def _push_exercises(push: _Push, raws: list[Any]) -> None:
    rows: list[ExerciseRow] = []
    for raw in raws:
        row = push.parse(ExerciseRow, "exercises", raw)
        if row is None:
            continue
        if row.id != exercise_id(push.user_id, row.name):
            push.reject("exercises", row.id, "invalid_id")
            continue
        rows.append(row)

    stored = _load(push.session, Exercise, {row.id for row in rows})
    new: dict[str, dict[str, Any]] = {}
    for row in rows:
        current = stored.get(row.id)
        pending = new.get(row.id)
        if pending is not None:  # same id twice in the batch: newer `updated_at` wins
            if row.updated_at > pending["updated_at"]:
                pending.update(
                    name=row.name,
                    category=row.category,
                    updated_at=row.updated_at,
                    deleted_at=row.deleted_at,
                    server_updated_at=push.clock.stamp(),
                )
        elif current is None:
            new[row.id] = {
                "id": row.id,
                "user_id": push.user_id,
                "name": row.name,
                "name_norm": normalize(row.name),
                "category": row.category,
                "created_at": push.now,
                "updated_at": row.updated_at,
                "server_updated_at": push.clock.stamp(),
                "deleted_at": row.deleted_at,
            }
        elif current.user_id != push.user_id:
            push.reject("exercises", row.id, "foreign_owner")
        elif row.updated_at > current.updated_at:
            current.name = row.name
            current.category = row.category
            current.updated_at = row.updated_at
            current.deleted_at = row.deleted_at
            current.server_updated_at = push.clock.stamp()
    if new:
        _insert_many(push.session, Exercise, list(new.values()))


def _push_workouts(push: _Push, raws: list[Any]) -> None:
    rows: list[WorkoutRow] = []
    for raw in raws:
        row = push.parse(WorkoutRow, "workouts", raw)
        if row is None:
            continue
        if row.id != workout_id(push.user_id, row.date):
            push.reject("workouts", row.id, "invalid_id")
            continue
        rows.append(row)

    stored = _load(push.session, Workout, {row.id for row in rows})
    new: dict[str, dict[str, Any]] = {}
    for row in rows:
        current = stored.get(row.id)
        pending = new.get(row.id)
        if pending is not None:  # same id twice in the batch: newer `updated_at` wins
            if row.updated_at > pending["updated_at"]:
                pending.update(
                    updated_at=row.updated_at,
                    deleted_at=row.deleted_at,
                    server_updated_at=push.clock.stamp(),
                )
        elif current is None:
            new[row.id] = {
                "id": row.id,
                "user_id": push.user_id,
                "date": row.date,
                "created_at": push.now,
                "updated_at": row.updated_at,
                "server_updated_at": push.clock.stamp(),
                "deleted_at": row.deleted_at,
            }
        elif current.user_id != push.user_id:
            push.reject("workouts", row.id, "foreign_owner")
        elif row.updated_at > current.updated_at:
            current.updated_at = row.updated_at
            current.deleted_at = row.deleted_at
            current.server_updated_at = push.clock.stamp()
    if new:
        _insert_many(push.session, Workout, list(new.values()))


def _owned_ids(
    session: Session, user_id: str, workout_ids: set[str], exercise_ids: set[str]
) -> tuple[set[str], set[str]]:
    """IDs of the user's own workouts and exercises among the given ones, in one query."""
    parts = []
    if workout_ids:
        parts.append(
            select(literal("w").label("kind"), Workout.id.label("id")).where(
                Workout.user_id == user_id, Workout.id.in_(workout_ids)
            )
        )
    if exercise_ids:
        parts.append(
            select(literal("e").label("kind"), Exercise.id.label("id")).where(
                Exercise.user_id == user_id, Exercise.id.in_(exercise_ids)
            )
        )
    if not parts:
        return set(), set()
    found = session.execute(union_all(*parts) if len(parts) > 1 else parts[0]).all()
    return (
        {row.id for row in found if row.kind == "w"},
        {row.id for row in found if row.kind == "e"},
    )


def _push_sets(push: _Push, raws: list[Any]) -> None:
    rows = [row for raw in raws if (row := push.parse(SetRow, "sets", raw)) is not None]
    if not rows:
        return

    # New exercises/workouts of this batch were already INSERTed (the earlier steps run
    # their statements immediately), so a set may point at a parent created in the same
    # request. Parents the user does not own, or that do not exist, are indistinguishable
    # on purpose (both `foreign_owner`): no existence oracle.
    owned_workouts, owned_exercises = _owned_ids(
        push.session,
        push.user_id,
        {row.workout_id for row in rows},
        {row.exercise_id for row in rows},
    )

    stored = _load(push.session, WorkoutSet, {row.id for row in rows})
    new: dict[str, dict[str, Any]] = {}  # rows to INSERT, in one statement, at the end
    for row in rows:
        current = stored.get(row.id)
        pending = new.get(row.id)
        foreign_row = current is not None and current.user_id != push.user_id
        foreign_parent = row.workout_id not in owned_workouts or (
            row.exercise_id not in owned_exercises
        )
        if foreign_row or foreign_parent:
            push.reject("sets", row.id, "foreign_owner")
        elif current is None and pending is None:
            new[row.id] = {
                "id": row.id,
                "user_id": push.user_id,
                "workout_id": row.workout_id,
                "exercise_id": row.exercise_id,
                "exercise_order": row.exercise_order,
                "set_number": row.set_number,
                "reps": row.reps,
                "weight_kg": row.weight_kg,
                "created_at": push.now,
                "updated_at": row.updated_at,
                "server_updated_at": push.clock.stamp(),
                "deleted_at": row.deleted_at,
            }
        elif current is None:
            # Same id twice in the batch: the newer `updated_at` wins, as for stored rows.
            assert pending is not None
            if row.updated_at > pending["updated_at"]:
                pending.update(
                    workout_id=row.workout_id,
                    exercise_id=row.exercise_id,
                    exercise_order=row.exercise_order,
                    set_number=row.set_number,
                    reps=row.reps,
                    weight_kg=row.weight_kg,
                    updated_at=row.updated_at,
                    deleted_at=row.deleted_at,
                    server_updated_at=push.clock.stamp(),
                )
        elif row.updated_at > current.updated_at:
            current.workout_id = row.workout_id
            current.exercise_id = row.exercise_id
            current.exercise_order = row.exercise_order
            current.set_number = row.set_number
            current.reps = row.reps
            current.weight_kg = row.weight_kg
            current.updated_at = row.updated_at
            current.deleted_at = row.deleted_at
            current.server_updated_at = push.clock.stamp()
    if new:
        _insert_many(push.session, WorkoutSet, list(new.values()))


def _final_cursor(cursor: dt.datetime | None, now: dt.datetime) -> dt.datetime:
    """Cursor for a complete pull: `now - CURSOR_SLACK`, but never behind the client's."""
    candidate = now - CURSOR_SLACK
    return candidate if cursor is None or cursor < candidate else cursor


def _latest_server_updated_at(session: Session, user_id: str) -> dt.datetime | None:
    """Greatest `server_updated_at` over the user's three tables, in one statement."""

    def top(model: type[_Model]) -> Any:
        return (
            select(func.max(model.server_updated_at))
            .where(model.user_id == user_id)
            .scalar_subquery()
        )

    row = session.execute(select(top(Exercise), top(Workout), top(WorkoutSet))).one()
    latest = [value for value in row if value is not None]
    return max(latest) if latest else None


def _insert_many(session: Session, model: type[_Model], values: list[dict[str, Any]]) -> None:
    """One multi-row INSERT (the driver spends 2 round trips per statement, not per row)."""
    for start in range(0, len(values), MAX_BATCH_ROWS):
        session.execute(insert(model).values(values[start : start + MAX_BATCH_ROWS]))


# --- pull ---------------------------------------------------------------------------


@dataclass
class _Pulled:
    exercises: list[Exercise]
    workouts: list[Workout]
    sets: list[WorkoutSet]
    has_more: bool
    last_server_updated_at: dt.datetime


def _pull(session: Session, user_id: str, cursor: dt.datetime | None) -> _Pulled:
    """User's rows with `server_updated_at > cursor`, at most `PULL_LIMIT` in total.

    The cut never splits a group of rows sharing one timestamp: when the limit falls
    inside a group, the whole group is sent (the page may exceed the limit). Otherwise
    the next `> cursor` would skip the rest of the group.
    """
    models: tuple[Any, ...] = (Exercise, Workout, WorkoutSet)

    def newer(model: Any) -> Any:
        conditions = [model.user_id == user_id]
        if cursor is not None:
            conditions.append(model.server_updated_at > cursor)
        return conditions

    # One query per table (3 statements in the common case): the first PULL_LIMIT + 1 rows
    # of each, in order. When the total fits in the limit that is already the whole answer.
    fetched: dict[Any, list[Any]] = {
        model: list(
            session.scalars(
                select(model)
                .where(*newer(model))
                .order_by(model.server_updated_at, model.id)
                .limit(PULL_LIMIT + 1)
            )
        )
        for model in models
    }
    stamps = sorted(row.server_updated_at for rows in fetched.values() for row in rows)
    if len(stamps) <= PULL_LIMIT:
        return _Pulled(
            exercises=fetched[Exercise],
            workouts=fetched[Workout],
            sets=fetched[WorkoutSet],
            has_more=False,
            last_server_updated_at=dt.datetime.min.replace(tzinfo=dt.UTC),
        )

    # Over the limit: cut at the PULL_LIMIT-th timestamp, never splitting a group of rows
    # that share it. A table whose fetch was itself truncated inside that group is reloaded
    # up to the cut (rare); otherwise the fetched rows are filtered in memory.
    cut = stamps[PULL_LIMIT - 1]
    pages: dict[Any, list[Any]] = {}
    has_more = False
    for model, rows in fetched.items():
        if len(rows) > PULL_LIMIT and rows[-1].server_updated_at <= cut:
            pages[model] = list(
                session.scalars(
                    select(model)
                    .where(*newer(model), model.server_updated_at <= cut)
                    .order_by(model.server_updated_at, model.id)
                )
            )
            has_more = has_more or (
                session.scalar(
                    select(model.id).where(*newer(model), model.server_updated_at > cut).limit(1)
                )
                is not None
            )
        else:
            pages[model] = [row for row in rows if row.server_updated_at <= cut]
            has_more = has_more or len(pages[model]) < len(rows)

    return _Pulled(
        exercises=pages[Exercise],
        workouts=pages[Workout],
        sets=pages[WorkoutSet],
        has_more=has_more,
        last_server_updated_at=cut,
    )
