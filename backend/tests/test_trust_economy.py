"""Trust round, the economy's half: every number on a shop, rush, Caravan,
kit and dawn payload is one of the two live Market numbers (what the Market
pays, what its stalls sell at), the one tag recommendation, or a figure the
ledger can prove. See scratchpad fun/trust/directives.md, workstreams 1-6."""
from __future__ import annotations

import math
import uuid

import pytest

from app.models import Player, World
from app.services import prices as prices_svc
from app.services import rush as rush_svc
from app.services import rush_questions as rq
from app.services import shops as shops_svc
from tests.test_final_fix_economy import _order
from tests.test_stage5 import (_act, _bare, _close, _day_one_done, _get, _grant, _pin, _post,
                               _session, _set, _stock, _tokens)

pytestmark = pytest.mark.anyio


async def _quotes(game) -> dict:
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        return await prices_svc.quotes(db, world)


async def _book_bread(game, bid: int, ask: int):
    """A classmate's resting bid and ask on bread: the live Market numbers."""
    bob = game["students"][1]
    await _grant(game, bob, coins=5000, goods={"bread": 3})
    await _order(game, bob, good_id="bread", side="buy", price=bid, qty=1)
    await _order(game, bob, good_id="bread", side="sell", price=ask, qty=1)


# -- 1. one vocabulary for the Market's price -----------------------------------------------

async def test_shop_payloads_name_only_the_two_live_market_numbers(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _stock(game, alice, price=150, qty=12)
    await _book_bread(game, bid=90, ask=170)
    q = (await _quotes(game))["bread"]
    assert (q["market_pays"], q["market_asks"]) == (90, 170)
    front = await _get(game, alice, "shop/front")
    shelf = next(x for x in front["shelves"] if x["good_id"] == "bread")
    assert (shelf["market_pays"], shelf["market_asks"]) == (90, 170)
    sug = shelf["suggest"]
    assert (sug["market_pays"], sug["market_asks"]) == (90, 170)
    pays = next(g for g in (await _get(game, alice, "shop/pays"))["goods"]
                if g["good_id"] == "bread")
    assert (pays["market_pays"], pays["market_asks"]) == (90, 170)
    assert pays["suggest_basis"] == sug["basis"] and pays["suggest_confidence"] == sug["confidence"]
    # every Market number the copy names is one of the two live ones
    allowed = {q["market_pays"], q["market_asks"], sug["tag"]}
    for text in (sug["basis"], pays["line"]):
        for word in text.replace(",", " ").replace(":", " ").replace(".", " ").split():
            if word.isdigit() and int(word) > 20:
                assert int(word) in allowed, (word, text)


async def test_a_shopper_who_says_match_the_market_means_the_cheapest_stall_live(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _stock(game, alice, price=400, qty=12)
    await _book_bread(game, bid=90, ask=170)
    s = await _post(game, alice, "shop/rush")
    row = await _session(game, s["session_id"])
    assert row.context["rivals"]["bread"] == {"name": "the Market", "price": 170}
    assert row.context["live"]["bread"] == {"market_pays": 90, "market_asks": 170}
    # the callback floor is what the Market pays, live
    assert rush_svc._callback_floor(row, "bread") == 90


async def test_the_caravan_measures_a_deal_against_the_right_side_of_the_book(game):
    alice = game["students"][0]
    await _book_bread(game, bid=90, ask=170)
    await _grant(game, alice, coins=3000, goods={"bread": 30})
    h = await _post(game, alice, "haggle/open")
    q = (await _quotes(game)).get(h["good"]) or {}
    side_key = "market_pays" if h["side"] == "npc_buys" else "market_asks"
    assert h["market_side"] == side_key
    if q.get(side_key):
        assert h["market_ref"] == h["going"] == q[side_key]


# -- 2. one tag recommendation ---------------------------------------------------------------

async def test_the_recommendation_is_held_in_the_band_and_fixed_for_the_day(game, monkeypatch):
    """Numbers round: the tag is held inside [Market pays, 1.6 x stalls] as the
    day OPENED (the close stores those numbers), and a board that moves during
    the day does not move it."""
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _stock(game, alice, price=150, qty=20)

    def shelf_tag(front):
        return next(x for x in front["shelves"] if x["good_id"] == "bread")["suggest"]

    before = shelf_tag(await _get(game, alice, "shop/front"))
    await _book_bread(game, bid=20, ask=40)
    after = shelf_tag(await _get(game, alice, "shop/front"))
    assert after["tag"] == before["tag"] and after["basis"] == before["basis"]
    assert after["source"] == "walk_ins" and after["confidence"] == "rough"
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        snap = (world.config or {}).get(shops_svc.DAY_OPEN_KEY) or {}
    if int(snap.get("day", -1)) == int(after["day"]):
        opened = snap["goods"]["bread"]
        if opened.get("asks"):
            assert opened["asks"] <= after["tag"] <= math.ceil(
                opened["asks"] * shops_svc.SUGGEST_BAND_TOP)
    assert str(after["tag"]) in after["basis"] and after["basis"] == after["line"]


async def test_too_few_customers_names_no_sweet_spot(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _stock(game, alice, price=150, qty=2)
    s = await _post(game, alice, "shop/rush")
    sid = s["session_id"]
    for i in range(2):
        await _pin(game, sid, i, budget=700)
        await _act(game, alice, sid, i, "ring")
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    cv = reveal["curves"]["bread"]
    assert cv["sweet_spot"]["price"] == 0 and cv["sweet_reason"] == "too_few"
    assert cv["sweet_spot"]["above_tag"] is False
    # and no question is built from it
    assert reveal["question"] is None or reveal["question"]["shape"] not in (
        "revenue_test", "elasticity_two_tags")


def test_the_sweet_spot_needs_five_customers_and_four_units():
    met = [{"budget": b, "qty": 1} for b in (300, 200, 150, 120, 100)]
    assert rq.sweet_ok(met, 4) and not rq.sweet_ok(met, 3) and not rq.sweet_ok(met[:4], 10)


# -- 3. the callback -------------------------------------------------------------------------
# (the full flow is tests/test_stage5.py::test_a_too_dear_tag_can_be_called_back_once...)

async def test_a_walk_with_no_choice_says_why_and_keeps_the_streak(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _stock(game, alice, price=400, qty=12)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    await _pin(game, sid, 0, budget=500)
    await _act(game, alice, sid, 0, "ring")
    floor = rush_svc._callback_floor(await _session(game, sid), "bread")
    cur = await _pin(game, sid, 1, budget=max(1, floor - 1))
    assert cur["kind"] == "walk" and "lower" not in cur
    v = await _get(game, alice, f"shop/rush/{sid}")
    assert v["customer"]["actions"] == ["next"] and v["customer"]["opening"]["why"]
    r = await _act(game, alice, sid, 1, "next")
    assert r["streak"] == 1


# -- 5. the dawn ledger: a crate's supplier is never the student's takings -------------------

async def test_the_dawn_shows_the_suppliers_share_and_one_takings_figure(game, monkeypatch):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _bare(game, alice)
    await _tokens(game, alice, 1)
    s = await _post(game, alice, "shop/rush", {"use_token": True, "consign": True})
    crate, sid = s["consignment"], s["session_id"]
    for i in range(3):
        await _pin(game, sid, i, budget=crate["tag"] * 2)
        await _act(game, alice, sid, i, "ring")
    await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    await _close(game)
    dawn = await _get(game, alice, "dawn")
    till = (dawn.get("report") or dawn)["till"]
    assert till["rush"]["total"] == 3 * crate["tag"]
    assert till["rush"]["supplier"] == 3 * crate["wholesale"]
    assert till["rush"]["supplier_name"] == crate["supplier"]["name"]
    assert till["rush"]["kept"] == 3 * (crate["tag"] - crate["wholesale"])
    assert till["takings"] == till["rush"]["kept"] + till["total"]
    if till.get("rent") and till["rent"].get("takings") is not None:
        assert till["rent"]["takings"] == till["takings"]


# -- 6. small traps --------------------------------------------------------------------------

async def test_a_grade_past_the_cap_says_it_adds_nothing(game):
    alice = game["students"][0]
    await _grant(game, alice, coins=500_000, renown=50_000)
    for pid in ("awning_gold", "fountain_small", "easel"):
        await _post(game, alice, "shop/kit/buy", {"id": pid})
        kit = await _get(game, alice, "shop/kit")
        if pid not in kit["equipped"]:
            await _post(game, alice, "shop/kit/equip", {"id": pid})
    for _ in range(12):
        kit = await _get(game, alice, "shop/kit")
        if kit["perks"]["walk_ins"] >= kit["perk_caps"]["walk_ins"]:
            break
        up = next((p for p in kit["pieces"] if p["equipped"] and p["next_grade"]
                   and p["next_grade"]["adds"]), None)
        if up is None:
            break
        await _post(game, alice, "shop/kit/grade", {"id": up["id"]})
    kit = await _get(game, alice, "shop/kit")
    assert kit["perks"]["walk_ins"] == kit["perk_caps"]["walk_ins"]
    capped = [p for p in kit["pieces"] if p["equipped"] and p["next_grade"]
              and p["next_grade"]["perk"]["kind"] == "walk_ins"]
    assert capped and all(p["next_grade"]["capped"] and p["next_grade"]["adds"] == {}
                          and p["next_grade"]["cap_note"] == "Adds nothing: walk-ins are "
                          "already at the cap of 10." for p in capped)
    # swapping the gilded awning for a plain one would lose walk-ins: it says so
    green = next(p for p in kit["pieces"] if p["id"] == "awning_green")
    assert green["adds"] == {"walk_ins": -2} and not green["capped"]
    # a recolour of the awning on show adds nothing and says whose look it copies
    bob = game["students"][1]
    await _grant(game, bob, coins=5000)
    await _post(game, bob, "shop/kit/buy", {"id": "awning_striped"})
    kit = await _get(game, bob, "shop/kit")
    green = next(p for p in kit["pieces"] if p["id"] == "awning_green")
    assert green["adds"] == {} and green["capped"]
    assert green["recolour_of"]["id"] == "awning_striped"
    assert green["cap_note"].startswith("A new look, the same perk as your")


async def test_the_prize_cart_cannot_be_called_by_a_purse_that_cannot_finish_it(game):
    from app.services import ring as ring_svc

    ann = game["students"][0]
    assert ring_svc.prize_reach(1000) == 700
    await _set(game, ann, coins=1)
    ring = await _get(game, ann, "ring")
    p = ring.get("prize")
    if p is None:
        pytest.skip("no prize cart this week in the fixture")
    assert p["can_call"] is False and p["short"] > 0
    await _post(game, ann, "ring/prize", expect=400)
    assert (await _get(game, ann, "ring"))["prize"]["mine"] is None


# -- 5. a deferred post-rush question is never lost ------------------------------------------

async def test_a_deferred_question_waits_and_the_till_points_to_it(game):
    from datetime import datetime, timezone

    from app.models import RushSession

    alice = game["students"][0]

    async def add(ordinal, question):
        async with game["session_factory"]() as db:
            async with db.begin():
                world = await db.get(World, uuid.UUID(game["world_id"]))
                row = RushSession(
                    world_id=world.id, player_id=uuid.UUID(alice["player_id"]),
                    world_day=world.world_day, ordinal=ordinal, status="finished",
                    started_at=datetime.now(timezone.utc), duration_s=60, seed=f"q{ordinal}",
                    perks={}, customers=[], results=[], stock_start={}, tag_log=[],
                    context={}, idx=0, streak=0, best_streak=0, stars=0, revenue=100,
                    units=1, walked=0, tips=0, renown=0, question=question)
                db.add(row)
                await db.flush()
                return str(row.id)

    q = {"id": "q1", "lo_id": "ch5-total-revenue", "shape": "revenue_test", "prompt": "Which is it?",
         "choices": ["a", "b"], "answer": 0, "explanation": "a", "context": {}}
    first = await add(1, q)
    await add(2, None)                                  # a later rush with no question
    rush = (await _get(game, alice, "shop/front"))["rush"]
    assert rush["question_waiting"] == {"session_id": first, "day": rush["question_waiting"]["day"],
                                        "prompt": "Which is it?"}
    assert rush["last"]["has_question"] is False and rush["last"]["answered"] is True
    await _post(game, alice, "shop/rush/answer", {"session_id": first, "choice": 0})
    assert (await _get(game, alice, "shop/front"))["rush"]["question_waiting"] is None


def test_the_recall_premise_says_what_was_really_paid():
    facts = {"customers": [
        {"i": 0, "name": "Kit", "good_id": "bread", "kind": "buy", "outcome": "bought",
         "sold_qty": 1, "paid": 317, "tag": 299, "qty": 1, "budget": 330},
        {"i": 1, "name": "Bess", "good_id": "bread", "kind": "walk", "outcome": "walked",
         "sold_qty": 0, "paid": 0, "tag": 299, "qty": 1, "budget": 200}],
        "names": {"bread": "Bread"}, "tags": {"bread": [299]}, "stock_start": {"bread": 5}}
    import random as _r
    q = rq.counter_recall(facts, _r.Random(1))
    assert q["prompt"].startswith("Kit paid 317 for bread, over your 299 tag.")


async def test_a_selling_traveller_never_brings_the_shops_own_specialty(game):
    for who in game["students"]:
        await _set(game, who, aptitude_good="grain", coins=5000)
        h = await _post(game, who, "haggle/open")
        if h["side"] == "npc_sells":
            assert h["good"] != "grain"
