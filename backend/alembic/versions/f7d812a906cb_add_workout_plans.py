"""Add workout plans and MCP grant scopes.

Revision ID: f7d812a906cb
Revises: 6a92f1ec94c0
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f7d812a906cb"
down_revision: str | None = "6a92f1ec94c0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    if op.get_context().as_sql or "mcp_granted_scopes" not in {
        col["name"] for col in sa.inspect(op.get_bind()).get_columns("users")
    }:
        op.add_column("users", sa.Column("mcp_granted_scopes", sa.Text(), nullable=True))
    if op.get_context().as_sql or "completed_at" not in {
        col["name"] for col in sa.inspect(op.get_bind()).get_columns("workouts")
    }:
        op.add_column("workouts", sa.Column("completed_at", sa.Text(), nullable=True))
    # libSQL can commit DDL before Alembic advances the revision. A retry is safe.
    op.create_table(
        "workout_plans",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("source", sa.String(10), nullable=False),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("schema_version", sa.Integer(), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("suggested_date", sa.Date()),
        sa.Column("planned_date", sa.Date()),
        sa.Column("workout_id", sa.String(36), sa.ForeignKey("workouts.id", ondelete="SET NULL")),
        sa.Column("created_at", sa.String(27), nullable=False),
        sa.Column("completed_at", sa.String(27)),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("idempotency_key", sa.String(128), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.UniqueConstraint("user_id", "idempotency_key", name="uq_workout_plans_user_key"),
        sa.UniqueConstraint("user_id", "planned_date", name="uq_workout_plans_user_date"),
        if_not_exists=True,
    )
    op.create_index(
        "ix_workout_plans_user_created",
        "workout_plans",
        ["user_id", "created_at"],
        if_not_exists=True,
    )


def downgrade() -> None:
    op.drop_table("workout_plans")
    op.drop_column("workouts", "completed_at")
    op.drop_column("users", "mcp_granted_scopes")
