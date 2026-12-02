"""Townsfolk flow: the background economy as two living price ladders.

Pure logic, no I/O, no DB. Shared verbatim by the production service
(services/townsfolk.py) and the headless harness (sim/), so what the sim
proves is what the server runs.

A FlowCurve is a constant-elasticity demand or supply curve expressed as a
FLOW (units per world day):

    demand:  Qd(p) = q_ref * qty_mult * (p / (ref * price_mult)) ** -elasticity
    supply:  Qs(p) = q_ref * qty_mult * (p / (ref * price_mult)) ** +elasticity

It is discretised onto a geometric price ladder. Rung k of the demand ladder
holds the buyers whose willingness to pay lies in [p_k, p_k+1); because Qd
grows without bound as p falls the low rungs are DEEP: there is always a buyer
at some price, and a glut walks the price down the curve instead of stalling.
Supply mirrors it (cost in (p_k-1, p_k]).

Each rung is a bucket. It holds at most `patience_days` of its own flow (the
standing stock a patient town leaves on the book), is drained by fills, and
refills as time passes. Nothing is ever re-posted wholesale: `plan_side` is a
pure function of (curve, persisted state, what is resting now, elapsed time)
and returns the book the side WANTS, so calling it twice in a row changes
nothing (the v1 fast tick stacked a full day of flow on every call).

SHADING, the law of one price. A buyer never rests a bid far above the going
price just because they would have paid more: everyone at or above the side's
TOUCH joins one eager crowd bidding the touch itself. Sellers mirror it. The
touch only ever moves for the side's own reasons:

  * it walks TOWARD the other side while the crowd stands unserved (excess
    demand creeps the bid up at `creep_per_day`, compounding);
  * it jumps AWAY when the crowd is exhausted and deeper rungs get hit (a
    seller who dumps through the crowd finds the next buyers paying less).

It never chases somebody else's trade, so lifting the asks cannot drag the
bids up after it (no pump-and-dump against the town), and a wash trade between
two students cannot move the town's prices at all.

Two separate agents (townsfolk buy, caravans sell) run one ladder each, so the
ladders clear against each other through the ordinary matching engine: the
book can never rest crossed, and the town trades with itself at the curves'
intersection even when no student is online.
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass
from typing import TYPE_CHECKING

from .agents import Agent, OrderSpec
from .orderbook import BUY

if TYPE_CHECKING:
    from .world import SimWorld

CROWD = "c"            # posted-key of the eager crowd at the touch
FOREVER_TICKS = 10**9  # ladder orders never time out; the planner retires them


@dataclass(frozen=True)
class Rung:
    key: str      # stable id (index of the geometric step the rung sits on)
    price: int
    flow: float   # units per world day


@dataclass
class FlowCurve:
    side: str                 # BUY (townsfolk demand) | SELL (caravan supply)
    ref: float                # reference price, coppers
    q_ref: float              # units per DAY willing to trade at `ref`
    elasticity: float
    lo: float = 0.15          # ladder extent, multiples of ref
    hi: float = 2.5
    step: float = 0.06        # geometric rung spacing
    patience_days: float = 1.0         # a deep rung holds a day of its own flow
    touch_patience_days: float = 0.5   # the eager crowd gives up sooner
    creep_per_day: float = 1.2         # an unserved crowd's price walk, compounding
    floor_flow: float = 0.0   # extra units/day at the lowest demand rung: the Pedlar,
                              # who buys anything at the scrap price
    price_mult: float = 1.0   # interventions shift the curve along the price axis...
    qty_mult: float = 1.0     # ...and scale the flow
    offset: int = 0           # coppers added to every sell price (per-unit tax less subsidy)
    min_rung_units: float = 1.0  # thin tail steps are merged until a rung holds this much

    def cum(self, x: float) -> float:
        """Daily flow willing to trade at relative price x (= p / shifted ref)."""
        e = -self.elasticity if self.side == BUY else self.elasticity
        return self.q_ref * self.qty_mult * (x ** e)

    def rungs(self) -> list[Rung]:
        """The ladder, ascending in price. Steps that land on the same integer
        price are merged, and so are steps too thin to ever hold a whole unit
        (toward the conservative side: thin buyers bid lower, thin sellers ask
        higher)."""
        if self.q_ref * self.qty_mult <= 0 or self.ref <= 0:
            return []
        xs: list[float] = []
        x = self.lo
        while x <= self.hi * 1.0001:
            xs.append(x)
            x *= 1.0 + self.step
        base = self.ref * self.price_mult
        buy = self.side == BUY
        by_price: dict[int, list] = {}
        for i, x in enumerate(xs):
            if buy:
                flow = self.cum(x) - (self.cum(xs[i + 1]) if i + 1 < len(xs) else 0.0)
            else:
                flow = self.cum(x) - (self.cum(xs[i - 1]) if i > 0 else 0.0)
            price = max(1, round(base * x) + (0 if buy else self.offset))
            slot = by_price.setdefault(price, [str(i), 0.0])
            slot[1] += flow
        ordered = [(p, k, f) for p, (k, f) in sorted(by_price.items())]
        if buy and self.floor_flow and ordered:
            p, k, f = ordered[0]
            ordered[0] = (p, k, f + self.floor_flow * self.qty_mult)
        min_flow = self.min_rung_units / max(self.patience_days, 1e-9)
        out: list[Rung] = []
        carry = 0.0
        # Buyers merge downward (iterate from the top), sellers upward.
        seq = list(reversed(ordered)) if buy else ordered
        for idx, (p, k, f) in enumerate(seq):
            f += carry
            carry = 0.0
            if f < min_flow and idx < len(seq) - 1:
                carry = f
                continue
            out.append(Rung(k, p, f))
        return sorted(out, key=lambda r: r.price)


def plan_side(
    curve: FlowCurve,
    state: dict | None,
    resting: dict[int, int],
    dt: float,
    *,
    mark: float | None = None,
    ceiling: int | None = None,
    floor: int | None = None,
) -> tuple[dict[int, tuple[int, str]], dict]:
    """One side's turn. Returns (desired, new_state).

    `resting` is what this side has on the book RIGHT NOW as {price: units};
    the difference from what it posted last time is what got taken. `desired`
    is the book the side wants after this tick as {price: (units, key)}; the
    caller cancels what is no longer wanted and posts the shortfall through
    the ordinary matching path. `state` is a small JSON-able dict:

      lv  rung key -> units on hand (float)      c  the crowd at the touch
      t   the touch (float; it creeps in fractions of a copper)
      p   what was posted: price -> [units, key]  f  crowd flow at that touch
      o   the per-unit offset (tax less subsidy) the touch was last quoted with
      u   unmet flow today: crowd members who gave up unserved WHILE THE LAW
          HELD THE PRICE (buyers pinned at a ceiling: the textbook shortage;
          sellers pinned at a floor: the surplus). When the price is free to
          move, an unserved crowd is not a shortage, it is a price about to
          change (the touch creeps), so those give-ups are not counted.
      w   the queue's net growth today WHILE THE LAW HELD THE PRICE: crowd
          members who arrived, found nothing at the legal price and are still
          standing there. `u` only counts those whose patience ran out, which
          takes half a day to begin, so on the day a ceiling is decreed `u`
          alone says "no shortage" while the square is full of people who
          could not buy. The day's shortage is u + w (see `shortfall`):
          everyone who came for the good at the legal price and went
          unserved, whether they gave up or are still waiting at the bell.
    """
    state = state or {}
    buy = curve.side == BUY
    rungs = curve.rungs()
    lv: dict[str, float] = dict(state.get("lv") or {})
    crowd = float(state.get("c") or 0.0)
    t = state.get("t")
    unmet = float(state.get("u") or 0.0)
    waiting = float(state.get("w") or 0.0)
    crowd_was = crowd
    prev_flow = state.get("f")
    posted = state.get("p") or {}
    fresh = t is None
    if not rungs:
        return {}, {"lv": {}, "c": 0.0, "t": t, "p": {}, "u": round(unmet, 3),
                    "w": round(waiting, 3), "f": 0.0}

    # 1. What was taken since the last tick.
    crowd_left = 0
    deepest: int | None = None
    deepest_key: str | None = None
    for price_s, (qty, key) in posted.items():
        price = int(price_s)
        left = min(qty, resting.get(price, 0))
        filled = qty - left
        if key == CROWD:
            crowd_left = left
            crowd = max(0.0, crowd - filled)
        elif filled > 0:
            lv[key] = max(0.0, lv.get(key, 0.0) - filled)
            if deepest is None or (price < deepest if buy else price > deepest):
                deepest, deepest_key = price, key

    # 2. The touch moves for this side's own reasons only.
    hit = False
    if not fresh and curve.offset != int(state.get("o") or 0):
        # A levy (or subsidy) just changed: sellers pass it on, coin for coin.
        t = float(t) + curve.offset - int(state.get("o") or 0)
    if fresh:
        t = float(mark if mark else curve.ref * curve.price_mult)
    elif deepest is not None and crowd_left == 0:
        # Sellers went through the crowd into the rungs: the going bid is now
        # the deepest rung reached, and whoever is left there is the crowd.
        t = float(deepest)
        crowd = lv.get(deepest_key, 0.0)
        hit = True
    elif crowd_left > 0 and dt > 0:
        grow = 1.0 + curve.creep_per_day * dt
        t = t * grow if buy else t / grow
    lo_p, hi_p = rungs[0].price, rungs[-1].price
    t = min(max(float(t), float(lo_p)), float(hi_p))
    if buy:
        if ceiling is not None:
            t = min(t, ceiling + 0.999)
        touch = int(t)
        if floor is not None and touch < floor:
            touch, t = floor, float(floor)
    else:
        if ceiling is not None:
            t = min(t, float(ceiling))
        touch = math.ceil(t - 1e-9)
        if floor is not None and touch < floor:
            touch, t = floor, float(floor)
    touch = max(1, touch)

    # 3. Every rung refills at its own flow (shaded rungs keep a hidden level:
    #    when the touch walks past them they step back onto the book).
    live = set()
    for r in rungs:
        cap = max(1.0, r.flow * curve.patience_days)
        cur = lv.get(r.key)
        lv[r.key] = cap if cur is None else min(cap, cur + r.flow * dt)
        live.add(r.key)
    for key in list(lv):
        if key not in live:
            del lv[key]

    # 4. The crowd: everyone at or beyond the touch, bidding the touch.
    shaded = [r for r in rungs if (r.price >= touch if buy else r.price <= touch)]
    crowd_flow = sum(r.flow for r in shaded)
    crowd_cap = crowd_flow * curve.touch_patience_days
    if fresh:
        crowd = 0.5 * crowd_cap
    else:
        if prev_flow and crowd_flow < prev_flow and not hit:
            crowd *= crowd_flow / prev_flow     # the touch moved on; fewer qualify
        crowd += crowd_flow * dt
        pinned = ((ceiling is not None and touch >= ceiling) if buy
                  else (floor is not None and touch <= floor))
        if crowd > crowd_cap:
            if pinned:
                unmet += crowd - crowd_cap       # they gave up and went home
            crowd = crowd_cap
        if pinned:
            waiting += crowd - crowd_was         # ...and these are still standing there

    # 5. The book this side wants.
    shaded_keys = {r.key for r in shaded}
    desired: dict[int, tuple[int, str]] = {}
    for r in rungs:
        if r.key in shaded_keys:
            continue
        if buy and floor is not None and r.price < floor:
            continue          # bids under a legal floor are not allowed to rest
        if not buy and ceiling is not None and r.price > ceiling:
            continue          # sellers who will not meet the legal price exit
        units = int(lv[r.key])
        if units > 0:
            desired[r.price] = (units, r.key)
    crowd_units = int(crowd)
    if crowd_units > 0:
        desired[touch] = (crowd_units, CROWD)

    new_state = {
        "lv": {k: round(v, 3) for k, v in lv.items()},
        "c": round(crowd, 3),
        "t": round(t, 4),
        "p": {str(p): [q, k] for p, (q, k) in desired.items()},
        "u": round(unmet, 3),
        "w": round(waiting, 3),
        "f": round(crowd_flow, 4),
    }
    if curve.offset:
        new_state["o"] = curve.offset
    return desired, new_state


def pin_at_ceiling(curve: FlowCurve, state: dict | None, ceiling: int) -> dict:
    """A legal ceiling was just decreed on the demand side: everyone who would
    pay the cap or more now stands at the cap, at once, as one queue.

    Without this the buyers' touch kept its old place (usually a little under
    the going price, so under a ceiling set at yesterday's price) and only
    crept up to the cap over the following hours: the lane showed no buyers at
    the legal price on the day the lesson promised a queue there, and a close
    run soon after the decree recorded one unit of shortage. The queue is the
    crowd a touch at the cap holds (its flow times the touch patience); the
    growth counts as today's waiting (`w`), so the close sees it. Pure."""
    state = dict(state or {})
    if curve.side != BUY:
        return state
    rungs = curve.rungs()
    if not rungs:
        return state
    touch = int(ceiling)
    flow_at = sum(r.flow for r in rungs if r.price >= touch)
    if flow_at <= 0:
        return state            # nobody would pay the cap: no queue to stand there
    queue = flow_at * curve.touch_patience_days
    was = float(state.get("c") or 0.0)
    state["t"] = round(touch + 0.999, 4)
    if queue > was:
        state["c"] = round(queue, 3)
        state["w"] = round(float(state.get("w") or 0.0) + (queue - was), 3)
    return state


def standing_queue(state: dict | None, ceiling: int | None) -> float:
    """The buyers still queued at a binding ceiling (the crowd at the cap), or
    0 when no ceiling holds the touch. Pure."""
    state = state or {}
    if ceiling is None or state.get("t") is None or int(float(state["t"])) < int(ceiling):
        return 0.0
    return max(0.0, float(state.get("c") or 0.0))


def shortfall(state: dict | None) -> float:
    """The day's unserved flow on one side while the law held its price: the
    crowd members who gave up (`u`) plus the queue's net growth (`w`). On the
    demand side under a ceiling this is the day's shortage; on the supply
    side under a floor, its surplus. Never negative."""
    state = state or {}
    return max(0.0, float(state.get("u") or 0.0) + max(0.0, float(state.get("w") or 0.0)))


def diff_book(resting: dict[int, int], desired: dict[int, tuple[int, str]]
              ) -> tuple[list[int], list[tuple[int, int]]]:
    """(prices to clear, [(price, units)] to post) that turn `resting` into
    `desired`. A price holding more than wanted is cleared and re-posted."""
    clear = [p for p in resting if p not in desired or resting[p] > desired[p][0]]
    cleared = set(clear)
    post = []
    for price, (units, _key) in desired.items():
        have = 0 if price in cleared else resting.get(price, 0)
        if units > have:
            post.append((price, units - have))
    return clear, post


class FlowLadder(Agent):
    """One side of the background economy (townsfolk OR caravans) in the harness."""

    persistent = True   # resting ladder orders survive the daily close

    def __init__(self, agent_id: str, curves: dict[str, FlowCurve]):
        self.agent_id = agent_id
        self.curves = curves
        self.states: dict[str, dict] = {}

    def act(self, world: "SimWorld") -> list[OrderSpec]:
        dt = 1.0 / world.ticks_per_day
        for good, curve in self.curves.items():
            book = world.books[good]
            mine = [o for o in book.open_orders.values() if o.agent_id == self.agent_id]
            resting: dict[int, int] = {}
            for o in mine:
                resting[o.price] = resting.get(o.price, 0) + o.remaining
            mark = world._day_stats[good].close or world.last_close(good)
            desired, self.states[good] = plan_side(
                curve, self.states.get(good), resting, dt, mark=mark,
                ceiling=world.price_ceilings.get(good), floor=world.price_floors.get(good))
            clear, post = diff_book(resting, desired)
            if clear:
                gone = set(clear)
                for o in mine:
                    if o.price in gone:
                        book.cancel(o.order_id)
            # The eager crowd speaks first, then the patient rungs.
            post.sort(key=lambda pq: -pq[0] if curve.side == BUY else pq[0])
            for price, units in post:
                world.submit_spec(self, OrderSpec(good=good, side=curve.side, qty=units,
                                                  price=price, ttl_ticks=FOREVER_TICKS))
        return []

    def take_unmet(self) -> dict[str, float]:
        """Unserved crowd flow since the last call, per good (demand side: the
        day's shortage). Resets the counters."""
        out = {}
        for good, st in self.states.items():
            short = shortfall(st)
            if short:
                out[good] = short
            st["u"] = 0.0
            st["w"] = 0.0
        return out


# -- the emulation of what production did before v2 -------------------------------

@dataclass
class ChunkSchedule:
    side: str
    p_low: int
    p_high: int
    qty_per_day: int
    price_mult: float = 1.0
    qty_mult: float = 1.0


class ChunkyDailyNPC(Agent):
    """Faithful port of v1's services/npc.refresh_npc_orders as the nightly
    close ran it: each schedule's whole day posted ONCE at the open as at most
    6 limit orders at jittered prices inside a narrow band, expiring at the
    close. One agent held both sides, so its own bids and asks never crossed
    (the engine's self-trade guard) and the book sat crossed. Kept so the sim
    can print before/after numbers."""

    def __init__(self, agent_id: str, schedules: list[tuple[str, ChunkSchedule]],
                 repost_every_tick: bool = False):
        self.agent_id = agent_id
        self.schedules = schedules
        self.repost_every_tick = repost_every_tick   # what v1's 5-minute fast_tick did
        self._last_day = None

    def act(self, world: "SimWorld") -> list[OrderSpec]:
        if not self.repost_every_tick and self._last_day == world.day:
            return []
        self._last_day = world.day
        rng = random.Random(f"npc:{world.seed}:{world.day}")   # same prices all day
        specs = []
        tick_in_day = (world.tick - 1) % world.ticks_per_day
        ttl = world.ticks_per_day - tick_in_day + 1
        for good, s in self.schedules:
            total = max(0, round(s.qty_per_day * s.qty_mult))
            if total == 0:
                continue
            n = min(6, total)
            base, extra = divmod(total, n)
            for i in range(n):
                qty = base + (1 if i < extra else 0)
                frac = (i + rng.random()) / n
                p = s.p_low + frac * (s.p_high - s.p_low)
                specs.append(OrderSpec(good=good, side=s.side, qty=qty,
                                       price=max(1, round(p * s.price_mult)), ttl_ticks=ttl))
        return specs
