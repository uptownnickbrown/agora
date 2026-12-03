"""Shop v2: the Rush, dressing with perks, overnight competition, Shop Row and
the post-rush question. Customers are dealt with seeded RNG; tests that need
known budgets pin them straight into the session row."""
import random
import uuid

import pytest
from sqlalchemy import func, select

from app import template as T
from app.models import (
    EconEvent,
    Inventory,
    MasteryEstimate,
    Player,
    PlayerCosmetic,
    RushSession,
    ShopListing,
)
from app.pedagogy.bank import LEARNING_OBJECTIVES
from app.services import rush as rush_svc
from app.services import rush_questions as rq
from app.services import rushfolk, shopkit
from app.services import shops as shops_svc
from app.services.stats import PARTICIPATION_KINDS
from tests.conftest import hdr

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


# -- helpers ------------------------------------------------------------------------------

def _url(game, tail):
    return f"/worlds/{game['world_id']}/{tail}"


async def _get(game, who, tail, expect=200):
    r = await game["client"].get(_url(game, tail), headers=hdr(who["token"]))
    assert r.status_code == expect, r.text
    return r.json()


async def _post(game, who, tail, body=None, expect=200):
    r = await game["client"].post(_url(game, tail), headers=hdr(who["token"]), json=body or {})
    assert r.status_code == expect, r.text
    return r.json()


async def _grant(game, who, **body):
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/grant",
                                  headers=hdr(who["token"]), json=body)
    assert r.status_code == 200, r.text
    return r.json()


async def _stock(game, who, good="bread", price=None, qty=20):
    await _grant(game, who, goods={good: qty})
    price = price or T.GOODS[good].anchor
    return await _post(game, who, "shop", {"good_id": good, "price": price, "qty": qty})


async def _player(game, who) -> dict:
    async with game["session_factory"]() as db:
        p = await db.get(Player, uuid.UUID(who["player_id"]))
        return {"coins": p.coins, "renown": p.renown}


async def _session_row(game, sid) -> RushSession:
    async with game["session_factory"]() as db:
        return await db.get(RushSession, uuid.UUID(sid))


async def _shelf(game, who, good="bread") -> ShopListing:
    async with game["session_factory"]() as db:
        return await db.scalar(select(ShopListing).where(
            ShopListing.player_id == uuid.UUID(who["player_id"]), ShopListing.good_id == good))


async def _events(game, kind, who=None) -> list[EconEvent]:
    async with game["session_factory"]() as db:
        q = select(EconEvent).where(EconEvent.kind == kind)
        if who is not None:
            q = q.where(EconEvent.actor_player_id == uuid.UUID(who["player_id"]))
        return list((await db.scalars(q)).all())


async def _pin(game, sid, i, **fields):
    """Rewrite customer `i` of a session (budget, type, ...) and redeal the
    opening on the counter at the shelf's current tag."""
    async with game["session_factory"]() as db:
        async with db.begin():
            s = await db.get(RushSession, uuid.UUID(sid))
            customers = [dict(c) for c in s.customers]
            customers[i].update(fields)
            s.customers = customers
            l = await db.scalar(select(ShopListing).where(
                ShopListing.player_id == s.player_id,
                ShopListing.good_id == customers[i]["good_id"]))
            s.current = rush_svc._make_current(s, customers[i], l.price)
            return s.current


async def _play(game, who, sid, pick):
    """Play every customer: `pick(customer_view) -> action`. Returns the last act body."""
    r = await _post(game, who, "shop/rush")
    assert r["session_id"] == sid
    cust, body = r["customer"], None
    while cust:
        body = await _post(game, who, "shop/rush/act",
                           {"session_id": sid, "i": cust["i"], "action": pick(cust)})
        cust = body["customer"]
        if body["done"]:
            break
    return body


def _best(cust):
    for a in ("ring", "take", "match"):
        if a in cust["actions"]:
            return a
    return "next"


# -- the shop screen ----------------------------------------------------------------------

async def test_front_is_pure_and_complete(game):
    alice = game["students"][0]
    await _stock(game, alice)
    async with game["session_factory"]() as db:
        before = await db.scalar(select(func.count()).select_from(EconEvent))
    front = await _get(game, alice, "shop/front")
    again = await _get(game, alice, "shop/front")
    async with game["session_factory"]() as db:
        assert await db.scalar(select(func.count()).select_from(EconEvent)) == before
    assert front == again
    assert front["front"] == "front_base" and front["equipped"] == []
    assert front["slots"] == {"open": 2, "used": 0, "rank": 2, "front": 0, "bought": 0,
                              "max": 10, "next_spot": {"n": 1, "price": 2000,
                                                       "affordable": False, "short": 1800}}
    sh = front["shelves"][0]
    assert sh["good_id"] == "bread" and sh["qty"] == 20 and sh["going"]
    assert sh["yesterday"] == {"sold": 0, "walked": 0, "price": None,
                               # numbers round: the shelf tag those sales were under
                               "tag": None, "tags": []}
    # a merchant's first day is the grand opening: the rush, and one more straight after
    assert front["rush"]["available"] and front["rush"]["limit"] == 2
    assert front["rush"]["grand_opening"] and front["rush"]["free_left"] == 2
    assert front["owner"]["rank"]["id"] == "peddler"
    assert set(front["perks"]) >= {"walk_ins", "patience", "duration", "tip_pct", "streak_start",
                                   "overnight_pct", "charm"}


async def test_rivals_are_the_cheapest_classmate_tags(game):
    alice, bob, cy = game["students"]
    await _stock(game, alice, price=150)
    await _stock(game, bob, price=120)
    await _stock(game, cy, price=135)
    shelf = (await _get(game, alice, "shop/front"))["shelves"][0]
    assert [r["price"] for r in shelf["rivals"]] == [120, 135]


# -- the rush -----------------------------------------------------------------------------

async def test_rush_needs_stock(game):
    alice = game["students"][0]
    r = await _post(game, alice, "shop/rush", expect=400)
    assert "bare" in r["detail"].lower()
    front = await _get(game, alice, "shop/front")
    assert not front["rush"]["available"] and front["rush"]["reason"]


async def test_rush_lifecycle_and_ledger(game):
    alice = game["students"][0]
    await _stock(game, alice, price=150)
    before = await _player(game, alice)
    start = await _post(game, alice, "shop/rush")
    sid = start["session_id"]
    assert start["duration_s"] == 60 and 10 <= start["customers_total"] <= 18
    cust = start["customer"]
    assert "budget" not in cust and "budget" not in str(cust)
    assert cust["opening"]["kind"] in ("buy", "offer", "rival", "walk")
    assert cust["actions"] and cust["qty"] >= 1 and cust["portrait"]
    # starting again resumes the same session
    again = await _post(game, alice, "shop/rush")
    assert again["session_id"] == sid and again["resumed"] is True
    assert (await _get(game, alice, f"shop/rush/{sid}"))["customer"]["i"] == 0
    last = await _play(game, alice, sid, _best)
    assert last["done"] and last["reason"] in ("no_more", "sold_out")
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert reveal == await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    after = await _player(game, alice)
    shelf = await _shelf(game, alice)
    # ledger conservation: coins in == revenue + tips, goods out == units, nothing else moved
    assert after["coins"] - before["coins"] == reveal["revenue"] + reveal["tips"]
    assert shelf.qty == 20 - reveal["units"] and shelf.sold_total == reveal["units"]
    async with game["session_factory"]() as db:
        inv = await db.scalar(select(Inventory.qty).where(
            Inventory.player_id == uuid.UUID(alice["player_id"]), Inventory.good_id == "bread"))
    assert inv == 0
    assert reveal["units"] > 0 and reveal["revenue"] > 0
    # the reveal shows the hidden numbers, once it is over
    assert all("budget" in c and c["outcome"] in ("bought", "walked", "bare")
               for c in reveal["customers"])
    paid = sum(c["paid"] for c in reveal["customers"])
    assert paid == reveal["revenue"]
    curve = reveal["curves"]["bread"]
    assert curve["budgets"] == sorted(curve["budgets"], reverse=True)
    assert curve["sweet_spot"]["revenue"] >= 0 and curve["your_tag"] == 150
    # events and participation
    assert len(await _events(game, "rush_started", alice)) == 1
    done = await _events(game, "rush_finished", alice)
    assert len(done) == 1 and done[0].payload["revenue"] == reveal["revenue"]
    assert "rush_finished" in PARTICIPATION_KINDS
    sold = [e for e in await _events(game, "shop_sale", alice) if e.payload.get("via") == "rush"]
    assert sum(e.payload["qty"] for e in sold) == reveal["units"]


async def _opening_day_done(game, who):
    """Play out a merchant's first day (the grand opening and its encore) and
    close it, so the next day is an ordinary one."""
    for _ in range(2):
        s = await _post(game, who, "shop/rush")
        await _post(game, who, "shop/rush/finish", {"session_id": s["session_id"]})


async def test_one_rush_a_day_two_for_a_trader(game):
    # Stage 4: the day of a merchant's FIRST rush gives two (the grand opening
    # and one straight after). From then on it is one a day, two from Trader.
    alice, bob = game["students"][:2]
    for who in (alice, bob):
        await _stock(game, who, price=150, qty=40)
    await _grant(game, bob, renown=700)
    for who in (alice, bob):
        await _opening_day_done(game, who)
        r = await _post(game, who, "shop/rush", expect=400)
        assert "rush" in r["detail"].lower()
        front = await _get(game, who, "shop/front")
        assert front["rush"]["limit"] == 2 and front["rush"]["used_today"] == 2
    r = await game["client"].post(f"/worlds/{game['world_id']}/instructor/close-day",
                                  headers=hdr(game["instructor"]["token"]))
    assert r.status_code == 200, r.text
    for who, limit in ((alice, 1), (bob, 2)):
        await _stock(game, who, price=150, qty=40)
        for n in range(limit):
            s = await _post(game, who, "shop/rush")
            assert not s["grand_opening"]
            await _post(game, who, "shop/rush/finish", {"session_id": s["session_id"]})
        r = await _post(game, who, "shop/rush", expect=400)
        assert "rush" in r["detail"].lower()
        front = await _get(game, who, "shop/front")
        assert front["rush"]["limit"] == limit and front["rush"]["used_today"] == limit
        assert front["rush"]["free_left"] == 0 and front["rush"]["last"]["session_id"]
        # no free rush is left; only a bell token (bob's rank-up paid one) opens the shop again
        held = front["rush"]["tokens"]["held"]
        assert front["rush"]["available"] == (held > 0) == front["rush"]["needs_token"]
    assert (await _get(game, alice, "shop/front"))["rush"]["tokens"]["held"] == 0


async def test_each_action_against_known_budgets(game):
    alice = game["students"][0]
    await _stock(game, alice, price=100, qty=30)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    base = dict(good_id="bread", qty=1, type="regular", haggle=True, lowball=0.80,
                stretch=0.04, stick=0.0, rival=None, returning=False)

    async def act(i, action, **tag):
        return await _post(game, alice, "shop/rush/act",
                           {"session_id": sid, "i": i, "action": action, **tag})

    # i=0: budget 120, tag 100 -> buys at the tag (and 100 <= 0.75*120 is false: happy)
    cur = await _pin(game, sid, 0, budget=120, **base)
    assert cur["kind"] == "buy" and cur["mood"] is None
    r = await act(0, "ring")
    assert r["result"]["sold"] and r["result"]["price"] == 100 and r["result"]["mood"] == "happy"
    assert r["streak"] == 1 and r["revenue"] == 100
    # i=1: budget 200 -> a steal (tag far under budget)
    cur = await _pin(game, sid, 1, budget=200, **base)
    assert cur["kind"] == "buy" and cur["mood"] == "steal"
    r = await act(1, "ring")
    assert r["result"]["mood"] == "steal" and r["streak"] == 2
    # i=2: budget 80, haggler -> lowball 64; "take" sells at the offer
    cur = await _pin(game, sid, 2, budget=80, **base)
    assert cur["kind"] == "offer" and cur["offer"] == 64
    r = await act(2, "take")
    assert r["result"]["price"] == 64 and r["result"]["mood"] == "grumble"
    # i=3: budget 90, offer 72; halfway = 86 <= 90 sells at 86
    await _pin(game, sid, 3, budget=90, **base)
    pub = (await _get(game, alice, f"shop/rush/{sid}"))["customer"]
    assert pub["opening"]["offer"] == 72 and pub["opening"]["halfway"] == 86
    assert "remaining_s" in await _get(game, alice, f"shop/rush/{sid}")
    r = await act(3, "halfway")
    assert r["result"]["sold"] and r["result"]["price"] == 86
    # i=4: budget 80, offer 64; halfway = 82 > 80 -> they walk, streak breaks
    await _pin(game, sid, 4, budget=80, **base)
    r = await act(4, "halfway")
    assert not r["result"]["sold"] and r["result"]["mood"] == "walk" and r["streak"] == 0
    # i=5: budget 98, stretch 4% -> firm at 100 sells (100 <= 101.9)
    await _pin(game, sid, 5, budget=98, **base)
    r = await act(5, "firm")
    assert r["result"]["sold"] and r["result"]["price"] == 100
    # i=6: budget 90 -> firm at 100 does not sell
    await _pin(game, sid, 6, budget=90, **base)
    r = await act(6, "firm")
    assert not r["result"]["sold"]
    # i=7: no haggle, over budget -> a walk opening; only "next" is legal
    cur = await _pin(game, sid, 7, budget=60, **{**base, "haggle": False})
    assert cur["kind"] == "walk"
    bad = await _post(game, alice, "shop/rush/act",
                      {"session_id": sid, "i": 7, "action": "ring"}, expect=400)
    assert "option" in bad["detail"]
    r = await act(7, "next")
    assert not r["result"]["sold"]
    # i=8: a shopper citing a rival at 90; match sells at 90
    rival = {"name": "Diego's Dough", "price": 90}
    cur = await _pin(game, sid, 8, budget=95, **{**base, "type": "shopper", "haggle": False,
                                                 "rival": rival})
    assert cur["kind"] == "rival" and cur["rival"] == rival
    r = await act(8, "match")
    assert r["result"]["price"] == 90 and r["result"]["sold"]
    # i=9: rival 90, budget 95: halfway = 95 <= cap(90) is False -> walks
    await _pin(game, sid, 9, budget=95, **{**base, "type": "shopper", "haggle": False,
                                           "rival": rival})
    r = await act(9, "halfway")
    assert not r["result"]["sold"] and r["result"]["mood"] == "walk"


async def test_stale_index_and_closed_session_refused(game):
    alice = game["students"][0]
    await _stock(game, alice, price=150)
    s = await _post(game, alice, "shop/rush")
    sid, i = s["session_id"], s["customer"]["i"]
    await _post(game, alice, "shop/rush/act", {"session_id": sid, "i": i, "action": "next"})
    stale = await _post(game, alice, "shop/rush/act",
                        {"session_id": sid, "i": i, "action": "next"}, expect=400)
    assert "moved on" in stale["detail"]
    await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    closed = await _post(game, alice, "shop/rush/act",
                         {"session_id": sid, "i": i + 1, "action": "next"}, expect=400)
    assert "over" in closed["detail"]
    other = await _post(game, game["students"][1], "shop/rush/act",
                        {"session_id": sid, "i": 0, "action": "next"}, expect=400)
    assert "found" in other["detail"]


async def test_time_cap_closes_the_rush(game, monkeypatch):
    alice = game["students"][0]
    await _stock(game, alice, price=150)
    s = await _post(game, alice, "shop/rush")
    real = rush_svc._now
    # Stage 5: on a grand opening the clock stands still while a coached
    # customer waits (up to HOLD_MAX_S), so the cap falls that much later.
    assert s["customer"]["hold_clock"] is True
    monkeypatch.setattr(rush_svc, "_now",
                        lambda: real() + __import__("datetime").timedelta(seconds=60 + 9))
    held = await _get(game, alice, f"shop/rush/{s['session_id']}")
    assert held["time_left_s"] == 60 and not held.get("done")       # the clock has not run
    monkeypatch.setattr(rush_svc, "_now", lambda: real() + __import__("datetime").timedelta(
        seconds=60 + 9 + rush_svc.HOLD_MAX_S))
    r = await _post(game, alice, "shop/rush/act",
                    {"session_id": s["session_id"], "i": 0, "action": "ring"})
    assert r["done"] and r["reason"] == "bell" and r["result"] is None
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": s["session_id"]})
    assert reveal["units"] == 0 and reveal["reason"] == "bell"
    # a grand opening that timed out with nobody served is void, never "counted" as zero
    assert reveal["void"] is True and "doors are still open" in reveal["void_line"]
    assert reveal["question"] is None
    assert (await _get(game, alice, "shop/front"))["rush"]["grand_opening"] is True
    # inside the grace window an action still counts
    monkeypatch.setattr(rush_svc, "_now", real)
    await _grant(game, game["students"][1], goods={"bread": 5})
    bob = game["students"][1]
    await _post(game, bob, "shop", {"good_id": "bread", "price": 150, "qty": 5})
    s2 = await _post(game, bob, "shop/rush")
    r2 = s2
    for i in range(3):          # the three coached customers, answered at once
        assert r2["customer"]["hold_clock"] is True
        r2 = await _post(game, bob, "shop/rush/act",
                         {"session_id": s2["session_id"], "i": i, "action": "next"})
    assert r2["customer"]["hold_clock"] is False
    monkeypatch.setattr(rush_svc, "_now",
                        lambda: real() + __import__("datetime").timedelta(seconds=60 + 5))
    r2 = await _post(game, bob, "shop/rush/act",
                     {"session_id": s2["session_id"], "i": 3, "action": "next"})
    assert r2["result"] is not None and r2["time_left_s"] == 0


async def test_an_expired_open_session_is_closed_by_the_next_start(game, monkeypatch):
    alice = game["students"][0]
    await _stock(game, alice, price=150)
    s = await _post(game, alice, "shop/rush")
    real = rush_svc._now
    monkeypatch.setattr(rush_svc, "_now",
                        lambda: real() + __import__("datetime").timedelta(minutes=10))
    view = await _get(game, alice, f"shop/rush/{s['session_id']}")
    assert view == {"done": True, "reason": "bell", "reveal": None}
    r = await _post(game, alice, "shop/rush")        # closes the one that ran out its clock
    assert r["done"] and r["reason"] == "bell" and r["session_id"] == s["session_id"]
    assert r["reveal"]["session_id"] == s["session_id"]
    row = await _session_row(game, s["session_id"])
    assert row.status == "finished"
    # Stage 5: nobody was served before the clock ran out, so that grand opening
    # is void (the merchant stepped away) and the next rush is the grand opening
    # again; then the first day's encore; then no more.
    assert row.reason == rush_svc.VOID and r["reveal"]["void"] is True
    opening = await _post(game, alice, "shop/rush")
    assert opening["session_id"] != s["session_id"] and opening["grand_opening"]
    monkeypatch.setattr(rush_svc, "_now", real)
    await _post(game, alice, "shop/rush/finish", {"session_id": opening["session_id"]})
    encore = await _post(game, alice, "shop/rush")
    assert not encore["grand_opening"]
    await _post(game, alice, "shop/rush/finish", {"session_id": encore["session_id"]})
    again = await _post(game, alice, "shop/rush", expect=400)
    assert "rush" in again["detail"].lower()


async def test_tag_change_applies_from_the_next_customer(game):
    alice = game["students"][0]
    await _stock(game, alice, price=150)
    s = await _post(game, alice, "shop/rush")
    sid = s["session_id"]
    r = await _post(game, alice, "shop/rush/act",
                    {"session_id": sid, "i": 0, "action": "next",
                     "tag": {"good_id": "bread", "price": 123}})
    assert r["customer"]["tag"] == 123
    assert r["shelves"][0]["price"] == 123
    assert (await _shelf(game, alice)).price == 123
    row = await _session_row(game, sid)
    assert any(t["price"] == 123 for t in row.tag_log)
    bad = await _post(game, alice, "shop/rush/act",
                      {"session_id": sid, "i": 1, "action": "next",
                       "tag": {"good_id": "wool", "price": 5}}, expect=400)
    assert "not selling" in bad["detail"]


async def test_selling_out_ends_the_rush_and_skips_bare_customers(game):
    alice = game["students"][0]
    await _stock(game, alice, price=5, qty=2)                  # absurdly cheap, two units
    s = await _post(game, alice, "shop/rush")
    sid = s["session_id"]
    last = await _play(game, alice, sid, _best)
    assert last["done"] and last["reason"] == "sold_out"
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert reveal["units"] == 2
    assert any(c["outcome"] == "bare" for c in reveal["customers"])


async def test_a_perk_free_rush_is_deterministic_per_seed(game):
    ctx = {"going": {"bread": {"going": 150}}, "conditions": []}
    perks = dict(shopkit.PERK_ZERO)
    a = rush_svc._deal(random.Random("x"), ctx, {"bread": 9}, perks, {"bread": {"name": "m", "price": 150}})
    b = rush_svc._deal(random.Random("x"), ctx, {"bread": 9}, perks, {"bread": {"name": "m", "price": 150}})
    c = rush_svc._deal(random.Random("y"), ctx, {"bread": 9}, perks, {"bread": {"name": "m", "price": 150}})
    assert a == b and a != c and len(a) == 10
    assert a[0]["type"] in ("regular", "thrifty", "flush")        # eased in


# -- budgets feel fair ------------------------------------------------------------------

def test_budgets_are_fair_at_the_going_price():
    rng = random.Random(1)
    ref = 150

    def share(typ, mult, good="bread", mood=None):
        n = 4000
        ok = sum(rushfolk.draw_budget(rng, ref, good, typ, mood) >= ref * mult for _ in range(n))
        return ok / n

    # Stage 4: the rush crowd pays a clear retail premium over the Market's going
    # price (rushfolk.RETAIL_PREMIUM), so the shop beats an instant sale there.
    assert share("regular", 1.0) > 0.75                       # at the going price nearly all regulars buy
    assert share("regular", 1.2) > 0.55                       # a fifth over, most still do
    assert share("thrifty", 1.2) < 0.5                        # the penny-pinchers mostly do not
    assert share("thrifty", 1.35) < 0.25                      # and a third over loses them
    assert share("regular", 1.2) > share("thrifty", 1.2)
    assert share("regular", 1.8) < 0.3                        # nobody's purse is bottomless
    festival = rushfolk.mood_of([{"kind": "festival", "goods": ["bread"]}], "bread")
    assert share("flush", 1.4, mood=festival) > share("flush", 1.4) + 0.1   # tourists overpay
    # the spread follows elasticity: medicine forgives a high tag, tapestries do not
    assert share("regular", 1.8, "medicine") > share("regular", 1.8, "tapestries")


# -- dressing ---------------------------------------------------------------------------

async def test_kit_buy_equip_slots_and_swaps(game):
    alice = game["students"][0]
    await _grant(game, alice, coins=5000)
    kit = await _get(game, alice, "shop/kit")
    ids = {p["id"] for p in kit["pieces"]}
    assert {"awning_striped", "sign_gilt", "fountain_small", "peacock", "hat_wayfarer"} <= ids
    assert {k: kit["slots"][k] for k in ("open", "used", "rank", "front", "bought", "max")} == {
        "open": 2, "used": 0, "rank": 2, "front": 0, "bought": 0, "max": 10}
    assert kit["slots"]["next_spot"]["price"] == 2000
    bought = await _post(game, alice, "shop/kit/buy", {"id": "awning_striped"})
    # balance v3 price ladder: the Striped Awning is 280 (was 80)
    assert bought["auto_equipped"] and bought["coins"] == 200 + 5000 - 280
    again = await _post(game, alice, "shop/kit/buy", {"id": "awning_striped"}, expect=400)
    assert "own" in again["detail"]
    # coppers are the gate now: only the showpieces ask for a rank (the cat does not)
    locked = await _post(game, alice, "shop/kit/buy", {"id": "sign_gilt"}, expect=400)
    assert "Hawker" in locked["detail"]
    earned = await _post(game, alice, "shop/kit/buy", {"id": "hat_wayfarer"}, expect=400)
    assert "earned" in earned["detail"].lower()
    await _post(game, alice, "shop/kit/buy", {"id": "lantern"})           # slot 2 of 2
    full = await _post(game, alice, "shop/kit/buy", {"id": "doormat"})    # owned, not hung
    assert full["auto_equipped"] is False
    over = await _post(game, alice, "shop/kit/equip", {"id": "doormat", "on": True}, expect=400)
    assert "slots are full" in over["detail"]
    # a second awning swaps the first out (one piece per slot)
    await _grant(game, alice, renown=100)
    await _post(game, alice, "shop/kit/buy", {"id": "awning_green"})
    out = await _post(game, alice, "shop/kit/equip", {"id": "awning_green", "on": True})
    assert out["swapped"] == "awning_striped" or out["changed"] is False
    await _post(game, alice, "shop/kit/equip", {"id": "lantern", "on": False})
    out = await _post(game, alice, "shop/kit/equip", {"id": "doormat", "on": True})
    assert "doormat" in out["equipped"] and out["slots"]["used"] <= out["slots"]["open"]
    front = await _get(game, alice, "shop/front")
    assert set(front["equipped"]) == set(out["equipped"])
    assert front["perks"]["regulars"] == 1


async def test_shopfront_tiers_are_gated_coin_sinks(game):
    alice = game["students"][0]
    await _grant(game, alice, coins=10_000)
    # balance v3: the fronts are priced as milestones (1,800 and 7,500, were 600
    # and 2,000) and gated a rank earlier (Hawker and Shopkeeper, were Shopkeeper
    # and Merchant), so the thing in the way is saving for them.
    gate = await _post(game, alice, "shop/front", {"id": "front_fine"}, expect=400)
    assert "Hawker" in gate["detail"]
    await _grant(game, alice, renown=100)
    coins = (await _player(game, alice))["coins"]
    out = await _post(game, alice, "shop/front", {"id": "front_fine"})
    assert out["front"] == "front_fine" and out["coins"] == coins - 1800
    assert out["slots"]["open"] == 3 + 1                      # Hawker 3, fine front +1
    front = await _get(game, alice, "shop/front")
    assert front["front"] == "front_fine"
    assert front["rent"]["per_day"] == T.SHOP_RENT["front_fine"] == 35
    dup = await _post(game, alice, "shop/front", {"id": "front_fine"}, expect=400)
    assert "already" in dup["detail"]
    far = await _post(game, alice, "shop/front", {"id": "front_grand"}, expect=400)
    assert "Shopkeeper" in far["detail"]
    await _grant(game, alice, renown=200)
    out = await _post(game, alice, "shop/front", {"id": "front_grand"})
    assert out["front"] == "front_grand" and out["coins"] == coins - 1800 - 7500
    assert out["slots"]["open"] == 4 + 2                      # Shopkeeper 4, grand front +2


async def test_old_boutique_ids_still_work_and_appear_in_the_kit(game):
    alice = game["students"][0]
    r = await game["client"].get(_url(game, "boutique"), headers=hdr(alice["token"]))
    assert {"awning_striped", "sign_gilt", "fountain_small", "peacock"} <= set(r.json())
    await _grant(game, alice, coins=200)          # balance v3: 280, more than the starting 200
    r = await game["client"].post(_url(game, "boutique/buy"), headers=hdr(alice["token"]),
                                  json={"cosmetic_id": "awning_striped"})
    assert r.json()["coins"] == 120
    kit = await _get(game, alice, "shop/kit")
    piece = next(p for p in kit["pieces"] if p["id"] == "awning_striped")
    assert piece["owned"] and piece["equipped"]
    assert [p["price"] for p in kit["pieces"] if p["id"] in ("sign_gilt", "fountain_small",
                                                            "peacock")] == [1400, 3000, 4200]
    assert len(await _events(game, "cosmetic_bought", alice)) == 1
    assert len(await _events(game, "kit_bought", alice)) == 1


async def test_perks_change_the_customers_dealt(game):
    alice = game["students"][0]
    await _grant(game, alice, coins=8000, renown=300)     # balance v3 prices: 7,160 in all
    await _stock(game, alice, price=150)
    for pid in ("awning_gold", "sign_gilt", "lantern", "cart"):
        await _post(game, alice, "shop/kit/buy", {"id": pid})
    await _post(game, alice, "shop/front", {"id": "front_fine"})      # +1 slot (5 open), +1 walk-in
    for pid in ("awning_gold", "sign_gilt", "lantern", "cart"):
        await _post(game, alice, "shop/kit/equip", {"id": pid, "on": True})
    perks = (await _get(game, alice, "shop/front"))["perks"]
    assert perks["walk_ins"] == 4 and perks["flush"] == 1 and perks["duration"] == 10
    assert perks["caravan"] == 1
    s = await _post(game, alice, "shop/rush")
    assert s["duration_s"] == 70
    row = await _session_row(game, s["session_id"])
    kinds = [c["type"] for c in row.customers]
    # walk-ins, flush, caravan (regulars none), and (stage 5) the lantern's ten
    # seconds bring two closing-time customers, seated last
    assert len(kinds) == 10 + 4 + 1 + 1 + 0 + 2
    assert [bool(c.get("closing")) for c in row.customers] == [False] * 16 + [True] * 2
    assert s["closing_customers"] == 2
    assert kinds.count("flush") >= 1 and kinds.count("caravan") >= 1
    assert all(c["qty"] >= 3 for c in row.customers if c["type"] == "caravan")


async def test_tips_and_streak_stars_follow_the_perks(game):
    alice = game["students"][0]
    await _grant(game, alice, coins=6000)
    await _stock(game, alice, price=100, qty=30)
    # balance v3: the peacock is the late-game showpiece (4,200, Trader); the
    # bunting is 640 and asks for no rank
    await _post(game, alice, "shop/kit/buy", {"id": "peacock"}, expect=400)   # needs Trader
    await _grant(game, alice, renown=600)
    await _post(game, alice, "shop/kit/buy", {"id": "peacock"})        # tips 15%
    await _post(game, alice, "shop/kit/buy", {"id": "bunting"})        # stars from 2 sales
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    base = dict(good_id="bread", qty=1, type="regular", haggle=False, lowball=0.8,
                stretch=0.0, stick=0.0, rival=None, returning=False, budget=300)
    stars, tip_total = 0, 0
    for i in range(5):
        await _pin(game, sid, i, **base)
        r = await _post(game, alice, "shop/rush/act", {"session_id": sid, "i": i, "action": "ring"})
        stars += int(r["result"]["star"])
        tip_total += r["result"]["tip"]
        assert r["result"]["tip"] == 15
    assert stars == 2 and r["stars"] == 2                  # stars at a streak of 2 and of 4
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert reveal["tips"] == tip_total == 75 and reveal["renown"]["gained"] >= 1


# -- overnight competition ----------------------------------------------------------------

def _night(prices, students=12, ref=150, seed=1, good="bread", reps=150, charm=None, display=None):
    totals = [0.0] * len(prices)
    away = [0.0] * len(prices)
    for r in range(reps):
        shops = [shops_svc.NightShop(key=str(j), price=p, stock=10 ** 6,
                                     charm=(charm or [0] * len(prices))[j],
                                     display_pct=(display or [0] * len(prices))[j])
                 for j, p in enumerate(prices)]
        shops_svc.simulate_night(shops, shops_svc.pool_size(students), ref, good,
                                 random.Random(f"{seed}:{r}"))
        for j, s in enumerate(shops):
            totals[j] += s.sold
            away[j] += s.turned_away
    return [t / reps for t in totals], [a / reps for a in away]


def test_a_solo_shop_at_the_going_price_still_sells_a_handful():
    sold, _ = _night([150], students=3)
    assert 2.0 <= sold[0] <= 6.0
    sold, _ = _night([150], students=30)
    assert 5.0 <= sold[0] <= 20.0


def test_the_cheaper_shop_sells_more_and_the_dear_one_turns_shoppers_away():
    sold, away = _night([135, 150, 150, 150])
    assert sold[0] > sold[1] * 1.3
    sold, away = _night([150, 150, 150, 150])
    assert max(sold) - min(sold) < 1.0                   # equal tags share the street evenly
    sold, away = _night([150, 150, 150, 330])
    assert sold[3] < 0.3 and away[3] > 3.0               # over what anyone will pay
    sold, away = _night([150, 150, 150, 150], charm=[0, 0, 0, 0], display=[0, 0, 0, 40])
    assert sold[3] > sold[0]                              # a display stand draws extra shoppers


def test_undercutting_wins_share_without_collapsing_the_margin():
    cost = 100

    def profit(p, rivals):
        sold, _ = _night([p] + [rivals] * 4, reps=120)
        return (p - cost) * sold[0], sold[0]

    best = max(range(100, 220, 5), key=lambda p: profit(p, 150)[0])
    assert 105 <= best <= 195                              # a real optimum, not the floor
    assert best > cost + 10                                # margin does not collapse to zero
    assert profit(140, 150)[1] > profit(150, 150)[1]       # undercutting wins share


async def test_overnight_close_uses_the_pool_and_emits_walkouts(game):
    alice, bob = game["students"][:2]
    await _stock(game, alice, price=150, qty=25)
    await _stock(game, bob, price=900, qty=25)               # far over every budget
    r = await game["client"].post(_url(game, "instructor/close-day"),
                                  headers=hdr(game["instructor"]["token"]))
    assert r.status_code == 200
    a = [e.payload for e in await _events(game, "shop_sale", alice)]
    b = [e.payload for e in await _events(game, "shop_sale", bob)]
    assert a and a[0]["via"] == "overnight" and a[0]["qty"] >= 0
    assert b and b[0]["qty"] == 0 and b[0]["turned_away"] > 0
    assert (await _shelf(game, bob)).qty == 25
    front = await _get(game, bob, "shop/front")
    assert front["shelves"][0]["yesterday"]["walked"] > 0
    assert front["history"]["bread"][-1]["price"] == 900


# -- Shop Row -----------------------------------------------------------------------------

async def test_shop_row_lists_classmates_and_buys_through_the_ledger(game):
    alice, bob = game["students"][:2]
    await _stock(game, bob, price=140, qty=6)
    row = await _get(game, alice, "shops")
    names = {r["player_id"]: r for r in row}
    assert bob["player_id"] in names and names[bob["player_id"]]["open"]
    assert names[bob["player_id"]]["shelves"][0] == {"good_id": "bread", "name": "Bread",
                                                     "price": 140, "qty": 6,
                                                     "classmates_can_buy": True}
    assert names[alice["player_id"]]["me"] is True
    assert row[0]["open"]                                       # open shops first
    a0, b0 = await _player(game, alice), await _player(game, bob)
    out = await _post(game, alice, f"shops/{bob['player_id']}/buy", {"good_id": "bread", "qty": 1})
    assert out["bought"] == {"good_id": "bread", "qty": 1, "price": 140, "total": 140}
    assert out["inventory_qty"] == 1 and out["shelf"]["qty"] == 5
    a1, b1 = await _player(game, alice), await _player(game, bob)
    assert a0["coins"] - a1["coins"] == 140 and b1["coins"] - b0["coins"] == 140
    sale = [e.payload for e in await _events(game, "shop_visit_sale", bob)]
    assert sale[0]["buyer"] == alice["display_name"] if "display_name" in alice else sale[0]["qty"] == 1
    assert any(e.payload.get("via") == "visit" for e in await _events(game, "shop_sale", bob))
    # errors are sentences
    own = await _post(game, alice, f"shops/{alice['player_id']}/buy",
                      {"good_id": "bread", "qty": 1}, expect=400)
    assert "your own" in own["detail"]
    many = await _post(game, alice, f"shops/{bob['player_id']}/buy",
                       {"good_id": "bread", "qty": 99}, expect=400)
    assert "left" in many["detail"]
    bare = await _post(game, alice, f"shops/{bob['player_id']}/buy",
                       {"good_id": "wool", "qty": 1}, expect=400)
    assert "bare" in bare["detail"]
    await _grant(game, alice, coins=-10_000)
    broke = await _post(game, alice, f"shops/{bob['player_id']}/buy",
                        {"good_id": "bread", "qty": 1}, expect=400)
    assert "coins" in broke["detail"]


# -- the question and the evidence ---------------------------------------------------------

def _facts(**over):
    customers = []
    budgets = [210, 190, 175, 160, 150, 140, 125, 110]
    for i, b in enumerate(budgets):
        customers.append({"i": i, "name": f"Folk {i}", "type": "regular", "good_id": "bread",
                          "qty": 1, "budget": b, "outcome": "bought" if b >= 150 else "walked",
                          "paid": 150 if b >= 150 else 0, "action": "ring", "kind": "buy",
                          "tag": 150, "rival": None})
    facts = {"customers": customers, "stock_start": {"bread": 20}, "stock_end": {"bread": 15},
             "tags": {"bread": [150]}, "going": {"bread": 150}, "names": {"bread": "Bread"},
             "perks": dict(shopkit.PERK_ZERO), "equipped": []}
    facts.update(over)
    return facts


def test_at_least_six_question_shapes_each_map_to_a_real_objective():
    walker = {"i": 9, "name": "Marta", "type": "shopper", "good_id": "bread", "qty": 1,
              "budget": 140, "outcome": "walked", "paid": 0, "action": "next", "kind": "rival",
              "tag": 150, "rival": {"name": "Diego's Dough", "price": 130}}
    lowball = {"i": 10, "name": "Old Fennick", "type": "thrifty", "good_id": "bread", "qty": 1,
               "budget": 170, "outcome": "bought", "paid": 130, "action": "take", "kind": "offer",
               "tag": 150, "rival": None}
    base = _facts()
    base["customers"] += [walker, lowball]
    seen = {}
    variants = [
        base,
        {**base, "stock_start": {"bread": 3}, "stock_end": {"bread": 0}},        # sold out cheap
        {**base, "stock_start": {"bread": 30}, "stock_end": {"bread": 27}},      # left on shelf
        {**base, "equipped": [("Striped Awning", "walk_ins", 2)]},
    ]
    for facts in variants:
        for shape, fn in rq._BUILDERS.items():
            item = fn(facts, random.Random(1))
            if item:
                seen[shape] = item
    assert len(seen) >= 6, sorted(seen)
    assert set(seen) <= set(rq.SHAPES)
    for shape, item in seen.items():
        assert rq.SHAPES[shape] in LEARNING_OBJECTIVES
        assert len(item["choices"]) >= 3 and item["choices"][0] and item["explanation"]
        assert "—" not in item["prompt"] + "".join(item["choices"]) + item["explanation"]
    # numbers in the prompt are the session's own
    assert "150" in seen["revenue_test"]["prompt"]
    # a built question shuffles the choices and keeps an answer key
    q = rq.build_question(base, "seed-1", "abcd1234")
    assert q["choices"][q["answer"]] and q["lo_id"] in LEARNING_OBJECTIVES
    assert rq.build_question(base, "seed-1", "abcd1234") == q
    other = rq.build_question(base, "seed-1", "abcd1234", avoid=q["shape"])
    assert other["shape"] != q["shape"]
    thin = _facts()
    thin["customers"] = thin["customers"][:2]
    assert rq.build_question(thin, "s", "k") is None


def test_elasticity_question_classifies_from_the_numbers():
    item = rq.elasticity_two_tags(_facts(), random.Random(1))
    # at 150: 5 want it; at 188: 2 want it. -3/3.5 = -86% over +22% price: elastic
    assert item["choices"][0].startswith("Elastic")
    assert item["context"]["units_a"] == 5 and item["context"]["units_b"] == 2


async def test_the_question_is_asked_answered_and_recorded_as_evidence(game):
    alice = game["students"][0]
    await _stock(game, alice, price=150, qty=30)
    s = await _post(game, alice, "shop/rush")
    sid = s["session_id"]
    await _play(game, alice, sid, _best)
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    q = reveal["question"]
    assert q and q["lo_id"] in LEARNING_OBJECTIVES and len(q["choices"]) >= 3
    assert "answer" not in q and "explanation" not in q
    row = await _session_row(game, sid)
    key = row.question["answer"]
    wrong = next(i for i in range(len(q["choices"])) if i != key)
    bad = await _post(game, alice, "shop/rush/answer", {"session_id": sid, "choice": 99}, expect=400)
    assert "Pick" in bad["detail"]
    out = await _post(game, alice, "shop/rush/answer", {"session_id": sid, "choice": wrong})
    assert out["correct"] is False and out["correct_index"] == key and out["explanation"]
    assert out["mastery"]["lo_id"] == q["lo_id"] and out["mastery"]["attempts"] == 1
    assert out["mastery"]["score"] == 200                          # 500 prior pulled toward 0
    twice = await _post(game, alice, "shop/rush/answer", {"session_id": sid, "choice": key},
                        expect=400)
    assert "already" in twice["detail"]
    async with game["session_factory"]() as db:
        m = await db.scalar(select(MasteryEstimate).where(
            MasteryEstimate.player_id == uuid.UUID(alice["player_id"]),
            MasteryEstimate.lo_id == q["lo_id"]))
        assert m.attempts == 1
    ev = [e.payload for e in await _events(game, "evidence_recorded", alice)]
    assert ev[0]["source"] == "shop_rush" and ev[0]["lo_id"] == q["lo_id"]
    again = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    # stage 4 (rushdepth): once answered, the key and Pip's note ride along, so
    # a reveal reopened on another device can show them
    assert again["answered"] == {"choice": wrong, "correct": False, "correct_index": key,
                                 "explanation": out["explanation"], "why_wrong": out["why_wrong"],
                                 "feedback": out["feedback"]}
    assert again["answered"]["why_wrong"] and "explanation" not in again["question"]


async def test_a_correct_answer_raises_mastery(game):
    alice = game["students"][0]
    await _stock(game, alice, price=150, qty=30)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    await _play(game, alice, sid, _best)
    await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    row = await _session_row(game, sid)
    out = await _post(game, alice, "shop/rush/answer",
                      {"session_id": sid, "choice": row.question["answer"]})
    assert out["correct"] and out["mastery"]["score"] == 800


async def test_answering_before_finishing_is_refused(game):
    alice = game["students"][0]
    await _stock(game, alice, price=150)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    r = await _post(game, alice, "shop/rush/answer", {"session_id": sid, "choice": 0}, expect=400)
    assert "Finish" in r["detail"]


def test_evidence_sink_rejects_unknown_objectives():
    import asyncio

    from app.pedagogy.evidence import record_evidence
    from app.services.common import GameError

    with pytest.raises(GameError):
        asyncio.run(record_evidence(None, None, None, "nope", 100, "x", "q"))


def test_personas_cover_every_folk_and_lines_are_plain():
    from app.services.rushfolk import (HAGGLE_P, LOWBALL, OPEN_BUY, OPEN_OFFER, OPEN_RIVAL, OPEN_WALK,
                                       PERSONA_TYPE, SOLD_GRUMBLE, SOLD_HAPPY, SOLD_STEAL, WALKED)

    assert set(PERSONA_TYPE) == set(T.FOLK)
    assert set(PERSONA_TYPE.values()) == set(rushfolk.TYPES)
    import re

    jargon = re.compile(r"\b(bids?|asks?|limit order|order book)\b")
    for bank in (OPEN_BUY, OPEN_OFFER, OPEN_RIVAL, OPEN_WALK, SOLD_HAPPY, SOLD_STEAL,
                 SOLD_GRUMBLE, WALKED):
        for lines in bank.values():
            for line in lines:
                assert "—" not in line and not jargon.search(line.lower().replace("i did ask", "")), line
    for typ in rushfolk.TYPES:
        for key in ("open_buy", "open_walk", "sold_happy", "walked", "open_offer"):
            text = rushfolk.line_for(key, typ, rushfolk.personas_of(typ)[0], "s", name="n",
                                     good="bread", qty=1, tag=150, offer=120)
            assert "{" not in text, (typ, key, text)
    assert rushfolk.line_for("open_buy", "regular", "folk:docker", "s1", name="n", good="bread",
                             qty=1, tag=1) == rushfolk.line_for("open_buy", "regular",
                                                                "folk:docker", "s1", name="n",
                                                                good="bread", qty=1, tag=1)
