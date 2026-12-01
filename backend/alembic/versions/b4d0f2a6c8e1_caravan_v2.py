"""caravan v2: a haggle with a person (stage 4, section C)

`haggle_sessions` gains the conversation: the visitor's opening and standing
offer, their patience, the Market price the lot was dealt against, the
transcript and a small meta dict, plus `slot` (a Trader sees two visitors a
day), which joins the one-a-day unique key.

Additive for old code: every new column is nullable or has a server default,
and an old image that never writes `slot` keeps inserting slot 0, so its
one-visitor-a-day rule still holds under the new key. Rows dealt before this
revision keep NULL opening/current/patience/going; services/caravan.py derives
them on read.

Revision ID: b4d0f2a6c8e1
Revises: a3c9e1f5b7d0
Create Date: 2026-12-01
"""
from alembic import op
import sqlalchemy as sa


revision = 'b4d0f2a6c8e1'
down_revision = 'a3c9e1f5b7d0'
branch_labels = None
depends_on = None

TABLE = 'haggle_sessions'
OLD_KEY = ['world_id', 'player_id', 'world_day']
NEW_KEY = OLD_KEY + ['slot']
NEW_NAME = 'uq_haggle_sessions_day_slot'
# What Postgres called the unnamed constraint b7d2e1f4c8a3 created; the
# downgrade puts it back under the same name.
OLD_NAME = 'haggle_sessions_world_id_player_id_world_day_key'


def _columns() -> list[sa.Column]:
    return [
        sa.Column('slot', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('opening', sa.Integer(), nullable=True),
        sa.Column('current', sa.Integer(), nullable=True),
        sa.Column('patience', sa.Integer(), nullable=True),
        sa.Column('going', sa.Integer(), nullable=True),
        sa.Column('talk', sa.JSON(), nullable=False, server_default='[]'),
        sa.Column('meta', sa.JSON(), nullable=False, server_default='{}'),
    ]


def _unique_on(bind, columns: list[str]) -> list[str]:
    """Names of the unique constraints that cover exactly `columns`."""
    return [u['name'] for u in sa.inspect(bind).get_unique_constraints(TABLE)
            if u.get('name') and list(u['column_names']) == columns]


def _sqlite_base() -> sa.Table:
    """The table as b7d2e1f4c8a3 left it, minus its unnamed unique key (SQLite
    cannot drop a constraint it has no name for: the batch below rebuilds the
    table from this description instead of reflecting it)."""
    return sa.Table(
        TABLE, sa.MetaData(),
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('world_id', sa.Uuid(), nullable=False),
        sa.Column('player_id', sa.Uuid(), nullable=False),
        sa.Column('world_day', sa.Integer(), nullable=False),
        sa.Column('good_id', sa.String(length=24), nullable=False),
        sa.Column('side', sa.String(length=12), nullable=False),
        sa.Column('qty', sa.Integer(), nullable=False),
        sa.Column('reservation', sa.Integer(), nullable=False),
        sa.Column('visitor', sa.String(length=60), nullable=False),
        sa.Column('portrait', sa.String(length=24), nullable=False),
        sa.Column('offers', sa.JSON(), nullable=False),
        sa.Column('state', sa.String(length=12), nullable=False),
        sa.Column('accepted_price', sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(['player_id'], ['players.id']),
        sa.ForeignKeyConstraint(['world_id'], ['worlds.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.Index('ix_haggle_sessions_player_id', 'player_id'),
        sa.Index('ix_haggle_sessions_world_id', 'world_id'),
    )


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == 'sqlite':
        with op.batch_alter_table(TABLE, copy_from=_sqlite_base(), recreate='always') as batch:
            for column in _columns():
                batch.add_column(column)
            batch.create_unique_constraint(NEW_NAME, NEW_KEY)
        return
    for column in _columns():
        op.add_column(TABLE, column)
    for name in _unique_on(bind, OLD_KEY):
        op.drop_constraint(name, TABLE, type_='unique')
    op.create_unique_constraint(NEW_NAME, TABLE, NEW_KEY)


def downgrade() -> None:
    bind = op.get_bind()
    # A second visitor of a day cannot live under the old one-a-day key.
    op.execute(sa.text(f"DELETE FROM {TABLE} WHERE slot > 0"))
    names = [c.name for c in _columns()]
    if bind.dialect.name == 'sqlite':
        base = _sqlite_base()
        for column in _columns():
            base.append_column(column)
        with op.batch_alter_table(TABLE, copy_from=base, recreate='always') as batch:
            for name in names:
                batch.drop_column(name)
            batch.create_unique_constraint(OLD_NAME, OLD_KEY)
        return
    op.drop_constraint(NEW_NAME, TABLE, type_='unique')
    op.create_unique_constraint(OLD_NAME, TABLE, OLD_KEY)
    for name in reversed(names):
        op.drop_column(TABLE, name)
