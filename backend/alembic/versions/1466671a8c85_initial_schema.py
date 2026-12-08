"""initial schema

Revision ID: 1466671a8c85
Revises:
Create Date: 2026-12-08 00:13:40.974494

Physical storage (see app/models/types.py): timestamps are fixed-width UTC text
(String(27), `YYYY-MM-DDTHH:MM:SS.ffffffZ`) and `sets.weight_kg` is an integer count of
hundredths of a kg. Plain SQLAlchemy types are used here so this migration does not
depend on application code.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "1466671a8c85"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("google_sub", sa.String(length=255), nullable=False),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=True),
        sa.Column("picture_url", sa.String(length=1024), nullable=True),
        sa.Column("created_at", sa.String(length=27), nullable=False),
        sa.Column("last_login_at", sa.String(length=27), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_users")),
        sa.UniqueConstraint("google_sub", name=op.f("uq_users_google_sub")),
    )

    op.create_table(
        "exercises",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("name_norm", sa.String(length=80), nullable=False),
        sa.Column("category", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.String(length=27), nullable=False),
        sa.Column("updated_at", sa.String(length=27), nullable=False),
        sa.Column("server_updated_at", sa.String(length=27), nullable=False),
        sa.Column("deleted_at", sa.String(length=27), nullable=True),
        sa.CheckConstraint(
            "category IN ('braco', 'ombro', 'costas', 'pernas', 'peito')",
            name=op.f("ck_exercises_category"),
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_exercises_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_exercises")),
        sa.UniqueConstraint("user_id", "name_norm", name="uq_exercises_user_id_name_norm"),
    )
    op.create_index(op.f("ix_exercises_user_id"), "exercises", ["user_id"], unique=False)
    op.create_index(
        "ix_exercises_user_id_server_updated_at",
        "exercises",
        ["user_id", "server_updated_at"],
        unique=False,
    )

    op.create_table(
        "workouts",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("created_at", sa.String(length=27), nullable=False),
        sa.Column("updated_at", sa.String(length=27), nullable=False),
        sa.Column("server_updated_at", sa.String(length=27), nullable=False),
        sa.Column("deleted_at", sa.String(length=27), nullable=True),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_workouts_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_workouts")),
        sa.UniqueConstraint("user_id", "date", name="uq_workouts_user_id_date"),
    )
    op.create_index(
        "ix_workouts_user_id_server_updated_at",
        "workouts",
        ["user_id", "server_updated_at"],
        unique=False,
    )

    op.create_table(
        "sets",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("workout_id", sa.String(length=36), nullable=False),
        sa.Column("exercise_id", sa.String(length=36), nullable=False),
        sa.Column("exercise_order", sa.Integer(), nullable=False),
        sa.Column("set_number", sa.Integer(), nullable=False),
        sa.Column("reps", sa.Integer(), nullable=False),
        # Hundredths of a kg (50.25 kg -> 5025).
        sa.Column("weight_kg", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.String(length=27), nullable=False),
        sa.Column("updated_at", sa.String(length=27), nullable=False),
        sa.Column("server_updated_at", sa.String(length=27), nullable=False),
        sa.Column("deleted_at", sa.String(length=27), nullable=True),
        sa.CheckConstraint("reps BETWEEN 1 AND 999", name=op.f("ck_sets_reps_range")),
        sa.CheckConstraint("weight_kg BETWEEN 0 AND 99999", name=op.f("ck_sets_weight_kg_range")),
        sa.ForeignKeyConstraint(
            ["exercise_id"], ["exercises.id"], name=op.f("fk_sets_exercise_id_exercises")
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_sets_user_id_users"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["workout_id"],
            ["workouts.id"],
            name=op.f("fk_sets_workout_id_workouts"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sets")),
    )
    op.create_index(
        "ix_sets_user_id_exercise_id_weight_kg",
        "sets",
        ["user_id", "exercise_id", "weight_kg"],
        unique=False,
    )
    op.create_index(
        "ix_sets_user_id_server_updated_at",
        "sets",
        ["user_id", "server_updated_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_sets_user_id_server_updated_at", table_name="sets")
    op.drop_index("ix_sets_user_id_exercise_id_weight_kg", table_name="sets")
    op.drop_table("sets")

    op.drop_index("ix_workouts_user_id_server_updated_at", table_name="workouts")
    op.drop_table("workouts")

    op.drop_index("ix_exercises_user_id_server_updated_at", table_name="exercises")
    op.drop_index(op.f("ix_exercises_user_id"), table_name="exercises")
    op.drop_table("exercises")

    op.drop_table("users")
