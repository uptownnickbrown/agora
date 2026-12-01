"""balance v3: money must matter (no schema change)

Stage 4 chains from here (ring a3c9e1f5b7d0 -> caravan b4d0f2a6c8e1 -> finale c5e1a3b7d9f2 ->
rushdepth d6f2b4c8e0a3). Balance v3 itself needs no new table or column: the kit a player owns, the
shopfront tier and the works tiers already live on existing rows, and the rent bookkeeping rides on
`Player.streak_state` (a JSON column) and ordinary events.

Revision ID: f2b8d0e4a6c9
Revises: d0f6b8c2e4a7
Create Date: 2026-12-01
"""
from typing import Sequence, Union

revision: str = "f2b8d0e4a6c9"
down_revision: Union[str, None] = "d0f6b8c2e4a7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
