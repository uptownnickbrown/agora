"""Opt-in Postgres checks for the residuals the verifier's pass closed (same
harness and the same AGORA_TEST_PG_URL switch as test_concurrency.py; see its
docstring to run). The SQLite halves are in tests/test_hardening_verify.py.

  a class fishing at once draws the harbour down exactly .. test_a_class_fishing_at_once_*
  a double-clicked close closes one day ................... test_a_double_clicked_close_*
  a manual brief sent across the nightly close keeps the
    close stamp (no second close from the safety net) ..... test_a_manual_brief_sent_across_*
"""
from __future__ import annotations

import asyncio

import pytest
from sqlalchemy import func, select

from app import models as M
from app import worker
from app.services import email as email_svc
from app.services import fun as fun_svc
from tests.pg.arena import Arena, together
from tests.pg.test_concurrency import codes, no_500s

pytestmark = pytest.mark.anyio


async def test_a_class_fishing_at_once_draws_the_harbour_down_exactly(arena: Arena, monkeypatch):
    """Casts hold only the shared gate, so many run at once and they all move
    one number on the world row. Every fish landed (and none other) leaves
    the stock, cast after cast, with pulses and a close in the mix."""
    a = await arena.open_world(20)
    monkeypatch.setattr(fun_svc, "hit_chance", lambda water, ratio: 1.0)
    monkeypatch.setattr(fun_svc, "_haul_size", lambda water, ratio, rng: 2)
    async with a.factory() as db, db.begin():
        w = await db.get(M.World, a.world_id)
        w.fish_stock = 600
        w.fishing_rules = {}
    for s in a.students:
        await a.grant(s, effort=40)
    landed = 0
    for round_ in range(5):
        await a.tick_due()
        res = await together(
            *[a.post(s, "fishing/cast", {"water": "shallows"}) for s in a.students],
            *[a.post(s, "market/pulse") for s in a.students[:5]],
            jitter=0.005)
        no_500s(res, f"round {round_}")
        casts = res[:len(a.students)]
        assert all(c == 200 for c in codes(casts)), [r.text for r in casts if r.status_code != 200][:2]
        landed += sum(len(r.json().get("fish") or []) for r in casts)
        assert (await a.world()).fish_stock == 600 - landed
    assert landed == 5 * len(a.students) * 2
    async with a.factory() as db:
        held = int(await db.scalar(select(func.coalesce(func.sum(M.Inventory.qty), 0)).where(
            M.Inventory.world_id == a.world_id, M.Inventory.good_id == "fish")))
    assert held == landed


async def test_a_double_clicked_close_closes_one_day(arena: Arena):
    """Two (and then five) identical close-day clicks land together, each
    naming the day it saw. They serialize on the world's gate; exactly one
    closes that day and the rest are told it is already closed."""
    a = await arena.open_world(4)
    for clicks in (2, 5):
        day = (await a.world()).world_day
        res = await together(*[a.post_instructor("close-day", {"expected_day": day})
                               for _ in range(clicks)])
        no_500s(res, "double click")
        assert sorted(codes(res)) == [200] + [400] * (clicks - 1), codes(res)
        assert (await a.world()).world_day == day + 1
    closes = await a.events("daily_close")
    assert len(closes) == 2 and len({e.payload["day"] for e in closes}) == 2


async def test_a_manual_brief_sent_across_the_nightly_close_keeps_the_close_stamp(
        arena: Arena, monkeypatch):
    """The instructor clicks "send now" a moment before the nightly job runs;
    the mail takes a while. The close commits meanwhile. The brief's stamp
    must not put the pre-close config back: the 05:04 safety-net run would
    find no `last_close_date` and close the world a second time."""
    a = await arena.open_world(4)
    real = email_svc.send_logged
    sending = asyncio.Event()

    async def slow_send(db, msg, **kw):
        sending.set()
        await asyncio.sleep(0.8)
        return await real(db, msg, **kw)

    monkeypatch.setattr(email_svc, "send_logged", slow_send)
    day = (await a.world()).world_day
    send = asyncio.create_task(a.post_instructor("digest/send"))
    await sending.wait()
    assert await worker.daily_market_close({}) == 1          # 04:59
    r = await send
    assert r.status_code == 200, r.text
    cfg = (await a.world()).config
    assert cfg.get("digest_sent_week", 0) >= 1 and cfg.get("last_close_date")
    assert await worker.daily_market_close({}) == 0          # 05:04: nothing to do
    assert (await a.world()).world_day == day + 1


async def test_a_statement_that_fails_in_the_paper_does_not_abort_the_close(arena: Arena,
                                                                           monkeypatch):
    """On Postgres one failed statement aborts the whole transaction. The
    Crier is printed inside the close; its failure is caught, and because it
    runs in a savepoint the close (the worker's, with its retries) still
    commits the day on the first attempt."""
    from sqlalchemy import text

    from app.services import crier as crier_svc

    calls = {"n": 0}

    async def broken(db, world, day, **kw):
        calls["n"] += 1
        await db.execute(text("select 1 / 0"))

    monkeypatch.setattr(crier_svc, "build_edition", broken)
    a = await arena.open_world(4)
    day = (await a.world()).world_day
    assert await worker.daily_market_close({}) == 1
    assert calls["n"] == 1                       # no retry was needed
    w = await a.world()
    assert w.world_day == day + 1 and w.config.get("last_close_date")
    assert len(await a.events("daily_close")) == 1
