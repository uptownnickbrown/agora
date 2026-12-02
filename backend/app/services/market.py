"""Live order-book markets, persisted. Matching reuses app.engine.orderbook.

Escrow model (humans): buy limits escrow coins at the limit price (difference
refunded on better fills); sells escrow goods. NPCs skip escrow: minting and
absorbing is what liquidity provision means. Price controls and taxes are
market rules applied here at intake/fill time (spec §10.3). A subsidy is NOT
paid here: it is paid once, to whoever makes a unit (services/production),
so passing the same goods back and forth earns nothing.

Locking (services/locking.py): everything that matches or settles orders runs
under the world's EXCLUSIVE gate, so no other mutation of the world is in
flight. The row locks below (the book's rows, each counterparty) stay as a
second line for callers outside the gate, and every one of them re-reads the
row it locks: a lock on a stale copy protects nothing.

Economy v2: one `Book` per good is the only place an order is ever matched
and settled, whether it came from a student (`place_order`) or from the
town's flow ladders (services/townsfolk.py, many orders against one loaded
book). Fills carry their counterparty, so the game can say who bought your
bread; deals between the two town agents print to a compact tape in the
ladder state instead of the trades table, which stays what it always was:
the trades a student took part in.
"""
from __future__ import annotations

import itertools
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..engine.orderbook import Order as EngineOrder
from ..engine.flow import shortfall, standing_queue
from ..engine.orderbook import OrderBook
from ..models import (
    CrierPost,
    DbOrder,
    DbTrade,
    EconEvent,
    Inventory,
    NPCSchedule,
    Player,
    PriceSnapshot,
    World,
)
from . import locking
from .common import GameError, adjust_coins, adjust_goods, emit
from .faces import counterparty, face
from .worlds import good_unlocked

# The town's ladder orders never time out; the planner retires them itself.
FOREVER_DAYS = 100_000

_last_stamp = 0


def stamp() -> int:
    """A strictly increasing microsecond stamp: the insertion order of trades
    and town prints (DbTrade.created_at is the transaction start, so every
    fill of one order shares it)."""
    global _last_stamp
    _last_stamp = max(_last_stamp + 1, time.time_ns() // 1000)
    return _last_stamp


async def _next_seq(db: AsyncSession, world_id: uuid.UUID) -> int:
    cur = await db.scalar(
        select(func.max(DbOrder.seq)).where(DbOrder.world_id == world_id)
    )
    return (cur or 0) + 1


def _rules(world: World) -> dict:
    return world.market_rules or {}


def rules_for(world: World, good_id: str) -> dict:
    """The legal frame around one good: {"ceiling","floor","tax","subsidy"}.
    (The subsidy moves the caravans' ladder and is paid to makers by
    services/production; it is never added to a sale.)"""
    rules = _rules(world)
    return {
        "ceiling": (rules.get("ceilings") or {}).get(good_id),
        "floor": (rules.get("floors") or {}).get(good_id),
        "tax": (rules.get("taxes") or {}).get(good_id, 0) or 0,
        "subsidy": (rules.get("subsidies") or {}).get(good_id, 0) or 0,
    }


# -- the book ---------------------------------------------------------------------

@dataclass
class Fill:
    good_id: str
    price: int
    qty: int
    buyer: Player
    seller: Player
    aggressor_side: str
    resting: DbOrder
    town: bool            # both sides are the town: prints to the ladder tape only
    with_: dict           # the aggressor's counterparty {"name","kind","portrait"}


class Book:
    """One good's open orders, seated in the shared matching engine.

    Build it with `Book.load` (reads the rows FOR UPDATE, which serializes
    concurrent matching on this good: without the lock two simultaneous orders
    both read the same resting order and both fill it; Postgres re-reads
    locked rows at acquisition, so a blocked placer sees fresh
    remaining/status; SQLite ignores the hint) or hand it rows you already
    hold. Every `submit` is matched and settled immediately; a remainder rests
    as a new row AND stays seated, so later submits in the same session see it.
    """

    def __init__(self, db: AsyncSession, world: World, good_id: str,
                 rows: list[DbOrder], seq: list[int],
                 players: dict[uuid.UUID, Player] | None = None):
        self.db = db
        self.world = world
        self.good_id = good_id
        self.seq = seq                      # shared [next time-priority number]
        self.players = players if players is not None else {}
        self.engine = OrderBook(good_id)
        self.rows: dict[int, DbOrder] = {}
        self._eid_of: dict[int, int] = {}   # id(row) -> engine id
        self._ids = itertools.count()
        self.dead = False                   # a market buy ran dry mid-walk
        self.tax = rules_for(world, good_id)["tax"]   # the only rule a fill applies
        # A named face for one of the players in this book, instead of the
        # persona its price would give it: {player id: {"name","kind",
        # "portrait"}}. The Auction Ring's carts trade as a town agent but
        # are Old Tam's cart to everyone they deal with (services/ring.py).
        self.faces: dict[uuid.UUID, dict] = {}
        for row in sorted(rows, key=lambda r: r.seq):
            self._seat(row)

    @classmethod
    async def load(cls, db: AsyncSession, world: World, good_id: str,
                   contra_of: str | None = None) -> "Book":
        q = select(DbOrder).where(
            DbOrder.world_id == world.id, DbOrder.good_id == good_id,
            DbOrder.status == "open")
        if contra_of is not None:
            q = q.where(DbOrder.side != contra_of)
        rows = (await db.scalars(q.order_by(DbOrder.seq).with_for_update()
                                 .execution_options(populate_existing=True))).all()
        return cls(db, world, good_id, list(rows), [await _next_seq(db, world.id)])

    def _seat(self, row: DbOrder) -> None:
        eid = next(self._ids)
        self.engine.rest(EngineOrder(
            order_id=eid, agent_id=str(row.player_id), good=self.good_id, side=row.side,
            qty=row.remaining, price=row.price, placed_tick=0))
        self.rows[eid] = row
        self._eid_of[id(row)] = eid

    async def player(self, pid: uuid.UUID) -> Player:
        if pid not in self.players:
            # Locked AND re-read: counterparty coin/inventory settlement must
            # not race a concurrent request from that player, and a copy this
            # session loaded earlier (unlocked) must not be what we add to.
            # Once per player per book: after the first settlement the cached
            # object carries this session's own changes. Under the exclusive
            # gate nobody else holds the row, so this never waits.
            self.players[pid] = await locking.lock_player(self.db, pid)
        return self.players[pid]

    def open_rows(self, player_id: uuid.UUID | None = None, side: str | None = None
                  ) -> list[DbOrder]:
        return [r for r in self.rows.values()
                if r.status == "open" and r.remaining > 0
                and (player_id is None or r.player_id == player_id)
                and (side is None or r.side == side)]

    def best(self, side: str) -> int | None:
        return self.engine.best_bid() if side == "buy" else self.engine.best_ask()

    async def withdraw(self, row: DbOrder, status: str = "cancelled") -> None:
        """Take a resting order off the book, returning any escrow."""
        eid = self._eid_of.get(id(row))
        if eid is not None:
            self.engine.cancel(eid)
        owner = await self.player(row.player_id)
        _refund(owner, row)
        if not owner.is_npc and row.side == "sell":
            await adjust_goods(self.db, self.world.id, owner, row.good_id, row.remaining)
        row.status = status

    async def submit(self, player: Player, side: str, qty: int, price: int | None,
                     expires_day: int) -> tuple[list[Fill], DbOrder | None, int]:
        """Match one order. Returns (fills, resting row or None, filled units).
        Escrow for a human aggressor is the caller's job (see place_order)."""
        db, world, good_id = self.db, self.world, self.good_id
        self.players.setdefault(player.id, player)
        eid = next(self._ids)
        incoming = EngineOrder(order_id=eid, agent_id=str(player.id), good=good_id,
                               side=side, qty=qty, price=price, placed_tick=1)
        fills: list[Fill] = []
        filled = 0
        for f in self.engine.submit(incoming, tick=1):
            resting = self.rows[f.sell_order_id if side == "buy" else f.buy_order_id]
            other = await self.player(resting.player_id)
            buyer, seller = (player, other) if side == "buy" else (other, player)
            cost = f.price * f.qty
            if side == "buy" and not player.is_npc:
                if price is None:
                    if player.coins < cost:
                        self.dead = True   # market buy ran out of coins; stop filling
                        break
                    adjust_coins(player, -cost)
                else:
                    # escrowed at the limit; refund the improvement
                    adjust_coins(player, (price - f.price) * f.qty)
            # A resting human buyer was escrowed at their limit, which IS the
            # fill price (the engine executes at the resting price).
            if not buyer.is_npc:
                await adjust_goods(db, world.id, buyer, good_id, f.qty)
            # Tax is a sink on every fill. A subsidy is never paid on a
            # fill (it is paid once, at production): a fill-time top-up was
            # mintable by passing goods back and forth.
            proceeds = max(0, cost - self.tax * f.qty)
            if not seller.is_npc:
                adjust_coins(seller, proceeds)
            resting.remaining -= f.qty
            if resting.remaining == 0:
                resting.status = "filled"
            filled += f.qty
            town = buyer.is_npc and seller.is_npc
            other_face = (self.faces.get(other.id)
                          or counterparty(other, good_id, resting.side, resting.price))
            if not town:
                db.add(DbTrade(
                    world_id=world.id, good_id=good_id,
                    buyer_player_id=buyer.id, seller_player_id=seller.id,
                    price=f.price, qty=f.qty, world_day=world.world_day, seq=stamp()))
                my_face = (self.faces.get(player.id)
                           or counterparty(player, good_id, side,
                                           price if price is not None else f.price))
                names = ({"buyer_name": my_face["name"], "seller_name": other_face["name"]}
                         if side == "buy" else
                         {"buyer_name": other_face["name"], "seller_name": my_face["name"]})
                if not player.is_npc:
                    await emit(db, world, "trade",
                               {"good": good_id, "price": f.price, "qty": f.qty,
                                "buyer": str(buyer.id), "seller": str(seller.id), **names},
                               actor=player.id)
                if not other.is_npc:
                    # The dawn report's "Maya bought 4 of your bread": the
                    # resting player was not here when it happened.
                    await emit(db, world, "order_filled",
                               {"good": good_id, "side": resting.side, "price": f.price,
                                "qty": f.qty, "order": str(resting.id),
                                "remaining": resting.remaining, "by": my_face,
                                "coins": proceeds if resting.side == "sell" else -cost,
                                **names},
                               actor=other.id)
            fills.append(Fill(good_id, f.price, f.qty, buyer, seller, side, resting,
                              town, other_face))

        row = None
        if qty - filled > 0 and price is not None and not self.dead:
            row = DbOrder(
                world_id=world.id, player_id=player.id, good_id=good_id, side=side,
                qty=qty, remaining=qty - filled, price=price, status="open",
                placed_day=world.world_day, expires_day=expires_day, seq=self.seq[0])
            self.seq[0] += 1
            db.add(row)
            self.rows[eid] = row
            self._eid_of[id(row)] = eid
        return fills, row, filled


async def _asks_within(db: AsyncSession, world: World, player: Player, good_id: str,
                       qty: int, limit: int) -> tuple[int, int]:
    """(units, cost): how many of `qty` the open stalls (not the player's own)
    sell at `limit` or under, cheapest first as the engine fills them, and what
    those units cost. A pure read."""
    rows = (await db.execute(
        select(DbOrder.price, DbOrder.remaining).where(
            DbOrder.world_id == world.id, DbOrder.good_id == good_id,
            DbOrder.side == "sell", DbOrder.status == "open", DbOrder.remaining > 0,
            DbOrder.player_id != player.id, DbOrder.price <= limit)
        .order_by(DbOrder.price, DbOrder.seq))).all()
    units = cost = 0
    for p, rem in rows:
        take = min(int(rem), qty - units)
        if take <= 0:
            break
        units += take
        cost += take * int(p)
    return units, cost


def _refund(owner: Player, row: DbOrder) -> None:
    if not owner.is_npc and row.side == "buy":
        adjust_coins(owner, row.price * row.remaining)


# -- student orders ---------------------------------------------------------------

async def place_order(
    db: AsyncSession,
    world: World,
    player: Player,
    good_id: str,
    side: str,
    qty: int,
    price: int | None,
    ttl_days: int = 1,
) -> dict:
    """Returns {order_id|None, trades, status, fills, filled_qty, coins_delta}."""
    if side not in ("buy", "sell"):
        raise GameError("side must be buy or sell")
    if qty <= 0 or qty > 10_000:
        raise GameError("quantity out of range")
    if price is not None and not (0 < price <= 1_000_000):
        raise GameError("price out of range")
    if not good_unlocked(world, good_id):
        raise GameError(f"{good_id} is not yet traded in this world")
    if world.state in ("epilogue", "archived") and not player.is_npc:
        raise GameError("this world has ended; the market is closed")
    good = T.GOODS[good_id]
    if good.license_required and side == "sell" and not player.is_npc:
        from .licenses import player_has_license

        if not await player_has_license(db, world, player.id, good_id):
            raise GameError(f"selling {good_id} requires a Crown license")
    ttl_days = max(1, min(ttl_days, T.BALANCE["order_max_ttl_days"]))
    # Matching settles other players: exclusive gate (the order routes took it
    # in deps before the player lock; a caller that only holds the shared
    # gate keeps it and relies on the row locks, as before).
    await locking.enter_world(db, world, exclusive=True, upgrade=False)
    coins_before = player.coins

    rules = rules_for(world, good_id)
    ceiling, floor = rules["ceiling"], rules["floor"]
    if price is not None:
        if ceiling is not None and price > ceiling:
            if side == "buy":
                price = ceiling  # buyers happily pay the legal maximum
            else:
                await emit(db, world, "ask_suppressed",
                           {"good": good_id, "price": price, "qty": qty}, actor=player.id)
                return {"order_id": None, "trades": [], "status": "suppressed",
                        "fills": [], "filled_qty": 0, "coins_delta": 0}
        if floor is not None and price < floor:
            if side == "sell":
                price = floor
            else:
                await emit(db, world, "bid_suppressed",
                           {"good": good_id, "price": price, "qty": qty}, actor=player.id)
                return {"order_id": None, "trades": [], "status": "suppressed",
                        "fills": [], "filled_qty": 0, "coins_delta": 0}

    # Nobody deals with themselves. The engine already skips your own orders
    # when matching; without this check the remainder would then REST across
    # your own stall, leaving the lane crossed (a buyer's sign above a stall's
    # price) for everybody who looks at it.
    if price is not None and not player.is_npc:
        contra = "sell" if side == "buy" else "buy"
        edge = func.min(DbOrder.price) if side == "buy" else func.max(DbOrder.price)
        own = await db.scalar(select(edge).where(
            DbOrder.world_id == world.id, DbOrder.player_id == player.id,
            DbOrder.good_id == good_id, DbOrder.side == contra, DbOrder.status == "open"))
        if own is not None and (price >= own if side == "buy" else price <= own):
            name = good.name.lower()
            if side == "buy":
                raise GameError(f"your own stall is selling {name} at {own}: offering "
                                f"{price} would be buying from yourself. Pack up the "
                                f"stall first, or offer less than {own}.")
            raise GameError(f"your own sign offers {own} for {name}: selling at {price} "
                            f"would be selling to yourself. Take the sign down first, "
                            f"or ask more than {own}.")

    # Numbers round, directive 3: a buy is checked against what it will really
    # cost. "Buy 2 now -253" (123 + 130) was refused to a purse of 258 because
    # the escrow wanted 2 x 130 = 260. When the purse cannot hold the whole
    # limit, the units the stalls have at or under it are bought now at their
    # own prices (validated fill by fill, like a market buy) and only the rest
    # is escrowed at the limit. A refusal names the figure.
    now_units = 0
    if not player.is_npc and side == "buy" and price is not None \
            and player.coins < price * qty:
        avail, walked = await _asks_within(db, world, player, good_id, qty, price)
        hold = walked + (qty - avail) * price
        if avail == 0 or hold > player.coins:
            name = good.name.lower()
            if avail >= qty:
                why = f"Buying {qty} {name} now costs {hold}"
            elif avail:
                why = (f"{avail} {name} can be bought now for {walked}, and a sign for the other "
                       f"{qty - avail} at {price} each holds {(qty - avail) * price}, "
                       f"{hold} in all")
            else:
                why = f"A sign for {qty} {name} at {price} each holds {hold}"
            raise GameError(f"{why}, and your purse holds {player.coins}. Try fewer, or a "
                            f"lower price.")
        now_units = avail

    # Escrow. (A market buy escrows nothing and is validated fill by fill.)
    if not player.is_npc:
        if side == "sell":
            await adjust_goods(db, world.id, player, good_id, -qty)
        elif price is not None:
            adjust_coins(player, -price * (qty - now_units))

    book = await Book.load(db, world, good_id, contra_of=side)
    expires_day = (world.world_day + FOREVER_DAYS if player.is_npc
                   else world.world_day + ttl_days - 1)
    fills: list = []
    filled_qty = 0
    order_row = None
    if now_units:
        fills, _, filled_qty = await book.submit(player, side, now_units, None, expires_day)
        if any(f.price > price for f in fills) or filled_qty != now_units:
            # Belt and braces: the walk above is the engine's own order, so this
            # never fires; if it did, the request rolls back whole.
            raise GameError("The stalls changed while you were buying. Please try again.")
    if qty - now_units > 0:
        more, order_row, got = await book.submit(player, side, qty - now_units, price,
                                                 expires_day)
        fills, filled_qty = fills + more, filled_qty + got

    remaining = qty - filled_qty
    if order_row is not None:
        await db.flush()
    elif remaining > 0 and side == "sell" and not player.is_npc:
        # unfilled market-sell remainder: return escrowed goods
        await adjust_goods(db, world.id, player, good_id, remaining)

    if not player.is_npc:
        player.last_active_day = world.world_day
        await emit(db, world, "order_placed",
                   {"good": good_id, "side": side, "qty": qty, "price": price,
                    "filled": filled_qty}, actor=player.id)
    out_fills: list[dict] = []
    for f in fills:
        last = out_fills[-1] if out_fills else None
        if last and last["price"] == f.price and last["with"] == f.with_:
            last["qty"] += f.qty
        else:
            out_fills.append({"price": f.price, "qty": f.qty, "with": dict(f.with_)})
    return {
        "order_id": str(order_row.id) if order_row else None,
        "trades": [{"good_id": good_id, "price": f.price, "qty": f.qty} for f in fills],
        "status": "open" if order_row else ("filled" if filled_qty else "unfilled"),
        "fills": out_fills,
        "filled_qty": filled_qty,
        "coins_delta": player.coins - coins_before,
    }


async def cancel_order(db: AsyncSession, world: World, player: Player, order_id: uuid.UUID) -> None:
    await locking.enter_world(db, world, exclusive=True, upgrade=False)
    # Locked and re-read: a fill or the close's expiry that got to the row
    # first must be seen, or the escrow is refunded twice.
    row = await db.get(DbOrder, order_id, with_for_update=True, populate_existing=True)
    if row is None or row.world_id != world.id or row.player_id != player.id:
        raise GameError("order not found")
    if row.status != "open":
        raise GameError("order is not open")
    await _release(db, world, row, "cancelled", player)
    await emit(db, world, "order_cancelled",
               {"order": str(order_id), "good": row.good_id, "side": row.side,
                "price": row.price, "qty": row.remaining}, actor=player.id)


async def _release(db: AsyncSession, world: World, row: DbOrder, status: str,
                   owner: Player | None = None) -> None:
    """Refund escrow on an open order and close it.

    `owner` is the order's player, already locked and fresh (callers lock
    owners BEFORE order rows, the same order a student request uses; it is
    never re-read here, because by now it may carry this session's own
    unflushed refunds). Without one, the owner is locked and re-read now."""
    player = owner if owner is not None else await locking.lock_player(db, row.player_id)
    if not player.is_npc:
        if row.side == "buy":
            adjust_coins(player, row.price * row.remaining)
        else:
            # the committed stock, not a copy loaded before the owner's lock
            await locking.fresh_inventory(db, world.id, player.id, row.good_id)
            await adjust_goods(db, world.id, player, row.good_id, row.remaining)
    row.status = status


async def lock_order_owners(db: AsyncSession, *where) -> dict[uuid.UUID, Player]:
    """The HUMAN owners of the open orders matching `where`, locked in id
    order and re-read. Take this BEFORE locking any order row: owners first,
    then the book, is the order every student request locks in (its own
    player, then the orders); the reverse deadlocks against them."""
    owner_ids = (await db.scalars(
        select(DbOrder.player_id).where(*where).distinct())).all()
    if not owner_ids:
        return {}
    await db.flush()
    return {p.id: p for p in (await db.scalars(
        select(Player).where(Player.id.in_(owner_ids), Player.is_npc.is_(False))
        .order_by(Player.id).with_for_update(key_share=True)
        .execution_options(populate_existing=True))).all()}


async def lock_owners_then_rows(db: AsyncSession, *where) -> tuple[
        list[DbOrder], dict[uuid.UUID, Player]]:
    """The orders matching `where`, locked and fresh, with their human owners
    locked and fresh first (see lock_order_owners).

    The orders are re-read under their own lock, so a row that was filled or
    cancelled while we waited has dropped out, and a partial fill shows its
    true `remaining`: nothing is refunded twice. An owner who posted between
    the two reads is absent from the map and gets locked at point of use."""
    owners = await lock_order_owners(db, *where)
    rows = (await db.scalars(
        select(DbOrder).where(*where).order_by(DbOrder.seq).with_for_update()
        .execution_options(populate_existing=True))).all()
    return list(rows), owners


async def _owner_of(db: AsyncSession, row: DbOrder,
                    owners: dict[uuid.UUID, Player]) -> Player:
    if row.player_id not in owners:
        owners[row.player_id] = await locking.lock_player(db, row.player_id)
    return owners[row.player_id]


async def enforce_price_control(db: AsyncSession, world: World, good_id: str) -> dict:
    """A decree applies to what is ALREADY on the book, not only to new
    orders: after a ceiling, student asks above it are withdrawn (goods
    returned, counted as seller withdrawal) and student bids above it are
    re-chalked at the legal price (the difference refunded). A floor mirrors
    it. The town's own ladders are swept by services/townsfolk.

    Runs under the exclusive gate (interventions take it), and credits only
    owners it has locked and re-read."""
    rules = rules_for(world, good_id)
    ceiling, floor = rules["ceiling"], rules["floor"]
    out = {"withdrawn": 0, "repriced": 0}
    if ceiling is None and floor is None:
        return out
    rows, owners = await lock_owners_then_rows(
        db, DbOrder.world_id == world.id, DbOrder.good_id == good_id,
        DbOrder.status == "open")
    for row in rows:
        over = ceiling is not None and row.price > ceiling
        under = floor is not None and row.price < floor
        if not (over or under):
            continue
        owner = await _owner_of(db, row, owners)
        if owner.is_npc:
            continue
        limit = ceiling if over else floor
        if (over and row.side == "sell") or (under and row.side == "buy"):
            kind = "ask_suppressed" if row.side == "sell" else "bid_suppressed"
            await emit(db, world, kind, {"good": good_id, "price": row.price,
                                         "qty": row.remaining, "swept": True},
                       actor=owner.id)
            await _release(db, world, row, "cancelled", owner)
            out["withdrawn"] += row.remaining
        else:
            if row.side == "buy":   # escrowed at the old, higher limit
                adjust_coins(owner, (row.price - limit) * row.remaining)
            row.price = limit
            out["repriced"] += row.remaining
    return out


async def expire_orders(db: AsyncSession, world: World) -> dict[str, int]:
    """Daily close: expire stale orders. Returns the units of SERIOUS student
    bids left unfilled per good: bids at or above the legal ceiling when one
    binds, else at or above the day's last price (a low-ball that never fills
    is not a shortage).

    The rows are settled from a locked, fresh read (owners first, then the
    orders): an order that was cancelled or filled a moment ago is no longer
    in it, so its escrow cannot come back a second time."""
    # The day's marks first: nothing may be awaited between the locked read of
    # the expiring rows and their settlement except the settlement itself.
    marks = await day_marks(db, world)
    rows, owners = await lock_owners_then_rows(
        db, DbOrder.world_id == world.id, DbOrder.status == "open",
        DbOrder.expires_day <= world.world_day)
    unfilled_demand: dict[str, int] = {}
    for row in rows:
        if row.side == "buy":
            ceiling = rules_for(world, row.good_id)["ceiling"]
            mark = marks.get(row.good_id, {}).get("last")
            ref = ceiling if ceiling is not None else mark
            if ref is None or row.price >= ref:
                unfilled_demand[row.good_id] = (
                    unfilled_demand.get(row.good_id, 0) + row.remaining)
        await _release(db, world, row, "expired", await _owner_of(db, row, owners))
    return unfilled_demand


# -- the day's prints (student trades + the town's own tape) -----------------------

async def town_states(db: AsyncSession, world: World) -> dict[str, dict]:
    """{good: {"buy": schedule|None, "sell": schedule|None}} for the world."""
    rows = (await db.scalars(
        select(NPCSchedule).where(NPCSchedule.world_id == world.id))).all()
    out: dict[str, dict] = {}
    for s in rows:
        out.setdefault(s.good_id, {})[s.side] = s
    return out


def _town_day(sched: NPCSchedule | None) -> dict:
    return ((sched.state or {}).get("day") or {}) if sched is not None else {}


async def day_marks(db: AsyncSession, world: World,
                    town: dict[str, dict] | None = None) -> dict[str, dict]:
    """Today's price action per good, merging the trades table with the
    town-to-town prints kept in the ladder state:
    {good: {"open","high","low","last","volume" (student-involved units),
            "town_volume"}}."""
    town = town if town is not None else await town_states(db, world)
    agg = (await db.execute(
        select(DbTrade.good_id, func.sum(DbTrade.qty), func.max(DbTrade.price),
               func.min(DbTrade.price), func.max(DbTrade.seq), func.min(DbTrade.seq))
        .where(DbTrade.world_id == world.id, DbTrade.world_day == world.world_day)
        .group_by(DbTrade.good_id))).all()
    out: dict[str, dict] = {}
    ends: dict[str, tuple] = {}
    for good_id, vol, hi, lo, last_seq, first_seq in agg:
        out[good_id] = {"open": None, "high": hi, "low": lo, "last": None,
                        "volume": int(vol or 0), "town_volume": 0}
        ends[good_id] = (first_seq, last_seq)
    if ends:
        seqs = [s for pair in ends.values() for s in pair if s is not None]
        px = dict((await db.execute(
            select(DbTrade.seq, DbTrade.price).where(
                DbTrade.world_id == world.id, DbTrade.world_day == world.world_day,
                DbTrade.seq.in_(seqs)))).all()) if seqs else {}
        for good_id, (first_seq, last_seq) in ends.items():
            out[good_id]["open"] = px.get(first_seq)
            out[good_id]["last"] = px.get(last_seq)
            if out[good_id]["last"] is None:
                # rows written before trades.seq existed: fall back to row order
                rows = (await db.scalars(
                    select(DbTrade.price).where(
                        DbTrade.world_id == world.id, DbTrade.good_id == good_id,
                        DbTrade.world_day == world.world_day)
                    .order_by(DbTrade.created_at))).all()
                out[good_id]["open"], out[good_id]["last"] = rows[0], rows[-1]
    for good_id, sides in town.items():
        day = _town_day(sides.get("buy")) or _town_day(sides.get("sell"))
        if not day or day.get("c") is None:
            continue
        cur = out.setdefault(good_id, {"open": None, "high": None, "low": None,
                                       "last": None, "volume": 0, "town_volume": 0})
        first_seq, last_seq = ends.get(good_id, (None, None))
        cur["town_volume"] = int(day.get("v") or 0)
        cur["high"] = day["h"] if cur["high"] is None else max(cur["high"], day["h"])
        cur["low"] = day["l"] if cur["low"] is None else min(cur["low"], day["l"])
        if cur["open"] is None or (first_seq is not None and day.get("os", 0) < first_seq):
            cur["open"] = day["o"]
        if cur["last"] is None or (last_seq is not None and day.get("cs", 0) > last_seq):
            cur["last"] = day["c"]
    return out


async def snapshot_day(db: AsyncSession, world: World, unfilled: dict[str, int]) -> None:
    """Official OHLCV per good for the closing day. Price columns count every
    print (a good the class ignored still closes where the town traded it);
    volume counts only units a student bought or sold; unfilled_demand is
    the shortage: the townsfolk who stood at a binding legal ceiling and went
    home empty-handed, plus the students' own serious unfilled bids."""
    town = await town_states(db, world)
    marks = await day_marks(db, world, town)

    suppressed_rows = (
        await db.execute(
            select(EconEvent.payload).where(
                EconEvent.world_id == world.id,
                EconEvent.world_day == world.world_day,
                EconEvent.kind == "ask_suppressed",
            )
        )
    ).scalars().all()
    suppressed_by_good: dict[str, int] = {}
    for payload in suppressed_rows:
        g = payload.get("good")
        suppressed_by_good[g] = suppressed_by_good.get(g, 0) + payload.get("qty", 1)

    for good_id in T.GOODS:
        if not good_unlocked(world, good_id):
            continue
        m = marks.get(good_id, {})
        buy = town.get(good_id, {}).get("buy")
        # Everyone who came for the good at the legal price and went unserved:
        # those who gave up and those still queueing at the bell (flow.shortfall).
        # Plus the queue still standing at a binding ceiling at the bell: they
        # came for it at the legal price and the town had none to sell them.
        # (`w` counts only the queue's growth, so take the larger of the two.)
        unmet = 0
        if buy is not None:
            st = buy.state or {}
            queue = standing_queue(st, rules_for(world, good_id)["ceiling"])
            unmet = round(float(st.get("u") or 0.0)
                          + max(0.0, float(st.get("w") or 0.0), queue))
        db.add(PriceSnapshot(
            world_id=world.id, good_id=good_id, world_day=world.world_day,
            open=m.get("open"), high=m.get("high"), low=m.get("low"), close=m.get("last"),
            volume=m.get("volume", 0),
            unfilled_demand=unfilled.get(good_id, 0) + unmet,
            suppressed_asks=suppressed_by_good.get(good_id, 0),
        ))


async def last_close(db: AsyncSession, world: World, good_id: str) -> int | None:
    return await db.scalar(
        select(PriceSnapshot.close)
        .where(
            PriceSnapshot.world_id == world.id,
            PriceSnapshot.good_id == good_id,
            PriceSnapshot.close.is_not(None),
        )
        .order_by(PriceSnapshot.world_day.desc())
        .limit(1)
    )


async def best_bid(db: AsyncSession, world: World, good_id: str) -> int | None:
    return await db.scalar(
        select(func.max(DbOrder.price)).where(
            DbOrder.world_id == world.id, DbOrder.good_id == good_id,
            DbOrder.side == "buy", DbOrder.status == "open")
    )


async def best_ask(db: AsyncSession, world: World, good_id: str) -> int | None:
    return await db.scalar(
        select(func.min(DbOrder.price)).where(
            DbOrder.world_id == world.id, DbOrder.good_id == good_id,
            DbOrder.side == "sell", DbOrder.status == "open")
    )


def going_price(ref: int | None, bid: int | None, ask: int | None) -> int | None:
    """Best estimate of what a unit changes hands for right now: the last
    print, pulled inside the live touch (so it is never staler than the book);
    the middle of the touch when nothing has printed."""
    if ref is None:
        if bid is not None and ask is not None:
            return (bid + ask + 1) // 2
        return bid if bid is not None else ask
    if bid is not None and ref < bid:
        return bid
    if ask is not None and ref > ask:
        return ask
    return ref


def _change_pct(going: int | None, close: int | None) -> float:
    if not going or not close:
        return 0.0
    return round((going - close) * 100.0 / close, 1)


# -- legacy read views (anonymous; the old UI and tests use them) --------------------

async def book_snapshot(db: AsyncSession, world: World, good_id: str, depth: int = 8) -> dict:
    rows = (
        await db.execute(
            select(DbOrder.side, DbOrder.price, func.sum(DbOrder.remaining)).where(
                DbOrder.world_id == world.id,
                DbOrder.good_id == good_id,
                DbOrder.status == "open",
            ).group_by(DbOrder.side, DbOrder.price)
        )
    ).all()
    bids = [(p, int(q)) for side, p, q in rows if side == "buy"]
    asks = [(p, int(q)) for side, p, q in rows if side == "sell"]
    return {
        "good_id": good_id,
        "bids": sorted(bids, key=lambda kv: -kv[0])[:depth],
        "asks": sorted(asks, key=lambda kv: kv[0])[:depth],
    }


async def price_history(db: AsyncSession, world: World, good_id: str) -> list[dict]:
    """A good's closed days. `close` stays the day's raw last trade (this is
    the candle the legacy chart draws); `day_price` is the price of record
    for the day (services/prices)."""
    from . import prices

    rows = (
        await db.scalars(
            select(PriceSnapshot)
            .where(PriceSnapshot.world_id == world.id, PriceSnapshot.good_id == good_id)
            .order_by(PriceSnapshot.world_day)
        )
    ).all()
    rec = (await prices.record(db, world, rows[0].world_day, rows[-1].world_day, [good_id])
           ).get(good_id, {}) if rows else {}
    return [
        {"day": r.world_day, "open": r.open, "high": r.high, "low": r.low,
         "close": r.close, "volume": r.volume, "unfilled_demand": r.unfilled_demand,
         "day_price": (rec.get(r.world_day) or {}).get("price"),
         "day_price_how": (rec.get(r.world_day) or {}).get("how")}
        for r in rows
    ]


async def trade_tape(db: AsyncSession, world: World, good_id: str, limit: int = 30) -> list[dict]:
    """Anonymous live tape: third-party completed trades never carry names."""
    rows = (
        await db.scalars(
            select(DbTrade)
            .where(DbTrade.world_id == world.id, DbTrade.good_id == good_id)
            .order_by(DbTrade.world_day.desc(), DbTrade.seq.desc(), DbTrade.created_at.desc())
            .limit(limit)
        )
    ).all()
    return [{"price": t.price, "qty": t.qty, "day": t.world_day} for t in rows]


# -- economy v2 read views: the Market Board and the Bazaar Lane ---------------------

LANE_STALLS = 14
CURVE_LEVELS = 40


def _tags(world: World, good_id: str, sides: dict) -> list[str]:
    """Why this good is not having an ordinary day."""
    tags: list[str] = []
    buy, sell = sides.get("buy"), sides.get("sell")
    if buy is not None and not buy.paused:
        if buy.price_mult > 1.05 or buy.qty_mult > 1.05:
            tags.append("festival")       # the town wants more of it
        elif buy.price_mult < 0.95 or buy.qty_mult < 0.95:
            tags.append("lull")
    yields = (_rules(world).get("yields") or {}).get(good_id)
    if (sell is not None and not sell.paused and sell.qty_mult < 0.95) or (
            yields and yields.get("mult", 1) < 1):
        tags.append("drought")            # less of it is coming in
    elif sell is not None and not sell.paused and sell.qty_mult > 1.05:
        tags.append("bumper")
    rules = rules_for(world, good_id)
    for key in ("ceiling", "floor", "tax", "subsidy"):
        if rules[key]:
            tags.append(key)
    return tags


async def market_board(db: AsyncSession, world: World, player: Player) -> dict:
    """Every good at a glance. Pure read.

    Prices come from services/prices (one price of record): `last_close` and
    `day_price_yesterday` are the last closed day's DAY PRICE, the figure Call
    It is judged on and the Crier prints; `day_price` is today's so far;
    `last_print` is yesterday's raw last trade for anyone who wants it."""
    from . import prices

    town = await town_states(db, world)
    marks = await day_marks(db, world, town)
    quotes = await prices.quotes(db, world, town=town, marks=marks)
    held = dict((await db.execute(
        select(Inventory.good_id, Inventory.qty).where(
            Inventory.world_id == world.id, Inventory.player_id == player.id))).all())
    stalls = dict((await db.execute(
        select(DbOrder.good_id, func.count()).where(
            DbOrder.world_id == world.id, DbOrder.player_id == player.id,
            DbOrder.status == "open", DbOrder.side == "sell")
        .group_by(DbOrder.good_id))).all())
    goods = []
    for g in T.GOODS.values():
        q = quotes.get(g.id)
        if q is None:
            continue
        goods.append({
            "id": g.id, "name": g.name, "tier": g.tier,
            "going": q["going"], "last_close": q["day_price_yesterday"],
            "change_pct": q["change_pct"],
            "day_price": q["day_price"], "day_price_how": q["day_price_how"],
            "day_price_yesterday": q["day_price_yesterday"],
            "last_print": q["last_print"],
            "spark": q["series"][-14:],
            "best_buy": q["market_pays"], "best_sell": q["market_asks"],
            "held": int(held.get(g.id, 0) or 0),
            "my_stalls": int(stalls.get(g.id, 0) or 0),
            "tags": _tags(world, g.id, town.get(g.id, {})),
            "volume_today": q["volume_today"],
        })
    posts = (await db.scalars(
        select(CrierPost).where(CrierPost.world_id == world.id)
        .order_by(CrierPost.world_day.desc(), CrierPost.created_at.desc()).limit(4))).all()
    return {
        "day": world.world_day, "week": world.current_week, "goods": goods,
        "news": [{"kind": p.kind, "title": p.title, "day": p.world_day} for p in posts],
    }


async def market_lane(db: AsyncSession, world: World, player: Player, good_id: str) -> dict:
    """One good's book drawn as people. Pure read."""
    good = T.GOODS.get(good_id)
    if good is None or not good_unlocked(world, good_id):
        raise GameError(f"{good_id} is not traded in this world yet")
    rows = (await db.scalars(
        select(DbOrder).where(DbOrder.world_id == world.id, DbOrder.good_id == good_id,
                              DbOrder.status == "open").order_by(DbOrder.seq))).all()
    owner_ids = {r.player_id for r in rows}
    owners = {p.id: p for p in (await db.scalars(
        select(Player).where(Player.id.in_(owner_ids)))).all()} if owner_ids else {}

    def people(side: str) -> tuple[list[dict], list[list[int]]]:
        groups: dict[tuple, dict] = {}
        levels: dict[int, int] = {}
        for r in rows:
            if r.side != side:
                continue
            levels[r.price] = levels.get(r.price, 0) + r.remaining
            who = face(owners[r.player_id], good_id, side, r.price, viewer_id=player.id)
            key = (who["id"], r.price)
            slot = groups.setdefault(key, {"owner": who, "price": r.price, "qty": 0,
                                           "_seq": r.seq})
            slot["qty"] += r.remaining
        sign = 1 if side == "sell" else -1
        ordered = sorted(groups.values(), key=lambda s: (sign * s["price"], s["_seq"]))
        for s in ordered:
            del s["_seq"]
        curve = sorted(levels.items(), key=lambda kv: sign * kv[0])[:CURVE_LEVELS]
        return ordered[:LANE_STALLS], [[p, q] for p, q in curve]

    stalls, ask_curve = people("sell")
    buyers, bid_curve = people("buy")

    town = await town_states(db, world)
    marks = (await day_marks(db, world, town)).get(good_id, {})
    # One price of record (services/prices): a past day's `close` here is its
    # DAY PRICE, the figure the board, the Crier and Call It all print; the
    # raw last trade of each day rides along as `print`.
    from . import prices

    raw = (await db.execute(
        select(PriceSnapshot.world_day, PriceSnapshot.close, PriceSnapshot.volume)
        .where(PriceSnapshot.world_id == world.id, PriceSnapshot.good_id == good_id)
        .order_by(PriceSnapshot.world_day.desc()).limit(30))).all()
    raw = list(reversed(raw))
    rec = (await prices.record(db, world, raw[0][0], raw[-1][0], [good_id])
           ).get(good_id, {}) if raw else {}
    history = [{"day": d, "close": (rec[d]["price"] if d in rec else c), "print": c,
                "volume": v} for d, c, v in raw]
    last_print = next((h["print"] for h in reversed(history) if h["print"]), None)
    last_close_px = next((h["close"] for h in reversed(history) if h["close"]), None)
    best_buy = bid_curve[0][0] if bid_curve else None
    best_sell = ask_curve[0][0] if ask_curve else None
    going = prices.within_the_law(
        going_price(marks.get("last") or last_print or good.anchor, best_buy, best_sell),
        rules_for(world, good_id))
    lo_band, hi_band = (await prices._bands(db, world, town))[1][good_id]
    so_far = prices.settle(
        (await prices._prints(db, world, world.world_day, world.world_day)
         ).get((good_id, world.world_day), []), marks.get("last"), lo_band, hi_band)

    # The tape: student trades (anonymous) and the town's own deals, newest first.
    now = time.time()
    recent = []
    for t in (await db.scalars(
            select(DbTrade).where(DbTrade.world_id == world.id, DbTrade.good_id == good_id)
            .order_by(DbTrade.world_day.desc(), DbTrade.seq.desc(),
                      DbTrade.created_at.desc()).limit(12))).all():
        at = t.seq / 1e6 if t.seq else _epoch(t.created_at)
        recent.append((at, t.price, t.qty))
    sides = town.get(good_id, {})
    for sched in (sides.get("buy"), sides.get("sell")):
        for price, qty, at in ((sched.state or {}).get("tape") or []) if sched else []:
            recent.append((at, price, qty))
    recent.sort(key=lambda r: -r[0])
    held = await db.scalar(select(Inventory.qty).where(
        Inventory.world_id == world.id, Inventory.player_id == player.id,
        Inventory.good_id == good_id))
    return {
        "good_id": good_id, "name": good.name, "tier": good.tier,
        "going": going, "last_close": last_close_px,
        "change_pct": _change_pct(going, last_close_px),
        "day_price": so_far[0] if so_far else None,
        "day_price_how": so_far[1] if so_far else None,
        "day_price_yesterday": last_close_px, "last_print": last_print,
        "best_buy": best_buy, "best_sell": best_sell,
        "stalls": stalls, "buyers": buyers,
        "curve": {"asks": ask_curve, "bids": bid_curve},
        "my_orders": [{"id": str(r.id), "side": r.side, "price": r.price,
                       "remaining": r.remaining, "expires_day": r.expires_day}
                      for r in rows if r.player_id == player.id],
        "held": int(held or 0),
        "today": {"volume": marks.get("volume", 0) + marks.get("town_volume", 0),
                  "high": marks.get("high"), "low": marks.get("low"),
                  "last": marks.get("last")},
        # A subsidy is paid to whoever MAKES a unit (gather, craft, facility),
        # never on a sale, so the lane's trade rules carry no sale top-up;
        # the per-unit amount rides beside them.
        "rules": {**rules_for(world, good_id), "subsidy": 0},
        "subsidy_per_made": rules_for(world, good_id)["subsidy"],
        "tags": _tags(world, good_id, sides),
        "recent": [{"price": p, "qty": q, "secs_ago": max(0, int(now - at))}
                   for at, p, q in recent[:12]],
        "history": history,
    }


def _epoch(dt: datetime | None) -> float:
    if dt is None:
        return 0.0
    if dt.tzinfo is None:   # sqlite hands back naive datetimes; treat them as UTC
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.timestamp()
