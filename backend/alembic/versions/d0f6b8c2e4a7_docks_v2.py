"""docks v2: species, water and release data on fishing_catches

Additive only: an old worker image keeps running against the new schema.
`fish` is the JSON list of what each cast landed (species id, weight, art,
whether it went back), `released_qty` is the Steward tally per cast.

Revision ID: d0f6b8c2e4a7
Revises: c9e5a7b1d3f6
Create Date: 2026-12-01
"""
from alembic import op
import sqlalchemy as sa


revision = 'd0f6b8c2e4a7'
down_revision = 'c9e5a7b1d3f6'
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table('fishing_catches') as batch:
        batch.add_column(sa.Column('water', sa.String(length=10), nullable=False,
                                   server_default='shallows'))
        batch.add_column(sa.Column('fish', sa.JSON(), nullable=False,
                                   server_default='[]'))
        batch.add_column(sa.Column('released_qty', sa.Integer(), nullable=False,
                                   server_default='0'))


def downgrade() -> None:
    with op.batch_alter_table('fishing_catches') as batch:
        batch.drop_column('released_qty')
        batch.drop_column('fish')
        batch.drop_column('water')
