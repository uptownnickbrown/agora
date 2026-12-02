from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import select

from ..deps import DB, CurrentPlayer, WorldDep
from ..models import MasteryEstimate, TutorMessage
from ..pedagogy import evidence as evidence_svc
from ..pedagogy import tutor as tutor_svc
from ..pedagogy.bank import LEARNING_OBJECTIVES

router = APIRouter(tags=["tutor"])


class ChatIn(BaseModel):
    message: str


@router.post("/worlds/{world_id}/tutor/chat")
async def chat(body: ChatIn, db: DB, world: WorldDep, player: CurrentPlayer):
    reply = await tutor_svc.chat(db, world, player, body.message)
    return {"reply": reply}


@router.get("/worlds/{world_id}/tutor/history")
async def history(db: DB, world: WorldDep, player: CurrentPlayer, limit: int = 30):
    rows = (
        await db.scalars(
            select(TutorMessage)
            .where(TutorMessage.world_id == world.id,
                   TutorMessage.player_id == player.id)
            .order_by(TutorMessage.id.desc()).limit(min(limit, 100))
        )
    ).all()
    return [{"role": m.role, "content": m.content, "day": m.world_day}
            for m in reversed(rows)]


@router.get("/worlds/{world_id}/tutor/check")
async def next_check(db: DB, world: WorldDep, player: CurrentPlayer,
                     lo: str | None = None):
    """Today's letter (no `lo`) or a practice question for one objective. The
    daily letter is the same question all day and goes away once answered;
    choices arrive shuffled for this student. Send back the POSITION (0-based)
    of the option tapped; `choice_ids` is always 0..n-1 and carries nothing
    about the answer key."""
    check = await tutor_svc.next_check(db, world, player, lo_id=lo)
    if check:
        return check
    if lo is None and await tutor_svc.answered_check_today(db, world, player):
        return {"done": True, "answered_today": True,
                "message": "Today's letter is answered. Pip will have another tomorrow, "
                           "and the Study has practice whenever you like.",
                # every answer and mark in order; `standing` is the mark that counts now
                "exchange": await tutor_svc.letter_exchange(db, world, player)}
    return {"done": True, "answered_today": False,
            "message": "Pip has nothing to quiz you on. Astonishing."}


class AnswerIn(BaseModel):
    question_id: str
    answer: str


@router.post("/worlds/{world_id}/tutor/check")
async def answer_check(body: AnswerIn, db: DB, world: WorldDep, player: CurrentPlayer):
    return await tutor_svc.answer_check(db, world, player, body.question_id, body.answer)


@router.post("/worlds/{world_id}/tutor/check/refine")
async def refine_check(body: AnswerIn, db: DB, world: WorldDep,
                       player: CurrentPlayer):
    """Follow-up on a graded free response: refine the answer or ask a
    clarifying question; Pip re-grades with the whole exchange in view."""
    return await tutor_svc.refine_check(db, world, player,
                                        body.question_id, body.answer)


async def _seals(db, world, player) -> list[dict]:
    rows = (
        await db.scalars(
            select(MasteryEstimate).where(MasteryEstimate.world_id == world.id,
                                          MasteryEstimate.player_id == player.id)
        )
    ).all()
    by_lo = {m.lo_id: m for m in rows}
    sources = await evidence_svc.sources_by_lo(db, world, player)
    out = []
    for lo in LEARNING_OBJECTIVES.values():
        if lo.week > world.current_week:
            continue
        m = by_lo.get(lo.id)
        attempts = m.attempts if m else 0
        band = evidence_svc.band_of(m.score if m else None, attempts)
        src = sources.get(lo.id) or {"counts": {"check": 0, "rush": 0, "forecast": 0},
                                     "recent": []}
        out.append({
            "lo_id": lo.id, "text": lo.text, "short": lo.short, "bloom": lo.bloom,
            "week": lo.week, "chapter": lo.chapter,
            "pct": round(m.score / 10) if m else None,
            "attempts": attempts,
            "band": band, "next_band": evidence_svc.next_band(band),
            "sources": src["counts"], "recent": src["recent"],
        })
    return out


@router.get("/worlds/{world_id}/tutor/mastery")
async def my_mastery(db: DB, world: WorldDep, player: CurrentPlayer):
    """One row per unlocked learning objective: the verbatim objective text, the
    plain `short` label, the percent and attempt count, the seal `band`
    (unseen | bronze | silver | gold), what counted (`sources` counts and the
    `recent` evidence) and the `week` it belongs to."""
    return await _seals(db, world, player)


@router.get("/worlds/{world_id}/tutor/ledger")
async def ledger(db: DB, world: WorldDep, player: CurrentPlayer):
    """The Ledger of Seals: the same rows as /tutor/mastery grouped by week,
    with a seal tally per week and overall."""
    rows = await _seals(db, world, player)
    weeks: dict[int, list[dict]] = {}
    for r in rows:
        weeks.setdefault(r["week"], []).append(r)

    def tally(items: list[dict]) -> dict:
        out = {"gold": 0, "silver": 0, "bronze": 0, "unseen": 0}
        for r in items:
            out[r["band"]] += 1
        return out

    return {
        "weeks": [{"week": w, "current": w == world.current_week, "seals": tally(items),
                   "objectives": items} for w, items in sorted(weeks.items())],
        "totals": tally(rows),
        "bands": {"bronze": f"under {evidence_svc.BRONZE_BELOW}%",
                  "silver": f"{evidence_svc.BRONZE_BELOW}% and up",
                  "gold": f"{evidence_svc.GOLD_AT}% and up with at least "
                          f"{evidence_svc.GOLD_MIN_EVIDENCE} pieces of evidence"},
    }
