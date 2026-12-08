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
from sqlalchemy import func, select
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
    for row in rows:
        current = stored.get(row.id)
        if current is None:
            current = Exercise(
                id=row.id,
                user_id=push.user_id,
                name=row.name,
                name_norm=normalize(row.name),
                category=row.category,
                created_at=push.now,
                updated_at=row.updated_at,
                server_updated_at=push.clock.stamp(),
                deleted_at=row.deleted_at,
            )
            push.session.add(current)
            stored[row.id] = current
        elif current.user_id != push.user_id:
            push.reject("exercises", row.id, "foreign_owner")
        elif row.updated_at > current.updated_at:
            current.name = row.name
            current.category = row.category
            current.updated_at = row.updated_at
            current.deleted_at = row.deleted_at
            current.server_updated_at = push.clock.stamp()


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
    for row in rows:
        current = stored.get(row.id)
        if current is None:
            current = Workout(
                id=row.id,
                user_id=push.user_id,
                date=row.date,
                created_at=push.now,
                updated_at=row.updated_at,
                server_updated_at=push.clock.stamp(),
                deleted_at=row.deleted_at,
            )
            push.session.add(current)
            stored[row.id] = current
        elif current.user_id != push.user_id:
            push.reject("workouts", row.id, "foreign_owner")
        elif row.updated_at > current.updated_at:
            current.updated_at = row.updated_at
            current.deleted_at = row.deleted_at
            current.server_updated_at = push.clock.stamp()


def _owned_ids[M: (Exercise, Workout)](
    session: Session, model: type[M], user_id: str, ids: set[str]
) -> set[str]:
    if not ids:
        return set()
    query = select(model.id).where(model.user_id == user_id, model.id.in_(ids))
    return set(session.scalars(query))


def _push_sets(push: _Push, raws: list[Any]) -> None:
    rows = [row for raw in raws if (row := push.parse(SetRow, "sets", raw)) is not None]

    # Make this batch's own exercises/workouts visible, so a set may point at a parent
    # created in the same request. Parents the user does not own, or that do not exist,
    # are indistinguishable on purpose (both `foreign_owner`): no existence oracle.
    push.session.flush()
    owned_workouts = _owned_ids(
        push.session, Workout, push.user_id, {row.workout_id for row in rows}
    )
    owned_exercises = _owned_ids(
        push.session, Exercise, push.user_id, {row.exercise_id for row in rows}
    )

    stored = _load(push.session, WorkoutSet, {row.id for row in rows})
    for row in rows:
        current = stored.get(row.id)
        foreign_row = current is not None and current.user_id != push.user_id
        foreign_parent = row.workout_id not in owned_workouts or (
            row.exercise_id not in owned_exercises
        )
        if foreign_row or foreign_parent:
            push.reject("sets", row.id, "foreign_owner")
        elif current is None:
            current = WorkoutSet(
                id=row.id,
                user_id=push.user_id,
                workout_id=row.workout_id,
                exercise_id=row.exercise_id,
                exercise_order=row.exercise_order,
                set_number=row.set_number,
                reps=row.reps,
                weight_kg=row.weight_kg,
                created_at=push.now,
                updated_at=row.updated_at,
                server_updated_at=push.clock.stamp(),
                deleted_at=row.deleted_at,
            )
            push.session.add(current)
            stored[row.id] = current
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


def _final_cursor(cursor: dt.datetime | None, now: dt.datetime) -> dt.datetime:
    """Cursor for a complete pull: `now - CURSOR_SLACK`, but never behind the client's."""
    candidate = now - CURSOR_SLACK
    return candidate if cursor is None or cursor < candidate else cursor


def _latest_server_updated_at(session: Session, user_id: str) -> dt.datetime | None:
    latest: list[dt.datetime] = []
    for model in (Exercise, Workout, WorkoutSet):
        value = session.scalar(
            select(func.max(model.server_updated_at)).where(model.user_id == user_id)
        )
        if value is not None:
            latest.append(value)
    return max(latest) if latest else None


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
    models: tuple[type[Exercise] | type[Workout] | type[WorkoutSet], ...] = (
        Exercise,
        Workout,
        WorkoutSet,
    )

    def newer(model: Any) -> Any:
        conditions = [model.user_id == user_id]
        if cursor is not None:
            conditions.append(model.server_updated_at > cursor)
        return conditions

    # Only timestamps first: cheap, and enough to find where the page ends.
    stamps: list[dt.datetime] = []
    for model in models:
        stamps.extend(
            session.scalars(
                select(model.server_updated_at)
                .where(*newer(model))
                .order_by(model.server_updated_at)
                .limit(PULL_LIMIT + 1)
            )
        )
    stamps.sort()

    cut: dt.datetime | None = None
    has_more = False
    if len(stamps) > PULL_LIMIT:
        cut = stamps[PULL_LIMIT - 1]
        has_more = any(
            session.scalar(
                select(model.id).where(*newer(model), model.server_updated_at > cut).limit(1)
            )
            is not None
            for model in models
        )

    def page(model: Any) -> list[Any]:
        query = select(model).where(*newer(model))
        if cut is not None:
            query = query.where(model.server_updated_at <= cut)
        return list(session.scalars(query.order_by(model.server_updated_at, model.id)))

    return _Pulled(
        exercises=page(Exercise),
        workouts=page(Workout),
        sets=page(WorkoutSet),
        has_more=has_more,
        last_server_updated_at=cut or dt.datetime.min.replace(tzinfo=dt.UTC),
    )
