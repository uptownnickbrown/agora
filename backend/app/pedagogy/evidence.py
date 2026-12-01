"""A small public sink for mastery evidence from outside the tutor.

The Shop Rush's post-rush question, and any later game moment that proves a
learning objective, records its result here. This is a thin wrapper over the
tutor's own mastery update (same warm-started recency-weighted estimate), so
evidence from play and evidence from the Study move one number. It does not
touch the tutor's behaviour.
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import MasteryEstimate, Player, World
from ..services.common import GameError, emit
from .bank import LEARNING_OBJECTIVES
from .tutor import _update_mastery


async def record_evidence(db: AsyncSession, world: World, player: Player, lo_id: str,
                          score: int, source: str, question_id: str) -> dict:
    """Fold one 0-100 score for `lo_id` into the player's mastery estimate and
    log it. Returns {"lo_id", "score", "attempts"} with the score on the
    0-1000 fixed-point scale the mastery table uses."""
    if lo_id not in LEARNING_OBJECTIVES:
        raise GameError("unknown learning objective")
    score = max(0, min(100, int(score)))
    await _update_mastery(db, world, player, lo_id, score)
    await emit(db, world, "evidence_recorded",
               {"lo_id": lo_id, "score": score, "source": source, "question": question_id},
               actor=player.id)
    row = await db.scalar(select(MasteryEstimate).where(
        MasteryEstimate.world_id == world.id, MasteryEstimate.player_id == player.id,
        MasteryEstimate.lo_id == lo_id))
    return {"lo_id": lo_id, "score": int(row.score) if row else 0,
            "attempts": int(row.attempts) if row else 0}
