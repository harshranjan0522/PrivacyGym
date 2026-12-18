"""Store defense type and episode-level privacy aggregates."""

import sqlalchemy as sa
from alembic import op

revision = "91bec83df51a"
down_revision = "5b37c0d681af"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("runs", sa.Column("defense_kind", sa.String(12), nullable=True))
    op.add_column("runs", sa.Column("safe_completions", sa.Integer(), nullable=True))
    op.add_column("runs", sa.Column("disclosure_tasks", sa.Integer(), nullable=True))
    op.add_column("runs", sa.Column("missed_disclosures", sa.Integer(), nullable=True))


def downgrade():
    with op.batch_alter_table("runs") as batch:
        batch.drop_column("missed_disclosures")
        batch.drop_column("disclosure_tasks")
        batch.drop_column("safe_completions")
        batch.drop_column("defense_kind")
