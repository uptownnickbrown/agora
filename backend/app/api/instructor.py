"""Instructor god mode: dashboard, feed, interventions, pacing, gradebook,
playbook, world lifecycle. Everything diegetic faces students; this is the
backstage door.
"""
from __future__ import annotations

from fastapi import APIRouter, Response
from pydantic import BaseModel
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
from ..pedagogy.grades import gradebook, gradebook_csv, mastery_heatmap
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
    snaps = (
        await db.scalars(
            select(PriceSnapshot).where(PriceSnapshot.world_id == world.id)
            .order_by(PriceSnapshot.world_day)
        )
    ).all()
    charts: dict[str, list] = {}
    for s in snaps:
        charts.setdefault(s.good_id, []).append(
            {"day": s.world_day, "close": s.close, "volume": s.volume,
             "unfilled": s.unfilled_demand})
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
        "vitals": [{"day": d.world_day, "gini_bp": d.gini_bp, "volume": d.total_volume,
                    "active": d.active_players, "smog": d.smog,
                    "fish_stock": d.fish_stock} for d in day_stats],
        "charts": charts,
    }


@router.get("/worlds/{world_id}/instructor/feed")
async def feed(db: DB, world: WorldDep, instructor: Instructor, limit: int = 50):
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
    return {
        "moments": [{"id": str(m.id), "day": m.world_day, "kind": m.kind,
                     "severity": m.severity, "summary": m.summary,
                     "payload": m.payload} for m in moments],
        "interventions": [{"day": i.world_day, "kind": i.kind, "params": i.params,
                           "crier": i.crier_copy} for i in history],
        # Accounts whose trading looks like a second account feeding a first
        # (computed from the trade record on every read; nothing is stored).
        "suspected_alts": await roster_svc.suspected_alts(db, world),
        "roster_mode": roster_svc.roster_of(world)["mode"],
    }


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
                  start_day: int | None = None):
    """Every lesson with its preview: the exact steps, days and prices one
    click would produce in this world today (or from `start_day`)."""
    return {"day": world.world_day, "week": world.current_week,
            "lessons": await int_svc.lessons_view(db, world, start_day)}


class LessonIn(BaseModel):
    lesson_id: str
    start_day: int | None = None      # default: today (first step runs now)


@router.post("/worlds/{world_id}/instructor/lessons")
async def run_lesson(body: LessonIn, db: DB, world: WorldDep, instructor: Instructor):
    return await int_svc.run_lesson(db, world, body.lesson_id, body.start_day)


# -- the class roster ---------------------------------------------------------------

@router.get("/worlds/{world_id}/instructor/roster")
async def roster_get(db: DB, world: WorldDep, instructor: Instructor):
    return await roster_svc.view(db, world)


class RosterIn(BaseModel):
    mode: str | None = None                  # open | emails | codes
    add_emails: str | list[str] | None = None   # pasted text or a list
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
        revoke_seats=body.revoke_seats)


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
async def grades_csv(db: DB, world: WorldDep, instructor: Instructor):
    """The gradebook as a file. The console fetches this with its bearer token
    and saves the response (a plain link cannot carry the token, which is why
    the old "Export CSV" link landed on a raw auth error)."""
    csv_text = await gradebook_csv(db, world)
    name = f"agora-gradebook-week{world.current_week}-day{world.world_day}.csv"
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
    return await build_playbook(db, world, week)


class GradeWeightsIn(BaseModel):
    participation: float = 0.5
    mastery: float = 0.5


@router.post("/worlds/{world_id}/instructor/grade-weights")
async def grade_weights(body: GradeWeightsIn, db: DB, world: WorldDep,
                        instructor: Instructor):
    config = dict(world.config or {})
    config["grade_weights"] = {"participation": body.participation,
                               "mastery": body.mastery}
    world.config = config
    return config["grade_weights"]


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
