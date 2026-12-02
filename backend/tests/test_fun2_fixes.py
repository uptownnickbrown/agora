"""Fun-loop round 2, server fixes: one test (or a few) per playtest finding.

Prices a payout hangs on (the rush crowd's budgets, the Caravan visitor's
limit) no longer follow one print; the Caravan is a back-and-forth; the Ring
praises only a deal that beat the Market; the lighthouse is reachable; the
instructor's brief is clean HTML with a check-in list.
"""
from __future__ import annotations

import random
import uuid

import pytest
from sqlalchemy import select

from app import template as T
from app.models import DbTrade, Inventory, Player, PriceSnapshot, World
from app.services import caravan
from app.services import shops as shops_svc
from app.services.market import stamp

from tests.conftest import hdr

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


def _url(game, tail: str) -> str:
    return f"/worlds/{game['world_id']}/{tail}"


async def _get(game, who, tail):
    r = await game["client"].get(_url(game, tail), headers=hdr(who["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _post(game, who, tail, body=None, expect=200):
    r = await game["client"].post(_url(game, tail), headers=hdr(who["token"]), json=body)
    assert r.status_code == expect, r.text
    return r.json()


async def _edit(game, who, fn):
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            player = await db.get(Player, uuid.UUID(who["player_id"])) if who else None
            return await fn(db, world, player)


async def _settle_yesterday(db, world, good: str, price: int, units: int = 6) -> None:
    """Yesterday closed at `price` with `units` traded at it."""
    day = world.world_day - 1
    snap = await db.scalar(select(PriceSnapshot).where(
        PriceSnapshot.world_id == world.id, PriceSnapshot.good_id == good,
        PriceSnapshot.world_day == day))
    if snap is None:
        db.add(PriceSnapshot(world_id=world.id, good_id=good, world_day=day, close=price,
                             volume=units))
    else:
        snap.close, snap.volume = price, units
    pid = (await db.scalars(select(Player.id).where(Player.world_id == world.id))).first()
    db.add(DbTrade(world_id=world.id, good_id=good, buyer_player_id=pid, seller_player_id=pid,
                   price=price, qty=units, world_day=day, seq=1))


async def _print_today(db, world, good: str, price: int, qty: int = 1, seq: int = 10) -> None:
    pid = (await db.scalars(select(Player.id).where(Player.world_id == world.id))).first()
    db.add(DbTrade(world_id=world.id, good_id=good, buyer_player_id=pid, seller_player_id=pid,
                   price=price, qty=qty, world_day=world.world_day, seq=stamp() + seq))


# -- finding 2: one purchase must not raise the rush crowd's budgets -------------------------

async def test_walking_the_asks_up_moves_the_retail_reference_by_a_tenth_at_most(game):
    """Playtest: buying four loaves walked bread's last print from 218 to 290
    and the same merchant's walk-ins then budgeted from 290."""
    alice = game["students"][0]

    async def settle(db, world, player):
        world.world_day = max(world.world_day, 8)
        await _settle_yesterday(db, world, "bread", 218)
    await _edit(game, alice, settle)

    async def board(db, world, player):
        return (await shops_svc.going_map(db, world))["bread"]
    calm = await _edit(game, alice, board)
    assert calm["settle"] == 218

    async def walk_up(db, world, player):
        for i, px in enumerate((236, 252, 270, 290)):
            await _print_today(db, world, "bread", px, seq=i)
    await _edit(game, alice, walk_up)
    after = await _edit(game, alice, board)
    assert after["market"] >= 280                       # the board says what it printed
    assert after["going"] <= round(218 * (1 + shops_svc.RETAIL_DRIFT_UP))
    assert after["going"] < 290 * 0.85
    # and a fall is felt the same morning
    async def crash(db, world, player):
        await _print_today(db, world, "bread", 150, seq=50)
    await _edit(game, alice, crash)
    fallen = await _edit(game, alice, board)
    assert fallen["going"] <= 160


# -- finding 1: the Caravan reads today's square, not last night's -----------------------------

async def test_after_a_crash_a_buying_visitor_reasons_from_todays_price(game):
    """Playtest: flour closed at 146, opened at 100 once the drought ended, and
    the visitor still paid over 146 ('The Market pays about 146')."""
    alice = game["students"][0]

    async def setup(db, world, player):
        world.world_day = max(world.world_day, 8)
        await _settle_yesterday(db, world, "flour", 146)
        await _print_today(db, world, "flour", 100, qty=3)
        for inv in (await db.scalars(select(Inventory).where(
                Inventory.player_id == player.id))).all():
            inv.qty = 0
        inv = await db.scalar(select(Inventory).where(
            Inventory.player_id == player.id, Inventory.good_id == "flour"))
        if inv is None:
            db.add(Inventory(world_id=world.id, player_id=player.id, good_id="flour", qty=10))
        else:
            inv.qty = 10
    await _edit(game, alice, setup)
    deal = await _post(game, alice, "haggle/open")
    assert deal["side"] == "npc_buys" and deal["good"] == "flour"
    assert deal["going"] <= 110                          # the label and the limit share it

    async def limit(db, world, player):
        return (await caravan.session_today(db, world, player)).reservation
    assert await _edit(game, alice, limit) <= round(110 * caravan.BUY_RANGE[1]) + 1
    # a lot that matters: several units of a good worth haggling over
    assert deal["qty"] >= 3


async def test_a_selling_visitor_reasons_from_the_dearer_of_the_two(game):
    bob = game["students"][1]

    async def setup(db, world, player):
        world.world_day = max(world.world_day, 8)
        for i, g in enumerate(T.GOODS.values()):
            if g.unlock_week <= world.current_week and not g.license_required:
                await _settle_yesterday(db, world, g.id, g.anchor)
                await _print_today(db, world, g.id, round(g.anchor * 1.5), qty=1, seq=100 + i)
        for inv in (await db.scalars(select(Inventory).where(
                Inventory.player_id == player.id))).all():
            inv.qty = 0
        player.coins = 5000
    await _edit(game, bob, setup)
    deal = await _post(game, bob, "haggle/open")
    assert deal["side"] == "npc_sells"
    assert deal["going"] >= round(T.GOODS[deal["good"]].anchor * 1.4)


# -- finding 13: a haggle is a back-and-forth ---------------------------------------------------

def _fake(side: str, reservation: int, opening: int, going: int, n: int):
    return caravan.HaggleSession(
        id=uuid.uuid5(uuid.NAMESPACE_OID, f"t:{n}"), side=side, good_id="grain", qty=10,
        reservation=reservation, opening=opening, current=opening, going=going, offers=[],
        portrait="tam", meta={}, patience=5)


def test_the_starting_ask_is_always_past_the_limit_and_the_stances_differ():
    rng = random.Random(7)
    for n in range(400):
        going = rng.choice([8, 9, 12, 24, 70, 150, 270])
        buys = n % 2 == 0
        if buys:
            limit = max(5, round(going * rng.uniform(*caravan.BUY_RANGE)))
            opening = caravan._opening_for(caravan.PERSONAS["tam"], "npc_buys", limit, going,
                                           rng.uniform(0.55, 0.78))
        else:
            limit = max(3, round(going * rng.uniform(*caravan.SELL_RANGE)))
            opening = caravan._opening_for(caravan.PERSONAS["tam"], "npc_sells", limit, going,
                                           rng.uniform(0.55, 0.78))
        s = _fake("npc_buys" if buys else "npc_sells", limit, opening, going, n)
        terms = caravan.terms_of(s)
        ask = caravan._suggested(s, terms)
        if buys:
            assert ask > limit and ask <= max(limit + 1, round(limit * 1.24), opening + 2)
        elif limit > 1:
            assert ask < limit
        hold, sweeten, middle = (caravan._stance_ask(s, terms, k) for k in caravan.STANCES)
        assert hold == ask
        sign = 1 if buys else -1
        if (hold - opening) * sign >= 3:
            assert (hold - sweeten) * sign >= 1 and (sweeten - middle) * sign >= 1, (
                going, limit, opening, hold, sweeten, middle)


async def test_no_stance_closes_a_haggle_in_one_tap_even_on_cheap_goods(game):
    """Integration finding: Sable took 'Aim high 9' at once (limit 11) and 12
    at once (limit 15); on cheap goods the three stances were the same copper."""
    alice = game["students"][0]
    for stance in ("hold", "sweeten", "middle"):
        for limit, opening, going in ((11, 7, 8), (15, 10, 11), (229, 164, 160)):
            from tests.test_caravan_v2 import _pin

            await _pin(game, alice, persona="sable", good="grain", qty=10, reservation=limit,
                       opening=opening, going=going, stock=40)
            table = await _get(game, alice, "haggle")
            asks = [s["ask"] for s in table["stances"]]
            assert len(set(asks)) == len(asks) and len(asks) >= 2
            assert max(asks) > limit                       # the bold start is past their limit
            out = await _post(game, alice, "haggle/counter", {"stance": stance})
            assert out["state"] == "open" and out["event"] == "countered", (stance, limit)
            assert out["their_offer"] > opening or out["mood"] in ("firm", "insulted")


# -- findings 14 and 17: the Ring praises only a deal that beat the Market ---------------------

from tests.test_ring import (  # noqa: E402 - the Ring's own helpers and fixtures
    Clock, bell, deal, grant, live, row as cart_row, tick)
from app.services import ring as ring_svc  # noqa: E402


@pytest.fixture
def clock(monkeypatch):
    c = Clock()
    monkeypatch.setattr(ring_svc, "now_ms", c)
    return c


async def test_a_grab_over_the_market_earns_no_stars_and_says_so(live, clock, monkeypatch):
    """Integration finding: 'Nicely judged', 2 stars, +4 renown for paying 9
    against a Market of 7. Professor: three stars for paying the going price."""
    monkeypatch.setattr(ring_svc, "units_for", lambda rng, kind, going: 4)
    game, ann = live, live["students"][0]
    renown0 = (await _edit(game, ann, lambda db, w, p: _renown(p)))
    cart = await bell(game, ann, "buy", "bread")
    c = await cart_row(game, cart["id"])
    best_ask = cart["market"]["best"]
    assert c.open_price > best_ask                      # the cart opens dearer than the lane
    out = await deal(game, ann, cart["id"], "grab", c.open_price, qty=4)   # jumped at once
    assert out["ok"] and out["saved"] < 0
    rv = out["cart"]["reveal"]
    assert rv["stars"] == 0 and rv["renown"] == 0 and rv["verdict"] == "over_market"
    assert rv["saved"] == out["saved"] and str(-out["saved"]) in rv["verdict_line"]
    assert "Market" in rv["verdict_line"] and rv["nerve"] >= 1
    assert (await _edit(game, ann, lambda db, w, p: _renown(p))) == renown0


async def _renown(player):
    return int(player.renown or 0)


def test_the_hosts_limit_makes_waiting_a_real_gamble():
    """Professor: the floor was 131 to 136 on a Market of 138, so a perfectly
    timed grab saved about 5%. The limit now sits 6% to 18% past the going price."""
    rng = random.Random(3)
    shares = []
    for _ in range(300):
        spec = ring_svc.deal_schedule(rng, "buy", 140, (20, 420), {"floor": None, "ceiling": None})
        shares.append((140 - spec["limit"]) / 140)
        assert spec["open"] > 140 > spec["limit"] >= spec["end"]
    assert 0.05 <= min(shares) and max(shares) <= 0.19
    assert sum(shares) / len(shares) >= 0.10


async def test_a_ring_fill_is_named_for_the_carts_host_at_dawn(live, clock, monkeypatch):
    """Integration finding: dawn read '2 wood from Grandmother Vex' for a cart
    that was Sable's (the fill settles against the town's account)."""
    from app.services import dawn as dawn_svc

    monkeypatch.setattr(ring_svc, "units_for", lambda rng, kind, going: 2)
    game, ann = live, live["students"][0]
    cart = await bell(game, ann, "buy", "grain")
    c = await cart_row(game, cart["id"])
    out = await deal(game, ann, cart["id"], "grab", c.open_price, qty=2)
    assert out["ok"]
    host = T.FOLK[c.host].name

    async def stalls(db, world, player):
        _stalls, purchases = await dawn_svc._stalls(db, world, player, world.world_day)
        return purchases
    bought = (await _edit(game, ann, stalls))["bought"]
    mine = [b for b in bought if b["good"] == "grain" and b["price"] == c.open_price]
    assert mine and mine[0]["from"] == host and mine[0]["qty"] == 2


async def test_the_dev_grant_hands_out_bell_tokens(game):
    alice = game["students"][0]
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/grant",
                                  headers=hdr(alice["token"]), json={"bell_tokens": 2})
    assert r.status_code == 200, r.text
    assert r.json()["bell_tokens"]["granted"] == 2

    async def held(db, world, player):
        from app.services import rush as rush_svc
        return (await rush_svc.bell_tokens(db, player))["held"]
    assert await _edit(game, alice, held) == 2


# -- finding 12: the lighthouse does not die a hair short ---------------------------------------

from tests.test_finale import (  # noqa: E402
    ANNOUNCE, DEADLINE, _announce, _close, _coins, _events as _fin_events, _give, _jump,
    _set_coins, town)
from tests.test_finale import _get as _fin_get  # noqa: E402
from app.services import project as project_svc  # noqa: E402


def test_the_gift_that_finishes_a_matched_fund_is_exact():
    for remaining in (1, 2, 19, 20, 720, 1201, 4800):
        for left in (0, 5, 300, 1200, 99999):
            for pct in (50, 100):
                terms = {"active": True, "pct": pct, "cap_left": left}
                g = project_svc.gift_needed(remaining, terms)
                assert 0 < g <= remaining
                assert g + min(left, g * pct // 100, remaining - g) >= remaining
                if g > 1:       # and nothing smaller would do
                    assert (g - 1) + min(left, (g - 1) * pct // 100) < remaining
    assert project_svc.gift_needed(500, {"active": False, "pct": 100, "cap_left": 999}) == 500


async def test_on_the_last_day_the_guild_matches_and_a_near_miss_is_lit(town):
    """Integration: a seeded class raised 4,780 of 4,800 and was refunded. On
    the last day the Guild now matches gifts copper for copper (up to a
    quarter of the target), so a class that has carried most of it can finish."""
    alice, bob, cara = town["students"][:3]
    p = await _announce(town)
    target = p["target"]
    assert p["match"]["on"] and not p["match"]["active"]
    assert p["match"]["from_day"] == p["match"]["to_day"] == DEADLINE
    assert p["match"]["cap"] == target // 4
    # The trust round: the match is never announced ahead of its day (that
    # told a competitive class to wait); its line is there only while it is on.
    assert p["match"]["line"] is None
    # the class gets to 85% over the fortnight: nothing is matched before the last day
    for who in (alice, bob):
        await _set_coins(town, who, target)
    first = await _give(town, alice, int(target * 0.85))
    assert first["matched"] == 0 and first["project"]["raised"] == int(target * 0.85)
    # the evening before, the Crier calls the last day
    await _jump(town, DEADLINE - 1, 6)
    await _close(town)
    assert (await _fin_events(town, "project_last_call"))
    dawn = await _fin_get(town, bob, "dawn")
    assert dawn["project"]["last_call"] is True and "matches" in dawn["project"]["match_line"]
    p = await _fin_get(town, bob, "project")
    short = target - int(target * 0.85)
    assert p["match"]["active"] and p["remaining"] == short
    assert p["match"]["line"].startswith("Today the Guild matches every gift")
    assert p["gift_to_finish"] == -(-short // 2) and p["me"]["max"] == p["gift_to_finish"]
    # a small gift is doubled...
    before = await _coins(town, bob)
    out = await _give(town, bob, 100)
    assert out["taken"] == 100 and out["matched"] == 100 and not out["funded"]
    assert await _coins(town, bob) == before - 100             # the giver pays only the gift
    assert out["project"]["raised"] == int(target * 0.85) + 200
    assert out["project"]["history"][-1] == {
        "day": DEADLINE, "coins": 100, "matched": 100,
        "raised": int(target * 0.85) + 200}
    # ... and the gift that finishes it is asked for no more than it needs
    need = out["project"]["gift_to_finish"]
    out = await _give(town, bob, need + 500)
    assert out["taken"] == need and out["funded"] and out["project"]["state"] == "funded"
    assert out["project"]["raised"] == target
    assert await _coins(town, bob) == before - 100 - need


async def test_the_match_is_capped_and_a_failed_fund_refunds_only_gifts(town):
    alice, bob = town["students"][:2]
    p = await _announce(town)
    target, cap = p["target"], p["match"]["cap"]
    for who in (alice, bob):
        await _set_coins(town, who, target)
    await _jump(town, DEADLINE, 6)
    a0, b0 = await _coins(town, alice), await _coins(town, bob)
    out = await _give(town, alice, cap + 50)                     # the whole match in one gift
    assert out["matched"] == cap and out["project"]["match"]["cap_left"] == 0
    out = await _give(town, bob, 60)
    assert out["matched"] == 0                                   # the Guild's purse is empty
    assert out["project"]["raised"] == cap + 50 + cap + 60 < target
    await _close(town)                                           # the deadline: it fell short
    p = await _fin_get(town, alice, "project")
    assert p["state"] == "failed"
    assert await _coins(town, alice) >= a0 and await _coins(town, bob) >= b0
    refunds = await _fin_events(town, "project_refund")
    assert sorted(e.payload["coins"] for e in refunds) == [60, cap + 50]   # never the match


# -- finding 20: the shop badge counts overnight sales only -------------------------------------

async def test_sold_yesterday_is_the_overnight_till_and_the_rush_is_apart(game):
    from app.models import EconEvent, ShopListing

    alice = game["students"][0]

    async def seed(db, world, player):
        world.world_day = max(world.world_day, 5)
        db.add(ShopListing(world_id=world.id, player_id=player.id, good_id="bread", price=200,
                           qty=4, sold_total=9))
        for via, qty in (("rush", 6), (None, 3)):
            payload = {"good": "bread", "qty": qty, "price": 200}
            if via:
                payload["via"] = via
            db.add(EconEvent(world_id=world.id, world_day=world.world_day - 1, kind="shop_sale",
                             actor_player_id=player.id, payload=payload))
    await _edit(game, alice, seed)
    row = next(r for r in await _get(game, alice, "shop") if r["good_id"] == "bread")
    assert row["sold_yesterday"] == 3 and row["rush_yesterday"] == 6


# -- finding 23: walk-ins the queue cannot seat are felt, not dropped ---------------------------

def test_a_fully_dressed_shop_gets_bigger_baskets_for_the_walk_ins_it_cannot_seat():
    from app.services import rush as rush_svc
    from app.services import shopkit

    stock = {"bread": 40, "garments": 40, "flour": 40}
    ctx = {"going": {g: {"going": T.GOODS[g].anchor} for g in stock}, "conditions": []}
    bare = {"walk_ins": 0, "flush": 0, "regulars": 0, "caravan": 0, "patience": 0}
    full = {**bare, **{k: shopkit.PERK_CAPS[k] for k in ("walk_ins", "flush", "regulars",
                                                         "caravan")}}
    wanted = rush_svc.BASE_CUSTOMERS + sum(full[k] for k in ("walk_ins", "flush", "regulars",
                                                              "caravan"))
    assert wanted > rush_svc.CUSTOMER_CAP               # the perks promise more than a queue
    over = wanted - rush_svc.CUSTOMER_CAP
    units = {"bare": [], "full": []}
    for seed in range(40):
        q0 = rush_svc._deal(random.Random(seed), ctx, dict(stock), bare, {})
        q1 = rush_svc._deal(random.Random(seed), ctx, dict(stock), full, {})
        assert len(q1) == rush_svc.CUSTOMER_CAP and not any(c.get("friend") for c in q0)
        friends = [c for c in q1 if c.get("friend")]
        assert 1 <= len(friends) <= over and all(c["qty"] == 2 and not c["upsell"]
                                                 for c in friends)
        units["bare"].append(sum(c["qty"] for c in q0))
        units["full"].append(sum(c["qty"] for c in q1))
    # every promised walk-in is worth a unit of custom, seated or not
    assert sum(units["full"]) / 40 >= sum(units["bare"]) / 40 + over


# -- shell request: the morning till says WHY a shopper left without buying ---------------------

async def test_the_dawn_till_tells_too_dear_from_shelf_bare_from_next_door(game):
    from app.models import EconEvent
    from app.services.close import run_daily_close

    alice = game["students"][0]

    async def night(db, world, player):
        day = world.world_day
        for payload in (
                {"good": "bread", "qty": 2, "price": 30, "via": "overnight",
                 "turned_away": 3, "lost_to_rival": 1, "sold_out": 4},
                {"good": "flour", "qty": 1, "price": 90, "via": "overnight",
                 "turned_away": 0, "lost_to_rival": 2, "sold_out": 0}):
            db.add(EconEvent(world_id=world.id, world_day=day, kind="shop_sale",
                             actor_player_id=player.id, payload=payload))
        await db.flush()
        await run_daily_close(db, world)
    await _edit(game, alice, night)
    till = (await _get(game, alice, "dawn"))["till"]
    assert till["walked"] == 3            # found the tag too dear
    assert till["turned_away"] == 4       # could pay, and the shelf was bare
    assert till["lost_to_rival"] == 3     # could pay, and bought next door
