"""auction ring: ring_carts

One row per cart rung at the Auction Ring (the dealt price schedule with its
hidden limit, the server's clock, the ordered log of who took each unit and
the reveal). Additive only: an old worker image keeps running against the new
schema.

Revision ID: a3c9e1f5b7d0
Revises: f2b8d0e4a6c9
Create Date: 2026-12-01
"""
from alembic import op
import sqlalchemy as sa


revision = 'a3c9e1f5b7d0'
down_revision = 'f2b8d0e4a6c9'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'ring_carts',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('player_id', sa.Uuid(), nullable=False),
        sa.Column('world_day', sa.Integer(), nullable=False),
        sa.Column('ordinal', sa.Integer(), nullable=False),
        sa.Column('kind', sa.String(length=4), nullable=False),
        sa.Column('good_id', sa.String(length=40), nullable=False),
        sa.Column('host', sa.String(length=40), nullable=False),
        sa.Column('status', sa.String(length=8), nullable=False),
        sa.Column('reason', sa.String(length=12), nullable=True),
        sa.Column('seed', sa.String(length=120), nullable=False),
        sa.Column('units', sa.Integer(), nullable=False),
        sa.Column('left', sa.Integer(), nullable=False),
        sa.Column('going', sa.Integer(), nullable=False),
        sa.Column('open_price', sa.Integer(), nullable=False),
        sa.Column('limit_price', sa.Integer(), nullable=False),
        sa.Column('end_price', sa.Integer(), nullable=False),
        sa.Column('step', sa.Integer(), nullable=False),
        sa.Column('step_ms', sa.Integer(), nullable=False),
        sa.Column('n_steps', sa.Integer(), nullable=False),
        sa.Column('last_call_ms', sa.Integer(), nullable=False),
        sa.Column('started_ms', sa.BigInteger(), nullable=False),
        sa.Column('step_done', sa.Integer(), nullable=False),
        sa.Column('takers', sa.JSON(), nullable=False),
        sa.Column('mine_qty', sa.Integer(), nullable=False),
        sa.Column('mine_coins', sa.Integer(), nullable=False),
        sa.Column('stars', sa.Integer(), nullable=False),
        sa.Column('renown', sa.Integer(), nullable=False),
        sa.Column('reveal', sa.JSON(), nullable=True),
        sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True),
                  server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['player_id'], ['players.id']),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('world_id', 'player_id', 'world_day', 'ordinal'),
    )
    op.create_index(op.f('ix_ring_carts_player_id'), 'ring_carts',
                    ['player_id'], unique=False)
    op.create_index(op.f('ix_ring_carts_world_id'), 'ring_carts',
                    ['world_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_ring_carts_world_id'), table_name='ring_carts')
    op.drop_index(op.f('ix_ring_carts_player_id'), table_name='ring_carts')
    op.drop_table('ring_carts')
