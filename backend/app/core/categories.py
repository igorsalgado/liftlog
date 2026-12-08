"""Exercise categories, in the fixed display order (docs/CONTRACT.md).

Single source for the database CHECK constraint and, later, the API schemas.
"""

CATEGORIES: tuple[str, ...] = ("braco", "ombro", "costas", "pernas", "peito")


def categories_check_sql(column: str = "category") -> str:
    values = ", ".join(f"'{c}'" for c in CATEGORIES)
    return f"{column} IN ({values})"


# Display label of each category inside sentences (workout title): lowercase, with accent.
CATEGORY_LABELS: dict[str, str] = {
    "braco": "braço",
    "ombro": "ombro",
    "costas": "costas",
    "pernas": "pernas",
    "peito": "peito",
}
