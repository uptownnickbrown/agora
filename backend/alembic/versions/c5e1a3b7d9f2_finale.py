"""finale: the town project (a voluntary public good) and its contributions

Additive only: two new tables. The Market Wars need no schema: the race is
recomputed from econ_events, and the final tally is itself an event.

Revision ID: c5e1a3b7d9f2
Revises: b4d0f2a6c8e1
Create Date: 2026-12-01
"""
from alembic import op
import sqlalchemy as sa


revision = 'c5e1a3b7d9f2'
down_revision = 'b4d0f2a6c8e1'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'town_projects',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('key', sa.String(length=40), nullable=False),
        sa.Column('state', sa.String(length=16), nullable=False),
        sa.Column('target', sa.Integer(), nullable=False),
        sa.Column('raised', sa.Integer(), server_default='0', nullable=False),
        sa.Column('announced_day', sa.Integer(), nullable=False),
        sa.Column('deadline_day', sa.Integer(), nullable=False),
        sa.Column('funded_day', sa.Integer(), nullable=True),
        sa.Column('lit_day', sa.Integer(), nullable=True),
        sa.Column('params', sa.JSON(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('world_id', 'key'),
    )
    op.create_index('ix_town_projects_world_id', 'town_projects', ['world_id'])
    op.create_table(
        'project_contributions',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('project_id', sa.Uuid(), nullable=False),
        sa.Column('player_id', sa.Uuid(), nullable=False),
        sa.Column('world_day', sa.Integer(), nullable=False),
        sa.Column('coins', sa.Integer(), nullable=False),
        sa.Column('refunded', sa.Boolean(), server_default=sa.text('false'), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['player_id'], ['players.id']),
        sa.ForeignKeyConstraint(['project_id'], ['town_projects.id']),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_project_contributions_world_id', 'project_contributions', ['world_id'])
    op.create_index('ix_project_contributions_project_id', 'project_contributions', ['project_id'])
    op.create_index('ix_project_contributions_player_id', 'project_contributions', ['player_id'])


def downgrade() -> None:
    op.drop_index('ix_project_contributions_player_id', table_name='project_contributions')
    op.drop_index('ix_project_contributions_project_id', table_name='project_contributions')
    op.drop_index('ix_project_contributions_world_id', table_name='project_contributions')
    op.drop_table('project_contributions')
    op.drop_index('ix_town_projects_world_id', table_name='town_projects')
    op.drop_table('town_projects')
