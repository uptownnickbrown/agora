"""The Daily Market Close — the world's heartbeat (spec §12.2).

Order: scheduled beats fire -> orders expire -> official prices snapshot ->
facilities produce -> shops sell -> commons step -> effort regen -> loans ->
achievements -> detectors -> stats -> the Crier writes it all up -> next day.

Locking (services/locking.py): the close takes the world's EXCLUSIVE gate
before it reads anything, re-reads the world row under it, and locks and
re-reads every human player. Requests in flight finish first, new ones queue
holding nothing, so every step settles from committed rows nobody else can
change: no escrow refunded twice, no balance or effort overwritten, and no
deadlock with a student's request (the close used to lose those and skip the
day).
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    CrierPost,
    DbTrade,
    FishingCatch,
    GuildLoan,
    Player,
    PriceSnapshot,
    ScheduledEvent,
    Streak,
    World,
)
from . import forecast as forecast_svc
from . import interventions, locking
from .common import GameError, adjust_coins, emit
from .crier import build_edition_safe
from .detectors import run_detectors
from .fun import award, fishery_regen
from .licenses import close_auction
from .market import expire_orders, snapshot_day
from .npc import refresh_npc_orders
from .production import regen_effort, run_daily_production
from .shops import run_retail_demand
from .stats import record_day_stats
from .worlds import advance_week


log = logging.getLogger("agora.close")


def close_stamp(now: datetime | None = None) -> str:
    """Today's value for `config.last_close_date`: the UTC calendar date.

    UTC, never the host's local date. The nightly job runs at 04:59 UTC and
    again at 05:04 and 05:14 as a safety net, and it tells "already closed
    tonight" from "due" by this stamp. On a worker whose TZ is, say,
    America/New_York those runs straddle local midnight: a local-date stamp
    would differ between them and the safety net would close every world a
    second time, every night. (services/dawn.next_close_at already compares
    the stamp against the UTC date.)"""
    return (now or datetime.now(timezone.utc)).date().isoformat()


async def enter_close(db: AsyncSession, world: World) -> list[Player]:
    """The close's locks, in the one safe order: the world's exclusive gate
    (before any row), the world row re-read FOR NO KEY UPDATE (the caller's
    copy was loaded unlocked; this also serializes against the pulse and the
    digest sweep without blocking anyone's foreign-key inserts), then every
    human player, locked in id order and re-read. Returns the players; keep
    the list alive for the length of the close, so the session keeps handing
    the same fresh objects to every step.

    The close must be the FIRST thing in its transaction to take the gate. A
    caller that already holds it SHARED (a plain student route, or any code
    that took the shared gate for its own sake) would upgrade here, and two
    upgraders deadlock: that is refused outright instead of logged, so a future
    caller cannot reintroduce the deadlock. Callers take the gate exclusively
    first (the worker, `deps.require_instructor`, the dev kit's /dev/ routes)
    or take nothing and let this take it."""
    if locking.held_gate(db, world.id) == locking.SHARED:
        raise RuntimeError(
            "run_daily_close was called under the world's SHARED gate: take it exclusively "
            "first (locking.world_gate(db, world.id, exclusive=True)) or call it with no gate")
    await locking.enter_world(db, world, exclusive=True, lock_row=True)
    return await locking.lock_world_humans(db, world)


async def run_daily_close(db: AsyncSession, world: World) -> dict:
    humans = await enter_close(db, world)   # noqa: F841 - held for the whole close
    report: dict = {"world_day": world.world_day}
    closing_week = world.current_week
    # Stamp the real-world date so the nightly worker can tell "already closed
    # today" from "due" — without it, a manual close on the same day as the
    # cron double-advances the world. (Dict reassigned: JSON change tracking.)
    world.config = {**(world.config or {}),
                    "last_close_date": close_stamp()}

    await _fire_scheduled(db, world)
    # Carts still on the clock at the Auction Ring finish (inside their own
    # savepoint) before the day's orders expire.
    from . import ring as ring_svc

    await ring_svc.settle_for_close(db, world)
    # Stage 5: a grand order promised to a caravan and not delivered by tonight
    # is missed (its own savepoint: the Caravan can never stop a close).
    from . import caravan as caravan_svc

    try:
        async with db.begin_nested():
            await caravan_svc.settle_orders_for_close(db, world)
    except Exception:  # noqa: BLE001 - the close must go on
        log.exception("caravan: settling grand orders failed for world %s", world.id)
    # Again after the beats: a beat that failed was rolled back to its
    # savepoint, which expires the players it had touched.
    humans = await locking.lock_world_humans(db, world)   # noqa: F841
    unfilled = await expire_orders(db, world)
    await snapshot_day(db, world, unfilled)
    production = await run_daily_production(db, world)
    # Stage 5: at the final bell every works pays its scrap value (a no-op on
    # every other night; its own savepoint).
    from . import production as production_svc

    try:
        async with db.begin_nested():
            await production_svc.scrap_works(db, world)
    except Exception:  # noqa: BLE001 - the close must go on
        log.exception("production: scrap values failed for world %s", world.id)
    # Stage 5: a consignment rush left open is settled first, so a supplier's
    # crate never sells overnight as if it were the shop's own stock.
    from . import rush as rush_svc

    try:
        async with db.begin_nested():
            await rush_svc.settle_consignments_for_close(db, world)
    except Exception:  # noqa: BLE001 - the close must go on
        log.exception("rush: settling consignment crates failed for world %s", world.id)
    retail = await run_retail_demand(db, world)
    from .shopfront import charge_rent   # balance v3: the fixed cost of a shop
    rent = await charge_rent(db, world)
    if world.current_week >= 1:
        fishery_regen(world)
    await regen_effort(db, world)
    await forecast_svc.resolve_today(db, world)
    await _accrue_loans(db, world)
    await _achievement_sweep(db, world)
    from . import cheers as cheers_svc   # followups: the best window on the Row, paid at the close

    async with db.begin_nested():
        await cheers_svc.settle(db, world)
    # The finale, each in its own savepoint (neither can stop the close): the
    # town project settles and pays its dawn effect now that effort has
    # regenerated, and the Market Wars tally the day now that its forecasts,
    # errands and achievements are in.
    from . import project as project_svc
    from . import tournament as tournament_svc
    from .errands import collect_for_close

    # Numbers round: during the Wars a finished errand scores even if nobody
    # collected it at the Guild Hall (its own savepoint: never stops the close).
    try:
        async with db.begin_nested():
            await collect_for_close(db, world)
    except Exception:  # noqa: BLE001 - the close must go on
        log.exception("errands: close-time collection failed for world %s", world.id)
    await project_svc.close_hook_safe(db, world)
    await tournament_svc.close_hook_safe(db, world)
    moments = await run_detectors(db, world)
    day_stats = await record_day_stats(db, world)
    await _write_market_report(db, world, day_stats)

    report.update({"produced": production["produced"], "retail_sold": retail,
                   "rent_paid": rent["paid"],
                   "moments": len(moments), **day_stats})

    world.world_day += 1
    if (world.config or {}).get("pacing") == "calendar" and world.world_day % T.DAYS_PER_WEEK == 0:
        if world.current_week < 7:
            await advance_week(db, world)

    # The town paper for the day that just closed (never stops the close).
    await build_edition_safe(db, world, report["world_day"], week=closing_week)

    # Tomorrow's NPC flow posts at the open of the new day.
    await refresh_npc_orders(db, world)
    await forecast_svc.open_today(db, world)
    # Numbers round: the Market as the new day opens, the fixed input of the
    # day's one tag recommendation per good (shops.day_tag).
    from .shops import store_day_open

    try:
        async with db.begin_nested():
            await store_day_open(db, world)
    except Exception:  # noqa: BLE001 - the close must go on (day_tag falls back to live)
        log.exception("shops: storing the day's opening Market failed for world %s", world.id)
    await emit(db, world, "daily_close", {"day": report["world_day"]})
    return report


async def _fire_scheduled(db: AsyncSession, world: World) -> None:
    due = (
        await db.scalars(
            select(ScheduledEvent).where(
                ScheduledEvent.world_id == world.id,
                ScheduledEvent.world_day <= world.world_day,
                ~ScheduledEvent.executed,
            ).order_by(ScheduledEvent.world_day)
        )
    ).all()
    for ev in due:
        ev.executed = True
        # One bad beat (an unknown kind, a parameter the handler rejects) must
        # not roll back the whole day, every night, forever: each beat runs in
        # its own savepoint, and a failure is logged and skipped for good.
        try:
            async with db.begin_nested():
                await _fire_one(db, world, ev)
        except GameError as exc:
            log.error("scheduled beat %s (day %s) refused for world %s: %s",
                      ev.kind, ev.world_day, world.id, exc)
            await db.refresh(world)   # the rolled-back savepoint expired it
        except Exception:  # noqa: BLE001 - the day goes on
            log.exception("scheduled beat %s (day %s) failed for world %s",
                          ev.kind, ev.world_day, world.id)
            await db.refresh(world)


async def _fire_one(db: AsyncSession, world: World, ev: ScheduledEvent) -> None:
    params = dict(ev.params or {})
    headline = params.pop("headline", None)
    if ev.kind == "announce":
        db.add(CrierPost(world_id=world.id, world_day=world.world_day, kind="news",
                         title=params.get("title", "News"),
                         body=params.get("body", "")))
    elif ev.kind == "license_auction_open":
        await interventions.execute(db, world, "license_auction", {
            "good": params["good"], "auction_id": params["auction_id"],
            "licenses": params["licenses"],
            "close_day_offset": params.get("close_day_offset", 2),
        }, headline=headline)
    elif ev.kind == "license_auction_close":
        winners = await close_auction(db, world, params["good"],
                                      params["auction_id"], params["licenses"])
        names = ", ".join(w["merchant"] for w in winners) or "no one (no valid bids!)"
        db.add(CrierPost(world_id=world.id, world_day=world.world_day, kind="news",
                         title=f"The {params['good']} licenses are awarded!",
                         body=f"By sealed bid, the Crown licenses: {names}."))
        for w in winners:
            pass
    elif ev.kind == "tournament_start":
        # The Market Wars (services/tournament.py): the schedule, the dealt
        # objectives and the house sizes ride in the event's payload.
        from . import tournament as tournament_svc

        await tournament_svc.start(db, world, headline=headline)
    elif ev.kind == "tournament_end":
        # Only rings the bell: this beat fires before the last day has
        # settled. `tournament_svc.close_hook_safe` (below, in the close)
        # tallies the day, names the champion and hands out the prizes.
        from . import tournament as tournament_svc

        await tournament_svc.mark_end(db, world, headline=headline)
    elif ev.kind == "project_announce":
        from . import project as project_svc

        await project_svc.announce(db, world, params, headline=headline)
    elif ev.kind == "project_deadline":
        from . import project as project_svc

        await project_svc.deadline(db, world)
    elif ev.kind == "project_light":
        from . import project as project_svc

        await project_svc.light(db, world)
    else:
        # interventions catalog kinds (supply_shock, price_ceiling, ...)
        kind = {"repeal_ceiling": "repeal_ceiling"}.get(ev.kind, ev.kind)
        await interventions.execute(db, world, kind, params, headline=headline)


async def _accrue_loans(db: AsyncSession, world: World) -> None:
    loans = (
        await db.scalars(
            select(GuildLoan).where(GuildLoan.world_id == world.id, GuildLoan.outstanding > 0)
        )
    ).all()
    for loan in loans:
        interest = max(1, loan.outstanding * loan.rate_bp_per_day // 10_000)
        loan.outstanding += interest
        # locked and fresh since enter_close (the borrower is a human player)
        player = await db.get(Player, loan.player_id)
        # gentle auto-repay: 20% of coins above a cushion
        cushion = 60
        if player.coins > cushion:
            payment = min(loan.outstanding, (player.coins - cushion) // 5)
            if payment > 0:
                adjust_coins(player, -payment)
                loan.outstanding -= payment


async def _achievement_sweep(db: AsyncSession, world: World) -> None:
    players = (
        await db.scalars(select(Player).where(Player.world_id == world.id, ~Player.is_npc))
    ).all()
    ceilings = (world.market_rules or {}).get("ceilings") or {}
    for p in players:
        total_fish = await db.scalar(
            select(func.coalesce(func.sum(FishingCatch.fish_qty), 0)).where(
                FishingCatch.player_id == p.id)
        )
        if total_fish >= 50:
            await award(db, world, p, "master_angler")
        traded = await db.scalar(
            select(func.count()).select_from(DbTrade).where(
                (DbTrade.buyer_player_id == p.id) | (DbTrade.seller_player_id == p.id))
        )
        if traded:
            await award(db, world, p, "first_trade")
        streak = await db.scalar(
            select(Streak).where(Streak.player_id == p.id, Streak.kind == "puzzle")
        )
        if streak is not None and streak.best >= 7:
            await award(db, world, p, "puzzle_week")
        # Arbitrage Artist: bought below and sold above in the same good today
        buys = (
            await db.execute(
                select(DbTrade.good_id, func.min(DbTrade.price)).where(
                    DbTrade.buyer_player_id == p.id,
                    DbTrade.world_day == world.world_day).group_by(DbTrade.good_id)
            )
        ).all()
        sell_max = dict((
            await db.execute(
                select(DbTrade.good_id, func.max(DbTrade.price)).where(
                    DbTrade.seller_player_id == p.id,
                    DbTrade.world_day == world.world_day).group_by(DbTrade.good_id)
            )
        ).all())
        for good_id, min_buy in buys:
            if good_id in sell_max and sell_max[good_id] > min_buy * 1.2:
                await award(db, world, p, "arbitrage_artist")
        if "bread" in ceilings:
            from .common import get_inventory

            inv = await get_inventory(db, world.id, p.id, "bread")
            if inv.qty > 0:
                await award(db, world, p, "survived_drought")
        from . import honours as honours_svc   # followups: the two honours nothing awarded

        for honour in await honours_svc.sweep_extra(db, world, p):
            await award(db, world, p, honour)


async def _write_market_report(db: AsyncSession, world: World, day_stats: dict) -> None:
    snaps = (
        await db.scalars(
            select(PriceSnapshot).where(PriceSnapshot.world_id == world.id,
                                        PriceSnapshot.world_day == world.world_day)
        )
    ).all()
    lines = []
    movers: list[tuple[str, int, int]] = []
    for s in snaps:
        if s.close is None:
            continue
        prev = await db.scalar(
            select(PriceSnapshot.close).where(
                PriceSnapshot.world_id == world.id, PriceSnapshot.good_id == s.good_id,
                PriceSnapshot.world_day < world.world_day,
                PriceSnapshot.close.is_not(None),
            ).order_by(PriceSnapshot.world_day.desc()).limit(1)
        )
        if prev:
            movers.append((s.good_id, s.close, s.close - prev))
        lines.append(f"{T.GOODS[s.good_id].name}: {s.close} coppers"
                     f" (vol {s.volume})")
    movers.sort(key=lambda m: -abs(m[2]))
    headline = "The markets hold steady."
    if movers and movers[0][2] != 0:
        g, close, delta = movers[0]
        verb = "soars" if delta > 0 else "tumbles"
        headline = f"{T.GOODS[g].name} {verb} to {close}!"

    # Named big movers — the Crier names names (DECISIONS.md #11).
    rows = (
        await db.execute(
            select(DbTrade.good_id, DbTrade.buyer_player_id, func.sum(DbTrade.qty))
            .where(DbTrade.world_id == world.id, DbTrade.world_day == world.world_day)
            .group_by(DbTrade.good_id, DbTrade.buyer_player_id)
        )
    ).all()
    totals: dict[str, int] = {}
    for good_id, _, qty in rows:
        totals[good_id] = totals.get(good_id, 0) + qty
    gossip = []
    for good_id, buyer_id, qty in rows:
        if totals[good_id] >= 12 and qty / totals[good_id] > 0.5:
            buyer = await db.get(Player, buyer_id)
            if not buyer.is_npc:
                gossip.append(f"{buyer.merchant_name} took {qty / totals[good_id]:.0%} of "
                              f"today's {T.GOODS[good_id].name} buying. Interesting.")
    body = "\n".join(lines)
    if gossip:
        body += "\n\nHEARD IN THE SQUARE:\n" + "\n".join(gossip)
    db.add(CrierPost(world_id=world.id, world_day=world.world_day, kind="market_report",
                     title=f"Day {world.world_day} Market Close: {headline}", body=body))
