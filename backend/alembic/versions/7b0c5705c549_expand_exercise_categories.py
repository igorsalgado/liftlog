"""Expand exercise categories for a fresh workout database.

Revision ID: 7b0c5705c549
Revises: 1466671a8c85
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "7b0c5705c549"
down_revision: str | None = "1466671a8c85"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_CHECK = "category IN ('braco', 'ombro', 'costas', 'pernas', 'peito')"
NEW_CHECK = (
    "category IN ('biceps', 'triceps', 'ombro', 'costas', 'quadriceps', "
    "'posterior', 'gluteos', 'panturrilhas', 'peito')"
)


def _replace_category_constraint(old_length: int, new_length: int, check: str) -> None:
    constraint = op.f("ck_exercises_category")
    with op.batch_alter_table("exercises") as batch:
        batch.drop_constraint(constraint, type_="check")
        batch.alter_column(
            "category", existing_type=sa.String(old_length), type_=sa.String(new_length)
        )
        batch.create_check_constraint(constraint, check)


def upgrade() -> None:
    _replace_category_constraint(10, 12, NEW_CHECK)


def downgrade() -> None:
    _replace_category_constraint(12, 10, OLD_CHECK)
