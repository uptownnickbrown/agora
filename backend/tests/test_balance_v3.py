"""Balance v3: money must matter (STAGE4_SPEC section A, the kit registry of E,
and the section G additions for A).

The numbers pinned here are the contract in S/design/BALANCE.md: the price
ladder, the fronts and their rent, the works paybacks (test_economy_v2 holds
those), the reward scale, the rank floors and prestige, and the properties
that make the money matter: every painting is for sale or earnable with a
perk the game honours, perks are bounded however many spots are filled,
spending never drops anyone down the standings, the morning till never
counts rush money twice, and a class that spends like students holds
hundreds to a few thousand coppers.
"""
import json
import pathlib
import random
import uuid

import pytest
from sqlalchemy import select

from app import template as T
from app.models import EconEvent, Facility, Player, PlayerCosmetic, World
from app.services import dawn as dawn_svc
from app.services import demo_seed
from app.services import errands as errands_svc
from app.services import forecast as forecast_svc
from app.services import fun as fun_svc
from app.services import renown as renown_svc
from app.services import rush as rush_svc
from app.services import rushfolk
from app.services import shopfront
from app.services import shopkit
from app.services import stats as stats_svc
from tests.conftest import hdr

pytestmark = pytest.mark.anyio

ASSETS = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "public" / "assets"

# The measured income curve (sim/income.py, class of 24, real service layer):
# coppers a day for an engaged student, by week. BALANCE.md quotes the table.
ENGAGED_INCOME = {1: 290, 2: 580, 3: 690, 4: 720, 5: 590, 6: 630, 7: 560}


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


async def _close(game):
    r = await game["client"].post(_url(game, "instructor/close-day"),
                                  headers=hdr(game["instructor"]["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _row(game, who) -> Player:
    async with game["session_factory"]() as db:
        return await db.get(Player, uuid.UUID(who["player_id"]))


async def _set(game, who, **fields):
    async with game["session_factory"]() as db:
        async with db.begin():
            p = await db.get(Player, uuid.UUID(who["player_id"]))
            for k, v in fields.items():
                setattr(p, k, v)


async def _events(game, kind, who=None) -> list[EconEvent]:
    async with game["session_factory"]() as db:
        q = select(EconEvent).where(EconEvent.kind == kind).order_by(EconEvent.id)
        if who is not None:
            q = q.where(EconEvent.actor_player_id == uuid.UUID(who["player_id"]))
        return list((await db.scalars(q)).all())


async def _worth(game, who) -> int:
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        return await stats_svc.net_worth(db, world, await db.get(Player, uuid.UUID(who["player_id"])))


async def _stock(game, who, good="bread", price=None, qty=10):
    await _grant(game, who, goods={good: qty})
    return await _post(game, who, "shop", {"good_id": good, "qty": qty,
                                           "price": price or T.GOODS[good].anchor})


# -- the kit registry: every painting is for sale or earnable, with a real perk ----------

def test_every_painted_piece_is_in_the_registry_with_a_perk():
    folder = ASSETS / "shopkit"
    painted = {p.stem for p in folder.glob("*.webp")}
    fronts = {p for p in painted if p.startswith("front_")}
    assert fronts == set(shopkit.FRONTS) == set(shopkit.FRONT_ORDER)
    layers = {p["layer"] for p in shopkit.PIECES.values() if p["layer"]}
    assert painted - fronts <= layers, (painted - fronts) - layers      # no orphan paintings
    kit = json.loads((folder / "kit.json").read_text())
    assert set(kit["pieces"]) <= layers and set(kit["fronts"]) == set(shopkit.FRONTS)
    # a piece with no shopfront painting is drawn from its icon, which is on disk
    for pid, p in shopkit.PIECES.items():
        if p["layer"] not in painted:
            assert p["icon"] and (ASSETS / f"{p['icon']}.png").exists(), pid
    for pid, p in shopkit.PIECES.items():
        # purchasable XOR earned; a perk the rush or the night honours; copy to show
        assert (p["price"] is None) == bool(p["earned_by"]), pid
        assert p["price"] is None or p["price"] > 0, pid
        assert p["perk"]["kind"] in shopkit.PERK_ZERO, pid
        assert shopkit.perk_text(p) and p["blurb"] and p["name"], pid
        assert p["where"] in ("front", "counter", "lane", "owner"), pid
        assert p["rank"] in (None, *[r.id for r in renown_svc.RANKS]), pid
    assert all(shopkit.PAINTINGS[stem] in shopkit.PIECES for stem in painted - fronts)
    # the pieces this stage added for paintings that had no entry
    assert {"basket", "scales", "shelf", "trophy_shelf", "stall_terracotta", "stall_green",
            "stall_blue", "stall_gold"} <= set(shopkit.PIECES)
    # earned stays earned: the keepsakes, the Trophy Shelf and the Wars banner are never sold
    earned = {pid for pid, p in shopkit.PIECES.items() if p["earned_by"]}
    # stage 5 adds the Ring's own keepsake, sold only by the last week's prize cart
    assert earned == {"trophy_shelf", "hat_wayfarer", "rod_gilded", "cloak_royal",
                      "quill_sage", "banner_wars", "bell_ring"}
    assert shopkit.PIECES["banner_wars"]["earned_by"] == "market_wars_champion"


def test_every_perk_kind_is_read_by_the_rush_or_the_night():
    """A perk that nothing reads is a skin. Each kind in the registry is
    consumed by name in the rush, the overnight shoppers or the shop screen."""
    here = pathlib.Path(rush_svc.__file__).parent
    source = "".join((here / f).read_text() for f in ("rush.py", "shops.py", "shopfront.py"))
    kinds = {p["perk"]["kind"] for p in shopkit.PIECES.values()}
    assert kinds == set(shopkit._PERK_TEXT)
    for kind in kinds:
        assert f'"{kind}"' in source, kind


def test_perks_stay_bounded_when_every_spot_is_filled():
    caps = shopkit.PERK_CAPS
    # The absurd case first: every piece in the game hung at once on the Grand Front.
    everything = shopkit.perks_of(list(shopkit.PIECES), "front_grand")
    for kind, cap in caps.items():
        assert everything[kind] == cap or everything[kind] < cap, kind
        assert everything[kind] <= cap
    assert everything["streak_start"] >= shopkit.STREAK_START_FLOOR == 2
    # The stated maximum (BALANCE.md): what the caps are, and that the rush's
    # own ceiling holds whatever the dressing says.
    # Stage 5 raised every cap by a quarter so the last grades still count.
    assert caps == {"walk_ins": 10, "flush": 3, "regulars": 4, "caravan": 3, "patience": 10,
                    "duration": 20, "stretch_pct": 8, "tip_pct": 31, "overnight_pct": 50,
                    "charm": 10}
    assert caps["tip_pct"] == T.RETAIL["tip_pct_cap"]
    most = (rush_svc.BASE_CUSTOMERS + caps["walk_ins"] + caps["flush"] + caps["regulars"]
            + caps["caravan"])
    assert most > rush_svc.CUSTOMER_CAP == 24          # so the hard ceiling is what binds
    # The best LEGAL dressing: ten spots (Magnate's eight and the Grand Front's
    # two), one piece to a slot. Greedy by perk kind; never past a cap.
    by_slot: dict[str, list[str]] = {}
    for pid, p in shopkit.PIECES.items():
        by_slot.setdefault(p["slot"], []).append(pid)
    rng = random.Random(7)
    for _ in range(300):
        slots = rng.sample(sorted(by_slot), min(10, len(by_slot)))
        hung = [rng.choice(by_slot[s]) for s in slots]
        perks = shopkit.perks_of(hung, "front_grand")
        assert all(perks[k] <= cap for k, cap in caps.items()), (hung, perks)
    top_rank = renown_svc.RANKS[-1]
    assert top_rank.slots + shopkit.FRONTS["front_grand"]["slots"] == 10


# -- the price ladder --------------------------------------------------------------------

def test_the_price_ladder_runs_from_pocket_money_to_a_week_of_saving():
    sold = sorted((p["price"], pid) for pid, p in shopkit.PIECES.items() if p["price"])
    prices = [price for price, _ in sold]
    # fun2: the Keeper's Brass Lantern (6,500) is the rung week 7 saves for; the
    # peacock (4,200) stays the last piece that hangs on the shopfront.
    assert len(prices) == 27 and prices[0] == 90 and prices[-2:] == [4200, 6500]
    # cheap early pieces: several inside a single week-1 day ...
    assert sum(1 for x in prices if x <= ENGAGED_INCOME[1]) >= 6
    # ... four-figure prestige pieces late ...
    assert sum(1 for x in prices if x >= 1000) >= 8 and sum(1 for x in prices if x >= 2000) >= 4
    # ... and no cliff: each step up the ladder is at most double the last
    assert all(b <= 2 * a for a, b in zip(prices, prices[1:]))
    # Coppers are the gate: nothing under 1,250 asks for a rank, and what does
    # ask only asks for a rank an engaged student holds before the price is in reach.
    for price, pid in sold:
        rank = shopkit.PIECES[pid]["rank"]
        if price < 1250:
            assert rank is None, pid
        else:
            floor = next(r.floor for r in renown_svc.RANKS if r.id == rank)
            assert floor <= 600, pid
    # the four old boutique ids keep working at ladder prices, and fun mirrors them
    for cid, row in fun_svc.COSMETICS["boutique"].items():
        assert row["price"] == shopkit.PIECES[cid]["price"], cid
    # The whole wardrobe and both fronts cost more than an engaged student
    # earns in a term, so nobody runs out of things to want.
    everything = shopkit.list_price(list(shopkit.PIECES) + list(shopkit.FRONTS))
    term = sum(7 * v for v in ENGAGED_INCOME.values())
    assert everything == sum(prices) + 1800 + 7500 > term


@pytest.mark.parametrize("week", range(1, 8))
def test_every_week_has_a_treat_in_reach_and_a_dream_a_week_or_two_away(week):
    """The target feel of section A: one or two tempting things within one to
    three days of income, and something aspirational one to two weeks away."""
    day = ENGAGED_INCOME[week]
    kit = [p["price"] for p in shopkit.PIECES.values() if p["price"]]
    fronts = [f["price"] for f in shopkit.FRONTS.values() if f["price"]]
    works = [cost for f in T.FACILITIES.values() if f.unlock_week <= week
             for cost in f.build_cost]
    things = kit + fronts + works
    treats = [x for x in things if day <= x <= 3 * day]
    dreams = [x for x in things if 7 * day <= x <= 14 * day]
    assert len(treats) >= 2, (week, treats)
    assert len(dreams) >= 1, (week, dreams)
    assert max(things) > 10 * day            # the richest still has something to want


def test_fronts_are_milestones_with_a_fixed_rent():
    f = shopkit.FRONTS
    assert [f[k]["price"] for k in shopkit.FRONT_ORDER] == [0, 1800, 7500]
    assert [f[k]["rent"] for k in shopkit.FRONT_ORDER] == [10, 35, 80]
    assert [f[k]["rank"] for k in shopkit.FRONT_ORDER] == ["peddler", "hawker", "shopkeeper"]
    assert [f[k]["slots"] for k in shopkit.FRONT_ORDER] == [0, 1, 2]
    assert {k: f[k]["rent"] for k in f} == T.SHOP_RENT
    # about three days and about a fortnight of mid-course income
    assert 2.5 <= 1800 / ENGAGED_INCOME[3] <= 3.5 and 10 <= 7500 / ENGAGED_INCOME[4] <= 14
    # rent is small (a lesson, not a punishment): at most an eighth of a mid-course day
    assert max(T.SHOP_RENT.values()) <= ENGAGED_INCOME[4] / 8
    assert shopkit.front_cost("front_grand") == 9300 and shopkit.front_cost("front_base") == 0


async def test_the_kit_route_carries_prices_rent_and_the_caps(game):
    alice = game["students"][0]
    kit = await _get(game, alice, "shop/kit")
    assert len(kit["pieces"]) == len(shopkit.PIECES)
    assert kit["perk_caps"] == shopkit.PERK_CAPS and kit["rent"] == 10
    assert [(f["id"], f["price"], f["rent"]) for f in kit["fronts"]] == [
        ("front_base", 0, 10), ("front_fine", 1800, 35), ("front_grand", 7500, 80)]
    by_id = {p["id"]: p for p in kit["pieces"]}
    assert by_id["trophy_shelf"]["price"] is None
    assert by_id["trophy_shelf"]["locked"] == "Earn your first prestige star"
    assert by_id["banner_wars"]["locked"] == "Win Market Wars with your house"
    assert by_id["basket"]["affordable"] and not by_id["awning_striped"]["affordable"]
    assert by_id["sign_gilt"]["locked"] == "Needs rank Hawker" and by_id["cat"]["locked"] is None
    # the purse is the gate: 200 coppers do not buy a 280-copper awning
    short = await _post(game, alice, "shop/kit/buy", {"id": "awning_striped"}, expect=400)
    assert "not enough coins" in short["detail"]
    earned = await _post(game, alice, "shop/kit/buy", {"id": "banner_wars"}, expect=400)
    assert "earned" in earned["detail"].lower()
    front = await _get(game, alice, "shop/front")
    assert front["rent"]["per_day"] == 10 and front["rent"]["front"] == "front_base"


# -- rent: the fixed cost ------------------------------------------------------------------

async def test_rent_is_charged_at_the_close_whether_or_not_the_shop_sold(game):
    alice, bob, carol = game["students"]
    await _stock(game, alice, price=9999)             # open, and far too dear to sell
    await _grant(game, bob, coins=2000, renown=100)
    await _stock(game, bob, price=9999)
    await _post(game, bob, "shop/front", {"id": "front_fine"})
    before = {s["player_id"]: (await _row(game, s)).coins for s in game["students"]}
    await _close(game)
    # Alice: the humble front's 10. Bob: the Fine Front's 35. Carol never
    # opened a shop, so the landlord has nothing to bill.
    assert (await _row(game, alice)).coins == before[alice["player_id"]] - 10
    assert (await _row(game, bob)).coins == before[bob["player_id"]] - 35
    assert (await _row(game, carol)).coins == before[carol["player_id"]]
    paid = {e.actor_player_id: e.payload for e in await _events(game, "rent_paid")}
    assert paid[uuid.UUID(alice["player_id"])] == {
        "coins": 10, "due": 10, "front": "front_base", "short": 0,
        "fixed": 10, "share_pct": 0, "takings": 0, "share": 0}
    assert paid[uuid.UUID(bob["player_id"])]["front"] == "front_fine"
    assert uuid.UUID(carol["player_id"]) not in paid
    # ... and the dawn report shows it as its own line in the till
    d = await _get(game, alice, "dawn")
    assert d["till"]["rent"] == {"coins": 10, "due": 10, "front": "front_base",
                                 "front_name": "Humble Front", "short": 0,
                                 "fixed": 10, "share_pct": 0, "takings": 0, "share": 0,
                                 "line": "Rent: 10"}
    assert (await _get(game, carol, "dawn"))["till"]["rent"] is None


async def test_rent_never_takes_a_purse_below_zero_and_skips_a_shuttered_shop(game):
    alice, bob, _ = game["students"]
    await _stock(game, alice, price=9999)
    await _stock(game, bob, price=9999)
    await _set(game, alice, coins=4)
    await _close(game)
    assert (await _row(game, alice)).coins == 0
    last = (await _events(game, "rent_paid", alice))[-1].payload
    assert last == {"coins": 4, "due": 10, "front": "front_base", "short": 6,
                    "fixed": 10, "share_pct": 0, "takings": 0, "share": 0}
    # nobody home for RENT_GRACE_DAYS: no bill (a student away for a week does
    # not come back to an emptied purse)
    coins = (await _row(game, bob)).coins
    for _ in range(T.RENT_GRACE_DAYS + 2):
        await _close(game)
    bills = await _events(game, "rent_paid", bob)
    assert len(bills) == T.RENT_GRACE_DAYS          # the days inside the grace, then none
    assert (await _row(game, bob)).coins == coins - 10 * (T.RENT_GRACE_DAYS - 1)
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        assert shopfront.shuttered(world, await db.get(Player, uuid.UUID(bob["player_id"])))


# -- the morning till never counts rush money twice --------------------------------------

async def test_the_dawn_till_does_not_recount_rush_money(game):
    alice = game["students"][0]
    wid, pid = uuid.UUID(game["world_id"]), uuid.UUID(alice["player_id"])
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, wid)
            day = world.world_day
            for payload in ({"good": "bread", "qty": 6, "price": 150, "via": "rush", "tip": 9},
                            {"good": "bread", "qty": 2, "price": 140, "via": "rush", "tip": 0},
                            {"good": "bread", "qty": 3, "price": 150, "via": "overnight"},
                            {"good": "bread", "qty": 1, "price": 150}):
                db.add(EconEvent(world_id=wid, world_day=day, kind="shop_sale",
                                 actor_player_id=pid, payload=payload))
        world = await db.get(World, wid)
        till = await dawn_svc._till(db, world, await db.get(Player, pid), day)
    # Overnight (and the old untagged) sales are the till; the rush is shown
    # for the record and is NOT in the total: it was banked at the counter.
    assert till["total"] == 4 * 150 and till["units"] == 4
    assert till["sales"] == [{"good": "bread", "qty": 4, "price": 150, "coins": 600}]
    assert till["rush"] == {"total": 6 * 150 + 2 * 140, "units": 8, "tips": 9,
                            "supplier": 0, "supplier_name": None, "kept": 6 * 150 + 2 * 140}
    # one takings figure: the rush's own part plus the overnight shelf
    assert till["takings"] == 6 * 150 + 2 * 140 + 4 * 150


# -- standings never punish spending -----------------------------------------------------

async def test_buying_kit_a_front_or_a_works_never_lowers_net_worth(game):
    alice, bob, carol = game["students"]
    await _grant(game, alice, coins=12_000, renown=300)
    worth = await _worth(game, alice)
    board = (await _get(game, alice, "leaderboards"))["wealth"]
    assert board[0]["you"] and board[0]["net_worth"] == worth
    for step in (("shop/kit/buy", {"id": "lantern"}), ("shop/kit/buy", {"id": "awning_gold"}),
                 ("shop/front", {"id": "front_fine"}), ("shop/front", {"id": "front_grand"})):
        await _post(game, alice, *step)
        assert await _worth(game, alice) == worth, step
    spent = 360 + 1600 + 1800 + 7500
    assert (await _row(game, alice)).coins == 200 + 12_000 - spent
    # a works counts at what its tiers cost; a scrubber at its price
    await _grant(game, alice, coins=3000)
    worth = await _worth(game, alice)
    built = await _post(game, alice, "facilities", {"kind": "farm"})
    assert await _worth(game, alice) == worth
    fid = built.get("id") or (await _get(game, alice, "state"))["facilities"][0]["id"]
    async with game["session_factory"]() as db:          # higher tiers unlock in week 4
        async with db.begin():
            (await db.get(World, uuid.UUID(game["world_id"]))).current_week = 4
    await _post(game, alice, f"facilities/{fid}/upgrade")
    assert await _worth(game, alice) == worth
    assert stats_svc.works_cost("farm", 2) == 450 + 1100
    assert stats_svc.works_cost("smelter", 1, scrubber=True) == 900 + T.BALANCE["scrubber_cost"]
    assert stats_svc.works_cost("nonsense", 3) == 0
    # the class board agrees with the single-player figure, and she is still first
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        worths = await stats_svc.world_net_worths(db, world)
    assert worths[uuid.UUID(alice["player_id"])] == worth
    assert (await _get(game, alice, "leaderboards"))["wealth"][0]["you"]
    # earned pieces carry no price: they add nothing
    assert shopkit.list_price(["trophy_shelf", "hat_wayfarer", "banner_wars"]) == 0
    assert shopkit.list_price(["lantern", "front_fine", "front_grand", "nope"]) == 360 + 9300


# -- rewards worth noticing in the week they are earned ------------------------------------

def test_reward_scale_and_sizes():
    assert [T.reward_scale(w) for w in (0, 1, 2, 3, 4, 5, 6, 7, 9)] == [
        1.0, 1.0, 1.5, 1.75, 2.0, 2.0, 2.0, 2.5, 2.5]
    assert T.scaled(30, 1) == 30 and T.scaled(30, 4) == 60 and T.scaled(1, 1) == 5
    assert all(T.scaled(a, w) % 5 == 0 for a in (7, 30, 33, 90) for w in range(1, 8))
    # Call It: 15 / 30 / 50 by feathers, growing with the week
    assert forecast_svc.COINS_RIGHT == T.REWARDS["forecast_right"] == {1: 15, 2: 30, 3: 50}
    assert [forecast_svc.coins_right(w, 3) for w in (1, 2, 4, 7)] == [50, 75, 100, 125]
    # the login streak: 20 on day two of week 1; a fortnight's streak in week 4 pays 80
    assert fun_svc._daily_bonus_coins(2, 1) == 20 and fun_svc._daily_bonus_coins(14, 4) == 80
    assert fun_svc._daily_bonus_coins(400, 7) == 100          # capped, then scaled
    # the chest's coin crate: 30-90 in week 1
    assert errands_svc.CHEST_COINS == T.REWARDS["chest_coins"] == (30, 90)
    # Worth noticing, never the main income: each reward is between 2% and a
    # third of an engaged student's day in the week it is earned (the chest's
    # best crate in the finale week, 225, is the one exception at 40%).
    for week, day in ENGAGED_INCOME.items():
        for reward in (T.scaled(30, week), T.scaled(90, week),
                       forecast_svc.coins_right(week, 1), forecast_svc.coins_right(week, 3),
                       fun_svc._daily_bonus_coins(3, week), fun_svc._daily_bonus_coins(30, week)):
            assert 0.02 * day <= reward <= (0.33 if week < 7 else 0.45) * day, (week, reward)
    # the shared retail constants are one source (the rush reads them)
    assert rushfolk.RETAIL_PREMIUM == T.RETAIL["premium"] == 1.40
    assert rushfolk.OVERNIGHT_PREMIUM == T.RETAIL["overnight_premium"] == 1.12


async def test_the_chest_grows_with_the_week(game):
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        player = await db.get(Player, uuid.UUID(game["students"][0]["player_id"]))
        seen: dict[int, list[int]] = {}
        for week in (1, 4, 7):
            world.current_week = week
            for day in range(80):
                dealt = errands_svc.crates(world, player, day)
                assert dealt == errands_svc.crates(world, player, day)      # fixed before the pick
                seen.setdefault(week, []).extend(
                    c["amount"] for c in dealt if c["kind"] == "coins")
        await db.rollback()
    assert (min(seen[1]), max(seen[1])) == (30, 90)
    assert (min(seen[4]), max(seen[4])) == (60, 180)
    assert (min(seen[7]), max(seen[7])) == (75, 225)


# -- ranks for a seven-week term, and renown after the top ----------------------------------

def test_rank_floors_fit_a_seven_week_term():
    floors = {r.id: r.floor for r in renown_svc.RANKS}
    assert floors == {"peddler": 0, "hawker": 80, "shopkeeper": 250, "trader": 600,
                      "merchant": 950, "magnate": 1500}
    # Measured through the real service layer (sim/income.py, n=12, 49 days):
    # the top of the class holds about 1,630 renown at day 35 and 2,090 to
    # 2,220 at the final bell; the class median ends near 950.
    top_d35, top_end, median_end = 1526, 2116, 1002
    assert floors["magnate"] <= top_d35                       # Magnate by about day 35
    stars = (top_end - floors["magnate"]) // renown_svc.PRESTIGE_STEP
    assert 1 <= stars <= 3                                    # one to three stars by the bell
    assert floors["merchant"] <= median_end                   # an engaged student makes Merchant
    assert floors["hawker"] / 35 <= 3                         # a first rank-up inside three days
    # the errands alone (10 + 15 + 20 + 5 for the set) carry a daily player to Trader by mid-term
    daily = sum(renown_svc.ERRAND_RENOWN.values()) + errands_svc.FULL_SET_RENOWN
    assert floors["trader"] / daily <= 14
    # each rank is at least as far from the last as the one before it
    gaps = [b.floor - a.floor for a, b in zip(renown_svc.RANKS, renown_svc.RANKS[1:])]
    assert gaps == sorted(gaps)


def test_prestige_keeps_renown_meaning_something_after_magnate():
    top, step = renown_svc.RANKS[-1].floor, renown_svc.PRESTIGE_STEP
    assert step == 250 and renown_svc.prestige_view(top - 1) is None
    assert renown_svc.rank_view(top - 1)["prestige"] is None
    v = renown_svc.prestige_view(top)
    assert v == {"stars": 0, "title": None, "step": 250, "next_at": top + 250,
                 "to_next": 250, "progress": 0.0, "next_title": "Magnate of the Row",
                 "next_prize": "trophy_shelf"}
    v = renown_svc.prestige_view(top + 250 + 50)
    assert v["stars"] == 1 and v["title"] == "Magnate of the Row"
    assert v["to_next"] == 200 and v["progress"] == 0.2 and v["next_prize"] is None
    assert renown_svc.prestige_stars(top + 10 * step) == 10            # no ceiling
    assert renown_svc.prestige_title(10) == renown_svc.PRESTIGE_TITLES[-1]
    assert renown_svc.rank_brief(top + 2 * step) == {"id": "magnate", "name": "Magnate",
                                                    "stars": 2}
    assert renown_svc.rank_brief(100) == {"id": "hawker", "name": "Hawker", "stars": 0}


async def test_a_prestige_star_hangs_the_trophy_shelf_and_rings_a_bell(game):
    alice = game["students"][0]
    wid, pid = uuid.UUID(game["world_id"]), uuid.UUID(alice["player_id"])
    top = renown_svc.RANKS[-1].floor
    async with game["session_factory"]() as db:
        async with db.begin():
            world, player = await db.get(World, wid), await db.get(Player, pid)
            up = await renown_svc.award(db, world, player, top, "test")
            assert up["rank_up"]["to"]["id"] == "magnate" and up["prestige_up"] is None
            star = await renown_svc.award(db, world, player, renown_svc.PRESTIGE_STEP, "test")
            assert star["rank_up"] is None
            assert star["prestige_up"]["stars"] == 1
            assert star["prestige_up"]["title"] == "Magnate of the Row"
            assert star["prestige_up"]["prize"]["id"] == "trophy_shelf"
            assert star["rank"]["prestige"]["stars"] == 1
            # a second grant of the same piece is a no-op
            assert await shopkit.grant_piece(db, world, player, "trophy_shelf", "again") is None
            assert await shopkit.grant_piece(db, world, player, "no_such_piece", "x") is None
    kit = await _get(game, alice, "shop/kit")
    shelf = next(p for p in kit["pieces"] if p["id"] == "trophy_shelf")
    assert shelf["owned"] and shelf["equipped"] and shelf["locked"] is None
    assert kit["perks"]["regulars"] == 2
    earned = await _events(game, "kit_earned", alice)
    assert [e.payload["id"] for e in earned] == ["trophy_shelf"]
    # a rank-up and a star each put a bell token on the rope (the rush owns the cap)
    tokens = await _events(game, "bell_token", alice)
    assert {e.payload["key"] for e in tokens} == {"rank:magnate", "prestige:1"}
    state = await _get(game, alice, "state")
    assert state["player"]["rank"]["prestige"]["stars"] == 1
    assert await _worth(game, alice) == state["player"]["net_worth"]     # an earned piece adds nothing


# -- seeds and the demo visitor are dressed to what the days could have paid for ---------

async def test_a_budgeted_outfit_never_spends_more_than_the_budget(game):
    wid = uuid.UUID(game["world_id"])
    assert shopkit.seed_budget(25) == 25 * shopkit.SEED_SPEND_PER_DAY == 3750
    assert shopkit.seed_budget(0) == 0 and shopkit.seed_budget(10, 0.4) == 600
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, wid)
            for i, (s, renown, budget) in enumerate(zip(
                    game["students"], (0, 300, 2600), (400, 3750, 14_000))):
                p = await db.get(Player, uuid.UUID(s["player_id"]))
                p.renown = renown
                coins = p.coins
                out = await shopkit.outfit(db, world, p, rng=random.Random(i), budget=budget)
                owned = await shopkit.owned_rows(db, p)
                assert shopkit.list_price(owned) <= budget, (renown, budget)
                assert out["equipped"] and out["slots"]["used"] <= out["slots"]["open"]
                assert p.coins == coins                       # dressing a seeded life is free
                if budget == 400:
                    assert out["front"] == "front_base"
                if budget == 3750:
                    assert out["front"] == "front_fine" and out["slots"]["used"] == 5
                if budget == 14_000:
                    assert out["front"] == "front_grand" and out["slots"]["used"] == 10


async def test_dressing_the_class_keeps_what_a_merchant_paid_for(game):
    alice, bob, _ = game["students"]
    await _grant(game, alice, coins=500)
    await _post(game, alice, "shop/kit/buy", {"id": "basket"})
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            world.world_day = 25
            assert await demo_seed.dress_classmates(db, world) == 3
        rows = (await db.scalars(select(PlayerCosmetic).where(
            PlayerCosmetic.world_id == world.id))).all()
    mine = {r.cosmetic_id for r in rows if r.player_id == uuid.UUID(alice["player_id"])}
    assert mine == {"basket"}                 # she bought her own kit: nothing is added
    theirs = {r.cosmetic_id for r in rows if r.player_id == uuid.UUID(bob["player_id"])}
    assert theirs and shopkit.list_price(theirs) <= shopkit.seed_budget(25, 1.6)
    assert "front_grand" not in theirs        # day 25 does not pay for the Grand Front


async def test_the_demo_visitor_has_a_believable_purse_and_things_left_to_buy(game):
    """Whatever the class is worth, the furnishing puts the gap into works and
    caps what lands in the purse, so the demo never teaches that money is free."""
    alice, bob, carol = game["students"]
    wid = uuid.UUID(game["world_id"])
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, wid)
            world.current_week, world.world_day = 4, 25
            for s, coins in zip((bob, carol), (30_000, 40_000)):      # a very rich class
                (await db.get(Player, uuid.UUID(s["player_id"]))).coins = coins
            visitor = await db.get(Player, uuid.UUID(alice["player_id"]))
            await demo_seed.furnish_visitor(db, world, visitor)
        visitor = await db.get(Player, uuid.UUID(alice["player_id"]))
        assert 380 <= visitor.coins <= demo_seed.VISITOR_PURSE_CAP == 2000
        tiers = sorted(f.tier for f in (await db.scalars(select(Facility).where(
            Facility.player_id == visitor.id))).all())
        assert tiers == [3, 3]                                        # the gap went into the works
        owned = await shopkit.owned_rows(db, visitor)
        assert shopkit.front_of(owned) == "front_fine"
        assert renown_svc.rank_of(visitor.renown).id == "shopkeeper"
    kit = await _get(game, alice, "shop/kit")
    left = [p for p in kit["pieces"] if not p["owned"] and p["price"]]
    assert any(p["affordable"] and not p["locked"] for p in left)     # a treat today
    assert any(not p["affordable"] for p in left)                     # and something to save for
    assert not next(f for f in kit["fronts"] if f["id"] == "front_grand")["affordable"]


# -- a class that spends like students holds hundreds to a few thousand coppers ----------

async def test_a_spending_class_holds_hundreds_not_the_whole_terms_takings():
    from sim import income

    spend = await income.run(n=8, days=12, seed="balance-test")
    hoard = await income.run(n=8, days=12, seed="balance-test", spend=False)

    def purses(result):
        return sorted(v["coins"] for v in result["final"].values())

    spent, kept = purses(spend), purses(hoard)
    assert spent[len(spent) // 2] < 3000 and spent[-1] < 6000, spent
    assert kept[len(kept) // 2] > 1.5 * spent[len(spent) // 2], (kept, spent)
    # the coppers went into things that last, and the board still counts them
    capital = [sum(day[pid]["capital"] for day in spend["days"]) for pid in spend["final"]]
    assert sorted(capital)[len(capital) // 2] >= 1000, capital
    for pid, row in spend["final"].items():
        assert row["worth"] >= row["coins"]
    # the income curve is in the range every price was set against
    week2 = [day[pid]["income"] for day in spend["days"][7:12] for pid in day]
    mean = sum(week2) / len(week2)
    assert 300 <= mean <= 1100, mean
    # rent is being paid, and it is a small share of the day
    rent = [day[pid]["faucets"].get("rent", 0) for day in spend["days"][7:12] for pid in day]
    assert 0 < sum(rent) / len(rent) <= 0.1 * mean
