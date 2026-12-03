"""Numbers round (economy side): every number on screen is true.

1. One price-tag recommendation per good per day, from every route.
2. One night's ledger at dawn whose net is the purse's own change.
3. The Ring and the Caravan quote the live Market number, sized from the real ratio.
4. Coppers buy no Market Wars points.
5. Stock like last time; a bold push is a real gamble.
"""
from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select

from app import template as T
from app.models import EconEvent, Player, World
from app.services import rush as rush_svc
from app.services import rush_questions as rq
from app.services import rushfolk
from app.services import shops as shops_svc
from tests.test_stage5 import (_act, _close, _day_one_done, _get, _grant, _pin, _post, _row,
                               _session, _stock)

pytestmark = pytest.mark.anyio


def _tag_of(rows, good="bread"):
    return next(x for x in rows if x["good_id"] == good)["suggest"]


async def _world(game) -> World:
    async with game["session_factory"]() as db:
        return await db.get(World, uuid.UUID(game["world_id"]))


async def _serve_all(game, who, sid, budgets: list[int]):
    """Pin each customer to a budget and ring them up at the tag (or let them go)."""
    for i, b in enumerate(budgets):
        s = await _session(game, sid)
        if s.status != "open" or i >= len(s.customers):
            break
        cur = await _pin(game, sid, i, budget=b, good_id="bread", qty=1)
        action = "ring" if cur["kind"] == "buy" else "next"
        r = await _act(game, who, sid, i, action)
        if r.get("done"):
            break


async def _finish(game, who, sid) -> dict:
    return await _post(game, who, "shop/rush/finish", {"session_id": sid})


# -- 1. one tag per good per day ----------------------------------------------------------

async def test_one_tag_from_every_route_for_a_whole_day(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _stock(game, alice, price=150, qty=6)
    front = await _get(game, alice, "shop/front")
    tag = _tag_of(front["shelves"])
    pays = {g["good_id"]: g for g in (await _get(game, alice, "shop/pays"))["goods"]}
    assert pays["bread"]["suggest"] == tag["tag"]
    assert tag["day"] == (await _world(game)).world_day
    assert tag["source"] in ("walk_ins", "your_crowd") and tag["basis"]
    # the rush: the counter's shelves carry the same object, on start and on every act
    s = await _post(game, alice, "shop/rush")
    sid = s["session_id"]
    assert _tag_of(s["shelves"]) == tag
    budgets = [400] * 12
    last = None
    for i, b in enumerate(budgets):
        cur = await _pin(game, sid, i, budget=b, good_id="bread", qty=1)
        if cur["kind"] != "buy":
            continue
        last = await _act(game, alice, sid, i, "ring")
        if last["shelves"]:
            assert _tag_of(last["shelves"]) == tag
        if last.get("done"):
            break
    # the shelf has emptied; the reveal's "next" is still today's tag
    curves = (await _finish(game, alice, sid)).get("curves") or {}
    if "bread" in curves:
        assert curves["bread"]["suggest_next"]["tag"] == tag["tag"]
        assert curves["bread"]["tomorrow_line"]
    # after the rush, with the shelf bare, the pack good and the shop agree
    await _grant(game, alice, goods={"bread": 2})
    front = await _get(game, alice, "shop/front")
    rows = front["shelves"] + front["stockable"]
    assert any(x["good_id"] == "bread" and x["suggest"]["tag"] == tag["tag"] for x in rows)
    pays = {g["good_id"]: g for g in (await _get(game, alice, "shop/pays"))["goods"]}
    assert pays["bread"]["suggest"] == tag["tag"]


async def test_the_walk_in_fallback_is_never_under_what_stalls_sell_at(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    world = await _world(game)
    snap = (world.config or {}).get(shops_svc.DAY_OPEN_KEY)
    assert snap and snap["day"] == world.world_day     # the close stored the opening
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            me = await db.get(Player, uuid.UUID(alice["player_id"]))
            ref = int(snap["goods"]["bread"]["ref"])
            sensible = rushfolk.sensible_tag(ref, "bread", snap["goods"]["bread"]["mood"])
            for asks, pays in ((sensible * 2, sensible), (max(1, sensible // 3), 1)):
                goods = {**snap["goods"], "bread": {**snap["goods"]["bread"],
                                                    "asks": asks, "pays": pays}}
                world.config = {**world.config,
                                shops_svc.DAY_OPEN_KEY: {"day": world.world_day, "goods": goods}}
                tag = (await shops_svc.day_tag(db, world, me, ["bread"]))["bread"]
                assert tag["source"] == "walk_ins"
                assert asks <= tag["tag"] and tag["tag"] >= pays
                assert tag["tag"] <= max(asks, -(-asks * 16 // 10))
                assert "pay more than the stalls" in tag["basis"]


async def test_tomorrows_tag_is_built_from_the_crowd_you_met(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _stock(game, alice, price=40, qty=12)
    s = await _post(game, alice, "shop/rush")
    sid = s["session_id"]
    budgets = [300, 260, 240, 220, 200, 180, 150, 120]
    await _serve_all(game, alice, sid, budgets)
    await _finish(game, alice, sid)
    await _close(game)
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        me = await db.get(Player, uuid.UUID(alice["player_id"]))
        crowd = await shops_svc.own_crowd(db, world, me)
        tags = await shops_svc.day_tag(db, world, me, ["bread"])
    bread = crowd["met"].get("bread") or []
    assert len(bread) >= shops_svc.OWN_CROWD_MIN
    assert tags["bread"]["source"] == "your_crowd" and tags["bread"]["confidence"] == "steady"
    best = shops_svc._best_for_crowd(bread)
    assert best == 180              # 180 x 6 takes more than any other steady tag
    assert tags["bread"]["tag"] >= best
    assert "From your own crowd" in tags["bread"]["basis"]
    # today's rushes never move today's tag: run one and ask again
    front = await _get(game, alice, "shop/front")
    before = next((x["suggest"] for x in front["shelves"] + front["stockable"]
                   if x["good_id"] == "bread"), None)
    if before:
        await _stock(game, alice, price=40, qty=6)
        s = await _post(game, alice, "shop/rush")
        await _serve_all(game, alice, s["session_id"], [900] * 4)
        await _finish(game, alice, s["session_id"])
        front = await _get(game, alice, "shop/front")
        after = next((x["suggest"] for x in front["shelves"] + front["stockable"]
                      if x["good_id"] == "bread"), None)
        if after:
            assert after["tag"] == before["tag"]


def test_the_reveals_steady_tag_sentence_agrees_with_its_dots():
    # a crate rush: budgets as the dots draw them, the supplier owed 214 a loaf
    met = [{"budget": b, "qty": q, "good_id": "bread", "sold_qty": 0, "paid": 0}
           for b, q in ((868, 1), (858, 2), (658, 1), (479, 2), (451, 1), (411, 2))]
    stock = 8
    price, revenue = rq.sweet_spot(met, stock, 0)
    # check against a brute force over the dots: the best gross steady tag
    best = max((p * min(stock, rq.wanted(met, p)), p) for p in {c["budget"] for c in met})
    assert (revenue, price) == best
    assert price == 411 and revenue == 411 * 8


async def test_the_reveal_reports_a_steady_tag_gross_for_gross(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _stock(game, alice, price=20, qty=8)
    s = await _post(game, alice, "shop/rush")
    sid = s["session_id"]
    await _serve_all(game, alice, sid, [90, 80, 70, 60, 50, 40, 30, 25])
    reveal = await _finish(game, alice, sid)
    cv = (reveal.get("curves") or {}).get("bread")
    assert cv is not None and cv["steady"] is not None
    assert cv["steady"]["beats_you"] == (cv["steady"]["revenue"] > cv["your_revenue"])
    assert cv["beat_single_tag"] == (cv["your_revenue"] > cv["steady"]["revenue"])
    # from the same dots the chart draws (each customer's budget and how many they wanted)
    dots = [{"budget": c["budget"], "qty": c["qty"]} for c in reveal["customers"]
            if c["good_id"] == "bread"]
    assert sorted((d["budget"] for d in dots), reverse=True) == cv["budgets"]
    price, revenue = rq.sweet_spot(dots, cv["stock_start"], 0)
    assert (cv["steady"]["price"], cv["steady"]["revenue"]) == (price, revenue)
    assert cv["sweet_spot"]["price"] == price and cv["sweet_spot"]["revenue"] == revenue


# -- 2. one night's ledger ----------------------------------------------------------------

async def test_the_dawn_ledger_nets_to_the_purse_change(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _stock(game, alice, price=60, qty=10)
    s = await _post(game, alice, "shop/rush")
    sid = s["session_id"]
    await _serve_all(game, alice, sid, [300] * 5)
    await _finish(game, alice, sid)
    # some left on the shelf for the overnight shoppers; and a Market sale
    await _close(game)
    dawn = await _get(game, alice, "dawn")
    ledger = dawn["ledger"]
    keys = [l["key"] for l in ledger["lines"]]
    assert len(keys) == len(set(keys))                          # each line once
    assert ledger["purse_before"] is not None and ledger["purse_after"] is not None
    assert ledger["net"] == ledger["purse_after"] - ledger["purse_before"]
    assert sum(l["amount"] for l in ledger["lines"]) == ledger["net"]
    if dawn["till"]["rush"]["tips"]:
        tips = next(l for l in ledger["lines"] if l["key"] == "tips")
        assert tips["amount"] == dawn["till"]["rush"]["tips"]
        rush = next(l for l in ledger["lines"] if l["key"] == "rush")
        assert rush["amount"] == dawn["till"]["rush"]["total"]     # tips stated once, apart
    if dawn["till"]["rent"]:
        rent = next(l for l in ledger["lines"] if l["key"] == "rent")
        assert rent["amount"] == -dawn["till"]["rent"]["coins"]
    st = dawn["standing"]
    if st["leader"] is not None and st["rank"] is not None:
        assert st["leader"]["gap"] >= 0 and st["rank"] >= 1


async def test_a_crate_rush_puts_the_suppliers_share_on_its_own_line(game, monkeypatch):
    from tests.test_stage5 import _bare, _tokens

    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    monkeypatch.setattr(rush_svc, "rush_limit", lambda p: 0)
    await _bare(game, alice)
    await _tokens(game, alice, 2)
    st = (await _get(game, alice, "shop/front"))["rush"]
    crate = st["consignment"]
    assert crate is not None
    s = await _post(game, alice, "shop/rush", {"use_token": True, "consign": True})
    sid = s["session_id"]
    for i in range(3):
        cur = await _pin(game, sid, i, budget=crate["tag"] + 50, good_id=crate["good_id"],
                         qty=1, tip_pct=0)
        if cur["kind"] == "buy":
            await _act(game, alice, sid, i, "ring")
    await _finish(game, alice, sid)
    await _close(game)
    ledger = (await _get(game, alice, "dawn"))["ledger"]
    keys = [l["key"] for l in ledger["lines"]]
    assert keys.count("supplier") == 1
    sup = next(l for l in ledger["lines"] if l["key"] == "supplier")
    assert sup["amount"] < 0 and "share of the crate" in sup["label"]
    assert ledger["net"] == ledger["purse_after"] - ledger["purse_before"]


async def test_a_front_leased_today_shares_only_in_sales_after_the_lease(game):
    from app.services import shopfront, shopkit
    from tests.test_stage5 import _sale

    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _stock(game, alice, price=60, qty=2)
    await _sale(game, alice, 5000)                         # before the lease
    grand = next(f for f in shopkit.FRONT_ORDER if shopkit.rent_terms(f)["share_pct"])
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            me = await db.get(Player, uuid.UUID(alice["player_id"]))
            from app.services.common import emit
            await emit(db, world, "front_moved", {"from": "front_base", "to": grand},
                       actor=me.id)
    await _sale(game, alice, 1000)                         # after it
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        me = await db.get(Player, uuid.UUID(alice["player_id"]))
        bill = await shopfront.night_bill(db, world, me, grand, world.world_day, 6000)
    t = shopkit.rent_terms(grand)
    assert bill["takings"] == 1000 and bill["before_lease"] == 5000
    assert bill["due"] == t["fixed"] + 1000 * t["share_pct"] // 100


# -- 4. coppers buy no Wars points --------------------------------------------------------

async def test_an_achievement_bought_with_coppers_grants_unscored_renown(game):
    from app.services import fun

    alice = game["students"][0]
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            me = await db.get(Player, uuid.UUID(alice["player_id"]))
            before = int(me.renown or 0)
            for ach in ("patron", "first_patron"):
                await fun.award(db, world, me, ach)
            after = int(me.renown or 0)
    assert after > before                                   # rank still climbs
    async with game["session_factory"]() as db:
        rows = (await db.scalars(select(EconEvent).where(
            EconEvent.kind == "renown",
            EconEvent.actor_player_id == uuid.UUID(alice["player_id"])))).all()
    bought = [e.payload for e in rows
              if str((e.payload or {}).get("reason", "")).startswith("achievement:")
              and e.payload["reason"].split(":", 1)[1] in fun.BOUGHT_ACHIEVEMENTS]
    assert len(bought) == 2
    assert all(p["amount"] == 0 and p["unscored"] > 0 for p in bought)


# -- 5. stock like last time; the bold push ----------------------------------------------

async def test_stock_like_last_time_refills_from_the_pack_at_todays_tag(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=6)
    plan = await _get(game, alice, "shop/restock")
    assert plan["session_id"] is not None
    await _grant(game, alice, goods={"bread": 3})
    plan = await _get(game, alice, "shop/restock")
    line = next(x for x in plan["lines"] if x["good_id"] == "bread")
    front = await _get(game, alice, "shop/front")
    tag = next(x["suggest"]["tag"] for x in front["shelves"] + front["stockable"]
               if x["good_id"] == "bread")
    assert line["tag"] == tag and line["want"] == 6
    on = line["on_shelf"]
    assert line["qty"] == min(6, on + 3)
    if on + 3 < 6:
        assert plan["short"] and plan["short"][0]["want"] == 6
    coins = (await _row(game, alice)).coins
    done = await _post(game, alice, "shop/restock")
    assert done["done"] is True
    front = await _get(game, alice, "shop/front")
    shelf = next(x for x in front["shelves"] if x["good_id"] == "bread")
    assert shelf["price"] == tag and shelf["qty"] == line["qty"]
    assert (await _row(game, alice)).coins == coins              # no coppers move


def _cust(budget, tells=None, touchy=False):
    c = {"i": 3, "budget": budget, "type": "regular", "persona": "x", "stretch": 0.0,
         "touchy": touchy, "lowball": 0.5, "qty": 1, "good_id": "bread"}
    cur = {"tag": 100, "kind": "buy", "push": rushfolk.push_prices(100),
           "tells": tells or [{"id": "poker_face", "about": "purse"}]}
    return c, cur


def test_a_bold_push_is_judged_against_the_purse_times_the_give():
    """Pushfix (replaces the numbers round's "unvouched purse" rule, which made
    a bold push at Pip's tag nearly always fail): the ask is judged against the
    purse times the customer's hidden give (rushfolk.PUSH_GIVE)."""
    perks = {"stretch_pct": 0}
    p = rushfolk.push_prices(100)
    # an easygoing customer with give: a bold ask lands past a purse the tag sits on
    c, cur = _cust(101)
    cur["give"] = 1.2
    out = rush_svc._resolve(c, cur, "push", perks, p["bold"])
    assert out["push"] == "landed" and out["unit"] == p["bold"] and out["reach"] == 121
    # a prickly one with a deep purse can still refuse: they pay the tag
    c, cur = _cust(150, tells=[{"id": "fat_purse", "about": "purse"}], touchy=True)
    cur["give"] = 0.7
    out = rush_svc._resolve(c, cur, "push", perks, p["bold"])
    assert out["push"] == "missed" and out["unit"] == 100 and not out.get("knocked")
    # ...and walks only when a temper tell warned of it and the ask was past the purse
    c, cur = _cust(110, touchy=True)
    cur["give"] = 0.7
    assert rush_svc._resolve(c, cur, "push", perks, p["bold"])["push"] == "missed"
    cur["tells"] = cur["tells"] + [{"id": "foot_tapping", "about": "temper"}]
    out = rush_svc._resolve(c, cur, "push", perks, p["bold"])
    assert out["push"] == "walked" and not out["sold"]
    # a haggler who would not even have paid a little more squeezes back, a little
    c, cur = _cust(102)
    c["haggle"] = True
    cur["give"] = 1.0
    out = rush_svc._resolve(c, cur, "push", perks, p["bold"])
    assert out["knocked"] and out["unit"] == rushfolk.knocked_price(100) == 94
    # a small ask ("a little more") that misses pays the tag, never less, and
    # never sends anyone out, prickly and warned or not
    for touchy in (False, True):
        c, cur = _cust(101, touchy=touchy)
        c["haggle"] = True
        cur["give"] = 0.6
        cur["tells"] = cur["tells"] + [{"id": "foot_tapping", "about": "temper"}]
        out = rush_svc._resolve(c, cur, "push", perks, p["nudge"])
        assert out["push"] == "missed" and out["unit"] == 100 and not out.get("knocked")
    # an easygoing customer is never refused "a little more" the purse covers
    c, cur = _cust(110)
    cur["give"] = 0.8
    assert rush_svc._resolve(c, cur, "push", perks, p["nudge"])["push"] == "landed"


def test_every_good_has_a_seller_for_the_template():
    # guard: the restock and crate paths look goods up in the template
    assert all(g in T.GOODS for g in T.GOOD_SELLERS)


def test_a_request_that_waited_on_the_server_gives_the_rush_its_seconds_back():
    from datetime import datetime, timedelta, timezone

    from app.models import RushSession

    now = datetime.now(timezone.utc)
    s = RushSession(started_at=now - timedelta(seconds=20), duration_s=60, context={},
                    current=None, status="open")
    before = rush_svc._elapsed(s, now)
    # a request that arrived 12 seconds before it was handled
    assert rush_svc._credit_stall(s, now.timestamp() - 12.0, now) == 12.0
    assert abs(rush_svc._elapsed(s, now) - (before - 12.0)) < 0.01
    # an ordinary request (under STALL_S) costs the clock as usual
    assert rush_svc._credit_stall(s, now.timestamp() - 0.4, now) == 0.0
    # never more than STALL_TOTAL_S in one rush
    rush_svc._credit_stall(s, now.timestamp() - 100.0, now)
    assert s.context["paused_s"] == rush_svc.STALL_TOTAL_S


def test_the_patrons_wall_only_quotes_gifts_that_can_be_made():
    from app.services.patron import path_past

    # a lamp only ties a lamp (ties go to the earlier gift): the bench passes
    assert path_past({"lamp"}, 1200, 1200)["coins"] == 2500
    # from nothing, the lamp and the bench together pass a 1,200 lamp
    p = path_past(set(), 0, 1200)
    assert p["coins"] == 3700 and p["gifts"] == ["Street Lamp", "Bench"]
    assert p["line"] == "The Street Lamp and the Bench, 3,700 in all, would do it."
    # every fixture owned: whole stone steps
    assert path_past({"lamp", "bench", "well", "clock", "statue"}, 32700, 34000)["coins"] == 2000
    assert path_past(set(), 5000, 1200) is None
