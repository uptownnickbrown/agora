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
from .common import adjust_coins, get_inventory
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
    # Tags follow today's going price (an anchor-priced shelf in a world
    # whose flour has doubled would sell out to the first shopper as a steal).
    from .shops import going_map

    goings = await going_map(db, world)
    anchor = {g.id: int((goings.get(g.id) or {}).get("going") or g.anchor)
              for g in T.GOODS.values()}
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
        # A week of rushes at tags they were still feeling out: dear days sold
        # little and sent shoppers away, keen days sold through. These are the
        # dots on the price ruler (shopfront.history reads them).
        for back in range(2, min(8, world.world_day + 1)):
            lean = rng.choice((0.86, 0.94, 1.0, 1.08, 1.18, 1.3))
            tag = max(2, round(price * lean))
            sold = max(0, round((7 + rng.randrange(0, 5)) * (1.45 - lean) * 1.6))
            walked = max(0, round((lean - 0.9) * 14) + rng.randrange(0, 2))
            if sold:
                db.add(EconEvent(world_id=world.id, world_day=world.world_day - back,
                                 kind="shop_sale", actor_player_id=player.id,
                                 payload={"good": good_id, "qty": sold, "price": tag,
                                          "via": "rush", "tip": 0}))
            if walked:
                db.add(EconEvent(world_id=world.id, world_day=world.world_day - back,
                                 kind="shop_walkout", actor_player_id=player.id,
                                 payload={"good": good_id, "qty": walked, "price": tag,
                                          "via": "rush"}))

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
    # errands a steady merchant would have ticked off since week 1 (balance
    # v3: an engaged student earns 14 to 20 renown a day, which makes the
    # week-4 visitor a Shopkeeper with Trader in sight).
    # The draw stays inside the rank the middle of the range lands in, with
    # room for the forecast renown furnished below (integrate4: at the top of
    # the range a week-4 visitor tipped into Trader about one time in six).
    have = int(player.renown or 0)
    mid_rank = renown_svc.rank_of(have + round(world.world_day * 17))
    above = [r.floor for r in renown_svc.RANKS if r.floor > mid_rank.floor]
    draw = round(world.world_day * rng.uniform(14, 20))
    if above:
        draw = max(0, min(draw, above[0] - 40 - have))
    await renown_svc.award(db, world, player, draw, "demo_furnish")

    # -- the shop kit a merchant of that rank could have PAID FOR by now --------
    # (balance v3: about 150 coppers a day into the shop; a keen shopkeeper a
    # little more. At day 25 that is the Fine Front and a full window of
    # mid-ladder pieces, with the showpieces and the Grand Front still ahead.)
    from . import shopkit

    await shopkit.outfit(db, world, player, rng=rng,
                         budget=shopkit.seed_budget(world.world_day, rng.uniform(1.0, 1.3)))

    # -- a purse in the thick of the class, so there are rivals either side ----
    await _match_the_class(db, world, player, rng)

    # -- last night, as the dawn report will tell it ----------------------------
    await _write_yesterday(db, world, player, works, rng)

    # -- the rest of town: a call made yesterday, a catch book with a few
    #    species in it, and this morning's paper still folded on the step ------
    await _furnish_new_places(db, world, player, rng)


async def _furnish_new_places(db: AsyncSession, world: World, player: Player,
                              rng: random.Random) -> None:
    """Pip's Roost, the Docks and the Crier, as a mid-course merchant would
    find them. Each block is guarded: a visitor without one of them is still a
    visitor. No coppers move here (the purse is set by _match_the_class)."""
    from ..models import FishingCatch, Forecast, ForecastPick
    from . import dawn as dawn_svc
    from . import forecast as forecast_svc
    from . import fun as fun_svc

    yesterday = world.world_day - 1
    # A forecast made yesterday and called right with two feathers, so the
    # first visit to the Roost opens on a reveal, a class split and a streak.
    try:
        row = await db.scalar(select(Forecast).where(
            Forecast.world_id == world.id, Forecast.world_day == yesterday))
        option = ((row.outcome or {}).get("option") if row is not None else None)
        if row is not None and option:
            key = row.spec.get("key") or {}
            sound = sorted((cid for cid, k in key.items() if k.get("supports") == option),
                           key=lambda cid: (-key[cid].get("score", 0), cid))
            if sound:
                score = forecast_svc.reason_score(row.spec, sound[0], option)
                # Paid the way the close pays a right call with two feathers.
                coins = forecast_svc.COINS_RIGHT[2]
                adjust_coins(player, coins)
                got = await renown_svc.award(
                    db, world, player,
                    forecast_svc.RENOWN_CALLED + forecast_svc.RENOWN_RIGHT[2],
                    "demo_furnish")
                db.add(ForecastPick(
                    world_id=world.id, forecast_id=row.id, player_id=player.id,
                    world_day=yesterday, pick=option, confidence=2, reason=sound[0],
                    because=None, revisions=0, correct=True,
                    reward={"coins": coins, "renown": got["amount"], "reason_score": score,
                            "reason_note": ("sound" if score >= 80 else
                                            "partial" if score >= 40 else "tempting"),
                            "because_score": None, "streak": 3, "right_streak": 2}))
                db.add(Streak(world_id=world.id, player_id=player.id, kind="forecast",
                              count=3, best=4, last_day=yesterday))
                db.add(Streak(world_id=world.id, player_id=player.id, kind="fc_right",
                              count=2, best=2, last_day=yesterday))
    except Exception:  # noqa: BLE001 - furnishing is best effort
        pass

    # A catch book with a few species in it: three outings over the last
    # week, mostly shallows, one trip to the deep, one fish let go.
    try:
        seen: set[str] = set()
        outings = {max(0, yesterday - 4): "shallows", max(0, yesterday - 2): "deep",
                   max(0, yesterday): "shallows"}
        last = len(outings) - 1
        for n, (day, water) in enumerate(sorted(outings.items())):
            fish = []
            for _ in range(1 if n % 2 else 2):
                spec = fun_svc._pick_species(water, rng)
                for _try in range(6):          # prefer a species not yet in the book
                    if spec["id"] not in seen:
                        break
                    spec = fun_svc._pick_species(water, rng)
                seen.add(spec["id"])
                lo, hi = spec["range"]
                fish.append(fun_svc.fish_row(spec, rng.randint(lo // 10, hi // 10) * 10))
            let_go = 1 if n == last else 0
            if let_go:
                fish[0]["released"] = True
            db.add(FishingCatch(world_id=world.id, player_id=player.id, world_day=day,
                                fish_qty=len(fish), weight=sum(f["weight"] for f in fish),
                                trophy=None, water=water, fish=fish, released_qty=let_go))
    except Exception:  # noqa: BLE001
        pass

    # Every edition read but this morning's: one unread paper on the step.
    try:
        from . import crier as crier_svc

        player.crier_read_count = max(0, await crier_svc.editions_count(db, world) - 1)
    except Exception:  # noqa: BLE001
        pass
    await db.flush()


# The most the furnishing puts in a visitor's purse: about three days of
# mid-course income, so one tempting piece is in reach today and the next
# front or tier is a week of play away.
VISITOR_PURSE_CAP = 2000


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
    gap = target - mine
    if gap <= 0:
        return
    # Balance v3: net worth counts the business at cost, and by mid-course most
    # of a merchant's worth IS the business. So the gap is closed the way a
    # student would have closed it, with bigger works, and only the remainder
    # goes in the purse, which stays a believable mid-course purse (the visitor
    # must still have things to save for, or the demo teaches that money is
    # free). A visitor a little short of the median is fine.
    works = {f.kind: f for f in (await db.scalars(select(Facility).where(
        Facility.world_id == world.id, Facility.player_id == player.id))).all()}
    producer, processor = FACILITY_PLAN.get(player.aptitude_good or "wool",
                                            ("pasture", "loom"))
    for kind in (producer, processor, processor):
        fac = works.get(kind)
        fdef = T.FACILITIES.get(kind)
        if fac is None or fdef is None or fac.tier >= fdef.max_tier:
            continue
        cost = fdef.build_cost[fac.tier]
        if gap < cost + VISITOR_PURSE_CAP // 4:
            continue
        fac.tier += 1
        gap -= cost
    room = max(0, VISITOR_PURSE_CAP - int(player.coins or 0))
    player.coins += min(gap, room)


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
        # ... and the kit that rank would have hung by now (some doors fuller
        # than others; anything the merchant bought for themselves is kept).
        # A merchant who has bought any kit with their own coppers (the
        # seeded class does: tests/bots.spend_like_a_student) keeps exactly
        # what they paid for. The rest are dressed to what the days played so
        # far could have paid for (balance v3), keener shops fuller.
        from . import shopkit

        mine = await shopkit.owned_rows(db, p)
        if any(cid in shopkit.FRONTS or (cid in shopkit.PIECES
                                         and not shopkit.PIECES[cid]["earned_by"])
               for cid in mine):
            continue
        keen = rng.choice((0.4, 0.7, 1.0, 1.0, 1.3, 1.6))
        await shopkit.outfit(db, world, p, rng=rng,
                             budget=max(300, shopkit.seed_budget(world.world_day, keen)),
                             fill=rng.choice((0.5, 0.75, 1.0, 1.0)))
    return len(bare)


async def open_for_business(db: AsyncSession, world: World, *, skip=()) -> dict:
    """Make sure the street is open when somebody walks in: every classmate
    who holds goods has at least one stocked shop shelf, and a good share of
    them have a stall standing in the Market (so the lanes show classmates'
    faces among the townsfolk, not only townsfolk). Uses the real services, so
    goods move from packs to shelves and stalls the honest way. Safe to call
    again. `skip` holds player ids to leave alone (a human at the keyboard runs
    their own shop). Returns {"stalls", "lanes", "shops"} as the street now stands."""
    from ..models import DbOrder, Inventory
    from . import market as market_svc
    from . import shops as shops_svc
    from .common import GameError
    from .worlds import good_unlocked

    seed = (world.config or {}).get("rng_seed", world.id)
    players = (
        await db.scalars(select(Player).where(
            Player.world_id == world.id, ~Player.is_npc, ~Player.is_visitor)
            .order_by(Player.created_at, Player.merchant_name))
    ).all()
    for n, p in enumerate(players):
        if p.id in skip:
            continue
        rng = random.Random(f"street:{seed}:{p.merchant_name}:{world.world_day}")
        held = {i.good_id: i.qty for i in (await db.scalars(select(Inventory).where(
            Inventory.world_id == world.id, Inventory.player_id == p.id,
            Inventory.qty > 0))).all() if good_unlocked(world, i.good_id)}
        shelves = (await db.scalars(select(ShopListing).where(
            ShopListing.world_id == world.id, ShopListing.player_id == p.id))).all()
        on_shelf = {l.good_id: l for l in shelves}
        stalls = (await db.scalars(select(DbOrder).where(
            DbOrder.world_id == world.id, DbOrder.player_id == p.id,
            DbOrder.status == "open", DbOrder.side == "sell"))).all()
        by_value = sorted(held, key=lambda g: (-T.GOODS[g].anchor * held[g], g))

        async def ref(good: str) -> int:
            return await market_svc.last_close(db, world, good) or T.GOODS[good].anchor

        # A shelf or two, dearest pile first.
        if not any(l.qty > 0 for l in shelves):
            for good in by_value[:2]:
                qty = min(held[good], 4 + rng.randrange(0, 7))
                if qty < 2:
                    continue
                price = max(2, round(await ref(good) * rng.uniform(0.95, 1.22)))
                try:
                    await shops_svc.set_listing(db, world, p, good, price,
                                                qty + (on_shelf[good].qty if good in on_shelf else 0))
                    held[good] -= qty
                except GameError:
                    pass
        # Two in three keep a stall standing, a little over the going price.
        if not stalls and n % 3 != 2:
            for good in sorted(held, key=lambda g: (-held[g], g))[:1]:
                qty = min(held[good], 3 + rng.randrange(0, 6))
                if qty < 1:
                    continue
                price = max(2, round(await ref(good) * rng.uniform(1.04, 1.16)) + 1)
                try:
                    await market_svc.place_order(db, world, p, good, "sell", qty, price,
                                                 ttl_days=2)
                except GameError:
                    pass
    await db.flush()
    ids = [p.id for p in players]
    open_stalls = (await db.execute(select(DbOrder.good_id).where(
        DbOrder.world_id == world.id, DbOrder.player_id.in_(ids),
        DbOrder.status == "open", DbOrder.side == "sell"))).all()
    stocked = (await db.execute(select(ShopListing.player_id).where(
        ShopListing.world_id == world.id, ShopListing.player_id.in_(ids),
        ShopListing.qty > 0).distinct())).all()
    return {"stalls": len(open_stalls), "lanes": len({g for (g,) in open_stalls}),
            "shops": len(stocked)}


# -- stage 5: what a seeded class shows of the new things ------------------------------------

async def stage5_touches(db: AsyncSession, world: World) -> dict:
    """Make sure a seeded mid-course world SHOWS stage 5, whatever the class
    happened to buy for itself: a few patrons on the wall (the keenest three,
    with the brass recast under the shop names the class was just given),
    some graded pieces on Shop Row, and a bell token on the first seats' ropes
    (ring it with bare shelves for a supplier's crate). The Ring's prize cart
    needs nothing: the week deals it. Like `dress_classmates` this dresses a
    life that is meant to look already lived: nothing is charged, no renown is
    paid, and anything a student bought for themselves is kept. Idempotent.
    Call after `dress_classmates`. A day-0 world is left bare."""
    from ..models import PatronEndowment, PlayerCosmetic
    from . import patron as patron_svc
    from . import rush as rush_svc
    from . import shopkit

    out = {"patrons": 0, "graded": 0, "tokens": 0}
    if int(world.world_day) < 8:
        return out
    players = list((await db.scalars(select(Player).where(
        Player.world_id == world.id, ~Player.is_npc, ~Player.is_visitor)
        .order_by(Player.created_at, Player.merchant_name))).all())
    if not players:
        return out
    # the brass says what the shop is called NOW (the class was named after it gave)
    by_id = {p.id: p for p in players}
    plaques = (await db.scalars(select(PatronEndowment).where(
        PatronEndowment.world_id == world.id))).all()
    for row in plaques:
        owner = by_id.get(row.player_id)
        if owner is not None:
            row.fixture = patron_svc.fixture_name(owner, row.tier)
    keen = sorted(players, key=lambda p: (-int(p.renown or 0), p.merchant_name))
    have = {row.player_id for row in plaques}
    # a few patrons: the three keenest, by how far into the term the world is
    if int(world.world_day) >= 14:
        depth = 1 + (int(world.world_day) >= 21) + (int(world.world_day) >= 35)
        for rank, p in enumerate(keen[:3]):
            if p.id not in have:
                tiers = max(1, depth - rank)
                await patron_svc.seed_endow(db, world, p, tiers, day=max(0, world.world_day - 2 - rank))
        out["patrons"] = len(have | {p.id for p in keen[:3]})
    # graded pieces: the four keenest shops each have a Fine piece out front,
    # and the keenest of all a Gilded one
    for rank, p in enumerate(keen[:4]):
        owned = await shopkit.owned_rows(db, p)
        hung = [pid for pid in shopkit.equipped_ids(owned)
                if shopkit.max_grade(shopkit.PIECES[pid])]
        if not hung:
            continue
        hung.sort(key=lambda pid: (shopkit.PIECES[pid]["where"] != "front",
                                   -(shopkit.PIECES[pid]["price"] or 0)))
        want = 2 if rank == 0 and int(world.world_day) >= 28 else 1
        row = owned[hung[0]]
        if int(row.grade or 0) < want:
            row.grade = want
        out["graded"] += 1
    # a consignment-ready token: the first three seats hold at least one
    for p in players[:3]:
        if (await rush_svc.bell_tokens(db, p))["held"] <= 0:
            await rush_svc.grant_bell_token(db, world, p, "seed", key="seed:stage5")
        out["tokens"] += 1
    await db.flush()
    return out
