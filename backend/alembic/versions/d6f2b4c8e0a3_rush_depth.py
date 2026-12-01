"""rush depth: bell tokens and shop regulars

Additive only: two new tables. Push, upsell, tells and the grand opening live
in the existing JSON columns of rush_sessions.

Revision ID: d6f2b4c8e0a3
Revises: c5e1a3b7d9f2
Create Date: 2026-12-01
"""
from alembic import op
import sqlalchemy as sa


revision = 'd6f2b4c8e0a3'
down_revision = 'c5e1a3b7d9f2'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'shop_bells',
        sa.Column('player_id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('tokens', sa.Integer(), server_default='0', nullable=False),
        sa.Column('earned', sa.Integer(), server_default='0', nullable=False),
        sa.Column('spent', sa.Integer(), server_default='0', nullable=False),
        sa.Column('keys', sa.JSON(), nullable=False),
        sa.ForeignKeyConstraint(['player_id'], ['players.id']),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('player_id'),
    )
    op.create_index('ix_shop_bells_world_id', 'shop_bells', ['world_id'])
    op.create_table(
        'shop_regulars',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('player_id', sa.Uuid(), nullable=False),
        sa.Column('persona_id', sa.String(length=40), nullable=False),
        sa.Column('visits', sa.Integer(), server_default='0', nullable=False),
        sa.Column('units', sa.Integer(), server_default='0', nullable=False),
        sa.Column('spent', sa.Integer(), server_default='0', nullable=False),
        sa.Column('standing', sa.Integer(), server_default='0', nullable=False),
        sa.Column('last_day', sa.Integer(), server_default='0', nullable=False),
        sa.Column('last_good', sa.String(length=40), nullable=True),
        sa.Column('last_note', sa.String(length=16), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['player_id'], ['players.id']),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('player_id', 'persona_id'),
    )
    op.create_index('ix_shop_regulars_world_id', 'shop_regulars', ['world_id'])
    op.create_index('ix_shop_regulars_player_id', 'shop_regulars', ['player_id'])


def downgrade() -> None:
    op.drop_index('ix_shop_regulars_player_id', table_name='shop_regulars')
    op.drop_index('ix_shop_regulars_world_id', table_name='shop_regulars')
    op.drop_table('shop_regulars')
    op.drop_index('ix_shop_bells_world_id', table_name='shop_bells')
    op.drop_table('shop_bells')
