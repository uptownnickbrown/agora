"""The town project: a voluntary public good (the lighthouse).

From week five the class can put coppers into a fund. If the fund reaches its
target by the deadline, the lighthouse is built and EVERY merchant benefits
for the rest of term, whether or not they paid:

* the harbour holds a quarter more fish (the shared stock every angler draws
  on),
* the lamp lengthens the working day: every merchant wakes with a little more
  effort each dawn,
* a couple more walk-ins for every shop's rush (`town_perks`; live once the
  rush deals from it, see `walk_ins_live`).

If the fund falls short, every copper goes home at the deadline. Gifts are
public by name (the Crier and the Guild Hall list them); who gave NOTHING is
only ever a count. Giving buys no private return, which is the point: a
natural free-rider problem for the public-goods objective, and the late-game
coin sink.

Money: a gift is `adjust_coins(player, -n)` with a `project_contribution`
event; a refund is `adjust_coins(player, +n)` with `project_refund`. The fund
itself holds no coins: `TownProject.raised` is the sum of the live rows in
`project_contributions`, kept under the project row's lock.

Locking: `contribute` runs under the giver's own row lock and the shared
world gate, then locks the project row (always after the player row, and
nothing else under the shared gate locks the two in the other order). The
beats and `close_hook` run inside the daily close (exclusive gate, every
human locked). Reads never write.
"""
from __future__ import annotations

import logging
import math
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    CrierPost,
    EconEvent,
    Player,
    PlayerAchievement,
    ProjectContribution,
    TownProject,
    World,
)
from . import profile as profile_svc
from . import renown as renown_svc
from .common import GameError, adjust_coins, emit

log = logging.getLogger("agora.project")

LIVE = ("onboarding", "active", "tournament")
KEY = "lighthouse"
NAME = "The Lighthouse"

# Sizes fixed at the announcement (a beat's params can override any of them).
DEFAULTS = {
    "per_head": 400,       # the target is this many coppers per enrolled merchant (balance v3)
    "min_heads": 8,        # ... with a floor, so a tiny class still has a real target
    "harbour_pct": 25,     # the harbour's capacity grows by this much
    "effort": 3,           # extra effort every merchant wakes with, each dawn
    "walk_ins": 2,         # extra walk-ins in every shop's rush
    # The last call. A fund that dies twenty coppers short is the worst ending
    # a class project can have, and seeded classes kept landing there (4,780
    # and 4,240 of 4,800). On the last `match_days` day(s) the Guild adds
    # `match_pct` coppers to every hundred given, up to `match_cap_pct` of the
    # target in all: a class that has pulled most of the weight can finish it
    # with one more push, and a class that has not still cannot.
    "match_pct": 100,
    "match_days": 1,
    "match_cap_pct": 25,
}
MIN_GIFT = 10
GIFT_RENOWN = 5            # once per merchant: your name goes on the list
PATRON_ACHIEVEMENT = "lighthouse_patron"     # gave a fair share or more, and it was lit
FOUNDER_ACHIEVEMENT = "lighthouse_founder"   # the largest giver
ACHIEVEMENT_NAMES = {PATRON_ACHIEVEMENT: "Lighthouse Patron",
                     FOUNDER_ACHIEVEMENT: "Lighthouse Founder"}
TOWN_PERKS_KEY = "town_perks"                # World.config: what the lit lamp gives every shop

BLURB = ("A lamp on the point would bring more ships into harbour and light the lanes after "
         "dusk. The Guild will build it if the town puts up the coppers. Anyone may give, "
         "nobody has to, and the light will shine on every shop alike.")
REFUND_RULE = "If the fund falls short at the deadline, every copper goes home."


def match_terms(proj: TownProject, today: int) -> dict:
    """The Guild's last-call match for this fund, as plain numbers. A fund
    announced before the match existed takes the defaults. Pure."""
    params = proj.params or {}
    pct = int(params.get("match_pct", DEFAULTS["match_pct"]) or 0)
    days = int(params.get("match_days", DEFAULTS["match_days"]) or 0)
    cap = params.get("match_cap")
    if cap is None:
        cap = int(proj.target) * int(DEFAULTS["match_cap_pct"]) // 100
    cap = int(cap)
    by_day = {int(d): int(n) for d, n in (params.get("matched_by_day") or {}).items()}
    matched = sum(by_day.values())
    from_day = proj.deadline_day - max(0, days) + 1
    on = pct > 0 and days > 0 and cap > 0
    active = (on and proj.state == "open" and from_day <= today <= proj.deadline_day
              and matched < cap)
    return {"on": on, "pct": pct, "from_day": from_day, "to_day": proj.deadline_day,
            "active": active, "matched": matched, "cap": cap,
            "cap_left": max(0, cap - matched), "by_day": by_day}


def matched_through(proj: TownProject, day: int) -> int:
    by_day = (proj.params or {}).get("matched_by_day") or {}
    return sum(int(n) for d, n in by_day.items() if int(d) <= day)


def gift_needed(remaining: int, terms: dict) -> int:
    """The smallest gift that fills what the fund still needs today, counting
    the Guild's match when it is on."""
    remaining = max(0, int(remaining))
    if not terms["active"] or remaining <= 0:
        return remaining
    pct, left = terms["pct"], terms["cap_left"]
    gift = -(-remaining * 100 // (100 + pct))          # ceil: the match covers the rest
    if remaining - gift > left:                        # ... unless the Guild's purse runs out
        gift = remaining - left
    while gift < remaining and gift + min(left, gift * pct // 100) < remaining:
        gift += 1                                      # integer rounding of the match
    return min(gift, remaining)


def match_line(terms: dict, today: int) -> str | None:
    if not terms["on"]:
        return None
    # Said only while the match is on. Announced the day before ("on the last
    # day the Guild matches every gift"), it told a competitive class to wait,
    # and the fund filled before anyone could give into the match.
    if not terms["from_day"] <= today <= terms["to_day"]:
        return None
    rate = ("copper for copper" if terms["pct"] == 100
            else f"{terms['pct']} coppers for every hundred")
    return (f"Today the Guild matches every gift, {rate}, "
            f"up to {terms['cap']} coppers in all.")


# =============================================================================
# reads
# =============================================================================

async def current(db: AsyncSession, world: World) -> TownProject | None:
    """The world's town project (the most recently announced), or None."""
    return await db.scalar(
        select(TownProject).where(TownProject.world_id == world.id)
        .order_by(TownProject.announced_day.desc(), TownProject.created_at.desc()).limit(1))


def town_perks(world: World) -> dict:
    """What a lit lighthouse gives every shop: {"walk_ins": n, "effort": n},
    zeros until it is lit. Pure: reads World.config only, so the rush can call
    it without a query."""
    perks = (world.config or {}).get(TOWN_PERKS_KEY) or {}
    return {"walk_ins": int(perks.get("walk_ins") or 0), "effort": int(perks.get("effort") or 0)}


def with_town_perks(world: World, perks: dict) -> dict:
    """A copy of a shop's perk dict with the town's walk-ins added. The rush
    calls this where it reads the shop's dressing."""
    extra = town_perks(world)["walk_ins"]
    if not extra:
        return perks
    return {**perks, "walk_ins": int(perks.get("walk_ins") or 0) + extra}


def walk_ins_live() -> bool:
    """Is the walk-in perk actually dealt by the rush? True once some function
    in services/rush calls `with_town_perks` (or `town_perks`). The effects
    list only promises what the game delivers."""
    try:
        from . import rush as rush_svc
    except Exception:  # noqa: BLE001
        return False
    for obj in vars(rush_svc).values():
        code = getattr(obj, "__code__", None)
        if code is not None and ({"with_town_perks", "town_perks"} & set(code.co_names)):
            return True
    return False


def effects_of(params: dict) -> list[dict]:
    """The promise, in plain words, from the sizes fixed at the announcement."""
    out = [
        {"key": "harbour", "value": int(params.get("harbour_pct") or 0),
         "text": f"The harbour holds {int(params.get('harbour_pct') or 0)}% more fish."},
        {"key": "effort", "value": int(params.get("effort") or 0),
         "text": f"Every merchant wakes with {int(params.get('effort') or 0)} more effort "
                 "each dawn."},
    ]
    if walk_ins_live() and int(params.get("walk_ins") or 0) > 0:
        n = int(params["walk_ins"])
        out.append({"key": "walk_ins", "value": n,
                    "text": f"{n} more walk-ins in every shop's rush."})
    return [e for e in out if e["value"] > 0]


def _pct(raised: int, target: int) -> int:
    return max(0, min(100, (100 * raised) // max(1, target)))


async def _rows(db: AsyncSession, proj: TownProject) -> list[ProjectContribution]:
    return list((await db.scalars(
        select(ProjectContribution).where(ProjectContribution.project_id == proj.id)
        .order_by(ProjectContribution.created_at, ProjectContribution.id))).all())


async def gifts_on(db: AsyncSession, world: World, day: int) -> dict:
    """{"coins", "givers"} put into the town project on one world day."""
    row = (await db.execute(
        select(func.coalesce(func.sum(ProjectContribution.coins), 0),
               func.count(func.distinct(ProjectContribution.player_id)))
        .where(ProjectContribution.world_id == world.id,
               ProjectContribution.world_day == day))).one()
    return {"coins": int(row[0] or 0), "givers": int(row[1] or 0)}


async def forecast_facts(db: AsyncSession, world: World) -> dict | None:
    """What Call It may ask about: an OPEN fund with at least one full day of
    giving behind it. Public numbers only."""
    proj = await current(db, world)
    if proj is None or proj.state != "open" or world.world_day <= proj.announced_day:
        return None
    if world.world_day > proj.deadline_day:
        return None
    yesterday = await gifts_on(db, world, world.world_day - 1)
    return {"raised": int(proj.raised), "target": int(proj.target),
            "days_left": proj.deadline_day - world.world_day + 1,
            "givers_yesterday": yesterday["givers"], "coins_yesterday": yesterday["coins"]}


def _empty_view(world: World) -> dict:
    return {"exists": False, "state": "none", "key": None, "name": None, "today": world.world_day}


async def view(db: AsyncSession, world: World, player: Player) -> dict:
    """GET /project. Read-only."""
    proj = await current(db, world)
    if proj is None:
        return _empty_view(world)
    params = proj.params or {}
    rows = await _rows(db, proj)
    people = {p.id: p for p in (await db.scalars(
        select(Player).where(Player.world_id == world.id, Player.is_npc.is_(False)))).all()}
    teams = await profile_svc.teams_by_id(db, world)

    given: dict[uuid.UUID, int] = {}
    first_day: dict[uuid.UUID, int] = {}
    by_day: dict[int, int] = {}
    for r in rows:
        given[r.player_id] = given.get(r.player_id, 0) + r.coins
        first_day.setdefault(r.player_id, r.world_day)
        by_day[r.world_day] = by_day.get(r.world_day, 0) + r.coins

    def shown(pid: uuid.UUID) -> bool:
        p = people.get(pid)
        return p is not None and (not p.is_visitor or pid == player.id)

    givers = [{**profile_svc.identity_view(people[pid], teams), "coins": coins,
               "since_day": first_day[pid], "you": pid == player.id}
              for pid, coins in given.items() if shown(pid)]
    givers.sort(key=lambda g: (-g["coins"], g["merchant"], g["player_id"]))
    hidden = sum(coins for pid, coins in given.items() if not shown(pid))
    enrolled = [p for p in people.values() if not p.is_visitor]
    silent = sum(1 for p in enrolled if p.id not in given)

    terms = match_terms(proj, world.world_day)
    running, history = 0, []
    for day in sorted(set(by_day) | set(terms["by_day"])):
        added = terms["by_day"].get(day, 0)
        running += by_day.get(day, 0) + added
        history.append({"day": day, "coins": by_day.get(day, 0), "matched": added,
                        "raised": running})

    mine = given.get(player.id, 0)
    my_rows = [r for r in rows if r.player_id == player.id]
    remaining = max(0, proj.target - proj.raised)
    needed = gift_needed(remaining, terms)
    can_give = (proj.state == "open" and world.state in LIVE and remaining > 0
                and world.world_day <= proj.deadline_day)
    fair = int(params.get("fair_share") or 0)
    return {
        "exists": True, "key": proj.key, "name": params.get("name") or NAME,
        "state": proj.state, "blurb": BLURB, "refund_rule": REFUND_RULE,
        "target": int(proj.target), "raised": int(proj.raised),
        "pct": _pct(proj.raised, proj.target), "remaining": remaining,
        "today": world.world_day, "announced_day": proj.announced_day,
        "deadline_day": proj.deadline_day,
        "days_left": (max(0, proj.deadline_day - world.world_day + 1)
                      if proj.state == "open" else 0),
        "light_day": int(params["light_day"]) + 1 if params.get("light_day") is not None else None,
        "funded_day": proj.funded_day, "lit_day": proj.lit_day,
        "effects": effects_of(params),
        "merchants": len(enrolled), "fair_share": fair,
        "givers": givers, "givers_count": len(given), "silent": silent, "others": hidden,
        "history": history,
        # The Guild's last-call match. `gift_to_finish` is the gift that would
        # fill the fund right now (smaller than `remaining` while the match is on).
        "match": {"on": terms["on"], "active": terms["active"] and can_give,
                  "pct": terms["pct"], "from_day": terms["from_day"],
                  "to_day": terms["to_day"], "matched": terms["matched"],
                  "cap": terms["cap"], "cap_left": terms["cap_left"],
                  "line": match_line(terms, world.world_day) if proj.state == "open" else None},
        "gift_to_finish": needed if can_give else 0,
        "me": {
            "given": mine, "gifts": len(my_rows),
            "refunded": sum(r.coins for r in my_rows if r.refunded),
            "can_give": can_give, "min": min(MIN_GIFT, needed) if can_give else 0,
            "max": min(int(player.coins), needed) if can_give else 0,
            "fair_share_met": fair > 0 and mine >= fair,
        },
    }


async def instructor_view(db: AsyncSession, world: World) -> dict:
    """The fund and every enrolled merchant's contribution, including the
    merchants who gave nothing. Demo visitors are left out. Read-only."""
    proj = await current(db, world)
    if proj is None:
        return {"exists": False, "state": "none"}
    params = proj.params or {}
    rows = await _rows(db, proj)
    people = (await db.scalars(
        select(Player).where(Player.world_id == world.id, Player.is_npc.is_(False),
                             Player.is_visitor.is_(False)))).all()
    teams = await profile_svc.teams_by_id(db, world)
    given: dict[uuid.UUID, list[ProjectContribution]] = {}
    for r in rows:
        given.setdefault(r.player_id, []).append(r)
    enrolled_ids = {p.id for p in people}
    merchants = []
    for p in people:
        mine = given.get(p.id, [])
        total = sum(r.coins for r in mine)
        merchants.append({
            "player_id": str(p.id), "merchant": p.merchant_name,
            "house": teams[p.team_id].name if p.team_id in teams else None,
            "coins": total, "gifts": len(mine),
            "first_day": min((r.world_day for r in mine), default=None),
            "last_day": max((r.world_day for r in mine), default=None),
            "share_pct": round(100 * total / proj.raised, 1) if proj.raised else 0.0,
            "refunded": any(r.refunded for r in mine),
        })
    merchants.sort(key=lambda m: (-m["coins"], m["merchant"]))
    by_house: dict[str, dict] = {}
    for m in merchants:
        h = by_house.setdefault(m["house"] or "No house",
                                {"house": m["house"] or "No house", "coins": 0, "givers": 0,
                                 "members": 0})
        h["coins"] += m["coins"]
        h["members"] += 1
        h["givers"] += 1 if m["coins"] > 0 else 0
    givers = [m for m in merchants if m["coins"] > 0]
    top3 = sum(m["coins"] for m in givers[:3])
    return {
        "exists": True, "key": proj.key, "name": params.get("name") or NAME,
        "state": proj.state, "target": int(proj.target), "raised": int(proj.raised),
        "pct": _pct(proj.raised, proj.target),
        "announced_day": proj.announced_day, "deadline_day": proj.deadline_day,
        "funded_day": proj.funded_day, "lit_day": proj.lit_day, "today": world.world_day,
        "effects": effects_of(params), "fair_share": int(params.get("fair_share") or 0),
        "enrolled": len(people), "givers": len(givers),
        "non_givers": len(people) - len(givers),
        "top3_share_pct": round(100 * top3 / proj.raised, 1) if proj.raised else 0.0,
        "visitor_coins": sum(r.coins for r in rows if r.player_id not in enrolled_ids),
        "matched": match_terms(proj, world.world_day)["matched"],
        "merchants": merchants,
        "houses": sorted(by_house.values(), key=lambda h: (-h["coins"], h["house"])),
    }


# =============================================================================
# the one student action
# =============================================================================

async def contribute(db: AsyncSession, world: World, player: Player, coins) -> dict:
    """POST /project/contribute. A gift of whole coppers; capped at what the
    fund still needs (the response says how much was taken)."""
    if isinstance(coins, bool) or not isinstance(coins, int):
        raise GameError("give a whole number of coppers")
    if world.state not in LIVE:
        raise GameError("the town is not taking gifts right now")
    proj = await current(db, world)
    if proj is None:
        raise GameError("the town has no project to give to yet")
    # The fund is shared: lock its row (after the giver's own, taken by the
    # request) and re-read it, so two gifts at once cannot overshoot the target.
    await db.flush()
    proj = await db.scalar(
        select(TownProject).where(TownProject.id == proj.id).with_for_update()
        .execution_options(populate_existing=True))
    if proj.state != "open" or world.world_day > proj.deadline_day:
        raise GameError({
            "funded": "The fund is full. The lighthouse is being built.",
            "lit": "The lighthouse is lit. It needs no more coppers.",
            "failed": "The fund closed short of its target and every copper went home.",
        }.get(proj.state, "the fund is closed"))
    remaining = proj.target - proj.raised
    if remaining <= 0:
        raise GameError("The fund is full.")
    terms = match_terms(proj, world.world_day)
    needed = gift_needed(remaining, terms)
    floor = min(MIN_GIFT, needed)
    if coins < floor:
        raise GameError(f"the smallest gift is {floor} coppers")
    taken = min(coins, needed)
    # The Guild's share: its own coppers, never a merchant's, so nothing is
    # minted into a purse and a failed fund refunds only what merchants gave.
    matched = 0
    if terms["active"]:
        matched = max(0, min(taken * terms["pct"] // 100, terms["cap_left"],
                             remaining - taken))
    adjust_coins(player, -taken)            # refuses if the purse is short
    first_gift = not await db.scalar(
        select(func.count()).select_from(ProjectContribution).where(
            ProjectContribution.project_id == proj.id,
            ProjectContribution.player_id == player.id))
    db.add(ProjectContribution(world_id=world.id, project_id=proj.id, player_id=player.id,
                               world_day=world.world_day, coins=taken))
    proj.raised += taken + matched
    if matched:
        by_day = dict((proj.params or {}).get("matched_by_day") or {})
        key = str(world.world_day)
        by_day[key] = int(by_day.get(key) or 0) + matched
        proj.params = {**(proj.params or {}), "matched_by_day": by_day}
    funded = proj.raised >= proj.target
    await emit(db, world, "project_contribution",
               {"project": proj.key, "coins": taken, "matched": matched,
                "raised": int(proj.raised), "target": int(proj.target)}, actor=player.id)
    renown = None
    if first_gift:
        renown = await renown_svc.award(db, world, player, GIFT_RENOWN, "project_gift")
    if funded:
        proj.state = "funded"
        proj.funded_day = world.world_day
        givers = await db.scalar(
            select(func.count(func.distinct(ProjectContribution.player_id))).where(
                ProjectContribution.project_id == proj.id)) or 0
        await emit(db, world, "project_funded",
                   {"project": proj.key, "raised": int(proj.raised), "givers": int(givers)},
                   actor=player.id)
        light = (proj.params or {}).get("light_day")
        when = ("It will be lit "
                + (f"at the close of day {light}." if light is not None else "soon."))
        db.add(CrierPost(
            world_id=world.id, world_day=world.world_day, kind="news",
            title="The lighthouse fund is full!",
            body=(f"{givers} merchant{'s' if givers != 1 else ''} put up "
                  f"{proj.raised - match_terms(proj, world.world_day)['matched']} coppers "
                  "between them"
                  + (f", the Guild added {match_terms(proj, world.world_day)['matched']}"
                     if match_terms(proj, world.world_day)["matched"] else "")
                  + f", and {player.merchant_name} laid the last one down. {when}\n"
                  "The light will shine on every shop in town, the givers' and everyone "
                  "else's.")))
    player.last_active_day = world.world_day
    await db.flush()
    return {"taken": taken, "asked": coins, "matched": matched, "funded": funded,
            "coins": int(player.coins),
            "renown": ({"gained": renown["amount"], "total": renown["renown"],
                        "rank": renown["rank"], "rank_up": renown["rank_up"]}
                       if renown else None),
            "project": await view(db, world, player)}


# =============================================================================
# the beats (inside the daily close)
# =============================================================================

async def announce(db: AsyncSession, world: World, params: dict | None = None,
                   headline: str | None = None) -> TownProject:
    """The `project_announce` beat: open the fund. It fires at a close, so the
    first day of giving is tomorrow. Idempotent per world and key."""
    p = {**DEFAULTS, **(params or {})}
    key = str(p.get("key") or KEY)
    existing = await db.scalar(select(TownProject).where(
        TownProject.world_id == world.id, TownProject.key == key))
    if existing is not None:
        return existing
    enrolled = int(await db.scalar(
        select(func.count()).select_from(Player).where(
            Player.world_id == world.id, Player.is_npc.is_(False),
            Player.is_visitor.is_(False))) or 0)
    heads = max(int(p["min_heads"]), enrolled)
    target = int(p.get("target") or int(p["per_head"]) * heads)
    opens = world.world_day + 1
    deadline = int(p.get("deadline_day") or opens + 9)
    light = int(p.get("light_day") or deadline + 2)
    proj = TownProject(
        world_id=world.id, key=key, state="open", target=target, raised=0,
        announced_day=opens, deadline_day=max(deadline, opens), funded_day=None, lit_day=None,
        params={"name": p.get("name") or NAME, "per_head": int(p["per_head"]),
                "heads": heads, "fair_share": math.ceil(target / max(1, heads)),
                "harbour_pct": int(p["harbour_pct"]), "effort": int(p["effort"]),
                "walk_ins": int(p["walk_ins"]), "light_day": max(light, deadline),
                "match_pct": int(p["match_pct"]), "match_days": int(p["match_days"]),
                "match_cap": target * int(p["match_cap_pct"]) // 100})
    db.add(proj)
    await db.flush()
    days = proj.deadline_day - opens + 1
    last_call = match_line(match_terms(proj, world.world_day), world.world_day)
    db.add(CrierPost(
        world_id=world.id, world_day=world.world_day, kind="event",
        title=headline or "The town means to build a lighthouse",
        body=(f"The Guild will raise a lamp on the point if the town puts up {target} coppers "
              f"within {days} days. Give what you like at the Guild Hall, or nothing at all: "
              "names go in the Crier, and the light will shine on every shop alike.\n"
              f"{' '.join(e['text'] for e in effects_of(proj.params))} {REFUND_RULE}"
              + (f" {last_call}" if last_call else ""))))
    await emit(db, world, "project_announced",
               {"project": key, "target": target, "opens_day": opens,
                "deadline_day": proj.deadline_day, "light_day": proj.params["light_day"]})
    return proj


async def deadline(db: AsyncSession, world: World, proj: TownProject | None = None) -> bool:
    """The `project_deadline` beat: an unfunded project closes and every gift
    goes home. Returns True if it failed here. Idempotent."""
    proj = proj or await current(db, world)
    if proj is None or proj.state != "open":
        return False
    if proj.raised >= proj.target:          # belt and braces: `contribute` already flips it
        proj.state, proj.funded_day = "funded", world.world_day
        return False
    rows = [r for r in await _rows(db, proj) if not r.refunded]
    owed: dict[uuid.UUID, int] = {}
    for r in rows:
        owed[r.player_id] = owed.get(r.player_id, 0) + r.coins
        r.refunded = True
    for pid in sorted(owed, key=str):
        giver = await db.get(Player, pid)      # locked and fresh since the close began
        if giver is None:
            continue
        adjust_coins(giver, owed[pid])
        await emit(db, world, "project_refund", {"project": proj.key, "coins": owed[pid]},
                   actor=pid)
    proj.state = "failed"
    total = sum(owed.values())
    await emit(db, world, "project_failed",
               {"project": proj.key, "raised": int(proj.raised), "target": int(proj.target),
                "refunded": total, "givers": len(owed)})
    silent = max(0, int((proj.params or {}).get("heads") or 0) - len(owed))
    db.add(CrierPost(
        world_id=world.id, world_day=world.world_day, kind="event",
        title="The lighthouse fund falls short",
        body=(f"The fund closed at {proj.raised} of {proj.target} coppers. "
              + (f"{len(owed)} merchant{'s' if len(owed) != 1 else ''} gave"
                 if owed else "Nobody gave")
              + (f" and {silent} waited for someone else to." if silent else ".")
              + " Every copper has gone home, and the point stays dark.")))
    return True


async def light(db: AsyncSession, world: World, proj: TownProject | None = None) -> bool:
    """The `project_light` beat: a funded lighthouse is lit, for good. The
    effect is live from tomorrow. Idempotent."""
    proj = proj or await current(db, world)
    if proj is None:
        return False
    if proj.state == "open":
        await deadline(db, world, proj)
    if proj.state != "funded":
        return False
    from . import fun as fun_svc       # late: fun imports half the game

    params = dict(proj.params or {})
    cfg = dict(world.config or {})
    before = int(fun_svc.fish_capacity(world))
    after = before + (before * int(params.get("harbour_pct") or 0)) // 100
    cfg["fish_capacity"] = after
    cfg[TOWN_PERKS_KEY] = {"walk_ins": int(params.get("walk_ins") or 0),
                           "effort": int(params.get("effort") or 0), "source": proj.key}
    world.config = cfg                 # reassigned: JSON change tracking
    proj.state = "lit"
    proj.lit_day = world.world_day + 1
    proj.params = {**params, "harbour_before": before, "harbour_after": after}

    # Thanks, by name: a fair share or more makes a Patron; the largest gift a Founder.
    given: dict[uuid.UUID, int] = {}
    for r in await _rows(db, proj):
        given[r.player_id] = given.get(r.player_id, 0) + r.coins
    fair = int(params.get("fair_share") or 0)
    ranked = sorted(given.items(), key=lambda kv: (-kv[1], str(kv[0])))
    names = []
    for i, (pid, coins) in enumerate(ranked):
        giver = await db.get(Player, pid)
        if giver is None or giver.is_npc:
            continue
        if fair and coins >= fair:
            await fun_svc._award(db, world, giver, PATRON_ACHIEVEMENT)
        if i == 0:
            await fun_svc._award(db, world, giver, FOUNDER_ACHIEVEMENT)
        if not giver.is_visitor and len(names) < 3:
            names.append(f"{giver.merchant_name} ({coins})")
    silent = max(0, int(params.get("heads") or 0) - len(given))
    await emit(db, world, "project_lit",
               {"project": proj.key, "lit_day": proj.lit_day, "givers": len(given),
                "harbour_before": before, "harbour_after": after,
                "effort": int(params.get("effort") or 0),
                "walk_ins": int(params.get("walk_ins") or 0)})
    db.add(CrierPost(
        world_id=world.id, world_day=world.world_day, kind="event",
        title="The lighthouse is lit!",
        body=("The lamp on the point burns from tonight. "
              + " ".join(e["text"] for e in effects_of(proj.params))
              + (f"\nThe largest gifts came from {', '.join(names)}." if names else "")
              + (f" {silent} merchant{'s' if silent != 1 else ''} gave nothing and will "
                 "enjoy the light all the same." if silent else ""))))
    return True


async def close_hook(db: AsyncSession, world: World) -> dict | None:
    """Daily close, after effort has regenerated: settle a project whose
    deadline or lighting day has come (the beats usually got there first),
    and pay the lit lamp's daily effect to every merchant."""
    proj = await current(db, world)
    if proj is None:
        return None
    params = proj.params or {}
    if proj.state == "open" and world.world_day >= proj.deadline_day:
        await deadline(db, world, proj)
    terms = match_terms(proj, world.world_day + 1)
    if (proj.state == "open" and terms["on"] and world.world_day + 1 == terms["from_day"]
            and not params.get("match_called")):
        # Tomorrow the match begins: cry it, once.
        proj.params = {**params, "match_called": world.world_day}
        params = proj.params
        short = max(0, int(proj.target) - int(proj.raised))
        rate = "copper for copper" if terms["pct"] == 100 else f"{terms['pct']} to the hundred"
        db.add(CrierPost(
            world_id=world.id, world_day=world.world_day, kind="event",
            title="Last call for the lighthouse",
            body=(f"The fund stands at {proj.raised} of {proj.target} coppers, {short} short, "
                  f"and it closes at the bell on day {terms['to_day']}. On day "
                  f"{terms['to_day']}, the last, the Guild matches every gift, {rate}, up to "
                  f"{terms['cap_left']} coppers. {REFUND_RULE}")))
        await emit(db, world, "project_last_call",
                   {"project": proj.key, "raised": int(proj.raised),
                    "target": int(proj.target), "match_pct": terms["pct"],
                    "cap": terms["cap_left"]})
    if proj.state == "funded" and world.world_day >= int(params.get("light_day") or 0):
        await light(db, world, proj)
    if proj.state != "lit":
        return {"state": proj.state}
    bonus = int((proj.params or {}).get("effort") or 0)
    lifted = 0
    if bonus > 0:
        cap = T.BALANCE["effort_cap"]
        humans = (await db.scalars(select(Player).where(
            Player.world_id == world.id, Player.is_npc.is_(False)))).all()
        for p in humans:               # locked and fresh since the close began
            new = min(cap, int(p.effort) + bonus)
            if new > p.effort:
                p.effort = new
                lifted += 1
        await emit(db, world, "project_effect",
                   {"project": proj.key, "effort": bonus, "merchants": lifted})
    return {"state": "lit", "effort": bonus, "merchants": lifted}


async def close_hook_safe(db: AsyncSession, world: World) -> dict | None:
    """`close_hook` in its own savepoint: the project must never stop the close."""
    try:
        async with db.begin_nested():
            return await close_hook(db, world)
    except Exception:  # noqa: BLE001 - the day goes on
        log.exception("project: could not settle day %s of world %s", world.world_day, world.id)
        # The rolled-back savepoint expired what it touched: re-read the world
        # and the players the rest of the close goes on to settle.
        from . import locking

        await db.refresh(world)
        await locking.lock_world_humans(db, world)
        return None


# =============================================================================
# the dawn report and the Crier
# =============================================================================

_NEWS = {"project_announced": "announced", "project_funded": "funded",
         "project_failed": "failed", "project_lit": "lit"}


async def _day_news(db: AsyncSession, world: World, day: int) -> str | None:
    kinds = (await db.scalars(
        select(EconEvent.kind).where(EconEvent.world_id == world.id,
                                     EconEvent.world_day == day,
                                     EconEvent.kind.in_(tuple(_NEWS))))).all()
    for kind in ("project_lit", "project_failed", "project_funded", "project_announced"):
        if kind in kinds:
            return _NEWS[kind]
    return None


async def dawn_block(db: AsyncSession, world: World, player: Player, day: int) -> dict | None:
    """The town project on closed day `day`, for one merchant: None before it
    was announced. Read-only."""
    proj = await current(db, world)
    if proj is None or day < proj.announced_day - 1:
        return None
    rows = await _rows(db, proj)
    raised = sum(r.coins for r in rows if r.world_day <= day) + matched_through(proj, day)
    that_day = [r for r in rows if r.world_day == day]
    news = await _day_news(db, world, day)
    terms = match_terms(proj, day + 1)
    lit = proj.lit_day is not None and proj.lit_day <= day + 1
    # Was the fund still open on that day? (Then every dawn shows where it stands.)
    open_then = (proj.announced_day <= day <= proj.deadline_day
                 and (proj.funded_day is None or day <= proj.funded_day))
    if not (news or that_day or lit or open_then):
        return None
    refunds = (await db.scalars(
        select(EconEvent.payload).where(EconEvent.world_id == world.id,
                                        EconEvent.world_day == day,
                                        EconEvent.kind == "project_refund",
                                        EconEvent.actor_player_id == player.id))).all()
    refund = sum(int((p or {}).get("coins") or 0) for p in refunds)
    params = proj.params or {}
    earned = set((await db.scalars(select(PlayerAchievement.achievement_id).where(
        PlayerAchievement.player_id == player.id, PlayerAchievement.world_day == day,
        PlayerAchievement.achievement_id.in_((PATRON_ACHIEVEMENT, FOUNDER_ACHIEVEMENT))))).all())
    return {
        "key": proj.key, "name": params.get("name") or NAME, "news": news,
        "target": int(proj.target), "raised": raised, "pct": _pct(raised, proj.target),
        "deadline_day": proj.deadline_day,
        "days_left": max(0, proj.deadline_day - day) if not lit and news != "failed" else 0,
        "day": {"coins": sum(r.coins for r in that_day),
                "givers": len({r.player_id for r in that_day}),
                "matched": terms["by_day"].get(day, 0),
                "mine": sum(r.coins for r in that_day if r.player_id == player.id)},
        # This morning is the last call: the Guild matches today's gifts.
        "last_call": bool(terms["on"] and proj.state == "open"
                          and terms["from_day"] <= day + 1 <= terms["to_day"]),
        "match_line": (match_line(terms, day + 1)
                       if terms["on"] and proj.state == "open"
                       and terms["from_day"] <= day + 1 <= terms["to_day"] else None),
        "given": sum(r.coins for r in rows if r.player_id == player.id and r.world_day <= day),
        "refund": refund,
        "lit": lit, "effort_bonus": int(params.get("effort") or 0) if lit else 0,
        "effects": effects_of(params) if (lit or news in ("announced", "funded")) else [],
        "patron": PATRON_ACHIEVEMENT in earned, "founder": FOUNDER_ACHIEVEMENT in earned,
    }


async def crier_facts(db: AsyncSession, world: World, day: int) -> dict | None:
    """The fund on closed day `day` as plain data for the Crier's composer.
    None when there is nothing to print (no project, or long settled)."""
    proj = await current(db, world)
    if proj is None or day < proj.announced_day:
        return None
    if proj.state in ("lit", "failed", "funded") and (proj.funded_day or proj.deadline_day) < day:
        return None
    if proj.state == "open" and day > proj.deadline_day:
        return None
    rows = await _rows(db, proj)
    raised = sum(r.coins for r in rows if r.world_day <= day) + matched_through(proj, day)
    that_day: dict[uuid.UUID, int] = {}
    for r in rows:
        if r.world_day == day:
            that_day[r.player_id] = that_day.get(r.player_id, 0) + r.coins
    top = max(that_day.items(), key=lambda kv: (kv[1], str(kv[0])), default=None)
    filled = proj.funded_day == day and proj.state in ("funded", "lit")
    last = next((r.player_id for r in reversed(rows) if r.world_day == day), None) if filled else None
    return {
        # Findings-guild 5: the day the fund filled is the town's own story.
        "funded_today": filled, "finisher_id": last,
        "matched_today": matched_through(proj, day) - matched_through(proj, day - 1),
        "light_day": (proj.params or {}).get("light_day"),
        "state": proj.state, "target": int(proj.target), "raised": raised,
        "pct": _pct(raised, proj.target),
        "day_coins": sum(that_day.values()), "day_givers": len(that_day),
        "top_id": top[0] if top else None, "top_coins": top[1] if top else 0,
        "givers_total": len({r.player_id for r in rows if r.world_day <= day}),
        "days_left": max(0, proj.deadline_day - day),
    }
