"""Add MCP authorization hashes to users.

Revision ID: 6a92f1ec94c0
Revises: 7b0c5705c549
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "6a92f1ec94c0"
down_revision: str | None = "7b0c5705c549"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUMNS = ("mcp_pending_code_hash", "mcp_refresh_token_hash")


def upgrade() -> None:
    if op.get_context().as_sql:
        existing: set[str] = set()
    else:
        # SQLite DDL may be committed one statement at a time.
        existing = {col["name"] for col in sa.inspect(op.get_bind()).get_columns("users")}
    for name in COLUMNS:
        if name not in existing:
            op.add_column("users", sa.Column(name, sa.String(64), nullable=True))


def downgrade() -> None:
    if op.get_context().as_sql:
        existing = set(COLUMNS)
    else:
        existing = {col["name"] for col in sa.inspect(op.get_bind()).get_columns("users")}
    for name in reversed(COLUMNS):
        if name in existing:
            op.drop_column("users", name)
