"""Residuals found while trying to break the hardening fixes (the verifier's
pass over review findings 1-22). Each test is the bypass "one step sideways"
from a finding that was already closed:

  a negative tax is a fill-time subsidy (findings 8, 14) .. test_a_negative_tax_*
  antitrust pays out at a price a student can print (1) ... test_antitrust_pays_*
  a manual brief stamps the world from a stale copy and
    erases the night's close stamp (3, 17) ................ test_a_manual_brief_*
  the harbour's stock written from a stale copy (6, 12) ... test_a_cast_*, test_a_release_*
  the shell is told the playtest kit is on when it is not
    (18) .................................................. test_state_says_dev_*
  a double-clicked "Run daily close" closes two days ...... test_a_double_clicked_*

Like tests/test_hardening_locks.py these run on SQLite against a file-backed
database, so two sessions are two real connections.
"""
from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select

from app.config import get_settings
from app.models import FishingCatch, Player, World
from app.services import docks as docks_svc
from app.services import fun as fun_svc
from app.services import shops as shops_svc
from app.services.market import town_states
from tests.test_hardening_locks import anyio_backend, live, quiet  # noqa: F401 - fixtures

pytestmark = pytest.mark.anyio


# -- a tax is a sink, never a top-up (findings 8, 14 one step sideways) -----------------

async def _wash(town, good: str, price: int, passes: int = 6) -> None:
    ann, bob = town.students[0], town.students[1]
    seller, buyer = ann, bob
    for _ in range(passes):
        await town.order(buyer, good, "buy", 5, price, ttl_days=2)
        sold = await town.order(seller, good, "sell", 5, price)
        assert sold["filled_qty"] == 5
        seller, buyer = buyer, seller


async def test_a_negative_tax_is_refused_and_no_fill_pays_a_top_up(quiet):
    """The subsidy moved off fills because a fill-time top-up is mintable by
    passing goods to and fro. A tax of -5 was exactly that top-up again."""
    ann, bob = quiet.students[0], quiet.students[1]
    await quiet.grant(ann, coins=2000, grain=5)
    await quiet.grant(bob, coins=2000, grain=0)
    r = await quiet.intervene("tax", good="grain", per_unit=-5)
    assert r.status_code == 400, r.text
    assert "tax" in r.json()["detail"]
    assert "taxes" not in ((await quiet.world()).market_rules or {}) or \
        "grain" not in (await quiet.world()).market_rules["taxes"]
    await _wash(quiet, "grain", 9)
    assert (await quiet.player(ann)).coins + (await quiet.player(bob)).coins == 4000


@pytest.mark.parametrize("bad", [-1, "lots", None, 1.5, 10**7])
async def test_tax_amounts_are_validated(quiet, bad):
    r = await quiet.intervene("tax", good="grain", per_unit=bad)
    assert r.status_code == 400, r.text
    r = await quiet.instructor("interventions", {
        "kind": "tax", "params": {"good": "grain", "per_unit": bad}, "schedule_day": 9})
    assert r.status_code == 400, r.text      # refused when scheduled, not at that night's close


async def test_a_tax_still_works_and_zero_repeals_it(quiet):
    ann, bob = quiet.students[0], quiet.students[1]
    await quiet.grant(ann, coins=2000, grain=5)
    await quiet.grant(bob, coins=2000, grain=0)
    assert (await quiet.intervene("tax", good="grain", per_unit=2)).status_code == 200
    await quiet.order(bob, "grain", "buy", 5, 9, ttl_days=2)
    sold = await quiet.order(ann, "grain", "sell", 5, 9)
    assert sold["coins_delta"] == 5 * (9 - 2)
    assert (await quiet.intervene("tax", good="grain", per_unit=0)).status_code == 200
    assert not ((await quiet.world()).market_rules.get("taxes") or {}).get("grain")
    await quiet.order(ann, "grain", "buy", 5, 9, ttl_days=2)
    sold = await quiet.order(bob, "grain", "sell", 5, 9)
    assert sold["coins_delta"] == 45


async def test_a_negative_smog_levy_is_refused(quiet):
    r = await quiet.intervene("smog_tax", per_unit=-3)
    assert r.status_code == 400, r.text
    assert (await quiet.intervene("smog_tax", per_unit=3)).status_code == 200


# -- antitrust pays the town's price, not a print a student made (finding 1 sideways) ---

async def test_antitrust_pays_inside_the_towns_band_not_at_a_printed_close(quiet):
    """Yesterday's close is only the day's last print, and two accounts can
    print anything. A forced sale paid 80% of it: corner a good, print a
    silly close, wait for the Crown to break you up, collect."""
    ann, bob = quiet.students[0], quiet.students[1]
    await quiet.grant(ann, coins=10_000, grain=41)
    await quiet.grant(bob, coins=10_000, grain=0)
    await quiet.order(bob, "grain", "buy", 1, 5000, ttl_days=2)       # the wash print
    assert (await quiet.order(ann, "grain", "sell", 1, 5000))["filled_qty"] == 1
    assert (await quiet.instructor("close-day")).status_code == 200
    before = (await quiet.player(ann)).coins
    r = await quiet.intervene("antitrust", player_id=ann["player_id"], good="grain",
                              divest_fraction=0.5)
    assert r.status_code == 200, r.text
    assert await quiet.held(ann, "grain") == 20
    async with quiet.factory() as db:
        world = await db.get(World, quiet.wid)
        _lo, hi = shops_svc.retail_band(world, "grain", (await town_states(db, world)).get("grain"))
    gained = (await quiet.player(ann)).coins - before
    assert 0 < gained <= 20 * hi
    assert gained < 20 * 100          # nowhere near 80% of the 5,000 print


@pytest.mark.parametrize("params", [
    {"divest_fraction": 1.5}, {"divest_fraction": -0.5}, {"divest_fraction": "half"},
    {"fine": -500}, {"fine": "lots"},
])
async def test_antitrust_parameters_are_validated(quiet, params):
    """A negative fine was a grant, and a fraction over 1 a 500."""
    ann = quiet.students[0]
    await quiet.grant(ann, coins=300, grain=10)
    r = await quiet.intervene("antitrust", player_id=ann["player_id"], good="grain", **params)
    assert r.status_code == 400, r.text
    assert (await quiet.player(ann)).coins == 300 and await quiet.held(ann, "grain") == 10


# -- a manual brief must not rewrite the world row from a stale copy (3, 17 sideways) ---

async def test_a_manual_brief_keeps_what_the_world_row_gained_while_it_was_sending(
        quiet, monkeypatch):
    """POST /instructor/digest/send takes no gate (it may wait on a model and
    a mail server). It then stamped `digest_sent_week` into the config it had
    read BEFORE the send, wiping anything written meanwhile: the nightly
    close's `last_close_date` (so the 05:04 safety-net run closed the world a
    second time) and the tick clock."""
    from app.services import email as email_svc

    real = email_svc.send_logged

    async def slow_send(db, msg, **kw):
        # the night's close and a market tick commit while the mail is going out
        async with quiet.factory() as other, other.begin():
            w = await other.get(World, quiet.wid)
            w.config = {**(w.config or {}), "last_close_date": "2031-01-01",
                        "market_tick": {"at": 123.0, "n": 99, "d": 0.5}}
            w.world_day += 1
        return await real(db, msg, **kw)

    monkeypatch.setattr(email_svc, "send_logged", slow_send)
    r = await quiet.instructor("digest/send")
    assert r.status_code == 200, r.text
    cfg = (await quiet.world()).config
    assert cfg.get("digest_sent_week", 0) >= 1
    assert cfg.get("last_close_date") == "2031-01-01"
    assert cfg.get("market_tick") == {"at": 123.0, "n": 99, "d": 0.5}


# -- the harbour's stock is one shared number (6, 12 sideways) --------------------------

async def _fishing_world(town) -> None:
    async with town.factory() as db, db.begin():
        w = await db.get(World, town.wid)
        w.fish_stock = 400      # under this world's capacity (480)


async def test_a_cast_takes_fish_from_the_committed_stock(quiet, monkeypatch):
    """Two anglers at once: each read the stock, each wrote stock minus its
    own haul, and the harbour lost only one haul. The stock is re-read under
    the world row's lock before it is used."""
    await _fishing_world(quiet)
    ann = quiet.students[0]
    await quiet.grant(ann, effort=40)
    monkeypatch.setattr(fun_svc, "hit_chance", lambda water, ratio: 1.0)
    monkeypatch.setattr(fun_svc, "_haul_size", lambda water, ratio, rng: 3)
    async with quiet.factory() as db:
        world = await db.get(World, quiet.wid)             # this request's (unlocked) copy
        player = await db.get(Player, uuid.UUID(ann["player_id"]))
        async with quiet.factory() as other, other.begin():   # a classmate's haul commits
            w = await other.get(World, quiet.wid)
            w.fish_stock -= 40
        out = await fun_svc.cast_line(db, world, player, "shallows")
        await db.commit()
    caught = len(out.get("fish") or [])
    assert caught == 3
    assert (await quiet.world()).fish_stock == 400 - 40 - caught


async def test_a_release_returns_fish_to_the_committed_stock(quiet, monkeypatch):
    await _fishing_world(quiet)
    ann = quiet.students[0]
    await quiet.grant(ann, effort=40)
    monkeypatch.setattr(fun_svc, "hit_chance", lambda water, ratio: 1.0)
    monkeypatch.setattr(fun_svc, "_haul_size", lambda water, ratio, rng: 3)
    r = await quiet.post(ann, "fishing/cast", {"water": "shallows"})
    assert r.status_code == 200, r.text
    catch_id = r.json()["catch_id"]
    assert (await quiet.world()).fish_stock == 397
    async with quiet.factory() as db:
        world = await db.get(World, quiet.wid)
        player = await db.get(Player, uuid.UUID(ann["player_id"]))
        async with quiet.factory() as other, other.begin():
            w = await other.get(World, quiet.wid)
            w.fish_stock -= 40
        await docks_svc.release(db, world, player, catch_id, None)
        await db.commit()
    assert (await quiet.world()).fish_stock == 397 - 40 + 3
    async with quiet.factory() as db:
        catch = await db.get(FishingCatch, uuid.UUID(catch_id))
        assert catch.released_qty == 3


# -- the shell's dev flag is the kit's own switch (finding 18) --------------------------

async def test_state_says_dev_only_when_the_kit_is_really_on(quiet, monkeypatch):
    """AGORA_ENV=dev without AGORA_DEV_TOOLS: every /dev route 404s, so the
    shell must not be told to draw the dev drawer."""
    ann = quiet.students[0]
    r = await quiet.client.get(quiet.url("state"), headers={"Authorization": f"Bearer {ann['token']}"})
    assert r.json()["world"]["dev"] is True          # the suite runs with the kit on
    monkeypatch.setattr(get_settings(), "dev_tools", False)
    r = await quiet.client.get(quiet.url("state"), headers={"Authorization": f"Bearer {ann['token']}"})
    assert r.status_code == 200 and r.json()["world"]["dev"] is False
    monkeypatch.setattr(get_settings(), "dev_tools", True)
    monkeypatch.setattr(get_settings(), "env", "prod")
    r = await quiet.client.get(quiet.url("state"), headers={"Authorization": f"Bearer {ann['token']}"})
    assert r.json()["world"]["dev"] is False


# -- one click, one day ------------------------------------------------------------------

async def test_a_double_clicked_close_closes_one_day(quiet):
    """The instructor's button can say which day it means to close. The second
    click of a double-click then finds that day already closed and is refused
    instead of closing the next one too."""
    day = (await quiet.world()).world_day
    r1 = await quiet.instructor("close-day", {"expected_day": day})
    assert r1.status_code == 200 and r1.json()["world_day"] == day
    r2 = await quiet.instructor("close-day", {"expected_day": day})
    assert r2.status_code == 400 and "already" in r2.json()["detail"]
    assert (await quiet.world()).world_day == day + 1
    # no body at all still closes (the worker, scripts and older clients)
    r3 = await quiet.instructor("close-day")
    assert r3.status_code == 200 and (await quiet.world()).world_day == day + 2


async def test_a_double_clicked_week_advance_moves_one_week(quiet):
    week = (await quiet.world()).current_week
    r1 = await quiet.instructor("advance-week", {"expected_week": week})
    assert r1.status_code == 200 and r1.json()["week"] == week + 1
    r2 = await quiet.instructor("advance-week", {"expected_week": week})
    assert r2.status_code == 400 and "already" in r2.json()["detail"]
    assert (await quiet.world()).current_week == week + 1
    r3 = await quiet.instructor("advance-week")
    assert r3.status_code == 200 and r3.json()["week"] == week + 2


# -- two tabs seating the day's visitor together must end with one row --------------------

async def test_two_tabs_opening_the_caravan_together_see_one_visitor(quiet, monkeypatch):
    """GET /haggle is a pure read (it previews the waiting visitor and stores
    nothing), so two tabs loading together write nothing at all. The POST that
    seats the visitor can still lose a race to another tab: the loser reads
    the winner's row instead of failing."""
    from app.models import HaggleSession
    from app.services import caravan as caravan_svc

    ann = quiet.students[0]
    pid = uuid.UUID(ann["player_id"])
    auth = {"Authorization": f"Bearer {ann['token']}"}
    one = await quiet.client.get(quiet.url("haggle"), headers=auth)
    two = await quiet.client.get(quiet.url("haggle"), headers=auth)
    assert one.status_code == 200 and one.json() == two.json() and one.json()["waiting"] is True
    async with quiet.factory() as db:
        assert not (await db.scalars(select(HaggleSession).where(
            HaggleSession.player_id == pid))).all()

    real = caravan_svc.sessions_today
    calls = {"n": 0}

    async def stale_first_look(db, world, player):
        calls["n"] += 1
        if calls["n"] == 1:
            # the other tab seats the visitor between this tab's look and its insert
            async with quiet.factory() as other, other.begin():
                w = await other.get(World, quiet.wid)
                p = await other.get(Player, pid)
                await caravan_svc.open_visitor(other, w, p)
            return []
        return await real(db, world, player)

    monkeypatch.setattr(caravan_svc, "sessions_today", stale_first_look)
    r = await quiet.client.post(quiet.url("haggle/open"), headers=auth)
    assert r.status_code == 200, r.text
    monkeypatch.setattr(caravan_svc, "sessions_today", real)
    assert r.json()["opened"] is False and r.json()["id"] == one.json()["id"]
    again = await quiet.client.get(quiet.url("haggle"), headers=auth)
    assert again.json()["id"] == r.json()["id"]          # the one visitor both tabs see
    async with quiet.factory() as db:
        assert len((await db.scalars(select(HaggleSession).where(
            HaggleSession.player_id == pid))).all()) == 1


async def test_two_tabs_opening_the_merchant_puzzle_together_share_one_run(quiet):
    """GET /merchant is a pure read now (a GET never writes): however many
    tabs open the page, no row is written and every tab sees the same voyage.
    The run's row is written by the first POST, under the player's lock."""
    ann = quiet.students[0]
    pid = uuid.UUID(ann["player_id"])
    from app.models import MerchantRun
    auth = {"Authorization": f"Bearer {ann['token']}"}
    first = await quiet.client.get(quiet.url("merchant"), headers=auth)
    second = await quiet.client.get(quiet.url("merchant"), headers=auth)
    assert first.status_code == 200 and second.status_code == 200, first.text
    assert first.json() == second.json() and first.json()["completed"] is False
    async with quiet.factory() as db:
        assert (await db.scalars(select(MerchantRun).where(
            MerchantRun.player_id == pid))).all() == []
    ports = first.json()["ports"]
    legs = [{"port": p, "buy": {}} for p in ports[:-1]]
    r = await quiet.client.post(quiet.url("merchant/submit"), headers=auth, json={"legs": legs})
    assert r.status_code == 200, r.text
    async with quiet.factory() as db:
        rows = (await db.scalars(select(MerchantRun).where(MerchantRun.player_id == pid))).all()
        assert len(rows) == 1 and rows[0].completed
    assert (await quiet.client.get(quiet.url("merchant"), headers=auth)).json()["completed"] is True


# -- tonight's three close runs must agree on what "today" is (3, 17 sideways) ----------

async def test_the_close_stamp_is_the_utc_date_whatever_the_hosts_timezone(quiet, monkeypatch):
    """The nightly job runs at 04:59 UTC and again at 05:04 and 05:14 as a
    safety net; the stamp `last_close_date` is how the later runs know the
    world already closed. It was the HOST's local date. On a worker with TZ
    set to a US zone, 04:59 UTC and 05:04 UTC fall on different local dates,
    so the safety net closed every world twice a night."""
    import time
    from datetime import datetime, timezone

    from app import worker

    # a zone whose local date differs from the UTC date right now
    zone = "Etc/GMT+12" if datetime.now(timezone.utc).hour < 12 else "Etc/GMT-14"
    monkeypatch.setenv("TZ", zone)
    time.tzset()
    try:
        utc_today = datetime.now(timezone.utc).date().isoformat()
        assert datetime.now().date().isoformat() != utc_today      # the premise
        day = (await quiet.world()).world_day
        assert await worker.daily_market_close({}) == 1
        assert (await quiet.world()).config["last_close_date"] == utc_today
        assert await worker.daily_market_close({}) == 0
        assert (await quiet.world()).world_day == day + 1
    finally:
        monkeypatch.undo()
        time.tzset()


# -- the paper must never stop the close (finding 3's "the day is lost") ----------------

async def test_a_failed_edition_write_does_not_lose_the_day(quiet, monkeypatch):
    """`build_edition_safe` promised never to stop the close, with a bare
    try/except around a flush. A failed flush leaves the transaction unusable
    (on Postgres every later statement answers "transaction is aborted"), so
    swallowing the error only moved the failure to the next line: the close
    rolled back, on every retry, and the world skipped the day. The paper is
    now printed inside its own savepoint."""
    from app.models import CrierEdition
    from app.services import crier as crier_svc

    real = crier_svc.build_edition

    async def clashing(db, world, day, **kw):
        data = await real(db, world, day, **kw)
        db.add(CrierEdition(world_id=world.id, world_day=day, data=data))   # the row the
        await db.flush()                                                     # caller adds too
        return data

    monkeypatch.setattr(crier_svc, "build_edition", clashing)
    day = (await quiet.world()).world_day
    r = await quiet.instructor("close-day")
    assert r.status_code == 200, r.text
    w = await quiet.world()
    assert w.world_day == day + 1 and w.config.get("last_close_date")
    assert len(await quiet.events("daily_close")) == 1


async def test_two_readers_opening_an_old_paper_together_both_get_it(quiet, monkeypatch):
    """A day that closed before the paper was stored is printed on first
    open. Two readers opening it together both printed it; the second insert
    hit the one-per-day key and that reader got a 500."""
    from app.models import CrierEdition
    from app.services import crier as crier_svc
    from sqlalchemy import delete

    assert (await quiet.instructor("close-day")).status_code == 200
    day = (await quiet.world()).world_day - 1
    async with quiet.factory() as db, db.begin():       # as if it closed before the paper existed
        await db.execute(delete(CrierEdition).where(CrierEdition.world_id == quiet.wid))
    real = crier_svc.edition_row
    calls = {"n": 0}

    async def stale_first_look(db, world, d):
        calls["n"] += 1
        if calls["n"] == 1:
            async with quiet.factory() as other, other.begin():   # the other reader prints it
                await crier_svc.open_edition(other, await other.get(World, quiet.wid), d)
            return None
        return await real(db, world, d)

    monkeypatch.setattr(crier_svc, "edition_row", stale_first_look)
    ann = quiet.students[0]
    r = await quiet.post(ann, f"crier/editions/{day}/open")
    assert r.status_code == 200, r.text
    async with quiet.factory() as db:
        assert len((await db.scalars(select(CrierEdition).where(
            CrierEdition.world_id == quiet.wid, CrierEdition.world_day == day))).all()) == 1


# -- every route that writes a classmate's rows really arrives exclusive -----------------

async def test_the_rest_of_the_gate_table_through_real_requests(quiet, monkeypatch):
    """test_hardening_locks checks gather, an order, the pulse and an
    intervention. The other entries of deps' route table are matched by path
    TEMPLATE, which only exists once the router has run: prove each one
    through a real request (a typo in a template silently degrades an
    exclusive route to shared)."""
    from app.services import locking

    calls: list[bool] = []
    real = locking.enter_world

    async def spy(db, world, *, exclusive=False, upgrade=True, lock_row=False):
        if upgrade and not lock_row:        # the dependency's call, not a service's
            calls.append(exclusive)
        return await real(db, world, exclusive=exclusive, upgrade=upgrade, lock_row=lock_row)

    ann, bob = quiet.students[0], quiet.students[1]
    await quiet.client.get(quiet.url("state"), headers={"Authorization": f"Bearer {ann['token']}"})
    await quiet.grant(bob, coins=500, grain=10)
    placed = await quiet.order(ann, "grain", "buy", 1, 2, ttl_days=2)
    r = await quiet.post(bob, "shop", {"good_id": "grain", "price": 9, "qty": 3})
    assert r.status_code == 200, r.text
    monkeypatch.setattr(locking, "enter_world", spy)

    r = await quiet.client.delete(quiet.url(f"orders/{placed['order_id']}"),
                                  headers={"Authorization": f"Bearer {ann['token']}"})
    assert r.status_code == 200 and calls == [True], (r.text, calls)
    r = await quiet.post(ann, f"shops/{bob['player_id']}/buy", {"good_id": "grain", "qty": 1})
    assert r.status_code == 200 and calls == [True, True], (r.text, calls)
    r = await quiet.client.post(f"/dev/worlds/{quiet.world_id}/grant", json={"coins": 5},
                                headers={"Authorization": f"Bearer {ann['token']}"})
    assert r.status_code == 200 and calls == [True, True, True], (r.text, calls)
    # own-rows requests stay shared ...
    r = await quiet.post(bob, "shop", {"good_id": "grain", "price": 9, "qty": 2})
    assert r.status_code == 200 and calls[3:] == [False], (r.text, calls)
    # ... and the two slow instructor routes take no gate at all in the dependency
    r = await quiet.instructor("interventions/preview", {"kind": "stimulus", "params": {}})
    assert r.status_code == 200 and len(calls) == 4, (r.text, calls)
    r = await quiet.instructor("digest/send")
    assert r.status_code == 200 and len(calls) == 4, (r.text, calls)
