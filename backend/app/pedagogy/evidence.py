"""The one public sink for mastery evidence.

Everything that proves (or fails to prove) a learning objective writes here:
the daily check and practice in the Study (source "check"), the Shop Rush's
post-rush question ("shop_rush"), and Call It, the daily forecast ("forecast").
One warm-started, recency-weighted estimate per (player, objective) moves, so
the gradebook, heatmap, playbook, digest and the Ledger of Seals all see it.

`weight` says how much one piece of evidence should move the estimate. A
deliberate answer counts fully (1.0). Evidence that can be partly luck, such
as a forecast's outcome, or partly a lucky tap, such as a reason chip, counts
less. The event log keeps a row per record (`evidence_recorded`), which is
where the Ledger reads "what counted" without any schema of its own.
"""
from __future__ import annotations

from collections import defaultdict

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import EconEvent, MasteryEstimate, Player, World
from ..services.common import GameError, emit
from .bank import LEARNING_OBJECTIVES

SOURCES = ("check", "shop_rush", "forecast")
# How the Ledger names where a seal's evidence came from.
SOURCE_LABELS = {"check": "check", "shop_rush": "rush", "forecast": "forecast"}

BRONZE_BELOW = 60      # percent: under this, evidence exists but it is shaky
GOLD_AT = 80           # percent, with at least GOLD_MIN_EVIDENCE pieces behind it
GOLD_MIN_EVIDENCE = 3


async def update_mastery(db: AsyncSession, world: World, player: Player,
                         lo_id: str, score: int, weight: float = 1.0) -> None:
    row = await db.scalar(
        select(MasteryEstimate).where(
            MasteryEstimate.world_id == world.id,
            MasteryEstimate.player_id == player.id,
            MasteryEstimate.lo_id == lo_id,
        )
    )
    if row is None:
        # Warm start from an agnostic 50% prior, not from zero: with a cold
        # start even a perfect student reads 40% after one answer and 64%
        # after two, which makes a whole class look like it's failing.
        row = MasteryEstimate(world_id=world.id, player_id=player.id, lo_id=lo_id,
                              score=500, attempts=0)
        db.add(row)
        await db.flush()
    # Recency-weighted EMA on a 0-1000 scale; early answers move the estimate
    # more (the prior is weak evidence), later ones settle to steady tracking.
    # Wrong-then-right still counts as growth. `weight` scales the step.
    weight = max(0.05, min(1.0, float(weight)))
    alpha = max(0.4, 0.6 - 0.1 * row.attempts) * weight
    stepped = round((1 - alpha) * row.score + alpha * score * 10)
    # An answer at or above the gold line never lowers the estimate: a 92 on a
    # 95 seal is a good answer, not a step backwards.
    row.score = max(row.score, stepped) if score >= GOLD_AT else stepped
    row.attempts += 1


async def record_evidence(db: AsyncSession, world: World, player: Player, lo_id: str,
                          score: int, source: str, question_id: str,
                          weight: float = 1.0) -> dict:
    """Fold one 0-100 score for `lo_id` into the player's mastery estimate and
    log it. Returns {"lo_id", "score", "attempts"} with the score on the
    0-1000 fixed-point scale the mastery table uses."""
    if lo_id not in LEARNING_OBJECTIVES:
        raise GameError("unknown learning objective")
    score = max(0, min(100, int(score)))
    await update_mastery(db, world, player, lo_id, score, weight)
    await emit(db, world, "evidence_recorded",
               {"lo_id": lo_id, "score": score, "source": source,
                "question": question_id, "weight": round(float(weight), 2)},
               actor=player.id)
    row = await db.scalar(select(MasteryEstimate).where(
        MasteryEstimate.world_id == world.id, MasteryEstimate.player_id == player.id,
        MasteryEstimate.lo_id == lo_id))
    return {"lo_id": lo_id, "score": int(row.score) if row else 0,
            "attempts": int(row.attempts) if row else 0}


# -- reading it back: bands and sources for the Ledger of Seals -------------------------

def band_of(score_1000: int | None, attempts: int) -> str:
    """unseen | bronze | silver | gold. Gold takes repeated, solid evidence, so
    one lucky answer cannot gild a seal."""
    if not attempts:
        return "unseen"
    pct = (score_1000 or 0) / 10
    if pct < BRONZE_BELOW:
        return "bronze"
    if pct >= GOLD_AT and attempts >= GOLD_MIN_EVIDENCE:
        return "gold"
    return "silver"


def next_band(band: str) -> str | None:
    return {"unseen": "bronze", "bronze": "silver", "silver": "gold"}.get(band)


async def sources_by_lo(db: AsyncSession, world: World, player: Player,
                        recent: int = 3) -> dict[str, dict]:
    """{lo_id: {"counts": {check, rush, forecast}, "recent": [{source, day,
    score, weight}]}} from the player's evidence log, newest first."""
    rows = (await db.execute(
        select(EconEvent.payload, EconEvent.world_day)
        .where(EconEvent.world_id == world.id,
               EconEvent.actor_player_id == player.id,
               EconEvent.kind == "evidence_recorded")
        .order_by(EconEvent.id.desc()).limit(600))).all()
    counts: dict[str, dict[str, int]] = defaultdict(lambda: {"check": 0, "rush": 0, "forecast": 0})
    latest: dict[str, list[dict]] = defaultdict(list)
    for payload, day in rows:
        lo_id = (payload or {}).get("lo_id")
        label = SOURCE_LABELS.get((payload or {}).get("source"), "check")
        if not lo_id:
            continue
        counts[lo_id][label] += 1
        if len(latest[lo_id]) < recent:
            latest[lo_id].append({"source": label, "day": day,
                                  "score": int(payload.get("score", 0)),
                                  "weight": payload.get("weight", 1.0)})
    return {lo: {"counts": dict(counts[lo]), "recent": latest[lo]} for lo in counts}
