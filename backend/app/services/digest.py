"""The Monday Brief: a weekly email digest so instructors never have to log in.

Flow: advance_week stamps world.config["digest_due_week"]; the worker's
email_sweep cron calls process_due_digests, which builds the brief (lecture
playbook + class summary + at-risk students), emails the instructor, and
stamps digest_sent_week. The stamp, not email_log, is the idempotency record.
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..config import get_settings
from ..models import (
    Course,
    MasteryEstimate,
    Player,
    PriceSnapshot,
    Section,
    User,
    World,
)
from ..pedagogy.bank import LEARNING_OBJECTIVES
from ..pedagogy.grades import gradebook, gradebook_csv
from ..pedagogy.playbook import build_playbook, tidy_markdown
from .profile import plain_name
from .email import EmailError, EmailMessage, brief_shell, markdown_to_html, send_logged

INACTIVE_DAYS = 5  # the Feed's disengagement threshold (the brief's own list is pedagogy/checkin)
LOW_MASTERY = 0.4

# Same-day builds are identical (playbook + stats change at the close), and
# the Opus polish is the expensive part — so preview clicks and the send
# sweep share one build per (world, week, day). In-process, deliberately.
_CACHE: dict[tuple, EmailMessage] = {}


async def _course_for_world(db: AsyncSession, world: World) -> Course:
    section = await db.get(Section, world.section_id)
    return await db.get(Course, section.course_id)


# The week's price story, on the v2 price scale. Raw goods trade at 5 to 12
# coppers and finished goods at 150 to 400, so a percentage alone crowns
# whichever cheap good wobbled by two coppers. A move has to be worth
# noticing in coppers as well as in percent, the good has to have actually
# traded, and among the moves that qualify the story is the one that moved
# the most money (the size of the move times the units that changed hands).
MOVER_MIN_COPPERS = 4
MOVER_MIN_SHARE = 0.08


async def week_mover(db: AsyncSession, world: World, week: int) -> dict | None:
    """{"good", "name", "first", "last", "pct", "volume"} for the week's
    biggest price story, or None for a quiet week."""
    day_lo = (week - 1) * T.DAYS_PER_WEEK + 1
    day_hi = week * T.DAYS_PER_WEEK
    # Day prices, the one price of record (services/prices): the same figures
    # the week's Call It questions were judged on.
    from . import prices as prices_svc

    series: dict[str, list[int]] = {}
    volume: dict[str, int] = {}
    for good, pts in (await prices_svc.charts(db, world, day_lo, day_hi)).items():
        for pt in pts:
            if pt["close"] is None:
                continue
            series.setdefault(good, []).append(int(pt["close"]))
            volume[good] = volume.get(good, 0) + int(pt["volume"] or 0)
    best: tuple[int, float, str, int, int] | None = None
    for good, closes in series.items():
        if len(closes) < 2 or closes[0] == 0 or not volume.get(good):
            continue
        move = closes[-1] - closes[0]
        pct = move / closes[0]
        if abs(move) < MOVER_MIN_COPPERS or abs(pct) < MOVER_MIN_SHARE:
            continue
        rank = (abs(move) * volume[good], abs(pct), good, closes[0], closes[-1])
        if best is None or rank[:3] > best[:3]:
            best = rank
    if best is None:
        return None
    _, _, good, first, last = best
    return {"good": good, "name": T.GOODS[good].name if good in T.GOODS else good,
            "first": first, "last": last, "pct": (last - first) / first,
            "volume": volume[good]}


async def _week_mover(db: AsyncSession, world: World, week: int) -> str | None:
    """The week's biggest price story: '**Flour** climbed 67% this week (106 → 177)'."""
    m = await week_mover(db, world, week)
    if m is None:
        return None
    verb = "climbed" if m["pct"] > 0 else "fell"
    return f"**{m['name']}** {verb} {abs(m['pct']):.0%} this week ({m['first']} → {m['last']})"


async def _weakest_objectives(db: AsyncSession, world: World, n: int = 2,
                              week: int | None = None) -> list[str]:
    """Class-average mastery per objective, lowest first — lecture fuel.
    Enrolled students only; demo visitors don't tilt the class picture.
    Scoped to the objectives taught by the brief's week, the same scope the
    playbook's misconception list uses, so the two name the same objectives."""
    through = world.current_week if week is None else week
    rows = (
        await db.scalars(
            select(MasteryEstimate)
            .join(Player, Player.id == MasteryEstimate.player_id)
            .where(MasteryEstimate.world_id == world.id,
                   ~Player.is_npc, ~Player.is_visitor)
        )
    ).all()
    sums: dict[str, list[int]] = {}
    for m in rows:
        sums.setdefault(m.lo_id, []).append(m.score)
    avgs = sorted(
        ((sum(v) / len(v) / 10, lo) for lo, v in sums.items()
         if lo in LEARNING_OBJECTIVES and len(v) >= 2
         and LEARNING_OBJECTIVES[lo].week <= through),
        key=lambda t: t[0])
    return [f"{LEARNING_OBJECTIVES[lo].short} ({pct:.0f}%)"
            for pct, lo in avgs[:n] if pct < 65]


async def build_digest(db: AsyncSession, world: World, week: int) -> EmailMessage:
    """Read-only assembly of the weekly brief. No sends, no writes."""
    cache_key = (world.id, week, world.world_day)
    if cache_key in _CACHE:
        return _CACHE[cache_key]
    settings = get_settings()
    course = await _course_for_world(db, world)
    instructor = await db.get(User, course.instructor_id)

    pb = await build_playbook(db, world, week)
    if (world.config or {}).get("is_demo"):
        # The demo's marquee weeks carry the curated playbook (written prose
        # around this world's own figures); None means serve the live one.
        from ..pedagogy.demo_artifacts import demo_playbook

        pb = await demo_playbook(db, world, week, live=pb) or pb
    rows = await gradebook(db, world)
    mover = await _week_mover(db, world, week)
    weak = await _weakest_objectives(db, world, week=week)

    # Who is worth a word this week, and why in one line (pedagogy/checkin:
    # the same list the console shows). Keyed by player id throughout, never
    # by display name: two students who share a name must not be handed each
    # other's email and mastery.
    from ..pedagogy.checkin import BRIEF_NAMES, check_in_list

    check_in = await check_in_list(db, world)

    # The sixty-second version rides on top: the professor who reads nothing
    # else still walks into Monday knowing the story, the gap, and the risk.
    fast: list[str] = ["## The sixty-second version"]
    if mover:
        fast.append(f"- {mover}.")
    if rows:
        avg_part = sum(r["participation"] for r in rows) / len(rows)
        from ..pedagogy.grades import class_mastery_pct

        fast.append(f"- {len(rows)} students · participation {avg_part:.0%} · "
                    f"mastery {class_mastery_pct([r['mastery'] for r in rows])}%.")
    if weak:
        fast.append(f"- Weakest objective{'s' if len(weak) != 1 else ''}: "
                    f"{', '.join(weak)}. The misconceptions section below starts there.")
    fast.append("")
    # Always present, so its absence is never mistaken for good news.
    fast.append("### Check in with")
    if check_in:
        for row in check_in[:BRIEF_NAMES]:
            fast.append(f"- **{row['merchant']}**"
                        + (f" ({row['email']})" if row["email"] else "")
                        + f": {'; '.join(row['reasons'])}.")
        if len(check_in) > BRIEF_NAMES:
            more = len(check_in) - BRIEF_NAMES
            fast.append(f"- {more} more student{'s' if more != 1 else ''} "
                        "listed at the bottom.")
    else:
        fast.append("- Nobody this week: every student has been active in the last "
                    "three days and none is far under the class on mastery.")
    fast.append("")

    tail: list[str] = []
    if len(check_in) > BRIEF_NAMES:
        tail += ["## Everyone worth a word this week"]
        for row in check_in:
            tail.append(f"- **{row['merchant']}**"
                        + (f" ({row['email']})" if row["email"] else "")
                        + f": {'; '.join(row['reasons'])}.")
        tail.append("")
    # Said as what it is: a CSV export. (An earlier draft said it "imports
    # directly into most LMS gradebooks", which nobody had verified.)
    tail += ["The current gradebook is attached. It exports as a CSV for your LMS gradebook: "
             "in percent, one row per student, keyed on email. A file in Canvas's column "
             "layout is on the console's Gradebook tab.", ""]

    # One renderer-safe document: the playbook may have been polished by a
    # model, and a wrapped line or an unpaired asterisk shows as a literal
    # symbol in the email (pedagogy/playbook.tidy_markdown).
    md = tidy_markdown("\n".join(fast + [pb["markdown"], ""] + tail)) + "\n"
    csv_text = await gradebook_csv(db, world)
    base = settings.app_base_url.rstrip("/")
    subject = f"Monday Brief — {course.title}, Week {week}"
    if mover:
        subject += ": " + (mover.replace("**", "").split(" this week")[0]
                           .replace("climbed", "up").replace("fell", "down"))
    msg = EmailMessage(
        to=instructor.email,
        subject=subject,
        text=md,
        html=brief_shell(course.title, week, markdown_to_html(md),
                         f"{base}/#/{world.id}"),
        attachments=[(f"agora-gradebook-week{week}.csv", "text/csv", csv_text)],
    )
    _CACHE[cache_key] = msg
    if len(_CACHE) > 200:  # a term's worth; drop the oldest wholesale
        _CACHE.clear()
        _CACHE[cache_key] = msg
    return msg


async def process_due_digests(factory) -> int:
    """Scan live worlds for digests due, send, stamp. Idempotent and
    per-world isolated, mirroring the daily-close worker job."""
    import logging

    sent = 0
    async with factory() as db:
        world_ids = list(
            await db.scalars(
                select(World.id).where(
                    World.state.in_(["onboarding", "active", "tournament",
                                     "epilogue"]))
            )
        )
    for wid in world_ids:
        try:
            sent += await _process_one(factory, wid)
        except Exception:  # noqa: BLE001 - isolate per-world failures
            logging.getLogger("agora.worker").exception(
                "digest failed for world %s", wid)
    return sent


async def _process_one(factory, wid) -> int:
    # Session 1: read-only — decide, then build (may take ~30s with LLM polish).
    async with factory() as db:
        world = await db.get(World, wid)
        config = world.config or {}
        due = config.get("digest_due_week") or 0
        if due <= config.get("digest_sent_week", 0):
            return 0
        if config.get("is_demo") or config.get("demo_candidate"):
            msg = None  # demo worlds (and mid-seed candidates) never email
        elif not config.get("email_digest", True):
            msg = None  # opted out: stamp without sending so no backlog grows
        else:
            msg = await build_digest(db, world, due)

    # Session 2. The send is a network call, so it runs with NOTHING held:
    # no transaction, no world row. (A world row locked for the length of a
    # send stalls the nightly close, and every insert in that world queues on
    # its foreign key.) Then one short transaction takes the row, re-checks
    # the stamp, and writes the stamp and the log together.
    async with factory() as db:
        delivered = True
        if msg is not None:
            try:
                await send_logged(db, msg, kind="digest", world_id=wid,
                                  ref=f"week:{due}")
            except EmailError:
                delivered = False  # logged as failed; retried on the next sweep
        if delivered:
            # FOR NO KEY UPDATE: excludes the close and every other writer of
            # the row, but not the key-share an insert's foreign key needs.
            world = await db.get(World, wid, populate_existing=True,
                                 with_for_update={"key_share": True})
            config = world.config or {}
            if due > config.get("digest_sent_week", 0):
                world.config = {**config, "digest_sent_week": due}
        await db.commit()
    return 1 if (msg is not None and delivered) else 0
