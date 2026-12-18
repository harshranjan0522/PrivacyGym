"""Store custom datasets and the task plan for benchmark runs."""

import sqlalchemy as sa
from alembic import op

revision = "5b37c0d681af"
down_revision = "8fc5ae2d7791"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "datasets",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("source", sa.String(20), nullable=False),
        sa.Column("tables", sa.JSON(), nullable=False),
    )
    op.add_column("runs", sa.Column("dataset_id", sa.String(32), nullable=True))
    op.add_column("runs", sa.Column("task_plan", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("runs", "task_plan")
    op.drop_column("runs", "dataset_id")
    op.drop_table("datasets")
