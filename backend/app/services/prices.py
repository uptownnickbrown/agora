"""One price of record.

A good has exactly one official price for a closed day: the **day price**.
It is the figure Call It asks about and is judged on, the one the Crier's
market report prints, the one the Market board calls "yesterday", the one the
instructor's charts and Monday Brief quote. Before this module each of those
read its own number (the day's last print, a volume-weighted average, a
retail reference) and one good could show five "prices" on five screens.

The day price of a good is

  * the average of the day's trades that a merchant took part in, weighted by
    units, each print first held inside the town's own ladder band
    (shops.retail_band), when at least MIN_PRINT_UNITS changed hands ("vwap");
  * otherwise the day's last price in the lane, held inside the same band
    ("close").

`settle` is that rule as a pure function; everything else here reads rows and
applies it. Nothing in this module writes.

The second thing a screen quotes is the **live** price: `quotes()` returns,
per good, what a unit changes hands for right now (`going`: the last print
pulled inside the standing bids and asks), what the Market pays a seller this
second (`market_pays`: the best standing bid), what it charges a buyer
(`market_asks`), today's day price so far and yesterday's day price. The
Market board, Pip and the forecast read these from here.
"""
from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import DbOrder, DbTrade, PriceSnapshot, World

# Fewer units than this between merchants in a day and there is nothing to
# average: the day's last price in the lane stands.
MIN_PRINT_UNITS = 3


def settle(prints: list[tuple[int, int]], close: int | None,
           lo: int, hi: int) -> tuple[int, str] | None:
    """(day price, how) from the day's prints [(price, units)] and its last
    price, or None when the day had neither. `how` is "vwap" or "close"."""
    units = sum(int(q) for _, q in prints)
    if units >= MIN_PRINT_UNITS:
        total = sum(max(lo, min(hi, int(p))) * int(q) for p, q in prints)
        return max(1, int(round(total / units))), "vwap"
    if close:
        return max(lo, min(hi, int(close))), "close"
    return None


def within_the_law(going: int | None, rules: dict) -> int | None:
    """The going price can never sit outside a legal ceiling or floor: the
    last print may be from before the decree (bread "going for 218" under a
    ceiling of 173, with nothing able to trade above 173)."""
    if going is None:
        return None
    if rules.get("ceiling") is not None:
        going = min(int(going), int(rules["ceiling"]))
    if rules.get("floor") is not None:
        going = max(int(going), int(rules["floor"]))
    return going


async def _bands(db: AsyncSession, world: World, town: dict | None = None) -> tuple[dict, dict]:
    from .market import town_states
    from .shops import retail_band      # late: shops imports the forecast, which imports this

    town = town if town is not None else await town_states(db, world)
    return town, {gid: retail_band(world, gid, town.get(gid)) for gid in T.GOODS}


async def _prints(db: AsyncSession, world: World, first: int, last: int
                  ) -> dict[tuple[str, int], list[tuple[int, int]]]:
    rows = (await db.execute(
        select(DbTrade.good_id, DbTrade.world_day, DbTrade.price, func.sum(DbTrade.qty))
        .where(DbTrade.world_id == world.id, DbTrade.world_day >= first,
               DbTrade.world_day <= last)
        .group_by(DbTrade.good_id, DbTrade.world_day, DbTrade.price))).all()
    out: dict[tuple[str, int], list[tuple[int, int]]] = {}
    for gid, day, price, qty in rows:
        out.setdefault((gid, int(day)), []).append((int(price), int(qty or 0)))
    return out


async def for_day(db: AsyncSession, world: World, day: int,
                  closes: dict[str, int | None]) -> dict[str, tuple[int, str]]:
    """{good: (day price, how)} for one day, given each good's last price that
    day. This is the call the forecast resolves on (forecast.day_figures)."""
    _town, bands = await _bands(db, world)
    prints = await _prints(db, world, day, day)
    out: dict[str, tuple[int, str]] = {}
    for gid in set(closes) | {g for g, _ in prints}:
        if gid not in T.GOODS:
            continue
        lo, hi = bands[gid]
        fig = settle(prints.get((gid, day), []), closes.get(gid), lo, hi)
        if fig is not None:
            out[gid] = fig
    return out


async def record(db: AsyncSession, world: World, first: int, last: int | None = None,
                 goods: list[str] | None = None) -> dict[str, dict[int, dict]]:
    """{good: {day: {"price", "how", "print", "volume", "unfilled"}}} for every
    closed day from `first` to `last` on which the good had a price. `print`
    is the day's raw last trade (what the snapshot calls its close). Days are
    in ascending order."""
    last = world.world_day - 1 if last is None else int(last)
    q = select(PriceSnapshot).where(
        PriceSnapshot.world_id == world.id, PriceSnapshot.world_day >= first,
        PriceSnapshot.world_day <= last, PriceSnapshot.close.is_not(None))
    if goods:
        q = q.where(PriceSnapshot.good_id.in_(goods))
    snaps = (await db.scalars(q.order_by(PriceSnapshot.world_day))).all()
    if not snaps:
        return {}
    _town, bands = await _bands(db, world)
    prints = await _prints(db, world, first, last)
    out: dict[str, dict[int, dict]] = {}
    for s in snaps:
        if s.good_id not in T.GOODS:
            continue
        lo, hi = bands[s.good_id]
        fig = settle(prints.get((s.good_id, s.world_day), []), s.close, lo, hi)
        if fig is None:
            continue
        out.setdefault(s.good_id, {})[int(s.world_day)] = {
            "price": fig[0], "how": fig[1], "print": int(s.close),
            "volume": int(s.volume or 0), "unfilled": int(s.unfilled_demand or 0)}
    return out


def latest(days: dict[int, dict] | None) -> dict | None:
    """The newest entry of one good's `record` (its last closed day with a price)."""
    if not days:
        return None
    return days[max(days)]


async def quotes(db: AsyncSession, world: World, *, town: dict | None = None,
                 marks: dict | None = None, days: int = 21,
                 player=None) -> dict[str, dict]:
    """Every unlocked good's live and official prices, from one place:

      going                what a unit changes hands for right now
      market_pays          the best standing bid: what the Market pays a seller now
      market_asks          the cheapest stall: what the Market charges a buyer now
      day_price            today's day price so far (None before the first print)
      day_price_how        "vwap" | "close" | None
      day_price_yesterday  the day price of the last closed day (the price of record)
      last_print           that day's raw last trade
      series               day prices of the last `days` closed days, oldest first
      change_pct           going against day_price_yesterday, in percent
      volume_today         units printed today (merchants' and the town's)

    The two LIVE numbers every screen and character uses to say what the
    Market does are `market_pays` ("the Market pays N": sell now) and
    `market_asks` ("stalls sell at N": buy now). None means nobody stands on
    that side. `day_price_yesterday` is named as "yesterday's day price" and
    appears only where a forecast is discussed. With `player`, that player's
    own resting orders are left out of both live numbers (your own bid is not
    what the Market pays you). A pure read."""
    from .market import day_marks, going_price, good_unlocked, rules_for

    town, bands = await _bands(db, world, town)
    marks = marks if marks is not None else await day_marks(db, world, town)
    touch = (await db.execute(
        select(DbOrder.good_id, DbOrder.side, func.max(DbOrder.price), func.min(DbOrder.price))
        .where(DbOrder.world_id == world.id, DbOrder.status == "open")
        .group_by(DbOrder.good_id, DbOrder.side))).all()
    bids = {g: hi for g, side, hi, lo in touch if side == "buy"}
    asks = {g: lo for g, side, hi, lo in touch if side == "sell"}
    pays, sells = bids, asks
    if player is not None:
        others = (await db.execute(
            select(DbOrder.good_id, DbOrder.side, func.max(DbOrder.price), func.min(DbOrder.price))
            .where(DbOrder.world_id == world.id, DbOrder.status == "open",
                   DbOrder.remaining > 0, DbOrder.player_id != player.id)
            .group_by(DbOrder.good_id, DbOrder.side))).all()
        pays = {g: hi for g, side, hi, lo in others if side == "buy"}
        sells = {g: lo for g, side, hi, lo in others if side == "sell"}
    today = world.world_day
    past = await record(db, world, today - days, today - 1)
    live = await _prints(db, world, today, today)
    out: dict[str, dict] = {}
    for g in T.GOODS.values():
        if not good_unlocked(world, g.id):
            continue
        hist = past.get(g.id) or {}
        newest = latest(hist)
        m = marks.get(g.id, {})
        lo, hi = bands[g.id]
        now = settle(live.get((g.id, today), []), m.get("last"), lo, hi)
        yesterday = newest["price"] if newest else None
        ref = m.get("last") or (newest["print"] if newest else None) or g.anchor
        going = within_the_law(going_price(ref, bids.get(g.id), asks.get(g.id)),
                               rules_for(world, g.id))
        change = round((going - yesterday) * 100.0 / yesterday, 1) if going and yesterday else 0.0
        out[g.id] = {
            "going": going, "market_pays": pays.get(g.id), "market_asks": sells.get(g.id),
            "day_price": now[0] if now else None, "day_price_how": now[1] if now else None,
            "day_price_yesterday": yesterday,
            "last_print": newest["print"] if newest else None,
            "series": [hist[d]["price"] for d in sorted(hist)],
            "change_pct": change,
            "volume_today": int(m.get("volume", 0) or 0) + int(m.get("town_volume", 0) or 0),
        }
    return out


async def charts(db: AsyncSession, world: World, first: int | None = None,
                 last: int | None = None) -> dict[str, list[dict]]:
    """{good: [{"day", "close", "print", "volume", "unfilled"}]} for the
    instructor's charts and the playbook, oldest day first. `close` is the
    day price (the price of record); `print` is the raw last trade. A day on
    which nothing printed keeps its row with `close: None`."""
    q = select(PriceSnapshot).where(PriceSnapshot.world_id == world.id)
    if first is not None:
        q = q.where(PriceSnapshot.world_day >= first)
    if last is not None:
        q = q.where(PriceSnapshot.world_day <= last)
    snaps = (await db.scalars(q.order_by(PriceSnapshot.good_id, PriceSnapshot.world_day))).all()
    if not snaps:
        return {}
    lo_day = min(s.world_day for s in snaps)
    hi_day = max(s.world_day for s in snaps)
    _town, bands = await _bands(db, world)
    prints = await _prints(db, world, lo_day, hi_day)
    out: dict[str, list[dict]] = {}
    for s in snaps:
        fig = None
        if s.good_id in T.GOODS and s.close is not None:
            lo, hi = bands[s.good_id]
            fig = settle(prints.get((s.good_id, s.world_day), []), s.close, lo, hi)
        out.setdefault(s.good_id, []).append(
            {"day": s.world_day, "close": fig[0] if fig else s.close, "print": s.close,
             "volume": s.volume, "unfilled": s.unfilled_demand})
    return out
