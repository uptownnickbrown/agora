"""Gradebook: participation + mastery, instructor-weighted, CSV export.

Wealth is deliberately NOT a grade input (spec principle #6). The grade model
keys on user identity + score breakdown so LTI 1.3 can map onto it later.
"""
from __future__ import annotations

import csv
import io

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import EconEvent, MasteryEstimate, Player, PlayerDayStat, User, World
from .bank import LEARNING_OBJECTIVES, QUESTIONS
from .evidence import SOURCE_LABELS

# Where mastery evidence comes from, in the order the instructor screens list
# it: a tutor check or Study practice item, the question after a Shop Rush,
# and Call It (the daily forecast: the call, the reason and the "because").
EVIDENCE_SOURCES = ("check", "rush", "forecast")
EVIDENCE_NAMES = {"check": "Tutor checks and practice",
                  "rush": "Shop Rush questions",
                  "forecast": "Call It forecasts"}


def _no_evidence() -> dict[str, int]:
    return {k: 0 for k in EVIDENCE_SOURCES}


async def class_evidence(db: AsyncSession, world: World, day_lo: int | None = None,
                         day_hi: int | None = None) -> dict:
    """How much evidence the enrolled class has produced, by source: in total,
    per objective and per student. One read of the evidence log
    (`evidence_recorded`, written by pedagogy/evidence.record_evidence).
    A forecast writes up to three records for one call (reason, outcome,
    because); they are counted as records, which is what moved the estimate."""
    where = [EconEvent.world_id == world.id, EconEvent.kind == "evidence_recorded",
             *_roster_filter()]
    if day_lo is not None:
        where.append(EconEvent.world_day >= day_lo)
    if day_hi is not None:
        where.append(EconEvent.world_day <= day_hi)
    rows = (await db.execute(
        select(EconEvent.actor_player_id, EconEvent.payload)
        .join(Player, Player.id == EconEvent.actor_player_id).where(*where))).all()
    total = _no_evidence()
    by_lo: dict[str, dict[str, int]] = {}
    by_player: dict[str, dict[str, int]] = {}
    for pid, payload in rows:
        payload = payload or {}
        label = SOURCE_LABELS.get(payload.get("source"), "check")
        total[label] += 1
        lo_id = payload.get("lo_id")
        if lo_id:
            by_lo.setdefault(lo_id, _no_evidence())[label] += 1
        by_player.setdefault(str(pid), _no_evidence())[label] += 1
    return {"total": total, "by_lo": by_lo, "by_player": by_player}

PARTICIPATION_TARGET_PER_DAY = 6  # points/day that earn full participation credit


def _roster_filter():
    """Instructor views show enrolled students only — no NPCs, and no demo
    drop-in visitors (they'd pile up as ghost rows in a shared demo world)."""
    return (~Player.is_npc, ~Player.is_visitor)


async def gradebook(db: AsyncSession, world: World) -> list[dict]:
    players = (
        await db.scalars(select(Player).where(Player.world_id == world.id,
                                              *_roster_filter()))
    ).all()
    weights = (world.config or {}).get("grade_weights", {"participation": 0.5, "mastery": 0.5})
    days_elapsed = max(1, world.world_day)
    evidence = (await class_evidence(db, world))["by_player"]
    rows = []
    for p in players:
        part_points = await db.scalar(
            select(func.coalesce(func.sum(PlayerDayStat.participation), 0)).where(
                PlayerDayStat.world_id == world.id, PlayerDayStat.player_id == p.id)
        )
        participation = min(1.0, part_points / (PARTICIPATION_TARGET_PER_DAY * days_elapsed))
        mastery_rows = (
            await db.scalars(
                select(MasteryEstimate).where(MasteryEstimate.world_id == world.id,
                                              MasteryEstimate.player_id == p.id)
            )
        ).all()
        relevant = [lo for lo in LEARNING_OBJECTIVES.values()
                    if lo.week <= world.current_week]
        by_lo = {m.lo_id: m.score / 1000 for m in mastery_rows}
        mastery = (sum(by_lo.get(lo.id, 0.0) for lo in relevant) / len(relevant)) if relevant else 0.0
        total = weights.get("participation", 0.5) * participation + \
            weights.get("mastery", 0.5) * mastery
        user = await db.get(User, p.user_id) if p.user_id else None
        rows.append({
            # The join key for anything that pairs a row with a player (the
            # Monday Brief does). Never join on `merchant`: two students can
            # share a display name. Not a CSV column (the export is pinned).
            "player_id": str(p.id),
            "email": user.email if user else "",
            "merchant": p.merchant_name,
            "participation": round(participation, 3),
            "mastery": round(mastery, 3),
            "grade": round(total, 3),
            "los_assessed": len([lo for lo in relevant if lo.id in by_lo]),
            "los_total": len(relevant),
            # Pieces of mastery evidence behind the mastery figure, by source
            # (not CSV columns either).
            "evidence": evidence.get(str(p.id), _no_evidence()),
        })
    rows.sort(key=lambda r: r["merchant"].lower())
    return rows


def _csv_safe(value):
    """Defuse spreadsheet formula injection: a cell a user controls (a student's
    display name) that starts with = + - @ or a control char is treated as a
    formula by Excel/Sheets on open. Prefix such cells with a single quote so
    they render as literal text. Non-strings pass through untouched."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


async def gradebook_csv(db: AsyncSession, world: World) -> str:
    rows = await gradebook(db, world)
    fields = ["email", "merchant", "participation", "mastery", "grade",
              "los_assessed", "los_total"]
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=fields)
    writer.writeheader()
    for row in rows:
        writer.writerow({k: _csv_safe(row[k]) for k in fields})
    return buf.getvalue()


async def mastery_heatmap(db: AsyncSession, world: World) -> dict:
    """LO × student grid for the instructor dashboard, with per-objective
    class aggregates and sample assessment items for the drill-down panel."""
    players = (
        await db.scalars(select(Player).where(Player.world_id == world.id,
                                              *_roster_filter())
                         .order_by(Player.merchant_name))
    ).all()
    relevant = [lo for lo in LEARNING_OBJECTIVES.values() if lo.week <= world.current_week]
    evidence = await class_evidence(db, world)
    grid = []
    for p in players:
        rows = (
            await db.scalars(
                select(MasteryEstimate).where(MasteryEstimate.world_id == world.id,
                                              MasteryEstimate.player_id == p.id)
            )
        ).all()
        by_lo = {m.lo_id: m.score for m in rows}
        scores = {lo.id: by_lo.get(lo.id) for lo in relevant}
        assessed = [s for s in scores.values() if s is not None]
        grid.append({
            "player_id": str(p.id),
            "merchant": p.merchant_name,
            "scores": scores,
            "avg": round(sum(assessed) / len(assessed) / 10) if assessed else None,
            "assessed": len(assessed),
        })

    los = []
    for lo in relevant:
        cells = [s["scores"][lo.id] for s in grid if s["scores"][lo.id] is not None]
        items = [q for q in QUESTIONS.values() if lo.id in q.los]
        los.append({
            "id": lo.id, "text": lo.text, "short": lo.short,
            "bloom": lo.bloom, "week": lo.week,
            "class_avg": round(sum(cells) / len(cells) / 10) if cells else None,
            "assessed": len(cells),
            "item_count": len(items),
            "sample_items": [q.prompt for q in items
                             if q.kind == "mcq"][:2],
            # Where this column's evidence came from: {check, rush, forecast}.
            "evidence": evidence["by_lo"].get(lo.id, _no_evidence()),
        })
    all_cells = [c for s in grid for c in s["scores"].values() if c is not None]
    return {
        "los": los,
        "students": grid,
        "class_avg": round(sum(all_cells) / len(all_cells) / 10) if all_cells else None,
        "evidence": evidence["total"],
        "evidence_names": EVIDENCE_NAMES,
    }
