"""economy v2: townsfolk flow curves on npc_schedules, trades.seq

Revision ID: e5a1c3f7b9d2
Revises: d4f7b3a9e2c1
Create Date: 2026-11-30

npc_schedules gains the FlowCurve parameters and the persisted ladder state.
Every new column is nullable: a v1 row (one "Countryside" NPC on both sides)
keeps working until services/townsfolk.ensure_curves upgrades the world in
place on its first tick, so the api and the worker can roll independently.

trades.seq is a monotonic insertion stamp. created_at is the transaction
start, so all fills of one order shared it and "the last trade of the day"
(the official close) was ambiguous.
"""
from alembic import op
import sqlalchemy as sa


revision = 'e5a1c3f7b9d2'
down_revision = 'd4f7b3a9e2c1'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('npc_schedules', sa.Column('ref', sa.Float(), nullable=True))
    op.add_column('npc_schedules', sa.Column('flow', sa.Float(), nullable=True))
    op.add_column('npc_schedules', sa.Column('elasticity', sa.Float(), nullable=True))
    op.add_column('npc_schedules', sa.Column('lo', sa.Float(), nullable=True))
    op.add_column('npc_schedules', sa.Column('hi', sa.Float(), nullable=True))
    op.add_column('npc_schedules', sa.Column('floor_flow', sa.Float(), nullable=True))
    op.add_column('npc_schedules', sa.Column('state', sa.JSON(), nullable=True))
    op.add_column('trades', sa.Column('seq', sa.BigInteger(), nullable=True))


def downgrade() -> None:
    op.drop_column('trades', 'seq')
    op.drop_column('npc_schedules', 'state')
    op.drop_column('npc_schedules', 'floor_flow')
    op.drop_column('npc_schedules', 'hi')
    op.drop_column('npc_schedules', 'lo')
    op.drop_column('npc_schedules', 'elasticity')
    op.drop_column('npc_schedules', 'flow')
    op.drop_column('npc_schedules', 'ref')
