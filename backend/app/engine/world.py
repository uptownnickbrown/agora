"""SimWorld: a deterministic, DB-free instance of the Agora economy.

The production server wraps this same logic with persistence and an API; the
harness drives it in fast-forward. World time is logical: `ticks_per_day` fast
ticks then a daily close, mirroring the production tick model (spec §12.2).
"""
from __future__ import annotations

import itertools
import random
from dataclasses import dataclass, field
from typing import Callable

from .agents import Agent, OrderSpec
from .orderbook import BUY, Order, OrderBook, Trade


@dataclass
class DailyStats:
    day: int
    good: str
    open: int | None = None
    high: int | None = None
    low: int | None = None
    close: int | None = None
    volume: int = 0
    unfilled_demand: int = 0   # NPC/agent bid units that expired unfilled today
    unfilled_supply: int = 0
    suppressed_orders: int = 0  # seller withdrawals forced by a price control
    best_bid_close: int | None = None  # highest unfilled bid at the close
    best_ask_close: int | None = None
    shortage: int = 0   # v2: unfilled bid units AT/ABOVE the day's reference price
    trades: int = 0     # v2: number of fills (tape prints)


@dataclass
class SimWorld:
    goods: list[str]
    seed: int = 7
    ticks_per_day: int = 8

    tick: int = 0
    day: int = 0
    rng: random.Random = field(init=False)
    books: dict[str, OrderBook] = field(init=False)
    agents: list[Agent] = field(default_factory=list)
    price_ceilings: dict[str, int] = field(default_factory=dict)
    price_floors: dict[str, int] = field(default_factory=dict)
    announcements: dict[str, int] = field(default_factory=dict)  # name -> day announced
    history: list[DailyStats] = field(default_factory=list)
    _events: list[tuple[int, Callable[["SimWorld"], None]]] = field(default_factory=list)
    _order_ids: itertools.count = field(default_factory=itertools.count, init=False)
    _day_trades: dict[str, list[Trade]] = field(init=False)
    _day_stats: dict[str, DailyStats] = field(init=False)
    tape: list = field(default_factory=list)   # v2: (tick, good, price, qty, buyer, seller)
    suppressed_log: list = field(default_factory=list)  # v2: (day, good, agent, qty)

    def shortage_ref(self, good: str) -> int:
        """v2: the price at which unmet demand counts as a SHORTAGE: the legal
        ceiling when one binds, otherwise the last official close. Low-ball bids
        deep in the ladder that never fill are not a shortage."""
        ceiling = self.price_ceilings.get(good)
        if ceiling is not None:
            return ceiling            # bids clipped to the legal price count
        close = self.last_close(good)
        return (close + 1) if close else 10**9   # strictly above the last close

    def __post_init__(self) -> None:
        self.rng = random.Random(self.seed)
        self.books = {g: OrderBook(g) for g in self.goods}
        self._reset_day_accumulators()

    # -- market data ------------------------------------------------------

    def last_close(self, good: str) -> int | None:
        for stats in reversed(self.history):
            if stats.good == good and stats.close is not None:
                return stats.close
        return None

    def best_bid(self, good: str) -> int | None:
        return self.books[good].best_bid()

    def best_ask(self, good: str) -> int | None:
        return self.books[good].best_ask()

    def closes(self, good: str) -> list[int | None]:
        return [s.close for s in self.history if s.good == good]

    def demand_signal(self, good: str) -> int | None:
        """Best observable price for a would-be seller: yesterday's close OR the
        highest bid left standing at yesterday's close (visible unfilled demand),
        whichever is higher. Without the bid leg, a market that stops trading
        emits no signal and supply never responds to a demand shock."""
        candidates: list[int] = []
        close = self.last_close(good)
        if close is not None:
            candidates.append(close)
        for stats in reversed(self.history):
            if stats.good == good:
                if stats.best_bid_close is not None:
                    candidates.append(stats.best_bid_close)
                break
        live_bid = self.best_bid(good)
        if live_bid is not None:
            candidates.append(live_bid)
        return max(candidates) if candidates else None

    def stats_for(self, good: str) -> list[DailyStats]:
        return [s for s in self.history if s.good == good]

    # -- scheduling ---------------------------------------------------------

    def schedule(self, day: int, effect: Callable[["SimWorld"], None]) -> None:
        self._events.append((day, effect))

    def announce(self, name: str) -> None:
        self.announcements[name] = self.day

    # -- order intake (market rules live here, not in the book) -------------

    def submit_spec(self, agent: Agent, spec: OrderSpec) -> list[Trade]:
        ceiling = self.price_ceilings.get(spec.good)
        floor = self.price_floors.get(spec.good)
        price = spec.price
        if price is not None:
            if ceiling is not None and price > ceiling:
                if spec.side == BUY:
                    price = ceiling  # buyers happily pay the legal maximum
                else:
                    # A seller unwilling to sell at the legal price simply exits.
                    self._day_stats[spec.good].suppressed_orders += 1
                    self.suppressed_log.append((self.day, spec.good, agent.agent_id, spec.qty))
                    return []
            if floor is not None and price < floor:
                if spec.side == BUY:
                    self._day_stats[spec.good].suppressed_orders += 1
                    return []
                price = floor  # sellers accept the legal minimum
        order = Order(
            order_id=next(self._order_ids),
            agent_id=agent.agent_id,
            good=spec.good,
            side=spec.side,
            qty=spec.qty,
            price=price,
            placed_tick=self.tick,
            expires_tick=self.tick + spec.ttl_ticks,
        )
        trades = self.books[spec.good].submit(order, self.tick)
        if trades:
            self._record_trades(spec.good, trades)
        return trades

    def submit_ioc(self, agent: Agent, spec: OrderSpec) -> list[Trade]:
        """v2: immediate-or-cancel ("sell now" / "buy now" with a limit). Fills
        what the book offers at or better than the limit; nothing rests."""
        book = self.books[spec.good]
        before = set(book.open_orders)
        trades = self.submit_spec(agent, spec)
        for oid in set(book.open_orders) - before:
            if book.open_orders[oid].agent_id == agent.agent_id:
                book.cancel(oid)
        return trades

    def _record_trades(self, good: str, trades: list[Trade]) -> None:
        self._day_trades[good].extend(trades)
        by_agent = {a.agent_id: a for a in self.agents}
        for t in trades:
            stats = self._day_stats[good]
            stats.volume += t.qty
            stats.open = t.price if stats.open is None else stats.open
            stats.high = t.price if stats.high is None else max(stats.high, t.price)
            stats.low = t.price if stats.low is None else min(stats.low, t.price)
            stats.close = t.price
            stats.trades += 1
            self.tape.append((self.tick, good, t.price, t.qty, t.buyer_id, t.seller_id))
            for agent_id, side in ((t.buyer_id, BUY), (t.seller_id, "sell")):
                agent = by_agent.get(agent_id)
                if hasattr(agent, "on_trade"):
                    agent.on_trade(good, side, t.qty, t.price)

    # -- time ---------------------------------------------------------------

    def step(self) -> None:
        self.tick += 1
        for good, book in self.books.items():
            for dead, unfilled in book.expire(self.tick):
                stats = self._day_stats[good]
                if dead.side == BUY:
                    stats.unfilled_demand += unfilled
                    if dead.price is not None and dead.price >= self.shortage_ref(good):
                        stats.shortage += unfilled
                else:
                    stats.unfilled_supply += unfilled
        order = list(self.agents)
        self.rng.shuffle(order)
        for agent in order:
            for spec in agent.act(self):
                self.submit_spec(agent, spec)

    def run_day(self) -> None:
        self.day += 1
        for day, effect in [e for e in self._events if e[0] == self.day]:
            effect(self)
        self._events = [e for e in self._events if e[0] != self.day]
        for _ in range(self.ticks_per_day):
            self.step()
        self._close_day()

    def run_days(self, n: int) -> None:
        for _ in range(n):
            self.run_day()

    def _close_day(self) -> None:
        # Expire everything resting at close (daily close clears stale orders).
        for good, book in self.books.items():
            stats = self._day_stats[good]
            stats.best_bid_close = book.best_bid()
            stats.best_ask_close = book.best_ask()
            persistent = {a.agent_id for a in self.agents if getattr(a, "persistent", False)}
            ref = self.shortage_ref(good)
            for o in list(book.open_orders.values()):
                if o.agent_id in persistent:
                    continue   # v2: ladder orders ride through the close
                if o.side == BUY:
                    stats.unfilled_demand += o.remaining
                    if o.price >= ref:
                        stats.shortage += o.remaining
                else:
                    stats.unfilled_supply += o.remaining
                book.cancel(o.order_id)
        for agent in self.agents:
            take = getattr(agent, "take_unmet", None)
            if take is None:
                continue
            is_demand = all(c.side == BUY for c in agent.curves.values())
            for good, units in take().items():
                if is_demand and good in self._day_stats:
                    # v2: townsfolk who stood at the going price and gave up.
                    self._day_stats[good].unfilled_demand += round(units)
                    self._day_stats[good].shortage += round(units)
        self.history.extend(self._day_stats.values())
        self._reset_day_accumulators()
        for agent in self.agents:
            agent.on_day_close(self)

    def _reset_day_accumulators(self) -> None:
        self._day_trades = {g: [] for g in self.goods}
        self._day_stats = {g: DailyStats(day=self.day + 1, good=g) for g in self.goods}

    # -- interventions (diegetic wrappers live in the pedagogy layer) -------

    def impose_price_ceiling(self, good: str, price: int) -> None:
        self.price_ceilings[good] = price
        # v2: ladder orders persist across the close, so a new decree must
        # sweep the book. Asks above the legal price are withdrawn (a student's
        # counts as seller withdrawal); resting bids above it are re-chalked at
        # the ceiling. The town's own ladders simply forget what they had posted
        # above the line and re-plan under the decree on their next turn.
        book = self.books[good]
        ladders = {a.agent_id: a for a in self.agents if getattr(a, "persistent", False)}
        for o in list(book.open_orders.values()):
            if o.price is None or o.price <= price:
                continue
            ladder = ladders.get(o.agent_id)
            if ladder is not None:
                book.cancel(o.order_id)
                state = getattr(ladder, "states", {}).get(good)
                if state:
                    state.get("p", {}).pop(str(o.price), None)
                continue
            if o.side == BUY:
                qty, agent_id, exp = o.remaining, o.agent_id, o.expires_tick
                book.cancel(o.order_id)
                clipped = Order(order_id=next(self._order_ids), agent_id=agent_id, good=good,
                                side=BUY, qty=qty, price=price, placed_tick=self.tick,
                                expires_tick=exp)
                trades = book.submit(clipped, self.tick)
                if trades:
                    self._record_trades(good, trades)
            else:
                self._day_stats[good].suppressed_orders += 1
                self.suppressed_log.append((self.day, good, o.agent_id, o.remaining))
                book.cancel(o.order_id)

    def repeal_price_ceiling(self, good: str) -> None:
        self.price_ceilings.pop(good, None)
