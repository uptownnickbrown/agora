"""NPC liquidity: the v1 entry points, now thin delegates to the town.

Economy v2 replaced the once-a-day six-chunk posting with living flow ladders
(services/townsfolk.py, engine/flow.py). The names below are kept because
other modules import them:

  refresh_npc_orders   world creation, the daily close, seeders: "start a day"
  shift_schedule       interventions and scripted beats
  market_tick / tick   the playtest kit's "tick the market" button
"""
from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from ..models import World
from . import townsfolk


async def refresh_npc_orders(db: AsyncSession, world: World, rng=None) -> int:
    """Open the town for the (new) world day: lapse expired shocks, reset the
    day's tallies, top the closing day's flow up to a full day (at most one
    night: a world ticked all day has had its flow already) and bring the
    book up to date. Safe to call repeatedly: a second call credits no extra
    day of flow (v1 stacked the whole day's orders on every call). Returns
    orders posted."""
    report = await townsfolk.open_day(db, world)
    return report["posted"]


async def market_tick(db: AsyncSession, world: World, dt: float | None = None) -> dict:
    """Tick the market now. `dt` is world days of town flow to credit
    (default: the real time since the last tick). Like every tick it runs
    under the world's exclusive gate (townsfolk.tick takes it)."""
    return await townsfolk.tick(db, world, dt)


tick = market_tick


async def shift_schedule(
    db: AsyncSession,
    world: World,
    good_id: str,
    side: str,
    price_mult: float | None = None,
    qty_mult: float | None = None,
    revert_after_days: int | None = None,
) -> None:
    await townsfolk.shift_curve(db, world, good_id, side, price_mult=price_mult,
                                qty_mult=qty_mult, revert_after_days=revert_after_days)
