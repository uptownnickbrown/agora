"""Opt-in Postgres concurrency suite: the races SQLite cannot show.

SQLite has one writer and ignores FOR UPDATE, so the main suite can only
prove the "re-read what you lock" half of the locking design. This module
proves the rest against a real Postgres, through the real ASGI app with
real concurrent requests (no held transactions except where a test says so):

  two students on one resting order ....... test_two_students_one_resting_order
  a seller editing a stall being bought ... test_seller_edits_a_stall_while_buyers_lift_it
  orders vs the tick (finding 7) .......... test_orders_and_a_pulse_storm_never_deadlock
  a herd of pulses (finding 4) ............ test_pulse_herd_ticks_once_and_pays_each_stall_once
  a pulse vs a busy student (finding 4) ... test_pulse_never_waits_on_a_busy_student
  a pulse vs a held world row (7, 17) ..... test_pulse_skips_while_the_world_row_is_held
  close vs fills (finding 2) .............. test_close_vs_fills_mints_nothing
  close vs cancels (finding 9) ............ test_close_vs_cancels_refunds_once
  close vs effort and coins (finding 15) .. test_close_under_load_keeps_effort_and_coins
  the worker's close, once (3, 17) ........ test_worker_close_under_load_completes_exactly_once
  /state bonus vs a POST (6, 12) .......... test_state_bonus_does_not_overwrite_a_concurrent_debit
  /state bonus paid once (6, 12) .......... test_state_bonus_is_paid_once_across_tabs
  ceiling sweep vs orders (10, 13) ........ test_price_ceiling_sweep_vs_student_orders
  stimulus vs orders (13) ................. test_stimulus_vs_student_orders
  a whole busy class, ledger to the copper  test_a_busy_class_balances_to_the_copper
  how long a tick holds the gate .......... test_tick_duration_in_a_thirty_student_world

HOW TO RUN. Skipped unless AGORA_TEST_PG_URL names a Postgres SERVER the
suite may create databases on (it creates and drops `agora_pgtest_<hex>` per
test and touches nothing else):

    docker run -d --rm --name agora-pgtest -e POSTGRES_PASSWORD=pw \\
        -p 55481:5432 postgres:16 -c max_connections=200
    cd backend
    AGORA_TEST_PG_URL=postgresql+asyncpg://postgres:pw@127.0.0.1:55481/postgres \\
        .venv/bin/python -m pytest tests/pg -q -s
    docker rm -f agora-pgtest

(`-s` shows the tick timings. The suite takes about a minute.)

Every test asserts the same three things in its own setting: no request
fails with a 500 (a deadlock or serialization error), nothing is minted or
destroyed (coins + escrow, goods + escrow), and the thing that must happen
exactly once (a tick, a close, a refund, a bonus) happens exactly once.
"""
from __future__ import annotations

import asyncio
import statistics
import time
import uuid

import pytest
from sqlalchemy import select

from app import models as M
from app import template as T
from app import worker
from app.services import locking, townsfolk
from tests.pg.arena import Arena, together

pytestmark = pytest.mark.anyio


def codes(responses) -> list[int]:
    return [r.status_code for r in responses]


async def _until(done, timeout: float = 60.0) -> None:
    """Keep the load running until `done()` (the test's own floor on how much
    traffic it must have seen), so a busy machine makes the test longer
    instead of failing its "was there enough load?" guard. The guard itself
    is still asserted by the caller."""
    deadline = time.monotonic() + timeout
    while not done() and time.monotonic() < deadline:
        await asyncio.sleep(0.05)


def no_500s(responses, where: str) -> None:
    bad = [(r.status_code, r.text[:200]) for r in responses if r.status_code >= 500]
    assert not bad, f"{where}: server errors {bad[:3]} ({len(bad)} of {len(responses)})"


# -- the book ------------------------------------------------------------------------

async def test_two_students_one_resting_order(arena: Arena):
    """Six market buys land on one five-unit stall at the same instant: five
    units change hands, once."""
    a = await arena.open_world(7)
    seller, buyers = a.students[0], a.students[1:]
    await a.grant(seller, goods={"grain": 200})
    for b in buyers:
        await a.grant(b, coins=1000)
    before = await a.ledger()
    for _ in range(6):
        r = await a.order(seller, "grain", "sell", 5, 10)
        assert r.status_code == 200 and r.json()["status"] == "open", r.text
        oid = r.json()["order_id"]
        res = await together(*[a.order(b, "grain", "buy", 5, None) for b in buyers])
        no_500s(res, "market buys")
        assert sum(r.json()["filled_qty"] for r in res) == 5
        async with a.factory() as db:
            row = await db.get(M.DbOrder, uuid.UUID(oid))
            assert (row.status, row.remaining) == ("filled", 0)
    after = await a.ledger()
    assert after["coins"] == before["coins"] and after["goods"] == before["goods"]
    assert (await a.player(seller)).coins == 200 + 6 * 50


async def test_seller_edits_a_stall_while_buyers_lift_it(arena: Arena):
    """The student-vs-student cycle: a seller cancels and re-posts a stall
    (own player row, then the order row) while buyers are filling it (the
    order row, then the seller's player row). Under the exclusive gate these
    serialize; before, Postgres aborted one of them as a deadlock."""
    a = await arena.open_world(7)
    seller, buyers = a.students[0], a.students[1:]
    await a.grant(seller, goods={"grain": 500})
    for b in buyers:
        await a.grant(b, coins=5000)
    before = await a.ledger()
    for _ in range(8):
        r = await a.order(seller, "grain", "sell", 6, 10)
        oid = r.json()["order_id"]
        res = await together(
            a.delete(seller, f"orders/{oid}"),
            a.order(seller, "grain", "sell", 3, 12),
            *[a.order(b, "grain", "buy", 2, None) for b in buyers],
            jitter=0.01)
        no_500s(res, "stall edit vs buys")
        assert res[0].status_code in (200, 400)      # cancelled, or already sold out
    after = await a.ledger()
    assert after["coins"] == before["coins"] and after["goods"] == before["goods"]
    assert after["ghosts"] == 0


# -- the tick ------------------------------------------------------------------------

async def test_orders_and_a_pulse_storm_never_deadlock(arena: Arena):
    """Finding 7: 'everyone place your order now' as the minute tick comes
    due. Thirty orders in one good, thirty gathers and thirty pulses at once:
    nobody gets a 500 and the world ticks exactly once."""
    a = await arena.open_world(30, quiet=False)
    for s in a.students:
        await a.grant(s, coins=5000, effort=40)
    for round_ in range(4):
        await a.tick_due()
        started = time.perf_counter()
        orders = [a.order(s, "grain", "buy", 2, 30) for s in a.students]
        gathers = [a.post(s, "gather", {"good_id": s["aptitude"], "effort": 1})
                   for s in a.students]
        pulses = [a.post(s, "market/pulse") for s in a.students]
        res = await together(*orders, *gathers, *pulses, jitter=0.02)
        wall = time.perf_counter() - started
        no_500s(res, f"round {round_}")
        assert all(c == 200 for c in codes(res)), codes(res)
        ticked = [r.json()["ticked"] for r in res[60:]]
        assert ticked.count(True) == 1, f"round {round_}: {ticked.count(True)} ticks"
        assert wall < 6.0, f"round {round_} took {wall:.2f}s"


async def test_pulse_herd_ticks_once_and_pays_each_stall_once(arena: Arena):
    """Finding 4: every student has a stall the townsfolk are bidding up to
    and all their market screens pulse together. One tick per round, no 500s,
    and each seller is paid exactly what the tape says they sold."""
    a = await arena.open_world(12, quiet=False)
    lane = (await a.get(a.students[0], "markets/bread/lane")).json()
    price = lane["best_buy"] + 2
    assert price < lane["best_sell"]
    for s in a.students:
        await a.grant(s, goods={"bread": 6})
        r = await a.order(s, "bread", "sell", 2, price, ttl_days=2)
        assert r.status_code == 200 and r.json()["status"] == "open", r.text   # it rests
    paid_by_ticks = 0
    for round_ in range(8):
        coins0 = {s["player_id"]: (await a.player(s)).coins for s in a.students}
        async with a.factory() as db:
            seen = set((await db.scalars(select(M.DbTrade.id).where(
                M.DbTrade.world_id == a.world_id))).all())
        await a.tick_due(ago=6 * 3600)
        started = time.perf_counter()
        res = await together(*[a.post(s, "market/pulse") for s in a.students])
        wall = time.perf_counter() - started
        no_500s(res, f"herd round {round_}")
        assert [r.json()["ticked"] for r in res].count(True) == 1
        assert wall < 3.0, f"herd round {round_} took {wall:.2f}s"
        async with a.factory() as db:
            new = [t for t in (await db.scalars(select(M.DbTrade).where(
                M.DbTrade.world_id == a.world_id))).all() if t.id not in seen]
        for s in a.students:
            sold = sum(t.price * t.qty for t in new
                       if str(t.seller_player_id) == s["player_id"])
            paid_by_ticks += sold
            assert (await a.player(s)).coins == coins0[s["player_id"]] + sold
    assert paid_by_ticks > 0, "the ticks never bought from a student's stall"


async def test_pulse_never_waits_on_a_busy_student(arena: Arena, monkeypatch):
    """Finding 4, the held-row case: a student's request is in flight (the
    shared gate and their player row are held) when a pulse comes due that
    would pay that student. The pulse answers promptly with ticked=False and
    leaves the stamp alone; the next pulse after the request ends ticks."""
    monkeypatch.setattr(townsfolk, "PULSE_GATE_WAIT_MS", 300)
    a = await arena.open_world(3, quiet=False)
    busy, other = a.students[0], a.students[1]
    lane = (await a.get(busy, "markets/bread/lane")).json()
    await a.grant(busy, goods={"bread": 3})
    r = await a.order(busy, "bread", "sell", 3, lane["best_buy"] + 1, ttl_days=2)
    assert r.status_code == 200 and r.json()["status"] == "open", r.text
    await a.tick_due()
    stamp0 = (await a.world()).config["market_tick"]["at"]
    async with a.factory() as held:
        await held.begin()
        world = await held.get(M.World, a.world_id)
        await locking.world_gate(held, world.id)                 # a request in flight
        await locking.lock_player(held, uuid.UUID(busy["player_id"]))
        started = time.perf_counter()
        r = await a.post(other, "market/pulse")
        waited = time.perf_counter() - started
        assert r.status_code == 200, r.text
        assert r.json() == {"ticked": False, "next_in": townsfolk.PULSE_BUSY_SECONDS}
        assert waited < 1.5, f"the pulse waited {waited:.2f}s on a busy student"
        assert (await a.world()).config["market_tick"]["at"] == stamp0
        await held.rollback()
    r = await a.post(other, "market/pulse")
    assert r.status_code == 200 and r.json()["ticked"] is True, r.text


async def test_pulse_skips_while_the_world_row_is_held(arena: Arena):
    """The digest sweep holds the world row (FOR NO KEY UPDATE) while it
    sends an email, and takes no gate. A pulse that came due must not sit on
    the exclusive gate waiting for it (the whole class would queue behind):
    it skips, and a student's request meanwhile goes straight through."""
    a = await arena.open_world(2, quiet=False)
    s = a.students[0]
    await a.grant(s, coins=1000)
    await a.tick_due()
    async with a.factory() as sweep:
        await sweep.begin()
        await sweep.get(M.World, a.world_id, with_for_update={"key_share": True})
        started = time.perf_counter()
        r = await a.post(s, "market/pulse")
        assert r.status_code == 200, r.text
        assert r.json() == {"ticked": False, "next_in": townsfolk.PULSE_BUSY_SECONDS}
        r = await a.post(s, "gather", {"good_id": s["aptitude"], "effort": 1})
        assert r.status_code == 200, r.text
        assert time.perf_counter() - started < 1.0
        await sweep.rollback()
    r = await a.post(s, "market/pulse")
    assert r.status_code == 200 and r.json()["ticked"] is True, r.text


# -- the close -----------------------------------------------------------------------

async def test_close_vs_fills_mints_nothing(arena: Arena):
    """Finding 2: stalls due to expire today are being bought as the
    instructor closes the day. Each unit is either sold or returned."""
    a = await arena.open_world(16)
    sellers, buyers = a.students[:8], a.students[8:]
    for b in buyers:
        await a.grant(b, coins=5000)
    for trial in range(6):
        for s in sellers:
            await a.grant(s, goods={"grain": 5})
            r = await a.order(s, "grain", "sell", 5, 10)
            assert r.status_code == 200 and r.json()["status"] == "open", r.text
        before = await a.ledger()
        res = await together(
            a.post_instructor("close-day"),
            *[a.order(b, "grain", "buy", 5, None) for b in buyers], jitter=0.03)
        no_500s(res, f"trial {trial}")
        assert res[0].status_code == 200, res[0].text
        after = await a.ledger()
        assert after["goods"] == before["goods"], f"trial {trial}: grain minted"
        assert after["coins"] == before["coins"], f"trial {trial}: coins minted"
        assert after["ghosts"] == 0, "an order was expired after it had been filled"


async def test_close_vs_cancels_refunds_once(arena: Arena):
    """Finding 9: a student cancels a dozen bids around the close. Every
    escrow comes back exactly once, and the close itself succeeds."""
    a = await arena.open_world(2)
    s = a.students[0]
    await a.grant(s, coins=100_000)
    for trial in range(6):
        ids = []
        for i in range(12):
            r = await a.order(s, "grain", "buy", 100, 10 - i % 3)
            assert r.status_code == 200 and r.json()["status"] == "open", r.text
            ids.append(r.json()["order_id"])
        res = await together(a.post_instructor("close-day"),
                             *[a.delete(s, f"orders/{oid}") for oid in ids], jitter=0.03)
        no_500s(res, f"trial {trial}")
        assert res[0].status_code == 200, res[0].text
        assert all(c in (200, 400) for c in codes(res[1:]))
        assert (await a.player(s)).coins == 100_000, f"trial {trial}"
        assert (await a.ledger())["coins"] == 100_000 + 200   # + the other student


async def test_close_under_load_keeps_effort_and_coins(arena: Arena):
    """Finding 15: gathers and escrowing bids commit while the close is
    regenerating effort and paying overnight shop sales. Effort spent stays
    spent; an escrow debit is not written back."""
    a = await arena.open_world(12)
    for s in a.students:
        await a.grant(s, goods={"grain": 30})
        r = await a.post(s, "shop", {"good_id": "grain", "price": 8, "qty": 10})
        assert r.status_code == 200, r.text
    hero = a.students[0]
    for trial in range(5):
        for s in a.students:
            await a.grant(s, effort=10)
        coins0 = (await a.player(hero)).coins
        sales0 = {e.id for e in await a.events("shop_sale", hero)}
        rents0 = {e.id for e in await a.events("rent_paid", hero)}

        async def gather_loop(s):
            out = []
            for _ in range(6):
                out.append(await a.post(s, "gather", {"good_id": s["aptitude"], "effort": 1}))
            return out

        async def bid_loop():
            out = []
            for _ in range(8):
                out.append(await a.order(hero, "wood", "buy", 1, 5))
            return out

        close, bids, *gathers = await together(
            a.post_instructor("close-day"), bid_loop(),
            *[gather_loop(s) for s in a.students[1:]], jitter=0.02)
        assert close.status_code == 200, close.text
        no_500s(bids + [r for g in gathers for r in g], f"trial {trial}")
        for s, rs in zip(a.students[1:], gathers):
            spent = sum(1 for r in rs if r.status_code == 200)
            assert (await a.player(s)).effort == 10 - spent + T.BALANCE["effort_per_day"]
        # cancel whatever is still resting: the hero is back to start + the till
        for r in bids:
            oid = r.json().get("order_id") if r.status_code == 200 else None
            if oid:
                await a.delete(hero, f"orders/{oid}")
        till = sum(e.payload["qty"] * e.payload["price"]
                   for e in await a.events("shop_sale", hero) if e.id not in sales0)
        # balance v3: an open shop pays the night's rent at the close
        rent = sum(e.payload["coins"]
                   for e in await a.events("rent_paid", hero) if e.id not in rents0)
        assert (await a.player(hero)).coins == coins0 + till - rent, f"trial {trial}"


async def test_worker_close_under_load_completes_exactly_once(arena: Arena):
    """Findings 3 and 17: the nightly job runs while students gather, trade
    and pulse, and it is started three times over (the safety-net crons).
    The world advances exactly one day, nobody gets a 500, and the ledger
    balances."""
    a = await arena.open_world(12, quiet=False)
    for s in a.students:
        await a.grant(s, coins=2000, effort=40, goods={"grain": 60})
    for night in range(3):
        day0 = (await a.world()).world_day
        async with a.factory() as db, db.begin():      # a new night: not closed today
            w = await db.get(M.World, a.world_id)
            w.config = {k: v for k, v in (w.config or {}).items() if k != "last_close_date"}
        for s in a.students:
            await a.grant(s, effort=20)
        await a.tick_due()
        stop = asyncio.Event()
        responses: list = []

        async def student(s, i):
            n = 0
            while not stop.is_set():
                n += 1
                kind = (i + n) % 4
                if kind == 0:
                    r = await a.post(s, "gather", {"good_id": s["aptitude"], "effort": 1})
                elif kind == 1:
                    r = await a.order(s, "grain", "sell", 1, 2 + n % 5, ttl_days=1)
                elif kind == 2:
                    r = await a.order(s, "grain", "buy", 1, 40)
                else:
                    r = await a.post(s, "market/pulse")
                responses.append(r)
                await asyncio.sleep(0.005)

        tasks = [asyncio.create_task(student(s, i)) for i, s in enumerate(a.students)]
        await asyncio.sleep(0.15)
        closed = await asyncio.gather(worker.daily_market_close({}),
                                      worker.daily_market_close({}),
                                      worker.daily_market_close({}))
        await asyncio.sleep(0.15)
        await _until(lambda: len(responses) > 50)      # a slow machine gets longer, not a pass
        stop.set()
        await asyncio.gather(*tasks)
        no_500s(responses, f"night {night}")
        assert sum(closed) == 1, f"night {night}: closes reported {closed}"
        assert (await a.world()).world_day == day0 + 1
        assert (await a.ledger())["ghosts"] == 0
        assert len(responses) > 50
    # A fourth run on the same date is a no-op.
    assert await worker.daily_market_close({}) == 0


# -- GET /state's bonus --------------------------------------------------------------

async def _to_streak_day(a: Arena, student: dict) -> None:
    """Visit today, then close the day: the next /state pays a streak bonus."""
    r = await a.get(student, "state")
    assert r.status_code == 200, r.text
    r = await a.post_instructor("close-day")
    assert r.status_code == 200, r.text


async def test_state_bonus_does_not_overwrite_a_concurrent_debit(arena: Arena):
    """Findings 6 and 12: the first /state of a day races a bid that escrows
    the whole purse. After cancelling the bid the student has exactly the
    bonus more than before, every day."""
    a = await arena.open_world(2)
    s = a.students[0]
    await a.get(s, "state")
    for day in range(6):
        await _to_streak_day(a, s)
        start = (await a.player(s)).coins
        bid, state = await together(
            a.order(s, "grain", "buy", start - 1, 1, ttl_days=2), a.get(s, "state"),
            jitter=0.004)
        assert bid.status_code == 200 and state.status_code == 200, (bid.text, state.text)
        bonus = (state.json().get("daily_bonus") or {}).get("coins", 0)
        assert bonus > 0, f"day {day}: the first /state of the day reports the bonus"
        r = await a.delete(s, f"orders/{bid.json()['order_id']}")
        assert r.status_code == 200, r.text
        assert (await a.player(s)).coins == start + bonus, f"day {day}"


async def test_state_bonus_is_paid_once_across_tabs(arena: Arena):
    """Six tabs poll /state as the day turns: one bonus, one event."""
    a = await arena.open_world(2)
    s = a.students[0]
    await _to_streak_day(a, s)
    start = (await a.player(s)).coins
    res = await together(*[a.get(s, "state") for _ in range(6)])
    no_500s(res, "six tabs")
    grants = [r.json()["daily_bonus"] for r in res if r.json().get("daily_bonus")]
    assert len(grants) == 1, grants
    assert (await a.player(s)).coins == start + grants[0]["coins"]
    assert len(await a.events("daily_bonus", s)) == 1


# -- interventions -------------------------------------------------------------------

async def test_price_ceiling_sweep_vs_student_orders(arena: Arena):
    """Findings 10 and 13: a ceiling is decreed while the students whose bids
    it re-chalks are placing other orders, in another good and in the same
    one. Nothing is minted and nobody deadlocks."""
    a = await arena.open_world(4)
    for trial in range(10):
        for s in a.students:
            await a.grant(s, coins=5000)
            r = await a.order(s, "grain", "buy", 100, 6, ttl_days=2)
            assert r.status_code == 200, r.text
        before = await a.ledger()
        other_good = [a.order(s, "wood", "buy", 2000, 2, ttl_days=2) for s in a.students[:2]]
        same_good = [a.order(s, "grain", "buy", 50, 5, ttl_days=2) for s in a.students[2:]]
        res = await together(
            a.post_instructor("interventions", {"kind": "price_ceiling",
                                                "params": {"good": "grain", "price": 4}}),
            *other_good, *same_good, jitter=0.01)
        no_500s(res, f"trial {trial}")
        assert all(c == 200 for c in codes(res)), codes(res)
        assert (await a.ledger())["coins"] == before["coins"], f"trial {trial}"
        r = await a.post_instructor("interventions", {"kind": "repeal_ceiling",
                                                      "params": {"good": "grain"}})
        assert r.status_code == 200, r.text
        async with a.factory() as db, db.begin():      # clear the book for the next trial
            for row in (await db.scalars(select(M.DbOrder).where(
                    M.DbOrder.world_id == a.world_id, M.DbOrder.status == "open"))).all():
                row.status = "cancelled"


async def test_stimulus_vs_student_orders(arena: Arena):
    """Finding 13: a stimulus lands while every student is escrowing a bid."""
    a = await arena.open_world(8)
    for trial in range(8):
        for s in a.students:
            await a.grant(s, coins=1000)
        async with a.factory() as db, db.begin():
            for row in (await db.scalars(select(M.DbOrder).where(
                    M.DbOrder.world_id == a.world_id, M.DbOrder.status == "open"))).all():
                row.status = "cancelled"
        before = await a.ledger()
        res = await together(
            a.post_instructor("interventions", {"kind": "stimulus", "params": {"amount": 50}}),
            *[a.order(s, "grain", "buy", 100, 5, ttl_days=2) for s in a.students],
            jitter=0.01)
        no_500s(res, f"trial {trial}")
        assert all(c == 200 for c in codes(res)), codes(res)
        assert (await a.ledger())["coins"] == before["coins"] + 50 * len(a.students)


# -- everything at once --------------------------------------------------------------

async def test_a_busy_class_balances_to_the_copper(arena: Arena):
    """Thirty students do everything at once for several seconds (orders both
    ways in three goods, cancels, gathers, shelves, Shop Row purchases,
    pulses, /state polls) while the instructor fires interventions and closes
    days and the worker's close and fast tick run alongside. No request fails
    with a 500, and at the end every copper the class gained is accounted
    for: net trade with the town, stimulus, overnight shop sales and login
    bonuses."""
    import random

    a = await arena.open_world(30, quiet=False)
    rng = random.Random(11)
    goods = ["grain", "wood", "wool"]
    for s in a.students:
        await a.grant(s, coins=3000, effort=40, goods={g: 40 for g in goods})
        r = await a.post(s, "shop", {"good_id": "wool", "price": 9, "qty": 5})
        assert r.status_code == 200, r.text
    start = await a.ledger("wood")
    stop = asyncio.Event()
    responses: list = []
    open_orders: dict[str, list[str]] = {s["player_id"]: [] for s in a.students}

    async def student(s, seed):
        r_ = random.Random(seed)
        mine = open_orders[s["player_id"]]
        while not stop.is_set():
            roll = r_.random()
            g = r_.choice(goods)
            anchor = T.GOODS[g].anchor
            if roll < 0.30:
                r = await a.order(s, g, r_.choice(["buy", "sell"]), r_.randint(1, 4),
                                  max(1, anchor + r_.randint(-3, 3)), ttl_days=r_.choice([1, 2]))
                if r.status_code == 200 and r.json().get("order_id"):
                    mine.append(r.json()["order_id"])
            elif roll < 0.40:
                r = await a.order(s, g, r_.choice(["buy", "sell"]), r_.randint(1, 3), None)
            elif roll < 0.52 and mine:
                r = await a.delete(s, f"orders/{mine.pop(r_.randrange(len(mine)))}")
            elif roll < 0.64:
                r = await a.post(s, "gather", {"good_id": "wood", "effort": 1})
            elif roll < 0.72:
                other = r_.choice(a.students)
                r = await a.post(s, f"shops/{other['player_id']}/buy",
                                 {"good_id": "wool", "qty": 1})
            elif roll < 0.86:
                r = await a.post(s, "market/pulse")
            else:
                r = await a.get(s, "state")
            responses.append(r)
            await asyncio.sleep(r_.uniform(0, 0.01))

    stimulus = 0
    worker_closes = 0

    async def instructor():
        nonlocal stimulus
        n = 0
        while not stop.is_set():
            n += 1
            if n % 4 == 1:
                r = await a.post_instructor("interventions", {
                    "kind": "stimulus", "params": {"amount": 3}})
                stimulus += 3 * len(a.students) if r.status_code == 200 else 0
            elif n % 4 == 2:
                r = await a.post_instructor("interventions", {
                    "kind": "price_ceiling", "params": {"good": "grain", "price": 7}})
            elif n % 4 == 3:
                r = await a.post_instructor("interventions", {
                    "kind": "repeal_ceiling", "params": {"good": "grain"}})
            else:
                r = await a.post_instructor("close-day")
            responses.append(r)
            await asyncio.sleep(0.15)

    async def crons():
        nonlocal worker_closes
        while not stop.is_set():
            await a.tick_due()
            await worker.fast_tick({})
            async with a.factory() as db, db.begin():     # let the nightly job be due again
                w = await db.get(M.World, a.world_id, with_for_update={"key_share": True})
                w.config = {k: v for k, v in (w.config or {}).items()
                            if k != "last_close_date"}
            worker_closes += await worker.daily_market_close({})
            await asyncio.sleep(0.4)

    tasks = [asyncio.create_task(student(s, rng.random())) for s in a.students]
    tasks += [asyncio.create_task(instructor()), asyncio.create_task(crons())]
    await asyncio.sleep(8.0)
    await _until(lambda: len(responses) > 500 and worker_closes >= 1)
    stop.set()
    await asyncio.gather(*tasks)

    no_500s(responses, "busy class")
    assert len(responses) > 500 and worker_closes >= 1
    end = await a.ledger("wood")
    till = sum(e.payload["qty"] * e.payload["price"]
               for e in await a.events("shop_sale") if e.payload.get("via") == "overnight")
    bonus = sum(e.payload["coins"] for e in await a.events("daily_bonus"))
    rent = sum(e.payload["coins"] for e in await a.events("rent_paid"))   # balance v3 sink
    assert end["coins"] - start["coins"] == (
        (end["town_coins"] - start["town_coins"]) + stimulus + till + bonus - rent)
    gathered = sum(e.payload["qty"] for e in await a.events("gathered"))
    assert end["goods"] - start["goods"] == gathered + end["town_goods"] - start["town_goods"]
    assert end["ghosts"] == 0


# -- how long the tick holds the gate ------------------------------------------------

async def test_tick_duration_in_a_thirty_student_world(arena: Arena, capsys):
    """The tick is exclusive, so its duration is the class's stall once a
    minute. A thirty-student world with a lived-in book (every student has
    stalls and bids in several goods, the town's ladders are up) must tick
    well inside a second; the figure is printed with -s."""
    a = await arena.open_world(30, quiet=False)
    goods = ["grain", "wood", "wool"]
    for i, s in enumerate(a.students):
        await a.grant(s, coins=5000, goods={g: 60 for g in goods})
        for k, g in enumerate(goods):
            anchor = T.GOODS[g].anchor
            await a.order(s, g, "sell", 5, anchor + 3 + (i + k) % 6, ttl_days=2)
            await a.order(s, g, "sell", 3, max(1, anchor - 2 - (i + k) % 3), ttl_days=2)
            await a.order(s, g, "buy", 4, max(1, anchor - 4 - (i + k) % 4), ttl_days=2)
    timings = []
    for _ in range(12):
        await a.tick_due(ago=600)
        started = time.perf_counter()
        r = await a.post(a.students[0], "market/pulse")
        timings.append((time.perf_counter() - started) * 1000)
        assert r.status_code == 200 and r.json()["ticked"] is True, r.text
    async with a.factory() as db:
        open_orders = len((await db.scalars(select(M.DbOrder.id).where(
            M.DbOrder.world_id == a.world_id, M.DbOrder.status == "open"))).all())
    with capsys.disabled():
        print(f"\n[tick] 30 students, {open_orders} open orders: "
              f"median {statistics.median(timings):.0f} ms, max {max(timings):.0f} ms "
              f"(whole pulse request, exclusive gate held for less)")
    assert statistics.median(timings) < 1000
