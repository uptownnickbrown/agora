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
from ..models import DbOrder, Inventory, PriceSnapshot, Player, RushSession, ShopListing, World
from . import rushfolk
from .common import GameError, adjust_coins, adjust_goods, emit
from .market import day_marks, going_price, town_states
from .worlds import ensure_seed, good_unlocked, seed_root

async def collect_due(db: AsyncSession, world: World, player: Player, due: int) -> int:
    """Take up to `due` coppers that this merchant owes (rent, a supplier's
    crate) and return what was taken. A purse parked in resting bids is not
    out of reach: when the coins in hand fall short, the merchant's own open
    BUY orders are called in, newest first, each refunded through the ledger
    (market._release), until the bill is covered. The caller holds the
    player's row and writes the event."""
    due = max(0, int(due))
    if due <= 0:
        return 0
    if int(player.coins or 0) < due:
        from .market import _release

        rows = (await db.scalars(
            select(DbOrder).where(
                DbOrder.world_id == world.id, DbOrder.player_id == player.id,
                DbOrder.status == "open", DbOrder.side == "buy", DbOrder.remaining > 0)
            .order_by(DbOrder.seq.desc(), DbOrder.id.desc()).with_for_update())).all()
        for row in rows:
            if int(player.coins or 0) >= due:
                break
            await _release(db, world, row, "cancelled", player)
            await emit(db, world, "order_cancelled",
                       {"order": str(row.id), "good": row.good_id, "side": row.side,
                        "why": "called in to pay a bill"}, actor=player.id)
    paid = max(0, min(due, int(player.coins or 0)))
    if paid:
        adjust_coins(player, -paid)
    return paid


# -- tuning (sim/retail.py explains where these come from) --------------------------
POOL_BASE = 4          # shoppers per good per night, before the class adds its own
POOL_PER_STUDENT = 0.4
LOOK_AT = 3            # how many shops a shopper knows about
TASTE = 0.03           # a shopper's private liking for a shop, as a share of the tag
APPEAL_PULL = 0.02     # charm point -> extra chance of being one of the shops a shopper knows


# -- sane numbers on a tag ------------------------------------------------------------
# A shelf tag may sit far above what anyone will pay (over-tagging and watching
# the shoppers walk is a lesson), but not absurdly so: the most a tag can say
# is this many times the top of the town's own ladder for that good.
SHELF_TAG_MAX_BANDS = 50
# Shop Row is classmate to classmate at the posted tag, so it moves coins
# between two students with no market in between. A purchase is stamped only
# when the tag is within this band around the retail going price (the clamped
# reference times the retail premium), and only so many units a day change
# hands between the same two merchants, in both directions together.
ROW_BAND = (0.5, 1.6)
ROW_PAIR_UNITS_PER_DAY = 8


def row_band(ref: int) -> tuple[int, int]:
    """(lowest, highest) tag a classmate may buy at, given the good's retail
    reference (`going_map()[good]["going"]`, already inside the ladder band)."""
    # The band is a hardening clamp (finding 16): it stays on the thin overnight
    # premium, so the richer rush crowd of stage 4 does not widen it.
    fair = max(1, int(ref)) * rushfolk.OVERNIGHT_PREMIUM
    lo = max(1, math.floor(fair * ROW_BAND[0]))
    return lo, max(lo + 1, math.ceil(fair * ROW_BAND[1]))


def shelf_tag_cap(world: World, good_id: str, sides: dict | None = None) -> int:
    return retail_band(world, good_id, sides)[1] * SHELF_TAG_MAX_BANDS


async def set_listing(
    db: AsyncSession, world: World, player: Player, good_id: str, price: int, stock_qty: int
) -> ShopListing:
    if not good_unlocked(world, good_id):
        raise GameError(f"{good_id} is not yet traded")
    if price <= 0 or price > 1_000_000:
        raise GameError("price out of range")
    cap = shelf_tag_cap(world, good_id, (await town_states(db, world)).get(good_id))
    if price > cap:
        raise GameError(f"price out of range: the sign painter stops at {cap} coppers "
                        f"for {T.GOODS[good_id].name.lower()}, and nobody in town pays "
                        "near that")
    if stock_qty < 0:
        raise GameError("stock cannot be negative")
    from . import rush as rush_svc     # late: the rush imports this module

    if await rush_svc.consigned_good(db, world, player) == good_id:
        raise GameError("That crate is the supplier's until the rush is over. Finish the "
                        "rush and what did not sell goes back.")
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

def retail_band(world: World, good_id: str, sides: dict | None) -> tuple[int, int]:
    """(low, high): the widest prices the TOWN itself would ever trade this good
    at today, i.e. the bottom rung of the townsfolk's bids and the top rung of
    the caravans' asks (engine/flow.FlowCurve.rungs). It is anchored on the
    template and moved only by the instructor's interventions (curve shifts,
    tax, subsidy), so no order or print a student makes can move it.

    Retail shoppers budget off the Market's going price, and that price CAN be
    set by a student: a lone resting bid with the asks bought out, or a wash
    print between two accounts (which leaves nothing resting, so "ignore lone
    bids" does not help, and yesterday's close is only the day's last print).
    Clamping the retail reference into this band bounds what a rush or the
    overnight shoppers will ever pay at about three times the anchor."""
    from . import townsfolk   # lazy: townsfolk -> market -> worlds, like dawn

    anchor = T.GOODS[good_id].anchor
    lad = T.FLOW_LADDER
    sides = sides or {}
    sell, buy = sides.get("sell"), sides.get("buy")
    hi = lo = None
    try:
        if sell is not None:
            c = townsfolk.curve_of(sell, world)
            hi = round(c.ref * c.price_mult * c.hi) + c.offset
        if buy is not None:
            c = townsfolk.curve_of(buy, world)
            lo = round(c.ref * c.price_mult * c.lo)
    except (TypeError, ValueError):
        hi = lo = None
    if hi is None:
        hi = round(anchor * lad["sell_hi"])
    if lo is None:
        lo = round(anchor * lad["buy_lo"])
    lo = max(1, int(lo))
    return lo, max(lo, int(hi))


def clamp_retail(world: World, good_id: str, price: int, sides: dict | None) -> int:
    lo, hi = retail_band(world, good_id, sides)
    return max(lo, min(hi, int(price)))


RETAIL_DRIFT_UP = 0.10   # how far over the last settled day a shopper's reference may run
# ... and never under the town's own keenest bid (trust round)
RETAIL_TOWN_BID_FLOOR = True
# The one tag recommendation (suggest_for) stays between what the Market pays
# and this many times what its stalls sell at, and names no number of its own
# for fewer expected customers or a smaller shelf than these.
SUGGEST_BAND_TOP = 1.6
SUGGEST_MIN_CROWD = 5
SUGGEST_MIN_UNITS = 4


async def settles(db: AsyncSession, world: World, closes: dict[str, int]) -> dict[str, int]:
    """{good: yesterday's settled price}: the band-held figure Call It judges a
    day by (forecast.day_figures: the day's trades averaged by units, or the
    close when fewer than three units changed hands). One purchase late in a
    day moves it only in proportion to the units it carried. A pure read."""
    from .forecast import day_figures   # late: forecast imports this module

    if world.world_day <= 0:
        return {}
    figs = await day_figures(db, world, world.world_day - 1, dict(closes))
    return {g: int(px) for g, (px, _how) in figs.items()}


async def going_map(db: AsyncSession, world: World) -> dict[str, dict]:
    """{good: {"going", "market", "settle", "band", "last_close", "change_pct"}}
    for every unlocked good. `going` is the RETAIL reference, what shoppers
    budget from and what the shop screens quote. `market` is the board's own
    going price (last print pulled inside the touch), for callers that want to
    say so.

    The retail reference follows the board DOWN at once (a crash is felt the
    same morning) but UP only as far as RETAIL_DRIFT_UP over yesterday's
    settled price, and never outside the town's ladder band (`retail_band`).
    The last print is one trade: a merchant who buys four loaves walks it up
    the caravans' asks by a third, and a rush crowd that budgeted from that
    print would then pay the same merchant a third more for every loaf on the
    shelf. A real rise shows in full the next morning, once a day has settled
    at it. A pure read."""
    town = await town_states(db, world)
    marks = await day_marks(db, world, town)
    touch = (await db.execute(
        select(DbOrder.good_id, DbOrder.side, func.max(DbOrder.price),
               func.min(DbOrder.price))
        .where(DbOrder.world_id == world.id, DbOrder.status == "open")
        .group_by(DbOrder.good_id, DbOrder.side))).all()
    bids = {g: hi for g, side, hi, lo in touch if side == "buy"}
    asks = {g: lo for g, side, hi, lo in touch if side == "sell"}
    # The town's own keenest bid (townsfolk, never a student): on a news day
    # it climbs at once, and a walk-in will not budget under what the town
    # itself is paying (trust round: "the Market pays 246" while the shop's
    # customers still reasoned from 161). No student order can move it.
    town_bids = {g: int(p) for g, p in (await db.execute(
        select(DbOrder.good_id, func.max(DbOrder.price))
        .join(Player, Player.id == DbOrder.player_id)
        .where(DbOrder.world_id == world.id, DbOrder.status == "open",
               DbOrder.side == "buy", DbOrder.remaining > 0, Player.is_npc.is_(True))
        .group_by(DbOrder.good_id))).all()}
    closes: dict[str, int] = {}
    for g, close in (await db.execute(
            select(PriceSnapshot.good_id, PriceSnapshot.close)
            .where(PriceSnapshot.world_id == world.id, PriceSnapshot.close.is_not(None),
                   PriceSnapshot.world_day >= world.world_day - 21)
            .order_by(PriceSnapshot.world_day))).all():
        closes[g] = close
    settled = await settles(db, world, closes)
    out: dict[str, dict] = {}
    for g in T.GOODS.values():
        if g.unlock_week > world.current_week:
            continue
        ref = marks.get(g.id, {}).get("last") or closes.get(g.id) or g.anchor
        market = int(going_price(ref, bids.get(g.id), asks.get(g.id)) or g.anchor)
        lo, hi = retail_band(world, g.id, town.get(g.id))
        going = max(lo, min(hi, market))
        settle = settled.get(g.id)
        if settle:
            going = max(lo, min(going, int(round(settle * (1 + RETAIL_DRIFT_UP)))))
        if RETAIL_TOWN_BID_FLOOR and town_bids.get(g.id):
            going = max(going, min(hi, town_bids[g.id], market))
        close = closes.get(g.id)
        change = round((going - close) * 100.0 / close, 1) if close else 0.0
        # The two live Market numbers every screen and every character names
        # (the same as prices.quotes): what the Market pays a seller now (the
        # best standing bid) and what its stalls sell at now (the cheapest
        # ask). `going` above is only the shoppers' budget reference.
        out[g.id] = {"going": int(going), "market": market, "settle": settle,
                     "band": [lo, hi], "last_close": close, "change_pct": change,
                     "market_pays": int(bids[g.id]) if bids.get(g.id) else None,
                     "market_asks": int(asks[g.id]) if asks.get(g.id) else None}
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

    # The close is the day boundary and holds the world: the one safe place to
    # give a world created before the secret existed its own (worlds.py).
    ensure_seed(world)
    seed = seed_root(world)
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
            levy = 0
            if s.sold > 0:
                l.qty -= s.sold
                l.sold_total += s.sold
                # a per-unit levy is paid on overnight sales as on any other
                per_unit = int(((world.market_rules or {}).get("taxes") or {}).get(good_id, 0) or 0)
                levy = max(0, min(l.price * s.sold, per_unit * s.sold))
                adjust_coins(player, l.price * s.sold - levy)
                total_sold += s.sold
            sale = {"good": good_id, "qty": s.sold, "price": l.price, "via": "overnight",
                    "turned_away": s.turned_away, "lost_to_rival": s.lost_to_rival,
                    "sold_out": s.sold_out}
            if levy:
                sale["tax"] = sale["levy"] = levy
                sale["tax_per_unit"] = per_unit
            await emit(db, world, "shop_sale", sale, actor=player.id)
    return total_sold


# -- does the shop pay? ---------------------------------------------------------------
# The honest comparison the shop screen shows: what the Market's waiting buyers
# would pay for the same goods right now, against the tag most walk-ins can pay.

async def market_quotes(db: AsyncSession, world: World, player: Player,
                        wants: dict[str, int]) -> dict[str, dict]:
    """{good: {"qty", "filled", "total", "unit", "best"}}: what selling
    `wants[good]` units to the Market's resting buyers would bring this
    instant, walking down the queue from the keenest (never the player's own
    bids), net of any per-unit tax. `unit` is the average per unit over the
    units that would fill, `best` the keenest buyer's price for one. A pure
    read; nothing is reserved."""
    goods = sorted(g for g, q in wants.items() if q > 0)
    out: dict[str, dict] = {g: {"qty": int(wants[g]), "filled": 0, "total": 0, "unit": 0,
                                "best": 0} for g in goods}
    if not goods:
        return out
    rows = (await db.execute(
        select(DbOrder.good_id, DbOrder.price, func.sum(DbOrder.remaining))
        .where(DbOrder.world_id == world.id, DbOrder.status == "open",
               DbOrder.side == "buy", DbOrder.good_id.in_(goods),
               DbOrder.player_id != player.id, DbOrder.remaining > 0)
        .group_by(DbOrder.good_id, DbOrder.price)
        .order_by(DbOrder.good_id, DbOrder.price.desc()))).all()
    taxes = (world.market_rules or {}).get("taxes") or {}
    for good, price, waiting in rows:
        q = out[good]
        net = max(0, int(price) - int(taxes.get(good, 0) or 0))
        if q["best"] == 0:
            q["best"] = net
        take = min(int(waiting or 0), q["qty"] - q["filled"])
        if take > 0:
            q["filled"] += take
            q["total"] += take * net
    for q in out.values():
        q["unit"] = int(round(q["total"] / q["filled"])) if q["filled"] else 0
    return out


def edge_pct(price: float, against: float) -> int | None:
    """How far `price` sits above `against`, in whole percent (None if unknown)."""
    if not against or against <= 0:
        return None
    return int(round((price - against) * 100.0 / against))


DAY_OPEN_KEY = "day_open"      # World.config: the Market as the day opened (close.py)
OWN_CROWD_DAYS = 3             # the merchant's last three rush days...
OWN_CROWD_MIN = 5              # ...and at least five customers who wanted the good
# Pushfix: the tag is worked out for a normally stocked shelf. With three
# units out, "the tag that would have taken the most" is the third-keenest
# purse of the week (bread at 500 with stalls at 258). Each earlier rush counts
# as if it had held the merchant's usual shelf of the good, never under this.
NORMAL_SHELF = 8


def tag_band(stalls: int | None, pays: int | None, ref: float) -> tuple[int, int]:
    """(low, high): where Pip's tag for a good may sit, so a player can check
    it against the Market. Never under what stalls sell at (else what the
    Market pays), never over SUGGEST_BAND_TOP times what stalls sell at (else
    times the shoppers' going price, when no stall is selling)."""
    base = int(stalls) if stalls else None
    lo = max(int(pays or 0), base or 0, 1)
    hi = int(math.ceil((base or max(1.0, float(ref))) * SUGGEST_BAND_TOP))
    return lo, max(lo, hi)


async def store_day_open(db: AsyncSession, world: World) -> None:
    """The close, once the new day is open: keep the Market's numbers and the
    shoppers' mood as the day starts, so the day's one tag recommendation is
    built from inputs that cannot move until the next close (numbers round,
    directive 1). Dict reassigned: JSON change tracking."""
    ctx = await retail_context(db, world)
    goods = {}
    for g, info in ctx["going"].items():
        mood = rushfolk.mood_of(ctx["conditions"], g)
        goods[g] = {"ref": int(info.get("going") or T.GOODS[g].anchor),
                    "pays": info.get("market_pays"), "asks": info.get("market_asks"),
                    "mood": mood}
    world.config = {**(world.config or {}),
                    DAY_OPEN_KEY: {"day": int(world.world_day), "goods": goods}}


def _day_open(world: World, ctx: dict, good: str) -> dict:
    """The day's opening Market for one good: the stored snapshot when the
    close wrote one for today, else (a brand-new world before its first close)
    the live numbers."""
    snap = (world.config or {}).get(DAY_OPEN_KEY) or {}
    if int(snap.get("day", -1)) == int(world.world_day):
        row = (snap.get("goods") or {}).get(good)
        if row:
            return row
    live = ctx["going"].get(good) or {}
    return {"ref": ref_of(ctx, good), "pays": live.get("market_pays"),
            "asks": live.get("market_asks"),
            "mood": rushfolk.mood_of(ctx["conditions"], good)}


async def own_crowd(db: AsyncSession, world: World, player: Player) -> dict:
    """What the merchant's own crowd said, from the rushes of their last
    OWN_CROWD_DAYS rush days BEFORE today (today's rushes never move today's
    tag): {"days": [..], "rushes": n, "met": {good: [{budget, qty}]},
    "stocked": {good, ...} of the latest of those rushes}. A pure read."""
    from . import rush as rush_svc

    days = [int(d) for d in (await db.scalars(
        select(RushSession.world_day).where(
            RushSession.world_id == world.id, RushSession.player_id == player.id,
            RushSession.status == "finished", RushSession.world_day < world.world_day)
        .group_by(RushSession.world_day)
        .order_by(RushSession.world_day.desc()).limit(OWN_CROWD_DAYS))).all()]
    out = {"days": days, "rushes": 0, "met": {}, "stocked": set(), "shelves": {}}
    if not days:
        return out
    sessions = (await db.scalars(
        select(RushSession).where(
            RushSession.world_id == world.id, RushSession.player_id == player.id,
            RushSession.status == "finished", RushSession.world_day.in_(days))
        .order_by(RushSession.world_day.desc(), RushSession.ordinal.desc()))).all()
    out["shelves"] = {}
    for k, s in enumerate(sessions):
        if k == 0:
            out["stocked"] = {g for g, q in (s.stock_start or {}).items() if int(q or 0) > 0}
        out["rushes"] += 1
        by_i = {c["i"]: c for c in (s.customers or [])}
        this: dict[str, list[dict]] = {}
        for r in s.results or []:
            c = by_i.get(r.get("i"))
            if c is None:
                continue
            row = {"budget": rush_svc._cap(c), "qty": int(c.get("qty") or 1)}
            out["met"].setdefault(c["good_id"], []).append(row)
            this.setdefault(c["good_id"], []).append(row)
        for g, rows in this.items():
            # each rush as it was: its crowd for the good and the shelf it had
            out["shelves"].setdefault(g, []).append(
                {"stock": int((s.stock_start or {}).get(g) or 0), "met": rows})
    return out


def usual_shelf(rushes: list[dict] | None) -> int:
    """The merchant's usual shelf of a good across `rushes` ([{stock, met}]):
    the median they put out, never under NORMAL_SHELF."""
    stocks = sorted(int(r["stock"]) for r in rushes or [] if int(r["stock"] or 0) > 0)
    mid = stocks[len(stocks) // 2] if stocks else 0
    return max(NORMAL_SHELF, mid)


def _best_for_crowd(met: list[dict], rushes: list[dict] | None = None) -> int:
    """The single tag that would have taken the most from these customers. With
    `rushes` ([{stock, met}], the merchant's own earlier rushes) each rush can
    sell only a normally stocked shelf (`usual_shelf`: the merchant's usual
    shelf of the good, at least NORMAL_SHELF), so a thin shelf on one day never
    turns the third-keenest purse into tomorrow's tag. Never the units out
    today."""
    best_p, best_take = 0, 0
    shelf = usual_shelf(rushes)
    for p in sorted({int(c["budget"]) for c in met}):
        if rushes:
            take = p * sum(min(shelf, sum(c["qty"] for c in r["met"] if c["budget"] >= p))
                           for r in rushes)
        else:
            take = p * sum(c["qty"] for c in met if c["budget"] >= p)
        if take > best_take or (take == best_take and p > best_p):
            best_p, best_take = p, take
    return best_p


async def day_tag(db: AsyncSession, world: World, player: Player, goods,
                  ctx: dict | None = None) -> dict[str, dict]:
    """THE tag recommendation (numbers round, directive 1): one per (merchant,
    good, world day). Built only from inputs fixed for the day (the merchant's
    rushes on earlier days and the Market as the day opened, stored by the
    close), so every route that asks, at any hour, gets the same object:
    {"tag", "basis", "line", "source", "confidence", "crowd", "can_pay_pct",
    "day", "qty", "market_pays", "market_asks", "why"}. It never depends on how
    many units are out. `market_pays`/`market_asks` are the LIVE board numbers
    (for the screens that quote the Market beside it); the tag is not moved by
    them during the day. A pure read."""
    from . import rush as rush_svc
    from . import shopkit

    goods = [g for g in goods if g in T.GOODS]
    if not goods:
        return {}
    ctx = ctx or await retail_context(db, world)
    perks = (await shopkit.dressing(db, player))["perks"]
    closing = int(perks.get("duration", 0)) // rush_svc.CLOSING_EVERY_S
    walk_ins = min(rush_svc.CUSTOMER_CAP,
                   rush_svc.BASE_CUSTOMERS + int(perks["walk_ins"]) + int(perks["flush"])
                   + int(perks["regulars"]) + int(perks["caravan"]) + closing)
    crowd_data = await own_crowd(db, world, player)
    out: dict[str, dict] = {}
    for g in goods:
        name = T.GOODS[g].name.lower()
        opened = _day_open(world, ctx, g)
        ref = max(1.0, float(opened.get("ref") or T.GOODS[g].anchor))
        mood = opened.get("mood")
        o_pays, o_asks = opened.get("pays"), opened.get("asks")
        met = crowd_data["met"].get(g) or []
        # Pushfix: the band every tag is held in, so a player can check it
        # against the Market: never under what stalls sell at, never over 1.6
        # times it. From the Market as the day opened (stored by the close), so
        # an order placed today, anyone's, cannot move anyone's tag.
        b_asks, b_pays = o_asks, o_pays
        lo, hi = tag_band(b_asks, b_pays, ref)
        if len(met) >= OWN_CROWD_MIN:
            source, confidence = "your_crowd", "steady"
            best = _best_for_crowd(met, crowd_data["shelves"].get(g))
            tag = max(lo, min(hi, best))
            crowd = int(round(len(met) / max(1, crowd_data["rushes"])))
            k = len(crowd_data["days"])
            line = (f"From your own crowd: {len(met)} customers wanted {name} over your last "
                    f"{k} rush day{'s' if k != 1 else ''}")
            if tag == best:
                line += f", and a steady {tag} would have taken the most from them."
            else:
                line += f". {_band_note(tag, best, b_asks, b_pays)}"
        else:
            source, confidence = "walk_ins", "rough"
            # Walk-ins are centred well above the Market: the dearest tag about
            # six in ten of them can pay, held in the same band.
            read = rushfolk.sensible_tag(ref, g, mood)
            tag = max(lo, min(hi, read))
            on = (crowd_data["stocked"] or set()) | {g}
            weights = {x: T.flow_spec(x).demand_q ** 0.6 for x in on if x in T.GOODS}
            crowd = int(round(walk_ins * weights[g] / max(1e-9, sum(weights.values()))))
            pct0 = int(round(100 * rushfolk.share_who_can_pay(tag, ref, g, mood)))
            line = (f"Not enough of your own customers for {name} yet, so this is Pip's read "
                    f"of the walk-ins, who pay more than the stalls: about "
                    f"{max(1, round(pct0 / 10))} in 10 can pay {tag}.")
            if tag != read:
                line += f" {_band_note(tag, read, b_asks, b_pays)}"
        pct = int(round(100 * rushfolk.share_who_can_pay(tag, ref, g, mood)))
        live = ctx["going"].get(g) or {}
        out[g] = {"tag": int(tag), "basis": line, "line": line, "source": source,
                  "confidence": confidence, "why": source, "band": [int(lo), int(hi)],
                  "crowd": max(0, crowd), "can_pay_pct": pct, "day": int(world.world_day),
                  "qty": max(2, int(math.ceil(max(1, crowd) * 1.3)) + 1),
                  "market_pays": live.get("market_pays"),
                  "market_asks": live.get("market_asks")}
    return out


def _band_note(tag: int, wanted: int, stalls: int | None, pays: int | None) -> str:
    """One plain sentence for a tag the Market band set (pushfix)."""
    if tag < wanted:
        if stalls:
            return (f"That points to {wanted}, but Pip keeps the tag within "
                    f"{SUGGEST_BAND_TOP:g} times what stalls sold at this morning "
                    f"({stalls}): {tag}.")
        return f"That points to {wanted}, but Pip keeps the tag within reach of the Market: {tag}."
    if stalls:
        return (f"That points to {wanted}, but Pip never tags under what stalls sold at "
                f"this morning ({stalls}): {tag}.")
    return (f"That points to {wanted}, but Pip never tags under what the Market paid this "
            f"morning ({pays}): {tag}.")


async def suggest_for(db: AsyncSession, world: World, player: Player,
                      units: dict[str, int], ctx: dict | None = None) -> dict[str, dict]:
    """The one recommendation (`day_tag`) for these goods. `units` names the
    goods; how many are out no longer changes the tag (numbers round)."""
    return await day_tag(db, world, player, list(units), ctx)


async def pays_view(db: AsyncSession, world: World, player: Player) -> dict:
    """GET /shop/pays: for every good on the player's shelves or in their
    pack, the Market's instant price, the tag most walk-ins can pay and the
    gap between them; plus what the player's own recent rushes actually took
    over the Market. A pure read."""
    ctx = await retail_context(db, world)
    shelves = {l.good_id: l for l in (await db.scalars(
        select(ShopListing).where(ShopListing.world_id == world.id,
                                  ShopListing.player_id == player.id))).all()}
    held = {g: int(q) for g, q in (await db.execute(
        select(Inventory.good_id, Inventory.qty).where(
            Inventory.world_id == world.id, Inventory.player_id == player.id,
            Inventory.qty > 0))).all()}
    goods = sorted(g for g in set(shelves) | set(held) if g in ctx["going"])
    wants = {g: max(1, (shelves[g].qty if g in shelves else 0) + held.get(g, 0)) for g in goods}
    quotes = await market_quotes(db, world, player, wants)
    # One recommendation per shelf, from one function (stage 5), for the units
    # actually on it (a good only in the pack is advised as a full shelf).
    tips = await suggest_for(
        db, world, player,
        {g: (int(shelves[g].qty) if g in shelves and shelves[g].qty > 0 else held.get(g, 0))
         for g in goods},
        ctx)
    rows = []
    for g in goods:
        ref = ref_of(ctx, g)
        mood = rushfolk.mood_of(ctx["conditions"], g)
        suggest = tips[g]["tag"]
        q = quotes[g]
        market_one = q["best"] or 0
        tag = int(shelves[g].price) if g in shelves else None
        name = T.GOODS[g].name
        edge = edge_pct(suggest, market_one)
        if edge is None:
            line = (f"Nobody at the Market is buying {name.lower()} right now. "
                    f"Your walk-ins will. {tips[g]['basis']}")
        elif edge > 0:
            line = (f"The Market pays {market_one} for {name.lower()} right now. "
                    f"{tips[g]['basis']} That is {edge}% more on every one you sell here.")
        else:
            line = (f"The Market pays {market_one} for {name.lower()} right now, as much as "
                    f"your walk-ins will. Sell this one at the Market today.")
        rows.append({
            "good_id": g, "name": name, "going": ref, "tag": tag,
            "on_shelf": int(shelves[g].qty) if g in shelves else 0, "held": held.get(g, 0),
            "suggest": suggest, "suggest_why": tips[g]["why"], "suggest_line": tips[g]["line"],
            "suggest_basis": tips[g]["basis"], "suggest_confidence": tips[g]["confidence"],
            "market_pays": tips[g]["market_pays"], "market_asks": tips[g]["market_asks"],
            "suggest_qty": tips[g]["qty"],
            "can_pay_pct": tips[g]["can_pay_pct"],
            "tag_can_pay_pct": (int(round(100 * rushfolk.share_who_can_pay(tag, ref, g, mood)))
                                if tag else None),
            "market": {"one": market_one, "qty": q["qty"], "filled": q["filled"],
                       "total": q["total"], "unit": q["unit"]},
            "edge_pct": edge, "line": line,
        })
    # From the data: what the last few rushes took a unit, against what the
    # Market was paying at each bell (kept on the session when it started).
    recent = (await db.scalars(
        select(RushSession).where(RushSession.world_id == world.id,
                                  RushSession.player_id == player.id,
                                  RushSession.status == "finished", RushSession.units > 0)
        .order_by(RushSession.world_day.desc(), RushSession.ordinal.desc()).limit(5))).all()
    took = would = units = 0
    for s in recent:
        m = ((s.reveal or {}).get("market") or {})
        if m.get("would_pay"):
            took += int(s.revenue)
            would += int(m["would_pay"])
            units += int(s.units)
    yours = None
    if would > 0:
        e = edge_pct(took, would)
        yours = {"rushes": len(recent), "units": units, "took": took, "market_would_pay": would,
                 "edge_pct": e,
                 "priced_at": "market_pays",
                 "line": (f"Your last {units} units over the counter took {took} coppers. At "
                          f"what the Market paid when each bell rang, they would have "
                          f"fetched {would}: "
                          + (f"the shop earned you {e}% more." if e > 0 else
                             f"the Market would have paid {abs(e)}% more. Try a dearer tag."
                             if e < 0 else "it came out even."))}
    return {"goods": rows, "yours": yours,
            "premium_note": ("Walk-ins pay more than the Market because they want it now and "
                             "from you. The Market takes any amount at once; the shop sells "
                             "to the people who walk in.")}


# -- stock like last time (numbers round, directive 5) ---------------------------------

async def restock_plan(db: AsyncSession, world: World, player: Player) -> dict:
    """GET /shop/restock: the shelves of the merchant's last rush on their own
    stock (a crate rush is skipped), filled from the shelf and the pack where
    they allow, at today's one tag (`day_tag`). Writes nothing.
    {"session_id", "day", "lines": [{good_id, name, want, qty, tag, on_shelf}],
    "short": [{good_id, name, want, have}], "line"}."""
    from . import rush as rush_svc

    sessions = (await db.scalars(
        select(RushSession).where(
            RushSession.world_id == world.id, RushSession.player_id == player.id,
            RushSession.status == "finished")
        .order_by(RushSession.world_day.desc(), RushSession.ordinal.desc()).limit(8))).all()
    last = next((s for s in sessions if not (s.context or {}).get("consign")
                 and any(int(q or 0) > 0 for q in (s.stock_start or {}).values())), None)
    if last is None:
        return {"session_id": None, "day": None, "lines": [], "short": [],
                "line": "Run a rush first, and this will stock the same shelves again."}
    consigned = await rush_svc.consigned_good(db, world, player)
    want = {g: int(q) for g, q in sorted((last.stock_start or {}).items())
            if int(q or 0) > 0 and g in T.GOODS and g != consigned}
    shelves = {l.good_id: l for l in (await db.scalars(
        select(ShopListing).where(ShopListing.world_id == world.id,
                                  ShopListing.player_id == player.id))).all()}
    held = {g: int(q) for g, q in (await db.execute(
        select(Inventory.good_id, Inventory.qty).where(
            Inventory.world_id == world.id, Inventory.player_id == player.id,
            Inventory.good_id.in_(list(want))))).all()}
    tags = await day_tag(db, world, player, list(want))
    lines, short = [], []
    for g, w in want.items():
        name = T.GOODS[g].name
        on = int(shelves[g].qty) if g in shelves else 0
        have = on + held.get(g, 0)
        qty = min(w, have)
        if g not in tags or not good_unlocked(world, g):
            short.append({"good_id": g, "name": name, "want": w, "have": 0})
            continue
        tag = min(int(tags[g]["tag"]),
                  shelf_tag_cap(world, g, (await town_states(db, world)).get(g)))
        if qty > 0:
            lines.append({"good_id": g, "name": name, "want": w, "qty": qty, "tag": tag,
                          "on_shelf": on})
        if qty < w:
            short.append({"good_id": g, "name": name, "want": w, "have": have})
    if not lines:
        line = "Nothing in your pack fills those shelves. Make or buy more first."
    elif short:
        line = ("Not everything is in your pack: "
                + ", ".join(f"{s['name'].lower()} {s['have']} of {s['want']}" for s in short)
                + ".")
    else:
        line = "Everything from last time is in your pack."
    return {"session_id": str(last.id), "day": int(last.world_day), "lines": lines,
            "short": short, "line": line}


async def restock(db: AsyncSession, world: World, player: Player) -> dict:
    """POST /shop/restock: apply the plan (shelf qty is the shelf's total, as
    POST /shop takes it; a shelf already fuller than last time is left as it
    is, only its tag set). Coppers never move: goods go from pack to shelf."""
    plan = await restock_plan(db, world, player)
    if not plan["lines"]:
        raise GameError(plan["line"])
    for row in plan["lines"]:
        await set_listing(db, world, player, row["good_id"], row["tag"],
                          max(int(row["qty"]), int(row["on_shelf"])))
    await emit(db, world, "shop_restocked",
               {"session": plan["session_id"],
                "goods": {r["good_id"]: r["qty"] for r in plan["lines"]}}, actor=player.id)
    return {**plan, "done": True}
