"""Keeping the database out of model calls.

A model call can take tens of seconds. A request that awaits one with its
transaction open keeps, for all of that time, (a) the acting player's row
lock, (b) the world's gate (services/locking.py), which every order, tick and
close in that world queues behind, and (c) a pooled connection: fifteen slow
replies and unrelated worlds queue for a connection too.

So every model call in the app is bracketed the same way:

    released = await release_for_model(db)   # after ALL reads, right before the call
    try:
        response = await client.messages.create(...)
    finally:
        if released:
            await reenter(db, world, player)  # fresh short transaction, same locks

Everything written before the call is committed by the release (a chat message
is saved even if the reply never arrives). Everything read before it is stale
afterwards: `reenter` takes the gate again, re-reads the world and locks and
re-reads the acting player, and the caller re-checks any rule it decided on
before the call (a daily cap, "already answered today").
"""
from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import SessionTransactionOrigin

from ..models import Player, World


async def release_for_model(db: AsyncSession | None) -> bool:
    """End the session's transaction so nothing is held while a model thinks.
    Returns True when the session is now outside any transaction.

    The one case it leaves alone is a transaction the caller opened explicitly
    (`async with db.begin():`, or a savepoint): committing inside that block
    would break it. Requests and worker jobs never do that around a model
    call; scripts and tests that do are single callers with nobody to block.
    """
    if db is None:
        return False
    tx = db.sync_session.get_transaction()
    if tx is None:
        return True
    if tx.origin is not SessionTransactionOrigin.AUTOBEGIN or db.in_nested_transaction():
        return False
    await db.commit()
    return True


async def reenter(db: AsyncSession, world: World, player: Player | None = None) -> None:
    """After the model call: start the short transaction the result is written
    in. Takes the world's gate before any row (shared, like the request that
    started it), re-reads the world, and locks and re-reads the acting player
    when there is one."""
    from ..services import locking

    if player is not None:
        await locking.relock_actor(db, world, player)
    else:
        await locking.enter_world(db, world)
