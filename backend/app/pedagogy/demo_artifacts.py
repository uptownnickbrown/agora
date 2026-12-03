"""Curated lecture playbooks and Monday Brief for the demo world.

The demo world is a seeded class four weeks into the course. Its STORY is
scripted (template.standard_script): the Lantern Festival, the drought on day
16, the Bread Decree on day 18 and its repeal on day 21, the quiet spell on
day 24. Its NUMBERS are not fixed. The v1 demo replayed an identical history
from a pinned seed, which made it safe to commit a playbook full of figures;
in v2 two demo worlds seeded back to back from the same seed already differ
on day 1 (rolls are keyed on player and world ids, which are fresh for every
rotation), so a committed figure would disagree with the charts on most
nights.

So what is committed here is the prose, and every figure in it is read from
the world at request time through the same queries the live tabs use
(price snapshots, the intervention log, the facility log, the live playbook's
own sections). The result is deterministic for a given world, costs no model
call, and cannot quote a number the Dashboard, Feed or Mastery tab
contradicts. A curated sentence is used only when its premise holds in this
world (for example "demand went unfilled under the cap" needs unfilled demand
on those days); when the scripted beats a week is written around are missing,
`demo_playbook` returns None and the caller serves the live playbook.

Curated weeks: 3 (the drought and the Bread Decree) and 4 (costs and the quiet
spell, "the week so far" when the demo sits mid-week). The Monday Brief needs
no copy of its own: services/digest.build_digest asks for the curated playbook
when the world is the demo.

To review after the simulation, the script or the question bank changes:
seed a world with `scripts/seed_midcourse.py --week 4 --demo`, open
`/instructor/playbook?week=3`, `?week=4` and `/instructor/digest/preview`,
and read them against the Dashboard charts. Adjust wording here, never
numbers. `tests/test_instructor_v2.py` checks every figure in the curated
text against the database of a small scripted world. The landing page's
Monday Brief mockup (frontend/public/landing) is a static picture and should
be refreshed from a real preview when the copy changes.
"""
from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import EconEvent, Facility, Intervention, Player, PriceSnapshot, World

CURATED_WEEKS = (3, 4)

# One teaching line per objective, added under the live class average. No
# figures: the percentage beside it is live.
HOOKS: dict[str, str] = {
    "ch2-scarcity": "Scarcity is not a shortage. Bread was short under the Decree, which a price could fix; effort is scarce every day, which nothing fixes.",
    "ch2-opportunity-cost": "Every effort point spent milling was a point not spent at the Docks. Ask for the cost of a loaf in fish.",
    "ch2-budget-constraint": "When grain became dearer, the same purse reached fewer bundles. Have a baker redraw the choice before and after the drought.",
    "ch2-comparative-advantage": "Specialists sold what they gather cheaply and bought the rest. Ask who should have been milling and who was.",
    "ch2-marginal-thinking": "The decision is the next unit, not the average one, and what was already spent is gone either way.",
    "ch3-demand-vs-qd": "The festival moved the whole demand curve; the price rise that followed moved buyers along it. Have the class point at each on the garments chart.",
    "ch3-shift-vs-movement": "The drought shifted supply. The dearer bread that followed was a movement along demand. The two are easy to tell apart on this week's charts.",
    "ch3-equilibrium": "Ask what the bread price was trying to do under the cap, and what kept quantity from following.",
    "ch3-shortage-surplus": "A shortage is a quantity, measured at a price. The unfilled demand under the Decree is that quantity.",
    "ch5-elasticity-def": "A Shop Rush reveal gives two prices and two quantities for the same good on the same day: enough to compute an elasticity at the board.",
    "ch5-determinants": "Grain has no substitute for a miller; garments have several for a townsperson. Predict which demand bends more before looking.",
    "ch5-total-revenue": "A higher tag that loses more customers than it gains in price lowers the till. The rush reveal shows both tills.",
    "ch3-price-ceiling": "A ceiling below the market price does not make bread cheap; it makes it unavailable. The chart for the capped days is the worked example.",
    "ch3-deadweight": "The trades that stopped under the cap helped nobody. Count them: they are the loss.",
    "ch7-fixed-variable": "Upkeep is owed whether the works runs or not; inputs are bought only when it runs. Sort a night's costs into the two piles.",
    "ch7-diminishing-returns": "A second worker in the same works adds less than the first. Ask an owner what the third one added.",
    "ch7-average-cost": "When the next unit costs less than the average, the average falls. Find the output where that stops being true.",
    "ch7-breakeven-shutdown": "Run tonight if revenue covers tonight's avoidable costs; upkeep is not one of them. Apply it to a works that sat idle.",
}


# -- facts, read from the world ---------------------------------------------------

async def _closes(db: AsyncSession, world: World, good: str, lo: int, hi: int) -> dict[int, dict]:
    """The good's day prices (the one price of record, services/prices)."""
    from ..services import prices as prices_svc

    rec = (await prices_svc.record(db, world, lo, hi, [good])).get(good, {})
    return {day: {"close": int(r["price"]), "volume": int(r["volume"]),
                  "unfilled": int(r["unfilled"])} for day, r in sorted(rec.items())}


async def _flow(db: AsyncSession, world: World, good: str, lo: int, hi: int) -> dict[int, dict]:
    """{day: {"volume", "unfilled"}} for EVERY closed day in [lo, hi], traded
    or not. `_closes` leaves out a day with no price, and under a ceiling the
    day on which nothing was sold is the worst day of the shortage: it must be
    in the count."""
    rows = (await db.execute(
        select(PriceSnapshot.world_day, PriceSnapshot.volume, PriceSnapshot.unfilled_demand)
        .where(PriceSnapshot.world_id == world.id, PriceSnapshot.good_id == good,
               PriceSnapshot.world_day.between(lo, hi)))).all()
    out = {d: {"volume": 0, "unfilled": 0} for d in range(lo, min(hi, world.world_day - 1) + 1)}
    for day, volume, unfilled in rows:
        if int(day) in out:
            out[int(day)] = {"volume": int(volume or 0), "unfilled": int(unfilled or 0)}
    return out


async def _beat(db: AsyncSession, world: World, kind: str, lo: int, hi: int,
                good: str | None = None) -> int | None:
    """The day an intervention of this kind fired in [lo, hi], or None."""
    rows = (await db.scalars(
        select(Intervention).where(
            Intervention.world_id == world.id, Intervention.kind == kind,
            Intervention.world_day.between(lo, hi))
        .order_by(Intervention.world_day))).all()
    for r in rows:
        params = r.params or {}
        if good is None or params.get("good") == good or good in (params.get("goods") or []):
            return r.world_day
    return None


def _last_on_or_before(series: dict[int, dict], day: int) -> int | None:
    days = [d for d in series if d <= day]
    return series[max(days)]["close"] if days else None


async def drought_facts(db: AsyncSession, world: World) -> dict | None:
    """Week 3's scripted arc with this world's own figures, or None when the
    drought, the ceiling or the repeal is missing from the record."""
    lo, hi = 2 * T.DAYS_PER_WEEK + 1, 3 * T.DAYS_PER_WEEK
    drought = await _beat(db, world, "supply_shock", lo, hi, "grain")
    ceiling = await _beat(db, world, "price_ceiling", lo, hi, "bread")
    repeal = await _beat(db, world, "repeal_ceiling", lo, hi + T.DAYS_PER_WEEK, "bread")
    if drought is None or ceiling is None or repeal is None or not drought < ceiling < repeal:
        return None
    grain = await _closes(db, world, "grain", drought - 3, repeal)
    bread = await _closes(db, world, "bread", drought - 3, repeal + 1)
    grain_pre = _last_on_or_before(grain, drought)
    # "Its old price": the last close on or before the day of the drought
    # (interventions._pre_shock_close), which is what the Decree capped at.
    cap = _last_on_or_before(bread, drought)
    if grain_pre is None or cap is None:
        return None
    after = {d: v for d, v in grain.items() if d > drought}
    grain_peak_day = max(after, key=lambda d: (after[d]["close"], -d)) if after else None
    # A beat fires at the close that ends its day, so the free days between
    # the drought and the cap are drought+1 .. ceiling, and the capped
    # trading days are ceiling+1 .. repeal.
    free = {d: v for d, v in bread.items() if drought < d <= ceiling}
    capped = await _flow(db, world, "bread", ceiling + 1, repeal)
    # The day nothing was sold at all, if there was one (the most unfilled first).
    bare = max((d for d, v in capped.items() if v["volume"] == 0 and v["unfilled"] > 0),
               key=lambda d: (capped[d]["unfilled"], -d), default=None)
    bread_peak_day = max(free, key=lambda d: (free[d]["close"], -d)) if free else None
    return {
        "drought_day": drought, "ceiling_day": ceiling, "repeal_day": repeal,
        "grain_pre": grain_pre,
        "grain_peak": after[grain_peak_day]["close"] if grain_peak_day else None,
        "grain_peak_day": grain_peak_day,
        "cap": cap,
        "bread_peak": free[bread_peak_day]["close"] if bread_peak_day else None,
        "bread_peak_day": bread_peak_day,
        "capped_days": len(capped),
        "capped_volume": sum(v["volume"] for v in capped.values()),
        "capped_unfilled": sum(v["unfilled"] for v in capped.values()),
        "capped_first": min(capped) if capped else None,
        "capped_last": max(capped) if capped else None,
        "bare_day": bare, "bare_unfilled": capped[bare]["unfilled"] if bare else 0,
        "bread_after": bread.get(repeal + 1, {}).get("close"),
        "bread_after_day": repeal + 1 if repeal + 1 in bread else None,
    }


async def costs_facts(db: AsyncSession, world: World) -> dict | None:
    """Week 4 so far: the quiet spell and the works, or None before the quiet
    spell has arrived."""
    lo, hi = 3 * T.DAYS_PER_WEEK + 1, 4 * T.DAYS_PER_WEEK
    quiet = await _beat(db, world, "demand_shock", lo, hi, "garments")
    if quiet is None:
        return None
    last_day = min(hi, world.world_day - 1)      # the last day with a close
    garments = await _closes(db, world, "garments", lo - 1, hi)
    enrolled = (~Player.is_npc, ~Player.is_visitor)
    works, owners = (await db.execute(
        select(func.count(Facility.id), func.count(func.distinct(Facility.player_id)))
        .join(Player, Player.id == Facility.player_id)
        .where(Facility.world_id == world.id, *enrolled))).one()
    idle_nights, idle_owners = (await db.execute(
        select(func.count(EconEvent.id), func.count(func.distinct(EconEvent.actor_player_id)))
        .join(Player, Player.id == EconEvent.actor_player_id)
        .where(EconEvent.world_id == world.id, EconEvent.kind == "facility_idle",
               EconEvent.world_day.between(lo, hi), *enrolled))).one()
    before = _last_on_or_before(garments, quiet)
    since = {d: v for d, v in garments.items() if d > quiet}
    return {
        "quiet_day": quiet, "last_day": last_day,
        "days_in": max(0, last_day - lo + 1),
        "garments_before": before,
        "garments_low": min((v["close"] for v in since.values()), default=None),
        "works": int(works or 0), "owners": int(owners or 0),
        "idle_nights": int(idle_nights or 0), "idle_owners": int(idle_owners or 0),
    }


# -- the curated text ---------------------------------------------------------------

def _plural(n: int, one: str, many: str | None = None) -> str:
    return f"{n:,} {one if n == 1 else (many or one + 's')}"


def _week3(f: dict, pb: dict) -> tuple[list[str], list[str], list[str]]:
    """(the week in one paragraph, what happened, discussion questions)."""
    story = [f"The drought reached the fields at the close of day {f['drought_day']}."]
    if f["grain_peak"] is not None and f["grain_peak"] > f["grain_pre"]:
        story.append(f"Grain, {f['grain_pre']} coppers that day, closed as high as "
                     f"{f['grain_peak']} on day {f['grain_peak_day']}.")
    elif f["grain_peak"] is not None:
        story.append(f"Grain closed at {f['grain_pre']} that day and no higher than "
                     f"{f['grain_peak']} afterwards: the class's own stores covered the gap.")
    if f["bread_peak"] is not None and f["bread_peak"] > f["cap"]:
        story.append(f"Bread followed one step downstream, from {f['cap']} to "
                     f"{f['bread_peak']} by day {f['bread_peak_day']}.")
    story.append(f"At the close of day {f['ceiling_day']} the Crown capped bread at its "
                 f"old price of {f['cap']}.")
    if f["capped_days"]:
        sold = (f"Over the {_plural(f['capped_days'], 'capped day')} "
                f"{_plural(f['capped_volume'], 'loaf', 'loaves')} changed hands")
        if f["capped_unfilled"]:
            sold += (f" and demand for {f['capped_unfilled']:,} more went unfilled: "
                     "a shortage with a number on it.")
            if f.get("bare_day"):
                sold += (f" On day {f['bare_day']} not one loaf was sold, with buyers for "
                         f"{f['bare_unfilled']:,} waiting.")
        else:
            sold += ", with no demand left unfilled: ask whether the cap was binding at all."
        story.append(sold)
    story.append(f"The Decree was repealed at the close of day {f['repeal_day']}.")
    if f["bread_after"] is not None and f["bread_after"] > f["cap"]:
        story.append(f"Bread closed at {f['bread_after']} the next day.")

    happened = [f"- **Day {f['drought_day']}**: the drought. Less grain reaches the market "
                "and the class's own fields yield less; flour and bread follow."]
    if f["bread_peak"] is not None and f["bread_peak"] > f["cap"]:
        happened.append(f"- **Day {f['bread_peak_day']}**: bread closes at {f['bread_peak']}, "
                        f"up from {f['cap']} before the drought.")
    happened.append(f"- **Day {f['ceiling_day']}**: the Bread Decree caps bread at {f['cap']}.")
    if f["capped_days"] and f["capped_unfilled"]:
        first, last = f.get("capped_first") or f["ceiling_day"] + 1, f.get("capped_last") or f["repeal_day"]
        happened.append(f"- **{'Day ' + str(first) if first == last else f'Days {first} to {last}'}**: "
                        f"{_plural(f['capped_volume'], 'loaf', 'loaves')} sold at the cap, "
                        f"demand for {f['capped_unfilled']:,} more unfilled"
                        + (f" (day {f['bare_day']}: none sold, {f['bare_unfilled']:,} unfilled)."
                           if f.get("bare_day") else "."))
    happened.append(f"- **Day {f['repeal_day']}**: the Decree is repealed.")

    questions = ["Trace the shock down the chain: drought, grain, flour, bread. Which curve "
                 "shifted in each market, and why does a shortage travel downstream?"]
    if f["capped_unfilled"]:
        questions.append(
            f"Under the Decree {_plural(f['capped_volume'], 'loaf', 'loaves')} were sold in "
            f"{_plural(f['capped_days'], 'day')} and demand for {f['capped_unfilled']:,} more "
            "went unfilled. Who got bread, and what rationed it if the price could not?")
    else:
        questions.append("Bread kept selling at the cap with no demand left unfilled. Was the "
                         "ceiling binding? How would you tell from the chart alone?")
    if f["bread_after"] is not None and f["bread_after"] > f["cap"]:
        questions.append(f"Bread closed at {f['bread_after']} the day after the repeal, against "
                         f"a cap of {f['cap']}. What had the ceiling been hiding, and why did "
                         "the price jump instead of drifting?")
    questions.append("Take one Shop Rush reveal: its chart shows every customer's budget, one "
                     "crowd at every price. Read two tags off it and say whether revenue rises "
                     "or falls between them, and what that says about elasticity there. Why "
                     "would two different days' rushes not answer the same question?")
    return story, happened, questions


def _week4(f: dict, pb: dict, drought: dict | None) -> tuple[list[str], list[str], list[str]]:
    story = [f"Week 4 has {_plural(f['days_in'], 'closed day')} so far."] if f["days_in"] else []
    story.append(f"A quiet spell began at the close of day {f['quiet_day']}: the town buys "
                 "fewer tools and garments for two days.")
    if f["garments_before"] is not None and f["garments_low"] is not None \
            and f["garments_low"] < f["garments_before"]:
        story.append(f"Garments, {f['garments_before']} before it, have closed as low as "
                     f"{f['garments_low']} since.")
    if f["works"]:
        works = (f"The class owns {_plural(f['works'], 'works', 'works')} between "
                 f"{_plural(f['owners'], 'student')}")
        if f["idle_nights"]:
            works += (f"; {_plural(f['idle_owners'], 'owner')} had one stand idle this week "
                      f"({_plural(f['idle_nights'], 'idle night')} in all).")
        else:
            works += ", and none has stood idle this week."
        story.append(works)
    story.append("That is the setting for this week's question: with revenue down, which "
                 "works should keep running, and which should go dark for a night?")

    happened = [f"- **Day {f['quiet_day']}**: the quiet spell. Demand for tools and garments "
                "falls for two days."]
    if drought and drought["bread_after"] is not None and drought["bread_after"] > drought["cap"]:
        happened.insert(0, f"- **Day {drought['bread_after_day']}**: the first day after the "
                           f"repeal. Bread closes at {drought['bread_after']} "
                           f"(the cap was {drought['cap']}).")
    if f["idle_nights"]:
        happened.append(f"- **This week**: {_plural(f['idle_nights'], 'night')} on which a works "
                        f"stood idle, across {_plural(f['idle_owners'], 'owner')}.")

    questions = []
    if f["idle_nights"]:
        questions.append("Take one works that stood idle this week. Was going dark the right "
                         "call? Compare that night's revenue with that night's avoidable costs.")
    questions += [
        "Sort a works' build cost, its nightly upkeep and tonight's inputs: which of them "
        "change if the works runs tonight? Only those belong in the decision to run.",
        "Have the owner of a works and a hand-crafter compare their cost per unit at five "
        "units and at twenty. Who is hurt more by a slow week?",
        "During the quiet spell, when is running at a loss still the right decision? Say it "
        "in terms of tonight's revenue and tonight's avoidable costs.",
    ]
    return story, happened, questions


def _line_day(text: str) -> int:
    """The day a curated bullet opens with ("- **Day 18**: ..."); bullets about
    the whole week sort last."""
    import re

    m = re.match(r"- \*\*Days? (\d+)", text)
    return int(m.group(1)) if m else 10_000


def _render(pb: dict, story: list[str], happened: list[str], questions: list[str],
            heading: str) -> str:
    from .playbook import (DAY_PRICE_NOTE, _forecast_questions, evidence_line, one_line,
                           present)

    lines = [f"# Lecture Playbook — Week {pb['week']}", f"*{pb['concept']}*", "",
             f"## {heading}", " ".join(story), "",
             "## What happened in your economy"]
    # The market's own detected moments stay (they are this world's, not
    # ours), filed by day among the scripted beats.
    rows = [(_line_day(text), 0, text) for text in happened]
    rows += [(int(item["day"]), 1,
              f"- **Day {item['day']}** ({item['kind']}): {one_line(item['summary'])}")
             for item in pb["what_happened"][:3]]
    lines += [text for _, _, text in sorted(rows, key=lambda r: (r[0], r[1]))]
    fs = pb.get("forecasts") or []
    if fs:
        calls, right = sum(f["calls"] for f in fs), sum(f["right"] for f in fs)
        lines += ["", "## Call It: what the class predicted",
                  f"- {_plural(len(fs), 'question')} resolved this week; the class made "
                  f"{calls} calls and {right} were right ({right / calls:.0%})."]
        # The lead discussion question quotes a Call It figure; say what it is.
        lead = _forecast_questions(fs)[:1]
        if lead and "day price" in lead[0]:
            lines.append(f"- {DAY_PRICE_NOTE}")
    shop = pb.get("shop")
    if shop:
        line = (f"- {shop['rushes']} Shop Rushes by {_plural(shop['students'], 'student')}: "
                f"{shop['walked']:,} customers walked away at the price tag")
        if shop["answered"]:
            line += (f", and the question after the rush was answered correctly "
                     f"{shop['correct']} times out of {shop['answered']}")
        lines += ["", "## On the shop floor", line + "."]
    lines += ["", "## Discussion questions"]
    # The class's most-missed forecast is live and specific: it leads.
    for n, q in enumerate((_forecast_questions(fs)[:1] + questions)[:5], 1):
        lines.append(f"{n}. {one_line(q, 600)}")
    if pb["misconceptions"]:
        lines += ["", "## Misconceptions to address (lowest class mastery)"]
        for m in pb["misconceptions"]:
            lines.append(f"- **{m['short']}** (class average {m['avg_mastery_pct']}%): "
                         f"{HOOKS.get(m['lo']) or m['text']}")
    ev = evidence_line(pb.get("evidence") or {})
    if ev:
        lines += ["", "## Where this week's evidence came from", f"- {ev}"]
    lines += ["", "## Suggested next moves"]
    lines += [f"- {s}" for s in pb["suggested_next"]]
    return present("\n".join(lines))


async def demo_playbook(db: AsyncSession, world: World, week: int,
                        live: dict | None = None) -> dict | None:
    """The curated playbook for a demo world's marquee week, or None (serve the
    live one). `live` is build_playbook's result when the caller has it."""
    if week not in CURATED_WEEKS:
        return None
    from .playbook import build_playbook

    drought = await drought_facts(db, world)
    if week == 3:
        if drought is None:
            return None
        pb = live or await build_playbook(db, world, week)
        story, happened, questions = _week3(drought, pb)
        heading = "The week in one paragraph"
    else:
        costs = await costs_facts(db, world)
        if costs is None:
            return None
        pb = live or await build_playbook(db, world, week)
        story, happened, questions = _week4(costs, pb, drought)
        heading = ("The week so far" if world.current_week == week
                   else "The week in one paragraph")
    return {**pb, "canned": True,
            "markdown": _render(pb, story, happened, questions, heading)}
