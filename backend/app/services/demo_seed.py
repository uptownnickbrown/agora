"""Furnish a freshly minted demo visitor with a lived-in mid-course state.

A visitor who lands in the demo world at week 4 should look like someone who
has been playing since week 1: a named shop with a face behind the counter, a
rank earned over weeks, last night's till, a couple of facilities humming, a
mastery profile with strengths and one wobble, a puzzle streak worth
protecting, and a dawn report waiting to be opened. Each visitor gets their
OWN copy of this state (minted per click), so there is no shared-account
concurrency to worry about: two visitors can never clobber each other's shop.

The classmates the visitor meets are dressed too (`dress_classmates`): the
seeded students get shop names, portraits and renown that fit the history the
simulation gave them, so boards and Shop Row read as a real class.

Everything here writes through the same tables the real services use; nothing
is minted off-ledger that the daily close would choke on.
"""
from __future__ import annotations

import random

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    EconEvent,
    Facility,
    MasteryEstimate,
    Player,
    PlayerAchievement,
    PlayerDayStat,
    ShopListing,
    Streak,
    World,
)
from ..pedagogy.bank import LEARNING_OBJECTIVES
from . import profile as profile_svc
from . import renown as renown_svc
from .common import get_inventory
from .fun import award

# aptitude -> (raw producer facility, one processing facility downstream)
FACILITY_PLAN = {
    "grain": ("farm", "mill"),
    "wool": ("pasture", "loom"),
    "wood": ("woodlot", "bakery"),
}
# aptitude -> the crafted good their shop is known for
CRAFTED_GOOD = {"grain": "flour", "wool": "cloth", "wood": "bread"}


def _mastery_profile(rng: random.Random, week: int) -> dict[str, float]:
    """Percent mastery per LO: old weeks strong, last week developing, the
    current week mostly unassessed, and always exactly one honest wobble
    (the 'practice a weak objective' demo story needs a red bar)."""
    profile: dict[str, float] = {}
    for lo in LEARNING_OBJECTIVES.values():
        if lo.week > week:
            continue
        age = week - lo.week
        if age >= 2:
            if rng.random() > 0.92:
                continue  # a rare old blank keeps "not yet assessed" honest
            pct = rng.gauss(78, 10)
        elif age == 1:
            if rng.random() > 0.85:
                continue
            pct = rng.gauss(64, 14)
        else:
            if rng.random() > 0.35:
                continue  # this week's objectives are mostly still ahead
            pct = rng.gauss(52, 12)
        # Floor keeps non-wobble cells out of the red, with jitter so a run
        # of clamped rolls doesn't read as a suspicious row of identical 42s.
        profile[lo.id] = max(42.0 + rng.uniform(0, 9), min(96.0, pct))
    if profile:
        wobble = rng.choice(sorted(profile))
        profile[wobble] = rng.uniform(26, 38)
    return profile


async def furnish_visitor(db: AsyncSession, world: World, player: Player) -> None:
    rng = random.Random(str(player.id))
    aptitude = player.aptitude_good or "wool"
    crafted = CRAFTED_GOOD.get(aptitude, "cloth")

    # -- purse and pantry: a mid-course merchant, not a day-one one ----------
    player.coins = 380 + rng.randrange(0, 240)
    player.last_active_day = world.world_day
    for good_id, qty in {
        aptitude: 14 + rng.randrange(0, 10),
        crafted: 4 + rng.randrange(0, 5),
        "bread": 3 + rng.randrange(0, 4),
        "fish": 2 + rng.randrange(0, 3),
    }.items():
        inv = await get_inventory(db, world.id, player.id, good_id)
        inv.qty += qty

    # -- facilities: fixed costs already sunk, working every night -----------
    producer, processor = FACILITY_PLAN.get(aptitude, ("pasture", "loom"))
    works = [Facility(world_id=world.id, player_id=player.id, kind=producer,
                      tier=2, workers=2),
             Facility(world_id=world.id, player_id=player.id, kind=processor,
                      tier=1)]
    db.add_all(works)

    # -- the shop: stocked shelves, real sales history, last night's till ----
    anchor = {g.id: g.anchor for g in T.GOODS.values()}
    shelf = [
        (crafted, int(anchor.get(crafted, 40) * 1.1), 5 + rng.randrange(0, 4),
         18 + rng.randrange(0, 18)),
        (aptitude, anchor.get(aptitude, 20), 7 + rng.randrange(0, 4),
         26 + rng.randrange(0, 22)),
    ]
    for good_id, price, qty, sold_total in shelf:
        db.add(ShopListing(world_id=world.id, player_id=player.id,
                           good_id=good_id, price=price, qty=qty,
                           sold_total=sold_total))
        # Yesterday's passersby, so "sold last night" and the till banner are
        # live from the first pageview.
        db.add(EconEvent(world_id=world.id, world_day=world.world_day - 1,
                         kind="shop_sale", actor_player_id=player.id,
                         payload={"good": good_id, "qty": 2 + rng.randrange(0, 3),
                                  "price": price}))

    # -- streaks worth protecting and a little swagger ------------------------
    db.add(Streak(world_id=world.id, player_id=player.id, kind="puzzle",
                  count=4, best=6, last_day=world.world_day - 1))
    db.add(Streak(world_id=world.id, player_id=player.id, kind="login",
                  count=5, best=7, last_day=world.world_day - 1))
    for achievement in ("traveling_merchant", "first_trade", "silver_tongue"):
        await award(db, world, player, achievement)

    # -- mastery: what six weeks of tutor checks would have left behind ------
    for lo_id, pct in _mastery_profile(rng, world.current_week).items():
        db.add(MasteryEstimate(world_id=world.id, player_id=player.id,
                               lo_id=lo_id, score=round(pct * 10),
                               attempts=2 + rng.randrange(0, 4)))

    # -- classmates first, so the visitor's sign does not clash with theirs --
    await dress_classmates(db, world)

    # -- identity: a name over the door, a face, a rank that took weeks ------
    taken = await _taken_shop_names(db, world)
    player.shop_name = profile_svc.banked_shop_name(
        f"visitor:{player.merchant_name}:{rng.random()}", taken)
    player.portrait = rng.choice(profile_svc.PORTRAITS)
    # The three achievements above already paid their renown; the rest is the
    # errands a steady merchant would have ticked off since week 1.
    await renown_svc.award(db, world, player,
                           round(world.world_day * rng.uniform(16, 24)),
                           "demo_furnish")

    # -- a purse in the thick of the class, so there are rivals either side ----
    await _match_the_class(db, world, player, rng)

    # -- last night, as the dawn report will tell it ----------------------------
    await _write_yesterday(db, world, player, works, rng)


async def _match_the_class(db: AsyncSession, world: World, player: Player,
                           rng: random.Random) -> None:
    """Top the visitor's purse up to about the class median net worth. A
    drop-in who lands dead last on a board they cannot climb in one visit has
    nobody to chase; mid-table has a rival ahead and one behind. Never lowers
    the purse, and does nothing in an empty class."""
    from . import stats as stats_svc

    await db.flush()
    worths = await stats_svc.world_net_worths(db, world)
    classmates = (
        await db.scalars(select(Player.id).where(
            Player.world_id == world.id, ~Player.is_npc, ~Player.is_visitor))
    ).all()
    class_worths = sorted(worths[pid] for pid in classmates if pid in worths)
    if not class_worths:
        return
    target = round(class_worths[len(class_worths) // 2] * rng.uniform(0.9, 1.02))
    mine = await stats_svc.net_worth(db, world, player)
    if target > mine:
        player.coins += target - mine


async def _taken_shop_names(db: AsyncSession, world: World) -> set[str]:
    names = (
        await db.scalars(select(Player.shop_name).where(
            Player.world_id == world.id, Player.shop_name.is_not(None)))
    ).all()
    return {n.lower() for n in names}


async def _write_yesterday(db: AsyncSession, world: World, player: Player,
                           works: list[Facility], rng: random.Random) -> None:
    """Give the visitor a yesterday: the works ran, and the day-stat rows the
    dawn report compares (so the first thing they can open is a real reveal
    with a till, a works line, a worth delta and a place in the class)."""
    from . import stats as stats_svc
    from .production import facility_output

    yesterday = world.world_day - 1
    if yesterday < 0:
        return
    for fac in works:
        fdef = T.FACILITIES[fac.kind]
        db.add(EconEvent(
            world_id=world.id, world_day=yesterday, kind="production",
            actor_player_id=player.id,
            payload={"kind": fac.kind, "qty": facility_output(fac, fdef, 0),
                     "upkeep": fdef.upkeep[fac.tier - 1],
                     "wages": fac.workers * T.BALANCE["worker_wage_per_day"],
                     "emissions": 0}))
    await db.flush()
    worth = await stats_svc.net_worth(db, world, player)
    for day, factor in ((yesterday, 1.0), (yesterday - 1, rng.uniform(0.9, 0.97))):
        if day < 0:
            continue
        db.add(PlayerDayStat(world_id=world.id, player_id=player.id, world_day=day,
                             coins=round(player.coins * factor),
                             net_worth=round(worth * factor), participation=0))


async def dress_classmates(db: AsyncSession, world: World) -> int:
    """Give every enrolled student who has not chosen for themselves a shop
    name, a portrait and renown in keeping with what they have done. Safe to
    call again: a student who already has a portrait or a shop name is left
    alone. Returns how many were dressed.

    Deterministic per world seed and merchant name, so the nightly demo
    rotation deals the same faces and signs every time."""
    players = (
        await db.scalars(select(Player).where(
            Player.world_id == world.id, ~Player.is_npc, ~Player.is_visitor)
            .order_by(Player.created_at, Player.merchant_name))
    ).all()
    bare = [p for p in players if p.shop_name is None and p.portrait is None]
    if not bare:
        return 0
    seed = (world.config or {}).get("rng_seed", world.id)
    participation = dict((
        await db.execute(
            select(PlayerDayStat.player_id, func.sum(PlayerDayStat.participation))
            .where(PlayerDayStat.world_id == world.id)
            .group_by(PlayerDayStat.player_id))
    ).all())
    trophies = dict((
        await db.execute(
            select(PlayerAchievement.player_id, func.count())
            .where(PlayerAchievement.world_id == world.id)
            .group_by(PlayerAchievement.player_id))
    ).all())
    taken = await _taken_shop_names(db, world)
    faces = list(profile_svc.PORTRAITS)
    random.Random(f"faces:{seed}").shuffle(faces)
    used_faces = {p.portrait for p in players if p.portrait}
    faces = [f for f in faces if f not in used_faces] or faces
    for i, p in enumerate(sorted(bare, key=lambda p: (p.merchant_name, str(p.id)))):
        rng = random.Random(f"dress:{seed}:{p.merchant_name}:{p.aptitude_good}")
        p.portrait = faces[i % len(faces)]
        # Most merchants name their shop; a few never get round to it.
        if rng.random() < 0.75:
            p.shop_name = profile_svc.banked_shop_name(
                f"{seed}:{p.merchant_name}", taken)
        # Renown tracks engagement (never wealth): about what the errands
        # would have paid for the participation they actually logged, plus
        # what their achievements were worth.
        deserved = (round(2.2 * int(participation.get(p.id) or 0))
                    + renown_svc.ACHIEVEMENT_RENOWN * int(trophies.get(p.id) or 0)
                    + rng.randrange(0, 40))
        # Top up to that figure: achievements may already have paid their part.
        await renown_svc.award(db, world, p, deserved - int(p.renown or 0), "seed")
    return len(bare)
