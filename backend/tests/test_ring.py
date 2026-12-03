"""The Auction Ring: carts (stage 4, section B).

The Ring's clock is the server's; these tests own it (`clock`), so every
step, late poll and last call is exact.
"""
import json
import random
import uuid

import pytest
from sqlalchemy import func, select

from app import template as T
from app.models import DbOrder, DbTrade, EconEvent, Inventory, NPCSchedule, Player, RingCart
from app.services import renown as renown_svc
from app.services import ring as ring_svc
from app.services import stats as stats_svc
from tests.conftest import hdr, join, make_world, register

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


class Clock:
    def __init__(self):
        self.ms = 1_800_000_000_000

    def __call__(self) -> int:
        return self.ms

    def add(self, ms: int) -> None:
        self.ms += int(ms)


@pytest.fixture
def clock(monkeypatch):
    c = Clock()
    monkeypatch.setattr(ring_svc, "now_ms", c)
    return c


@pytest.fixture
def four_units(monkeypatch):
    """Pin the one dealt number these stories depend on."""
    monkeypatch.setattr(ring_svc, "units_for", lambda rng, kind, going: 4)


@pytest.fixture(autouse=True)
def lane_only(monkeypatch):
    """These are the stage-4 stories: a cart of a known size walking through a
    lane whose every order the test placed. Stage 5 also sizes a cart to its
    ringer and deals townsfolk rivals with hidden prices; both are dealt
    numbers like the units above, pinned off here and tested on their own in
    test_stage5.py."""
    monkeypatch.setattr(ring_svc, "stake_for", lambda *a, **k: None)
    monkeypatch.setattr(ring_svc, "deal_rivals", lambda *a, **k: [])


# -- helpers ----------------------------------------------------------------------------

def url(game, tail=""):
    return f"/worlds/{game['world_id']}/ring{tail}"


async def bell(game, who, kind="buy", good="grain", expect=200):
    body = {"kind": kind}
    if good:
        body["good_id"] = good
    r = await game["client"].post(url(game, "/carts"), headers=hdr(who["token"]), json=body)
    assert r.status_code == expect, r.text
    return r.json()


async def tick(game, who, cart_id):
    r = await game["client"].post(url(game, f"/carts/{cart_id}/tick"), headers=hdr(who["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def deal(game, who, cart_id, verb, price, qty=1, expect=200):
    r = await game["client"].post(url(game, f"/carts/{cart_id}/{verb}"),
                                  headers=hdr(who["token"]), json={"qty": qty, "price": price})
    assert r.status_code == expect, r.text
    return r.json()


async def order(game, who, good, side, qty, price):
    r = await game["client"].post(f"/worlds/{game['world_id']}/orders", headers=hdr(who["token"]),
                                  json={"good_id": good, "side": side, "qty": qty, "price": price})
    assert r.status_code == 200, r.text
    return r.json()


async def grant(game, who, **what):
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/grant",
                                  headers=hdr(who["token"]), json=what)
    assert r.status_code == 200, r.text


async def state(game, who):
    r = await game["client"].get(f"/worlds/{game['world_id']}/state", headers=hdr(who["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def row(game, cart_id) -> RingCart:
    async with game["session_factory"]() as db:
        return await db.get(RingCart, uuid.UUID(cart_id))


async def player_row(game, who) -> Player:
    async with game["session_factory"]() as db:
        return await db.get(Player, uuid.UUID(who["player_id"]))


async def holding(game, who, good) -> int:
    async with game["session_factory"]() as db:
        return int(await db.scalar(select(Inventory.qty).where(
            Inventory.player_id == uuid.UUID(who["player_id"]),
            Inventory.good_id == good)) or 0)


async def events(game, kind, actor=None) -> list[EconEvent]:
    async with game["session_factory"]() as db:
        q = select(EconEvent).where(EconEvent.world_id == uuid.UUID(game["world_id"]),
                                    EconEvent.kind == kind)
        if actor is not None:
            q = q.where(EconEvent.actor_player_id == uuid.UUID(actor["player_id"]))
        return list((await db.scalars(q.order_by(EconEvent.id))).all())


def keys_deep(obj) -> set[str]:
    out: set[str] = set()
    if isinstance(obj, dict):
        for k, v in obj.items():
            out.add(k)
            out |= keys_deep(v)
    elif isinstance(obj, list):
        for v in obj:
            out |= keys_deep(v)
    return out


def step_of(cart: RingCart, price: int) -> int:
    """The first step at which the cart's price reaches `price`."""
    for k in range(cart.n_steps + 1):
        p = ring_svc.price_at(cart, k)
        if (p <= price) if cart.kind == "buy" else (p >= price):
            return k
    raise AssertionError("the cart never gets there")


@pytest.fixture
async def rich(game):
    """The quiet world, with purses and packs deep enough to play."""
    for s in game["students"]:
        await grant(game, s, coins=5000, goods={"grain": 20, "bread": 10})
    return game


@pytest.fixture
async def live(client, session_factory):
    """A world whose town is trading (ladders on the book), week 2."""
    prof = await register(client, name="Prof. Vickrey")
    world = await make_world(client, prof["token"])
    students = []
    for i in range(2):
        s = await register(client, name=f"Ringer {i}")
        students.append({**s, **(await join(client, s["token"], world["join_code"]))})
    r = await client.post(f"/worlds/{world['world_id']}/instructor/advance-week",
                          headers=hdr(prof["token"]))
    assert r.status_code == 200
    game = {"client": client, "instructor": prof, "world": world, "students": students,
            "world_id": world["world_id"], "session_factory": session_factory}
    for s in students:
        await grant(game, s, coins=5000, goods={"grain": 20, "bread": 10})
    return game


# -- dealing ----------------------------------------------------------------------------

async def test_a_bell_deals_a_cart_and_hides_what_must_stay_hidden(rich, clock):
    game, ann = rich, rich["students"][0]
    front = (await game["client"].get(url(game), headers=hdr(ann["token"]))).json()
    assert front["bells"] == {"per_day": 3, "used": 0, "left": 3, "more": front["bells"]["more"]}
    assert front["bells"]["more"]["rank"] == "Trader" and front["cart"] is None
    assert any(o["good_id"] == "grain" for o in front["offers"]["sell"])

    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    assert cart["kind"] == "buy" and cart["good_id"] == "grain" and cart["bell"] == 1
    assert cart["status"] == "open" and cart["phase"] == "run"
    assert cart["host"]["kind"] == "caravan" and cart["host"]["id"] in T.GOOD_SELLERS["grain"]
    assert 2 <= cart["units"] <= ring_svc.MAX_UNITS and cart["left"] == cart["units"]
    clk = cart["clock"]
    assert cart["price"] == clk["open"] == c.open_price and clk["k"] == 0 and clk["dir"] == -1
    assert clk["open"] > cart["going"] > c.limit_price >= clk["end"]
    assert ring_svc.STEP_MS_MIN <= clk["step_ms"] <= ring_svc.STEP_MS_MAX
    # stage 5: the walk to the hidden limit takes 15 to 25 seconds (it was about
    # seven for a shallow limit), and then last call
    assert ring_svc.WALK_MS_MIN <= c.n_steps * c.step_ms <= ring_svc.WALK_MS_MAX + c.step_ms
    # nothing hidden leaves the server while the cart is open
    assert not {"limit", "limit_price", "n_steps", "seed"} & keys_deep(cart)
    assert cart["reveal"] is None
    assert (await state(game, ann))["badges"]["ring"] == 2
    assert (await state(game, ann))["badges"]["ring_cart_open"] is True
    (ev,) = await events(game, "ring_bell", ann)
    assert ev.payload["good"] == "grain" and ev.payload["bell"] == 1


async def test_the_deal_is_a_function_of_secret_player_day_and_bell(rich, clock):
    game, ann, ben = rich, rich["students"][0], rich["students"][1]
    first = await bell(game, ann, "buy", "grain")
    a = await row(game, first["id"])
    dealt = lambda c: (c.host, c.units, c.open_price, c.limit_price, c.end_price,  # noqa: E731
                       c.step, c.step_ms, c.n_steps, c.seed)
    # Wind the bell back (delete the row) and ring again: the same cart.
    async with game["session_factory"]() as db:
        async with db.begin():
            await db.delete(await db.get(RingCart, a.id))
    again = await row(game, (await bell(game, ann, "buy", "grain"))["id"])
    assert dealt(again) == dealt(a)
    # Another player, and the same player's next bell, are dealt from other seeds.
    other = await row(game, (await bell(game, ben, "buy", "grain"))["id"])
    assert other.seed != a.seed
    clock.add(60_000)
    await tick(game, ann, str(again.id))
    second = await row(game, (await bell(game, ann, "buy", "grain"))["id"])
    assert second.ordinal == 2 and second.seed != a.seed
    # The seed is a digest: the world's secret is not in it, and no id is enough.
    async with game["session_factory"]() as db:
        from app.models import World
        world = await db.get(World, uuid.UUID(game["world_id"]))
        secret = (world.config or {}).get("rng_seed")
    assert secret and secret not in a.seed
    assert a.seed == ring_svc.cart_seed(world, await player_row(game, ann), 1)


def test_every_dealt_schedule_stays_inside_the_band_and_the_law():
    for i in range(400):
        rng = random.Random(i)
        going = rng.choice([3, 9, 20, 44, 150, 480, 2200])
        band = (max(1, round(going * 0.3)), round(going * 2.5))
        rules = {"ceiling": None, "floor": None}
        if i % 5 == 1:
            rules["ceiling"] = round(going * 1.1)
        if i % 5 == 2:
            rules["floor"] = round(going * 0.95)
        for kind in ("buy", "sell"):
            s = ring_svc.deal_schedule(random.Random(f"s{i}"), kind, going, band, rules)
            if s is None:
                continue
            lo = max(band[0], rules["floor"] or 0)
            hi = min(band[1], rules["ceiling"] or 10**9)
            assert all(isinstance(s[k], int) for k in s)
            assert all(lo <= s[k] <= hi for k in ("open", "limit", "end")), (kind, going, s)
            if kind == "buy":      # falls: open above the limit, the limit at or above the end
                assert s["open"] > s["limit"] >= s["end"]
                assert s["limit"] <= going
            else:                  # climbs
                assert s["open"] < s["limit"] <= s["end"]
                assert s["limit"] >= going
            assert s["step"] >= 1 and s["n_steps"] >= 1
            walk = s["n_steps"] * s["step_ms"]
            assert ring_svc.STEP_MS_MIN <= s["step_ms"] <= ring_svc.STEP_MS_MAX
            # long enough to read a tell and decide, never a minute of waiting
            assert walk <= ring_svc.WALK_MS_MAX + s["step_ms"], (kind, going, s)
            if s["n_steps"] * ring_svc.STEP_MS_MAX >= ring_svc.WALK_MS_MIN:
                assert walk >= ring_svc.WALK_MS_MIN - s["step_ms"], (kind, going, s)
    # a ceiling under the going price leaves a falling cart nowhere to start
    assert ring_svc.deal_schedule(random.Random(1), "buy", 100, (30, 250),
                                  {"ceiling": 80, "floor": 79}) is None


# -- the clock --------------------------------------------------------------------------

async def test_the_price_walks_on_the_servers_clock_to_last_call_and_away(rich, clock):
    game, ann = rich, rich["students"][0]
    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    clock.add(c.step_ms * 3 + 5)
    v = await tick(game, ann, cart["id"])
    assert v["clock"]["k"] == 3 and v["price"] == c.open_price - 3 * c.step
    assert v["phase"] == "run" and v["clock"]["next_step_in_ms"] == c.step_ms - 5
    # one step short of the limit, the host shows it
    clock.ms = c.started_ms + (c.n_steps - 1) * c.step_ms
    v = await tick(game, ann, cart["id"])
    assert v["phase"] == "run" and v["host_tell"] == "near_limit"
    clock.ms = c.started_ms + c.n_steps * c.step_ms
    v = await tick(game, ann, cart["id"])
    assert v["phase"] == "last" and v["price"] == c.limit_price and v["host_tell"] == "last_call"
    assert v["clock"]["last_call_left_ms"] == c.last_call_ms
    # far past the dial, the price never passes the limit
    clock.add(c.last_call_ms - 1)
    assert (await tick(game, ann, cart["id"]))["price"] == c.limit_price
    clock.add(1)
    v = await tick(game, ann, cart["id"])
    assert v["status"] == "done" and v["phase"] == "done" and v["price"] is None
    assert v["reveal"]["reason"] == "left" and v["reveal"]["verdict"] == "nobody"
    assert v["reveal"]["limit"] == c.limit_price and v["reveal"]["unsold"] == c.units
    assert v["reveal"]["stars"] == 0 and v["takers"] == []
    (done,) = await events(game, "ring_done", ann)
    assert done.payload["reason"] == "left" and done.payload["mine_qty"] == 0


async def test_a_get_never_writes_and_says_how_far_behind_the_lane_is(rich, clock):
    game, ann, ben = rich, rich["students"][0], rich["students"][1]
    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    await order(game, ben, "grain", "buy", 1, c.open_price - c.step)   # a wanted sign
    ben_had = await holding(game, ben, "grain")
    clock.add(4 * c.step_ms)
    for _ in range(2):
        r = await game["client"].get(url(game, f"/carts/{cart['id']}"), headers=hdr(ann["token"]))
        v = r.json()
        assert r.status_code == 200 and v["clock"]["behind"] == 4 and v["takers"] == []
        assert v["price"] == c.open_price - 4 * c.step and v["left"] == c.units
    after = await row(game, cart["id"])
    assert after.step_done == 0 and after.takers == [] and after.left == c.units
    assert await holding(game, ben, "grain") == ben_had     # nothing has changed hands yet
    clock.ms = c.started_ms + 60_000
    v = (await game["client"].get(url(game, f"/carts/{cart['id']}"),
                                  headers=hdr(ann["token"]))).json()
    assert v["phase"] == "settling" and v["status"] == "open" and v["rivals"] == []
    assert (await game["client"].get(url(game), headers=hdr(ann["token"]))).json()["cart"]["phase"] == "settling"
    assert (await row(game, cart["id"])).status == "open"
    v = await tick(game, ann, cart["id"])                    # the POST settles it
    assert v["status"] == "done" and v["takers"][0]["step"] == 1
    assert await holding(game, ben, "grain") == ben_had + 1


# -- rivals: real resting orders, filled through the lane ---------------------------------

async def test_a_late_poll_sees_every_fill_at_its_own_step_in_order(rich, clock, four_units):
    game = rich
    ann, ben, cy = game["students"]
    cart = await bell(game, ann, "buy", "bread")
    c = await row(game, cart["id"])
    # Wanted signs from two classmates, on the cart's way down.
    hi, lo = c.open_price - 2 * c.step, c.open_price - 5 * c.step
    assert lo > c.limit_price
    ben_before, cy_before = (await player_row(game, ben)).coins, (await player_row(game, cy)).coins
    await order(game, cy, "bread", "buy", 1, lo)
    await order(game, ben, "bread", "buy", 1, hi)
    # While the cart runs the lineup shows faces and tells, never a price.
    v = await tick(game, ann, cart["id"])
    assert [r["who"]["name"] for r in v["rivals"]] == [ben["merchant"], cy["merchant"]]
    for r in v["rivals"]:
        assert set(r) == {"key", "who", "wants", "tell", "say"}
        assert set(r["who"]) == {"name", "kind", "portrait"} and r["who"]["kind"] == "player"
    assert not {"price", "line", "limit", "order", "order_id"} & keys_deep(v["rivals"])
    # The ringer walks away. Nobody polls until long after the cart has rolled on.
    clock.add(120_000)
    v = await tick(game, ann, cart["id"])
    assert v["status"] == "done"
    assert [(t["step"], t["price"], t["qty"], t["who"]["name"], t["mine"]) for t in v["takers"]] == [
        (2, hi, 1, ben["merchant"], False),
        (5, lo, 1, cy["merchant"], False)]
    assert [t["t_ms"] for t in v["takers"]] == [2 * c.step_ms, 5 * c.step_ms]
    assert v["left"] == 2 and v["reveal"]["reason"] == "left"
    assert v["reveal"]["verdict"] == "rival" and v["reveal"]["limit"] == c.limit_price
    # Ordinary trades, settled from the escrow the signs already held.
    assert await holding(game, ben, "bread") == 11 and await holding(game, cy, "bread") == 11
    assert (await player_row(game, ben)).coins == ben_before - hi
    assert (await player_row(game, cy)).coins == cy_before - lo
    async with game["session_factory"]() as db:
        trades = (await db.scalars(select(DbTrade).where(
            DbTrade.world_id == uuid.UUID(game["world_id"]), DbTrade.good_id == "bread")
            .order_by(DbTrade.seq))).all()
        caravans = await db.scalar(select(Player).where(
            Player.world_id == uuid.UUID(game["world_id"]), Player.merchant_name == "The Caravans"))
        assert [(t.price, t.qty, t.seller_player_id) for t in trades] == [
            (hi, 1, caravans.id), (lo, 1, caravans.id)]
        assert not (await db.scalars(select(DbOrder).where(
            DbOrder.player_id == caravans.id, DbOrder.status == "open"))).all()
    # The same named order_filled event any fill writes, signed by the cart's host.
    (filled,) = await events(game, "order_filled", ben)
    assert filled.payload["side"] == "buy" and filled.payload["price"] == hi
    assert filled.payload["by"]["name"] == cart["host"]["name"]
    assert filled.payload["by"]["via"] == "ring" and filled.payload["coins"] == -hi
    assert filled.payload["seller_name"] == cart["host"]["name"]
    assert filled.payload["buyer_name"] == ben["merchant"]


async def test_stepwise_polling_and_one_late_poll_tell_the_same_story(rich, clock):
    """Two carts with the same schedule against the same signs: one polled at
    every step, one polled once at the end."""
    game = rich
    ann, ben, cy = game["students"]

    async def run(ringer, signer, polls: bool):
        cart = await bell(game, ringer, "buy", "grain")
        c = await row(game, cart["id"])
        for k, qty in ((1, 1), (3, 2)):
            await order(game, signer, "grain", "buy", qty, c.open_price - k * c.step)
        if polls:
            for _ in range(c.n_steps + 8):
                clock.add(c.step_ms)
                v = await tick(game, ringer, cart["id"])
        else:
            clock.add((c.n_steps + 8) * c.step_ms)
            v = await tick(game, ringer, cart["id"])
        assert v["status"] == "done"
        return [(t["step"], t["t_ms"] // c.step_ms, c.open_price - t["price"], t["qty"])
                for t in v["takers"]], c.units

    stepwise, units = await run(ann, cy, True)
    late, units2 = await run(ben, cy, False)
    want = [(1, 1, 1 * (await row(game, (await game["client"].get(url(game), headers=hdr(ann["token"]))).json()["recent"][0]["id"])).step, 1)]
    assert stepwise[0] == want[0]
    # same steps, same distance below the open, same order (units differ by the deal)
    assert [s[:3] for s in stepwise][:min(units, units2, 3) - 1] == \
           [s[:3] for s in late][:min(units, units2, 3) - 1]
    assert [s[0] for s in stepwise] == sorted(s[0] for s in stepwise)
    assert [s[0] for s in late] == sorted(s[0] for s in late)


async def test_tells_warm_up_as_the_price_nears_and_never_carry_a_number(rich, clock, four_units):
    game, ann, ben = rich, rich["students"][0], rich["students"][1]
    cart = await bell(game, ann, "buy", "bread")
    c = await row(game, cart["id"])
    line = c.limit_price + c.step            # jumps one step before the limit
    await order(game, ben, "bread", "buy", 1, line)
    seen = []
    for k in range(step_of(c, line)):
        clock.ms = c.started_ms + k * c.step_ms
        v = await tick(game, ann, cart["id"])
        (r,) = v["rivals"]
        seen.append(r["tell"])
        assert (r["say"] is None) == (r["tell"] == 0)
        if r["say"]:
            assert not any(ch.isdigit() for ch in r["say"])
            assert r["say"] in ring_svc.SAY_EYE + ring_svc.SAY_HOT
        dumped = json.dumps(v["rivals"])
        assert str(line) not in dumped
    assert seen == sorted(seen) and seen[0] == 0 and seen[-1] == 2 and 1 in seen
    # the same face says the same thing on every poll
    again = await tick(game, ann, cart["id"])
    assert again["rivals"][0]["key"] == v["rivals"][0]["key"]
    assert again["rivals"][0]["say"] == v["rivals"][0]["say"]
    clock.ms = c.started_ms + step_of(c, line) * c.step_ms
    v = await tick(game, ann, cart["id"])
    assert v["takers"][0]["price"] == line and v["rivals"] == []


async def test_the_ringer_cannot_deal_with_their_own_sign_or_plant_a_rival(rich, clock):
    game, ann = rich, rich["students"][0]
    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    mine = await order(game, ann, "grain", "buy", 2, c.open_price - c.step)
    coins, had = (await player_row(game, ann)).coins, await holding(game, ann, "grain")
    clock.add(3 * c.step_ms)
    v = await tick(game, ann, cart["id"])
    assert v["takers"] == [] and v["rivals"] == [] and v["left"] == c.units
    clock.add(120_000)
    v = await tick(game, ann, cart["id"])
    assert v["status"] == "done" and v["takers"] == [] and v["reveal"]["next_rival"] is None
    assert v["reveal"]["stars"] == 0
    async with game["session_factory"]() as db:
        o = await db.get(DbOrder, uuid.UUID(mine["order_id"]))
        assert o.status == "open" and o.remaining == 2
    assert (await player_row(game, ann)).coins == coins and await holding(game, ann, "grain") == had


# -- the grab ---------------------------------------------------------------------------

async def test_grab_at_the_servers_price_and_refuse_a_stale_one(rich, clock):
    game, ann = rich, rich["students"][0]
    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    clock.add(4 * c.step_ms)
    now_price = c.open_price - 4 * c.step
    coins, had = (await player_row(game, ann)).coins, await holding(game, ann, "grain")
    # The screen is AHEAD of the server (it shows a cheaper price than is true): refused.
    out = await deal(game, ann, cart["id"], "grab", now_price - c.step)
    assert out["ok"] is False and out["reason"] == "stale_price" and out["price"] == now_price
    assert out["cart"]["price"] == now_price and out["cart"]["left"] == c.units
    assert (await player_row(game, ann)).coins == coins and await holding(game, ann, "grain") == had
    assert not await events(game, "ring_deal", ann)
    # The screen is BEHIND (shows a dearer price): the deal goes through at the server's price.
    out = await deal(game, ann, cart["id"], "grab", c.open_price, qty=2)
    assert out["ok"] is True and out["price"] == now_price and out["asked"] == c.open_price
    assert out["qty"] == 2 and out["coins_delta"] == -2 * now_price
    assert (await player_row(game, ann)).coins == coins - 2 * now_price
    assert await holding(game, ann, "grain") == had + 2
    assert out["cart"]["left"] == c.units - 2 and out["cart"]["mine"] == {"qty": 2, "coins": 2 * now_price}
    assert out["cart"]["takers"][-1] == {
        "step": 4, "t_ms": 4 * c.step_ms, "price": now_price, "qty": 2,
        "who": {"name": ann["merchant"], "kind": "player",
                "portrait": out["cart"]["takers"][-1]["who"]["portrait"]}, "mine": True,
        "market": None, "saved": None}        # the quiet lane has no stall to compare with
    assert out["saved"] is None and out["cart"]["market"] == {"best": None, "units": 0, "total": 0}
    # an ordinary trade: the tape, the events, participation
    async with game["session_factory"]() as db:
        (t,) = (await db.scalars(select(DbTrade).where(
            DbTrade.world_id == uuid.UUID(game["world_id"])))).all()
        assert (t.price, t.qty, t.buyer_player_id) == (now_price, 2, uuid.UUID(ann["player_id"]))
        assert not (await db.scalars(select(DbOrder).where(DbOrder.status == "open"))).all()
    (trade,) = await events(game, "trade", ann)
    assert trade.payload["seller_name"] == cart["host"]["name"] and trade.payload["qty"] == 2
    (ev,) = await events(game, "ring_deal", ann)
    assert ev.payload["price"] == now_price and ev.payload["coins"] == -2 * now_price
    assert "ring_deal" in stats_svc.PARTICIPATION_KINDS
    # wrong verb, somebody else's cart, a cart that never was
    await deal(game, ann, cart["id"], "sell", 1, expect=400)
    await deal(game, game["students"][1], cart["id"], "grab", 10**6, expect=400)
    await deal(game, ann, str(uuid.uuid4()), "grab", 10**6, expect=400)
    await deal(game, ann, "not-a-cart", "grab", 10**6, expect=400)


async def test_grabbing_the_lot_ends_the_cart_and_scores_nerve(rich, clock, four_units):
    game = rich
    ann, ben, cy = game["students"]
    # Early: the ringer jumps at the opening price. One star.
    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    await order(game, cy, "grain", "buy", 1, c.limit_price)
    out = await deal(game, ann, cart["id"], "grab", c.open_price, qty=99)   # more than there is
    assert out["ok"] and out["qty"] == c.units
    v = out["cart"]
    assert v["status"] == "done" and v["reveal"]["reason"] == "sold_out"
    assert v["reveal"]["verdict"] == "early" and v["reveal"]["stars"] == 1
    assert v["reveal"]["renown"] == ring_svc.RENOWN_FOR_STARS[1]
    # the reveal names who would have been next, and where
    assert v["reveal"]["next_rival"] == {"who": v["reveal"]["next_rival"]["who"], "price": c.limit_price}
    assert v["reveal"]["next_rival"]["who"]["name"] == cy["merchant"]
    assert v["reveal"]["ref"]["kind"] == "rival" and v["reveal"]["could_have"] == c.limit_price + 1
    assert v["reveal"]["margin"] == c.open_price - c.limit_price
    assert (await player_row(game, ann)).renown == ring_svc.RENOWN_FOR_STARS[1]
    # a finished cart refuses politely and says why
    out = await deal(game, ann, cart["id"], "grab", c.open_price)
    assert out == {"ok": False, "reason": "gone", "price": None, "cart": out["cart"]}

    # Nerve: ben waits until one step above cy's sign. Three stars.
    cart = await bell(game, ben, "buy", "grain")
    c = await row(game, cart["id"])
    line = c.limit_price + 2 * c.step
    await order(game, cy, "grain", "buy", 1, line)
    k = step_of(c, line) - 1
    clock.ms = c.started_ms + k * c.step_ms
    out = await deal(game, ben, cart["id"], "grab", ring_svc.price_at(c, k), qty=1)
    assert out["ok"] and out["cart"]["status"] == "open"
    clock.add(120_000)
    v = await tick(game, ben, cart["id"])
    rv = v["reveal"]
    assert rv["stars"] == 3 and rv["verdict"] == "steel" and rv["renown"] == ring_svc.RENOWN_FOR_STARS[3]
    assert rv["ref"] == {"kind": "rival", "price": line, "who": rv["ref"]["who"]}
    assert rv["ref"]["who"]["name"] == cy["merchant"] and rv["margin"] == c.step
    assert [t["mine"] for t in v["takers"]][:2] == [True, False]
    renown = await events(game, "renown", ben)
    assert [e.payload["reason"] for e in renown] == ["ring"]


async def test_a_rival_takes_the_last_unit_and_the_reveal_says_snatched(rich, clock):
    game = rich
    ann, ben, _ = game["students"]
    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    line = c.open_price - 2 * c.step
    await order(game, ben, "grain", "buy", c.units + 3, line)
    clock.add(2 * c.step_ms)
    v = await tick(game, ann, cart["id"])
    assert v["status"] == "done" and v["left"] == 0
    assert v["reveal"]["reason"] == "sold_out" and v["reveal"]["verdict"] == "snatched"
    assert v["reveal"]["could_have"] == line + 1 and v["reveal"]["stars"] == 0
    assert sum(t["qty"] for t in v["takers"]) == c.units
    out = await deal(game, ann, cart["id"], "grab", c.open_price)
    assert out["ok"] is False and out["reason"] == "gone"


async def test_a_purse_too_light_is_refused_cleanly(game, clock):
    ann = game["students"][0]
    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    await grant(game, ann, coins=-(await player_row(game, ann)).coins + c.open_price - 1)
    v = await tick(game, ann, cart["id"])
    assert v["can"] == {"max_qty": 0, "why_not": "coins"}
    r = await deal(game, ann, cart["id"], "grab", c.open_price, expect=400)
    assert "not enough coins" in r["detail"]
    assert (await row(game, cart["id"])).left == c.units


# -- the sell call ----------------------------------------------------------------------

async def test_a_sell_call_climbs_fills_resting_stalls_and_buys_from_the_ringer(rich, clock, four_units):
    game = rich
    ann, ben, _ = game["students"]
    cart = await bell(game, ann, "sell", "bread")
    c = await row(game, cart["id"])
    assert cart["clock"]["dir"] == 1 and c.open_price < c.going < c.limit_price <= c.end_price
    assert cart["host"]["id"] in ring_svc.CARAVANNERS and cart["can"]["max_qty"] == min(10, c.units)
    stall = c.open_price + 3 * c.step
    ben_before = (await player_row(game, ben)).coins
    await order(game, ben, "bread", "sell", 1, stall)        # ben's stall, in the caller's way
    clock.add(2 * c.step_ms)
    v = await tick(game, ann, cart["id"])
    assert v["takers"] == [] and v["price"] == c.open_price + 2 * c.step
    assert [r["who"]["name"] for r in v["rivals"]] == [ben["merchant"]]
    clock.add(2 * c.step_ms)
    v = await tick(game, ann, cart["id"])
    assert [(t["step"], t["price"], t["who"]["name"]) for t in v["takers"]] == [
        (3, stall, ben["merchant"])]
    assert (await player_row(game, ben)).coins == ben_before + stall
    (filled,) = await events(game, "order_filled", ben)
    assert filled.payload["side"] == "sell" and filled.payload["by"]["name"] == cart["host"]["name"]
    assert filled.payload["coins"] == stall
    # the ringer sells at the offer on the clock; an offer lower than the screen's is refused
    offer = c.open_price + 4 * c.step
    coins = (await player_row(game, ann)).coins
    out = await deal(game, ann, cart["id"], "sell", offer + c.step)
    assert out["ok"] is False and out["reason"] == "stale_price" and out["price"] == offer
    out = await deal(game, ann, cart["id"], "sell", c.open_price, qty=1)
    assert out["ok"] and out["price"] == offer and out["coins_delta"] == offer
    assert (await player_row(game, ann)).coins == coins + offer
    assert await holding(game, ann, "bread") == 9
    await deal(game, ann, cart["id"], "grab", offer, expect=400)       # wrong verb
    # ride it to the limit: last call pays the limit, then she moves on
    clock.ms = c.started_ms + c.n_steps * c.step_ms + 10
    out = await deal(game, ann, cart["id"], "sell", c.limit_price, qty=1)
    assert out["ok"] and out["price"] == c.limit_price
    clock.add(120_000)
    v = await tick(game, ann, cart["id"])
    assert v["status"] == "done" and v["reveal"]["limit"] == c.limit_price
    # Stage 5: stars only for beating a rival to it or beating the Market. Here
    # nobody else was selling to her and the lane had no bid to measure against,
    # so the timing (`nerve`) was perfect and there are still no stars in it.
    assert v["reveal"]["ref"]["kind"] == "limit" and v["reveal"]["nerve"] == 3
    assert v["reveal"]["stars"] == 0 and v["reveal"]["beat_rival"] is False
    assert v["reveal"]["beat_market"] is False and "no stars" in v["reveal"]["verdict_line"]
    assert v["mine"]["qty"] == 2 and v["mine"]["coins"] == offer + c.limit_price
    async with game["session_factory"]() as db:
        town = await db.scalar(select(Player).where(
            Player.world_id == uuid.UUID(game["world_id"]), Player.merchant_name == "The Townsfolk"))
        buys = (await db.scalars(select(DbTrade).where(DbTrade.buyer_player_id == town.id))).all()
        assert sorted(t.price for t in buys) == sorted([stall, offer, c.limit_price])


async def test_a_caller_needs_something_in_the_pack(game, clock):
    ann = game["students"][0]
    r = await bell(game, ann, "sell", "bread", expect=400)
    assert "no bread" in r["detail"]
    await grant(game, ann, goods={"grain": -999, "wood": -999, "wool": -999})
    async with game["session_factory"]() as db:
        async with db.begin():
            for inv in (await db.scalars(select(Inventory).where(
                    Inventory.player_id == uuid.UUID(ann["player_id"])))).all():
                inv.qty = 0
    r = await bell(game, ann, "sell", None, expect=400)
    assert "nothing in your pack" in r["detail"]
    assert (await state(game, ann))["badges"]["ring"] == 3        # a refusal costs no bell


async def test_with_no_good_named_the_cart_brings_what_the_player_needs_or_holds(rich, clock):
    game, ann, ben = rich, rich["students"][0], rich["students"][1]
    sold = await bell(game, ann, "sell", None)
    assert sold["good_id"] in ("grain", "bread") or await holding(game, ann, sold["good_id"]) > 0
    bought = await bell(game, ben, "buy", None)
    front = (await game["client"].get(url(game), headers=hdr(game["students"][2]["token"]))).json()
    assert bought["good_id"] in {o["good_id"] for o in front["offers"]["buy"]}
    assert {o["why"] for o in front["offers"]["buy"]} <= {"need", "food", "any"}


# -- bounds: no mint, bells, one direction ----------------------------------------------

async def test_three_bells_a_day_one_cart_at_a_time_and_more_with_rank(rich, clock):
    game, ann = rich, rich["students"][0]
    first = await bell(game, ann, "buy", "grain")
    r = await bell(game, ann, "buy", "grain", expect=400)
    assert "still on the clock" in r["detail"]
    for n in (2, 3):
        clock.add(60_000)
        await tick(game, ann, first["id"])
        first = await bell(game, ann, "buy", "grain")
        assert first["bell"] == n
    clock.add(60_000)
    await tick(game, ann, first["id"])
    r = await bell(game, ann, "buy", "grain", expect=400)
    assert "3 bells" in r["detail"]
    front = (await game["client"].get(url(game), headers=hdr(ann["token"]))).json()
    assert front["bells"]["left"] == 0 and len(front["recent"]) == 3
    assert (await state(game, ann))["badges"]["ring"] == 0
    # A Trader has a fourth bell (read from the rank ladder).
    trader = next(r for r in renown_svc.RANKS if r.id == "trader")
    await grant(game, ann, renown=trader.floor)
    assert ring_svc.bells_per_day(await player_row(game, ann)) == 4
    fourth = await bell(game, ann, "buy", "grain")
    assert fourth["bell"] == 4
    magnate = next(r for r in renown_svc.RANKS if r.id == "magnate")
    await grant(game, ann, renown=magnate.floor)
    assert ring_svc.bells_per_day(await player_row(game, ann)) == 5
    # A new day brings the rope back out.
    r = await game["client"].post(f"/worlds/{game['world_id']}/instructor/close-day",
                                  headers=hdr(game["instructor"]["token"]))
    assert r.status_code == 200, r.text
    front = (await game["client"].get(url(game), headers=hdr(ann["token"]))).json()
    assert front["bells"]["used"] == 0 and front["bells"]["left"] == 5 and front["cart"] is None


async def test_a_cart_cannot_be_turned_into_a_coin_press(rich, clock):
    """Buy low off a cart and sell high to a caller, same good, same day: no.
    And whatever a student does, the cart's prices sit inside the band."""
    game, ann = rich, rich["students"][0]
    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    clock.ms = c.started_ms + c.n_steps * c.step_ms
    out = await deal(game, ann, cart["id"], "grab", c.limit_price, qty=c.units)
    assert out["ok"] and out["price"] == c.limit_price
    r = await bell(game, ann, "sell", "grain", expect=400)
    assert "One direction" in r["detail"]
    front = (await game["client"].get(url(game), headers=hdr(ann["token"]))).json()
    assert front["barred"] == {"buy": [], "sell": ["grain"]}
    assert "grain" not in {o["good_id"] for o in front["offers"]["sell"]}
    # with no good named, the caller wants something else
    other = await bell(game, ann, "sell", None)
    assert other["good_id"] != "grain"
    # The going price a wash trade can print does not move the cart outside the band.
    from app.services import shops
    async with game["session_factory"]() as db:
        from app.models import World
        world = await db.get(World, uuid.UUID(game["world_id"]))
        going = await shops.going_map(db, world)
    for cart_row in (c, await row(game, other["id"])):
        lo, hi = going[cart_row.good_id]["band"]
        for p in (cart_row.open_price, cart_row.limit_price, cart_row.end_price):
            assert lo <= p <= hi


async def test_a_wash_print_cannot_drag_a_cart_out_of_the_band(rich, clock):
    game = rich
    ann, ben, _ = game["students"]
    anchor = T.GOODS["grain"].anchor
    silly = anchor * 40
    await grant(game, ben, coins=silly * 2)
    await order(game, ann, "grain", "sell", 1, silly)
    await order(game, ben, "grain", "buy", 1, silly)           # a print at 40x the anchor
    cart = await bell(game, ann, "sell", "grain")
    c = await row(game, cart["id"])
    assert c.limit_price <= round(anchor * T.FLOW_LADDER["sell_hi"]) + 1
    assert c.end_price <= round(anchor * T.FLOW_LADDER["sell_hi"]) + 1


async def test_a_price_ceiling_binds_the_cart(rich, clock):
    game, ann = rich, rich["students"][0]
    anchor = T.GOODS["grain"].anchor
    r = await game["client"].post(
        f"/worlds/{game['world_id']}/instructor/interventions",
        headers=hdr(game["instructor"]["token"]),
        json={"kind": "price_ceiling", "params": {"good": "grain", "price": anchor + 2}})
    assert r.status_code == 200, r.text
    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    assert c.open_price <= anchor + 2 and cart["price"] <= anchor + 2


# -- the ringer who wanders off ---------------------------------------------------------

async def test_a_classmates_bell_settles_an_abandoned_cart(rich, clock):
    game = rich
    ann, ben, cy = game["students"]
    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    await order(game, cy, "grain", "buy", 1, c.open_price - c.step)
    cy_had = await holding(game, cy, "grain")
    clock.add(90_000)                       # ann has closed the tab
    await bell(game, ben, "buy", "grain")   # ben rings his own bell
    done = await row(game, cart["id"])
    assert done.status == "done" and done.reason == "left"
    assert [(t["step"], t["price"]) for t in done.takers] == [(1, c.open_price - c.step)]
    assert await holding(game, cy, "grain") == cy_had + 1
    # and when ann comes back, the reveal is waiting
    front = (await game["client"].get(url(game), headers=hdr(ann["token"]))).json()
    assert front["cart"] is None and front["recent"][0]["id"] == cart["id"]
    assert front["recent"][0]["reveal"]["limit"] == c.limit_price
    # ben sees ann's cart in the class feed without anything private
    around = (await game["client"].get(url(game), headers=hdr(cy["token"]))).json()["around"]
    assert {a["who"]["name"] for a in around} == {ann["merchant"]}
    assert not {"email", "limit", "seed", "player_id"} & keys_deep(around)


async def test_the_daily_close_settles_carts_before_orders_expire(rich, clock):
    game = rich
    ann, ben, _ = game["students"]
    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    await order(game, ben, "grain", "buy", 1, c.open_price - 2 * c.step)
    ben_had = await holding(game, ben, "grain")
    clock.add(3 * c.step_ms)                # mid-walk, nobody polls, the day ends
    r = await game["client"].post(f"/worlds/{game['world_id']}/instructor/close-day",
                                  headers=hdr(game["instructor"]["token"]))
    assert r.status_code == 200, r.text
    done = await row(game, cart["id"])
    assert done.status == "done" and done.reason == "closed" and done.left == c.units - 1
    assert [(t["step"], t["price"]) for t in done.takers] == [(2, c.open_price - 2 * c.step)]
    assert await holding(game, ben, "grain") == ben_had + 1    # filled, not expired and refunded
    r = await game["client"].get(url(game, f"/carts/{cart['id']}"), headers=hdr(ann["token"]))
    assert r.json()["reveal"]["reason"] == "closed" and r.json()["reveal"]["verdict"] == "rival"
    out = await deal(game, ann, cart["id"], "grab", c.open_price)
    assert out["ok"] is False and out["reason"] == "over"


async def test_a_broken_cart_never_stops_the_close(rich, clock, monkeypatch):
    game, ann = rich, rich["students"][0]
    await bell(game, ann, "buy", "grain")

    async def boom(*a, **k):
        raise RuntimeError("the axle snapped")

    monkeypatch.setattr(ring_svc, "_advance", boom)
    day = (await state(game, ann))["world"]["day"]
    r = await game["client"].post(f"/worlds/{game['world_id']}/instructor/close-day",
                                  headers=hdr(game["instructor"]["token"]))
    assert r.status_code == 200, r.text
    assert (await state(game, ann))["world"]["day"] == day + 1


# -- the live town ----------------------------------------------------------------------

async def test_in_a_live_town_the_cart_sells_to_the_townsfolk_and_prints_the_tape(live, clock):
    game, ann = live, live["students"][0]
    wid = uuid.UUID(game["world_id"])
    async with game["session_factory"]() as db:
        town = await db.scalar(select(Player).where(Player.world_id == wid,
                                                    Player.merchant_name == "The Townsfolk"))
        top_bid = await db.scalar(select(func.max(DbOrder.price)).where(
            DbOrder.world_id == wid, DbOrder.good_id == "grain", DbOrder.side == "buy",
            DbOrder.status == "open", DbOrder.player_id == town.id))
        bids_before = int(await db.scalar(select(func.sum(DbOrder.remaining)).where(
            DbOrder.world_id == wid, DbOrder.good_id == "grain", DbOrder.side == "buy",
            DbOrder.status == "open")) or 0)
        tape_before = [(s.state or {}).get("tape") for s in (await db.scalars(select(NPCSchedule).where(
            NPCSchedule.world_id == wid, NPCSchedule.good_id == "grain"))).all()]
    assert top_bid is not None
    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    assert cart["rivals"] and all(r["who"]["kind"] == "townsfolk" for r in cart["rivals"])
    assert not {"price", "limit"} & keys_deep(cart["rivals"])
    coins = (await player_row(game, ann)).coins
    clock.add(120_000)
    v = await tick(game, ann, cart["id"])
    assert v["status"] == "done"
    sold = sum(t["qty"] for t in v["takers"])
    if top_bid >= c.limit_price:
        assert sold >= 1 and v["takers"][0]["price"] == top_bid
        assert v["takers"][0]["who"]["kind"] == "townsfolk"
        assert v["takers"][0]["step"] == step_of(c, top_bid)
    else:
        assert sold == 0
    assert all(t["price"] >= c.limit_price for t in v["takers"])
    assert (await player_row(game, ann)).coins == coins          # watching is free
    async with game["session_factory"]() as db:
        # town-to-town deals print to the ladder tape, not the trades table
        assert not (await db.scalars(select(DbTrade).where(DbTrade.world_id == wid))).all()
        bids_after = int(await db.scalar(select(func.sum(DbOrder.remaining)).where(
            DbOrder.world_id == wid, DbOrder.good_id == "grain", DbOrder.side == "buy",
            DbOrder.status == "open")) or 0)
        assert bids_after == bids_before - sold
        tape_after = [(s.state or {}).get("tape") for s in (await db.scalars(select(NPCSchedule).where(
            NPCSchedule.world_id == wid, NPCSchedule.good_id == "grain"))).all()]
        if sold:
            assert tape_after != tape_before
        caravans = await db.scalar(select(Player).where(Player.world_id == wid,
                                                        Player.merchant_name == "The Caravans"))
        assert caravans.coins == 0


async def test_the_view_quotes_the_market_and_a_grab_says_what_it_saved(live, clock, four_units):
    game, ann = live, live["students"][0]
    wid = uuid.UUID(game["world_id"])
    async with game["session_factory"]() as db:
        asks = (await db.execute(
            select(DbOrder.price, func.sum(DbOrder.remaining)).where(
                DbOrder.world_id == wid, DbOrder.good_id == "bread", DbOrder.side == "sell",
                DbOrder.status == "open").group_by(DbOrder.price).order_by(DbOrder.price))).all()
        top_bid = await db.scalar(select(func.max(DbOrder.price)).where(
            DbOrder.world_id == wid, DbOrder.good_id == "bread", DbOrder.side == "buy",
            DbOrder.status == "open"))
    want, cost = 4, 0
    for price, depth in asks:
        take = min(want, int(depth))
        cost, want = cost + take * price, want - take
        if not want:
            break
    cart = await bell(game, ann, "buy", "bread")
    c = await row(game, cart["id"])
    assert cart["market"] == {"best": asks[0][0], "units": 4, "total": cost}
    # wait until the cart is one step above the keenest standing bid (or at its limit)
    target = max(top_bid + 1, c.limit_price)
    k = step_of(c, target)
    if ring_svc.price_at(c, k) <= top_bid:
        # a step wider than one copper can jump past top_bid + 1 straight onto the
        # bid, where the townsfolk take it: the grab belongs one step earlier
        k -= 1
    clock.ms = c.started_ms + k * c.step_ms
    price = ring_svc.price_at(c, k)
    assert price > top_bid
    out = await deal(game, ann, cart["id"], "grab", price, qty=4)
    assert out["ok"] and out["price"] == price and out["saved"] == cost - 4 * price > 0
    mine = out["cart"]["takers"][-1]
    assert mine["mine"] and mine["market"] == cost and mine["saved"] == cost - 4 * price
    rv = out["cart"]["reveal"]
    assert rv["saved"] == cost - 4 * price and rv["stars"] == 3
    # the next rival was the townsfolk's keenest buyer (or nobody above the limit)
    if top_bid >= c.limit_price:
        assert rv["next_rival"]["price"] == top_bid and rv["next_rival"]["who"]["kind"] == "townsfolk"
    else:
        assert rv["next_rival"] is None and rv["ref"]["kind"] == "limit"


async def test_in_a_live_town_the_action_sits_between_the_touch(live, clock):
    """The honest version of 'no free lunch': a grab is never cheaper than the
    best standing bid, and a sale to a caller never dearer than the best
    standing stall, so a round trip through the lane loses."""
    game = live
    ann, ben = game["students"]
    wid = uuid.UUID(game["world_id"])

    async def touch(good):
        async with game["session_factory"]() as db:
            bid = await db.scalar(select(func.max(DbOrder.price)).where(
                DbOrder.world_id == wid, DbOrder.good_id == good, DbOrder.side == "buy",
                DbOrder.status == "open"))
            ask = await db.scalar(select(func.min(DbOrder.price)).where(
                DbOrder.world_id == wid, DbOrder.good_id == good, DbOrder.side == "sell",
                DbOrder.status == "open"))
            return bid, ask

    bid, ask = await touch("grain")
    cart = await bell(game, ann, "buy", "grain")
    c = await row(game, cart["id"])
    paid = []
    for k in range(c.n_steps + 1):
        clock.ms = c.started_ms + k * c.step_ms
        v = await tick(game, ann, cart["id"])
        if v["status"] != "open":
            break
        if k == c.n_steps:
            out = await deal(game, ann, cart["id"], "grab", v["price"], qty=1)
            if out["ok"]:
                paid.append(out["price"])
    assert all(p >= (bid or 0) for p in paid)

    bid, ask = await touch("bread")
    call = await bell(game, ben, "sell", "bread")
    c = await row(game, call["id"])
    got = []
    for k in range(c.n_steps + 1):
        clock.ms = c.started_ms + k * c.step_ms
        v = await tick(game, ben, call["id"])
        if v["status"] != "open":
            break
        if k == c.n_steps:
            out = await deal(game, ben, call["id"], "sell", v["price"], qty=1)
            if out["ok"]:
                got.append(out["price"])
    assert all(p <= ask for p in got) if ask is not None else True


# -- the front page ---------------------------------------------------------------------

async def test_the_front_page_lists_bells_carts_and_the_licence_auction(rich, clock):
    game, ann = rich, rich["students"][0]
    front = (await game["client"].get(url(game), headers=hdr(ann["token"]))).json()
    assert set(front) == {"day", "open", "bells", "limits", "cart", "recent", "around",
                          "offers", "barred", "licence_auctions", "prize", "stake"}
    assert front["open"] is True and front["licence_auctions"] == []
    assert front["limits"]["max_units"] == ring_svc.MAX_UNITS
    cart = await bell(game, ann, "buy", "grain")
    front = (await game["client"].get(url(game), headers=hdr(ann["token"]))).json()
    assert front["cart"]["id"] == cart["id"] and front["recent"] == []
    assert front["bells"]["used"] == 1 and front["bells"]["left"] == 2
    # an open Crown licence auction shows at the Ring
    from tests.test_api_game import advance_to_week
    clock.add(60_000)
    await tick(game, ann, cart["id"])
    await advance_to_week(game["client"], game, 5)
    r = await game["client"].post(
        f"/worlds/{game['world_id']}/instructor/interventions",
        headers=hdr(game["instructor"]["token"]),
        json={"kind": "license_auction",
              "params": {"good": "glowdye", "auction_id": "g1", "licenses": 1,
                         "close_day_offset": 1}})
    assert r.status_code == 200, r.text
    front = (await game["client"].get(url(game), headers=hdr(ann["token"]))).json()
    (auction,) = front["licence_auctions"]
    assert auction["auction_id"] == "g1" and auction["good"] == "glowdye" and auction["my_bid"] is None


async def test_the_ring_is_quiet_when_the_world_has_ended(rich, clock):
    game, ann = rich, rich["students"][0]
    cart = await bell(game, ann, "buy", "grain")
    async with game["session_factory"]() as db:
        async with db.begin():
            from app.models import World
            world = await db.get(World, uuid.UUID(game["world_id"]))
            world.state = "epilogue"
    clock.add(5)   # no step due yet: the cart still closes
    v = await tick(game, ann, cart["id"])
    assert v["status"] == "done" and v["reveal"]["reason"] == "closed" and v["takers"] == []
    r = await bell(game, ann, "buy", "grain", expect=400)
    assert "quiet" in r["detail"]
    front = (await game["client"].get(url(game), headers=hdr(ann["token"]))).json()
    assert front["open"] is False and front["bells"]["left"] == 0
    assert (await state(game, ann))["badges"]["ring"] == 0
