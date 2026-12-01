"""ECONOMY V2: the townsfolk flow, the pulse, the read views for the new
market UI, named fills, meals, the catalog and the production fixes.

The worlds here are LIVE (the town is trading), unlike the quiet `game`
fixture most API tests use.
"""
import random
import time
import uuid

import pytest
from sqlalchemy import func, select

from app import template as T
from app.engine.flow import FlowCurve, diff_book, plan_side
from app.engine.orderbook import BUY, SELL
from app.models import DbOrder, DbTrade, EconEvent, Facility, NPCSchedule, Player, World
from app.services import market as market_svc
from app.services import production as prod_svc
from app.services import townsfolk
from app.services.close import run_daily_close
from app.services.common import adjust_coins, adjust_goods, get_inventory
from app.services.npc import refresh_npc_orders
from tests.conftest import hdr, join, make_world, register

pytestmark = pytest.mark.anyio

OWNER_KEYS = {"id", "name", "kind", "portrait", "mine"}
FOLK_NAMES = {p.name for p in T.FOLK.values()}


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture()
async def town(client, session_factory):
    """A live week-2 world: instructor + 3 students, the town trading."""
    prof = await register(client, name="Prof. Marshall")
    world = await make_world(client, prof["token"], expected_students=12,
                             rng_seed="econ-v2")
    students = []
    for i in range(3):
        s = await register(client, name=f"Student {i}")
        j = await join(client, s["token"], world["join_code"])
        students.append({**s, **j, "merchant_name": j["merchant"]})
    r = await client.post(f"/worlds/{world['world_id']}/instructor/advance-week",
                          headers=hdr(prof["token"]))
    assert r.status_code == 200, r.text
    return {"client": client, "prof": prof, "students": students,
            "world_id": world["world_id"], "wid": uuid.UUID(world["world_id"]),
            "factory": session_factory}


async def _grant(factory, player_id: str, coins: int = 0, effort: int | None = None,
                 **goods: int) -> None:
    async with factory() as db:
        async with db.begin():
            player = await db.get(Player, uuid.UUID(player_id))
            if coins:
                adjust_coins(player, coins)
            if effort is not None:
                player.effort = effort
            for good, qty in goods.items():
                await adjust_goods(db, player.world_id, player, good, qty)


async def _coins(factory, player_id: str) -> int:
    async with factory() as db:
        return (await db.get(Player, uuid.UUID(player_id))).coins


async def _touch(db, world) -> dict[str, tuple[int | None, int | None]]:
    rows = (await db.execute(
        select(DbOrder.good_id, DbOrder.side, func.max(DbOrder.price), func.min(DbOrder.price))
        .where(DbOrder.world_id == world.id, DbOrder.status == "open")
        .group_by(DbOrder.good_id, DbOrder.side))).all()
    out: dict[str, list] = {}
    for good, side, hi, lo in rows:
        slot = out.setdefault(good, [None, None])
        if side == "buy":
            slot[0] = hi
        else:
            slot[1] = lo
    return {g: (b, a) for g, (b, a) in out.items()}


def _assert_uncrossed(touch: dict, where: str) -> None:
    for good, (bid, ask) in touch.items():
        if bid is not None and ask is not None:
            assert bid < ask, f"{good} rests crossed {where}: bid {bid} >= ask {ask}"


# -- the engine (pure) -----------------------------------------------------------------

def test_ladder_has_long_tails_and_a_pedlar():
    """Demand reaches from the scrap price to well over the anchor, deepest at
    the bottom; supply reaches far above. Somebody always buys."""
    demand = FlowCurve(BUY, ref=150, q_ref=18, elasticity=1.3, floor_flow=6)
    rungs = demand.rungs()
    prices = [r.price for r in rungs]
    assert prices == sorted(prices) and len(set(prices)) == len(prices)
    assert prices[0] <= round(150 * 0.16) and prices[-1] >= 150 * 1.8
    assert rungs[0].flow > 6, "the pedlar stands on the scrap rung"
    assert all(r.flow > 0 for r in rungs)
    below = sum(r.flow for r in rungs if r.price < 150)
    above = sum(r.flow for r in rungs if r.price >= 150)
    assert below > above, "a falling price finds more and more buyers"
    supply = FlowCurve(SELL, ref=180, q_ref=14, elasticity=3.0, lo=0.9, hi=2.5)
    asks = [r.price for r in supply.rungs()]
    assert asks[0] >= 160 and asks[-1] >= 400


def test_planner_is_idempotent_and_refills_by_elapsed_time_only():
    """Asking twice in a row changes nothing (v1's fast tick stacked the whole
    day's flow on every call); only elapsed time refills a rung, and never
    past its standing depth."""
    curve = FlowCurve(BUY, ref=100, q_ref=40, elasticity=1.0)
    desired, state = plan_side(curve, None, {}, 0.0, mark=100)
    resting = {p: q for p, (q, _k) in desired.items()}
    again, state2 = plan_side(curve, state, resting, 0.0)
    assert {p: q for p, (q, _k) in again.items()} == resting
    assert diff_book(resting, again) == ([], [])
    # A seller takes the whole eager crowd and digs two rungs deep, leaving
    # one buyer standing on the deeper rung.
    touch = max(resting)
    below = sorted(p for p in resting if p < touch)[-2:]
    hit = {p: q for p, q in resting.items() if p != touch and p not in below}
    hit[min(below)] = 1
    after, state3 = plan_side(curve, state2, hit, 0.0)
    assert max(after) == min(below), "the going bid falls to the deepest rung reached"
    assert after[min(below)][0] == 1, "and nobody new has turned up yet"
    # A full day later every rung is back to (at most) its standing depth.
    later, _ = plan_side(curve, state3, {p: q for p, (q, _k) in after.items()}, 1.0)
    depth = {r.price: max(1.0, r.flow) for r in curve.rungs()}
    assert all(q <= depth.get(p, 10**9) + 1 for p, (q, k) in later.items() if k != "c")
    a_week, _ = plan_side(curve, state3, {p: q for p, (q, _k) in after.items()}, 7.0)
    assert sum(q for q, _ in a_week.values()) <= sum(q for q, _ in later.values()) * 1.6


def test_shortage_is_only_counted_when_the_law_pins_the_price():
    curve = FlowCurve(BUY, ref=100, q_ref=40, elasticity=1.0)
    free_state, pinned_state = None, None
    free_rest, pinned_rest = {}, {}
    for _ in range(8):   # nobody ever sells to them
        d, free_state = plan_side(curve, free_state, free_rest, 0.2, mark=100)
        free_rest = {p: q for p, (q, _k) in d.items()}
        d, pinned_state = plan_side(curve, pinned_state, pinned_rest, 0.2, mark=100,
                                    ceiling=100)
        pinned_rest = {p: q for p, (q, _k) in d.items()}
        assert max(pinned_rest) <= 100, "no bid rests above a ceiling"
    assert free_state["u"] == 0 and max(free_rest) > 100, "a free price rises instead"
    assert pinned_state["u"] > 20, "a pinned crowd goes home empty-handed: a shortage"


# -- balance (pure arithmetic over the template) ------------------------------------------

def _effort_to_make(good: str, specialty: str) -> float:
    """Effort a specialist in `specialty` spends making one unit from scratch."""
    if good in T.RECIPES:
        r = T.RECIPES[good]
        return (r.effort + sum(q * _effort_to_make(i, specialty)
                               for i, q in r.inputs.items())) / r.out_qty
    return 1 / (T.BALANCE["aptitude_multiplier"] if good == specialty else 1)


def test_climbing_the_chain_beats_gathering_at_anchor_prices():
    """v1 paid 90 coppers an effort to gather and 5 to craft. In v2 every step
    up a specialist's own chain pays more per effort than the step below."""
    def per_effort(good, specialty):
        return T.GOODS[good].anchor / _effort_to_make(good, specialty)

    for specialty, chain in (("grain", ["grain", "flour", "bread"]),
                             ("wool", ["wool", "cloth", "garments"]),
                             ("wood", ["wood", "lumber"])):
        pay = [per_effort(g, specialty) for g in chain]
        assert pay == sorted(pay) and len(set(pay)) == len(pay), (specialty, pay)
        assert pay[-1] >= pay[0] * 1.05
    assert per_effort("tapestries", "wool") > per_effort("cloth", "wool")
    # a crafter who BUYS inputs at anchor still earns more per effort than a gatherer
    gather = T.BALANCE["aptitude_multiplier"] * T.GOODS["grain"].anchor
    for out in ("flour", "cloth", "bread", "garments", "medicine", "tapestries", "iron",
                "tools"):
        r = T.RECIPES[out]
        added = T.GOODS[out].anchor * r.out_qty - sum(
            T.GOODS[i].anchor * q for i, q in r.inputs.items())
        assert added / r.effort > gather, (out, added / r.effort)
    # week 1 has a decision in it: the first step of every chain is open
    assert {r.output for r in T.RECIPES.values() if r.unlock_week == 1} == {
        "flour", "lumber", "cloth"}
    assert all(T.GOODS[r.output].unlock_week <= r.unlock_week for r in T.RECIPES.values())


def test_every_works_earns_its_keep_at_anchor_and_can_lose_money_in_a_slump():
    for fdef in T.FACILITIES.values():
        recipe = T.RECIPES.get(fdef.output)
        price = T.GOODS[fdef.output].anchor
        unit_inputs = sum(T.GOODS[i].anchor * q for i, q in recipe.inputs.items()) \
            if recipe else 0
        nets = [fdef.output_per_day[t] * (price - unit_inputs) - fdef.upkeep[t]
                for t in range(fdef.max_tier)]
        assert all(n > 0 for n in nets), (fdef.id, nets)
        assert nets == sorted(nets), "a bigger works earns more"
        # balance v3 (was "<= 3 days", which let everybody own everything by
        # week 3): tier 1 is a real decision that pays back inside a week at
        # anchor, and each bigger tier is a longer bet than the one before.
        # The Crown's works is priced by its licence, not by anchor.
        if fdef.id != "dyeworks":
            assert 4 <= fdef.build_cost[0] / nets[0] <= 7, (fdef.id, "tier 1 payback")
            steps = [fdef.build_cost[t] / (nets[t] - nets[t - 1])
                     for t in range(1, fdef.max_tier)]
            assert all(7 <= s <= 17 for s in steps), (fdef.id, steps)
            assert steps == sorted(steps), (fdef.id, steps)
        if recipe:   # processors and finishers: a 40% price slump puts them under water
            slump = fdef.output_per_day[0] * (price * 0.6 - unit_inputs) - fdef.upkeep[0]
            assert slump < nets[0] * 0.4, (fdef.id, slump)


# -- the town in a live world ----------------------------------------------------------

async def test_world_seeds_two_agents_and_curves_scaled_by_roster(client, session_factory):
    prof = await register(client, name="Prof")
    small = await make_world(client, prof["token"], expected_students=10)
    big = await make_world(client, prof["token"], expected_students=40)
    async with session_factory() as db:
        flows = {}
        for key, w in (("small", small), ("big", big)):
            wid = uuid.UUID(w["world_id"])
            npcs = (await db.scalars(select(Player).where(
                Player.world_id == wid, Player.is_npc))).all()
            assert {p.merchant_name for p in npcs} == {townsfolk.TOWNSFOLK_NAME,
                                                       townsfolk.CARAVANS_NAME}
            scheds = (await db.scalars(select(NPCSchedule).where(
                NPCSchedule.world_id == wid))).all()
            assert len(scheds) == 2 * len(T.GOODS)
            by_name = {p.id: p.merchant_name for p in npcs}
            for s in scheds:   # each side has its own agent
                assert by_name[s.npc_player_id] == (
                    townsfolk.TOWNSFOLK_NAME if s.side == "buy" else townsfolk.CARAVANS_NAME)
            flows[key] = {(s.good_id, s.side): s.flow for s in scheds}
            # only the goods of the current week are on the book
            goods = set((await db.scalars(select(DbOrder.good_id).where(
                DbOrder.world_id == wid, DbOrder.status == "open"))).all())
            assert goods == {g.id for g in T.GOODS.values() if g.unlock_week <= 1}
        for key in flows["small"]:
            assert flows["big"][key] == pytest.approx(flows["small"][key] * 4)


async def test_book_never_rests_crossed_and_tick_is_idempotent(town):
    factory, wid = town["factory"], town["wid"]
    alice = town["students"][0]
    await _grant(factory, alice["player_id"], coins=50_000, bread=40, grain=300)
    rng = random.Random(3)
    async with factory() as db:
        async with db.begin():
            world = await db.get(World, wid)
            player = await db.get(Player, uuid.UUID(alice["player_id"]))
            _assert_uncrossed(await _touch(db, world), "at the open")
            for step in range(30):
                # a student leans on the book between ticks, both ways
                good = rng.choice(["grain", "bread", "fish", "cloth"])
                side = rng.choice(["buy", "sell"])
                try:
                    await market_svc.place_order(db, world, player, good, side,
                                                 rng.randint(1, 12), None)
                except Exception:   # noqa: BLE001 - out of goods or coins: fine
                    pass
                await townsfolk.tick(db, world, rng.choice([0.0, 0.02, 0.1, 0.25]))
                _assert_uncrossed(await _touch(db, world), f"after tick {step}")
            # Two ticks with no time between them: the second does nothing.
            await townsfolk.tick(db, world, 0.0)
            before = sorted((o.good_id, o.side, o.price, o.remaining) for o in (
                await db.scalars(select(DbOrder).where(
                    DbOrder.world_id == wid, DbOrder.status == "open"))).all())
            report = await townsfolk.tick(db, world, 0.0)
            after = sorted((o.good_id, o.side, o.price, o.remaining) for o in (
                await db.scalars(select(DbOrder).where(
                    DbOrder.world_id == wid, DbOrder.status == "open"))).all())
            assert report["posted"] == 0 and report["cancelled"] == 0
            assert before == after


async def test_refresh_does_not_stack_the_daily_flow(town):
    """v1 re-posted a whole day of NPC orders on every refresh. The ladders
    hold a standing depth and no more, however often they are asked."""
    factory, wid = town["factory"], town["wid"]

    async def depth(db) -> int:
        return await db.scalar(select(func.sum(DbOrder.remaining)).where(
            DbOrder.world_id == wid, DbOrder.status == "open")) or 0

    async with factory() as db:
        async with db.begin():
            world = await db.get(World, wid)
            await refresh_npc_orders(db, world)
            once = await depth(db)
            for _ in range(12):
                await refresh_npc_orders(db, world)
            assert await depth(db) <= once * 1.25
            n_open = await db.scalar(select(func.count()).select_from(DbOrder).where(
                DbOrder.world_id == wid, DbOrder.status == "open"))
            # and the row count stays in the hundreds (a top-up adds a row at
            # a price, it never re-posts the ladder)
            distinct = len(set((await db.execute(select(
                DbOrder.good_id, DbOrder.side, DbOrder.price).where(
                DbOrder.world_id == wid, DbOrder.status == "open"))).all()))
            assert n_open <= distinct * 1.5


async def test_no_riskless_arbitrage_against_the_town(town):
    """Round trips against the townsfolk and the caravans lose money: right
    after the open, after the market has ticked, across a close, and when
    the attacker first pushes the price (buying cannot drag the bids up)."""
    factory, wid = town["factory"], town["wid"]
    alice = town["students"][0]
    stake = 2_000_000
    await _grant(factory, alice["player_id"], coins=stake)
    goods = [g.id for g in T.GOODS.values() if g.unlock_week <= 2]

    async def round_trip(db, world, player, good: str, qty: int, wait: list[float],
                         close: bool = False) -> int:
        start = player.coins
        got = (await market_svc.place_order(db, world, player, good, "buy", qty, None)
               )["filled_qty"]
        for dt in wait:
            await townsfolk.tick(db, world, dt)
        if close:
            await run_daily_close(db, world)
        if got:
            sold = (await market_svc.place_order(db, world, player, good, "sell", got, None)
                    )["filled_qty"]
            if sold < got:   # whatever nobody wanted is simply thrown away
                await adjust_goods(db, world.id, player, good, -(got - sold))
        return player.coins - start

    async with factory() as db:
        async with db.begin():
            world = await db.get(World, wid)
            player = await db.get(Player, uuid.UUID(alice["player_id"]))
            # 1. the instant the world opens: buy one / a few and sell straight back
            for good in goods:
                for qty in (1, 5, 40):
                    pnl = await round_trip(db, world, player, good, qty, [])
                    assert pnl < 0, f"free money on {good} x{qty} at the open: {pnl:+d}"
            # 2. after the market has been breathing for a while
            for _ in range(6):
                await townsfolk.tick(db, world, 0.1)
            for good in goods:
                pnl = await round_trip(db, world, player, good, 10, [])
                assert pnl < 0, f"free money on {good} mid-day: {pnl:+d}"
            # 3. pump: sweep the stalls, wait for the town to react, dump
            for good in ("grain", "bread", "fish", "garments"):
                pnl = await round_trip(db, world, player, good, 400, [0.05] * 8)
                assert pnl < 0, f"pump and dump pays on {good}: {pnl:+d}"
            # 4. overnight: buy today, sell after the close
            for good in ("grain", "bread", "cloth"):
                pnl = await round_trip(db, world, player, good, 30, [0.2], close=True)
                assert pnl < 0, f"overnight carry pays on {good}: {pnl:+d}"
            # 5. the mirror image: dump first, buy back later
            await adjust_goods(db, world.id, player, "wool", 60)
            start = player.coins
            sale = await market_svc.place_order(db, world, player, "wool", "sell", 60, None)
            for _ in range(8):
                await townsfolk.tick(db, world, 0.05)
            rebuy = await market_svc.place_order(db, world, player, "wool", "buy", 60, None)
            assert sale["filled_qty"] == 60 and rebuy["filled_qty"] == 60
            assert player.coins < start, "dump-and-rebuy must cost money"
            _assert_uncrossed(await _touch(db, world), "after the attacks")
            assert player.coins < stake + 200


async def test_wash_trades_between_students_do_not_move_the_town(town):
    """The touch moves only for the town's own reasons, so two students
    trading with each other at a silly price cannot pull its bids up."""
    client, wid = town["client"], town["world_id"]
    alice, bob = town["students"][0], town["students"][1]
    await _grant(town["factory"], alice["player_id"], bread=5)
    await _grant(town["factory"], bob["player_id"], coins=5000)
    lane = (await client.get(f"/worlds/{wid}/markets/bread/lane",
                             headers=hdr(bob["token"]))).json()
    bid, ask = lane["best_buy"], lane["best_sell"]
    silly = ask - 1    # just inside the caravans, far above the townsfolk
    assert silly > bid
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(alice["token"]),
                          json={"good_id": "bread", "side": "sell", "qty": 5, "price": silly})
    assert r.json()["status"] == "open"
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(bob["token"]),
                          json={"good_id": "bread", "side": "buy", "qty": 5, "price": silly})
    assert r.json()["filled_qty"] == 5
    async with town["factory"]() as db:
        async with db.begin():
            world = await db.get(World, town["wid"])
            await townsfolk.tick(db, world, 0.0)
    lane = (await client.get(f"/worlds/{wid}/markets/bread/lane",
                             headers=hdr(bob["token"]))).json()
    assert lane["best_buy"] == bid, "the town's bid ignored the wash trade"


async def test_day_zero_student_sells_at_once_at_a_sensible_price(client):
    prof = await register(client, name="Prof")
    world = await make_world(client, prof["token"], expected_students=30)
    alice = await register(client)
    me = await join(client, alice["token"], world["join_code"])
    wid, good = world["world_id"], me["aptitude"]
    anchor = T.GOODS[good].anchor
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(alice["token"]),
                          json={"good_id": good, "side": "sell", "qty": 20, "price": None})
    out = r.json()
    assert r.status_code == 200, r.text
    assert out["filled_qty"] == 20 and out["status"] == "filled"
    assert out["coins_delta"] >= 20 * anchor * 0.75, out
    assert out["fills"] and all(f["with"]["kind"] == "townsfolk" for f in out["fills"])
    assert all(f["with"]["name"] in FOLK_NAMES for f in out["fills"])
    # ... and what they would have to pay to buy it back is more than they got
    lane = (await client.get(f"/worlds/{wid}/markets/{good}/lane",
                             headers=hdr(alice["token"]))).json()
    assert lane["best_sell"] > max(f["price"] for f in out["fills"])


async def test_selling_never_dead_ends(town):
    """Dump far more than the town wants today: the price slides down the
    long tail to the pedlar's scrap price and the lot still mostly sells."""
    client, wid = town["client"], town["world_id"]
    alice = town["students"][0]
    await _grant(town["factory"], alice["player_id"], bread=120)
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(alice["token"]),
                          json={"good_id": "bread", "side": "sell", "qty": 120, "price": None})
    out = r.json()
    prices = [f["price"] for f in out["fills"]]
    scrap = round(T.GOODS["bread"].anchor * T.FLOW_LADDER["buy_lo"])
    assert out["filled_qty"] >= 60
    assert prices == sorted(prices, reverse=True), "each buyer pays less than the last"
    assert prices[0] > T.GOODS["bread"].anchor * 0.8
    assert min(prices) >= scrap - 1
    assert out["fills"][-1]["with"]["name"] in FOLK_NAMES


async def test_town_tick_fills_a_patient_stall_and_tells_the_owner(town):
    """A stall priced a little over the going rate sells to the townsfolk as
    their unserved crowd bids up, and the dawn report can say who bought."""
    client, wid, factory = town["client"], town["world_id"], town["factory"]
    alice = town["students"][0]
    await _grant(factory, alice["player_id"], bread=3)
    lane = (await client.get(f"/worlds/{wid}/markets/bread/lane",
                             headers=hdr(alice["token"]))).json()
    price = lane["best_buy"] + 3
    assert price < lane["best_sell"]
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(alice["token"]),
                          json={"good_id": "bread", "side": "sell", "qty": 3, "price": price,
                                "ttl_days": 2})
    assert r.json()["status"] == "open"
    coins = await _coins(factory, alice["player_id"])
    async with factory() as db:
        async with db.begin():
            world = await db.get(World, town["wid"])
            for _ in range(12):
                await townsfolk.tick(db, world, 0.1)
    assert await _coins(factory, alice["player_id"]) == coins + 3 * price
    async with factory() as db:
        events = (await db.scalars(select(EconEvent).where(
            EconEvent.world_id == town["wid"], EconEvent.kind == "order_filled",
            EconEvent.actor_player_id == uuid.UUID(alice["player_id"])))).all()
        assert sum(e.payload["qty"] for e in events) == 3
        e = events[0].payload
        assert e["good"] == "bread" and e["side"] == "sell" and e["price"] == price
        assert e["by"]["kind"] == "townsfolk" and e["by"]["name"] in FOLK_NAMES
        assert e["buyer_name"] == e["by"]["name"] and e["coins"] == e["qty"] * price
        # town-to-town deals leave no trade rows; this one involved a student
        trades = (await db.scalars(select(DbTrade).where(
            DbTrade.world_id == town["wid"], DbTrade.good_id == "bread"))).all()
        assert sum(t.qty for t in trades) == 3
        npc_ids = set((await db.scalars(select(Player.id).where(
            Player.world_id == town["wid"], Player.is_npc))).all())
        every = (await db.scalars(select(DbTrade).where(
            DbTrade.world_id == town["wid"]))).all()
        assert not any(t.buyer_player_id in npc_ids and t.seller_player_id in npc_ids
                       for t in every)


# -- shocks, decrees, taxes, pauses ----------------------------------------------------

async def _intervene(town, kind: str, **params) -> None:
    r = await town["client"].post(
        f"/worlds/{town['world_id']}/instructor/interventions",
        headers=hdr(town["prof"]["token"]), json={"kind": kind, "params": params})
    assert r.status_code == 200, r.text


async def _lane(town, good: str, who: int = 0) -> dict:
    r = await town["client"].get(f"/worlds/{town['world_id']}/markets/{good}/lane",
                                 headers=hdr(town["students"][who]["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _tick(town, dt: float, n: int = 1) -> None:
    async with town["factory"]() as db:
        async with db.begin():
            world = await db.get(World, town["wid"])
            for _ in range(n):
                await townsfolk.tick(db, world, dt)


async def test_demand_shock_lifts_the_price_and_reverts(town):
    before = await _lane(town, "garments")
    await _intervene(town, "demand_shock", goods=["garments"], price_mult=1.7,
                     qty_mult=1.8, days=2)
    await _tick(town, 0.1, 8)
    during = await _lane(town, "garments")
    assert "festival" in during["tags"]
    assert during["best_buy"] > before["best_buy"] * 1.2
    assert during["going"] > before["going"] * 1.1
    async with town["factory"]() as db:
        async with db.begin():
            world = await db.get(World, town["wid"])
            for _ in range(2):
                await run_daily_close(db, world)
    await _tick(town, 0.1, 10)
    after = await _lane(town, "garments")
    assert "festival" not in after["tags"]
    assert after["best_buy"] < during["best_buy"]


async def test_supply_shock_is_a_drought_for_caravans_and_class_alike(town):
    alice = next(s for s in town["students"] if s["aptitude"] == "grain") \
        if any(s["aptitude"] == "grain" for s in town["students"]) else None
    before = await _lane(town, "grain")
    await _intervene(town, "supply_shock", good="grain", price_mult=1.6, qty_mult=0.45,
                     days=3, gather_mult=0.5, downstream=["flour", "bread"])
    await _tick(town, 0.05, 4)
    during = await _lane(town, "grain")
    assert "drought" in during["tags"]
    assert during["best_sell"] > before["best_sell"] * 1.3
    assert (await _lane(town, "bread"))["best_sell"] > 0
    assert "drought" in (await _lane(town, "bread"))["tags"]
    client, wid = town["client"], town["world_id"]
    who = alice or town["students"][0]
    r = await client.post(f"/worlds/{wid}/gather", headers=hdr(who["token"]),
                          json={"good_id": "grain", "effort": 4})
    mult = T.BALANCE["aptitude_multiplier"] if who["aptitude"] == "grain" else 1
    assert r.json()["gathered"] == round(4 * mult * 0.5)
    async with town["factory"]() as db:
        async with db.begin():
            world = await db.get(World, town["wid"])
            for _ in range(3):
                await run_daily_close(db, world)
            assert not (world.market_rules or {}).get("yields"), "the rains came back"


async def test_price_ceiling_binds_the_whole_book(town):
    client, wid = town["client"], town["world_id"]
    alice, bob = town["students"][0], town["students"][1]
    await _grant(town["factory"], alice["player_id"], bread=4)
    await _grant(town["factory"], bob["player_id"], coins=5000)
    lane = await _lane(town, "bread")
    high = lane["best_sell"] - 1
    cap = lane["best_buy"] - 10
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(alice["token"]),
                          json={"good_id": "bread", "side": "sell", "qty": 4, "price": high})
    assert r.json()["status"] == "open"
    await _intervene(town, "price_ceiling", good="bread", price=cap)
    lane = await _lane(town, "bread")
    assert lane["rules"]["ceiling"] == cap and "ceiling" in lane["tags"]
    assert all(s["price"] <= cap for s in lane["stalls"] + lane["buyers"])
    assert not lane["my_orders"], "the stall above the legal price was packed up"
    state = (await client.get(f"/worlds/{wid}/state", headers=hdr(alice["token"]))).json()
    assert state["inventory"].get("bread") == 4, "and its bread came home"
    # the caravans will not sell at the legal price: buyers queue, nothing to buy
    await _tick(town, 0.1, 6)
    lane = await _lane(town, "bread")
    assert lane["best_buy"] == cap
    assert not [s for s in lane["stalls"] if s["owner"]["kind"] == "caravan"]
    async with town["factory"]() as db:
        async with db.begin():
            world = await db.get(World, town["wid"])
            await run_daily_close(db, world)
    hist = (await client.get(f"/worlds/{wid}/markets/bread/history",
                             headers=hdr(alice["token"]))).json()
    assert hist[-1]["unfilled_demand"] > 0, "the shortage is on the record"
    await _intervene(town, "repeal_ceiling", good="bread")
    await _tick(town, 0.1, 4)
    lane = await _lane(town, "bread")
    assert lane["rules"]["ceiling"] is None
    assert [s for s in lane["stalls"] if s["owner"]["kind"] == "caravan"]


async def test_tax_moves_the_caravans_and_pause_empties_the_lane(town):
    before = await _lane(town, "cloth")
    await _intervene(town, "tax", good="cloth", per_unit=9)
    taxed = await _lane(town, "cloth")
    assert taxed["rules"]["tax"] == 9 and "tax" in taxed["tags"]
    assert taxed["best_sell"] >= before["best_sell"] + 8, "the levy is passed on"
    async with town["factory"]() as db:
        async with db.begin():
            world = await db.get(World, town["wid"])
            assert await townsfolk.set_paused(db, world, True, good_id="cloth") == 2
            await townsfolk.tick(db, world, 0.1)
    assert (await _lane(town, "cloth"))["stalls"] == []
    assert (await _lane(town, "cloth"))["buyers"] == []
    async with town["factory"]() as db:
        async with db.begin():
            world = await db.get(World, town["wid"])
            await townsfolk.set_paused(db, world, False, good_id="cloth")
            await townsfolk.tick(db, world, 0.1)
    lane = await _lane(town, "cloth")
    assert lane["stalls"] and lane["buyers"] and lane["best_buy"] < lane["best_sell"]


async def test_v1_world_is_upgraded_in_place(town):
    """A world made before v2 has one "Countryside" NPC holding both sides
    (a crossed ladder). The first tick replaces it with the two agents."""
    factory, wid = town["factory"], town["wid"]
    async with factory() as db:
        async with db.begin():
            world = await db.get(World, wid)
            npcs = (await db.scalars(select(Player).where(
                Player.world_id == wid, Player.is_npc))).all()
            old = npcs[0]
            old.merchant_name = "The Countryside"
            for sched in (await db.scalars(select(NPCSchedule).where(
                    NPCSchedule.world_id == wid))).all():
                sched.ref = None
                sched.state = None
                sched.npc_player_id = old.id
            for row in (await db.scalars(select(DbOrder).where(
                    DbOrder.world_id == wid, DbOrder.status == "open"))).all():
                row.status = "cancelled"
            await db.flush()
            for side, price in (("buy", 40), ("sell", 30)):   # v1's crossed book
                db.add(DbOrder(world_id=wid, player_id=old.id, good_id="grain", side=side,
                               qty=5, remaining=5, price=price, status="open",
                               placed_day=world.world_day, expires_day=world.world_day,
                               seq=10_000_000 + price))
            await db.flush()
            await townsfolk.tick(db, world, 0.1)
            names = set((await db.scalars(select(Player.merchant_name).where(
                Player.world_id == wid, Player.is_npc))).all())
            assert {townsfolk.TOWNSFOLK_NAME, townsfolk.CARAVANS_NAME} <= names
            touch = await _touch(db, world)
            _assert_uncrossed(touch, "after the upgrade")
            assert touch["grain"][0] is not None and touch["grain"][1] is not None
            assert all(s.ref for s in (await db.scalars(select(NPCSchedule).where(
                NPCSchedule.world_id == wid))).all())


# -- the pulse --------------------------------------------------------------------------

async def test_pulse_ticks_at_most_once_a_minute(town):
    client, wid, factory = town["client"], town["world_id"], town["factory"]
    alice, bob = town["students"][0], town["students"][1]
    every = T.BALANCE["pulse_min_seconds"]

    async def rewind(seconds: float) -> None:
        async with factory() as db:
            async with db.begin():
                world = await db.get(World, town["wid"])
                clock = dict((world.config or {}).get("market_tick") or {})
                clock["at"] = time.time() - seconds
                world.config = {**world.config, "market_tick": clock}

    # the world was ticked when it opened, moments ago
    r = await client.post(f"/worlds/{wid}/market/pulse", headers=hdr(alice["token"]))
    assert r.status_code == 200, r.text
    assert r.json()["ticked"] is False and 1 <= r.json()["next_in"] <= every
    await rewind(every * 5)
    r = await client.post(f"/worlds/{wid}/market/pulse", headers=hdr(alice["token"]))
    assert r.json() == {"ticked": True, "next_in": every}
    # another screen asks straight away: the world has already moved
    r = await client.post(f"/worlds/{wid}/market/pulse", headers=hdr(bob["token"]))
    assert r.json()["ticked"] is False and 1 <= r.json()["next_in"] <= every
    async with factory() as db:
        world = await db.get(World, town["wid"])
        n = world.config["market_tick"]["n"]
    for _ in range(5):
        await client.post(f"/worlds/{wid}/market/pulse", headers=hdr(alice["token"]))
    async with factory() as db:
        world = await db.get(World, town["wid"])
        assert world.config["market_tick"]["n"] == n
    # a long absence credits a bounded slice of the day, not the whole gap
    await rewind(86400 * 3)
    async with factory() as db:
        async with db.begin():
            world = await db.get(World, town["wid"])
            report = await townsfolk.tick(db, world)
            assert report["dt"] == T.FLOW_LADDER["max_tick_days"]
    # outsiders cannot tick somebody else's world
    stranger = await register(client)
    r = await client.post(f"/worlds/{wid}/market/pulse", headers=hdr(stranger["token"]))
    assert r.status_code in (403, 404)


# -- read views -------------------------------------------------------------------------

async def _row_counts(factory, wid) -> tuple:
    async with factory() as db:
        return (
            await db.scalar(select(func.count()).select_from(EconEvent).where(
                EconEvent.world_id == wid)),
            await db.scalar(select(func.count()).select_from(DbOrder).where(
                DbOrder.world_id == wid)),
            await db.scalar(select(func.sum(DbOrder.remaining)).where(
                DbOrder.world_id == wid, DbOrder.status == "open")),
        )


async def test_market_board_shape(town):
    client, wid = town["client"], town["world_id"]
    alice = town["students"][0]
    good = alice["aptitude"]
    async with town["factory"]() as db:
        async with db.begin():
            world = await db.get(World, town["wid"])
            await run_daily_close(db, world)
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(alice["token"]),
                          json={"good_id": good, "side": "sell", "qty": 5, "price": 500})
    assert r.json()["status"] == "open"
    before = await _row_counts(town["factory"], town["wid"])
    r = await client.get(f"/worlds/{wid}/market/board", headers=hdr(alice["token"]))
    assert r.status_code == 200, r.text
    board = r.json()
    assert await _row_counts(town["factory"], town["wid"]) == before, "GET must not write"
    assert {"day", "week", "goods", "news"} <= set(board)
    assert board["week"] == 2 and board["day"] >= 1
    ids = [g["id"] for g in board["goods"]]
    assert set(ids) == {g.id for g in T.GOODS.values() if g.unlock_week <= 2}
    for g in board["goods"]:
        assert {"id", "name", "tier", "going", "last_close", "change_pct", "spark",
                "best_buy", "best_sell", "held", "my_stalls", "tags",
                "volume_today"} <= set(g), g
        assert isinstance(g["going"], int) and g["going"] > 0
        assert g["best_buy"] is not None and g["best_sell"] is not None
        assert g["best_buy"] < g["best_sell"]
        assert g["best_buy"] <= g["going"] <= g["best_sell"]
        assert isinstance(g["spark"], list) and len(g["spark"]) <= 14
        assert isinstance(g["tags"], list) and isinstance(g["change_pct"], (int, float))
        assert 0.4 * T.GOODS[g["id"]].anchor < g["going"] < 2.2 * T.GOODS[g["id"]].anchor
    mine = next(g for g in board["goods"] if g["id"] == good)
    assert mine["held"] == T.BALANCE["starting_endowment_qty"] - 5
    assert mine["my_stalls"] == 1
    assert mine["last_close"] is not None and mine["spark"][-1] == mine["last_close"]
    assert all({"kind", "title"} <= set(n) for n in board["news"])


async def test_market_lane_shape_and_named_classmates(town):
    client, wid = town["client"], town["world_id"]
    alice, bob = town["students"][0], town["students"][1]
    await _grant(town["factory"], alice["player_id"], bread=6)
    lane = await _lane(town, "bread")
    mine_price = lane["best_sell"] - 2
    for qty in (2, 3):     # two orders at one price show as one stall
        r = await client.post(f"/worlds/{wid}/orders", headers=hdr(alice["token"]),
                              json={"good_id": "bread", "side": "sell", "qty": qty,
                                    "price": mine_price, "ttl_days": 2})
        assert r.json()["status"] == "open"
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(bob["token"]),
                          json={"good_id": "bread", "side": "buy", "qty": 1,
                                "price": lane["best_buy"] + 1})
    assert r.json()["status"] == "open"

    before = await _row_counts(town["factory"], town["wid"])
    lane = await _lane(town, "bread", who=0)
    assert await _row_counts(town["factory"], town["wid"]) == before, "GET must not write"
    assert {"good_id", "name", "going", "last_close", "change_pct", "stalls", "buyers",
            "my_orders", "today", "rules", "recent", "history"} <= set(lane)
    assert lane["good_id"] == "bread" and lane["name"] == "Bread"
    assert set(lane["today"]) == {"volume", "high", "low", "last"}
    assert set(lane["rules"]) == {"ceiling", "floor", "tax", "subsidy"}
    assert 1 <= len(lane["stalls"]) <= 14 and 1 <= len(lane["buyers"]) <= 14
    for row in lane["stalls"] + lane["buyers"]:
        assert set(row) == {"owner", "price", "qty"}
        assert set(row["owner"]) == OWNER_KEYS
        assert row["qty"] > 0 and row["price"] > 0
        assert row["owner"]["kind"] in ("player", "townsfolk", "caravan")
        assert row["owner"]["portrait"]
    asks = [s["price"] for s in lane["stalls"]]
    bids = [b["price"] for b in lane["buyers"]]
    assert asks == sorted(asks), "stalls run cheapest first"
    assert bids == sorted(bids, reverse=True), "buyers queue keenest first"
    assert bids[0] < asks[0]
    assert {s["owner"]["kind"] for s in lane["stalls"]} == {"player", "caravan"}
    assert {b["owner"]["kind"] for b in lane["buyers"]} == {"player", "townsfolk"}
    for row in lane["stalls"] + lane["buyers"]:
        if row["owner"]["kind"] != "player":
            assert row["owner"]["id"] in T.FOLK
            assert row["owner"]["name"] == T.FOLK[row["owner"]["id"]].name
            assert row["owner"]["mine"] is False
    # Alice's two orders are one stall with her name on it, first in line
    stall = lane["stalls"][0]
    assert stall["price"] == mine_price and stall["qty"] == 5
    assert stall["owner"]["mine"] is True and stall["owner"]["id"] == alice["player_id"]
    assert stall["owner"]["name"] == alice["merchant_name"]
    assert len(lane["my_orders"]) == 2
    assert {"id", "side", "price", "remaining", "expires_day"} <= set(lane["my_orders"][0])
    # Bob sees the same stall, named, and not his; his own sign heads the queue
    theirs = await _lane(town, "bread", who=1)
    assert theirs["stalls"][0]["owner"]["name"] == alice["merchant_name"]
    assert theirs["stalls"][0]["owner"]["mine"] is False
    assert theirs["buyers"][0]["owner"]["mine"] is True
    assert theirs["buyers"][0]["owner"]["name"] == bob["merchant_name"]
    assert [o["side"] for o in theirs["my_orders"]] == ["buy"]
    # neighbouring town rungs wear different faces
    folk = [b["owner"]["name"] for b in lane["buyers"] if b["owner"]["kind"] == "townsfolk"]
    assert len(set(folk)) >= 3
    # locked and unknown goods are refused
    for bad in ("glowdye", "unobtainium"):
        r = await client.get(f"/worlds/{wid}/markets/{bad}/lane", headers=hdr(alice["token"]))
        assert r.status_code == 400

    # a deal shows on the lane's tape and in today's numbers, without names
    await _grant(town["factory"], bob["player_id"], coins=2000)
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(bob["token"]),
                          json={"good_id": "bread", "side": "buy", "qty": 2, "price": None})
    assert r.json()["filled_qty"] == 2
    lane = await _lane(town, "bread", who=2)
    assert lane["recent"] and set(lane["recent"][0]) == {"price", "qty", "secs_ago"}
    assert lane["recent"][0]["price"] == mine_price
    assert lane["today"]["last"] == mine_price and lane["today"]["volume"] >= 2
    assert lane["going"] == mine_price
    # the old anonymous views still answer
    book = (await client.get(f"/worlds/{wid}/markets/bread/book",
                             headers=hdr(bob["token"]))).json()
    assert book["bids"] and book["asks"] and book["bids"][0][0] < book["asks"][0][0]
    tape = (await client.get(f"/worlds/{wid}/markets/bread/tape",
                             headers=hdr(bob["token"]))).json()
    assert tape[0] == {"price": mine_price, "qty": 2, "day": lane["history"][-1]["day"] + 1
                       if lane["history"] else tape[0]["day"]}


async def test_orders_name_who_you_dealt_with(game):
    """POST /orders keeps its old keys and adds fills / filled_qty /
    coins_delta; the resting classmate gets an event the dawn report reads."""
    client, wid = game["client"], game["world_id"]
    alice, bob = ({**s, "merchant_name": s["merchant"]} for s in game["students"][:2])
    good = alice["aptitude"]
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(alice["token"]),
                          json={"good_id": good, "side": "sell", "qty": 10, "price": 40})
    out = r.json()
    assert {"order_id", "trades", "status", "fills", "filled_qty", "coins_delta"} <= set(out)
    assert out["status"] == "open" and out["fills"] == [] and out["filled_qty"] == 0
    assert out["coins_delta"] == 0
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(bob["token"]),
                          json={"good_id": good, "side": "buy", "qty": 4, "price": 45})
    out = r.json()
    assert out["trades"] == [{"good_id": good, "price": 40, "qty": 4}]
    assert out["filled_qty"] == 4 and out["status"] == "filled" and out["order_id"] is None
    assert out["coins_delta"] == -160
    assert len(out["fills"]) == 1
    fill = out["fills"][0]
    assert fill["price"] == 40 and fill["qty"] == 4
    assert fill["with"]["name"] == alice["merchant_name"]
    assert fill["with"]["kind"] == "player" and fill["with"]["portrait"]
    async with game["session_factory"]() as db:
        events = (await db.scalars(select(EconEvent).where(
            EconEvent.world_id == uuid.UUID(wid), EconEvent.kind == "order_filled"))).all()
        assert len(events) == 1
        e = events[0]
        assert str(e.actor_player_id) == alice["player_id"]
        assert e.payload["by"]["name"] == bob["merchant_name"]
        assert e.payload["by"]["kind"] == "player"
        assert e.payload["qty"] == 4 and e.payload["price"] == 40
        assert e.payload["remaining"] == 6 and e.payload["coins"] == 160
        assert e.payload["buyer_name"] == bob["merchant_name"]
        assert e.payload["seller_name"] == alice["merchant_name"]
        trade = (await db.scalars(select(EconEvent).where(
            EconEvent.world_id == uuid.UUID(wid), EconEvent.kind == "trade"))).one()
        assert str(trade.actor_player_id) == bob["player_id"]
        assert trade.payload["seller_name"] == alice["merchant_name"]
    # a partial fill that rests reports both halves
    await _grant(game["session_factory"], bob["player_id"], coins=1000)
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(bob["token"]),
                          json={"good_id": good, "side": "buy", "qty": 8, "price": 40})
    out = r.json()
    assert out["status"] == "open" and out["filled_qty"] == 6 and out["order_id"]
    assert out["coins_delta"] == -8 * 40      # 6 bought, 2 escrowed


async def test_nobody_deals_with_themselves(game):
    """An order that would cross your own resting order is refused (it could
    only rest ACROSS your stall and leave the lane crossed for everyone)."""
    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]
    good = alice["aptitude"]
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(alice["token"]),
                          json={"good_id": good, "side": "sell", "qty": 5, "price": 40})
    assert r.json()["status"] == "open"
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(alice["token"]),
                          json={"good_id": good, "side": "buy", "qty": 1, "price": 40})
    assert r.status_code == 400 and "yourself" in r.json()["detail"]
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(alice["token"]),
                          json={"good_id": good, "side": "buy", "qty": 1, "price": 39})
    assert r.status_code == 200 and r.json()["status"] == "open"
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(alice["token"]),
                          json={"good_id": good, "side": "sell", "qty": 1, "price": 39})
    assert r.status_code == 400 and "yourself" in r.json()["detail"]
    state = (await client.get(f"/worlds/{wid}/state", headers=hdr(alice["token"]))).json()
    assert state["player"]["coins"] == 200 - 39, "a refused order escrows nothing"
    assert state["inventory"][good] == T.BALANCE["starting_endowment_qty"] - 5


# -- meals ------------------------------------------------------------------------------

async def test_meals_restore_effort_twice_a_day(town):
    client, wid, factory = town["client"], town["world_id"], town["factory"]
    alice, prof = town["students"][0], town["prof"]
    url = f"/worlds/{wid}/meal"
    r = await client.post(url, headers=hdr(alice["token"]), json={"good_id": "bread"})
    assert r.status_code == 400, "no bread in the pack"
    await _grant(factory, alice["player_id"], effort=10, bread=2, fish=3)
    r = await client.post(url, headers=hdr(alice["token"]), json={"good_id": "grain"})
    assert r.status_code == 400
    status = (await client.get(url, headers=hdr(alice["token"]))).json()
    assert status["meals_left"] == 2 and status["held"] == {"bread": 2, "fish": 3}
    assert status["effort_per_meal"] == 5

    r = await client.post(url, headers=hdr(alice["token"]), json={"good_id": "bread"})
    assert r.status_code == 200, r.text
    assert r.json() == {"good_id": "bread", "effort_gained": 5, "effort": 15,
                        "meals_today": 1, "meals_left": 1}
    r = await client.post(url, headers=hdr(alice["token"]), json={"good_id": "fish"})
    assert r.json()["effort"] == 20 and r.json()["meals_left"] == 0
    r = await client.post(url, headers=hdr(alice["token"]), json={"good_id": "fish"})
    assert r.status_code == 400 and "tomorrow" in r.json()["detail"]
    state = (await client.get(f"/worlds/{wid}/state", headers=hdr(alice["token"]))).json()
    assert state["inventory"]["bread"] == 1 and state["inventory"]["fish"] == 2
    async with factory() as db:
        meals = (await db.scalars(select(EconEvent).where(
            EconEvent.world_id == town["wid"], EconEvent.kind == "meal"))).all()
        assert [(m.payload["good"], m.payload["effort"]) for m in meals] == [
            ("bread", 5), ("fish", 5)]
        assert all(str(m.actor_player_id) == alice["player_id"] for m in meals)

    # a new day, a new appetite; the gain is clamped to the cap
    r = await client.post(f"/worlds/{wid}/instructor/close-day", headers=hdr(prof["token"]))
    assert r.status_code == 200, r.text
    cap = T.BALANCE["effort_cap"]
    await _grant(factory, alice["player_id"], effort=cap - 2)
    r = await client.post(url, headers=hdr(alice["token"]), json={"good_id": "fish"})
    assert r.json()["effort_gained"] == 2 and r.json()["effort"] == cap
    r = await client.post(url, headers=hdr(alice["token"]), json={"good_id": "fish"})
    assert r.status_code == 400, "full: the meal is not wasted"
    state = (await client.get(f"/worlds/{wid}/state", headers=hdr(alice["token"]))).json()
    assert state["inventory"]["fish"] == 1


# -- the catalog ------------------------------------------------------------------------

async def test_catalog_serves_the_game_definition(town):
    client, wid = town["client"], town["world_id"]
    r = await client.get(f"/worlds/{wid}/catalog", headers=hdr(town["students"][0]["token"]))
    assert r.status_code == 200, r.text
    cat = r.json()
    assert cat["template"] == T.TEMPLATE_VERSION and cat["week"] == 2
    goods = {g["id"]: g for g in cat["goods"]}
    assert set(goods) == set(T.GOODS)
    assert goods["bread"]["meal"] and goods["fish"]["meal"] and not goods["grain"]["meal"]
    assert goods["grain"]["gatherable"] and goods["grain"]["anchor"] == T.GOODS["grain"].anchor
    assert goods["bread"]["unlocked"] and not goods["tools"]["unlocked"]
    assert goods["glowdye"]["license_required"]
    recipes = {r["output"]: r for r in cat["recipes"]}
    assert set(recipes) == set(T.RECIPES)
    for out, rec in T.RECIPES.items():
        assert recipes[out]["inputs"] == rec.inputs
        assert recipes[out]["effort"] == rec.effort
        assert recipes[out]["unlock_week"] == rec.unlock_week
    assert recipes["flour"]["unlocked"] and not recipes["iron"]["unlocked"]
    works = {f["id"]: f for f in cat["facilities"]}
    assert set(works) == set(T.FACILITIES)
    for fid, fdef in T.FACILITIES.items():
        tiers = works[fid]["tiers"]
        assert [t["build_cost"] for t in tiers] == list(fdef.build_cost)
        assert [t["output_per_day"] for t in tiers] == list(fdef.output_per_day)
        assert [t["upkeep"] for t in tiers] == list(fdef.upkeep)
        assert works[fid]["output"] == fdef.output
        assert works[fid]["unlock_week"] == fdef.unlock_week
        assert tiers[0]["output_by_workers"][0] == fdef.output_per_day[0]
        assert tiers[0]["output_by_workers"] == sorted(tiers[0]["output_by_workers"])
    assert works["bakery"]["inputs"] == {"flour": 1} and works["farm"]["inputs"] == {}
    bal = cat["balance"]
    for key in ("starting_coins", "effort_per_day", "effort_cap", "aptitude_multiplier",
                "meal_effort", "meals_per_day", "meal_goods", "fishing_effort_cost",
                "order_max_ttl_days", "pulse_min_seconds", "max_workers",
                "worker_wage_per_day", "scrubber_cost", "days_per_week"):
        assert key in bal, key
    assert bal["meal_effort"] == 5 and bal["meals_per_day"] == 2
    assert cat["faces"]["folk:baker"]["portrait"] == "folk/baker"
    assert cat["faces"]["caravan:tam"]["kind"] == "caravan"
    assert set(cat["aptitude_goods"]) == {"grain", "wood", "wool"}


def test_every_persona_has_art_and_every_good_has_faces():
    import pathlib

    assets = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "public" / "assets"
    for p in T.FOLK.values():
        assert p.kind in ("townsfolk", "caravan")
        if assets.exists():
            assert any((assets / f"{p.portrait}.{ext}").exists() for ext in ("webp", "png")), \
                f"no art for {p.id} at {p.portrait}"
    for good in T.GOODS:
        assert len(T.GOOD_BUYERS[good]) >= 3 and len(T.GOOD_SELLERS[good]) >= 3
        assert all(T.FOLK[i].kind == "townsfolk" for i in T.GOOD_BUYERS[good])
        assert all(T.FOLK[i].kind == "caravan" for i in T.GOOD_SELLERS[good])


# -- production fixes and the gather roll ------------------------------------------------

async def test_idle_works_keep_their_inputs_and_say_why(town):
    """v1 consumed a works' inputs and THEN found the owner could not pay the
    upkeep: the goods vanished. Now nothing is touched and an event says why."""
    factory, wid = town["factory"], town["wid"]
    alice = town["students"][0]
    await _grant(factory, alice["player_id"], coins=1000)
    async with factory() as db:
        async with db.begin():
            world = await db.get(World, wid)
            player = await db.get(Player, uuid.UUID(alice["player_id"]))
            fac = await prod_svc.build_facility(db, world, player, "mill")
            fac_id = fac.id
            grain = (await get_inventory(db, wid, player.id, "grain")).qty
            if grain < 8:
                await adjust_goods(db, wid, player, "grain", 8 - grain)
            grain = (await get_inventory(db, wid, player.id, "grain")).qty
            adjust_coins(player, -(player.coins - 10))     # cannot cover the upkeep
            out = await prod_svc.run_daily_production(db, world)
            assert out["idle"] == 1 and out["produced"] == {}
            assert (await get_inventory(db, wid, player.id, "grain")).qty == grain
            assert (await get_inventory(db, wid, player.id, "flour")).qty == 0
            assert player.coins == 10
            # paid up but with the granary empty: idle again, a different reason
            adjust_coins(player, 500)
            await adjust_goods(db, wid, player, "grain", -grain)
            out = await prod_svc.run_daily_production(db, world)
            assert out["idle"] == 1 and player.coins == 510
            # with a little grain it runs short and says what it was short of
            await adjust_goods(db, wid, player, "grain", 4)
            out = await prod_svc.run_daily_production(db, world)
            assert out["produced"] == {"flour": 2}
            assert player.coins == 510 - T.FACILITIES["mill"].upkeep[0]
            events = (await db.scalars(select(EconEvent).where(
                EconEvent.world_id == wid,
                EconEvent.kind.in_([prod_svc.IDLE_EVENT_KIND, "production"]))
                .order_by(EconEvent.id))).all()
            assert [e.kind for e in events] == ["facility_idle", "facility_idle", "production"]
            assert all(e.actor_player_id == player.id for e in events)
            no_coins, no_inputs, ran = (e.payload for e in events)
            assert no_coins["reason"] == "no_coins" and no_coins["kind"] == "mill"
            assert no_coins["need"] == T.FACILITIES["mill"].upkeep[0] and no_coins["have"] == 10
            assert no_coins["facility"] == str(fac_id)
            assert no_inputs["reason"] == "no_inputs" and no_inputs["missing"] == "grain"
            assert ran["qty"] == 2 and ran["short_of"] == "grain" and ran["planned"] == 4
            assert (await db.get(Facility, fac_id)).active


async def test_gather_rolls_are_optional_seeded_and_fair(town):
    client, wid, factory = town["client"], town["world_id"], town["factory"]
    alice = town["students"][0]
    good = alice["aptitude"]
    mult = T.BALANCE["aptitude_multiplier"]
    # the old contract, untouched
    r = await client.post(f"/worlds/{wid}/gather", headers=hdr(alice["token"]),
                          json={"good_id": good, "effort": 4})
    out = r.json()
    assert out["gathered"] == 4 * mult and out["good_id"] == good
    assert out["effort_left"] == T.BALANCE["effort_per_day"] * 2 - 4 or out["effort_left"] >= 0
    # the rolled path: one entry per unit of effort, adding up to the haul
    r = await client.post(f"/worlds/{wid}/gather", headers=hdr(alice["token"]),
                          json={"good_id": good, "effort": 6, "roll": True})
    out = r.json()
    assert r.status_code == 200, r.text
    assert len(out["rolls"]) == 6 and sum(out["rolls"]) == out["gathered"]
    assert all(roll in (mult, mult * T.BALANCE["gather_bumper_mult"]) for roll in out["rolls"])
    assert out["bumpers"] == sum(1 for roll in out["rolls"] if roll > mult)
    # expected yield moves little: over many swings the roll pays 4-13% more
    total, plain = 0, 0
    async with factory() as db:
        async with db.begin():
            world = await db.get(World, town["wid"])
            player = await db.get(Player, uuid.UUID(alice["player_id"]))
            for i in range(150):
                player.effort = 10
                got = await prod_svc.gather(db, world, player, good, 10, roll=True)
                assert sum(got.rolls) == int(got) and len(got.rolls) == 10
                total += int(got)
                plain += 10 * mult
    assert 1.03 < total / plain < 1.14, total / plain
