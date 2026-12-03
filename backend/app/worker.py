"""ARQ worker: per-World scheduled jobs (spec §12.2 tick model).

- daily_market_close: the world heartbeat (close.run_daily_close).
- fast_tick (~5 min): the town's flow ladders refill between closes
  (services/townsfolk.py). Idempotent: a tick credits only the time that has
  passed, so it can never stack a day of orders the way v1's refresh did.

Neither job may lose a world's day or tick to a transient database error.
Both take the world's exclusive gate before any row (services/locking.py),
so they queue behind requests in flight instead of deadlocking with them,
and both retry a failed world with a fresh session and a growing pause. The
close is also scheduled three times a night; the per-date stamp makes the
later runs no-ops for worlds that closed and a retry for any that did not.

Cron wiring runs every active world hourly and closes those whose local
midnight has passed; v1 keeps it simple with world-local day length = real day.
"""
import asyncio
import logging
import os
import sys

from arq import cron
from arq.connections import RedisSettings
from sqlalchemy import select

from .config import get_settings
from .db import make_engine, make_session_factory
from .models import World
from .services import locking, townsfolk
from .services.close import close_stamp, run_daily_close

_factory = None

log = logging.getLogger("agora.worker")

# A world's close or tick is retried on ANY exception, each attempt in a fresh
# session and transaction, pausing RETRY_PAUSE x attempt in between. (Not only
# on deadlock SQLSTATEs: a deadlock that lands inside a savepoint surfaces as
# an unrelated InvalidRequestError. Retrying is safe because an attempt is one
# transaction and the "already closed today" stamp is re-read under the gate.)
CLOSE_ATTEMPTS = 5
TICK_ATTEMPTS = 3
RETRY_PAUSE = 0.25
LIVE = ("onboarding", "active", "tournament")


def _ensure_seeder_importable() -> None:
    """demo_reset seeds via scripts/seed_midcourse.py, which imports tests/bots.py.
    Neither `scripts` nor `tests` is installed as a package (pyproject ships only
    `app*`/`sim*`), so when the worker runs from an installed copy — `arq
    app.worker.WorkerSettings` resolves `app` out of site-packages, NOT the
    source tree — `from scripts…` raises ImportError. That import lived inside a
    caught try, so the nightly demo rotation failed silently in prod for days.

    Put the project root (the dir holding scripts/ AND tests/) on sys.path.
    First candidate is the working directory (the Dockerfile's WORKDIR /srv in
    prod, backend/ under pytest); __file__-relative candidates cover odd cwds."""
    here = os.path.dirname(os.path.abspath(__file__))
    candidates = [os.getcwd(), os.path.dirname(here),
                  os.path.dirname(os.path.dirname(here))]
    for root in candidates:
        if (os.path.isdir(os.path.join(root, "scripts"))
                and os.path.isdir(os.path.join(root, "tests"))):
            if root not in sys.path:
                sys.path.insert(0, root)
            return


def _session_factory():
    global _factory
    if _factory is None:
        _factory = make_session_factory(make_engine())
    return _factory


async def _live_world_ids(factory) -> list:
    """Worlds the scheduled jobs should touch. Demo CANDIDATES are excluded:
    a candidate is mid-seed and belongs to the seeder alone — a fast_tick
    posting NPC orders into it deadlocks against the seeder's row locks
    (both lock player rows during matching), which is exactly how the
    2026-07-06 rotation died."""
    async with factory() as db:
        rows = (
            await db.execute(
                select(World.id, World.config).where(
                    World.state.in_(["onboarding", "active", "tournament"]))
            )
        ).all()
    return [wid for wid, config in rows
            if not (config or {}).get("demo_candidate")]


async def _close_world_once(factory, wid, today: str) -> int | None:
    """One attempt at one world's close, in its own transaction. Returns the
    world day that was closed, or None when there was nothing to do."""
    async with factory() as db:
        # A cheap look first: a world that already closed today (the usual
        # case for the safety-net runs) is left alone, gate and all.
        stamp = await db.scalar(select(World.config).where(World.id == wid))
        if (stamp or {}).get("last_close_date") == today:
            return None
        await db.rollback()
        async with db.begin():
            # Gate first, world row second, always (the reverse order is the
            # deadlock this job used to lose). The row is read only after the
            # gate is ours, so the "closed today" stamp is the committed one.
            await locking.world_gate(db, wid, exclusive=True)
            world = await db.get(World, wid, with_for_update={"key_share": True},
                                 populate_existing=True)
            if world is None or world.state not in LIVE:
                return None
            # Idempotent per real day: an instructor's manual close (or an
            # earlier run of this job) already advanced this world today.
            if (world.config or {}).get("last_close_date") == today:
                return None
            await run_daily_close(db, world)
            closed_day = world.world_day - 1
    return closed_day   # reached only after the transaction committed


async def daily_market_close(ctx: dict) -> int:
    """One transaction per world: a bad world must not roll back everyone
    else's day, and a crash mid-run must not lose completed closes. Returns
    the number of worlds whose close COMMITTED in this run."""
    factory = _session_factory()
    today = close_stamp()     # the UTC date: the same for tonight's three runs
    closed = 0
    for wid in await _live_world_ids(factory):
        closed_day = None
        for attempt in range(1, CLOSE_ATTEMPTS + 1):
            try:
                closed_day = await _close_world_once(factory, wid, today)
                break
            except Exception:  # noqa: BLE001 - isolate and retry per world
                if attempt == CLOSE_ATTEMPTS:
                    log.exception(
                        "DAILY CLOSE FAILED for world %s after %d attempts: the "
                        "world has NOT advanced; the next scheduled run tonight "
                        "retries it", wid, attempt)
                else:
                    log.warning("daily close attempt %d/%d failed for world %s; "
                                "retrying", attempt, CLOSE_ATTEMPTS, wid, exc_info=True)
                    await asyncio.sleep(RETRY_PAUSE * attempt)
        if closed_day is None:
            continue
        closed += 1
        # The Crier's lead gets its polish outside the close transaction
        # (its own session; no key, no budget or an error keeps the template).
        try:
            from .services import crier as crier_svc

            await crier_svc.polish_in_background(wid, closed_day)
        except Exception:  # noqa: BLE001 - the paper never fails the worker
            log.exception("crier polish failed for world %s", wid)
    return closed


async def email_sweep(ctx: dict) -> int:
    """Send due instructor digests (stamped by advance_week). Build + send
    happen outside the close transaction; the sweep is idempotent."""
    from .services.digest import process_due_digests

    return await process_due_digests(_session_factory())


async def demo_reset(ctx: dict, force: bool = False) -> int:
    """Nightly demo rotation, blue-green: seed a fresh mid-course world as an
    unflagged CANDIDATE first, and only after the seed fully succeeds flip the
    is_demo flag to it (one short transaction) while retiring the old world.
    A seed that dies mid-run therefore never touches the live demo — the old
    world keeps serving, and the next scheduled run retries.

    Requires tests/ + scripts/ in the image (see Dockerfile). No-op unless
    the demo is enabled here. `force=True` (manual runs) skips the freshness
    guard."""
    import logging
    import time
    from datetime import datetime, timedelta, timezone

    log = logging.getLogger("agora.worker")
    settings = get_settings()
    if settings.env not in ("dev", "test") and not settings.demo_enabled:
        return 0
    factory = _session_factory()
    now = datetime.now(timezone.utc)

    def aware(dt):  # sqlite hands back naive datetimes; treat them as UTC
        return dt if dt is None or dt.tzinfo else dt.replace(tzinfo=timezone.utc)

    async with factory() as db:
        worlds = (await db.scalars(select(World))).all()
        flagged = [w.id for w in worlds if (w.config or {}).get("is_demo")]
        # Guard keys on the LIVE demo world's age: a fresh one means we
        # already rotated today; a failed seed never advances the clock, so
        # the next scheduled run naturally becomes the retry.
        fresh_cutoff = now - timedelta(hours=20)
        if not force and any(
                w.created_at and aware(w.created_at) >= fresh_cutoff
                for w in worlds if w.id in flagged):
            return 0

    try:
        _ensure_seeder_importable()
        from scripts.seed_midcourse import main as seed_main

        new_id = await seed_main(25, f"demo{time.strftime('%m%d%H%M%S')}",
                                 demo=False, candidate=True)
    except Exception:  # noqa: BLE001
        log.exception("demo seed failed — keeping the current demo world live")
        return 0

    # The switchover: short, atomic, and only reachable on a complete seed.
    async with factory() as db:
        async with db.begin():
            worlds = (await db.scalars(select(World))).all()
            for w in worlds:
                config = w.config or {}
                if w.id == new_id:
                    w.config = {**config, "is_demo": True,
                                "demo_candidate": False}
                elif config.get("is_demo"):
                    w.config = {**config, "is_demo": False}
                    w.state = "epilogue"  # retire: stops close/tick attention
                elif (config.get("demo_candidate")
                      and w.created_at
                      and aware(w.created_at) < now - timedelta(hours=2)):
                    # Leftovers from failed seeds: quietly retire. A healthy
                    # candidate lives for minutes, so 2h is generous.
                    w.state = "epilogue"
    log.info("demo rotation complete: world %s is live", new_id)
    return 1


async def fast_tick(ctx: dict) -> int:
    """Tick every live world's market. Goes through the same rate-limited
    `pulse` the API uses (one ticker at a time, under the world's exclusive
    gate), so a worker tick and a student's pulse landing together cannot
    both advance the town. A failed world is retried; a busy one simply
    reports ticked=False and the next run (or the next pulse) moves it.
    Returns worlds ticked."""
    factory = _session_factory()
    ticked = 0
    for wid in await _live_world_ids(factory):
        for attempt in range(1, TICK_ATTEMPTS + 1):
            try:
                async with factory() as db:
                    async with db.begin():
                        world = await db.get(World, wid)
                        out = (await townsfolk.pulse(db, world)
                               if world is not None else {"ticked": False})
                ticked += 1 if out["ticked"] else 0
                break
            except Exception:  # noqa: BLE001
                if attempt == TICK_ATTEMPTS:
                    log.exception("fast tick failed for world %s after %d attempts",
                                  wid, attempt)
                else:
                    await asyncio.sleep(RETRY_PAUSE * attempt)
    return ticked


class WorkerSettings:
    functions = [daily_market_close, fast_tick, email_sweep, demo_reset]
    cron_jobs = [
        cron(daily_market_close, hour={4}, minute={59}),  # 11:59pm ET ~= 04:59 UTC
        # Safety nets on the same UTC date (and before demo_reset): no-ops for
        # worlds that closed at 04:59, a retry for any world that did not.
        # (Off the email sweep's minutes, which lock the world row.)
        cron(daily_market_close, hour={5}, minute={4}),
        cron(daily_market_close, hour={5}, minute={14}),
        cron(fast_tick, minute=set(range(0, 60, 5))),
        # Every 10 min: digests land within minutes of a week boundary,
        # whether the close cron or a manual advance crossed it.
        cron(email_sweep, minute={9, 19, 29, 39, 49, 59}),
        # After the nightly closes: seed a fresh demo world and flip to it.
        # Scheduled twice — the freshness guard makes the second run a no-op
        # when the first succeeded, and an automatic retry when it didn't.
        cron(demo_reset, hour={5}, minute={30}),
        cron(demo_reset, hour={6}, minute={45}),
    ]
    job_timeout = 900  # the demo reseed simulates 25 days; give it room
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
