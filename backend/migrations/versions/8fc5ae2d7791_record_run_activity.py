"""Record live run activity and each task's scenario.

Revision ID: 8fc5ae2d7791
Revises: bbc8c294383c
"""

import sqlalchemy as sa
from alembic import op

revision = "8fc5ae2d7791"
down_revision = "bbc8c294383c"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("runs", sa.Column("activity", sa.JSON(), nullable=True))
    op.add_column("task_results", sa.Column("scenario", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("task_results") as batch:
        batch.drop_column("scenario")
    with op.batch_alter_table("runs") as batch:
        batch.drop_column("activity")
