"""The final fix round, economy side: one test per finding fixed.

Review findings (fun/final/review.md): 1 the consignment crate could be had
for nothing by parking the purse; 4 nightly rent could be dodged the same way;
5 the game kept paying after the final bell; 7 a rival planted after a Ring
grab scored stars; 8 two GETs wrote on first visit. Extra findings: the Tavern
board's stale guesses, the supplier seated in his own crate's rush, the
caravan lot against the pack, the latest patron news, the dawn's neighbours.
Playtest findings: the crate's question graded revenue as profit, the crate
offered over a full pack, the crate's stale tag, tonight's rent as it stands.
"""
from __future__ import annotations

import random
import uuid

import pytest
from sqlalchemy import func, select

from app import template as T
from app.db import Base
from app.models import HaggleSession, Inventory, MerchantRun, Player, PuzzleAttempt, World
from app.services import caravan as caravan_svc
from app.services import fun as fun_svc
from app.services import rush as rush_svc
from app.services import rush_questions as rq
from app.services import shopkit
from tests.conftest import hdr
from tests.test_stage5 import (_act, _bare, _close, _day_one_done, _events, _get, _grant,
                               _pin, _post, _row, _sale, _session, _stock, _tokens, _url)

pytestmark = pytest.mark.anyio


async def _order(game, who, **body) -> str:
    r = await game["client"].post(_url(game, "orders"), headers=hdr(who["token"]), json=body)
    assert r.status_code == 200, r.text
    out = r.json()
    return (out.get("order") or {}).get("id") or out["order_id"]


async def _cancel(game, who, oid: str) -> int:
    r = await game["client"].delete(_url(game, f"orders/{oid}"), headers=hdr(who["token"]))
    return r.status_code


# -- review 1: the supplier is paid as the crate sells ------------------------------------------

async def test_a_parked_purse_cannot_stiff_the_crates_supplier(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _bare(game, alice)
    await _tokens(game, alice, 2)
    coins0 = (await _row(game, alice)).coins
    s = await _post(game, alice, "shop/rush", {"use_token": True, "consign": True})
    crate, sid = s["consignment"], s["session_id"]
    tag, wholesale = crate["tag"], crate["wholesale"]
    for i in range(3):
        await _pin(game, sid, i, budget=tag * 2)
        r = await _act(game, alice, sid, i, "ring")
        assert r["result"]["sold"]
        # the supplier's part leaves the purse with each sale, not at the end
        assert (await _row(game, alice)).coins == coins0 + (i + 1) * (tag - wholesale)
    sales = [e.payload for e in await _events(game, "shop_sale", alice)
             if e.payload.get("supplier_cut")]
    assert [p["supplier_cut"] for p in sales] == [wholesale] * 3
    # park every copper in a resting bid, finish, then take the bid back
    oid = await _order(game, alice, good_id="bread", side="buy", price=1,
                       qty=(await _row(game, alice)).coins)
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    c = reveal["consignment"]
    assert (c["sold"], c["owed"], c["paid"], c["short"]) == (3, 3 * wholesale, 3 * wholesale, 0)
    assert c["kept"] == 3 * (tag - wholesale)
    assert await _cancel(game, alice, oid) == 200
    assert (await _row(game, alice)).coins - coins0 == 3 * (tag - wholesale)
    # the shop's takings (what rent is a share of) are its own part of the crate
    front = await _get(game, alice, "shop/front")
    assert front["rush"]["last"]["revenue"] == 3 * tag
    assert front["rush"]["last"]["kept"] == 3 * (tag - wholesale)


async def test_a_crate_sold_under_wholesale_calls_in_a_parked_bid(game):
    """The one way left to owe at the bell: sell under the supplier's price.
    Then the shortfall is collected, and a purse hidden in a bid is called in."""
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _bare(game, alice)
    await _tokens(game, alice, 1)
    s = await _post(game, alice, "shop/rush", {"use_token": True, "consign": True})
    crate, sid = s["consignment"], s["session_id"]
    wholesale = crate["wholesale"]
    cheap = wholesale - 20
    await _pin(game, sid, 0, budget=crate["tag"] * 2)
    # re-tag under the supplier's price from the next customer on, then sell one
    await _act(game, alice, sid, 0, "ring", tag={"good_id": "bread", "price": cheap})
    coins = (await _row(game, alice)).coins
    oid = await _order(game, alice, good_id="bread", side="buy", qty=coins, price=1)
    assert (await _row(game, alice)).coins == 0
    await _pin(game, sid, 1, budget=crate["tag"] * 2)
    r = await _act(game, alice, sid, 1, "ring")
    assert r["result"]["price"] == cheap
    assert (await _row(game, alice)).coins == 0          # all of that sale went to the supplier
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    c = reveal["consignment"]
    assert c["owed"] == 2 * wholesale == c["paid"] and c["short"] == 0
    assert await _cancel(game, alice, oid) == 400        # the bid was called in to pay it
    assert (await _row(game, alice)).coins == coins + cheap - wholesale


async def test_a_crate_cannot_be_bought_down_the_row_while_its_rush_is_open(game):
    alice, bob, _ = game["students"]
    await _day_one_done(game, alice, qty=4)
    await _bare(game, alice)
    await _tokens(game, alice, 1)
    await _grant(game, bob, coins=5000)
    await _post(game, alice, "shop/rush", {"use_token": True, "consign": True})
    r = await _post(game, bob, f"shops/{alice['player_id']}/buy",
                    {"good_id": "bread", "qty": 1}, expect=400)
    assert "supplier's crate" in r["detail"]


# -- review 4: rent is collected from a purse parked in a bid -------------------------------------

async def test_rent_is_paid_from_a_purse_parked_in_a_two_day_bid(game):
    alice = game["students"][0]
    await _stock(game, alice, qty=5)
    await _grant(game, alice, coins=5000, renown=100)            # a Hawker: the Fine Front
    await _post(game, alice, "shop/front", {"id": "front_fine"})
    await _sale(game, alice, 2000)
    await _post(game, alice, "shop", {"good_id": "bread", "price": 150, "qty": 0})
    # the shop screen says what tonight costs as it stands, not the fixed part alone
    rent = (await _get(game, alice, "shop/front"))["rent"]
    assert rent["per_day"] == 35
    assert rent["tonight"]["due"] == 35 + 80 and rent["tonight"]["takings"] == 2000
    assert rent["tonight"]["line"] == "Rent tonight: 35 + 4% of today's 2,000 = 115 so far"
    coins = (await _row(game, alice)).coins
    oid = await _order(game, alice, good_id="bread", side="buy", qty=coins, price=1, ttl_days=2)
    assert (await _row(game, alice)).coins == 0
    await _close(game)
    (ev,) = await _events(game, "rent_paid", alice)
    assert ev.payload["due"] == ev.payload["coins"] == 115 and ev.payload["short"] == 0
    # the bid was called in to pay it; what was left of the escrow came home
    assert await _cancel(game, alice, oid) == 400
    assert (await _row(game, alice)).coins == coins - 115


# -- review 5: nothing pays after the final bell ---------------------------------------------------

@pytest.mark.parametrize("state", ["epilogue", "archived"])
async def test_nothing_pays_after_the_instructor_ends_the_world(game, state):
    alice, bob, _ = game["students"]
    await _day_one_done(game, alice, qty=4)
    await _grant(game, alice, coins=60000, goods={"bread": 10})
    await _stock(game, alice, qty=10)
    await _stock(game, bob, qty=5)
    s = await _post(game, alice, "shop/rush", {})            # a rush open at the final bell
    r = await game["client"].post(_url(game, "instructor/state"),
                                  headers=hdr(game["instructor"]["token"]), json={"state": state})
    assert r.status_code == 200, r.text
    before = await _row(game, alice)
    for tail, body in (
            ("shop/rush", {}),
            ("shop/rush/act", {"session_id": s["session_id"], "i": 0, "action": "ring"}),
            ("shop/kit/buy", {"id": "bench"}),
            ("shop/kit/spot", {}),
            ("shop/kit/grade", {"id": "bench"}),
            ("shop/front", {"id": "front_fine"}),
            (f"shops/{bob['player_id']}/buy", {"good_id": "bread", "qty": 1}),
            ("patrons/endow", {"tier": "lamp"}),
            ("haggle/open", {}),
            ("haggle/counter", {"stance": "hold"}),
            ("haggle/accept", {}),
            ("haggle/order/accept", {}),
            ("errands/collect", {}),
            ("errands/claim", {"crate": 0}),
            ("fishing/cast", {}),
            ("puzzle/guess", {"terms": ["a", "b", "c", "d"]}),
    ):
        r = await game["client"].post(_url(game, tail), headers=hdr(alice["token"]), json=body)
        assert r.status_code == 400, (tail, r.status_code, r.text[:120])
        assert "final bell has rung" in r.json()["detail"], tail
    after = await _row(game, alice)
    assert (after.coins, after.renown) == (before.coins, before.renown)
    # looking still works, and the rush that was open can be closed
    for tail in ("shop/front", "patrons", "haggle", "errands", "puzzle"):
        r = await game["client"].get(_url(game, tail), headers=hdr(alice["token"]))
        assert r.status_code == 200, (tail, r.text[:120])
    await _post(game, alice, "shop/rush/finish", {"session_id": s["session_id"]})


# -- review 8: a GET never writes -------------------------------------------------------------------

async def test_the_meal_and_merchant_pages_are_pure_reads(game):
    alice = game["students"][0]

    async def counts():
        async with game["session_factory"]() as db:
            return {t.name: int(await db.scalar(select(func.count()).select_from(t)))
                    for t in Base.metadata.sorted_tables}

    await _get(game, alice, "state")
    before = await counts()
    meal = await _get(game, alice, "meal")
    assert set(meal["held"]) == set(T.MEAL_GOODS)
    voyage = await _get(game, alice, "merchant")
    assert voyage["completed"] is False and voyage == await _get(game, alice, "merchant")
    assert await counts() == before
    async with game["session_factory"]() as db:
        assert await db.scalar(select(func.count()).select_from(MerchantRun)) == 0


# -- extra 2: the Tavern board survives guesses from another board ---------------------------------

async def test_a_guess_from_another_days_board_does_not_break_the_tavern(game):
    alice = game["students"][0]
    wid, pid = uuid.UUID(game["world_id"]), uuid.UUID(alice["player_id"])
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, wid)
            board = fun_svc.puzzle_of_the_day(world)
            db.add(PuzzleAttempt(world_id=wid, player_id=pid, world_day=world.world_day,
                                 guesses=[["mobility", "tariff", "quota", "rent"], 7,
                                          list(board["groups"][0]["terms"])]))
    state = await _get(game, alice, "puzzle")
    # the stale guess is not counted (nor is the retired game's int); the real one is
    assert state["guesses"] == [list(board["groups"][0]["terms"])]
    assert len(state["found"]) == 1 and state["mistakes_left"] == state["max_mistakes"]
    out = await _post(game, alice, "puzzle/guess", {"terms": list(board["groups"][1]["terms"])})
    assert out["result"] == "correct" and out["mistakes_left"] == state["max_mistakes"]
    assert len((await _get(game, alice, "puzzle"))["found"]) == 2


# -- extra 4 and the playtests: the crate ----------------------------------------------------------

def test_the_supplier_is_never_seated_in_the_rush_his_crate_supplies():
    supplier = T.GOOD_SELLERS["wood"][0]
    ctx = {"going": {"wood": {"going": 20}}, "conditions": [], "secret": "s"}
    perks = dict(shopkit.PERK_ZERO)
    seated_without = 0
    for k in range(120):
        book = [{"persona": supplier, "visits": 4, "standing": 2, "note": None,
                 "last_good": "wood", "today": False}]
        rivals = {"wood": {"name": "the Market", "price": 20}}
        plain = rush_svc._deal(random.Random(k), ctx, {"wood": 16}, perks, rivals, book=book)
        seated_without += any(c["persona"] == supplier for c in plain)
        crate = rush_svc._deal(random.Random(k), ctx, {"wood": 16}, perks, rivals, book=book,
                               exclude={supplier})
        assert all(c["persona"] != supplier for c in crate), k
    assert seated_without > 0          # he does shop for wood on an ordinary day


async def test_no_crate_while_the_pack_has_goods_of_its_own(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _bare(game, alice)
    await _grant(game, alice, goods={"bread": 4})
    await _tokens(game, alice, 2)
    # four loaves in the pack are worth a good part of a crate: stock those
    st = (await _get(game, alice, "shop/front"))["rush"]
    assert st["consignment"] is None and st["available"] is False
    assert "Stock a good" in st["reason"]
    r = await _post(game, alice, "shop/rush", {"use_token": True, "consign": True}, expect=400)
    assert "goods of your own" in r["detail"]
    held = (await _get(game, alice, "shop/regulars"))["tokens"]["held"]
    assert held == 2                                           # the refusal spent no bell
    await _bare(game, alice)
    assert (await _get(game, alice, "shop/front"))["rush"]["consignment"] is not None


async def test_the_crates_tag_is_todays_recommendation_not_the_shelfs_old_tag(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _grant(game, alice, goods={"bread": 4})
    await _post(game, alice, "shop", {"good_id": "bread", "price": 400, "qty": 4})   # a greedy tag
    await _post(game, alice, "shop", {"good_id": "bread", "price": 400, "qty": 0})
    await _bare(game, alice, price=400)
    await _tokens(game, alice, 1)
    front = await _get(game, alice, "shop/front")
    crate = front["rush"]["consignment"]
    suggest = next(s for s in front["shelves"] if s["good_id"] == "bread")["suggest"]["tag"]
    assert crate["wholesale"] < crate["suggest_tag"] < 400
    assert crate["suggest_tag"] <= max(suggest, crate["wholesale"] + 1)


def _facts(tag: int, budgets: list[int], stock: int, cost: int | None) -> dict:
    return {"customers": [{"i": i, "name": f"c{i}", "type": "regular", "good_id": "flour",
                           "qty": 1, "budget": b, "purse": b, "outcome": "walked",
                           "sold_qty": 0, "paid": 0, "action": "next", "kind": "walk",
                           "tag": tag, "rival": None} for i, b in enumerate(budgets)],
            "stock_start": {"flour": stock}, "stock_end": {"flour": stock},
            "tags": {"flour": [tag]}, "going": {"flour": 68}, "names": {"flour": "Flour"},
            "perks": {}, "equipped": [], "reason": "bell", "unmet": 0,
            "cost": {"flour": cost} if cost else {}}


def test_a_crates_question_is_keyed_on_what_the_shop_keeps():
    """The professor's case: 16 sacks on consignment at 54. At 75, 13 would
    sell (975 in all, 273 kept); at 70, 16 would (1,120 in all, 256 kept).
    The tag that EARNS more is 75, though 70 rings up more."""
    budgets = [75] * 13 + [70] * 3 + [40] * 2
    own = _facts(75, budgets, 16, None)
    crate = _facts(75, budgets, 16, 54)
    # the shop's own stock: the best steady tag is the one that takes most
    assert rq.sweet_spot(own["customers"], 16) == (70, 1120)
    # a crate: the best steady tag is the one that keeps most after the supplier
    assert rq.sweet_spot(crate["customers"], 16, 54) == (75, 975)
    q = rq.revenue_test(_facts(70, budgets, 16, 54), random.Random(1))
    assert q is not None and "supplier takes 54" in q["prompt"]
    c = q["context"]
    kept = {c["tag_a"]: (c["tag_a"] - 54) * c["units_a"], c["tag_b"]: (c["tag_b"] - 54) * c["units_b"]}
    assert kept == {70: 256, 75: 273} and (c["kept_a"], c["kept_b"]) == (256, 273)
    best = max(kept, key=kept.get)
    assert q["choices"][0].startswith(f"The {best} tag")          # choices[0] is the key
    assert q["choices"][1].startswith("The 70 tag") and "rings up more" in q["choices"][1]
    assert "(75 - 54) x 13 = 273" in q["explanation"]
    # and for every pair of prices a crate can be asked about, the key maximises (p - w) x q
    for seed in range(40):
        rng = random.Random(seed)
        bs = [rng.randint(50, 120) for _ in range(12)]
        w = rng.randint(30, 60)
        f = _facts(rng.choice(bs), bs, rng.randint(4, 12), w)
        q = rq.revenue_test(f, random.Random(seed))
        if q is None:
            continue
        c = q["context"]
        ka, kb = (c["tag_a"] - w) * c["units_a"], (c["tag_b"] - w) * c["units_b"]
        win = c["tag_a"] if ka > kb else c["tag_b"]
        assert q["choices"][0].startswith(f"The {win} tag"), seed


async def test_the_reveal_of_a_crate_counts_the_suppliers_price(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _bare(game, alice)
    await _tokens(game, alice, 1)
    s = await _post(game, alice, "shop/rush", {"use_token": True, "consign": True})
    crate, sid = s["consignment"], s["session_id"]
    # five customers who wanted it (trust round: fewer claim no sweet spot)
    for i in range(5):
        await _pin(game, sid, i, budget=crate["tag"] * 2, good_id="bread", qty=1)
        await _act(game, alice, sid, i, "ring")
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    cv = reveal["curves"]["bread"]
    assert cv["cost"] == crate["wholesale"] and cv["stock_start"] == crate["qty"]
    assert cv["your_kept"] == 5 * (crate["tag"] - crate["wholesale"])
    spot = cv["sweet_spot"]
    assert spot["kept"] == spot["revenue"] - crate["wholesale"] * spot["units"] > 0
    assert spot["price"] > crate["wholesale"]


# -- review 7: a rival planted after the grab scores nothing ---------------------------------------

async def test_a_bid_planted_after_the_grab_is_not_a_rival_the_ringer_beat(game, monkeypatch):
    from tests import test_ring as tr

    clock = tr.Clock()
    monkeypatch.setattr(tr.ring_svc, "now_ms", clock)
    # the stage-4 lane: known cart sizes, no townsfolk rivals (as tests/test_ring.py pins)
    monkeypatch.setattr(tr.ring_svc, "stake_for", lambda *a, **k: None)
    monkeypatch.setattr(tr.ring_svc, "deal_rivals", lambda *a, **k: [])
    ann, bob, _ = game["students"]
    for who in (ann, bob):
        await tr.grant(game, who, coins=5000, goods={"grain": 20, "bread": 10})

    async def run(plant: bool) -> dict:
        cart = await tr.bell(game, ann, "buy", "grain")
        c = await tr.row(game, cart["id"])
        clock.add(1 * c.step_ms)                                 # an early grab: no nerve in it
        out = await tr.deal(game, ann, cart["id"], "grab", c.open_price, qty=1)
        assert out["ok"], out
        if plant:
            await tr.order(game, bob, "grain", "buy", 1, out["price"] - 1)
        clock.add(10 * 60_000)
        return (await tr.tick(game, ann, cart["id"]))["reveal"]

    alone = await run(False)
    planted = await run(True)
    assert alone["beat_rival"] is False and alone["ref"]["kind"] == "limit"
    assert planted["beat_rival"] is False and planted["ref"]["kind"] == alone["ref"]["kind"]
    assert planted["stars"] == alone["stars"] and planted["renown"] == alone["renown"]
    assert planted["stars"] <= 1


# -- extra 4: the caravan ---------------------------------------------------------------------------

async def test_seeing_the_dawn_fixes_the_days_caravan_visitor(game):
    alice = game["students"][0]
    wid, pid = uuid.UUID(game["world_id"]), uuid.UUID(alice["player_id"])
    await _grant(game, alice, goods={"grain": 30})
    waiting = await _get(game, alice, "haggle")
    assert waiting["waiting"] is True
    await _post(game, alice, "dawn/seen", {})
    async with game["session_factory"]() as db:
        rows = (await db.scalars(select(HaggleSession).where(
            HaggleSession.world_id == wid, HaggleSession.player_id == pid))).all()
    assert len(rows) == 1 and str(rows[0].id) == waiting["id"]
    # the day's play changes the pack; the traveller at the camp does not change
    await _grant(game, alice, goods={"bread": 40, "cloth": 40})
    seated = await _get(game, alice, "haggle")
    assert (seated["id"], seated["good"], seated["persona"]["id"]) == (
        waiting["id"], waiting["good"], waiting["persona"]["id"])
    assert not seated.get("waiting")
    await _post(game, alice, "dawn/seen", {})                    # safe to call again
    async with game["session_factory"]() as db:
        assert await db.scalar(select(func.count()).select_from(HaggleSession).where(
            HaggleSession.player_id == pid)) == 1


async def test_a_selling_visitor_anchors_on_the_towns_cheapest_stall_today(game):
    """Yesterday settled at 156, today the stalls ask 84: the traveller's lot
    is priced from today's stalls, and the Market figure on the card is today's."""
    alice = game["students"][0]
    wid, pid = uuid.UUID(game["world_id"]), uuid.UUID(alice["player_id"])
    from app.models import DbOrder
    from app.services import shops as shops_svc

    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, wid)
            player = await db.get(Player, pid)
            for inv in (await db.scalars(select(Inventory).where(
                    Inventory.player_id == pid))).all():
                inv.qty = 0                                   # nothing to sell: a seller comes
            player.coins = 5000
            await db.flush()
            before = await caravan_svc._deal(db, world, player, 0, [])
            assert before.side == "npc_sells"
            good = before.good_id
            info = (await shops_svc.going_map(db, world))[good]
            lo, hi = info["band"]
            npc = await db.scalar(select(Player).where(Player.world_id == wid,
                                                       Player.is_npc.is_(True)))
            # the town's cheapest stall today sits well under the visitor's old anchor
            stall = max(lo, before.going // 2)
            for o in (await db.scalars(select(DbOrder).where(
                    DbOrder.world_id == wid, DbOrder.good_id == good,
                    DbOrder.side == "sell", DbOrder.status == "open"))).all():
                o.status = "cancelled"
            db.add(DbOrder(world_id=wid, player_id=npc.id, good_id=good, side="sell", qty=50,
                           remaining=50, price=stall, status="open",
                           placed_day=world.world_day, expires_day=world.world_day + 9,
                           seq=10 ** 9))
            await db.flush()
            after = await caravan_svc._deal(db, world, player, 0, [])
            if after.good_id == good and after.side == "npc_sells":
                live = int((await shops_svc.going_map(db, world))[good]["market"])
                assert after.going <= max(stall, min(hi, max(lo, live)))
                assert after.going < before.going
                assert after.reservation < before.reservation


# -- extra 4: the dawn ------------------------------------------------------------------------------

async def test_the_dawn_names_the_neighbours_and_the_gaps(game):
    alice, bob, carol = game["students"]
    await _grant(game, alice, coins=3000)
    await _grant(game, carol, coins=9000)
    await _close(game)
    st = (await _get(game, bob, "dawn"))["standing"]
    assert st["pos"] == 3 and st["behind"] is None
    ahead = st["ahead"]
    assert ahead["merchant"] == (await _row(game, alice)).merchant_name
    assert ahead["gap"] > 0 and ahead["net_worth"] - ahead["gap"] == (
        await _get(game, bob, "dawn"))["worth"]["now"]
    assert set(ahead) == {"merchant", "shop_name", "portrait", "net_worth", "gap"}
    top = (await _get(game, carol, "dawn"))["standing"]
    assert top["pos"] == 1 and top["ahead"] is None
    assert top["behind"]["merchant"] == ahead["merchant"]
