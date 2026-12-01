"""game layer v2: merchant identity, renown, read cursors, daily errands

players gains shop_name, portrait (both nullable), renown, crier_read_count and
dawn_seen_day (NOT NULL with server defaults, so an old worker image keeps
inserting players while the api rolls). daily_errands holds the day's dealt
errands and the once-only chest. Two indexes keep the per-player-per-day reads
that /state, the errands and the dawn report make off a full history scan.

Revision ID: f6b2d4a8c0e3
Revises: e5a1c3f7b9d2
Create Date: 2026-11-30
"""
from alembic import op
import sqlalchemy as sa


revision = 'f6b2d4a8c0e3'
down_revision = 'e5a1c3f7b9d2'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('players', sa.Column('shop_name', sa.String(length=40),
                                       nullable=True))
    op.add_column('players', sa.Column('portrait', sa.String(length=40),
                                       nullable=True))
    op.add_column('players', sa.Column('renown', sa.Integer(),
                                       server_default=sa.text('0'),
                                       nullable=False))
    op.add_column('players', sa.Column('crier_read_count', sa.Integer(),
                                       server_default=sa.text('0'),
                                       nullable=False))
    op.add_column('players', sa.Column('dawn_seen_day', sa.Integer(),
                                       server_default=sa.text('-1'),
                                       nullable=False))

    op.create_table(
        'daily_errands',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('player_id', sa.Uuid(), nullable=False),
        sa.Column('world_day', sa.Integer(), nullable=False),
        sa.Column('items', sa.JSON(), nullable=False),
        sa.Column('chest_claimed', sa.Boolean(), server_default=sa.text('false'),
                  nullable=False),
        sa.Column('chest_crate', sa.Integer(), nullable=True),
        sa.Column('chest_reward', sa.JSON(), nullable=True),
        sa.ForeignKeyConstraint(['player_id'], ['players.id']),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('world_id', 'player_id', 'world_day'),
    )
    op.create_index(op.f('ix_daily_errands_player_id'), 'daily_errands',
                    ['player_id'], unique=False)
    op.create_index(op.f('ix_daily_errands_world_id'), 'daily_errands',
                    ['world_id'], unique=False)

    op.create_index('ix_game_events_actor_day', 'econ_events',
                    ['world_id', 'actor_player_id', 'world_day'], unique=False)
    op.create_index('ix_game_trades_day', 'trades',
                    ['world_id', 'world_day'], unique=False)


def downgrade() -> None:
    op.drop_index('ix_game_trades_day', table_name='trades')
    op.drop_index('ix_game_events_actor_day', table_name='econ_events')
    op.drop_index(op.f('ix_daily_errands_world_id'), table_name='daily_errands')
    op.drop_index(op.f('ix_daily_errands_player_id'), table_name='daily_errands')
    op.drop_table('daily_errands')
    op.drop_column('players', 'dawn_seen_day')
    op.drop_column('players', 'crier_read_count')
    op.drop_column('players', 'renown')
    op.drop_column('players', 'portrait')
    op.drop_column('players', 'shop_name')
