"""Instructor god mode: dashboard, feed, interventions, pacing, gradebook,
playbook, world lifecycle. Everything diegetic faces students; this is the
backstage door.
"""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Response
from pydantic import BaseModel, Field
from sqlalchemy import select

from .. import template as T
from ..deps import DB, CurrentUser, Instructor, WorldDep
from ..models import (
    DetectedMoment,
    Intervention,
    Player,
    PriceSnapshot,
    WorldDayStat,
)
from ..pedagogy.grades import (
    grade_settings,
    gradebook,
    gradebook_csv,
    mastery_heatmap,
)
from ..pedagogy.playbook import build_playbook
from ..services import interventions as int_svc
from ..services import roster as roster_svc
from ..services import worlds as worlds_svc
from ..services.close import run_daily_close
from ..services.common import GameError
from ..services.npc import refresh_npc_orders

router = APIRouter(prefix="", tags=["instructor"])


class CreateWorldIn(BaseModel):
    course_title: str
    section_name: str
    expected_students: int = 30
    pacing: str = "manual"  # manual | calendar


@router.post("/instructor/worlds")
async def create_world(body: CreateWorldIn, db: DB, user: CurrentUser):
    world = await worlds_svc.create_world(
        db, user, body.course_title, body.section_name,
        {"expected_students": body.expected_students, "pacing": body.pacing},
    )
    user.is_instructor = True
    await refresh_npc_orders(db, world)  # markets alive before the first student
    # Numbers round: day 0 opens with the Market's numbers stored, as every
    # later day does at the close, so Pip's one tag is fixed from the first
    # morning (shops.day_tag).
    from ..services.shops import store_day_open

    await store_day_open(db, world)
    return {"world_id": str(world.id), "join_code": world.join_code}


@router.get("/worlds/{world_id}/instructor/dashboard")
async def dashboard(db: DB, world: WorldDep, instructor: Instructor):
    players = (
        await db.scalars(
            select(Player).where(Player.world_id == world.id, ~Player.is_npc,
                                 ~Player.is_visitor)
            .order_by(Player.coins.desc())
        )
    ).all()
    day_stats = (
        await db.scalars(
            select(WorldDayStat).where(WorldDayStat.world_id == world.id)
            .order_by(WorldDayStat.world_day)
        )
    ).all()
    # One price of record: each day's `close` is its day price, the figure the
    # students' board, the Crier and Call It print (services/prices).
    from ..services import prices as prices_svc

    charts = await prices_svc.charts(db, world)
    # A ceiling in force: a day whose price of record is over it was traded
    # before the decree took hold (a lesson started mid-day, or the close that
    # decreed it). The point keeps its day price and says so, and the chart's
    # header prints the ceiling, the price actually in force tonight.
    ceilings = (world.market_rules or {}).get("ceilings") or {}
    decrees = (await db.execute(
        select(Intervention.world_day, Intervention.params).where(
            Intervention.world_id == world.id, Intervention.kind == "price_ceiling",
            Intervention.world_day <= world.world_day))).all() if ceilings else []
    for good, cap in ceilings.items():
        decreed = max((int(d) for d, params in decrees if (params or {}).get("good") == good),
                      default=None)
        for p in charts.get(good) or []:
            if isinstance(cap, int) and decreed is not None and p["day"] >= decreed \
                    and p["close"] is not None and p["close"] > cap:
                p["ceiling"], p["before_decree"] = cap, True
    return {
        "world": {"id": str(world.id), "week": world.current_week, "day": world.world_day,
                  "state": world.state, "join_code": world.join_code,
                  "market_rules": world.market_rules,
                  # {"closed": bool, "quota": int}: the fishery's rules in force
                  "fishing_rules": world.fishing_rules or {}, "smog": world.smog,
                  "fish_stock": world.fish_stock,
                  "pacing": (world.config or {}).get("pacing"),
                  "demo": bool((world.config or {}).get("is_demo")),
                  "roster_mode": roster_svc.roster_of(world)["mode"]},
        "roster": [{"merchant": p.merchant_name, "coins": p.coins,
                    "last_active_day": p.last_active_day,
                    "player_id": str(p.id)} for p in players],
        # `gini` is the coefficient itself (0 = everyone holds the same, 1 = one
        # merchant holds it all), two decimals; `gini_bp` is the stored integer.
        "vitals": [{"day": d.world_day, "gini_bp": d.gini_bp,
                    "gini": round((d.gini_bp or 0) / 10000.0, 2), "volume": d.total_volume,
                    "active": d.active_players, "smog": d.smog,
                    "fish_stock": d.fish_stock} for d in day_stats],
        "charts": charts,
    }


@router.get("/worlds/{world_id}/instructor/this-week")
async def this_week(db: DB, world: WorldDep, instructor: Instructor):
    """The dashboard's "This week" card: what is worth the instructor's time,
    with rough minutes and where to go for each (pedagogy/thisweek)."""
    from ..pedagogy.thisweek import this_week as build

    return await build(db, world)


DISENGAGED_AFTER_DAYS = 5      # services/detectors._engagement


async def _moment_view(db, world, m: DetectedMoment, roster: dict, course_title: str) -> dict:
    out = {"id": str(m.id), "day": m.world_day, "kind": m.kind, "severity": m.severity,
           "summary": m.summary, "payload": m.payload,
           "handled": bool((m.payload or {}).get("handled")), "resolved": False}
    if m.kind != "disengagement":
        return out
    # An alert about people goes stale: show where each named student stands
    # TODAY, and call the alert resolved once all of them are back.
    from ..pedagogy.checkin import nudge_email

    named = (m.payload or {}).get("players")
    if named:
        ids = {str(x.get("player_id")) for x in named}
        students = [roster[i] for i in ids if i in roster]
    else:       # an alert stored before names were kept: whoever is inactive now
        students = [r for r in roster.values()
                    if world.world_day - r["last_active_day"] >= DISENGAGED_AFTER_DAYS]
    rows = []
    for r in sorted(students, key=lambda r: (r["last_active_day"], r["merchant"])):
        idle = world.world_day - r["last_active_day"]
        row = {**r, "inactive_days": idle, "back": idle < DISENGAGED_AFTER_DAYS}
        row["nudge"] = nudge_email(course_title, row)
        rows.append(row)
    out["students"] = rows
    out["resolved"] = not any(not r["back"] for r in rows)
    return out


@router.get("/worlds/{world_id}/instructor/feed")
async def feed(db: DB, world: WorldDep, instructor: Instructor, limit: int = 50):
    from ..models import Course, Section, User

    moments = (
        await db.scalars(
            select(DetectedMoment).where(DetectedMoment.world_id == world.id)
            .order_by(DetectedMoment.created_at.desc()).limit(min(limit, 200))
        )
    ).all()
    history = (
        await db.scalars(
            select(Intervention).where(Intervention.world_id == world.id)
            .order_by(Intervention.created_at.desc()).limit(20)
        )
    ).all()
    roster = {
        str(p.id): {"player_id": str(p.id), "merchant": p.merchant_name,
                    "email": email or "", "last_active_day": int(p.last_active_day or 0)}
        for p, email in (await db.execute(
            select(Player, User.email).outerjoin(User, User.id == Player.user_id)
            .where(Player.world_id == world.id, ~Player.is_npc, ~Player.is_visitor))).all()}
    section = await db.get(Section, world.section_id) if world.section_id else None
    course = await db.get(Course, section.course_id) if section is not None else None
    title = course.title if course is not None else "Your course"
    # Students worth a word this week (pedagogy/checkin: the list the brief
    # and the "This week" card use), each with a note ready to send.
    from ..pedagogy.checkin import check_in_list, nudge_email

    check_in = await check_in_list(db, world)
    for row in check_in:
        row["nudge"] = nudge_email(title, row)
    return {
        "check_in": check_in,
        "moments": [await _moment_view(db, world, m, roster, title) for m in moments],
        "interventions": [{"day": i.world_day, "kind": i.kind, "params": i.params,
                           "crier": i.crier_copy} for i in history],
        # Accounts whose trading looks like a second account feeding a first
        # (computed from the trade record on every read; nothing is stored).
        "suspected_alts": await roster_svc.suspected_alts(db, world),
        "roster_mode": roster_svc.roster_of(world)["mode"],
        "day": world.world_day,
    }


class HandledIn(BaseModel):
    handled: bool = True


@router.post("/worlds/{world_id}/instructor/moments/{moment_id}/handled")
async def moment_handled(moment_id: uuid.UUID, db: DB, world: WorldDep,
                         instructor: Instructor, body: HandledIn | None = None):
    """Mark a detected moment as dealt with (or undo it). For a disengagement
    alert every earlier alert of the same kind is marked too: they are the
    same students, flagged again each day."""
    m = await db.get(DetectedMoment, moment_id)
    if m is None or m.world_id != world.id:
        raise GameError("That alert is not in this world.")
    flag = True if body is None else bool(body.handled)
    rows = [m]
    if m.kind == "disengagement":
        rows = list((await db.scalars(select(DetectedMoment).where(
            DetectedMoment.world_id == world.id, DetectedMoment.kind == m.kind,
            DetectedMoment.world_day <= m.world_day))).all())
    for row in rows:
        row.payload = {**(row.payload or {}), "handled": flag,
                       "handled_day": world.world_day if flag else None}
    return {"handled": flag, "count": len(rows)}


@router.get("/worlds/{world_id}/instructor/interventions")
async def catalog(db: DB, world: WorldDep, instructor: Instructor):
    from ..models import Player

    roster = (
        await db.scalars(
            select(Player).where(Player.world_id == world.id, ~Player.is_npc,
                                 ~Player.is_visitor)
        )
    ).all()
    from ..services.stats import price_table

    prices = await price_table(db, world)
    return {
        "catalog": int_svc.CATALOG,
        # `anchor` is the price a good usually clears at and `last_close` the
        # latest official close: the form's price, tax and subsidy fields
        # start from these instead of one number for every good.
        "goods": [{"id": g.id, "name": g.name, "unlock_week": g.unlock_week,
                   "anchor": g.anchor, "last_close": int(prices.get(g.id, g.anchor))}
                  for g in T.GOODS.values()],
        "day": world.world_day, "week": world.current_week,
        "roster": [{"player_id": str(p.id), "merchant": p.merchant_name}
                   for p in roster],
    }


class InterventionIn(BaseModel):
    kind: str
    params: dict = {}
    schedule_day: int | None = None
    headline: str | None = None


@router.post("/worlds/{world_id}/instructor/interventions/preview")
async def preview(body: InterventionIn, db: DB, world: WorldDep, instructor: Instructor):
    """What the intervention would do in this world, in a sentence or two
    (read-only; an intervention that would be refused says why)."""
    return {"preview": await int_svc.preview(body.kind, body.params, db, world)}


@router.post("/worlds/{world_id}/instructor/interventions")
async def execute(body: InterventionIn, db: DB, world: WorldDep, instructor: Instructor):
    if body.schedule_day is not None:
        await int_svc.schedule(db, world, body.kind, body.params, body.schedule_day)
        return {"scheduled": True, "day": body.schedule_day}
    return await int_svc.execute(db, world, body.kind, body.params, body.headline)


# -- lessons: several related interventions behind one click ---------------------

@router.get("/worlds/{world_id}/instructor/lessons")
async def lessons(db: DB, world: WorldDep, instructor: Instructor,
                  start_day: int | None = None, swap: str | None = None):
    """Every lesson with its preview: the exact steps, days and prices one
    click would produce in this world today (or from `start_day`). `swap` is
    "lesson_id:good" to preview a lesson on another good (offered when
    something already in force would confound it on its usual one)."""
    goods = {}
    if swap and ":" in swap:
        lesson_id, good = swap.split(":", 1)
        goods[lesson_id.strip()] = good.strip()
    return {"day": world.world_day, "week": world.current_week,
            "lessons": await int_svc.lessons_view(db, world, start_day, goods=goods)}


class LessonIn(BaseModel):
    lesson_id: str
    start_day: int | None = None      # default: today (first step runs now)
    good: str | None = None           # run it on this good instead (see `alternatives`)


@router.post("/worlds/{world_id}/instructor/lessons")
async def run_lesson(body: LessonIn, db: DB, world: WorldDep, instructor: Instructor):
    return await int_svc.run_lesson(db, world, body.lesson_id, body.start_day,
                                    good=body.good)


# -- the class roster ---------------------------------------------------------------

class LessonStopIn(BaseModel):
    lesson_id: str


@router.post("/worlds/{world_id}/instructor/lessons/stop")
async def stop_lesson(body: LessonStopIn, db: DB, world: WorldDep, instructor: Instructor):
    """Stop a running lesson: its remaining steps are cancelled and what it
    put in force lifts at tonight's close."""
    return await int_svc.stop_lesson(db, world, body.lesson_id)


@router.get("/worlds/{world_id}/instructor/roster")
async def roster_get(db: DB, world: WorldDep, instructor: Instructor):
    return await roster_svc.view(db, world)


class RosterIn(BaseModel):
    mode: str | None = None                  # open | emails | codes
    add_emails: str | list[str] | None = None   # pasted text or a list
    import_text: str | None = Field(default=None, max_length=2_000_000)  # a roster file's text
    allow_empty: bool = False                # turn a roster on with nobody on it
    remove_emails: list[str] | None = None
    list_current: bool = False               # add everyone already in the class
    new_seats: int = 0                       # mint this many personal codes
    seat_label: str = ""
    revoke_seats: list[str] | None = None    # unclaimed codes only


@router.post("/worlds/{world_id}/instructor/roster")
async def roster_set(body: RosterIn, db: DB, world: WorldDep, instructor: Instructor):
    _not_in_demo(world)
    return await roster_svc.update(
        db, world, mode=body.mode, add_emails=body.add_emails,
        remove_emails=body.remove_emails, list_current=body.list_current,
        new_seats=body.new_seats, seat_label=body.seat_label,
        revoke_seats=body.revoke_seats, import_text=body.import_text,
        allow_empty=body.allow_empty)


def _not_in_demo(world) -> None:
    """Lifecycle controls are disabled in the shared demo world — visitors
    share its god mode, and one click must never end the demo for everyone.
    (Interventions stay enabled: they're the wow moment, and resets bound them.)"""
    if (world.config or {}).get("is_demo"):
        raise GameError("This is the shared demo world. It runs and resets "
                        "itself, so lifecycle controls are disabled here. "
                        "Interventions and lessons remain available.")


class AdvanceIn(BaseModel):
    # The week the button was looking at. Optional; when sent, a second click
    # of a double-click (which would otherwise skip a whole week) is refused.
    expected_week: int | None = None


@router.post("/worlds/{world_id}/instructor/advance-week")
async def advance(db: DB, world: WorldDep, instructor: Instructor,
                  body: AdvanceIn | None = None):
    _not_in_demo(world)
    # `world` was re-read under the exclusive gate (deps.require_instructor),
    # so this compares against the committed week.
    if body is not None and body.expected_week is not None \
            and body.expected_week != world.current_week:
        raise GameError(f"week {body.expected_week} has already been advanced: "
                        f"the world is in week {world.current_week} now")
    await worlds_svc.advance_week(db, world)
    return {"week": world.current_week}


class StateIn(BaseModel):
    state: str


@router.post("/worlds/{world_id}/instructor/state")
async def set_state(body: StateIn, db: DB, world: WorldDep, instructor: Instructor):
    _not_in_demo(world)
    await worlds_svc.set_state(db, world, body.state)
    return {"state": world.state}


class CloseIn(BaseModel):
    # The day the button was looking at. Optional; when sent, a second click
    # of a double-click (or a click that lost a race with the nightly job)
    # finds that day already closed and is refused instead of closing the
    # NEXT day too.
    expected_day: int | None = None


@router.post("/worlds/{world_id}/instructor/close-day")
async def close_day(db: DB, world: WorldDep, instructor: Instructor,
                    body: CloseIn | None = None):
    """Manual daily close (the worker runs this on schedule in production)."""
    _not_in_demo(world)
    # `world` was re-read under the exclusive gate (deps.require_instructor),
    # so this compares against the committed day: the two clicks serialize on
    # the gate and the second sees the first one's day.
    if body is not None and body.expected_day is not None \
            and body.expected_day != world.world_day:
        raise GameError(f"day {body.expected_day} is already closed: "
                        f"the world is on day {world.world_day} now")
    report = await run_daily_close(db, world)
    from ..bus import bus

    bus.publish(str(world.id), {"type": "day_closed", "day": report["world_day"]})
    return report


@router.get("/worlds/{world_id}/instructor/gradebook")
async def grades(db: DB, world: WorldDep, instructor: Instructor):
    return await gradebook(db, world)


@router.get("/worlds/{world_id}/instructor/gradebook.csv")
async def grades_csv(db: DB, world: WorldDep, instructor: Instructor,
                     format: str = "standard"):
    """The gradebook as a file, in percent. The console fetches this with its
    bearer token and saves the response (a plain link cannot carry the token,
    which is why the old "Export CSV" link landed on a raw auth error).
    `format=canvas` is the layout Canvas's gradebook import reads."""
    fmt = "canvas" if format == "canvas" else "standard"
    csv_text = await gradebook_csv(db, world, fmt)
    name = (f"agora-gradebook{'-canvas' if fmt == 'canvas' else ''}"
            f"-week{world.current_week}-day{world.world_day}.csv")
    return Response(
        content=csv_text, media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{name}"',
                 "Cache-Control": "no-store"})


@router.get("/worlds/{world_id}/instructor/heatmap")
async def heatmap(db: DB, world: WorldDep, instructor: Instructor):
    return await mastery_heatmap(db, world)


@router.get("/worlds/{world_id}/instructor/playbook")
async def playbook(db: DB, world: WorldDep, instructor: Instructor,
                   week: int | None = None):
    # Demo worlds serve the curated playbook for their marquee weeks: written
    # prose around this world's own figures, instant, no model call. It is
    # None when the scripted story is not in this world's record.
    if (world.config or {}).get("is_demo"):
        from ..pedagogy.demo_artifacts import demo_playbook

        canned = await demo_playbook(db, world, week or world.current_week)
        if canned:
            return canned
    # A page view never waits on a model: the stored prose if the week's
    # figures have not changed since it was written, else the plain notes at
    # once (`can_polish` tells the console it may ask for the rewrite).
    return await build_playbook(db, world, week, polish="stored")


class PolishIn(BaseModel):
    week: int | None = None
    fresh: bool = False               # write it again even if one is stored


@router.post("/worlds/{world_id}/instructor/playbook/polish")
async def playbook_polish(db: DB, world: WorldDep, instructor: Instructor,
                          body: PolishIn | None = None):
    """Have the model rewrite the week's notes as prose and keep the result,
    so every later view is instant. Ungated (deps.UNGATED_ROUTES): it writes
    nothing to the game and may take half a minute."""
    body = body or PolishIn()
    if (world.config or {}).get("is_demo"):
        from ..pedagogy.demo_artifacts import demo_playbook

        canned = await demo_playbook(db, world, body.week or world.current_week)
        if canned:
            return canned
    return await build_playbook(db, world, body.week, polish=True, fresh=body.fresh)


class GradeWeightsIn(BaseModel):
    participation: float = Field(default=0.5, ge=0, le=1)
    mastery: float = Field(default=0.5, ge=0, le=1)
    participation_days_per_week: int | None = Field(default=None, ge=1, le=7)


@router.get("/worlds/{world_id}/instructor/grade-settings")
async def grade_settings_get(world: WorldDep, instructor: Instructor):
    """How the grade is built: the two weights and the participation rule."""
    return grade_settings(world)


@router.post("/worlds/{world_id}/instructor/grade-weights")
async def grade_weights(body: GradeWeightsIn, db: DB, world: WorldDep,
                        instructor: Instructor):
    total = body.participation + body.mastery
    if total <= 0:
        raise GameError("At least one of participation and mastery must carry weight.")
    config = dict(world.config or {})
    config["grade_weights"] = {"participation": round(body.participation / total, 4),
                               "mastery": round(body.mastery / total, 4)}
    if body.participation_days_per_week is not None:
        config["participation_days_per_week"] = int(body.participation_days_per_week)
    world.config = config
    return {**config["grade_weights"], "settings": grade_settings(world)}


@router.get("/worlds/{world_id}/instructor/scores")
async def scores(db: DB, world: WorldDep, instructor: Instructor):
    """Stable, LMS-agnostic per-student scores keyed on institutional email.
    An LTI 1.3 AGS pusher can iterate this verbatim later."""
    rows = await gradebook(db, world)
    return [{"email": r["email"], "score": round(r["grade"] * 100, 1),
             "max_score": 100, "world_week": world.current_week}
            for r in rows if r["email"]]


# -- the Monday Brief (weekly email digest) -----------------------------------

def _digest_week(world, week: int | None) -> int:
    return week or max(1, world.current_week - 1)


@router.get("/worlds/{world_id}/instructor/digest/preview")
async def digest_preview(db: DB, world: WorldDep, instructor: Instructor,
                         week: int | None = None):
    from ..services.digest import build_digest

    wk = _digest_week(world, week)
    # The demo world's brief is the same build (the curated playbook inside
    # it, see services/digest); it is never sent, so it is addressed to the
    # visitor in general instead of the seeded instructor account.
    demo = bool((world.config or {}).get("is_demo"))
    msg = await build_digest(db, world, wk)
    return {"subject": msg.subject, "markdown": msg.text, "html": msg.html,
            "to": "you@your-university.edu" if demo else msg.to,
            "attachments": [name for name, _, _ in msg.attachments],
            "enabled": True if demo else (world.config or {}).get("email_digest", True)}


@router.post("/worlds/{world_id}/instructor/digest/send")
async def digest_send(db: DB, world: WorldDep, instructor: Instructor,
                      week: int | None = None):
    """Synchronous build + send, like /playbook (the UI tolerates the wait)."""
    from ..services.digest import build_digest

    if (world.config or {}).get("is_demo"):
        raise GameError("The shared demo world does not send email. "
                        "Use Preview to read this week's brief.")
    wk = _digest_week(world, week)
    from ..services import email as email_svc
    from ..services import locking

    msg = await build_digest(db, world, wk)
    await email_svc.send_logged(db, msg, kind="digest", world_id=world.id, ref=f"week:{wk}")
    # This route takes no gate (the build may wait on a model, the send on a
    # mail server), so `world` is as old as the request. Stamping the config
    # read back then would wipe whatever the world row gained meanwhile: the
    # nightly close's `last_close_date` (the safety-net run would then close
    # the world a second time) and the tick clock. Take the row and re-read
    # it, then stamp: one short write, like the sweep's (services/digest.py).
    await locking.lock_world_row(db, world)
    config = dict(world.config or {})
    config["digest_sent_week"] = max(config.get("digest_sent_week", 0), wk)
    world.config = config
    return {"sent_to": msg.to, "week": wk}


class DigestSettingsIn(BaseModel):
    enabled: bool


@router.get("/worlds/{world_id}/instructor/digest/settings")
async def digest_settings_get(world: WorldDep, instructor: Instructor):
    config = world.config or {}
    return {"enabled": config.get("email_digest", True),
            "last_sent_week": config.get("digest_sent_week", 0),
            "demo": bool(config.get("is_demo"))}


@router.post("/worlds/{world_id}/instructor/digest/settings")
async def digest_settings(body: DigestSettingsIn, db: DB, world: WorldDep,
                          instructor: Instructor):
    world.config = {**(world.config or {}), "email_digest": body.enabled}
    return {"enabled": body.enabled}


# -- the finale: Market Wars house scores and town-project contributions (read-only) ------

@router.get("/worlds/{world_id}/instructor/finale")
async def finale(db: DB, world: WorldDep, instructor: Instructor):
    """The Market Wars and the town project as the instructor sees them.

    `tournament`: house scores by day (points, objective bonus, handicapped
    score), each enrolled student's points by source, and the individual
    honours. `project`: the fund, each enrolled student's contribution
    (including students who contributed nothing) and totals by house. Demo
    visitors are excluded from both. Neither is a grade input."""
    from ..services import project as project_svc
    from ..services import tournament as tournament_svc

    return {"tournament": await tournament_svc.instructor_view(db, world),
            "project": await project_svc.instructor_view(db, world)}
