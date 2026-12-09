"""Exercise categories, in the fixed display order (docs/CONTRACT.md).

Single source for the database CHECK constraint and, later, the API schemas.
"""

CATEGORIES: tuple[str, ...] = (
    "biceps",
    "triceps",
    "ombro",
    "costas",
    "quadriceps",
    "posterior",
    "gluteos",
    "panturrilhas",
    "peito",
)


def categories_check_sql(column: str = "category") -> str:
    values = ", ".join(f"'{c}'" for c in CATEGORIES)
    return f"{column} IN ({values})"


# Display label of each category inside sentences (workout title): lowercase, with accent.
CATEGORY_LABELS: dict[str, str] = {
    "biceps": "bíceps",
    "triceps": "tríceps",
    "ombro": "ombro",
    "costas": "costas",
    "quadriceps": "quadríceps",
    "posterior": "posterior de coxa",
    "gluteos": "glúteos",
    "panturrilhas": "panturrilhas",
    "peito": "peito",
}
