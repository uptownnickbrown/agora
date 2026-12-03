"""The console's "This week" card: the three or four things worth an
instructor's time, each with a rough number of minutes and where to go.

Teaching with Agora is meant to take about half an hour a week. This is that
half hour, itemised from the class's own data: read the brief, run (or watch)
the one-click lesson that fits the coming topic, have a word with the students
who need one, and give the weakest objective some lecture time. Read-only.
"""
from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import Course, MasteryEstimate, Player, ScheduledEvent, Section, World
from .bank import LEARNING_OBJECTIVES
from .checkin import BRIEF_NAMES, check_in_list, nudge_email
from .playbook import WEEK_CONCEPTS, _beat_words, lessons_running, one_line

# The one-click lesson that fits each week's topic (services/interventions.LESSONS).
# Week 3's drought and Bread Decree are already in the course script.
LESSON_FOR_WEEK = {2: "floor_surplus", 3: "tax_wedge", 4: "tax_wedge", 6: "commons_rescue"}
# Why that lesson, in the instructor's words. Week 4's topic is costs, which
# the script's quiet spell already stages; the tax lesson there is the
# follow-up to week 3's elasticity, and the card says so instead of claiming
# it "fits" production and costs.
LESSON_WHY = {
    2: "It is the mirror image of next week's bread ceiling.",
    3: "It puts this week's elasticity to work: who bears a tax depends on who can walk away.",
    4: "It follows up last week's elasticity while the class still has the Bread Decree in mind.",
    6: "It stages the rescue of a shared resource the class can watch being drawn down.",
}
MINUTES = {"brief": 8, "lesson": 5, "lesson_watch": 2, "check_in_each": 3, "objective": 10}


async def this_week(db: AsyncSession, world: World) -> dict:
    from ..services import digest as digest_svc
    from ..services import interventions as int_svc

    week, day = int(world.current_week), int(world.world_day)
    section = await db.get(Section, world.section_id) if world.section_id else None
    course = await db.get(Course, section.course_id) if section is not None else None
    title = course.title if course is not None else "Your course"
    items: list[dict] = []

    # 1. The brief.
    brief_week = max(1, week - 1)
    mover = await digest_svc.week_mover(db, world, brief_week)
    story = (f"{mover['name'].lower()} {'climbed' if mover['pct'] > 0 else 'fell'} "
             f"{abs(mover['pct']):.0%}, from {mover['first']} to {mover['last']} coppers"
             if mover else "a quiet week on the price charts")
    items.append({
        "key": "brief", "minutes": MINUTES["brief"], "tab": "playbook",
        "title": f"Read the Monday Brief for week {brief_week}",
        "detail": (f"The market story ({story}), what the class predicted in Call It, and "
                   "discussion questions built from your students' own decisions."),
        "action": "Open the Playbook tab"})

    # 2. A lesson: one running now, or the one that fits the coming topic.
    running = lessons_running(world)
    concept = WEEK_CONCEPTS.get(week, ("", []))[0]
    if running:
        r = running[0]
        names = [T.GOODS[g].name.lower() for g in r["goods"] if g in T.GOODS]
        goods = (names[0] if len(names) == 1 else
                 ", ".join(names[:-1]) + " and " + names[-1] if names else "")
        items.append({
            "key": "lesson", "minutes": MINUTES["lesson_watch"], "tab": "dashboard",
            "title": f"Lesson running: {r['title']}",
            "detail": (f"Started on day {r['start_day']}; its last step fires at the close "
                       f"of day {r['ends_day']}."
                       + (f" Watch the {goods} {'chart' if len(names) == 1 else 'charts'}."
                          if goods else "")),
            "action": "See the price charts"})
    else:
        lesson_id = LESSON_FOR_WEEK.get(week)
        view = None
        if lesson_id:
            view = next((x for x in await int_svc.lessons_view(db, world)
                         if x["id"] == lesson_id), None)
        if view is not None and view["available"]:
            warn = (view.get("confounds") or [None])[0]
            alts = view.get("alternatives") or []
            good = None
            if warn and alts:
                # Something is already moving the lesson's usual good. Recommend
                # the lesson on a good that is clear, outright: the card used to
                # name the usual good, and the preview then flagged it.
                swapped = next((x for x in await int_svc.lessons_view(
                    db, world, goods={lesson_id: alts[0]["good"]})
                    if x["id"] == lesson_id), None)
                if swapped is not None and swapped["available"] \
                        and not swapped.get("confounds"):
                    usual = T.GOODS[view["good"]].name.lower() if view.get("good") in T.GOODS \
                        else "its usual good"
                    reason = warn.split(". ")[0].rstrip(".")
                    reason = reason[:1].lower() + reason[1:]
                    good, view = alts[0]["good"], swapped
                    name = alts[0]["name"].lower()
                    items.append({
                        "key": "lesson", "minutes": MINUTES["lesson"], "tab": "interventions",
                        "title": f"Run the one-click lesson “{view['title']}” on {name}",
                        "detail": (f"{LESSON_WHY.get(week, '')} "
                                   f"{view['summary'].split('. ')[0].rstrip('.')}. "
                                   f"On {name} this week, not {usual}: {reason}.").strip(),
                        "alternatives": alts[1:], "good": good,
                        "action": f"Preview it on {name} in the Interventions tab",
                        "lesson_id": lesson_id})
            if good is None:
                items.append({
                    "key": "lesson", "minutes": MINUTES["lesson"], "tab": "interventions",
                    "title": f"Run the one-click lesson “{view['title']}”",
                    # One reason and one sentence: the Interventions tab has the rest.
                    "detail": (f"{LESSON_WHY.get(week, '')} "
                               f"{view['summary'].split('. ')[0].rstrip('.')}.".strip()
                               + (f" Before you start: {warn.split('. ')[0].rstrip('.')}."
                                  if warn else "")),
                    "alternatives": alts if warn else [],
                    "action": "Preview it on the Interventions tab", "lesson_id": lesson_id})
        else:
            beat = await db.scalar(
                select(ScheduledEvent).where(
                    ScheduledEvent.world_id == world.id, ~ScheduledEvent.executed,
                    ScheduledEvent.world_day >= day)
                .order_by(ScheduledEvent.world_day).limit(1))
            if beat is not None:
                params = beat.params or {}
                words = (params.get("headline") or params.get("title")
                         or _beat_words(beat.kind, params)
                         or beat.kind.replace("_", " "))
                detail = (f"Next on the course calendar: day {beat.world_day}, "
                          f"{one_line(words, 110)}.")
            else:
                detail = "Nothing is scheduled; the Interventions tab has the full catalogue."
            items.append({
                "key": "lesson", "minutes": 0, "tab": "interventions",
                "title": "No lesson to launch this week",
                "detail": f"This week's topic: {concept}. {detail}" if concept else detail,
                "action": "See the Interventions tab"})

    # 3. Students who need a word.
    check = await check_in_list(db, world)
    shown = check[:BRIEF_NAMES]
    for row in shown:
        row["nudge"] = nudge_email(title, row)
    items.append({
        "key": "check_in", "tab": "feed",
        "minutes": MINUTES["check_in_each"] * len(shown),
        "title": (f"Check in with {len(shown)} student{'s' if len(shown) != 1 else ''}"
                  if shown else "Nobody needs a nudge this week"),
        "detail": ("" if shown else
                   "Every student has been active in the last three days and none is far "
                   "under the class on mastery."),
        "students": [{k: row[k] for k in ("player_id", "merchant", "email", "reasons",
                                          "last_active_day", "nudge")} for row in shown],
        "more": max(0, len(check) - len(shown)),
        "action": "See the Feed" if shown else ""})

    # 4. The weakest objective taught so far.
    taught = {lo.id for lo in LEARNING_OBJECTIVES.values() if lo.week <= week}
    rows = (await db.execute(
        select(MasteryEstimate.lo_id, func.avg(MasteryEstimate.score), func.count())
        .join(Player, Player.id == MasteryEstimate.player_id)
        .where(MasteryEstimate.world_id == world.id, ~Player.is_npc, ~Player.is_visitor)
        .group_by(MasteryEstimate.lo_id))).all()
    weak = sorted(((float(avg or 0) / 10.0, lo_id, int(n)) for lo_id, avg, n in rows
                   if lo_id in taught and int(n) >= 2), key=lambda t: (t[0], t[1]))
    if weak:
        pct, lo_id, n = weak[0]
        lo = LEARNING_OBJECTIVES[lo_id]
        items.append({
            "key": "objective", "minutes": MINUTES["objective"], "tab": "heatmap",
            "title": f"Give lecture time to {lo.short.lower()} (class average {pct:.0f}%)",
            "detail": f"{lo.text} Assessed for {n} student{'s' if n != 1 else ''} so far.",
            "action": "Open the Mastery tab", "lo_id": lo_id})
    else:
        items.append({
            "key": "objective", "minutes": 0, "tab": "heatmap",
            "title": "No mastery evidence yet",
            "detail": ("Mastery fills in as students answer tutor checks, Shop Rush "
                       "questions and Call It."),
            "action": "Open the Mastery tab"})

    return {"week": week, "day": day, "concept": concept, "items": items,
            "minutes": sum(int(i["minutes"]) for i in items)}
