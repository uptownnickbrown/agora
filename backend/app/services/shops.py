"""Player shops: posted-price retail.

Two ways a shop sells. During the day the owner runs a Shop Rush
(services/rush.py). Overnight, at the daily close, a finite pool of townsfolk
shoppers per good walks the street: each knows a few shops, prefers the one
that looks cheapest to them, and buys one unit if the tag is within their
budget. Cheaper shops win share, a tag above what people will pay turns
shoppers away, and a solo shop at the going price still sells a handful.

The night itself (`simulate_night`) is a pure function so sim/retail.py
calibrates the same code the close runs.
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import DbOrder, PriceSnapshot, Player, ShopListing, World
from . import rushfolk
from .common import GameError, adjust_coins, adjust_goods, emit
from .market import day_marks, going_price, town_states
from .worlds import good_unlocked

# -- tuning (sim/retail.py explains where these come from) --------------------------
POOL_BASE = 4          # shoppers per good per night, before the class adds its own
POOL_PER_STUDENT = 0.4
LOOK_AT = 3            # how many shops a shopper knows about
TASTE = 0.03           # a shopper's private liking for a shop, as a share of the tag
APPEAL_PULL = 0.02     # charm point -> extra chance of being one of the shops a shopper knows


async def set_listing(
    db: AsyncSession, world: World, player: Player, good_id: str, price: int, stock_qty: int
) -> ShopListing:
    if not good_unlocked(world, good_id):
        raise GameError(f"{good_id} is not yet traded")
    if price <= 0 or price > 1_000_000:
        raise GameError("price out of range")
    if stock_qty < 0:
        raise GameError("stock cannot be negative")
    listing = await db.scalar(
        select(ShopListing).where(
            ShopListing.world_id == world.id,
            ShopListing.player_id == player.id,
            ShopListing.good_id == good_id,
        )
    )
    if listing is None:
        listing = ShopListing(world_id=world.id, player_id=player.id, good_id=good_id,
                              price=price, qty=0)
        db.add(listing)
        await db.flush()
    delta = stock_qty - listing.qty
    if delta > 0:
        await adjust_goods(db, world.id, player, good_id, -delta)  # move into the shop
    elif delta < 0:
        await adjust_goods(db, world.id, player, good_id, -delta)
    listing.qty = stock_qty
    listing.price = price
    player.last_active_day = world.world_day
    await emit(db, world, "shop_listed", {"good": good_id, "price": price, "qty": stock_qty},
               actor=player.id)
    return listing


# -- what a shopper is willing to pay ------------------------------------------------

async def going_map(db: AsyncSession, world: World) -> dict[str, dict]:
    """{good: {"going", "last_close", "change_pct"}} for every unlocked good: the
    Market's going price (the board's own rule), with the template anchor as
    the fallback. A pure read."""
    town = await town_states(db, world)
    marks = await day_marks(db, world, town)
    touch = (await db.execute(
        select(DbOrder.good_id, DbOrder.side, func.max(DbOrder.price),
               func.min(DbOrder.price))
        .where(DbOrder.world_id == world.id, DbOrder.status == "open")
        .group_by(DbOrder.good_id, DbOrder.side))).all()
    bids = {g: hi for g, side, hi, lo in touch if side == "buy"}
    asks = {g: lo for g, side, hi, lo in touch if side == "sell"}
    closes: dict[str, int] = {}
    for g, close in (await db.execute(
            select(PriceSnapshot.good_id, PriceSnapshot.close)
            .where(PriceSnapshot.world_id == world.id, PriceSnapshot.close.is_not(None),
                   PriceSnapshot.world_day >= world.world_day - 21)
            .order_by(PriceSnapshot.world_day))).all():
        closes[g] = close
    out: dict[str, dict] = {}
    for g in T.GOODS.values():
        if g.unlock_week > world.current_week:
            continue
        ref = marks.get(g.id, {}).get("last") or closes.get(g.id) or g.anchor
        going = going_price(ref, bids.get(g.id), asks.get(g.id)) or g.anchor
        close = closes.get(g.id)
        change = round((going - close) * 100.0 / close, 1) if close else 0.0
        out[g.id] = {"going": int(going), "last_close": close, "change_pct": change}
    return out


async def retail_context(db: AsyncSession, world: World) -> dict:
    """What shoppers are like today: going prices and the world's conditions."""
    from .dawn import conditions

    return {"going": await going_map(db, world),
            "conditions": await conditions(db, world)}


def ref_of(ctx: dict, good_id: str) -> int:
    info = ctx["going"].get(good_id)
    return int(info["going"]) if info else T.GOODS[good_id].anchor


# -- the night, as a pure function ---------------------------------------------------

@dataclass
class NightShop:
    key: str
    price: int
    stock: int
    charm: int = 0            # percent: looks this much cheaper to a shopper deciding
    display_pct: int = 0      # display stand: extra shoppers drawn to this shop alone
    sold: int = 0
    visits: int = 0
    turned_away: int = 0      # looked, and the tag was over their budget
    lost_to_rival: int = 0    # could afford it, bought from a cheaper-looking shop
    sold_out: int = 0         # could afford it, shelf was bare


def pool_size(students: int) -> int:
    return POOL_BASE + int(round(POOL_PER_STUDENT * max(0, students)))


def simulate_night(shops: list[NightShop], shoppers: int, ref: float, good_id: str,
                   rng: random.Random, mood: dict | None = None, look_at: int = LOOK_AT,
                   taste: float = TASTE) -> None:
    """One night's shoppers for one good. Mutates the shops' counters."""
    crowd: list[tuple[int, int | None]] = []     # (budget, forced shop index or None)
    for _ in range(shoppers):
        crowd.append((rushfolk.draw_shopper_budget(rng, ref, good_id, mood), None))
    for j, s in enumerate(shops):
        if s.display_pct > 0:
            extra = shoppers * s.display_pct / 100.0
            n = int(extra) + (1 if rng.random() < extra - int(extra) else 0)
            for _ in range(n):
                crowd.append((rushfolk.draw_shopper_budget(rng, ref, good_id, mood), j))
    rng.shuffle(crowd)
    weights = [1.0 + APPEAL_PULL * s.charm for s in shops]
    for budget, forced in crowd:
        seen: list[int] = [] if forced is None else [forced]
        pool = [j for j in range(len(shops)) if j not in seen]
        w = [weights[j] for j in pool]
        while pool and len(seen) < min(look_at, len(shops)):
            pick = rng.choices(range(len(pool)), weights=w)[0]
            seen.append(pool.pop(pick))
            w.pop(pick)
        looks = []
        for j in seen:
            s = shops[j]
            s.visits += 1
            eff = s.price * (1 - s.charm / 100.0) * math.exp(rng.gauss(0.0, taste))
            looks.append((eff, j))
        looks.sort()
        bought = False
        for _eff, j in looks:
            s = shops[j]
            if s.price > budget:
                s.turned_away += 1
            elif s.stock <= 0:
                s.sold_out += 1
            elif not bought:
                s.stock -= 1
                s.sold += 1
                bought = True
            else:
                s.lost_to_rival += 1


async def run_retail_demand(db: AsyncSession, world: World, rng: random.Random | None = None) -> int:
    """Daily close: townsfolk shoppers buy from the shops, cheapest first."""
    from . import shopkit

    seed = (world.config or {}).get("rng_seed", world.id)
    listings = (
        await db.scalars(
            select(ShopListing).where(ShopListing.world_id == world.id, ShopListing.qty > 0)
        )
    ).all()
    if not listings:
        return 0
    students = int(await db.scalar(
        select(func.count()).select_from(Player).where(
            Player.world_id == world.id, Player.is_npc.is_(False))) or 0)
    ctx = await retail_context(db, world)
    owners = {p.id: p for p in (await db.scalars(
        select(Player).where(Player.id.in_({l.player_id for l in listings})))).all()}
    dress: dict = {}
    by_good: dict[str, list[ShopListing]] = {}
    for l in sorted(listings, key=lambda l: (l.good_id, str(l.player_id))):
        by_good.setdefault(l.good_id, []).append(l)
        if l.player_id not in dress:
            dress[l.player_id] = await shopkit.dressing(db, owners[l.player_id])
    total_sold = 0
    for good_id, rows in by_good.items():
        r = rng or random.Random(f"retail:{seed}:{world.world_day}:{good_id}")
        ref = ref_of(ctx, good_id)
        mood = rushfolk.mood_of(ctx["conditions"], good_id)
        shops = [NightShop(key=str(l.player_id), price=l.price, stock=l.qty,
                           charm=dress[l.player_id]["perks"]["charm"],
                           display_pct=dress[l.player_id]["perks"]["overnight_pct"])
                 for l in rows]
        simulate_night(shops, pool_size(students), ref, good_id, r, mood)
        for l, s in zip(rows, shops):
            if s.sold <= 0 and not (s.turned_away or s.lost_to_rival or s.sold_out):
                continue
            player = owners[l.player_id]
            if s.sold > 0:
                l.qty -= s.sold
                l.sold_total += s.sold
                adjust_coins(player, l.price * s.sold)
                total_sold += s.sold
            await emit(db, world, "shop_sale",
                       {"good": good_id, "qty": s.sold, "price": l.price, "via": "overnight",
                        "turned_away": s.turned_away, "lost_to_rival": s.lost_to_rival,
                        "sold_out": s.sold_out},
                       actor=player.id)
    return total_sold
