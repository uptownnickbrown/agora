"""One locking design for a busy class (Postgres; every helper is a no-op or a
plain read on SQLite, which has a single writer and ignores FOR UPDATE).

THE WORLD GATE. Each world has one transaction-scoped advisory lock. It is
always the FIRST lock a transaction takes, before any row lock, which is what
makes deadlocks between gated transactions impossible:

  SHARED      an ordinary mutating student request. It may write only rows
              that belong to its own player (plus inserts). Many run at once;
              two by the same player serialize on that player's row.
  EXCLUSIVE   anything that writes another player's rows or the world itself:
              order placement and cancellation (the book and its
              counterparties), a Shop Row purchase, the market tick, the daily
              close, price-control sweeps, instructor interventions and the
              other instructor mutations. Nothing else that mutates the world
              is in flight while one of these runs, so it cannot deadlock with
              a request and cannot act on a stale row.

Rules for callers:
  1. Take the gate before the first row lock of the transaction. Reads done
     before it may be stale once it is granted (you may have queued behind a
     daily close): re-read what you rely on. `world_gate` returns True when it
     actually acquired the lock, i.e. when a refresh is due.
  2. Never upgrade shared -> exclusive inside one transaction (two upgraders
     deadlock). `world_gate(..., exclusive=True, upgrade=False)` degrades to
     "keep the shared gate and rely on row locks" for library code that can be
     reached from a shared request.
  3. A lock that re-reads must also refresh: `get(..., with_for_update=True)`
     keeps a stale identity-mapped instance. Use `lock_player(s)` here, which
     flush first (a refresh would silently drop pending changes) and
     `populate_existing`. They lock FOR NO KEY UPDATE: that excludes every
     writer of the row (and the FOR UPDATE a request takes on its own player)
     but not the key-share a foreign-key insert needs, so a lock-free GET
     that inserts a row for that player is not made to wait.
  4. Do not hold the gate across a model call or any other slow await. Commit
     first, then `relock_actor` in the fresh transaction.

GETs take no gate and no lock. The one GET that writes (the login-streak
bonus in /state) takes the shared gate and the player row itself, on the
first visit of a day only.
"""
from __future__ import annotations

import logging
import uuid
from typing import Iterable

from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import Inventory, Player, World

log = logging.getLogger("agora.locking")

SHARED, EXCLUSIVE = "shared", "exclusive"
_INFO_KEY = "agora_world_gates"


def is_postgres(db: AsyncSession) -> bool:
    try:
        return db.get_bind().dialect.name == "postgresql"
    except Exception:  # noqa: BLE001 - an unbound session locks nothing
        return False


def gate_key(world_id: uuid.UUID) -> int:
    """The gate's advisory-lock key: the first 8 bytes of the world id."""
    return int.from_bytes(uuid.UUID(str(world_id)).bytes[:8], "big", signed=True)


def ticker_key(world_id: uuid.UUID) -> int:
    """A second, unrelated key: 'somebody is already ticking this world'."""
    return int.from_bytes(uuid.UUID(str(world_id)).bytes[8:], "big", signed=True)


def _root_tx(db: AsyncSession):
    return db.sync_session.get_transaction()


def held_gate(db: AsyncSession, world_id: uuid.UUID) -> str | None:
    """The mode this transaction already holds the world's gate in, if any."""
    entry = (db.info.get(_INFO_KEY) or {}).get(gate_key(world_id))
    if entry is None:
        return None
    tx, mode = entry
    current = _root_tx(db)
    if current is None or current is not tx or not tx.is_active:
        return None
    return mode


def _remember(db: AsyncSession, world_id: uuid.UUID, mode: str) -> None:
    # A lock taken inside a savepoint is released if that savepoint rolls
    # back, so only root-level acquisitions are remembered (a forgotten one
    # is merely re-requested, which Postgres grants at once).
    if db.sync_session.in_nested_transaction():
        return
    gates = {k: v for k, v in (db.info.get(_INFO_KEY) or {}).items()
             if v[0] is _root_tx(db)}
    gates[gate_key(world_id)] = (_root_tx(db), mode)
    db.info[_INFO_KEY] = gates


async def world_gate(db: AsyncSession, world_id: uuid.UUID, *,
                     exclusive: bool = False, upgrade: bool = True,
                     timeout_ms: int | None = None) -> bool:
    """Take the world's gate for the rest of this transaction.

    Returns True when the lock was acquired by this call (the caller may have
    waited: refresh what it read earlier), False when there was nothing to do
    (SQLite, or the transaction already holds the gate in a sufficient mode).

    `timeout_ms` bounds the wait; on expiry nothing is held, the transaction
    is still usable and `GateBusy` is raised.
    """
    if not is_postgres(db):
        return False
    have = held_gate(db, world_id)
    if have == EXCLUSIVE or (have == SHARED and not exclusive):
        return False
    if have == SHARED and exclusive:
        if not upgrade:
            return False
        # Two transactions doing this at once deadlock (Postgres aborts one).
        # Routes that need the exclusive gate must ask for it first: see
        # deps.EXCLUSIVE_ROUTES.
        log.warning("world gate upgraded shared -> exclusive for world %s; "
                    "take it exclusively up front", world_id)
    fn = "pg_advisory_xact_lock" if exclusive else "pg_advisory_xact_lock_shared"
    stmt = text(f"SELECT {fn}(:k)").bindparams(k=gate_key(world_id))
    if timeout_ms is None:
        await db.execute(stmt)
    else:
        # Two statements instead of four. Each is a MATERIALIZED CTE feeding the
        # outer select, so the order is guaranteed: read the old bound while
        # setting the new one, then take the lock and (in the same statement)
        # put the old bound back, because the bound is for the gate alone, not
        # for what follows.
        try:
            async with db.begin_nested():
                before = await db.scalar(
                    text("WITH prev AS MATERIALIZED (SELECT current_setting('lock_timeout') AS v) "
                         "SELECT v FROM prev WHERE set_config('lock_timeout', :t, true) IS NOT NULL")
                    .bindparams(t=f"{int(timeout_ms)}ms"))
                await db.execute(
                    text(f"WITH l AS MATERIALIZED (SELECT {fn}(:k)) "
                         "SELECT set_config('lock_timeout', :b, true) FROM l")
                    .bindparams(k=gate_key(world_id), b=before or "0"))
        except DBAPIError as exc:
            raise GateBusy(str(world_id)) from exc
    # Remembered after any savepoint above has been released into the root.
    _remember(db, world_id, EXCLUSIVE if exclusive else SHARED)
    return True


class GateBusy(Exception):
    """The world's gate could not be had within the allowed wait."""


async def try_ticker(db: AsyncSession, world_id: uuid.UUID) -> bool:
    """Non-blocking 'I am the one ticking this world' mutex (transaction
    scoped). False means another transaction is already at it."""
    if not is_postgres(db):
        return True
    return bool(await db.scalar(
        text("SELECT pg_try_advisory_xact_lock(:k)").bindparams(k=ticker_key(world_id))))


async def enter_world(db: AsyncSession, world: World, *, exclusive: bool = False,
                      upgrade: bool = True, lock_row: bool = False) -> World:
    """Take the gate and make `world` trustworthy: when the gate was acquired
    by this call (so we may have waited behind a close or a tick), pending
    changes are flushed and the row is re-read. `lock_row` also takes the
    world row FOR NO KEY UPDATE, which serializes against the few ungated
    writers of the world row without blocking anybody's foreign-key inserts."""
    acquired = await world_gate(db, world.id, exclusive=exclusive, upgrade=upgrade)
    if acquired or (lock_row and is_postgres(db)):
        await db.flush()
        await db.refresh(world, with_for_update={"key_share": True} if lock_row else None)
    return world


async def lock_world_row(db: AsyncSession, world: World) -> World:
    """The world ROW, locked FOR NO KEY UPDATE and re-read in place (pending
    changes are flushed first). For the few writers of a world column that
    run where others can be writing it too: a shared-gate request that moves
    the harbour's fish stock (two anglers at once), and the ungated manual
    brief stamping `config`. Like every lock here it re-reads: the caller's
    copy was loaded before the lock, and writing a value computed from it
    would silently undo whatever was committed in between. The lock excludes
    other writers of the row but not the key-share a foreign-key insert
    takes, and the holder takes no further row lock after it, so it cannot
    close a cycle. On SQLite it is a plain re-read."""
    await db.flush()
    await db.refresh(world, with_for_update={"key_share": True} if is_postgres(db) else None)
    return world


async def lock_player(db: AsyncSession, player_id: uuid.UUID) -> Player | None:
    """One player row, locked AND re-read (pending changes are flushed first,
    so nothing in this session is lost)."""
    await db.flush()
    return await db.scalar(
        select(Player).where(Player.id == player_id).with_for_update(key_share=True)
        .execution_options(populate_existing=True))


async def lock_players(db: AsyncSession, player_ids: Iterable[uuid.UUID]
                       ) -> dict[uuid.UUID, Player]:
    """Several player rows, locked in id order and re-read."""
    ids = sorted(set(player_ids))
    if not ids:
        return {}
    await db.flush()
    rows = (await db.scalars(
        select(Player).where(Player.id.in_(ids)).order_by(Player.id)
        .with_for_update(key_share=True).execution_options(populate_existing=True))).all()
    return {p.id: p for p in rows}


async def lock_world_humans(db: AsyncSession, world: World) -> list[Player]:
    """Every human player of the world, locked in id order and re-read. For
    the close and for interventions that pay or charge the whole class; call
    it under the exclusive gate."""
    await db.flush()
    return list((await db.scalars(
        select(Player).where(Player.world_id == world.id, Player.is_npc.is_(False))
        .order_by(Player.id).with_for_update(key_share=True)
        .execution_options(populate_existing=True))).all())


async def fresh_inventory(db: AsyncSession, world_id: uuid.UUID,
                          player_id: uuid.UUID, good_id: str) -> Inventory | None:
    """A player's stock of one good, locked and re-read, so a later
    `adjust_goods` in this session adds to the committed quantity rather than
    to a copy this session loaded before it held the owner's lock."""
    await db.flush()
    return await db.scalar(
        select(Inventory).where(Inventory.world_id == world_id,
                                Inventory.player_id == player_id,
                                Inventory.good_id == good_id)
        .with_for_update().execution_options(populate_existing=True))


async def relock_actor(db: AsyncSession, world: World, player: Player, *,
                       exclusive: bool = False) -> Player:
    """Re-enter the world after a mid-request commit (for example around a
    model call): take the gate again, re-read the world, and lock and re-read
    the acting player, exactly as deps.current_player did at the start of the
    request. Coins, effort and inventory read before the commit are stale
    until this returns."""
    await enter_world(db, world, exclusive=exclusive)
    await db.flush()
    await db.refresh(player, with_for_update=True)
    return player
