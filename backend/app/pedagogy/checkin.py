"""Students worth a word this week: who, and why in one line.

One list, used by the Monday Brief ("Check in with"), the console's "This
week" card and the Feed's disengagement card, so the three never disagree. A
student is listed for something the instructor can act on, each with a number
behind it:

  * no activity for INACTIVE_DAYS or more world days;
  * played on fewer than LOW_ATTENDANCE of the days the world has been open
    (the gradebook's "days active": a student who turns up every other day
    is never "inactive for three days", and used to be missed altogether);
  * a grade GRADE_GAP points or more under the class median;
  * no Shop Rush in RUSH_GAP_DAYS while the class is running them;
  * mastery well under the class (LOW_MASTERY, or MASTERY_GAP points under the
    class average), with the weakest taught objective named;
  * the last WRONG_RUN tutor checks all wrong.

Read-only. Enrolled students only (no NPCs, no demo visitors). Names are the
merchant names the instructor sees everywhere else; emails ride along for the
console's "email a nudge" link and never go to a student-facing screen.
"""
from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import CheckAttempt, MasteryEstimate, Player, RushSession, User, World
from .bank import LEARNING_OBJECTIVES

INACTIVE_DAYS = 3         # world days without any action
LOW_ATTENDANCE = 0.75     # share of open days with any activity, below which it is said
ATTENDANCE_MIN_DAYS = 5   # ...once the world has been open this many days
GRADE_GAP = 10            # points under the class median grade
FEW_RUSH_QUESTIONS = 2    # this few Shop Rush answers is worth a clause
RUSH_GAP_DAYS = 5
LOW_MASTERY = 60          # percent, across the objectives the student has been assessed on
MASTERY_GAP = 15          # points under the class average
WEAK_OBJECTIVE = 40       # an objective under this is named
WRONG_RUN = 3
BRIEF_NAMES = 3           # how many the sixty-second version names


def _join(parts: list[str]) -> str:
    return "; ".join(parts)


async def check_in_list(db: AsyncSession, world: World) -> list[dict]:
    """[{player_id, merchant, email, reasons, line, last_active_day,
    inactive_days, mastery_pct, weakest}], most pressing first."""
    from ..services.profile import plain_name    # late: services import pedagogy

    today = int(world.world_day)
    players = (await db.scalars(
        select(Player).where(Player.world_id == world.id, ~Player.is_npc,
                             ~Player.is_visitor))).all()
    if not players:
        return []
    ids = [p.id for p in players]
    taught = {lo.id for lo in LEARNING_OBJECTIVES.values() if lo.week <= world.current_week}

    mastery: dict = {}
    for pid, lo_id, score, attempts in (await db.execute(
            select(MasteryEstimate.player_id, MasteryEstimate.lo_id, MasteryEstimate.score,
                   MasteryEstimate.attempts)
            .where(MasteryEstimate.world_id == world.id,
                   MasteryEstimate.player_id.in_(ids)))).all():
        if lo_id in taught:
            mastery.setdefault(pid, {})[lo_id] = (int(score or 0) / 10.0, int(attempts or 0))
    avgs = {pid: sum(v[0] for v in los.values()) / len(los) for pid, los in mastery.items() if los}
    class_avg = sum(avgs.values()) / len(avgs) if avgs else None

    last_rush = dict((await db.execute(
        select(RushSession.player_id, func.max(RushSession.world_day))
        .where(RushSession.world_id == world.id, RushSession.player_id.in_(ids),
               RushSession.status == "finished")
        .group_by(RushSession.player_id))).all())
    recent_rushers = sum(1 for d in last_rush.values() if d is not None
                         and today - int(d) < RUSH_GAP_DAYS)
    class_rushes = recent_rushers * 2 >= len(players)     # most of the class is at it

    wrong_run: dict = {}
    rows = (await db.execute(
        select(CheckAttempt.player_id, CheckAttempt.correct)
        .where(CheckAttempt.world_id == world.id, CheckAttempt.player_id.in_(ids),
               CheckAttempt.world_day >= today - 7)
        .order_by(CheckAttempt.player_id, CheckAttempt.created_at.desc(),
                  CheckAttempt.id.desc()))).all()
    seen: dict = {}
    for pid, correct in rows:
        got = seen.setdefault(pid, [])
        if len(got) < WRONG_RUN:
            got.append(bool(correct))
    for pid, got in seen.items():
        if len(got) >= WRONG_RUN and not any(got):
            wrong_run[pid] = WRONG_RUN

    emails = dict((await db.execute(
        select(Player.id, User.email).join(User, User.id == Player.user_id)
        .where(Player.id.in_(ids)))).all())

    # The gradebook's own rows: days active, the graded mastery (an objective
    # with no evidence counts 0) and the grade. The same figures the Gradebook
    # tab prints, so a reason here can be checked there.
    from .grades import gradebook

    book = {r["player_id"]: r for r in await gradebook(db, world)}
    grades = sorted(r["grade"] for r in book.values())
    median = (grades[len(grades) // 2] if len(grades) % 2
              else (grades[len(grades) // 2 - 1] + grades[len(grades) // 2]) / 2) if grades else None
    graded = [r["mastery"] for r in book.values()]
    class_graded = sum(graded) / len(graded) if graded else None

    out = []
    for p in players:
        reasons: list[str] = []
        weight = 0.0
        row = book.get(str(p.id)) or {}
        idle = today - int(p.last_active_day or 0)
        if today >= INACTIVE_DAYS and idle >= INACTIVE_DAYS:
            reasons.append(f"no activity since day {int(p.last_active_day or 0)} "
                           f"({idle} days)")
            weight += 30 + idle
        days_open, days_active = int(row.get("days_open") or 0), int(row.get("days_active") or 0)
        rush_answers = int((row.get("evidence") or {}).get("rush") or 0)
        if days_open >= ATTENDANCE_MIN_DAYS and days_active < LOW_ATTENDANCE * days_open:
            text = f"played {days_active} of {days_open} days"
            if rush_answers <= FEW_RUSH_QUESTIONS:
                text += (f" and answered {rush_answers} Shop Rush "
                         f"question{'s' if rush_answers != 1 else ''}")
            reasons.append(text)
            weight += 20 + 40 * (LOW_ATTENDANCE - days_active / days_open)
        if median is not None and len(grades) >= 4 and row \
                and (median - row["grade"]) * 100 >= GRADE_GAP:
            reasons.append(f"grade {row['grade'] * 100:.0f}% (class median {median * 100:.0f}%)")
            weight += 10 + (median - row["grade"]) * 100
        if idle >= INACTIVE_DAYS and today >= INACTIVE_DAYS:
            pass                       # already said, and a rush gap is implied
        elif class_rushes and today >= RUSH_GAP_DAYS:
            last = last_rush.get(p.id)
            if last is None or today - int(last) >= RUSH_GAP_DAYS:
                reasons.append("no Shop Rush in "
                               + (f"{today - int(last)} days" if last is not None
                                  else "the term so far"))
                weight += 12
        weakest = None
        pct = avgs.get(p.id)
        if world.current_week >= 2 and pct is not None and class_avg is not None:
            los = mastery.get(p.id, {})
            lo_id, (low, _n) = min(los.items(), key=lambda kv: (kv[1][0], kv[0]))
            if low < WEAK_OBJECTIVE:
                lo = LEARNING_OBJECTIVES.get(lo_id)
                weakest = {"lo": lo_id, "short": lo.short if lo else lo_id, "pct": round(low)}
            if pct < LOW_MASTERY or class_avg - pct >= MASTERY_GAP:
                # Both figures, each named, so they never read as a clash: the
                # average over what has been assessed (the heatmap row), and the
                # Gradebook's graded mastery, where a blank objective counts 0.
                text = f"mastery {pct:.0f}% on what is assessed (class {class_avg:.0f}%)"
                if row and round(row["mastery"] * 100) != round(pct):
                    text += f", {row['mastery'] * 100:.0f}% graded with blanks as 0"
                if weakest:
                    text += f", {weakest['short'].lower()} {weakest['pct']}%"
                reasons.append(text)
                weight += 10 + max(0.0, class_avg - pct)
        elif world.current_week >= 2 and pct is None and class_avg is not None:
            reasons.append(f"no mastery evidence yet (class {class_avg:.0f}%)")
            weight += 10 + class_avg / 4
        if p.id in wrong_run:
            reasons.append(f"last {WRONG_RUN} tutor checks wrong")
            weight += 8
        if not reasons:
            continue
        name = plain_name(p.merchant_name)
        out.append({
            "player_id": str(p.id), "merchant": name, "email": emails.get(p.id) or "",
            "reasons": reasons, "line": f"{name}: {_join(reasons)}",
            "last_active_day": int(p.last_active_day or 0), "inactive_days": max(0, idle),
            # `mastery_pct` is over the objectives assessed (the heatmap row);
            # `mastery_graded_pct` is the Gradebook's (a blank objective counts 0).
            "mastery_pct": round(pct) if pct is not None else None,
            "mastery_graded_pct": round(row["mastery"] * 100) if row else None,
            "grade_pct": round(row["grade"] * 100) if row else None,
            "days_active": days_active, "days_open": days_open,
            "weakest": weakest, "weight": round(weight, 1),
        })
    out.sort(key=lambda r: (-r["weight"], r["merchant"].lower(), r["player_id"]))
    return out


def nudge_email(course_title: str, row: dict) -> dict:
    """A short, professional note the instructor can send as it stands. It
    names what the instructor can see and asks nothing of the student's
    grade; subject and body are plain text for a mailto link."""
    first = (row.get("merchant") or "there").split()[0]
    idle = int(row.get("inactive_days") or 0)
    if idle >= INACTIVE_DAYS:
        why = (f"I noticed your shop in Agora has been quiet since day "
               f"{row.get('last_active_day')}.")
    elif any(str(r).startswith("played ") for r in row.get("reasons") or []):
        why = (f"I noticed you have been in Agora on {row.get('days_active')} of the "
               f"{row.get('days_open')} days so far.")
    elif any(str(r).startswith("no Shop Rush") for r in row.get("reasons") or []):
        why = ("I noticed your shop in Agora has not opened for a Shop Rush in a while, "
               "and the rush is where most of the week's practice happens.")
    elif row.get("weakest") and any("mastery" in str(r) for r in row.get("reasons") or []):
        why = (f"I was looking over the class's work in Agora and thought "
               f"{row['weakest']['short'].lower()} might be worth going over together.")
    else:
        why = "I was looking over the class's work in Agora and wanted to check in."
    body = (f"Hi {first},\n\n{why} Is anything getting in the way? A few minutes a day is "
            "enough to stay with the class, and I am glad to help with the economics or "
            "the game itself. My office hours are open to you, or reply here.\n\n"
            "Best wishes")
    return {"subject": f"{course_title}: checking in", "body": body}
