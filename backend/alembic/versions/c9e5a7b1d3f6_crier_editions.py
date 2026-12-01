"""the Crier v2: crier_editions and crier_stamps

crier_editions holds one printed edition per closed world day (a JSON
document the close builds); crier_stamps holds the public reactions, one per
student per item. Both are new tables, so an old worker image that has never
heard of them keeps running while the api rolls.

Revision ID: c9e5a7b1d3f6
Revises: b8d4f6a0c2e5
Create Date: 2026-12-01
"""
from alembic import op
import sqlalchemy as sa


revision = 'c9e5a7b1d3f6'
down_revision = 'b8d4f6a0c2e5'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'crier_editions',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('world_day', sa.Integer(), nullable=False),
        sa.Column('data', sa.JSON(), nullable=False),
        sa.Column('polished', sa.Boolean(), server_default=sa.text('false'), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('world_id', 'world_day'),
    )
    op.create_index('ix_crier_editions_world_id', 'crier_editions', ['world_id'])
    op.create_table(
        'crier_stamps',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('world_day', sa.Integer(), nullable=False),
        sa.Column('item', sa.String(length=16), nullable=False),
        sa.Column('player_id', sa.Uuid(), nullable=False),
        sa.Column('stamp', sa.String(length=12), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['player_id'], ['players.id']),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('world_id', 'world_day', 'item', 'player_id'),
    )
    op.create_index('ix_crier_stamps_world_id', 'crier_stamps', ['world_id'])


def downgrade() -> None:
    op.drop_index('ix_crier_stamps_world_id', table_name='crier_stamps')
    op.drop_table('crier_stamps')
    op.drop_index('ix_crier_editions_world_id', table_name='crier_editions')
    op.drop_table('crier_editions')
