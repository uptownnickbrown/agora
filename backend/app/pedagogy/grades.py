"""Gradebook: participation + mastery, instructor-weighted, CSV export.

Wealth is deliberately NOT a grade input (spec principle #6). The grade model
keys on user identity + score breakdown so LTI 1.3 can map onto it later.
"""
from __future__ import annotations

import csv
import io

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import (
    Course,
    EconEvent,
    MasteryEstimate,
    Player,
    PlayerDayStat,
    Section,
    User,
    World,
)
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

PARTICIPATION_TARGET_PER_DAY = 6  # points in a day that earn that day's full credit
# Full participation is this many full days of play in every seven the world
# was open: a student may miss two days a week and lose nothing. (The old rule
# pooled points across the term, so one busy day paid for a silent week and 11
# of 12 seeded students sat at 100%.)
PARTICIPATION_DAYS_PER_WEEK = 5
DEFAULT_WEIGHTS = {"participation": 0.5, "mastery": 0.5}


def grade_settings(world: World) -> dict:
    """What the grade is made of, for the console: the two weights (they sum
    to 1) and the participation rule in plain words."""
    cfg = world.config or {}
    raw = cfg.get("grade_weights") or DEFAULT_WEIGHTS
    try:
        part = max(0.0, float(raw.get("participation", 0.5)))
        mast = max(0.0, float(raw.get("mastery", 0.5)))
    except (TypeError, ValueError):
        part, mast = 0.5, 0.5
    total = part + mast
    if total <= 0:
        part, mast, total = 0.5, 0.5, 1.0
    try:
        days = int(cfg.get("participation_days_per_week") or PARTICIPATION_DAYS_PER_WEEK)
    except (TypeError, ValueError):
        days = PARTICIPATION_DAYS_PER_WEEK
    days = max(1, min(7, days))
    return {
        "weights": {"participation": round(part / total, 4), "mastery": round(mast / total, 4)},
        "participation": {
            "days_per_week": days, "points_per_day": PARTICIPATION_TARGET_PER_DAY,
            "rule": (f"A day counts in full once a student has done {PARTICIPATION_TARGET_PER_DAY} "
                     "things that day (trading, gathering, crafting, a rush, a forecast call, a tutor check), and "
                     f"in part for fewer. {days} full day{'s' if days != 1 else ''} in every "
                     "seven the world has been open is 100%."),
        },
        "mastery_rule": ("The average of the student's mastery estimates across the "
                         "objectives taught so far; an objective with no evidence counts as 0."),
    }


def participation_share(day_points: list[int], days_per_week: int) -> float:
    """Participation from one student's points per closed day."""
    if not day_points:
        return 0.0
    credit = sum(min(1.0, max(0, int(p)) / PARTICIPATION_TARGET_PER_DAY) for p in day_points)
    expected = max(1.0, len(day_points) * days_per_week / 7.0)
    return min(1.0, credit / expected)


def _roster_filter():
    """Instructor views show enrolled students only — no NPCs, and no demo
    drop-in visitors (they'd pile up as ghost rows in a shared demo world)."""
    return (~Player.is_npc, ~Player.is_visitor)


def class_mastery_pct(masteries: list[float]) -> int | None:
    """THE class mastery figure, in whole percent: the mean of the students'
    graded mastery (each a 0..1 share, rounded to three places as the
    Gradebook rounds it). The Dashboard, the Monday Brief and the heatmap all
    print this one number (they said 73%, 73% and 72%). Pure."""
    vals = [round(float(m), 3) for m in masteries if m is not None]
    return round(100 * sum(vals) / len(vals)) if vals else None


async def gradebook(db: AsyncSession, world: World) -> list[dict]:
    players = (
        await db.scalars(select(Player).where(Player.world_id == world.id,
                                              *_roster_filter()))
    ).all()
    settings = grade_settings(world)
    weights = settings["weights"]
    days_per_week = settings["participation"]["days_per_week"]
    evidence = (await class_evidence(db, world))["by_player"]
    # One row per student per closed day since they joined (stats.record_day_stats).
    by_day: dict = {}
    for pid, pts in (await db.execute(
            select(PlayerDayStat.player_id, PlayerDayStat.participation)
            .where(PlayerDayStat.world_id == world.id))).all():
        by_day.setdefault(pid, []).append(int(pts or 0))
    rows = []
    for p in players:
        days = by_day.get(p.id, [])
        participation = participation_share(days, days_per_week)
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
            "days_active": sum(1 for d in days if d > 0),
            "days_open": len(days),
            "last_active_day": int(p.last_active_day or 0),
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


def _pct(x: float) -> float:
    return round(float(x) * 100, 1)


CSV_FIELDS = ["student", "email", "login_id", "section", "participation_pct", "mastery_pct",
              "grade_pct", "days_active", "days_open", "objectives_assessed",
              "objectives_total"]
CANVAS_FIELDS = ["Student", "ID", "SIS User ID", "SIS Login ID", "Section",
                 "Agora grade", "Agora participation", "Agora mastery"]


async def _section_name(db: AsyncSession, world: World) -> str:
    section = await db.get(Section, world.section_id) if world.section_id else None
    if section is None:
        return ""
    course = await db.get(Course, section.course_id) if section.course_id else None
    return " ".join(x for x in ((course.title if course else ""), section.name) if x)


async def gradebook_csv(db: AsyncSession, world: World, fmt: str = "standard") -> str:
    """The gradebook as CSV, in percent (0 to 100).

    "standard": one row per student keyed on email, with the login id (the
    part of the address before the @, which is the campus login at most
    institutions) and the section.
    "canvas": the layout Canvas's gradebook import reads: Student, ID, SIS User
    ID, SIS Login ID, Section, then one column per assignment, with the
    "Points Possible" row. Rows match on SIS Login ID."""
    rows = await gradebook(db, world)
    section = await _section_name(db, world)
    buf = io.StringIO()
    if fmt == "canvas":
        writer = csv.writer(buf)
        writer.writerow(CANVAS_FIELDS)
        writer.writerow(["Points Possible", "", "", "", "", 100, 100, 100])
        for row in rows:
            login = row["email"].split("@")[0] if row["email"] else ""
            writer.writerow([_csv_safe(row["merchant"]), "", "", _csv_safe(login),
                             _csv_safe(section), _pct(row["grade"]),
                             _pct(row["participation"]), _pct(row["mastery"])])
        return buf.getvalue()
    writer = csv.DictWriter(buf, fieldnames=CSV_FIELDS)
    writer.writeheader()
    for row in rows:
        writer.writerow({
            "student": _csv_safe(row["merchant"]), "email": _csv_safe(row["email"]),
            "login_id": _csv_safe(row["email"].split("@")[0] if row["email"] else ""),
            "section": _csv_safe(section),
            "participation_pct": _pct(row["participation"]),
            "mastery_pct": _pct(row["mastery"]), "grade_pct": _pct(row["grade"]),
            "days_active": row["days_active"], "days_open": row["days_open"],
            "objectives_assessed": row["los_assessed"], "objectives_total": row["los_total"]})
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
            # Two averages, each under its own name. `avg` is over the
            # objectives this student has been assessed on; `graded` is the
            # Gradebook's mastery, where an objective with no evidence counts
            # 0 (a student assessed on half the objectives at 70% is graded 35%).
            "avg": round(sum(assessed) / len(assessed) / 10) if assessed else None,
            "graded": (round(sum(assessed) / len(relevant) / 10) if relevant else None),
            "_graded_share": (sum(assessed) / len(relevant) / 1000 if relevant else None),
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
    graded = [s.pop("_graded_share") for s in grid]
    graded = [g for g in graded if g is not None]
    return {
        "los": los,
        "students": grid,
        "class_avg": round(sum(all_cells) / len(all_cells) / 10) if all_cells else None,
        # The class's graded mastery (the Gradebook column's average).
        "class_graded": class_mastery_pct(graded),
        "objectives": len(relevant),
        "evidence": evidence["total"],
        "evidence_names": EVIDENCE_NAMES,
    }
