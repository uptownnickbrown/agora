"""shop v2: rush_sessions

One row per Shop Rush (customers dealt with hidden budgets, progress, the
reveal and the post-rush question). Additive only: an old worker image keeps
running against the new schema. Dressing and shopfront tiers reuse the
existing player_cosmetics table.

Revision ID: a7c3e5b9d1f4
Revises: f6b2d4a8c0e3
Create Date: 2026-12-01
"""
from alembic import op
import sqlalchemy as sa


revision = 'a7c3e5b9d1f4'
down_revision = 'f6b2d4a8c0e3'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'rush_sessions',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('player_id', sa.Uuid(), nullable=False),
        sa.Column('world_day', sa.Integer(), nullable=False),
        sa.Column('ordinal', sa.Integer(), nullable=False),
        sa.Column('status', sa.String(length=12), nullable=False),
        sa.Column('started_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('duration_s', sa.Integer(), nullable=False),
        sa.Column('seed', sa.String(length=120), nullable=False),
        sa.Column('perks', sa.JSON(), nullable=False),
        sa.Column('customers', sa.JSON(), nullable=False),
        sa.Column('results', sa.JSON(), nullable=False),
        sa.Column('current', sa.JSON(), nullable=True),
        sa.Column('stock_start', sa.JSON(), nullable=False),
        sa.Column('tag_log', sa.JSON(), nullable=False),
        sa.Column('context', sa.JSON(), nullable=False),
        sa.Column('idx', sa.Integer(), nullable=False),
        sa.Column('streak', sa.Integer(), nullable=False),
        sa.Column('best_streak', sa.Integer(), nullable=False),
        sa.Column('stars', sa.Integer(), nullable=False),
        sa.Column('revenue', sa.Integer(), nullable=False),
        sa.Column('units', sa.Integer(), nullable=False),
        sa.Column('walked', sa.Integer(), nullable=False),
        sa.Column('tips', sa.Integer(), nullable=False),
        sa.Column('renown', sa.Integer(), nullable=False),
        sa.Column('reason', sa.String(length=12), nullable=True),
        sa.Column('reveal', sa.JSON(), nullable=True),
        sa.Column('question', sa.JSON(), nullable=True),
        sa.Column('answer_choice', sa.Integer(), nullable=True),
        sa.Column('answer_correct', sa.Boolean(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True),
                  server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['player_id'], ['players.id']),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('world_id', 'player_id', 'world_day', 'ordinal'),
    )
    op.create_index(op.f('ix_rush_sessions_player_id'), 'rush_sessions',
                    ['player_id'], unique=False)
    op.create_index(op.f('ix_rush_sessions_world_id'), 'rush_sessions',
                    ['world_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_rush_sessions_world_id'), table_name='rush_sessions')
    op.drop_index(op.f('ix_rush_sessions_player_id'), table_name='rush_sessions')
    op.drop_table('rush_sessions')
