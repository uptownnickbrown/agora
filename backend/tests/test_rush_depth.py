"""Stage 4, section F: the rush, deepened.

A decision on every customer (push, two for a little less), tells, regulars
who remember, bell tokens, the grand opening, a shop that pays more than the
Market, questions that check their inputs, and a Pip who agrees with the
reveal card. Customers are dealt with seeded RNG; tests that need known
budgets pin them straight into the session row.
"""
import random
import re
import statistics
import uuid
from pathlib import Path

import pytest
from sqlalchemy import func, select

from app import template as T
from app.models import (
    EconEvent,
    Player,
    RushSession,
    ShopBell,
    ShopListing,
    ShopRegular,
)
from app.pedagogy import tutor as tutor_svc
from app.pedagogy.bank import LEARNING_OBJECTIVES
from app.services import rush as rush_svc
from app.services import rush_questions as rq
from app.services import rushfolk, shopkit
from app.services import shops as shops_svc
from tests.conftest import hdr

pytestmark = pytest.mark.anyio

HIDDEN = {"budget", "touchy", "second", "haggle", "lowball", "stretch", "stick", "plain",
          "script", "purse", "room", "customers", "give", "reach"}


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


async def _stock(game, who, good="bread", price=150, qty=30):
    await _grant(game, who, goods={good: qty})
    return await _post(game, who, "shop", {"good_id": good, "price": price, "qty": qty})


async def _close_day(game):
    r = await game["client"].post(_url(game, "instructor/close-day"),
                                  headers=hdr(game["instructor"]["token"]))
    assert r.status_code == 200, r.text


async def _coins(game, who) -> int:
    async with game["session_factory"]() as db:
        return (await db.get(Player, uuid.UUID(who["player_id"]))).coins


async def _row(game, sid) -> RushSession:
    async with game["session_factory"]() as db:
        return await db.get(RushSession, uuid.UUID(sid))


async def _events(game, kind, who=None) -> list[EconEvent]:
    async with game["session_factory"]() as db:
        q = select(EconEvent).where(EconEvent.kind == kind)
        if who is not None:
            q = q.where(EconEvent.actor_player_id == uuid.UUID(who["player_id"]))
        return list((await db.scalars(q.order_by(EconEvent.id))).all())


async def _count(game, model) -> int:
    async with game["session_factory"]() as db:
        return int(await db.scalar(select(func.count()).select_from(model)))


BASE = dict(good_id="bread", qty=1, type="regular", persona="folk:docker", name="Big Osk",
            haggle=False, lowball=0.8, stretch=0.0, stick=0.0, rival=None, returning=False,
            regular=None, touchy=False, second=0.9, upsell=False, plain=True, script=None)


async def _pin(game, sid, i, **fields):
    """Rewrite customer `i` of a session and redeal the opening on the counter
    at the shelf's current tag and stock."""
    async with game["session_factory"]() as db:
        async with db.begin():
            s = await db.get(RushSession, uuid.UUID(sid))
            customers = [dict(c) for c in s.customers]
            customers[i].update({**BASE, **fields})
            s.customers = customers
            l = await db.scalar(select(ShopListing).where(
                ShopListing.player_id == s.player_id,
                ShopListing.good_id == customers[i]["good_id"]))
            s.current = rush_svc._make_current(s, customers[i], l.price, l.qty)
            return s.current


async def _act(game, who, sid, i, action, expect=200, **more):
    return await _post(game, who, "shop/rush/act",
                       {"session_id": sid, "i": i, "action": action, **more}, expect=expect)


async def _finish_day_one(game, who, **stock):
    """Burn a merchant's opening day (grand opening + encore) and close it."""
    await _stock(game, who, **stock)
    for _ in range(2):
        s = await _post(game, who, "shop/rush")
        await _post(game, who, "shop/rush/finish", {"session_id": s["session_id"]})
    await _close_day(game)


def _keys(obj) -> set[str]:
    out: set[str] = set()
    if isinstance(obj, dict):
        for k, v in obj.items():
            out.add(k)
            out |= _keys(v)
    elif isinstance(obj, list):
        for v in obj:
            out |= _keys(v)
    return out


# -- a decision on every customer: the push -------------------------------------------------

async def test_a_push_lands_inside_the_budget_and_pays_the_named_price(game):
    alice = game["students"][0]
    await _stock(game, alice, price=100)
    before = await _coins(game, alice)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    await _pin(game, sid, 0, budget=130)
    view = (await _get(game, alice, f"shop/rush/{sid}"))["customer"]
    assert view["actions"] == ["ring", "push", "next"]
    assert view["opening"]["push"] == {"nudge": 106, "bold": 118, "max": 150}
    r = await _act(game, alice, sid, 0, "push", price=125)
    res = r["result"]
    assert res["sold"] and res["price"] == 125 and res["coins"] == 125 and res["push"] == "landed"
    assert res["asked"] == 125 and res["extra"] == 25 and res["tip"] == 0 and r["streak"] == 1
    assert await _coins(game, alice) == before + 125
    sale = (await _events(game, "shop_sale", alice))[-1].payload
    assert sale["price"] == 125 and sale["push"] == "landed" and sale["via"] == "rush"


async def test_a_push_past_the_budget_costs_the_streak_or_the_customer(game):
    alice = game["students"][0]
    await _grant(game, alice, coins=50_000, renown=5000)
    await _stock(game, alice, price=100)
    await _post(game, alice, "shop/kit/buy", {"id": "peacock"})          # tips
    tip_pct = (await _get(game, alice, "shop/front"))["perks"]["tip_pct"]
    assert tip_pct > 0
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    # two rung up fairly: a streak of 2, each with a tip
    for i in (0, 1):
        await _pin(game, sid, i, budget=130)
        r = await _act(game, alice, sid, i, "ring")
        assert r["result"]["tip"] > 0
    assert r["streak"] == 2
    # an easygoing customer, asked "a little more" past the purse: pays the
    # tag, no tip, streak gone (numbers round: a BOLD ask is the gamble below)
    await _pin(game, sid, 2, budget=104, touchy=False)
    r = await _act(game, alice, sid, 2, "push", price=106)
    res = r["result"]
    assert res["sold"] and res["price"] == 100 and res["push"] == "missed" and res["tip"] == 0
    assert res["mood"] == "grumble" and res["streak_broken"] and r["streak"] == 0
    assert res["extra"] == 0
    # pushfix: a small ask never sends anyone out, even a prickly customer
    # who warned you: they pay the tag
    await _pin(game, sid, 3, budget=104, touchy=True)
    res = (await _act(game, alice, sid, 3, "push", price=106))["result"]
    assert res["sold"] and res["push"] == "missed" and res["price"] == 100
    # a prickly one who warned you (an honest temper tell), asked boldly past
    # the purse, walks out, and nothing is sold (was: on a small ask)
    cur = await _pin(game, sid, 4, budget=104, touchy=True)
    assert any(t["id"] in rushfolk.WARN_TELL_IDS for t in cur["tells"])
    shelf_before = (await _get(game, alice, f"shop/rush/{sid}"))["shelves"][0]["qty"]
    r = await _act(game, alice, sid, 4, "push", price=118)
    res = r["result"]
    assert not res["sold"] and res["push"] == "walked" and res["mood"] == "walk"
    assert r["walked"] == 1 and r["shelves"][0]["qty"] == shelf_before
    # exactly at the budget lands; one copper over does not
    await _pin(game, sid, 5, budget=106)
    assert (await _act(game, alice, sid, 5, "push", price=106))["result"]["push"] == "landed"
    await _pin(game, sid, 6, budget=105)
    assert (await _act(game, alice, sid, 6, "push", price=106))["result"]["push"] == "missed"
    # pushfix: a bold ask (118) just past an easygoing purse with no give
    # (117) is refused and they pay the tag; a haggler who would not even have
    # paid a little more knocks it a little UNDER the tag, by what "a little
    # more" would have added (was: by as much as you reached, 82)
    await _pin(game, sid, 7, budget=117)
    res = (await _act(game, alice, sid, 7, "push", price=118))["result"]
    assert res["push"] == "missed" and not res["knocked"] and res["price"] == 100
    await _pin(game, sid, 8, budget=104, haggle=True)
    res = (await _act(game, alice, sid, 8, "push", price=118))["result"]
    assert res["push"] == "missed" and res["knocked"] and res["price"] == 94
    assert res["extra"] == -6


async def test_exact_change_is_exact_at_the_counter_and_on_the_card(game):
    """Little Pim says "I have 100 coppers. Exactly!": a push cannot land, a
    pair cannot be afforded, and the card then shows a purse of exactly the
    tag (never a bigger one that a failed push would contradict)."""
    alice = game["students"][0]
    await _stock(game, alice, price=100)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    pim = dict(persona="folk:child", name="Little Pim", type="thrifty")
    cur = await _pin(game, sid, 0, budget=240, **pim)
    assert cur["kind"] == "buy" and cur["mood"] != "steal"       # not "that cheap?" either
    s = await _get(game, alice, f"shop/rush/{sid}")
    tight = {rushfolk.purse_tell("thrifty", "folk:child", "wide", f"x{n}")["id"] for n in range(40)}
    assert tight == {rushfolk.purse_tell("thrifty", "folk:thrifty", "tight", f"x{n}", honest=True)["id"]
                     for n in range(40)}                         # whatever the real purse, it reads tight
    assert {t["id"] for t in s["customer"]["tells"] if t["about"] == "purse"} <= tight
    r = await _act(game, alice, sid, 0, "push", price=s["customer"]["opening"]["push"]["nudge"])
    assert r["result"]["push"] == "missed" and r["result"]["price"] == 100
    await _pin(game, sid, 1, budget=240, upsell=True, second=1.0, **pim)
    r = await _act(game, alice, sid, 1, "upsell")
    assert r["result"]["upsell"] == "declined" and r["result"]["qty"] == 1
    await _pin(game, sid, 2, budget=90, **pim)                     # a tag over the purse: the real purse
    await _act(game, alice, sid, 2, "next")
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    rows = reveal["customers"][:3]
    assert [c["budget"] for c in rows] == [100, 100, 90]
    assert rows[0]["ask"] > rows[0]["budget"] and rows[0]["room"] == 0
    # numbers round: every unit sold counts, as the chart counts them
    assert reveal["surplus_left"] == sum((c["room"] or 0) * (c["sold_qty"] or 0)
                                         for c in reveal["customers"])


async def test_push_prices_come_from_the_tag_and_are_bounded(game):
    alice = game["students"][0]
    await _stock(game, alice, price=100)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    views = []
    for budget in (101, 180, 400):                       # very different purses, same tag
        await _pin(game, sid, 0, budget=budget)
        v = (await _get(game, alice, f"shop/rush/{sid}"))["customer"]
        views.append((v["opening"]["push"], v["actions"]))
    assert views[0] == views[1] == views[2]
    for bad in (100, 99, 151, 10_000, 0, -5):
        r = await _act(game, alice, sid, 0, "push", expect=400, price=bad)
        assert "101" in r["detail"] and "150" in r["detail"]
    r = await _act(game, alice, sid, 0, "push")          # no price: the nudge
    assert r["result"]["asked"] == 106 and r["result"]["push"] == "landed"
    # a customer who cannot pay the tag is never "pushable"
    await _pin(game, sid, 1, budget=80, haggle=True)
    v = (await _get(game, alice, f"shop/rush/{sid}"))["customer"]
    assert v["opening"]["kind"] == "offer" and "push" not in v["actions"]
    assert "push" not in v["opening"]
    r = await _act(game, alice, sid, 1, "push", expect=400, price=110)
    assert "option" in r["detail"]
    # tiny tags still name whole-copper prices above the tag
    assert rushfolk.push_prices(1) == {"nudge": 2, "bold": 3, "max": 3}
    assert rushfolk.push_prices(9)["nudge"] == 10 and rushfolk.push_prices(9)["max"] >= 11


async def test_a_shopper_arounds_push_is_held_by_the_cheaper_shop(game):
    alice = game["students"][0]
    await _stock(game, alice, price=100)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    rival = {"name": "Diego's Dough", "price": 110}
    # a purse of 200, but the rival asks 110: 115 is more than the walk across town is worth
    await _pin(game, sid, 0, budget=200, type="shopper", persona="folk:farmer", rival=rival,
               stick=0.0)
    r = await _act(game, alice, sid, 0, "push", price=115)
    assert r["result"]["push"] == "missed" and r["result"]["price"] == 100
    await _pin(game, sid, 1, budget=200, type="shopper", persona="folk:farmer", rival=rival,
               stick=0.0)
    r = await _act(game, alice, sid, 1, "push", price=110)
    assert r["result"]["push"] == "landed"
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    # the card plots what each would pay HERE, so it agrees with what happened
    assert [c["budget"] for c in reveal["customers"][:2]] == [110, 110]


# -- nothing hidden leaves the server before the reveal -------------------------------------

async def test_no_hidden_number_reaches_the_client_before_the_reveal(game):
    alice = game["students"][0]
    await _stock(game, alice, price=150)
    start = await _post(game, alice, "shop/rush")
    sid = start["session_id"]
    seen = [start, await _get(game, alice, f"shop/rush/{sid}"), await _get(game, alice, "shop/front")]
    cust = start["customer"]
    n = 0
    while cust and n < 6:
        action = "push" if "push" in cust["actions"] else cust["actions"][0]
        body = await _act(game, alice, sid, cust["i"], action)
        seen.append(body)
        seen.append(await _get(game, alice, f"shop/rush/{sid}"))
        cust, n = body["customer"], n + 1
        if body["done"]:
            break
    row = await _row(game, sid)
    assert row.status == "open"
    for body in seen:
        assert not (_keys(body) & HIDDEN), sorted(_keys(body) & HIDDEN)
    # neither a miss nor a landed push says how much room there was
    for body in seen:
        res = body.get("result") if isinstance(body, dict) else None
        if res:
            # stage 5 adds `levy`: what the Crown took of a sale of a taxed good
            assert set(res) == {"sold", "qty", "price", "coins", "mood", "line", "tip", "star",
                                "push", "asked", "extra", "upsell", "streak_broken", "levy",
                                # trust round: the callback's outcome and the tag it was under
                                "callback", "offered", "tag",
                                # numbers round: a refused bold push knocked the price down
                                "knocked"}
    # Pip is not told an open rush's numbers either
    async with game["session_factory"]() as db:
        world = await db.get(__import__("app.models", fromlist=["World"]).World,
                             uuid.UUID(game["world_id"]))
        player = await db.get(Player, uuid.UUID(alice["player_id"]))
        assert await rush_svc.pip_summary(db, world, player) is None
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert all("budget" in c for c in reveal["customers"])       # and now they are shown


# -- two for a little less ------------------------------------------------------------------

async def test_two_for_a_little_less_trades_margin_for_volume(game):
    alice = game["students"][0]
    await _stock(game, alice, price=100, qty=7)
    before = await _coins(game, alice)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    # the second unit is worth 0.9 x 120 = 108 to them; it costs 2 x 90 - 100 = 80 more: yes
    await _pin(game, sid, 0, budget=120, upsell=True, second=0.9)
    v = (await _get(game, alice, f"shop/rush/{sid}"))["customer"]
    assert v["actions"] == ["ring", "push", "upsell", "next"]
    assert v["opening"]["upsell"] == {"qty": 2, "price": 90, "total": 180}
    r = await _act(game, alice, sid, 0, "upsell")
    res = r["result"]
    assert res["sold"] and res["qty"] == 2 and res["price"] == 90 and res["coins"] == 180
    assert res["upsell"] == "took" and r["units"] == 2 and r["shelves"][0]["qty"] == 5
    assert await _coins(game, alice) == before + 180
    # worth only 0.5 x 120 = 60 to them: they keep to the one, at the full tag, no hard feelings
    await _pin(game, sid, 1, budget=120, upsell=True, second=0.5)
    r = await _act(game, alice, sid, 1, "upsell")
    res = r["result"]
    assert res["sold"] and res["qty"] == 1 and res["price"] == 100 and res["upsell"] == "declined"
    assert r["streak"] == 2 and not res["streak_broken"]
    # not everyone is offered it, and nobody is when one unit is left
    await _pin(game, sid, 2, budget=120, upsell=False)
    v = (await _get(game, alice, f"shop/rush/{sid}"))["customer"]
    assert "upsell" not in v["actions"] and "upsell" not in v["opening"]
    r = await _act(game, alice, sid, 2, "upsell", expect=400)
    await _act(game, alice, sid, 2, "ring")
    await _pin(game, sid, 3, budget=120, upsell=True, qty=2)       # already wants two
    assert "upsell" not in (await _get(game, alice, f"shop/rush/{sid}"))["customer"]["actions"]
    await _act(game, alice, sid, 3, "ring")                        # 2 more gone: 1 left
    await _pin(game, sid, 4, budget=120, upsell=True)
    assert "upsell" not in (await _get(game, alice, f"shop/rush/{sid}"))["customer"]["actions"]
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert reveal["upsells"] == {"offered": 2, "tried": 2, "took": 1}
    assert rushfolk.upsell_price(1) is None and rushfolk.upsell_price(10) == 9


# -- tells ----------------------------------------------------------------------------------

def test_tells_are_a_skill_honest_mostly_and_never_a_number():
    # the bucket is the truth; the cue shown is right most of the time
    right = {}
    for bucket in rushfolk.ROOM_NAMES:
        ids = {cue for cue, _ in rushfolk.PURSE_TELLS[bucket]}
        for extra in rushfolk.PURSE_TELLS_BY_TYPE.values():
            pass
        ok = 0
        for k in range(600):
            t = rushfolk.purse_tell("regular", "folk:docker", bucket, f"seed:{k}")
            ok += t["id"] in ids
            assert t["about"] == "purse" and not re.search(r"\d", t["text"])
        right[bucket] = ok / 600
    assert all(0.65 < v < 0.9 for v in right.values()), right
    # a tight purse and a deep purse are hardly ever mistaken for each other
    deep_ids = {cue for cue, _ in rushfolk.PURSE_TELLS["deep"]}
    wrong = sum(rushfolk.purse_tell("regular", "folk:docker", "tight", f"s:{k}")["id"] in deep_ids
                for k in range(600))
    assert wrong == 0
    # the same seed always shows the same cue (a reload cannot re-roll it)
    assert (rushfolk.purse_tell("thrifty", "folk:thrifty", "some", "abc")
            == rushfolk.purse_tell("thrifty", "folk:thrifty", "some", "abc"))
    # caravan traders keep a straighter face than penny-pinchers
    def blank(typ):
        return sum(rushfolk.purse_tell(typ, "x", "plenty", f"b:{k}")["id"]
                   in {c for c, _ in rushfolk.PURSE_TELLS["blank"]} for k in range(600))
    assert blank("caravan") > blank("thrifty") * 2
    # room buckets
    assert rushfolk.room_bucket(100, 103) == "tight" and rushfolk.room_bucket(100, 110) == "some"
    assert rushfolk.room_bucket(100, 130) == "plenty" and rushfolk.room_bucket(100, 180) == "deep"
    # the temper cue matches the temper whenever it is shown
    for touchy in (True, False):
        ids = {c for c, _ in rushfolk.TEMPER_TELLS[touchy]}
        shown = [rushfolk.temper_tell("regular", touchy, f"t:{k}") for k in range(300)]
        assert all(t["id"] in ids for t in shown if t)
        assert 0.6 < sum(1 for t in shown if t) / 300 < 0.9


async def test_every_customer_who_can_pay_carries_tells(game):
    alice = game["students"][0]
    await _stock(game, alice, price=100)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    await _pin(game, sid, 0, budget=103, touchy=True)                # tight, prickly, honest
    v = (await _get(game, alice, f"shop/rush/{sid}"))["customer"]
    again = (await _get(game, alice, f"shop/rush/{sid}"))["customer"]
    assert v["tells"] == again["tells"]
    purse = next(t for t in v["tells"] if t["about"] == "purse")
    temper = next(t for t in v["tells"] if t["about"] == "temper")
    assert purse["id"] in {c for c, _ in rushfolk.PURSE_TELLS["tight"]}
    assert temper["id"] in {c for c, _ in rushfolk.TEMPER_TELLS[True]}
    await _act(game, alice, sid, 0, "ring")
    await _pin(game, sid, 1, budget=190)                             # deep, easygoing
    v = (await _get(game, alice, f"shop/rush/{sid}"))["customer"]
    assert next(t for t in v["tells"] if t["about"] == "purse")["id"] in {
        c for c, _ in rushfolk.PURSE_TELLS["deep"]}
    await _act(game, alice, sid, 1, "ring")
    # a haggler's tell says how near they are to paying, in words
    await _pin(game, sid, 2, budget=99, haggle=True, stretch=0.05)   # firm would work
    v = (await _get(game, alice, f"shop/rush/{sid}"))["customer"]
    assert v["opening"]["kind"] == "offer"
    assert v["tells"][0]["id"] in {c for c, _ in rushfolk.HAGGLE_TELLS["firm"]}
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert reveal["customers"][0]["tells"] and reveal["customers"][0]["touchy"] is True


# -- regulars ---------------------------------------------------------------------------------

async def test_regulars_remember_how_they_were_treated_and_come_back(game):
    alice = game["students"][0]
    await _stock(game, alice, price=100, qty=60)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    people = [("folk:docker", "Big Osk"), ("folk:apprentice", "Wren"), ("folk:baker", "Mother Brioche"),
              ("folk:miner", "Dusty Col")]
    # Osk: rung up fairly. Wren: a push that missed. Brioche: a push that landed. Col: stormed out.
    await _pin(game, sid, 0, budget=130, persona=people[0][0], name=people[0][1])
    await _act(game, alice, sid, 0, "ring")
    await _pin(game, sid, 1, budget=105, persona=people[1][0], name=people[1][1])
    await _act(game, alice, sid, 1, "push", price=118)
    await _pin(game, sid, 2, budget=130, persona=people[2][0], name=people[2][1])
    await _act(game, alice, sid, 2, "push", price=118)
    await _pin(game, sid, 3, budget=105, persona=people[3][0], name=people[3][1], touchy=True)
    await _act(game, alice, sid, 3, "push", price=118)
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    changed = {r["name"]: r for r in reveal["regulars"]}
    assert changed["Big Osk"]["standing"] == "warm" and changed["Big Osk"]["change"] == "new"
    assert changed["Wren"]["standing"] == "wary" and changed["Dusty Col"]["standing"] == "wary"
    assert "Mother Brioche" not in changed                   # paid a little over: no strong feelings
    async with game["session_factory"]() as db:
        rows = {r.persona_id: r for r in (await db.scalars(select(ShopRegular))).all()}
    assert rows["folk:docker"].standing == 1 and rows["folk:docker"].last_note == "fair"
    assert rows["folk:apprentice"].standing == -1 and rows["folk:apprentice"].last_note == "soured"
    assert rows["folk:baker"].standing == 0 and rows["folk:baker"].last_note == "pushed"
    assert rows["folk:miner"].standing == -2 and rows["folk:miner"].last_note == "stormed"
    assert rows["folk:docker"].visits == 1 and rows["folk:docker"].units == 1
    assert rows["folk:docker"].spent == 100
    book = (await _get(game, alice, "shop/front"))["rush"]["regulars"]
    assert book[0]["name"] == "Big Osk" and book[0]["standing"] == "warm"
    assert book[0]["note"] == rushfolk.MEMORY_NOTE["fair"]
    assert (await _get(game, alice, "shop/regulars"))["regulars"][0]["persona"] == "folk:docker"
    # nobody comes back the same day; from tomorrow the warm ones do, on top of the walk-ins
    encore = await _post(game, alice, "shop/rush")
    assert not any(c["returning"] for c in (await _row(game, encore["session_id"])).customers)
    await _post(game, alice, "shop/rush/finish", {"session_id": encore["session_id"]})
    async with game["session_factory"]() as db:              # make Osk a fond regular
        async with db.begin():
            osk = await db.scalar(select(ShopRegular).where(ShopRegular.persona_id == "folk:docker"))
            osk.standing = 3
    came = 0
    for day in range(6):
        await _close_day(game)
        s = await _post(game, alice, "shop/rush")
        row = await _row(game, s["session_id"])
        back = [c for c in row.customers if c.get("regular")]
        if any(c["persona"] == "folk:docker" for c in back):
            came += 1
            osk_c = next(c for c in back if c["persona"] == "folk:docker")
            assert osk_c["returning"] and not osk_c["touchy"] and osk_c["regular"]["standing"] == 3
            assert len(row.customers) >= 10                  # the fond come on top of the walk-ins
        faces = [c["persona"] for c in row.customers]
        assert len(set(faces)) == len(faces)                 # one face, one visit
        for c in back:
            if c["regular"]["standing"] < 0:
                assert c["touchy"]                           # the soured are prickly
        # ring the fond regular up when he is on the counter: he tips, and says so
        if s["customer"].get("regular"):
            assert s["customer"]["returning"]
            assert any(t["about"] == "memory" for t in s["customer"]["tells"])
        await _post(game, alice, "shop/rush/finish", {"session_id": s["session_id"]})
    assert came >= 3                                         # a fond regular comes most days


async def test_a_fond_regular_tips_and_a_wary_one_can_be_won_back(game):
    alice = game["students"][0]
    await _stock(game, alice, price=100)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    fond = {"visits": 4, "standing": 3, "note": "fair"}
    await _pin(game, sid, 0, budget=130, regular=fond, returning=True)
    v = (await _get(game, alice, f"shop/rush/{sid}"))["customer"]
    assert v["regular"] == {"visits": 4, "standing": "fond", "note": rushfolk.MEMORY_NOTE["fair"]}
    assert v["tells"][0] == {"id": "regular_fond", "about": "memory",
                             "text": "Visit 5. Last time: " + rushfolk.MEMORY_NOTE["fair"]}
    assert v["opening"]["line"] in rushfolk.MEMORY_FOND
    r = await _act(game, alice, sid, 0, "ring")
    assert r["result"]["tip"] == 5                           # rounds the bill up
    wary = {"visits": 1, "standing": -1, "note": "soured"}
    async with game["session_factory"]() as db:
        async with db.begin():
            db.add(ShopRegular(world_id=uuid.UUID(game["world_id"]),
                               player_id=uuid.UUID(alice["player_id"]),
                               persona_id="folk:apprentice", visits=1, standing=-1,
                               last_day=0, last_note="soured"))
    await _pin(game, sid, 1, budget=130, regular=wary, returning=True, touchy=True,
               persona="folk:apprentice", name="Wren")
    v = (await _get(game, alice, f"shop/rush/{sid}"))["customer"]
    assert v["regular"]["standing"] == "wary" and v["opening"]["line"] in rushfolk.MEMORY_WARY
    await _act(game, alice, sid, 1, "ring")
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    wren = next(r for r in reveal["regulars"] if r["name"] == "Wren")
    assert wren["was"] == "wary" and wren["standing"] == "new" and wren["change"] == "up"


def test_the_deal_with_a_book_is_seeded_and_never_doubles_a_persona_early():
    ctx = {"going": {"bread": {"going": 150}}, "conditions": []}
    perks = dict(shopkit.PERK_ZERO)
    rivals = {"bread": {"name": "m", "price": 150}}
    book = [{"persona": "folk:docker", "visits": 3, "standing": 3, "note": "fair", "last_good": "bread"},
            {"persona": "folk:monk", "visits": 2, "standing": 2, "note": "pair", "last_good": "bread"},
            {"persona": "folk:child", "visits": 1, "standing": -1, "note": "soured", "last_good": None},
            {"persona": "caravan:tam", "visits": 9, "standing": 3, "note": "fair", "last_good": "bread"}]
    a = rush_svc._deal(random.Random("s"), ctx, {"bread": 9}, perks, rivals, book=book)
    b = rush_svc._deal(random.Random("s"), ctx, {"bread": 9}, perks, rivals, book=book)
    assert a == b and [c["i"] for c in a] == list(range(len(a)))
    back_n = []
    for seed in range(60):
        deal = rush_svc._deal(random.Random(f"k{seed}"), ctx, {"bread": 9}, perks, rivals, book=book)
        back = [c for c in deal if c.get("regular")]
        back_n.append(len(deal) - 10)                    # those who came on top of the walk-ins
        assert 10 <= len(deal) <= rush_svc.CUSTOMER_CAP
        assert all(c["persona"] != "caravan:tam" for c in back)      # caravans are not regulars
        for c in back:
            assert c["returning"] and c["type"] == rushfolk.PERSONA_TYPE[c["persona"]]
        # one face, one visit
        faces = [c["persona"] for c in deal]
        assert len(set(faces)) == len(faces), faces
        # the soured child is recognised whether he was sent for or just wandered in
        for c in deal:
            if c["persona"] == "folk:child":
                assert c["regular"]["standing"] == -1 and c["touchy"] and c["returning"]
        # the fond come with a fuller purse than a stranger of their kind, on average (below)
    assert 1.2 < statistics.mean(back_n) < 2.6 and max(back_n) <= 3
    fond = [rush_svc._deal(random.Random(f"f{k}"), ctx, {"bread": 9}, perks, rivals, book=book[:1])
            for k in range(300)]
    purse = [c["budget"] for d in fond for c in d if c.get("regular")]
    strangers = [c["budget"] for d in fond for c in d if c["type"] == "regular" and not c.get("regular")]
    assert statistics.mean(purse) > statistics.mean(strangers) * 1.05


# -- bell tokens ------------------------------------------------------------------------------

async def _grant_token(game, who, reason="chest", key=None, n=1):
    async with game["session_factory"]() as db:
        async with db.begin():
            from app.models import World

            world = await db.get(World, uuid.UUID(game["world_id"]))
            player = await db.get(Player, uuid.UUID(who["player_id"]))
            return await rush_svc.grant_bell_token(db, world, player, reason, key=key, n=n)


async def test_bell_tokens_are_granted_capped_and_idempotent_by_key(game):
    alice = game["students"][0]
    assert (await _get(game, alice, "shop/front"))["rush"]["tokens"] == {
        "held": 0, "cap": 3, "per_day": 2, "used_today": 0, "can_use": False, "waiting": []}
    assert await _count(game, ShopBell) == 0                 # the GET made no row
    g = await _grant_token(game, alice, "chest", key="chest:3")
    assert g == {"granted": 1, "tokens": 1, "cap": 3, "capped": False, "reason": "chest"}
    again = await _grant_token(game, alice, "chest", key="chest:3")
    assert again["granted"] == 0 and again["tokens"] == 1 and again["repeat"]
    assert (await _grant_token(game, alice, "streak", key="streak:3"))["tokens"] == 2
    assert (await _grant_token(game, alice, "rank_up"))["tokens"] == 3         # no key: always counts
    full = await _grant_token(game, alice, "chest", key="chest:4")
    assert full["granted"] == 0 and full["capped"] and full["tokens"] == 3     # the rope is full
    big = await _grant_token(game, game["students"][1], "dev", n=10)
    assert big["granted"] == 3 and big["tokens"] == 3
    ev = await _events(game, "bell_token", alice)
    assert [e.payload["granted"] for e in ev] == [1, 1, 1]
    assert ev[0].payload == {"reason": "chest", "granted": 1, "tokens": 1, "key": "chest:3"}
    # NPCs hold no tokens
    async with game["session_factory"]() as db:
        async with db.begin():
            from app.models import World

            world = await db.get(World, uuid.UUID(game["world_id"]))
            npc = await db.scalar(select(Player).where(Player.world_id == world.id, Player.is_npc))
            assert (await rush_svc.grant_bell_token(db, world, npc, "chest"))["granted"] == 0


async def test_a_token_rings_an_extra_rush_two_a_day_at_most(game):
    alice = game["students"][0]
    await _finish_day_one(game, alice, qty=80)               # day two: one free rush
    await _grant_token(game, alice, "dev", n=3)
    s = await _post(game, alice, "shop/rush")
    assert not s["token_spent"] and s["tokens"]["held"] == 3
    again = await _post(game, alice, "shop/rush", {"use_token": True})
    assert again["resumed"] and again["session_id"] == s["session_id"]     # a resume spends nothing
    await _post(game, alice, "shop/rush/finish", {"session_id": s["session_id"]})
    st = (await _get(game, alice, "shop/front"))["rush"]
    assert st["available"] and st["needs_token"] and st["free_left"] == 0
    assert st["tokens"] == {"held": 3, "cap": 3, "per_day": 2, "used_today": 0, "can_use": True,
                            "waiting": []}
    r = await _post(game, alice, "shop/rush", expect=400)    # never spent by accident
    assert "bell token" in r["detail"] and "3" in r["detail"]
    for n in (1, 2):
        s = await _post(game, alice, "shop/rush", {"use_token": True})
        assert s["token_spent"] and s["tokens"]["held"] == 3 - n
        await _post(game, alice, "shop/rush/finish", {"session_id": s["session_id"]})
    st = (await _get(game, alice, "shop/front"))["rush"]
    assert not st["available"] and not st["needs_token"] and st["used_today"] == 3
    assert st["tokens"]["held"] == 1 and st["tokens"]["used_today"] == 2 and not st["tokens"]["can_use"]
    assert "tomorrow" in st["reason"].lower()
    r = await _post(game, alice, "shop/rush", {"use_token": True}, expect=400)
    async with game["session_factory"]() as db:
        bell = await db.get(ShopBell, uuid.UUID(alice["player_id"]))
        assert (bell.tokens, bell.earned, bell.spent) == (1, 3, 2)
    started = await _events(game, "rush_started", alice)
    assert [e.payload["token"] for e in started] == [False, False, False, True, True]
    # a token does not open bare shelves, and is not spent trying
    await _close_day(game)
    await _post(game, alice, "shop", {"good_id": "bread", "price": 150, "qty": 0})
    assert "bare" in (await _post(game, alice, "shop/rush", {"use_token": True}, expect=400))["detail"]
    async with game["session_factory"]() as db:
        assert (await db.get(ShopBell, uuid.UUID(alice["player_id"]))).tokens == 1


async def _town_earns(game, who, chest_days=(), streak=None):
    """What the rest of the town writes when a merchant opens an errands chest
    or keeps a login streak: the rows themselves, nothing about tokens."""
    from app.models import DailyErrand, Streak, World

    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            pid = uuid.UUID(who["player_id"])
            for d in chest_days:
                db.add(DailyErrand(world_id=world.id, player_id=pid, world_day=d, items=[],
                                   chest_claimed=True, chest_crate=0,
                                   chest_reward={"kind": "coins", "amount": 5, "gained": 5}))
            if streak is not None:
                row = await db.scalar(select(Streak).where(Streak.player_id == pid,
                                                           Streak.kind == "login"))
                if row is None:
                    row = Streak(world_id=world.id, player_id=pid, kind="login")
                    db.add(row)
                row.count, row.best, row.last_day = streak, streak, world.world_day
            return world.world_day


def test_streak_milestones_are_day_three_then_every_seventh():
    marks = [rush_svc.streak_milestone(n) for n in range(0, 16)]
    assert marks == [None, None, None, 3, 3, 3, 3, 7, 7, 7, 7, 7, 7, 7, 14, 14]


async def test_the_chest_and_the_streak_leave_tokens_at_the_shop_door(game):
    alice = game["students"][0]
    await _finish_day_one(game, alice)
    await _stock(game, alice, price=150)
    day = await _town_earns(game, alice, chest_days=[], streak=2)
    assert (await _get(game, alice, "shop/front"))["rush"]["tokens"]["held"] == 0
    # today's chest is opened, and the login streak reaches day 3
    await _town_earns(game, alice, chest_days=[day], streak=3)
    st = (await _get(game, alice, "shop/front"))["rush"]
    assert st["tokens"]["held"] == 2 and st["tokens"]["waiting"] == ["chest", "streak"]
    assert (await _get(game, alice, "shop/regulars"))["tokens"]["held"] == 2
    assert await _count(game, ShopBell) == 0 and not await _events(game, "bell_token", alice)  # reads stay pure
    # the free rush first; the tokens go on the rope at the door and stay unspent
    s = await _post(game, alice, "shop/rush")
    assert not s["token_spent"] and s["tokens"]["held"] == 2
    await _post(game, alice, "shop/rush/finish", {"session_id": s["session_id"]})
    ev = await _events(game, "bell_token", alice)
    assert [(e.payload["reason"], e.payload["key"]) for e in ev] == [
        ("chest", f"chest:{day}"), ("streak", "streak:3")]
    st = (await _get(game, alice, "shop/front"))["rush"]
    assert st["needs_token"] and st["tokens"]["held"] == 2 and st["tokens"]["waiting"] == []
    s = await _post(game, alice, "shop/rush", {"use_token": True})
    assert s["token_spent"] and s["tokens"]["held"] == 1
    await _post(game, alice, "shop/rush/finish", {"session_id": s["session_id"]})
    # a key pays once, whichever side grants it: the chest wiring itself later is harmless
    late = await _grant_token(game, alice, "chest", key=f"chest:{day}")
    assert late["granted"] == 0 and late["repeat"] and late["tokens"] == 1
    assert (await _get(game, alice, "shop/front"))["rush"]["tokens"]["held"] == 1
    # a streak that has lapsed earns nothing, and neither does a chest from long ago
    bob = game["students"][1]
    await _town_earns(game, bob, chest_days=[day - 3], streak=7)
    async with game["session_factory"]() as db:
        async with db.begin():
            from app.models import Streak

            row = await db.scalar(select(Streak).where(
                Streak.player_id == uuid.UUID(bob["player_id"]), Streak.kind == "login"))
            row.last_day = day - 2
    assert (await _get(game, bob, "shop/front"))["rush"]["tokens"]["held"] == 0


async def test_tokens_at_the_door_never_pass_the_cap(game):
    alice = game["students"][0]
    await _finish_day_one(game, alice)
    await _stock(game, alice, price=150)
    await _grant_token(game, alice, "dev", n=2)
    day = await _town_earns(game, alice, chest_days=[], streak=None)
    await _town_earns(game, alice, chest_days=[day - 1, day], streak=7)
    st = (await _get(game, alice, "shop/front"))["rush"]["tokens"]
    assert st["held"] == 3 and st["waiting"] == ["chest"]            # one fits; the rope is full
    s = await _post(game, alice, "shop/rush")
    assert s["tokens"]["held"] == 3
    async with game["session_factory"]() as db:
        bell = await db.get(ShopBell, uuid.UUID(alice["player_id"]))
        assert bell.tokens == 3 and {f"chest:{day - 1}", f"chest:{day}", "streak:7"} <= set(bell.keys)
    await _post(game, alice, "shop/rush/finish", {"session_id": s["session_id"]})
    assert (await _get(game, alice, "shop/front"))["rush"]["tokens"]["waiting"] == []   # gone, not hoarded


async def test_a_rank_up_in_a_rush_rings_the_bell_once(game):
    from app.services import renown as renown_svc

    alice = game["students"][0]
    floor = renown_svc.RANKS[1].floor
    await _grant(game, alice, renown=floor - 1)              # one short of the next rank
    await _stock(game, alice, price=100)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    await _pin(game, sid, 0, budget=150)
    await _act(game, alice, sid, 0, "ring")
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert reveal["renown"]["rank_up"]["to"]["id"] == renown_svc.RANKS[1].id
    assert reveal["bell_token"]["granted"] == 1 and reveal["bell_token"]["tokens"] == 1
    assert len(await _events(game, "bell_token", alice)) == 1
    again = await _grant_token(game, alice, "rank_up", key=f"rank:{renown_svc.RANKS[1].id}")
    assert again["granted"] == 0                              # the same milestone never pays twice


# -- the grand opening ------------------------------------------------------------------------

async def test_the_first_rush_is_a_grand_opening_set_up_to_go_well(game):
    alice = game["students"][0]
    assert all(g["good_id"] != "bread" for g in await _pays(game, alice))    # none held yet
    await _grant(game, alice, goods={"bread": 30})
    tag = next(g for g in await _pays(game, alice) if g["good_id"] == "bread")["suggest"]
    await _post(game, alice, "shop", {"good_id": "bread", "price": tag, "qty": 30})
    st = (await _get(game, alice, "shop/front"))["rush"]
    assert st["grand_opening"] and st["limit"] == 2 and st["free_left"] == 2
    assert st["open_session_id"] is None and st["open_remaining_s"] is None
    s = await _post(game, alice, "shop/rush")
    st = (await _get(game, alice, "shop/front"))["rush"]
    assert st["open_session_id"] == s["session_id"] and 0 < st["open_remaining_s"] <= s["duration_s"]
    sid = s["session_id"]
    assert s["grand_opening"] and s["coach"] == rushfolk.COACH["welcome"]
    row = await _row(game, sid)
    assert row.context["grand"] and all(c["type"] != "caravan" for c in row.customers)
    assert [c["type"] for c in row.customers[:3]] == ["regular", "flush", "regular"]
    assert [c["script"] for c in row.customers[:3]] == ["ring", "push", "upsell"]
    assert not any(c["touchy"] for c in row.customers[:3])
    # 1: can pay the tag: ring it up
    c0 = s["customer"]
    assert c0["opening"]["kind"] == "buy" and c0["coach"] == rushfolk.COACH["ring"]
    r = await _act(game, alice, sid, 0, "ring")
    assert r["result"]["sold"] and r["result"]["price"] == tag
    # 2: a purse with room, an honest tell, and the bold push lands
    c1 = r["customer"]
    assert c1["opening"]["kind"] == "buy" and c1["coach"] == rushfolk.COACH["push"]
    assert next(t for t in c1["tells"] if t["about"] == "purse")["id"] in {
        c for b in ("plenty", "deep") for c, _ in rushfolk.PURSE_TELLS[b]
    } | {c for (t, b), v in rushfolk.PURSE_TELLS_BY_TYPE.items() if b in ("plenty", "deep") for c, _ in v}
    r = await _act(game, alice, sid, 1, "push", price=c1["opening"]["push"]["bold"])
    assert r["result"]["push"] == "landed"
    # 3: takes two for a little less
    c2 = r["customer"]
    assert "upsell" in c2["actions"] and c2["coach"] == rushfolk.COACH["upsell"]
    r = await _act(game, alice, sid, 2, "upsell")
    assert r["result"]["upsell"] == "took" and r["result"]["qty"] == 2 and r["streak"] == 3
    assert r["stars"] >= 1                                    # three happy customers: a star
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert reveal["grand_opening"] and reveal["encore"]      # one more is waiting, free
    st = (await _get(game, alice, "shop/front"))["rush"]
    assert st["available"] and not st["needs_token"] and st["encore"] and not st["grand_opening"]
    s2 = await _post(game, alice, "shop/rush")
    assert not s2["grand_opening"] and s2["coach"] is None and not s2["token_spent"]
    row2 = await _row(game, s2["session_id"])
    assert not any(c.get("script") for c in row2.customers)
    assert all(c["coach"] is None for c in [s2["customer"]])
    await _post(game, alice, "shop/rush/finish", {"session_id": s2["session_id"]})
    assert not (await _get(game, alice, "shop/front"))["rush"]["available"]
    started = await _events(game, "rush_started", alice)
    assert [e.payload["grand"] for e in started] == [True, False]


async def _pays(game, who):
    return (await _get(game, who, "shop/pays"))["goods"]


async def test_a_silly_tag_is_not_rescued_by_the_grand_opening(game):
    alice = game["students"][0]
    await _stock(game, alice, price=900)                      # six times the going price
    s = await _post(game, alice, "shop/rush")
    row = await _row(game, s["session_id"])
    assert all(c["budget"] < 900 for c in row.customers[:3])  # friendly, not foolish
    assert s["customer"]["opening"]["kind"] != "buy"
    assert s["customer"]["coach"] == rushfolk.COACH["steep"]


def test_the_grand_opening_deal_is_friendly_at_any_sensible_tag():
    perks = dict(shopkit.PERK_ZERO)
    for good in ("grain", "fish", "flour", "bread", "garments", "tapestries"):
        ref = T.GOODS[good].anchor
        ctx = {"going": {good: {"going": ref}}, "conditions": []}
        tag = rushfolk.sensible_tag(ref, good)
        for seed in range(40):
            deal = rush_svc._deal(random.Random(f"g{seed}"), ctx, {good: 12}, perks,
                                  {good: {"name": "m", "price": ref}}, grand={"tags": {good: tag}})
            assert len(deal) == 10
            first = deal[:3]
            assert all(rush_svc.opening_for(c, tag)["kind"] == "buy" for c in first), (good, seed)
            bold = rushfolk.push_prices(tag)["bold"]
            assert rush_svc._resolve(first[1], {"tag": tag, "kind": "buy"}, "push", perks, bold)[
                "push"] == "landed"
            each = rushfolk.upsell_price(tag)
            if each and first[2]["upsell"]:
                out = rush_svc._resolve(first[2], {"tag": tag, "kind": "buy",
                                                   "upsell": {"price": each}}, "upsell", perks)
                assert out["upsell"] == "took"


def test_the_grand_opening_never_writes_over_a_customer_the_kit_paid_for():
    """The friendly first three are moved to the front, not stamped over the
    queue: a cart's caravan and a lantern's big spender still come."""
    perks = {**shopkit.PERK_ZERO, "caravan": 1, "flush": 1, "walk_ins": 2}
    ref = T.GOODS["bread"].anchor
    ctx = {"going": {"bread": {"going": ref}}, "conditions": []}
    tag = rushfolk.sensible_tag(ref, "bread")
    for seed in range(120):
        deal = rush_svc._deal(random.Random(f"k{seed}"), ctx, {"bread": 30}, perks,
                              {"bread": {"name": "m", "price": ref}}, grand={"tags": {"bread": tag}})
        kinds = [c["type"] for c in deal]
        assert len(kinds) == 10 + 2 + 1 + 1, seed
        assert kinds[:3] == ["regular", "flush", "regular"], seed
        assert kinds.count("caravan") == 1 and kinds.index("caravan") >= 3, seed
        assert [c["script"] for c in deal[:3]] == ["ring", "push", "upsell"]
        assert len({c["persona"] for c in deal}) == len(deal), seed          # one face, one visit


# -- the shop must pay --------------------------------------------------------------------------

def _plain_rush(good, tagx, seed, stock=10):
    """A rush with no pushing at all (ring, meet halfway, match): (coins, units)."""
    perks = dict(shopkit.PERK_ZERO)
    ref = T.GOODS[good].anchor
    ctx = {"going": {good: {"going": ref}}, "conditions": []}
    deal = rush_svc._deal(random.Random(seed), ctx, {good: stock}, perks,
                          {good: {"name": "the Market", "price": ref}})
    tag = tagx if isinstance(tagx, int) else max(1, round(ref * tagx))
    left, coins, units = stock, 0, 0
    for c in deal:
        if left <= 0:
            break
        op = rush_svc.opening_for(c, tag)
        action = {"buy": "ring", "offer": "halfway", "rival": "match", "walk": "next"}[op["kind"]]
        out = rush_svc._resolve(c, {"tag": tag, **op}, action, perks)
        if out["sold"]:
            q = min(c["qty"], left)
            left -= q
            units += q
            coins += q * out["unit"]
    return coins, units


def test_a_rush_at_the_suggested_tag_beats_an_instant_sale_at_the_market():
    for good in ("grain", "fish", "flour", "bread", "garments", "tapestries", "medicine"):
        ref = T.GOODS[good].anchor
        tag = rushfolk.sensible_tag(ref, good)
        assert tag > ref                                      # never suggests selling under the Market
        runs = [_plain_rush(good, tag, f"{good}:{k}") for k in range(250)]
        coins = statistics.mean(r[0] for r in runs)
        units = statistics.mean(r[1] for r in runs)
        # the Market's waiting buyers pay AT MOST the going price for these units
        assert coins > units * ref * 1.08, (good, coins, units)          # a clear premium a unit
        assert coins > 10 * ref * 0.98, (good, coins)         # and the whole shelf's worth, near enough
        assert units >= 7.5, (good, units)                    # while most of the shelf sells
        share = rushfolk.share_who_can_pay(tag, ref, good)
        assert 0.55 <= share <= 0.75
        assert rushfolk.share_who_can_pay(tag + max(1, ref // 20), ref, good) < share
    # the sweet spot of the whole distribution is above the going price too
    for good in ("bread", "flour"):
        take = {x: statistics.mean(_plain_rush(good, x, f"s{k}")[0] for k in range(200))
                for x in (0.9, 1.0, 1.2, 1.3)}
        assert max(take[1.2], take[1.3]) > take[1.0] > take[0.9]


def test_the_overnight_crowd_and_the_row_band_did_not_move():
    # The richer purse is the rush's alone: the hardening clamps keep their numbers.
    assert rushfolk.OVERNIGHT_PREMIUM == 1.12 < rushfolk.RETAIL_PREMIUM
    assert shops_svc.row_band(100) == (56, 180)
    assert shops_svc.row_band(9) == (5, 17)
    rng = random.Random(4)
    night = [rushfolk.draw_shopper_budget(rng, 150, "bread") for _ in range(4000)]
    day = [rushfolk.draw_budget(rng, 150, "bread", "regular") for _ in range(4000)]
    assert 150 < statistics.median(night) < 150 * 1.2 < statistics.median(day)


async def test_the_shop_says_honestly_what_the_market_pays(game):
    alice, bob = game["students"][:2]
    await _stock(game, alice, price=180, qty=10)
    await _grant(game, alice, goods={"grain": 5})
    await _grant(game, bob, coins=5000)
    # bob is the Market's only waiting buyer: 6 loaves at 150, 6 more at 140
    for price in (150, 140):
        r = await game["client"].post(_url(game, "orders"), headers=hdr(bob["token"]),
                                      json={"good_id": "bread", "side": "buy", "qty": 6,
                                            "price": price})
        assert r.status_code == 200, r.text
    n_events = await _count(game, EconEvent)
    pays = await _get(game, alice, "shop/pays")
    assert await _count(game, EconEvent) == n_events and pays == await _get(game, alice, "shop/pays")
    bread = next(g for g in pays["goods"] if g["good_id"] == "bread")
    assert bread["market"] == {"one": 150, "qty": 10, "filled": 10, "total": 6 * 150 + 4 * 140,
                               "unit": 146}
    assert bread["tag"] == 180 and bread["on_shelf"] == 10
    assert bread["suggest"] == rushfolk.sensible_tag(bread["going"], "bread")
    assert bread["edge_pct"] == round((bread["suggest"] - 150) * 100 / 150)
    assert str(bread["suggest"]) in bread["line"] and "150" in bread["line"]
    assert 55 <= bread["can_pay_pct"] <= 75 and bread["tag_can_pay_pct"] is not None
    grain = next(g for g in pays["goods"] if g["good_id"] == "grain")
    assert grain["market"]["one"] == 0 and grain["edge_pct"] is None
    assert "Nobody at the Market" in grain["line"]
    assert pays["yours"] is None
    # own bids never count as the Market
    r = await game["client"].post(_url(game, "orders"), headers=hdr(alice["token"]),
                                  json={"good_id": "grain", "side": "buy", "qty": 2, "price": 9})
    assert r.status_code == 200, r.text
    assert next(g for g in await _pays(game, alice) if g["good_id"] == "grain")["market"]["one"] == 0
    # after a rush the shop reports what it really took against that Market price
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    for i in range(3):
        await _pin(game, sid, i, budget=260)
        await _act(game, alice, sid, i, "ring")
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    # numbers round: measured at the board's own "Market pays" (150) as the bell
    # rang, never a walk down the bid book the board does not show
    market = {k: reveal["market"][k] for k in ("would_pay", "took", "units", "edge", "edge_pct")}
    assert market == {"would_pay": 3 * 150, "took": 540, "units": 3, "edge": 540 - 450,
                      "edge_pct": 20}
    assert reveal["market"]["priced_at"] == "market_pays" and "450" in reveal["market"]["line"]
    assert reveal["curves"]["bread"]["market_unit"] == 150
    assert reveal["curves"]["bread"]["your_unit"] == 180
    yours = (await _get(game, alice, "shop/pays"))["yours"]
    assert yours["took"] == 540 and yours["market_would_pay"] == 450 and yours["edge_pct"] == 20
    assert "20% more" in yours["line"]
    assert (await _get(game, alice, "shop/front"))["rush"]["last"]["edge_pct"] == 20


async def test_the_ledger_balances_through_pushes_pairs_and_tips(game):
    alice = game["students"][0]
    await _grant(game, alice, coins=50_000, renown=5000)
    await _post(game, alice, "shop/kit/buy", {"id": "peacock"})
    await _stock(game, alice, price=120, qty=25)
    before = await _coins(game, alice)
    s = await _post(game, alice, "shop/rush")
    sid, cust = s["session_id"], s["customer"]
    rng = random.Random(7)
    while cust:
        acts = cust["actions"]
        action = rng.choice(acts)
        more = {"price": rng.choice(list(cust["opening"]["push"].values()))} if action == "push" else {}
        if action == "lower":                       # Stage 5: the rescue names its new tag
            more = {"price": cust["opening"]["lower"]["suggest"]}
        body = await _act(game, alice, sid, cust["i"], action, **more)
        cust = body["customer"]
        if body["done"]:
            break
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert await _coins(game, alice) == before + reveal["revenue"] + reveal["tips"]
    async with game["session_factory"]() as db:
        shelf = await db.scalar(select(ShopListing).where(
            ShopListing.player_id == uuid.UUID(alice["player_id"])))
    assert shelf.qty == 25 - reveal["units"]
    assert sum(c["paid"] for c in reveal["customers"]) == reveal["revenue"]
    assert sum(c["sold_qty"] for c in reveal["customers"]) == reveal["units"]
    sales = [e.payload for e in await _events(game, "shop_sale", alice)]
    assert sum(p["qty"] * p["price"] for p in sales) == reveal["revenue"]
    for c in reveal["customers"]:
        if c["outcome"] == "bought":
            # nobody pays past their limit for an ask (pushfix: the purse
            # times their give, `reach`, shown once the rush is over)...
            assert c["push"] is None or c["unit"] <= c["reach"]
            if c["push"] == "landed":
                assert c["unit"] == c["ask"] <= c["reach"]
            if c["push"] == "missed":
                assert c["ask"] > c["reach"] and c["unit"] < c["ask"]
        if c["push"] == "walked":
            assert c["ask"] > c["budget"] and c["touchy"] and c["outcome"] == "walked"
    assert reveal["pushes"]["tried"] == sum(1 for c in reveal["customers"] if c["push"])


# -- questions only when the data supports them ---------------------------------------------------

def _cust(i, budget, outcome="bought", tag=150, paid=None, qty=1, **more):
    sold = qty if outcome == "bought" else 0
    row = {"i": i, "name": f"Folk {i}", "type": "regular", "good_id": "bread", "qty": qty,
           "budget": budget, "purse": budget, "outcome": outcome, "sold_qty": sold,
           "paid": (tag * sold if paid is None else paid), "action": "ring" if sold else "next",
           "kind": "buy" if budget >= tag else "walk", "tag": tag, "rival": None,
           "ask": None, "push": None, "upsell": None, "second": 0.8, "returning": False}
    row.update(more)
    return row


def _facts(customers, tags=(150,), stock=20, left=None, **over):
    sold = sum(c["sold_qty"] for c in customers)
    facts = {"customers": customers, "stock_start": {"bread": stock},
             "stock_end": {"bread": stock - sold if left is None else left},
             "tags": {"bread": list(tags)}, "going": {"bread": 150}, "names": {"bread": "Bread"},
             "perks": dict(shopkit.PERK_ZERO), "equipped": [], "reason": "no_more", "unmet": 0}
    facts.update(over)
    return facts


def _sound(q, facts):
    """Every number a built question quotes must follow from the facts."""
    assert q["lo_id"] == rq.SHAPES[q["shape"]] and q["lo_id"] in LEARNING_OBJECTIVES
    assert len(q["choices"]) >= 3 and len(set(q["choices"])) == len(q["choices"])
    assert 0 <= q["answer"] < len(q["choices"]) and q["explanation"]
    assert "—" not in q["prompt"] + q["explanation"] + "".join(q["choices"])
    # a note for every wrong option (BANK_API `why_wrong`), aligned with the
    # shuffled choices, none for the right one, and never giving the answer away
    notes, right = q["why_wrong"], q["choices"][q["answer"]]
    assert len(notes) == len(q["choices"]) and notes[q["answer"]] == ""
    for i, note in enumerate(notes):
        if i != q["answer"]:
            assert 40 <= len(note) <= 320 and "—" not in note, note
            assert right not in note and not note.lower().startswith(right.split(":")[0].lower()), note
    assert len({n for n in notes if n}) == len(notes) - 1
    ctx, shape = q["context"], q["shape"]
    met = [c for c in facts["customers"] if c["good_id"] == ctx.get("good_id", "bread")]
    served = [c for c in facts["customers"] if c["outcome"] != "bare"]
    assert len(served) >= rq.MIN_MET
    if shape == "revenue_test":
        stock = facts["stock_start"]["bread"]
        for k in ("a", "b"):
            units = min(stock, rq.wanted(met, ctx[f"tag_{k}"]))
            assert ctx[f"units_{k}"] == units and ctx[f"revenue_{k}"] == units * ctx[f"tag_{k}"]
        assert ctx["revenue_a"] != ctx["revenue_b"] and ctx["tag_a"] != ctx["tag_b"]
        assert max(ctx["units_a"], ctx["units_b"]) >= 2 and len(met) >= rq.MIN_CROWD
        win = ctx["tag_a"] if ctx["revenue_a"] > ctx["revenue_b"] else ctx["tag_b"]
        assert q["choices"][q["answer"]].startswith(f"The {win} tag")
    elif shape == "elasticity_two_tags":
        assert len(met) >= rq.MIN_ELASTIC_CROWD
        assert ctx["price_a"] < ctx["price_b"]                       # two prices, never one
        assert ctx["units_a"] == rq.wanted(met, ctx["price_a"]) >= rq.MIN_ELASTIC_UNITS
        assert ctx["units_b"] == rq.wanted(met, ctx["price_b"]) >= 1  # never from nothing
        assert (ctx["price_b"] - ctx["price_a"]) / ctx["price_a"] >= rq.MIN_PRICE_GAP
        assert ctx["price_a"] in facts["tags"]["bread"] or ctx["price_b"] in facts["tags"]["bread"]
        dq = (ctx["units_b"] - ctx["units_a"]) / ((ctx["units_a"] + ctx["units_b"]) / 2)
        dp = (ctx["price_b"] - ctx["price_a"]) / ((ctx["price_a"] + ctx["price_b"]) / 2)
        e = abs(dq / dp)
        want = ("Perfectly inelastic" if dq == 0 else "Elastic" if e > 1.1 else
                "Inelastic" if e < 0.9 else "Unit elastic")
        assert q["choices"][q["answer"]].startswith(want)
    elif shape in ("sold_out_cheap", "left_on_shelf"):
        assert len(set(facts["tags"]["bread"])) == 1                  # "your tag" is one tag
        assert ctx["demanded"] == rq.wanted(met, ctx["tag"])
        assert ctx["supplied"] == facts["stock_start"]["bread"]
        sold = sum(c["sold_qty"] for c in met)
        assert all(c["paid"] // c["sold_qty"] >= ctx["tag"] for c in met if c["sold_qty"])
        if shape == "sold_out_cheap":
            assert ctx["demanded"] > ctx["supplied"] and facts["stock_end"]["bread"] == 0
        else:
            assert ctx["demanded"] < ctx["supplied"] and facts["unmet"] == 0
            assert ctx["left"] == facts["stock_end"]["bread"] > 0 and sold <= ctx["demanded"]
    elif shape == "lowball_surplus":
        c = next(c for c in facts["customers"] if c["name"] == ctx["customer"])
        assert ctx["gap"] == c["budget"] - ctx["paid"] > 0 and c["outcome"] == "bought"
    elif shape == "walkout_substitutes":
        c = next(c for c in facts["customers"] if c["name"] == ctx["customer"])
        assert c["outcome"] == "walked" and ctx["rival_price"] < ctx["tag"]
    elif shape == "willingness_to_pay":
        c = next(c for c in facts["customers"] if c["name"] == ctx["customer"])
        assert c["push"] == "landed" and ctx["tag"] < ctx["asked"] <= ctx["budget"]
        if ctx["other"]:
            assert ctx["other_budget"] < ctx["tag"]
    elif shape == "second_unit":
        c = next(c for c in facts["customers"] if c["name"] == ctx["customer"])
        assert ctx["extra"] > 0 and c["upsell"] == ("took" if ctx["took"] else "declined")
        if ctx["took"]:
            assert c["paid"] == 2 * ctx["each"] and ctx["extra"] == 2 * ctx["each"] - ctx["tag"]
    elif shape == "demand_dots":
        assert ctx["can_pay"] == sum(1 for c in met if c["budget"] >= ctx["tag"])
        assert ctx["can_pay_other"] == sum(1 for c in met if c["budget"] >= ctx["other"])
        assert ctx["can_pay"] != ctx["can_pay_other"] and ctx["tag"] != ctx["other"]


def _ask(facts, seed="s"):
    q = rq.build_question(facts, seed, "abcd1234")
    if q is not None:
        _sound(q, facts)
    return q


def test_degenerate_rushes_get_a_sound_question_or_none():
    # nobody came; one customer; two customers: Pip asks nothing
    assert _ask(_facts([])) is None
    assert _ask(_facts([_cust(0, 200)])) is None
    assert _ask(_facts([_cust(0, 200), _cust(1, 90, "walked")])) is None
    # everyone found the shelf bare: nothing happened at the counter
    bare = [_cust(i, 200, "bare") for i in range(8)]
    assert _ask(_facts(bare, stock=0, left=0)) is None
    # one unit sold to one customer and two bare: still nothing to ask
    assert _ask(_facts([_cust(0, 200)] + [_cust(i, 200, "bare") for i in (1, 2)], stock=1)) is None
    # three customers, one price, identical purses: no elasticity, no revenue test
    same = [_cust(i, 160) for i in range(3)]
    for seed in range(20):
        q = _ask(_facts(same), f"x{seed}")
        assert q is None or q["shape"] not in ("elasticity_two_tags", "revenue_test")
    assert rq.elasticity_two_tags(_facts(same), random.Random(1)) is None
    assert rq.revenue_test(_facts(same), random.Random(1)) is None
    assert rq.demand_dots(_facts(same), random.Random(1)) is None
    # one unit wanted at the tag: an elasticity from one unit is refused
    one = [_cust(0, 200)] + [_cust(i, 100, "walked") for i in range(1, 7)]
    assert rq.wanted(one, 150) == 1
    q = rq.elasticity_two_tags(_facts(one), random.Random(1))
    assert q is None or q["context"]["units_a"] >= rq.MIN_ELASTIC_UNITS
    # all walked, the tag far over every purse: the revenue test may ask, with honest zeros
    walked = [_cust(i, b, "walked", tag=400) for i, b in enumerate((210, 190, 175, 160, 150))]
    q = rq.revenue_test(_facts(walked, tags=(400,)), random.Random(1))
    assert q and q["context"]["units_a"] == 0 and q["context"]["revenue_a"] == 0
    assert rq.elasticity_two_tags(_facts(walked, tags=(400,)), random.Random(1)) is None
    # a tag of one copper
    penny = [_cust(i, b, tag=1) for i, b in enumerate((9, 8, 7, 3, 2, 1))]
    for seed in range(10):
        _ask(_facts(penny, tags=(1,)), f"p{seed}")
    # the bell cut the queue short: stock is left because time ran out, not because of the tag
    cut = [_cust(i, b) for i, b in enumerate((210, 190, 175, 160))]
    assert rq.left_on_shelf(_facts(cut, stock=20, unmet=6, reason="bell"), random.Random(1)) is None
    # Stage 5 (the professor's finding): all four who came could pay the tag, so
    # the 16 left over are there because few people came, and "a lower tag
    # would clear it" would be false by the card's own numbers. The surplus
    # question is not asked; its honest twin about the number of buyers is.
    assert rq.left_on_shelf(_facts(cut, stock=20), random.Random(1)) is None
    few = rq.few_buyers(_facts(cut, stock=20), random.Random(1))
    assert few and few["context"]["came"] == 4 and few["context"]["left"] == 16
    assert few["choices"][0].startswith("No: everyone who came already bought")
    # somebody WAS priced out: now a lower tag would have sold more, and it says so
    priced_out = cut + [_cust(4, 120, "walked"), _cust(5, 110, "walked")]
    q = rq.left_on_shelf(_facts(priced_out, stock=20), random.Random(1))
    assert q and "a lower tag would sell more of it" in q["choices"][0]
    assert rq.few_buyers(_facts(priced_out, stock=20), random.Random(1)) is None
    assert rq.left_on_shelf(_facts(priced_out, stock=6), random.Random(1)
                            )["choices"][0].endswith("a lower tag would clear it")
    # the tag moved mid-rush: "at your tag" has no single meaning
    assert rq.left_on_shelf(_facts(cut, tags=(180, 150), stock=20), random.Random(1)) is None
    assert rq.sold_out_cheap(_facts(cut, tags=(120, 150), stock=2, left=0), random.Random(1)) is None
    # units let go under the tag: "wanted at your tag" would contradict the units sold
    haggled = cut + [_cust(4, 140, paid=130, action="take", kind="offer")]
    assert rq.left_on_shelf(_facts(haggled, stock=20), random.Random(1)) is None
    # a walk-out with no cheaper rival is not a lesson about substitutes
    dearer = cut + [_cust(4, 140, "walked", rival={"name": "Diego's Dough", "price": 170})]
    assert rq.walkout_substitutes(_facts(dearer), random.Random(1)) is None
    # two of one good and two of another: no crowd for either
    mixed = [_cust(0, 200), _cust(1, 180), _cust(2, 20, good_id="grain", tag=10, paid=10),
             _cust(3, 15, good_id="grain", tag=10, paid=10)]
    facts = _facts(mixed)
    facts["tags"]["grain"] = [10]
    facts["stock_start"]["grain"] = 5
    facts["stock_end"]["grain"] = 3
    facts["names"]["grain"] = "Grain"
    assert _ask(facts) is None


def test_the_new_shapes_are_built_from_what_the_player_did():
    crowd = [_cust(i, b, "bought" if b >= 150 else "walked")
             for i, b in enumerate((210, 190, 175, 160, 150, 140, 125, 110))]
    pushed = dict(crowd[0], ask=180, push="landed", paid=180, action="push")
    q = rq.willingness_to_pay(_facts([pushed] + crowd[1:]), random.Random(1))
    assert q and "180" in q["prompt"] and "Folk 5" in q["prompt"] and "140" in q["prompt"]
    assert q["choices"][0].startswith("Your demand curve")
    assert rq.willingness_to_pay(_facts(crowd), random.Random(1)) is None       # nobody was pushed
    missed = dict(crowd[0], ask=250, push="missed", action="push")
    assert rq.willingness_to_pay(_facts([missed] + crowd[1:]), random.Random(1)) is None
    pair = dict(crowd[1], upsell="took", sold_qty=2, paid=270, action="upsell")
    q = rq.second_unit(_facts([crowd[0], pair] + crowd[2:]), random.Random(1))
    assert q and "135 each" in q["prompt"] and "cost them 120 more" in q["prompt"]
    assert "at least 120" in q["choices"][0]
    no = dict(crowd[1], upsell="declined", action="upsell")
    q = rq.second_unit(_facts([crowd[0], no] + crowd[2:]), random.Random(1))
    assert q and "120 more" in q["prompt"] and "less than 120" in q["choices"][0]
    assert rq.second_unit(_facts(crowd), random.Random(1)) is None
    # the card question: three customers are enough for it, and it only compares real dots
    three = [_cust(0, 200), _cust(1, 160), _cust(2, 120, "walked")]
    q = _ask(_facts(three))
    assert q and q["shape"] == "demand_dots" and q["context"]["can_pay"] == 2
    # a data shape is preferred over the card question whenever one is ready
    shapes = {(_ask(_facts([pushed] + crowd[1:]), f"k{k}") or {}).get("shape") for k in range(30)}
    assert shapes and not (shapes & set(rq.FALLBACK_SHAPES))


def test_questions_survive_a_storm_of_random_rushes():
    rng = random.Random(11)
    asked, shapes = 0, set()
    for n in range(1500):
        tag = rng.choice((1, 2, 9, 10, 55, 150, 151, 400))
        stock = rng.choice((1, 2, 5, 12, 40))
        left = stock
        customers = []
        for i in range(rng.choice((0, 1, 2, 3, 4, 5, 8, 12))):
            budget = max(1, int(tag * rng.choice((0.2, 0.6, 0.9, 1.0, 1.0, 1.1, 1.5, 3.0))))
            qty = rng.choice((1, 1, 1, 2, 4))
            row = _cust(i, budget, "walked", tag=tag, qty=qty)
            if left <= 0:
                row.update(outcome="bare", kind=None, action=None)
            elif budget >= tag:
                roll = rng.random()
                take = min(qty, left)
                if roll < 0.15:
                    ask = tag + max(1, tag // 10)
                    if ask <= budget:
                        row.update(outcome="bought", sold_qty=take, paid=ask * take, ask=ask,
                                   push="landed", action="push")
                    elif rng.random() < 0.5:
                        row.update(outcome="bought", sold_qty=take, paid=tag * take, ask=ask,
                                   push="missed", action="push")
                    else:
                        row.update(ask=ask, push="walked", action="push")
                        take = 0
                elif roll < 0.3 and qty == 1 and left >= 2 and rushfolk.upsell_price(tag):
                    each = rushfolk.upsell_price(tag)
                    if rng.random() < 0.5:
                        take = 2
                        row.update(outcome="bought", sold_qty=2, paid=2 * each, upsell="took",
                                   action="upsell")
                    else:
                        row.update(outcome="bought", sold_qty=1, paid=tag, upsell="declined",
                                   action="upsell")
                elif roll < 0.4:
                    take = 0                                  # sent away
                else:
                    row.update(outcome="bought", sold_qty=take, paid=tag * take, action="ring")
                left -= take if row["outcome"] == "bought" else 0
            elif rng.random() < 0.4 and tag > 1:
                offer = max(1, int(budget * 0.85))
                rival = rng.random() < 0.3
                row.update(outcome="bought", sold_qty=min(qty, left), paid=offer * min(qty, left),
                           action="match" if rival else "take", kind="rival" if rival else "offer",
                           rival={"name": "Diego's Dough", "price": offer} if rival else None)
                left -= row["sold_qty"]
            elif rng.random() < 0.3:
                row.update(kind="rival", rival={"name": "Diego's Dough",
                                                "price": max(1, tag - rng.randint(0, 3))})
            customers.append(row)
        tags = (tag,) if rng.random() < 0.8 else (tag + 3, tag)
        facts = _facts(customers, tags=tags, stock=stock, left=left,
                       unmet=rng.choice((0, 0, 3)),
                       equipped=[("Striped Awning", "walk_ins", 2)] if rng.random() < 0.2 else [])
        q = _ask(facts, f"storm{n}")
        if q:
            asked += 1
            shapes.add(q["shape"])
            assert rq.build_question(facts, f"storm{n}", "abcd1234") == q        # seeded
    assert asked > 300 and len(shapes) >= 8, (asked, sorted(shapes))


async def test_a_thin_live_rush_asks_nothing_and_a_full_one_asks_once(game):
    alice, bob = game["students"][:2]
    await _stock(game, alice, price=150, qty=1)               # one unit: sold out on the first sale
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    await _pin(game, sid, 0, budget=200)
    r = await _act(game, alice, sid, 0, "ring")
    assert r["done"] and r["reason"] == "sold_out"
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert reveal["question"] is None and reveal["units"] == 1
    assert "question" in (await _post(game, alice, "shop/rush/answer",
                                      {"session_id": sid, "choice": 0}, expect=400))["detail"]
    # a full rush: one question, its numbers on the card, answerable once
    await _stock(game, bob, price=150, qty=40)
    s = await _post(game, bob, "shop/rush")
    sid, cust = s["session_id"], s["customer"]
    while cust:
        body = await _act(game, bob, sid, cust["i"], cust["actions"][0])
        cust = body["customer"]
        if body["done"]:
            break
    reveal = await _post(game, bob, "shop/rush/finish", {"session_id": sid})
    q = reveal["question"]
    assert q and q["shape"] in rq.SHAPES and "answer" not in q and "explanation" not in q
    row = await _row(game, sid)
    _sound(row.question, rush_svc._facts(row, {"bread": 150}, {"bread": 40 - reveal["units"]}, [],
                                         reveal["reason"]))
    ans = await _post(game, bob, "shop/rush/answer", {"session_id": sid, "choice": row.question["answer"]})
    assert ans["correct"] and ans["lo_id"] == q["lo_id"]
    assert ans["why_wrong"] is None and ans["feedback"] == ans["explanation"]
    assert "why_wrong" not in q                               # the notes stay on the server


async def test_a_wrong_pick_is_told_why_that_option_tempts(game):
    alice = game["students"][0]
    await _stock(game, alice, price=150, qty=40)
    s = await _post(game, alice, "shop/rush")
    sid, cust = s["session_id"], s["customer"]
    while cust:
        body = await _act(game, alice, sid, cust["i"], cust["actions"][0])
        cust = body["customer"]
        if body["done"]:
            break
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    row = await _row(game, sid)
    key = row.question["answer"]
    wrong = next(i for i in range(len(reveal["question"]["choices"])) if i != key)
    out = await _post(game, alice, "shop/rush/answer", {"session_id": sid, "choice": wrong})
    assert out["correct"] is False and out["correct_index"] == key
    assert out["why_wrong"] == row.question["why_wrong"][wrong] and out["why_wrong"]
    right = reveal["question"]["choices"][key]
    assert out["feedback"] == (f'Not quite. {out["why_wrong"]} The answer: "{right}". '
                               f'{out["explanation"]}')
    assert rush_svc.public_question(row).keys() == reveal["question"].keys()
    # the reveal says nothing about the key until it is answered, then carries Pip's note
    assert reveal["answered"] is None
    again = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert again["answered"] == {"choice": wrong, **{k: out[k] for k in (
        "correct", "correct_index", "explanation", "why_wrong", "feedback")}}
    # a question stored before the notes existed still reads back, without one
    old = dict(row.question)
    old.pop("why_wrong")
    marked = rush_svc._marked(old, wrong)
    assert marked["why_wrong"] is None and marked["feedback"].startswith('Not quite. The answer: "')


def test_the_notes_follow_the_option_through_any_shuffle():
    walkers = [_cust(i, 100 + 10 * i, outcome="walked" if 100 + 10 * i < 150 else "bought")
               for i in range(8)]
    facts = _facts(walkers)
    by_text: dict[str, str] = {}
    orders = set()
    for seed in range(40):
        q = rq.build_question(facts, f"s{seed}", "abcd1234", avoid=None)
        if q is None or q["shape"] != "left_on_shelf":
            continue
        orders.add(tuple(q["choices"]))
        for choice, note in zip(q["choices"], q["why_wrong"]):
            assert by_text.setdefault(choice, note) == note
    assert len(orders) > 1 and len(by_text) == 4
    assert sum(1 for note in by_text.values() if not note) == 1


# -- Pip agrees with the card ---------------------------------------------------------------------

async def test_pip_describes_the_last_rush_exactly_as_the_card_does(game):
    alice = game["students"][0]
    client, wid = game["client"], game["world_id"]
    await _stock(game, alice, price=100, qty=30)

    async def snap():
        async with game["session_factory"]() as db:
            from app.models import World

            world = await db.get(World, uuid.UUID(wid))
            player = await db.get(Player, uuid.UUID(alice["player_id"]))
            s = await tutor_svc.student_snapshot(db, world, player)
            return s, tutor_svc.snapshot_text(s)

    s0, text0 = await snap()
    assert s0["rush"] is None and "Last rush" not in text0
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    budgets = [200, 180, 160, 140, 120, 105]
    for i, b in enumerate(budgets):
        await _pin(game, sid, i, budget=b)
        if i == 0:
            await _act(game, alice, sid, i, "push", price=140)       # lands: +40
        elif i == 5:
            await _act(game, alice, sid, i, "push", price=118)       # misses: pays the tag
        else:
            await _act(game, alice, sid, i, "ring")
    mid, mid_text = await snap()
    assert mid["rush"] is None and "200" not in mid_text             # open: Pip knows nothing yet
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    s1, text = await snap()
    r = s1["rush"]
    assert (r["revenue"], r["units"], r["walked"], r["stars"], r["tips"]) == (
        reveal["revenue"], reveal["units"], reveal["walked"], reveal["stars"], reveal["tips"])
    cv = reveal["curves"]["bread"]
    g = r["goods"][0]
    assert (g["tag"], g["took"], g["best_tag"], g["best_take"]) == (
        cv["your_tag"], cv["your_revenue"], cv["sweet_spot"]["price"], cv["sweet_spot"]["revenue"])
    assert r["text"] in text
    assert f"{reveal['revenue']} coppers from {reveal['units']} units" in text
    assert f"tagged {cv['your_tag']}, took {cv['your_revenue']}" in text
    assert str(cv["sweet_spot"]["price"]) in text and str(cv["sweet_spot"]["revenue"]) in text
    assert "Pushes: 2 tried, 1 landed for 40 extra coppers, 1 missed" in text
    assert "today" in text
    # every number Pip is given about the rush is a number on the card
    card = set(re.findall(r"\d+", str(reveal))) | {str(reveal["units"])}
    assert set(re.findall(r"\d+", r["text"])) <= card | {str(len(cv["budgets"]))}
    # the no-key chat reply uses the same figures
    reply = (await client.post(f"/worlds/{wid}/tutor/chat", headers=hdr(alice["token"]),
                               json={"message": "how did my last rush go?"})).json()["reply"]
    assert str(reveal["revenue"]) in reply and str(reveal["units"]) in reply
    # and the guide Pip answers from knows the new rules
    g = tutor_svc.GAME_GUIDE
    for phrase in ("push for a little more", "two for a little less", "bell token", "regulars",
                   "grand opening", "hold 3", "ring 2 a day"):
        assert phrase in g, phrase
    assert str(rush_svc.BELL_TOKEN_CAP) in g and "—" not in g


def test_pip_says_so_when_the_shop_beat_every_single_tag():
    s = RushSession(world_day=4, ordinal=1, revenue=101, units=10, stars=2, walked=2, tips=0,
                    status="finished", question=None,
                    reveal={"curves": {"grain": {"budgets": [24, 18, 17, 14, 11, 9, 9, 9, 9, 6],
                                                 "your_tag": 11, "your_revenue": 101,
                                                 "sweet_spot": {"price": 9, "revenue": 81},
                                                 "beat_single_tag": True}},
                            "pushes": {"tried": 3, "landed": 3, "missed": 0, "walked": 0, "extra": 5},
                            "upsells": {"offered": 3, "tried": 2, "took": 2},
                            "market": {"would_pay": 90, "took": 101, "units": 10, "edge": 11,
                                       "edge_pct": 12}})
    d = rush_svc.describe_reveal(s, today=5)
    assert "Last rush (day 4):" in d["text"] and "today" not in d["text"]
    assert "took more than any one tag could" in d["text"] and "81" in d["text"]
    assert "would have taken" not in d["text"]               # never "a tag of 9 would have earned more"
    assert "The Market would have paid 90" in d["text"] and "Two-for-less offers: 2 made, 2 taken" in d["text"]


# -- plumbing -------------------------------------------------------------------------------------

async def test_the_new_gets_are_pure(game):
    alice = game["students"][0]
    await _stock(game, alice, price=150)
    await _grant_token(game, alice, "dev")
    counts = [await _count(game, m) for m in (EconEvent, ShopBell, ShopRegular, RushSession)]
    for tail in ("shop/front", "shop/pays", "shop/regulars", "shop/front", "shop/pays"):
        await _get(game, alice, tail)
    assert [await _count(game, m) for m in (EconEvent, ShopBell, ShopRegular, RushSession)] == counts
    bob = game["students"][1]
    assert (await _get(game, bob, "shop/regulars")) == {
        "regulars": [], "tokens": {"held": 0, "cap": 3, "per_day": 2, "waiting": []}}
    assert await _count(game, ShopBell) == 1                  # only alice's, from the grant


def test_the_migration_is_chained_where_the_stage_plan_says():
    path = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "d6f2b4c8e0a3_rush_depth.py"
    src = path.read_text()
    assert "revision = 'd6f2b4c8e0a3'" in src and "down_revision = 'c5e1a3b7d9f2'" in src
    for table, model in (("shop_bells", ShopBell), ("shop_regulars", ShopRegular)):
        assert f"'{table}'" in src and model.__tablename__ == table
        for col in model.__table__.c.keys():
            assert f"sa.Column('{col}'" in src, (table, col)


def test_the_new_lines_are_plain_and_cover_every_type():
    banks = (rushfolk.PUSH_LANDED, rushfolk.PUSH_MISSED, rushfolk.PUSH_WALKED,
             rushfolk.UPSELL_TOOK, rushfolk.UPSELL_DECLINED)
    for bank in banks:
        assert set(bank) == set(rushfolk.TYPES)
    lines = [l for bank in banks for ls in bank.values() for l in ls]
    lines += rushfolk.MEMORY_FOND + rushfolk.MEMORY_WARM + rushfolk.MEMORY_WARY
    lines += list(rushfolk.MEMORY_NOTE.values()) + list(rushfolk.COACH.values())
    lines += [t for pool in rushfolk.PURSE_TELLS.values() for _, t in pool]
    lines += [t for pool in rushfolk.HAGGLE_TELLS.values() for _, t in pool]
    lines += [t for pool in rushfolk.TEMPER_TELLS.values() for _, t in pool]
    for line in lines:
        assert line and "—" not in line and len(line) < 130, line
        assert not re.search(r"[\U0001F300-\U0001FAFF]", line)
    for typ in rushfolk.TYPES:
        for key in ("push_landed", "push_missed", "push_walked", "upsell_took", "upsell_declined"):
            text = rushfolk.line_for(key, typ, "folk:docker", "seed", ask=170, tag=150, each=135,
                                     good="bread", qty=1, name="Big Osk")
            assert "{" not in text and text
