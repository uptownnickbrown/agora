"""Hardening tests for the locking design, the close, the worker, the streak
bonus, the subsidy and the town's flow accounting (review findings 2, 3, 4,
6, 7, 8, 9, 10, 12, 13, 14, 15, 17, 22).

These run on SQLite, which has one writer and ignores FOR UPDATE, so they
prove the half of the design that does not need a lock manager: every path
that locks a row RE-READS it (a lock on a stale copy protects nothing), the
close and the sweeps settle from that fresh read, the worker retries, a
subsidy is paid once, and a day is credited one day of flow. They use a
file-backed database so that two sessions are two real connections.

The other half (deadlocks, the world gate, real interleavings) needs
Postgres: see tests/pg/test_concurrency.py.
"""
from __future__ import annotations

import logging
import uuid

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select
from sqlalchemy.exc import DBAPIError, InvalidRequestError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from starlette.requests import Request

from app import deps, worker
from app import template as T
from app.db import Base
from app.deps import set_session_factory
from app.main import app
from app.models import (
    DbOrder,
    DbTrade,
    EconEvent,
    Facility,
    Inventory,
    Player,
    ScheduledEvent,
    World,
)
from app.services import fun as fun_svc
from app.services import interventions, locking, townsfolk
from app.services import market as market_svc
from app.services.close import run_daily_close
from tests.bots import class_day
from tests.conftest import hdr, join, make_world, quiet_npcs, register

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


# -- a world on a file-backed database (two sessions = two connections) ----------------

class Town:
    def __init__(self, client, factory, prof, world, students):
        self.client, self.factory, self.prof = client, factory, prof
        self.world_id = world["world_id"]
        self.wid = uuid.UUID(world["world_id"])
        self.students = students

    def url(self, path: str) -> str:
        return f"/worlds/{self.world_id}/{path}"

    async def post(self, who: dict, path: str, json: dict | None = None):
        return await self.client.post(self.url(path), headers=hdr(who["token"]),
                                      json=json if json is not None else {})

    async def instructor(self, path: str, json: dict | None = None):
        return await self.client.post(self.url(f"instructor/{path}"),
                                      headers=hdr(self.prof["token"]),
                                      json=json if json is not None else {})

    async def order(self, who: dict, good: str, side: str, qty: int, price: int | None,
                    ttl_days: int = 1):
        r = await self.post(who, "orders", {"good_id": good, "side": side, "qty": qty,
                                            "price": price, "ttl_days": ttl_days})
        assert r.status_code == 200, r.text
        return r.json()

    async def intervene(self, kind: str, **params):
        return await self.instructor("interventions", {"kind": kind, "params": params})

    async def grant(self, who: dict, coins: int | None = None, effort: int | None = None,
                    **goods: int) -> None:
        pid = uuid.UUID(who["player_id"])
        async with self.factory() as db, db.begin():
            p = await db.get(Player, pid)
            if coins is not None:
                p.coins = coins
            if effort is not None:
                p.effort = effort
            for good, qty in goods.items():
                inv = await db.scalar(select(Inventory).where(
                    Inventory.world_id == self.wid, Inventory.player_id == pid,
                    Inventory.good_id == good))
                if inv is None:
                    db.add(Inventory(world_id=self.wid, player_id=pid, good_id=good, qty=qty))
                else:
                    inv.qty = qty

    async def player(self, who: dict) -> Player:
        async with self.factory() as db:
            return await db.get(Player, uuid.UUID(who["player_id"]))

    async def held(self, who: dict, good: str) -> int:
        async with self.factory() as db:
            return int(await db.scalar(select(Inventory.qty).where(
                Inventory.world_id == self.wid,
                Inventory.player_id == uuid.UUID(who["player_id"]),
                Inventory.good_id == good)) or 0)

    async def escrow(self, who: dict) -> int:
        """Coins this student has tied up in open bids."""
        async with self.factory() as db:
            rows = (await db.execute(select(DbOrder.price, DbOrder.remaining).where(
                DbOrder.player_id == uuid.UUID(who["player_id"]),
                DbOrder.side == "buy", DbOrder.status == "open"))).all()
        return sum(p * r for p, r in rows)

    async def world(self) -> World:
        async with self.factory() as db:
            return await db.get(World, self.wid)

    async def events(self, kind: str, who: dict | None = None) -> list[EconEvent]:
        async with self.factory() as db:
            q = select(EconEvent).where(EconEvent.world_id == self.wid, EconEvent.kind == kind)
            if who is not None:
                q = q.where(EconEvent.actor_player_id == uuid.UUID(who["player_id"]))
            return list((await db.scalars(q.order_by(EconEvent.id))).all())

    async def tick_due(self) -> None:
        async with self.factory() as db, db.begin():
            world = await db.get(World, self.wid)
            clock = dict((world.config or {}).get("market_tick") or {})
            clock["at"] = clock.get("at", 0) - 3600
            world.config = {**world.config, "market_tick": clock}


async def _open_town(tmp_path, monkeypatch, *, quiet: bool) -> tuple:
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'locks.db'}")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    set_session_factory(factory)
    monkeypatch.setattr(worker, "_factory", factory)
    monkeypatch.setattr(worker, "RETRY_PAUSE", 0.0)
    client = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    prof = await register(client, name="Prof. Marshall")
    world = await make_world(client, prof["token"], expected_students=12,
                             rng_seed="hardening-locks")
    students = []
    for i in range(3):
        s = await register(client, name=f"Student {i}")
        students.append({**s, **(await join(client, s["token"], world["join_code"]))})
    r = await client.post(f"/worlds/{world['world_id']}/instructor/advance-week",
                          headers=hdr(prof["token"]))
    assert r.status_code == 200, r.text
    if quiet:
        await quiet_npcs(factory, world["world_id"])
    return engine, client, Town(client, factory, prof, world, students)


@pytest.fixture()
async def quiet(tmp_path, monkeypatch):
    """Week 2, three students, the town's ladders off the book."""
    engine, client, town = await _open_town(tmp_path, monkeypatch, quiet=True)
    yield town
    await client.aclose()
    await engine.dispose()


@pytest.fixture()
async def live(tmp_path, monkeypatch):
    """Week 2, three students, the town trading."""
    engine, client, town = await _open_town(tmp_path, monkeypatch, quiet=False)
    yield town
    await client.aclose()
    await engine.dispose()


# -- the gate's route table ------------------------------------------------------------

def _route(method: str, path: str):
    for r in app.routes:
        if getattr(r, "path", None) == path and method in (getattr(r, "methods", None) or ()):
            return r
    return None


def _request(method: str, path: str) -> Request:
    route = _route(method, path)
    assert route is not None, f"no route {method} {path}"
    return Request({"type": "http", "method": method, "path": path, "route": route,
                    "headers": [], "query_string": b""})


def test_gate_route_tables_name_real_routes():
    """A renamed route must not silently fall back to the shared gate."""
    for method, path in deps.EXCLUSIVE_ROUTES | deps.UNGATED_ROUTES:
        assert _route(method, path) is not None, f"{method} {path} is not a route"


def test_gate_mode_per_route():
    w = "/worlds/{world_id}"
    assert deps.gate_mode(_request("GET", f"{w}/state")) is None
    assert deps.gate_mode(_request("POST", f"{w}/gather")) == locking.SHARED
    assert deps.gate_mode(_request("POST", f"{w}/tutor/chat")) == locking.SHARED
    # anything that settles with another player is exclusive
    assert deps.gate_mode(_request("POST", f"{w}/orders")) == locking.EXCLUSIVE
    assert deps.gate_mode(_request("DELETE", f"{w}/orders/{{order_id}}")) == locking.EXCLUSIVE
    assert deps.gate_mode(_request("POST", f"{w}/shops/{{player_id}}/buy")) == locking.EXCLUSIVE
    assert deps.gate_mode(_request("POST", f"/dev{w}/grant")) == locking.EXCLUSIVE
    # the pulse takes its own gate, and must not hold the caller's row
    assert deps.gate_mode(_request("POST", f"{w}/market/pulse")) is None


async def test_requests_enter_the_world_in_the_right_mode(quiet, monkeypatch):
    """deps takes the gate before the player lock: shared for an own-rows
    request, exclusive for orders and instructor mutations, nothing for a GET
    or the pulse."""
    calls: list[bool] = []
    real = locking.enter_world

    async def spy(db, world, *, exclusive=False, upgrade=True, lock_row=False):
        if upgrade and not lock_row:        # the dependency's call, not a service's
            calls.append(exclusive)
        return await real(db, world, exclusive=exclusive, upgrade=upgrade, lock_row=lock_row)

    s = quiet.students[0]
    # (the day's first /state takes the shared gate itself, for the streak)
    await quiet.client.get(quiet.url("state"), headers=hdr(s["token"]))
    monkeypatch.setattr(locking, "enter_world", spy)
    r = await quiet.client.get(quiet.url("state"), headers=hdr(s["token"]))
    assert r.status_code == 200 and calls == []
    r = await quiet.post(s, "market/pulse")
    assert r.status_code == 200 and calls == []
    r = await quiet.post(s, "gather", {"good_id": s["aptitude"], "effort": 1})
    assert r.status_code == 200 and calls == [False]
    await quiet.order(s, "grain", "buy", 1, 2)
    assert calls == [False, True]
    r = await quiet.intervene("stimulus", amount=1)
    assert r.status_code == 200 and calls[2] is True


# -- a lock re-reads (findings 2, 4, 10) ------------------------------------------------

async def test_book_player_rereads_a_player_this_session_loaded_earlier(quiet):
    s = quiet.students[0]
    pid = uuid.UUID(s["player_id"])
    async with quiet.factory() as a:
        world = await a.get(World, quiet.wid)
        stale = await a.get(Player, pid)                 # loaded unlocked: 200
        assert stale.coins == 200
        await quiet.grant(s, coins=290)                  # another transaction commits
        book = market_svc.Book(a, world, "grain", [], [1])
        locked = await book.player(pid)
        assert locked is stale and locked.coins == 290


async def test_lock_player_keeps_this_sessions_pending_changes(quiet):
    """populate_existing must never drop an unflushed credit."""
    s = quiet.students[0]
    async with quiet.factory() as a, a.begin():
        p = await a.get(Player, uuid.UUID(s["player_id"]))
        p.coins += 25                                    # pending, not flushed
        again = await locking.lock_player(a, p.id)
        assert again is p and p.coins == 225


async def test_release_without_an_owner_locks_and_rereads_it(quiet):
    s = quiet.students[0]
    await quiet.grant(s, coins=5000)
    out = await quiet.order(s, "grain", "buy", 100, 6, ttl_days=2)   # escrows 600
    async with quiet.factory() as a:
        world = await a.get(World, quiet.wid)
        stale = await a.get(Player, uuid.UUID(s["player_id"]))
        assert stale.coins == 4400
        await quiet.order(s, "wood", "buy", 2000, 2, ttl_days=2)     # commits: 400 left
        row = await a.get(DbOrder, uuid.UUID(out["order_id"]))
        await market_svc._release(a, world, row, "cancelled")
        await a.commit()
    assert (await quiet.player(s)).coins == 400 + 600


# -- the close's expiry (findings 2, 9) -------------------------------------------------

async def test_expiry_does_not_refund_an_order_cancelled_in_flight(quiet, monkeypatch):
    """The close is about to expire a bid; the student's own cancel commits
    first. The escrow comes back once."""
    s = quiet.students[0]
    await quiet.grant(s, coins=5000)
    out = await quiet.order(s, "grain", "buy", 200, 10)              # escrows 2000
    real_marks = market_svc.day_marks
    fired = []

    async def marks_then_cancel(db, world, town=None):
        marks = await real_marks(db, world, town)
        if not fired:
            fired.append(True)
            r = await quiet.client.delete(quiet.url(f"orders/{out['order_id']}"),
                                          headers=hdr(s["token"]))
            assert r.status_code == 200, r.text
        return marks

    monkeypatch.setattr(market_svc, "day_marks", marks_then_cancel)
    async with quiet.factory() as a:
        world = await a.get(World, quiet.wid)
        await a.get(Player, uuid.UUID(s["player_id"]))   # the close has seen the player
        await market_svc.expire_orders(a, world)
        await a.commit()
    assert fired
    assert (await quiet.player(s)).coins == 5000
    async with quiet.factory() as db:
        assert (await db.get(DbOrder, uuid.UUID(out["order_id"]))).status == "cancelled"


async def test_expiry_does_not_return_goods_that_were_just_sold(quiet, monkeypatch):
    """The mirror: a stall due to expire is bought out as the close reads the
    book. The seller keeps the coins and does not get the goods back too."""
    seller, buyer = quiet.students[0], quiet.students[1]
    await quiet.grant(seller, grain=35)
    await quiet.grant(buyer, coins=1000)
    out = await quiet.order(seller, "grain", "sell", 5, 10)
    grain0 = await quiet.held(seller, "grain") + await quiet.held(buyer, "grain") + 5
    real_marks = market_svc.day_marks
    fired = []

    async def marks_then_buy(db, world, town=None):
        marks = await real_marks(db, world, town)
        if not fired:
            fired.append(True)
            got = await quiet.order(buyer, "grain", "buy", 5, None)
            assert got["filled_qty"] == 5
        return marks

    monkeypatch.setattr(market_svc, "day_marks", marks_then_buy)
    async with quiet.factory() as a:
        world = await a.get(World, quiet.wid)
        await a.get(Player, uuid.UUID(seller["player_id"]))
        await market_svc.expire_orders(a, world)
        await a.commit()
    assert await quiet.held(seller, "grain") == 30
    assert await quiet.held(seller, "grain") + await quiet.held(buyer, "grain") == grain0
    async with quiet.factory() as db:
        row = await db.get(DbOrder, uuid.UUID(out["order_id"]))
        assert (row.status, row.remaining) == ("filled", 0)


async def test_close_settles_effort_and_coins_from_fresh_rows(quiet):
    """Finding 15: the session that runs the close saw the class before a
    student's gather and bid committed. Effort spent stays spent, and the
    escrow debit is not written back."""
    s = quiet.students[0]
    await quiet.grant(s, coins=200, effort=20, grain=30)
    r = await quiet.post(s, "shop", {"good_id": "grain", "price": 8, "qty": 10})
    assert r.status_code == 200, r.text
    async with quiet.factory() as a:
        world = await a.get(World, quiet.wid)
        seen = list((await a.scalars(select(Player).where(
            Player.world_id == quiet.wid, ~Player.is_npc))).all())   # stale from here on
        assert seen
        r = await quiet.post(s, "gather", {"good_id": s["aptitude"], "effort": 5})
        assert r.status_code == 200, r.text
        await quiet.order(s, "wood", "buy", 20, 5, ttl_days=2)       # escrows 100
        await run_daily_close(a, world)
        await a.commit()
    after = await quiet.player(s)
    assert after.effort == 20 - 5 + T.BALANCE["effort_per_day"]
    till = sum(e.payload["qty"] * e.payload["price"] for e in await quiet.events("shop_sale", s))
    # (balance v3: an open shop also pays its night's rent at the close)
    assert after.coins + await quiet.escrow(s) == 200 + till - T.SHOP_RENT["front_base"]


async def test_a_bad_scheduled_beat_does_not_roll_back_the_day(quiet, caplog):
    """An unknown beat (or one whose handler refuses its parameters) used to
    raise inside the close, so the world never advanced again."""
    day0 = (await quiet.world()).world_day
    async with quiet.factory() as db, db.begin():
        db.add(ScheduledEvent(world_id=quiet.wid, world_day=day0, kind="no_such_beat",
                              params={}))
        db.add(ScheduledEvent(world_id=quiet.wid, world_day=day0, kind="subsidy",
                              params={"good": "grain", "per_unit": 10_000}))
        db.add(ScheduledEvent(world_id=quiet.wid, world_day=day0, kind="stimulus",
                              params={"amount": 7}))
    with caplog.at_level(logging.ERROR, logger="agora.close"):
        r = await quiet.instructor("close-day")
    assert r.status_code == 200, r.text
    world = await quiet.world()
    assert world.world_day == day0 + 1
    assert "grain" not in ((world.market_rules or {}).get("subsidies") or {})
    assert (await quiet.player(quiet.students[0])).coins == 207     # the good beat still fired
    assert sum("scheduled beat" in rec.getMessage() for rec in caplog.records) == 2
    async with quiet.factory() as db:
        left = await db.scalar(select(func.count()).select_from(ScheduledEvent).where(
            ScheduledEvent.world_id == quiet.wid, ScheduledEvent.world_day <= day0,
            ~ScheduledEvent.executed))
    assert left == 0        # a refused beat is not retried every night


# -- interventions credit committed balances (findings 10, 13) --------------------------

async def test_price_ceiling_sweep_refunds_onto_the_committed_balance(quiet):
    s = quiet.students[0]
    await quiet.grant(s, coins=5000)
    await quiet.order(s, "grain", "buy", 100, 6, ttl_days=2)         # 4400 + 600 escrowed
    async with quiet.factory() as a:
        world = await a.get(World, quiet.wid)
        stale = await a.get(Player, uuid.UUID(s["player_id"]))
        assert stale.coins == 4400
        await quiet.order(s, "wood", "buy", 2000, 2, ttl_days=2)     # commits: 400 left
        await interventions.execute(a, world, "price_ceiling", {"good": "grain", "price": 4})
        await a.commit()
    assert (await quiet.player(s)).coins == 600                      # 400 + the 200 refund
    assert (await quiet.player(s)).coins + await quiet.escrow(s) == 5000


async def test_stimulus_lands_on_the_committed_balance(quiet):
    s = quiet.students[0]
    async with quiet.factory() as a:
        world = await a.get(World, quiet.wid)
        seen = list((await a.scalars(select(Player).where(
            Player.world_id == quiet.wid, ~Player.is_npc))).all())
        assert seen
        await quiet.order(s, "grain", "buy", 20, 5, ttl_days=2)      # commits: 100 escrowed
        await interventions.execute(a, world, "stimulus", {"amount": 50})
        await a.commit()
    assert (await quiet.player(s)).coins + await quiet.escrow(s) == 250


async def test_antitrust_divests_what_the_merchant_holds_now(quiet):
    s = quiet.students[0]
    pid = uuid.UUID(s["player_id"])
    await quiet.grant(s, grain=50)
    async with quiet.factory() as a:
        world = await a.get(World, quiet.wid)
        await a.get(Player, pid)
        stale_inv = await a.scalar(select(Inventory).where(
            Inventory.player_id == pid, Inventory.good_id == "grain"))
        assert stale_inv.qty == 50
        await quiet.order(s, "grain", "sell", 10, 99, ttl_days=2)    # commits: 40 loose
        await interventions.execute(a, world, "antitrust", {
            "player_id": s["player_id"], "good": "grain", "divest_fraction": 0.5})
        await a.commit()
    divested = (await quiet.events("antitrust", s))[-1].payload["divested"]
    assert divested == 20
    assert await quiet.held(s, "grain") + 10 + divested == 50        # nothing minted


async def test_antitrust_route_takes_the_json_player_id(quiet):
    s = quiet.students[0]
    await quiet.grant(s, grain=50)
    r = await quiet.intervene("antitrust", player_id=s["player_id"], good="grain",
                              divest_fraction=0.5, fine=10)
    assert r.status_code == 200, r.text
    assert await quiet.held(s, "grain") == 25
    r = await quiet.intervene("antitrust", player_id="not-a-uuid", good="grain")
    assert r.status_code == 400


# -- the pulse (findings 4, 7, 17) ------------------------------------------------------

async def test_pulse_backs_off_when_another_caller_is_ticking(live, monkeypatch):
    await live.tick_due()
    ticks = []

    async def no_tick(*args, **kwargs):
        ticks.append(1)
        raise AssertionError("a busy pulse must not tick")

    async def busy(db, world_id):
        return False

    monkeypatch.setattr(townsfolk, "tick", no_tick)
    monkeypatch.setattr(locking, "try_ticker", busy)
    async with live.factory() as db:
        world = await db.get(World, live.wid)
        stamp = world.config["market_tick"]["at"]
        out = await townsfolk.pulse(db, world)
        assert out == {"ticked": False, "next_in": townsfolk.PULSE_BUSY_SECONDS, "prints": []}
        assert world.config["market_tick"]["at"] == stamp and not ticks


async def test_pulse_backs_off_when_the_gate_is_busy(live, monkeypatch):
    await live.tick_due()

    async def no_tick(*args, **kwargs):
        raise AssertionError("a pulse that could not get the gate must not tick")

    async def gate(db, world_id, **kwargs):
        assert kwargs.get("exclusive") and kwargs.get("timeout_ms")
        raise locking.GateBusy(str(world_id))

    monkeypatch.setattr(townsfolk, "tick", no_tick)
    monkeypatch.setattr(locking, "world_gate", gate)
    r = await live.post(live.students[0], "market/pulse")
    assert r.status_code == 200, r.text
    assert r.json() == {"ticked": False, "next_in": townsfolk.PULSE_BUSY_SECONDS}


async def test_pulse_skips_while_the_world_row_is_held(live, monkeypatch):
    """SKIP LOCKED came back empty (an ungated writer holds the world row):
    the pulse must return, not fall through and tick an unlocked world."""
    await live.tick_due()

    async def no_tick(*args, **kwargs):
        raise AssertionError("a pulse that could not lock the world must not tick")

    async def held(db, world):
        return None

    monkeypatch.setattr(townsfolk, "tick", no_tick)
    monkeypatch.setattr(townsfolk, "_lock_world_row", held)
    r = await live.post(live.students[0], "market/pulse")
    assert r.status_code == 200, r.text
    assert r.json() == {"ticked": False, "next_in": townsfolk.PULSE_BUSY_SECONDS}


async def test_tick_pays_a_stall_on_top_of_the_committed_balance(live):
    """The pulse route no longer locks its caller, so a student's Player can
    be in the ticking session unlocked and stale when the tick fills that
    student's stall. The proceeds must land on the committed balance."""
    s = live.students[0]
    pid = uuid.UUID(s["player_id"])
    await live.grant(s, bread=3)
    lane = (await live.client.get(live.url("markets/bread/lane"),
                                  headers=hdr(s["token"]))).json()
    price = lane["best_buy"] + 3
    assert price < lane["best_sell"]
    out = await live.order(s, "bread", "sell", 3, price, ttl_days=2)
    assert out["status"] == "open"                   # rests: only a tick can fill it
    async with live.factory() as a:
        world = await a.get(World, live.wid)
        stale = await a.get(Player, pid)
        coins0 = stale.coins
        await live.grant(s, coins=coins0 + 100)      # a sale lands in another transaction
        for _ in range(12):
            await townsfolk.tick(a, world, 0.1)
        await a.commit()
    assert (await live.player(s)).coins == coins0 + 100 + 3 * price


# -- GET /state's streak bonus (findings 6, 12) -----------------------------------------

async def _streak_day(town: Town, s: dict) -> None:
    r = await town.client.get(town.url("state"), headers=hdr(s["token"]))
    assert r.status_code == 200, r.text
    r = await town.instructor("close-day")
    assert r.status_code == 200, r.text


async def test_login_bonus_is_added_to_the_committed_balance(quiet):
    """The /state request loaded the player; a sale (or a debit) commits; the
    bonus must not write the old balance back."""
    s = quiet.students[0]
    await _streak_day(quiet, s)
    async with quiet.factory() as g:
        world = await g.get(World, quiet.wid)
        player = await g.get(Player, uuid.UUID(s["player_id"]))      # unlocked, as a GET loads it
        start = player.coins
        await quiet.grant(s, coins=start + 90)                       # a classmate's purchase
        grant = await fun_svc.login_streak(g, world, player)
        await g.commit()
    assert grant and grant["streak"] == 2
    assert (await quiet.player(s)).coins == start + 90 + grant["coins"]


async def test_login_bonus_does_not_restore_an_escrow_debit(quiet):
    s = quiet.students[0]
    await _streak_day(quiet, s)
    async with quiet.factory() as g:
        world = await g.get(World, quiet.wid)
        player = await g.get(Player, uuid.UUID(s["player_id"]))
        start = player.coins
        out = await quiet.order(s, "grain", "buy", start - 1, 1, ttl_days=2)
        grant = await fun_svc.login_streak(g, world, player)
        await g.commit()
    r = await quiet.client.delete(quiet.url(f"orders/{out['order_id']}"),
                                  headers=hdr(s["token"]))
    assert r.status_code == 200, r.text
    assert (await quiet.player(s)).coins == start + grant["coins"]


async def test_login_bonus_is_paid_once_and_the_poll_stays_a_pure_read(quiet, monkeypatch):
    s = quiet.students[0]
    await _streak_day(quiet, s)
    start = (await quiet.player(s)).coins
    relocks = []
    real = locking.relock_actor

    async def spy(db, world, player, **kwargs):
        relocks.append(1)
        return await real(db, world, player, **kwargs)

    monkeypatch.setattr(locking, "relock_actor", spy)
    async with quiet.factory() as g1, quiet.factory() as g2:
        w1, w2 = await g1.get(World, quiet.wid), await g2.get(World, quiet.wid)
        p1 = await g1.get(Player, uuid.UUID(s["player_id"]))
        p2 = await g2.get(Player, uuid.UUID(s["player_id"]))         # both tabs loaded early
        first = await fun_svc.login_streak(g1, w1, p1)
        await g1.commit()
        second = await fun_svc.login_streak(g2, w2, p2)
        await g2.commit()
    assert first and second is None
    assert (await quiet.player(s)).coins == start + first["coins"]
    assert len(await quiet.events("daily_bonus", s)) == 1
    # later polls of the same day: no lock, no write
    before = len(relocks)
    r = await quiet.client.get(quiet.url("state"), headers=hdr(s["token"]))
    assert r.status_code == 200 and r.json().get("daily_bonus") is None
    assert len(relocks) == before


# -- the worker (findings 3, 17) --------------------------------------------------------

@pytest.mark.parametrize("error", [
    InvalidRequestError("Can't operate on closed transaction inside context manager."),
    DBAPIError("UPDATE players", {}, Exception("deadlock detected")),
])
async def test_nightly_close_retries_and_closes_exactly_once(quiet, monkeypatch, error):
    """The close lost a deadlock (which rarely surfaces with a deadlock
    SQLSTATE): it is retried in a fresh transaction and the day is not lost."""
    day0 = (await quiet.world()).world_day
    real, calls = worker.run_daily_close, []

    async def flaky(db, world):
        calls.append(1)
        if len(calls) == 1:
            world.world_day += 5         # must be rolled back with the attempt
            await db.flush()
            raise error
        return await real(db, world)

    monkeypatch.setattr(worker, "run_daily_close", flaky)
    assert await worker.daily_market_close({}) == 1
    world = await quiet.world()
    assert len(calls) == 2 and world.world_day == day0 + 1
    assert world.config.get("last_close_date")
    # the safety-net runs later the same night do nothing
    assert await worker.daily_market_close({}) == 0
    assert (await quiet.world()).world_day == day0 + 1


async def test_nightly_close_failure_is_loud_and_isolated(quiet, monkeypatch, caplog):
    """A world that fails every attempt is logged as an error and does not
    stop the other worlds' closes; the count is of COMMITTED closes."""
    other = await make_world(quiet.client, quiet.prof["token"])
    other_id = uuid.UUID(other["world_id"])
    real, attempts = worker.run_daily_close, []

    async def broken_for_one(db, world):
        if world.id == quiet.wid:
            attempts.append(1)
            raise RuntimeError("boom")
        return await real(db, world)

    monkeypatch.setattr(worker, "run_daily_close", broken_for_one)
    with caplog.at_level(logging.WARNING, logger="agora.worker"):
        assert await worker.daily_market_close({}) == 1
    assert len(attempts) == worker.CLOSE_ATTEMPTS
    assert any(rec.levelno == logging.ERROR and "DAILY CLOSE FAILED" in rec.getMessage()
               for rec in caplog.records)
    assert (await quiet.world()).world_day == 0 or (await quiet.world()).config.get(
        "last_close_date") is None
    async with quiet.factory() as db:
        assert (await db.get(World, other_id)).world_day == 1


def test_nightly_close_has_safety_net_runs_before_the_demo_reset():
    runs = sorted((min(c.hour), min(c.minute)) for c in worker.WorkerSettings.cron_jobs
                  if c.coroutine is worker.daily_market_close)
    assert len(runs) >= 3 and runs[0] == (4, 59)
    assert all((4, 59) <= r < (5, 30) for r in runs)    # same UTC date, before demo_reset


async def test_fast_tick_retries_a_failed_world(live, monkeypatch):
    await live.tick_due()
    real, calls = townsfolk.pulse, []

    async def flaky(db, world, **kwargs):
        calls.append(1)
        if len(calls) == 1:
            raise DBAPIError("SELECT", {}, Exception("deadlock detected"))
        return await real(db, world, **kwargs)

    monkeypatch.setattr(townsfolk, "pulse", flaky)
    assert await worker.fast_tick({}) == 1
    assert len(calls) == 2


# -- the subsidy (findings 8, 14) -------------------------------------------------------

async def test_passing_goods_back_and_forth_earns_no_subsidy(quiet):
    """Two students trade the same five units to and fro under a subsidy:
    their combined coins do not move, and a seller gets price x qty."""
    ann, bob = quiet.students[0], quiet.students[1]
    await quiet.grant(ann, coins=2000, grain=5)
    await quiet.grant(bob, coins=2000, grain=0)
    r = await quiet.intervene("subsidy", good="grain", per_unit=5)
    assert r.status_code == 200, r.text
    seller, buyer = ann, bob
    for _ in range(6):
        await quiet.order(buyer, "grain", "buy", 5, 9, ttl_days=2)
        sold = await quiet.order(seller, "grain", "sell", 5, 9)
        assert sold["filled_qty"] == 5 and sold["coins_delta"] == 45
        seller, buyer = buyer, seller
    assert (await quiet.player(ann)).coins + (await quiet.player(bob)).coins == 4000
    assert await quiet.held(ann, "grain") + await quiet.held(bob, "grain") == 5
    fills = await quiet.events("order_filled")
    assert fills and all(e.payload["coins"] in (45, -45) for e in fills)


async def test_a_round_trip_with_the_town_never_pays(live):
    """Buy from the caravans (who pass the subsidy on) and sell straight back
    to the townsfolk: with the fill-time top-up this was riskless profit."""
    s = live.students[0]
    await live.grant(s, coins=5000)
    r = await live.intervene("subsidy", good="flour", per_unit=30)
    assert r.status_code == 200, r.text
    for _ in range(3):
        before = (await live.player(s)).coins
        bought = await live.order(s, "flour", "buy", 2, None)
        assert bought["filled_qty"] == 2
        sold = await live.order(s, "flour", "sell", 2, None)
        assert sold["filled_qty"] == 2
        assert (await live.player(s)).coins <= before
        assert sold["coins_delta"] == sum(f["price"] * f["qty"] for f in sold["fills"])


async def test_subsidy_is_paid_once_to_whoever_makes_the_unit(quiet):
    s = quiet.students[0]
    await quiet.grant(s, coins=200, effort=40, grain=20)
    assert (await quiet.intervene("subsidy", good=s["aptitude"], per_unit=3)).status_code == 200
    coins = (await quiet.player(s)).coins

    # gathering
    r = await quiet.post(s, "gather", {"good_id": s["aptitude"], "effort": 4})
    assert r.status_code == 200, r.text
    made = (await quiet.events("gathered", s))[-1].payload
    assert made["subsidy"] == 3 * made["qty"] > 0
    assert (await quiet.player(s)).coins == coins + made["subsidy"]
    coins += made["subsidy"]

    # hand-crafting (flour from grain)
    if s["aptitude"] != "grain":
        await quiet.grant(s, grain=20)
    assert (await quiet.intervene("subsidy", good="flour", per_unit=10)).status_code == 200
    held = await quiet.held(s, "grain")
    r = await quiet.post(s, "craft", {"output": "flour", "runs": 2})
    assert r.status_code == 200, r.text
    crafted = (await quiet.events("crafted", s))[-1].payload
    assert crafted == {"good": "flour", "qty": 2, "subsidy": 20}
    assert await quiet.held(s, "grain") == held - 4
    coins += 20
    assert (await quiet.player(s)).coins == coins

    # a facility's daily run, at the close
    assert (await quiet.intervene("subsidy", good="wood", per_unit=2)).status_code == 200
    async with quiet.factory() as db, db.begin():
        db.add(Facility(world_id=quiet.wid, player_id=uuid.UUID(s["player_id"]),
                        kind="woodlot", tier=1))
    assert (await quiet.instructor("close-day")).status_code == 200
    run = (await quiet.events("production", s))[-1].payload
    assert run["good"] == "wood" and run["subsidy"] == 2 * run["qty"] > 0
    assert (await quiet.player(s)).coins == coins + run["subsidy"] - run["upkeep"] - run["wages"]

    # an unsubsidised good pays nothing and says nothing
    other = next(g for g in ("grain", "wood", "wool") if g not in (s["aptitude"], "wood"))
    await quiet.grant(s, effort=5)
    r = await quiet.post(s, "gather", {"good_id": other, "effort": 1})
    assert r.status_code == 200, r.text
    assert "subsidy" not in (await quiet.events("gathered", s))[-1].payload


async def test_subsidy_ledger_balances(live):
    """Over a scenario with making, wash trades and town round trips, every
    copper the class gained is either a recorded subsidy or net trade with
    the town."""
    ann, bob = live.students[0], live.students[1]
    for s in (ann, bob):
        await live.grant(s, coins=3000, effort=40)
    assert (await live.intervene("subsidy", good="grain", per_unit=4)).status_code == 200
    assert (await live.intervene("subsidy", good="flour", per_unit=10)).status_code == 200

    async def class_coins() -> int:
        return sum([(await live.player(s)).coins + await live.escrow(s)
                    for s in live.students])

    start = await class_coins()
    for s in (ann, bob):
        r = await live.post(s, "gather", {"good_id": "grain", "effort": 5})
        assert r.status_code == 200, r.text
    await live.order(ann, "flour", "buy", 3, None)
    await live.order(ann, "flour", "sell", 3, None)
    await live.order(bob, "grain", "sell", 4, None)
    lane = (await live.client.get(live.url("markets/grain/lane"),
                                  headers=hdr(ann["token"]))).json()
    inside = lane["best_sell"] - 1 if lane["best_sell"] else 9
    for _ in range(3):
        await live.order(bob, "grain", "buy", 2, inside, ttl_days=2)
        await live.order(ann, "grain", "sell", 2, inside)
        await live.order(ann, "grain", "buy", 2, inside, ttl_days=2)
        await live.order(bob, "grain", "sell", 2, inside)
    made = [e for kind in ("gathered", "crafted", "production")
            for e in await live.events(kind)]
    subsidies = sum(e.payload.get("subsidy", 0) for e in made)
    assert subsidies == 4 * sum(e.payload["qty"] for e in await live.events("gathered"))
    humans = {uuid.UUID(s["player_id"]) for s in live.students}
    async with live.factory() as db:
        trades = (await db.scalars(select(DbTrade).where(DbTrade.world_id == live.wid))).all()
    town_net = sum((t.price * t.qty) * ((t.seller_player_id in humans) - (t.buyer_player_id in humans))
                   for t in trades)
    assert await class_coins() - start == subsidies + town_net


async def test_tax_is_still_deducted_on_every_fill(quiet):
    ann, bob = quiet.students[0], quiet.students[1]
    await quiet.grant(ann, coins=1000, grain=10)
    await quiet.grant(bob, coins=1000)
    assert (await quiet.intervene("tax", good="grain", per_unit=2)).status_code == 200
    await quiet.order(bob, "grain", "buy", 5, 9, ttl_days=2)
    sold = await quiet.order(ann, "grain", "sell", 5, 9)
    assert sold["coins_delta"] == 5 * (9 - 2)


async def test_subsidy_amount_is_validated(quiet):
    anchor = T.GOODS["grain"].anchor
    assert (await quiet.intervene("subsidy", good="grain", per_unit=-1)).status_code == 400
    assert (await quiet.intervene("subsidy", good="grain", per_unit=anchor + 1)).status_code == 400
    assert (await quiet.intervene("subsidy", good="grain", per_unit="lots")).status_code == 400
    assert (await quiet.intervene("subsidy", good="unobtainium", per_unit=1)).status_code == 400
    assert (await quiet.world()).market_rules.get("subsidies") in (None, {})
    r = await quiet.instructor("interventions", {
        "kind": "subsidy", "params": {"good": "grain", "per_unit": anchor + 1},
        "schedule_day": 5})
    assert r.status_code == 400                                     # refused when scheduled too
    assert (await quiet.intervene("subsidy", good="grain", per_unit=anchor)).status_code == 200
    assert (await quiet.world()).market_rules["subsidies"] == {"grain": anchor}
    assert (await quiet.intervene("subsidy", good="grain", per_unit=0)).status_code == 200
    assert (await quiet.world()).market_rules["subsidies"] == {}    # 0 repeals


async def test_lane_reports_the_subsidy_as_a_makers_payment(quiet):
    s = quiet.students[0]
    assert (await quiet.intervene("subsidy", good="grain", per_unit=5)).status_code == 200
    lane = (await quiet.client.get(quiet.url("markets/grain/lane"),
                                   headers=hdr(s["token"]))).json()
    assert set(lane["rules"]) == {"ceiling", "floor", "tax", "subsidy"}
    assert lane["rules"]["subsidy"] == 0          # nothing is added to a sale
    assert lane["subsidy_per_made"] == 5 and "subsidy" in lane["tags"]


# -- the town's flow per real day (finding 22) ------------------------------------------

class FakeClock:
    def __init__(self, t: float):
        self.t = t

    def time(self) -> float:
        return self.t


def _count_flow(monkeypatch) -> list[float]:
    """Wrap townsfolk.tick and total the world-days it credits."""
    credited = [0.0]
    real = townsfolk.tick

    async def counting(db, world, dt=None, **kwargs):
        report = await real(db, world, dt, **kwargs)
        credited[0] += report["dt"]
        return report

    monkeypatch.setattr(townsfolk, "tick", counting)
    return credited


async def test_a_ticked_day_is_credited_one_day_of_flow(live, monkeypatch):
    """A live world with the worker running: a pulse every quarter of an hour
    for 24 hours, then the close. One world day of flow, not 1.3."""
    import time as real_time

    clock = FakeClock(real_time.time() + 1.0)
    monkeypatch.setattr(townsfolk, "time", clock)
    credited = _count_flow(monkeypatch)
    for day in range(2):
        credited[0] = 0.0
        async with live.factory() as db, db.begin():
            world = await db.get(World, live.wid)
            for _ in range(96):
                clock.t += 900.0
                out = await townsfolk.pulse(db, world)
                assert out["ticked"], out
        async with live.factory() as db, db.begin():
            world = await db.get(World, live.wid)
            clock.t += 1.0
            await run_daily_close(db, world)
    assert credited[0] == pytest.approx(1.0, abs=0.01)


async def test_a_harness_day_is_still_credited_exactly_one_day(live, monkeypatch):
    """The calibration the sim, the seeder and the balance tests rely on:
    four sittings of 0.175 and the 0.30 night."""
    credited = _count_flow(monkeypatch)
    async with live.factory() as db, db.begin():
        world = await db.get(World, live.wid)
        await run_daily_close(db, world)            # start from a fresh open
    credited[0] = 0.0
    async with live.factory() as db, db.begin():
        world = await db.get(World, live.wid)
        await class_day(db, world, [], world.world_day, world.current_week)
        await run_daily_close(db, world)
    assert credited[0] == pytest.approx(1.0, abs=1e-4)


async def test_back_to_back_manual_closes_each_get_their_night(live, monkeypatch):
    credited = _count_flow(monkeypatch)
    overnight = T.FLOW_LADDER["overnight_days"]
    async with live.factory() as db, db.begin():
        world = await db.get(World, live.wid)
        await run_daily_close(db, world)
    for _ in range(2):
        credited[0] = 0.0
        async with live.factory() as db, db.begin():
            world = await db.get(World, live.wid)
            await run_daily_close(db, world)
        assert credited[0] == pytest.approx(overnight, abs=1e-3)
