"""Markdown export of the workouts of a period (docs/EXPORT.md). Byte-for-byte contract.

`render_export` is pure: it takes workout views and the weights reached before the period.
`build_export` reuses the read services and applies the same deletion rules.
"""

import datetime as dt
from collections.abc import Iterable, Mapping, Sequence
from decimal import Decimal

from sqlalchemy.orm import Session

from app.core.categories import CATEGORIES, CATEGORY_LABELS
from app.services.records import SetFact, max_weights_before
from app.services.workout_title import workout_title
from app.services.workouts import ExerciseView, SetView, WorkoutView, list_workouts

VALID_DAYS: tuple[int, ...] = (1, 3, 7, 30, 90)

WEEKDAYS = ("seg", "ter", "qua", "qui", "sex", "sáb", "dom")  # date.weekday(): 0 = Monday
TABLE_HEADER = (
    "| Categoria | Exercício | Séries (reps×kg) | Máx. (kg) |",
    "|---|---|---|---|",
)
NO_WORKOUT_DAY = "_Nenhum treino registrado._"
NO_WORKOUT_PERIOD = "_Nenhum treino no período._"


def period_start(today: dt.date, days: int) -> dt.date:
    return today - dt.timedelta(days=days - 1)


def export_filename(today: dt.date, days: int) -> str:
    """`treino-{today}.md`; for multiple days `treinos-{start}_{DD}.md` (full date when the
    period crosses the month)."""
    if days == 1:
        return f"treino-{today.isoformat()}.md"
    start = period_start(today, days)
    end = f"{today:%d}" if (start.year, start.month) == (today.year, today.month) else today
    return f"treinos-{start.isoformat()}_{end}.md"


def format_weight(weight: Decimal) -> str:
    """`30`, `2,5`, `12,25`: integer without decimals, else comma and up to 2 places."""
    weight = weight.quantize(Decimal("0.01"))
    if weight == weight.to_integral_value():
        return str(int(weight))
    return format(weight.normalize(), "f").replace(".", ",")


def _escape(text: str) -> str:
    return text.replace("|", "\\|")


def _format_sets(exercise: ExerciseView) -> str:
    parts = [f"{s.reps}×{format_weight(s.weight_kg)}" for s in exercise.sets]
    if len(parts) > 1 and len(set(parts)) == 1:
        return f"{parts[0]} ×{len(parts)}"
    return " · ".join(parts)


def _categories(exercises: Iterable[ExerciseView]) -> list[str]:
    return list(dict.fromkeys(e.category for e in exercises))


def _bracket(categories: Iterable[str]) -> str:
    return "[" + ", ".join(CATEGORY_LABELS[c] for c in categories) + "]"


def _day_block(
    exercises: Sequence[ExerciseView], previous: dict[str, Decimal]
) -> tuple[list[str], int]:
    """Table + RP line of one day, and how many records the day broke."""
    lines = list(TABLE_HEADER)
    day_best: dict[str, SetView] = {}
    for exercise in exercises:
        top = max(exercise.sets, key=lambda s: (s.weight_kg, s.reps))
        best = day_best.get(exercise.exercise_id)
        if best is None or (top.weight_kg, top.reps) > (best.weight_kg, best.reps):
            day_best[exercise.exercise_id] = top
        lines.append(
            f"| {CATEGORY_LABELS[exercise.category].capitalize()} | {_escape(exercise.name)} "
            f"| {_format_sets(exercise)} | {format_weight(top.weight_kg)} |"
        )
    broken = {
        exercise_id: best
        for exercise_id, best in day_best.items()
        if exercise_id not in previous or best.weight_kg > previous[exercise_id]
    }
    previous.update((exercise_id, best.weight_kg) for exercise_id, best in broken.items())
    items = [
        f"{_escape(e.name)} {format_weight(best.weight_kg)} kg × {best.reps}"
        for e in exercises
        if (best := broken.get(e.exercise_id)) is not None
    ]
    lines += ["", "**RP:** " + (" · ".join(items) if items else "—")]
    return lines, len(items)


def _exercises_by_day(
    workouts: Iterable[WorkoutView], start: dt.date, today: dt.date
) -> dict[dt.date, list[ExerciseView]]:
    """Exercises of each day in `[start, today]`, ascending. Days without sets are absent."""
    by_day: dict[dt.date, list[ExerciseView]] = {}
    for workout in sorted(workouts, key=lambda w: w.date):
        if start <= workout.date <= today and workout.exercises:
            by_day.setdefault(workout.date, []).extend(workout.exercises)
    return by_day


def render_export(
    workouts: Iterable[WorkoutView],
    facts: Sequence[SetFact],
    today: dt.date,
    days: int,
    *,
    previous_max: Mapping[str, Decimal] | None = None,
) -> str:
    """The Markdown of docs/EXPORT.md; seed RPs from facts or pre-aggregated weights."""
    if days not in VALID_DAYS:
        raise ValueError(f"days must be one of {VALID_DAYS}")
    start = period_start(today, days)
    by_day = _exercises_by_day(workouts, start, today)
    previous = dict(previous_max or {})
    for fact in facts:
        if fact.date < start and (
            fact.exercise_id not in previous or fact.weight_kg > previous[fact.exercise_id]
        ):
            previous[fact.exercise_id] = fact.weight_kg
    weekday = WEEKDAYS[today.weekday()]

    if days == 1:
        if today not in by_day:
            lines = [
                "---",
                f"periodo: {today.isoformat()}",
                "treinos: 0",
                "categorias: []",
                "---",
                f"# Sem treino — {weekday} {today:%d/%m/%Y}",
                "",
                NO_WORKOUT_DAY,
            ]
            return "\n".join(lines) + "\n"
        exercises = by_day[today]
        categories = _categories(exercises)
        block, _ = _day_block(exercises, previous)
        title = workout_title(e.category for e in exercises)
        lines = [
            "---",
            f"periodo: {today.isoformat()}",
            "treinos: 1",
            f"categorias: {_bracket(categories)}",
            "---",
            f"# {title} — {weekday} {today:%d/%m/%Y}",
            "",
            *block,
        ]
        return "\n".join(lines) + "\n"

    all_categories: dict[str, None] = {}
    day_counts = dict.fromkeys(CATEGORIES, 0)
    total_records = 0
    body: list[str] = []
    for day, exercises in by_day.items():
        block, records = _day_block(exercises, previous)
        total_records += records
        for category in _categories(exercises):
            day_counts[category] += 1
            all_categories.setdefault(category)
        title = workout_title(e.category for e in exercises)
        name = WEEKDAYS[day.weekday()].capitalize()
        body += [f"## {name} {day:%d/%m} — {title}", "", *block, ""]

    lines = [
        "---",
        f"periodo: {start.isoformat()} a {today.isoformat()}",
        f"treinos: {len(by_day)}",
        f"categorias: {_bracket(all_categories)}",
        "---",
        f"# Treinos — {start:%d/%m} a {today:%d/%m/%Y}",
        "",
        *(body if by_day else [NO_WORKOUT_PERIOD, ""]),
    ]
    categories_line = " · ".join(
        f"{CATEGORY_LABELS[c].capitalize()} {day_counts[c]}×" for c in CATEGORIES if day_counts[c]
    )
    lines += [
        "## Resumo do período",
        "",
        f"- Treinos: {len(by_day)}",
        f"- Categorias: {categories_line or '—'}",
        f"- RPs: {total_records}",
    ]
    return "\n".join(lines) + "\n"


def build_export(db: Session, user_id: str, today: dt.date, days: int) -> str:
    """Load the period and, when needed, one earlier maximum per relevant exercise."""
    start = period_start(today, days)
    workouts = list_workouts(db, user_id, start, today)
    exercise_ids = {exercise.exercise_id for workout in workouts for exercise in workout.exercises}
    previous = max_weights_before(db, user_id, start, exercise_ids) if exercise_ids else {}
    return render_export(workouts, (), today, days, previous_max=previous)
