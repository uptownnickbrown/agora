"""pip v2: forecasts and forecast_picks (Call It, the daily forecast)

Additive only: an old worker image keeps running against the new schema.
Check cooldowns, shuffling and evidence sources need no schema (they read
check_attempts and the event log).

Revision ID: b8d4f6a0c2e5
Revises: a7c3e5b9d1f4
Create Date: 2026-12-01
"""
from alembic import op
import sqlalchemy as sa


revision = 'b8d4f6a0c2e5'
down_revision = 'a7c3e5b9d1f4'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'forecasts',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('world_day', sa.Integer(), nullable=False),
        sa.Column('template', sa.String(length=40), nullable=False),
        sa.Column('lo_id', sa.String(length=40), nullable=False),
        sa.Column('good_id', sa.String(length=40), nullable=True),
        sa.Column('state', sa.String(length=10), nullable=False),
        sa.Column('spec', sa.JSON(), nullable=False),
        sa.Column('outcome', sa.JSON(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('world_id', 'world_day'),
    )
    op.create_index(op.f('ix_forecasts_world_id'), 'forecasts', ['world_id'], unique=False)
    op.create_table(
        'forecast_picks',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('forecast_id', sa.Uuid(), nullable=False),
        sa.Column('player_id', sa.Uuid(), nullable=False),
        sa.Column('world_day', sa.Integer(), nullable=False),
        sa.Column('pick', sa.String(length=8), nullable=False),
        sa.Column('confidence', sa.Integer(), nullable=False),
        sa.Column('reason', sa.String(length=8), nullable=False),
        sa.Column('because', sa.Text(), nullable=True),
        sa.Column('because_score', sa.Integer(), nullable=True),
        sa.Column('revisions', sa.Integer(), nullable=False),
        sa.Column('correct', sa.Boolean(), nullable=True),
        sa.Column('reward', sa.JSON(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['forecast_id'], ['forecasts.id']),
        sa.ForeignKeyConstraint(['player_id'], ['players.id']),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('forecast_id', 'player_id'),
    )
    op.create_index(op.f('ix_forecast_picks_world_id'), 'forecast_picks', ['world_id'], unique=False)
    op.create_index(op.f('ix_forecast_picks_forecast_id'), 'forecast_picks', ['forecast_id'], unique=False)
    op.create_index(op.f('ix_forecast_picks_player_id'), 'forecast_picks', ['player_id'], unique=False)


def downgrade() -> None:
    op.drop_table('forecast_picks')
    op.drop_table('forecasts')
