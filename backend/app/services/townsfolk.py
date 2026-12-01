"""The town: townsfolk who buy and caravans that sell (economy v2).

This is the production wrapper around app/engine/flow.py. Each good has two
NPCSchedule rows (side "buy" = townsfolk demand, side "sell" = caravan
supply); a row is one FlowCurve plus the ladder's persisted state. Two NPC
players own the orders, The Townsfolk and The Caravans, so the two ladders
meet each other through the ordinary matching engine and the book can never
rest crossed (v1's single "Countryside" NPC skipped its own orders and left a
free arbitrage on the book).

`tick` is the heartbeat. It is a function of elapsed time: each rung refills
by its flow times the time since the last tick, capped at its standing depth,
so calling it twice in a row does nothing the second time (v1's fast tick
re-posted the whole day's flow on every call). It cancels and posts only the
difference between the book the ladders want and the book that is resting.

Who calls it: the worker's fast tick, `POST /market/pulse` from any open
market screen (rate limited, so the market breathes even with no worker), the
daily close (`open_day`), world creation, and the seeders / bots with an
explicit `dt` so a simulated day gets a day's worth of flow.
"""
from __future__ import annotations

import math
import random
import time

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..engine.flow import FlowCurve, diff_book, plan_side
from ..engine.orderbook import BUY, SELL
from ..models import DbOrder, NPCSchedule, Player, PriceSnapshot, World
from .market import FOREVER_DAYS, Book, rules_for, stamp
from .worlds import good_unlocked

TOWNSFOLK_NAME = "The Townsfolk"
CARAVANS_NAME = "The Caravans"
LIVE_STATES = ("onboarding", "active", "tournament")
TAPE_KEEP = 8


def class_size(world: World) -> int:
    """Flows scale with the roster the instructor expected (minimum 8)."""
    return max(8, int((world.config or {}).get("expected_students", 30) or 30))


def _curve_params(good_id: str, side: str, n: int) -> dict:
    good = T.GOODS[good_id]
    spec = T.flow_spec(good_id)
    lad = T.FLOW_LADDER
    if side == "buy":
        return dict(ref=float(good.anchor), flow=spec.demand_q * n,
                    elasticity=spec.demand_elasticity, lo=lad["buy_lo"], hi=lad["buy_hi"],
                    floor_flow=spec.pedlar_q * n)
    return dict(ref=good.anchor * spec.supply_ref, flow=spec.supply_q * n,
                elasticity=spec.supply_elasticity,
                lo=spec.supply_floor / spec.supply_ref,
                hi=lad["sell_hi"] / spec.supply_ref, floor_flow=0.0)


def curve_of(sched: NPCSchedule, world: World) -> FlowCurve:
    """The FlowCurve one schedule row describes, with today's shifts applied:
    intervention multipliers, and for the caravans the per-unit tax (they pass
    it on) less any subsidy."""
    lad = T.FLOW_LADDER
    rules = rules_for(world, sched.good_id)
    return FlowCurve(
        side=BUY if sched.side == "buy" else SELL,
        ref=sched.ref, q_ref=sched.flow, elasticity=sched.elasticity,
        lo=sched.lo, hi=sched.hi, step=lad["step"],
        patience_days=lad["patience_days"],
        touch_patience_days=lad["touch_patience_days"],
        creep_per_day=lad["creep_per_day"],
        floor_flow=sched.floor_flow or 0.0,
        price_mult=sched.price_mult or 1.0, qty_mult=sched.qty_mult or 0.0,
        offset=(rules["tax"] - rules["subsidy"]) if sched.side == "sell" else 0,
    )


# -- seeding ----------------------------------------------------------------------

async def ensure_curves(db: AsyncSession, world: World
                        ) -> tuple[dict[str, dict[str, NPCSchedule]], Player, Player]:
    """The world's curves and its two town agents, creating or upgrading them
    as needed. Idempotent. A v1 world (one "Countryside" NPC, band schedules)
    is upgraded in place: its rows gain curve parameters from the template,
    the two agents are created, and the old NPC's resting orders are pulled."""
    scheds = (await db.scalars(
        select(NPCSchedule).where(NPCSchedule.world_id == world.id))).all()
    npcs = (await db.scalars(
        select(Player).where(Player.world_id == world.id, Player.is_npc))).all()
    town = next((p for p in npcs if p.merchant_name == TOWNSFOLK_NAME), None)
    caravans = next((p for p in npcs if p.merchant_name == CARAVANS_NAME), None)
    by_good: dict[str, dict[str, NPCSchedule]] = {}
    for s in scheds:
        by_good.setdefault(s.good_id, {})[s.side] = s
    complete = (town is not None and caravans is not None
                and all(s.ref is not None for s in scheds)
                and all(len(by_good.get(g, {})) == 2 for g in T.GOODS))
    if complete:
        return by_good, town, caravans

    if town is None:
        town = Player(world_id=world.id, merchant_name=TOWNSFOLK_NAME, is_npc=True, coins=0)
        db.add(town)
    if caravans is None:
        caravans = Player(world_id=world.id, merchant_name=CARAVANS_NAME, is_npc=True, coins=0)
        db.add(caravans)
    await db.flush()
    n = class_size(world)
    for good_id in T.GOODS:
        for side, npc in (("buy", town), ("sell", caravans)):
            sched = by_good.setdefault(good_id, {}).get(side)
            params = _curve_params(good_id, side, n)
            if sched is None:
                sched = NPCSchedule(world_id=world.id, good_id=good_id, side=side,
                                    npc_player_id=npc.id, p_low=0, p_high=0, qty_per_day=0)
                db.add(sched)
                by_good[good_id][side] = sched
            if sched.ref is None:
                for key, value in params.items():
                    setattr(sched, key, value)
                sched.state = None
                # the legacy band columns, kept meaningful for old readers
                sched.p_low = max(1, round(params["ref"] * params["lo"]))
                sched.p_high = max(1, round(params["ref"] * params["hi"]))
                sched.qty_per_day = max(1, round(params["flow"]))
            sched.npc_player_id = npc.id
    # Any other NPC is the v1 Countryside: its crossed ladder comes off the book.
    stale = [p.id for p in npcs if p.id not in (town.id, caravans.id)]
    if stale:
        for row in (await db.scalars(
                select(DbOrder).where(DbOrder.world_id == world.id,
                                      DbOrder.status == "open",
                                      DbOrder.player_id.in_(stale)))).all():
            row.status = "cancelled"
    await db.flush()
    return by_good, town, caravans


async def _latest_closes(db: AsyncSession, world: World) -> dict[str, int]:
    rows = (await db.execute(
        select(PriceSnapshot.good_id, PriceSnapshot.close)
        .where(PriceSnapshot.world_id == world.id, PriceSnapshot.close.is_not(None))
        .order_by(PriceSnapshot.world_day))).all()
    return {g: c for g, c in rows}


# -- the heartbeat ----------------------------------------------------------------

async def tick(db: AsyncSession, world: World, dt: float | None = None, *,
               now: float | None = None, goods: list[str] | None = None,
               max_dt: float | None = None, keep_clock: bool = False) -> dict:
    """Advance the town's ladders by `dt` world days (default: the real time
    since the last tick, at most FLOW_LADDER["max_tick_days"]).

    Returns {"dt", "posted", "cancelled", "prints": [{"good_id","price","qty",
    "town": bool}]}: every deal the tick made, the town's own and those that
    filled a student's resting order. The caller owns the transaction and, on
    Postgres, should hold the world row lock (pulse and the worker do)."""
    now = time.time() if now is None else now
    cfg = dict(world.config or {})
    clock = dict(cfg.get("market_tick") or {})
    lad = T.FLOW_LADDER
    if dt is None:
        last = clock.get("at")
        dt = 0.0 if last is None else (now - last) / 86400.0
    dt = max(0.0, min(dt, lad["max_tick_days"] if max_dt is None else max_dt))
    n_tick = int(clock.get("n", 0)) + 1

    by_good, town, caravans = await ensure_curves(db, world)
    wanted = [g for g in T.GOODS if goods is None or g in goods]
    q = select(DbOrder).where(DbOrder.world_id == world.id, DbOrder.status == "open")
    if goods is not None:
        q = q.where(DbOrder.good_id.in_(wanted))
    rows = (await db.scalars(q.order_by(DbOrder.seq).with_for_update())).all()
    rows_by_good: dict[str, list[DbOrder]] = {}
    for r in rows:
        rows_by_good.setdefault(r.good_id, []).append(r)
    seq = [(await db.scalar(select(func.max(DbOrder.seq)).where(
        DbOrder.world_id == world.id)) or 0) + 1]
    players: dict = {town.id: town, caravans.id: caravans}
    seed = cfg.get("rng_seed", str(world.id))
    closes: dict[str, int] | None = None
    forever = world.world_day + FOREVER_DAYS
    report = {"dt": round(dt, 5), "posted": 0, "cancelled": 0, "prints": []}

    for good_id in wanted:
        sides = by_good.get(good_id, {})
        book = Book(db, world, good_id, rows_by_good.get(good_id, []), seq, players)
        rules = rules_for(world, good_id)
        live = good_unlocked(world, good_id)
        order = ["buy", "sell"]
        if random.Random(f"flow:{seed}:{world.world_day}:{n_tick}:{good_id}").random() < 0.5:
            order.reverse()        # neither side always speaks first
        plans = []
        for side in order:
            sched = sides.get(side)
            if sched is None:
                continue
            npc = town if side == "buy" else caravans
            mine = book.open_rows(npc.id, side)
            if sched.paused or not live or not sched.flow:
                for r in mine:      # a paused curve leaves the square
                    await book.withdraw(r)
                    report["cancelled"] += 1
                if (sched.state or {}).get("p"):
                    sched.state = {**sched.state, "p": {}}
                continue
            resting: dict[int, int] = {}
            for r in mine:
                resting[r.price] = resting.get(r.price, 0) + r.remaining
            mark = None
            if not (sched.state or {}).get("t"):
                if closes is None:
                    closes = await _latest_closes(db, world)
                mark = closes.get(good_id) or T.GOODS[good_id].anchor
            desired, new_state = plan_side(
                curve_of(sched, world), sched.state, resting, dt, mark=mark,
                ceiling=rules["ceiling"], floor=rules["floor"])
            plans.append((side, sched, npc, mine, resting, desired, new_state))

        town_prints: list[tuple[int, int]] = []
        for side, sched, npc, mine, resting, desired, new_state in plans:
            clear, post = diff_book(resting, desired)
            if clear:
                gone = set(clear)
                for r in mine:
                    if r.price in gone:
                        await book.withdraw(r)
                        report["cancelled"] += 1
            # the eager crowd speaks first, then the patient rungs
            post.sort(key=lambda pq: -pq[0] if side == "buy" else pq[0])
            for price, units in post:
                fills, _row, _filled = await book.submit(npc, side, units, price, forever)
                report["posted"] += 1
                for f in fills:
                    report["prints"].append({"good_id": good_id, "price": f.price,
                                             "qty": f.qty, "town": f.town})
                    if f.town:
                        town_prints.append((f.price, f.qty))
            old = sched.state or {}
            sched.state = {**{k: old[k] for k in ("day", "tape") if k in old}, **new_state}

        if town_prints:
            keeper = sides.get("buy") or sides.get("sell")
            state = dict(keeper.state or {})
            day = dict(state.get("day") or {})
            tape = list(state.get("tape") or [])
            merged: dict[int, int] = {}
            for price, qty in town_prints:
                merged[price] = merged.get(price, 0) + qty
            for price, qty in town_prints:
                s = stamp()
                if day.get("o") is None:
                    day.update(o=price, os=s, h=price, l=price)
                day["h"], day["l"] = max(day["h"], price), min(day["l"], price)
                day["c"], day["cs"] = price, s
                day["v"] = day.get("v", 0) + qty
            day["n"] = day.get("n", 0) + len(merged)
            for price, qty in merged.items():
                tape.append([price, qty, round(now, 1)])
            state["day"], state["tape"] = day, tape[-TAPE_KEEP:]
            keeper.state = state

    if not keep_clock:
        world.config = {**cfg, "market_tick": {"at": now, "n": n_tick}}
    return report


async def open_day(db: AsyncSession, world: World, *, now: float | None = None) -> dict:
    """The start of a world day (and of a world): lapse the shocks that have
    run their course, wipe the day's tallies, and credit the town its night.
    Called at world creation and as the last step of every daily close."""
    by_good, _town, _caravans = await ensure_curves(db, world)
    for sides in by_good.values():
        for sched in sides.values():
            if sched.revert_day is not None and world.world_day >= sched.revert_day:
                sched.price_mult = 1.0
                sched.qty_mult = 1.0
                sched.revert_day = None
            state = sched.state
            if state and (state.get("u") or state.get("day")):
                sched.state = {**state, "u": 0.0, "day": {}}
    rules = dict(world.market_rules or {})
    yields = {g: y for g, y in (rules.get("yields") or {}).items()
              if y.get("until") is None or world.world_day < y["until"]}
    if yields != (rules.get("yields") or {}):
        rules["yields"] = yields
        world.market_rules = rules
    now = time.time() if now is None else now
    last = ((world.config or {}).get("market_tick") or {}).get("at")
    real = 0.0 if last is None else (now - last) / 86400.0
    overnight = T.FLOW_LADDER["overnight_days"]
    return await tick(db, world, max(real, overnight), now=now, max_dt=max(overnight, 0.5))


async def pulse(db: AsyncSession, world: World, *, now: float | None = None) -> dict:
    """The rate-limited tick behind POST /market/pulse and the worker's fast
    tick: the world moves at most once per BALANCE["pulse_min_seconds"], no
    matter how many screens ask. Takes the world row lock, so two pulses
    landing together serialize and the second sees the first's stamp."""
    now = time.time() if now is None else now
    every = T.BALANCE["pulse_min_seconds"]
    locked = await db.scalar(
        select(World).where(World.id == world.id).with_for_update()
        .execution_options(populate_existing=True))
    world = locked or world
    cfg = world.config or {}
    if world.state not in LIVE_STATES or cfg.get("demo_candidate"):
        return {"ticked": False, "next_in": every, "prints": []}
    last = (cfg.get("market_tick") or {}).get("at")
    if last is not None and now - last < every:
        return {"ticked": False, "next_in": max(1, math.ceil(every - (now - last))),
                "prints": []}
    report = await tick(db, world, now=now)
    return {"ticked": True, "next_in": every, "prints": report["prints"]}


# -- shifts (interventions and scripted beats) -----------------------------------

async def shift_curve(
    db: AsyncSession,
    world: World,
    good_id: str,
    side: str,
    price_mult: float | None = None,
    qty_mult: float | None = None,
    revert_after_days: int | None = None,
) -> None:
    """Slide one curve: `price_mult` along the price axis (what people will
    pay / what it costs to bring), `qty_mult` on the flow. With
    `revert_after_days` it snaps back at that day's open."""
    by_good, _town, _caravans = await ensure_curves(db, world)
    sched = by_good.get(good_id, {}).get(side)
    if sched is None:
        return
    if price_mult is not None:
        sched.price_mult = price_mult
    if qty_mult is not None:
        sched.qty_mult = qty_mult
    sched.revert_day = (
        world.world_day + revert_after_days if revert_after_days is not None else None
    )


async def set_paused(db: AsyncSession, world: World, paused: bool,
                     good_id: str | None = None, side: str | None = None) -> int:
    """Pause or resume curves (a paused curve pulls its orders at the next
    tick and posts nothing). Returns how many rows changed."""
    by_good, _town, _caravans = await ensure_curves(db, world)
    changed = 0
    for g, sides in by_good.items():
        if good_id is not None and g != good_id:
            continue
        for s, sched in sides.items():
            if side is not None and s != side:
                continue
            if sched.paused != paused:
                sched.paused = paused
                changed += 1
    return changed


async def apply_price_control(db: AsyncSession, world: World, good_id: str) -> dict:
    """A ceiling or floor just changed for `good_id`: bring the book into
    line NOW. The town's orders beyond the limit come off (and its ladders
    forget them, so the withdrawal is not mistaken for fills), student orders
    are swept by market.enforce_price_control, and the ladders re-plan under
    the new rule without being credited any extra flow."""
    from .market import enforce_price_control

    by_good, town, caravans = await ensure_curves(db, world)
    rules = rules_for(world, good_id)
    ceiling, floor = rules["ceiling"], rules["floor"]
    rows = (await db.scalars(
        select(DbOrder).where(DbOrder.world_id == world.id, DbOrder.good_id == good_id,
                              DbOrder.status == "open",
                              DbOrder.player_id.in_([town.id, caravans.id]))
        .with_for_update())).all()
    forgotten: dict[str, set[str]] = {"buy": set(), "sell": set()}
    for row in rows:
        if (ceiling is not None and row.price > ceiling) or (
                floor is not None and row.price < floor):
            row.status = "cancelled"
            forgotten[row.side].add(str(row.price))
    for side, prices in forgotten.items():
        sched = by_good.get(good_id, {}).get(side)
        if sched is not None and prices and sched.state:
            posted = {p: v for p, v in (sched.state.get("p") or {}).items()
                      if p not in prices}
            sched.state = {**sched.state, "p": posted}
    out = await enforce_price_control(db, world, good_id)
    await db.flush()
    if world.state in LIVE_STATES:
        await tick(db, world, 0.0, goods=[good_id], keep_clock=True)
    return out
