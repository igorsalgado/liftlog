"""Workout title, a calculated value (docs/CONTRACT.md section 3). Pure."""

from collections.abc import Iterable

from app.core.categories import CATEGORY_LABELS

EMPTY_TITLE = "Treino de hoje"


def workout_title(categories_in_order: Iterable[str]) -> str:
    """ "Treino de peito, ombro e bíceps".

    `categories_in_order` is one category per set (or per exercise), already sorted by
    `exercise_order`, then `set_number`. Repeated categories count once, at their first
    appearance. Without categories the title is "Treino de hoje".
    """
    labels = [CATEGORY_LABELS[category] for category in dict.fromkeys(categories_in_order)]
    if not labels:
        return EMPTY_TITLE
    if len(labels) == 1:
        return f"Treino de {labels[0]}"
    return f"Treino de {', '.join(labels[:-1])} e {labels[-1]}"
