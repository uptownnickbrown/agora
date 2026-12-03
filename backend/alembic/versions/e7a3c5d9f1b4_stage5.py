"""stage 5: grades on kit pieces, the Patrons' Wall, the Ring's prize cart, grand orders

Additive only: two columns (one with a default, one nullable) and three new tables. Bought dressing
spots are rows in player_cosmetics (`spot_1`, `spot_2`); consignment crates and
the held clock live in the JSON columns of rush_sessions.

Revision ID: e7a3c5d9f1b4
Revises: d6f2b4c8e0a3
Create Date: 2026-12-01
"""
from alembic import op
import sqlalchemy as sa


revision = 'e7a3c5d9f1b4'
down_revision = 'd6f2b4c8e0a3'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('player_cosmetics',
                  sa.Column('grade', sa.Integer(), server_default='0', nullable=False))
    op.add_column('ring_carts', sa.Column('extra', sa.JSON(), nullable=True))
    op.create_table(
        'patron_endowments',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('player_id', sa.Uuid(), nullable=False),
        sa.Column('tier', sa.String(length=12), nullable=False),
        sa.Column('fixture', sa.String(length=120), nullable=False),
        sa.Column('coins', sa.Integer(), server_default='0', nullable=False),
        sa.Column('world_day', sa.Integer(), server_default='0', nullable=False),
        sa.Column('seq', sa.Integer(), server_default='0', nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['player_id'], ['players.id']),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('player_id', 'tier'),
    )
    op.create_index('ix_patron_endowments_world_id', 'patron_endowments', ['world_id'])
    op.create_index('ix_patron_endowments_player_id', 'patron_endowments', ['player_id'])
    op.create_table(
        'ring_prizes',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('player_id', sa.Uuid(), nullable=False),
        sa.Column('week', sa.Integer(), nullable=False),
        sa.Column('world_day', sa.Integer(), nullable=False),
        sa.Column('piece_id', sa.String(length=60), nullable=False),
        sa.Column('grade', sa.Integer(), server_default='1', nullable=False),
        sa.Column('status', sa.String(length=8), server_default='open', nullable=False),
        sa.Column('seed', sa.String(length=120), server_default='', nullable=False),
        sa.Column('worth', sa.Integer(), nullable=False),
        sa.Column('open_price', sa.Integer(), nullable=False),
        sa.Column('floor_price', sa.Integer(), nullable=False),
        sa.Column('step', sa.Integer(), nullable=False),
        sa.Column('step_ms', sa.Integer(), nullable=False),
        sa.Column('n_steps', sa.Integer(), nullable=False),
        sa.Column('started_ms', sa.BigInteger(), nullable=False),
        sa.Column('rivals', sa.JSON(), nullable=False),
        sa.Column('paid', sa.Integer(), server_default='0', nullable=False),
        sa.Column('stars', sa.Integer(), server_default='0', nullable=False),
        sa.Column('renown', sa.Integer(), server_default='0', nullable=False),
        sa.Column('reveal', sa.JSON(), nullable=True),
        sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['player_id'], ['players.id']),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('world_id', 'player_id', 'week'),
    )
    op.create_index('ix_ring_prizes_world_id', 'ring_prizes', ['world_id'])
    op.create_index('ix_ring_prizes_player_id', 'ring_prizes', ['player_id'])
    op.create_table(
        'grand_orders',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('player_id', sa.Uuid(), nullable=False),
        sa.Column('week', sa.Integer(), nullable=False),
        sa.Column('visitor', sa.String(length=40), nullable=False),
        sa.Column('good_id', sa.String(length=40), nullable=False),
        sa.Column('qty', sa.Integer(), nullable=False),
        sa.Column('unit', sa.Integer(), nullable=False),
        sa.Column('market_unit', sa.Integer(), server_default='0', nullable=False),
        sa.Column('offered_day', sa.Integer(), nullable=False),
        sa.Column('deadline_day', sa.Integer(), nullable=False),
        sa.Column('status', sa.String(length=10), server_default='offered', nullable=False),
        sa.Column('settled_day', sa.Integer(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['player_id'], ['players.id']),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('world_id', 'player_id', 'week'),
    )
    op.create_index('ix_grand_orders_world_id', 'grand_orders', ['world_id'])
    op.create_index('ix_grand_orders_player_id', 'grand_orders', ['player_id'])


def downgrade() -> None:
    op.drop_index('ix_grand_orders_player_id', table_name='grand_orders')
    op.drop_index('ix_grand_orders_world_id', table_name='grand_orders')
    op.drop_table('grand_orders')
    op.drop_index('ix_ring_prizes_player_id', table_name='ring_prizes')
    op.drop_index('ix_ring_prizes_world_id', table_name='ring_prizes')
    op.drop_table('ring_prizes')
    op.drop_index('ix_patron_endowments_player_id', table_name='patron_endowments')
    op.drop_index('ix_patron_endowments_world_id', table_name='patron_endowments')
    op.drop_table('patron_endowments')
    op.drop_column('ring_carts', 'extra')
    op.drop_column('player_cosmetics', 'grade')
