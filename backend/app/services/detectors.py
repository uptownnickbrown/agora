"""Moment detection (spec §10.2): a rules engine watching the simulation for
pedagogically interesting moments. Each detection becomes a Feed card with a
summary and a suggested instructor response.
"""
from __future__ import annotations

import statistics

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    Compact,
    CompactMember,
    DbTrade,
    DetectedMoment,
    Player,
    PriceSnapshot,
    World,
)
from .worlds import good_unlocked


async def run_detectors(db: AsyncSession, world: World) -> list[DetectedMoment]:
    moments: list[DetectedMoment] = []
    moments += await _price_moves(db, world)
    moments += await _concentration(db, world)
    moments += await _liquidity_and_shortage(db, world)
    moments += await _engagement(db, world)
    moments += await _commons(db, world)
    moments += await _cartel_signature(db, world)
    for m in moments:
        db.add(m)
    return moments


def _moment(world: World, kind: str, severity: str, summary: str, payload: dict | None = None):
    return DetectedMoment(world_id=world.id, world_day=world.world_day, kind=kind,
                          severity=severity, summary=summary, payload=payload or {})


# Under a legal ceiling this many units of unfilled demand in a day is a
# shortage worth a card (three would-be buyers sent home is not noise when
# the law is what stopped the price from rising to meet them).
SHORTAGE_MIN_UNDER_CEILING = 3


def _cap(good_id: str) -> str:
    return good_id.capitalize()


async def _closes(db, world, good_id, n=8) -> list[int]:
    """The good's last `n` day prices, oldest first (the one price of record,
    services/prices: a spike here is a spike on the students' board too)."""
    from . import prices as prices_svc

    rec = (await prices_svc.record(db, world, world.world_day - 40, world.world_day,
                                   [good_id])).get(good_id, {})
    return [rec[d]["price"] for d in sorted(rec)][-n:]


# Price-move thresholds, tuned on the v2 price scale (grain trades at 5-12
# coppers, tools at 270+). A pure z-score fires on a one-copper wobble of a
# flat cheap good, and a pure percentage fires on grain going 5 -> 7; so a
# move must clear an absolute copper floor AND be unusual for that good, and a
# good that just made the feed stays quiet for a few days (the rolling mean
# takes that long to catch up, which used to re-post the same spike daily).
PRICE_MOVE_MIN_COPPERS = 4       # never flag a move smaller than this
PRICE_MOVE_MIN_SHARE = 0.20      # ... or smaller than a fifth of the recent average
PRICE_MOVE_STD_FLOOR = 0.06      # treat a dead-flat good as having 6% noise
PRICE_MOVE_Z = 3.0
PRICE_MOVE_JUMP = 0.40
PRICE_MOVE_COOLDOWN_DAYS = 3


def price_move(closes: list[int]) -> tuple[str, float, float] | None:
    """Classify the last close against the ones before it.

    Returns ("price_spike" | "price_crash", z, recent_mean) or None. Pure, so
    the thresholds can be tested and replayed against recorded price history.
    """
    if len(closes) < 4:
        return None
    *prev, today = closes
    mean = statistics.mean(prev)
    if mean <= 0:
        return None
    move = today - mean
    if abs(move) < max(PRICE_MOVE_MIN_COPPERS, PRICE_MOVE_MIN_SHARE * mean):
        return None
    std = max(statistics.pstdev(prev), PRICE_MOVE_STD_FLOOR * mean, 1.5)
    z = move / std
    if abs(z) < PRICE_MOVE_Z and abs(move) / mean < PRICE_MOVE_JUMP:
        return None
    return ("price_spike" if move > 0 else "price_crash", z, mean)


async def _recently_flagged(db, world, kinds: tuple[str, ...], days: int) -> set[tuple[str, str]]:
    rows = (
        await db.scalars(
            select(DetectedMoment).where(
                DetectedMoment.world_id == world.id,
                DetectedMoment.kind.in_(kinds),
                DetectedMoment.world_day >= world.world_day - days,
                DetectedMoment.world_day < world.world_day)
        )
    ).all()
    return {(m.kind, (m.payload or {}).get("good")) for m in rows}


# No price-move card before this day: there is no history to move against (a
# day-0 "spike up from a recent average" was the first price of the course).
PRICE_MOVE_FIRST_DAY = 3


async def _price_moves(db, world) -> list:
    out = []
    if world.world_day < PRICE_MOVE_FIRST_DAY:
        return out
    conds = None
    recent = await _recently_flagged(db, world, ("price_spike", "price_crash"),
                                     PRICE_MOVE_COOLDOWN_DAYS)
    for good_id in T.GOODS:
        if not good_unlocked(world, good_id):
            continue
        closes = await _closes(db, world, good_id)
        hit = price_move(closes)
        if hit is None:
            continue
        kind, z, mean = hit
        if (kind, good_id) in recent:
            continue
        today = closes[-1]
        if conds is None:
            from .dawn import conditions as world_conditions

            conds = await world_conditions(db, world)
        up = kind == "price_spike"
        units, usual = await _units_today_and_usual(db, world, good_id)
        if units == 0:
            # No merchant traded it today: the "move" is the town's own tape,
            # nothing the class did or saw at a price. Not a card.
            continue
        story = move_story(good_id, up, units, usual, conds)
        head = (f"{_cap(good_id)} spiked to {today}, up from a recent average of {mean:.0f}"
                if up else
                f"{_cap(good_id)} fell to {today}, down from a recent average of {mean:.0f}")
        out.append(_moment(world, kind, "notable", f"{head}{story}",
                           {"good": good_id, "close": today, "z": round(z, 2),
                            "units": units, "usual_units": usual}))
    return out


_NEWS_WORDS = {"drought": "during the drought", "glut": "during the glut",
               "festival": "with the festival on", "boom": "with visiting buyers in town",
               "slump": "in the quiet spell", "ceiling": "under the price ceiling",
               "floor": "under the price floor", "tax": "with the levy in force",
               "subsidy": "with the subsidy in force"}
_MADE_FROM = {"flour": "grain", "bread": "grain"}


async def _units_today_and_usual(db, world, good_id) -> tuple[int, float]:
    """(units merchants traded today, their average over the five days before)."""
    rows = (await db.execute(
        select(PriceSnapshot.world_day, PriceSnapshot.volume).where(
            PriceSnapshot.world_id == world.id, PriceSnapshot.good_id == good_id,
            PriceSnapshot.world_day <= world.world_day,
            PriceSnapshot.world_day >= world.world_day - 5))).all()
    today = next((int(v or 0) for d, v in rows if d == world.world_day), 0)
    before = [int(v or 0) for d, v in rows if d < world.world_day]
    return today, (sum(before) / len(before) if before else 0.0)


def move_story(good_id: str, up: bool, units: int, usual: float, conds: list[dict]) -> str:
    """What is specific about THIS price move, in two sentences: the news it
    arrived in (or that there was none), and what the quantity traded says
    about which curve shifted. Three price spikes in a week used to carry the
    same closing line; each one now reads off its own figures. Pure."""
    name = T.GOODS[good_id].name.lower() if good_id in T.GOODS else good_id
    news = None
    for c in conds or []:
        goods = c.get("goods") or []
        if good_id in goods or (_MADE_FROM.get(good_id) in goods
                                and c.get("kind") in ("drought", "glut")):
            if c.get("kind") in _NEWS_WORDS:
                news = _NEWS_WORDS[c["kind"]]
                if good_id not in goods:
                    news += f" ({name} is made from {_MADE_FROM[good_id]})"
                break
    first = f", {news}." if news else ", with nothing in the news to explain it."
    if usual < 3:
        return (f"{first} Too few units of {name} change hands to read the quantity "
                f"({units} today), so ask the class what they saw in the lane.")
    seen = (f"{units} {'unit' if units == 1 else 'units'} changed hands against "
            f"a usual {usual:.0f}")
    if units <= usual * 0.8:
        why = ("price up and quantity down is what a fall in supply looks like" if up else
               "price down and quantity down is what a fall in demand looks like")
    elif units >= usual * 1.2:
        why = ("price up and quantity up is what a rise in demand looks like" if up else
               "price down and quantity up is what a rise in supply looks like")
    else:
        return (f"{first} The quantity traded hardly moved ({seen}), so the price alone "
                "cannot say whether supply or demand shifted. A question for the class.")
    return f"{first} {seen[0].upper()}{seen[1:]}: {why}."


async def _concentration(db, world) -> list:
    out = []
    rows = (
        await db.execute(
            select(DbTrade.good_id, DbTrade.buyer_player_id, func.sum(DbTrade.qty))
            .where(DbTrade.world_id == world.id,
                   DbTrade.world_day >= world.world_day - 2)
            .group_by(DbTrade.good_id, DbTrade.buyer_player_id)
        )
    ).all()
    totals: dict[str, int] = {}
    for good_id, _, qty in rows:
        totals[good_id] = totals.get(good_id, 0) + qty
    for good_id, buyer_id, qty in rows:
        total = totals.get(good_id, 0)
        if total >= 20 and qty / total > 0.5:
            buyer = await db.get(Player, buyer_id)
            if buyer.is_npc:
                continue
            out.append(_moment(
                world, "market_concentration", "alert",
                f"{buyer.merchant_name} bought {qty} of the last {total} units of "
                f"{good_id} traded ({qty / total:.0%}). If a corner is forming, this is "
                f"an early chance to teach monopoly, or to bring an antitrust action.",
                {"good": good_id, "share": round(qty / total, 2),
                 "player_id": str(buyer_id)}))
    return out


async def _liquidity_and_shortage(db, world) -> list:
    out = []
    rows = (
        await db.scalars(
            select(PriceSnapshot).where(PriceSnapshot.world_id == world.id,
                                        PriceSnapshot.world_day == world.world_day)
        )
    ).all()
    ceilings = dict((world.market_rules or {}).get("ceilings") or {})
    # A ceiling repealed at this very close still bound all of today.
    from ..models import Intervention

    for iv in (await db.scalars(select(Intervention).where(
            Intervention.world_id == world.id, Intervention.world_day == world.world_day,
            Intervention.kind == "repeal_ceiling"))).all():
        good = (iv.params or {}).get("good")
        if good and good not in ceilings:
            cap = await db.scalar(
                select(Intervention.params).where(
                    Intervention.world_id == world.id, Intervention.kind == "price_ceiling",
                    Intervention.world_day <= world.world_day)
                .order_by(Intervention.world_day.desc(), Intervention.created_at.desc()))
            ceilings[good] = (cap or {}).get("price") if (cap or {}).get("good") == good else None
    for snap in rows:
        controlled = snap.good_id in ceilings
        if controlled and snap.unfilled_demand >= SHORTAGE_MIN_UNDER_CEILING:
            # A legal maximum is in force and people who would have paid it
            # went home without the good: that is the shortage, however much
            # traded earlier in the day (on the day a ceiling is decreed most
            # of the day's volume was done before it).
            name = T.GOODS[snap.good_id].name.lower() if snap.good_id in T.GOODS else snap.good_id
            cap = ceilings[snap.good_id]
            # Units that changed hands over the ceiling today were sold before
            # it was decreed: they are not sales at the legal price.
            before, before_top = 0, None
            if isinstance(cap, int):
                from ..models import DbTrade

                before, before_top = (await db.execute(
                    select(func.coalesce(func.sum(DbTrade.qty), 0), func.max(DbTrade.price))
                    .where(DbTrade.world_id == world.id, DbTrade.good_id == snap.good_id,
                           DbTrade.world_day == world.world_day, DbTrade.price > cap))).one()
                before = int(before or 0)
            since = max(0, int(snap.volume or 0) - before)
            def units(n: int) -> str:
                return f"{n} {'unit' if n == 1 else 'units'}"
            sold = (f"{units(int(snap.volume or 0))} sold by merchants" if not before else
                    f"{units(before)} sold at up to {before_top} coppers before the decree and "
                    f"{since if since else 'none'} at the legal price since")
            # Numbers round: a grouped Feed card shows this text under "days
            # 18 to 21", so the day is named rather than "today"; and with
            # nothing sold at the cap there is no "who got what was sold".
            ask = ("Worth asking who got what was sold, and what decided it once the price "
                   "could not." if since else
                   f"Nobody got {name} at the legal price. Worth asking what would have "
                   "rationed it if some had come.")
            out.append(_moment(
                world, "shortage", "alert",
                f"Shortage under the ceiling: demand for {units(int(snap.unfilled_demand))} "
                f"of {name} went unfilled on day {world.world_day} at the legal "
                f"price{f' of {cap} coppers' if cap else ''}, against "
                f"{sold}. Buyers were willing to pay the capped price and found too little "
                f"on offer. {ask}",
                {"good": snap.good_id, "unfilled": snap.unfilled_demand,
                 "volume": snap.volume, "ceiling_active": True, "ceiling": cap,
                 "sold_before_decree": before, "sold_at_ceiling": since}))
        elif snap.unfilled_demand > max(20, 3 * max(1, snap.volume)):
            out.append(_moment(
                world, "shortage", "alert",
                f"{_cap(snap.good_id)} is running short: {snap.unfilled_demand} units of "
                f"demand went unfilled against a traded volume of {snap.volume}.",
                {"good": snap.good_id, "unfilled": snap.unfilled_demand,
                 "volume": snap.volume, "ceiling_active": False}))
        if snap.suppressed_asks > 10 and snap.good_id in ceilings:
            out.append(_moment(
                world, "seller_withdrawal", "notable",
                f"Sellers pulled {snap.suppressed_asks} {snap.good_id} asks rather than "
                f"sell at the legal maximum. That is withholding, just as the model "
                f"predicts.",
                {"good": snap.good_id, "suppressed": snap.suppressed_asks}))
    return out


async def _engagement(db, world) -> list:
    out = []
    # Enrolled students only: a demo visitor who never came back is not a
    # student to chase.
    players = (
        await db.scalars(select(Player).where(Player.world_id == world.id, ~Player.is_npc,
                                              ~Player.is_visitor))
    ).all()
    missing = [p for p in players if world.world_day - p.last_active_day >= 5]
    if missing:
        # A name may end in a full stop of its own ("Diego R."): the sentence
        # must not end "Diego R..".
        shown = [p.merchant_name.strip().rstrip(".") for p in missing[:5]]
        names = ", ".join(shown)
        if len(missing) > 5:
            names += f", and {len(missing) - 5} more"
        noun = "student has" if len(missing) == 1 else "students have"
        out.append(_moment(world, "disengagement", "info",
                           f"{len(missing)} {noun} been inactive for five days or "
                           f"more: {names}.",
                           {"count": len(missing),
                            "players": [{"player_id": str(p.id), "merchant": p.merchant_name,
                                         "last_active_day": int(p.last_active_day or 0)}
                                        for p in missing]}))
    return out


async def _commons(db, world) -> list:
    out = []
    if world.current_week >= 6:
        from .fun import fish_capacity

        cap = fish_capacity(world)
        ratio = world.fish_stock / cap
        if ratio < 0.1:
            out.append(_moment(world, "fishery_collapse", "alert",
                               f"The fishery has collapsed, with stock at "
                               f"{world.fish_stock} of a possible {cap}. The tragedy of "
                               f"the commons is playing out live; a quota or a closed "
                               f"season are the standard remedies.",
                               {"stock": world.fish_stock}))
        elif ratio < 0.3:
            out.append(_moment(world, "fishery_depletion", "notable",
                               f"Fish stock is down to {ratio:.0%} of capacity and "
                               f"still falling.",
                               {"stock": world.fish_stock}))
        if world.smog > T.BALANCE["smog_efficiency_threshold"]:
            out.append(_moment(world, "smog_threshold", "notable",
                               f"District smog has reached {world.smog}, and facility "
                               f"efficiency is degrading for everyone. A textbook "
                               f"opening for a Pigouvian tax.",
                               {"smog": world.smog}))
    return out


async def _cartel_signature(db, world) -> list:
    out = []
    if world.current_week < 7:
        return out
    compacts = (
        await db.scalars(
            select(Compact).where(Compact.world_id == world.id,
                                  Compact.kind == "price_accord",
                                  Compact.dissolved_day.is_(None))
        )
    ).all()
    for compact in compacts:
        member_ids = [
            m.player_id
            for m in (
                await db.scalars(
                    select(CompactMember).where(CompactMember.compact_id == compact.id,
                                                CompactMember.left_day.is_(None))
                )
            ).all()
        ]
        if len(member_ids) < 2:
            continue
        good = (compact.terms or {}).get("good")
        if not good:
            continue
        sells = (
            await db.scalars(
                select(DbTrade).where(DbTrade.world_id == world.id,
                                      DbTrade.good_id == good,
                                      DbTrade.world_day == world.world_day,
                                      DbTrade.seller_player_id.in_(member_ids))
            )
        ).all()
        if len(sells) >= 3:
            # Cluster member sale prices: a cartel shows up as a pile of prints
            # at one identical price (the accord), even amid market noise.
            buckets: dict[int, list] = {}
            for t in sells:
                buckets.setdefault(t.price, []).append(t)
            price, cluster = max(buckets.items(), key=lambda kv: len(kv[1]))
            sellers = {t.seller_player_id for t in cluster}
            if len(cluster) >= 3 and len(sellers) >= 2:
                out.append(_moment(
                    world, "cartel_parallel_pricing", "alert",
                    f"Members of the compact '{compact.name}' made {len(cluster)} "
                    f"{good} sales at an identical {price} coppers. The accord is "
                    f"holding for now; watch for defection, which makes a great "
                    f"lecture when it comes.",
                    {"compact": str(compact.id), "good": good, "price": price}))
    return out
