"""Stage 5: something to want, something to risk (STAGE5_SPEC sections A to D).

The contract is S/design/STAGE5_API.md; the numbers are BALANCE.md section 10.
Each section below pins one piece: rent as a lease share, grades on kit
pieces, spots for coins and the Patrons' Wall (things to want), then the
stakes at the Ring and the Caravan, consignment crates, the chest offer,
seconds that count and the first minutes.
"""
import random
import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import func, select

from app import template as T
from app.models import (
    CrierPost,
    EconEvent,
    GrandOrder,
    HaggleSession,
    Inventory,
    PatronEndowment,
    Player,
    PlayerAchievement,
    PlayerCosmetic,
    RingCart,
    RingPrize,
    RushSession,
    ScheduledEvent,
    ShopListing,
    World,
)
from app.services import caravan as caravan_svc
from app.services import errands as errands_svc
from app.services import patron as patron_svc
from app.services import renown as renown_svc
from app.services import production as production_svc
from app.services import ring as ring_svc
from app.services import rush as rush_svc
from app.services import rush_questions as rq
from app.services import rushfolk
from app.services import shopfront
from app.services import shopkit
from app.services import stats as stats_svc
from app.services import tournament as tournament_svc
from tests.conftest import hdr

pytestmark = pytest.mark.anyio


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


async def _count_events(game) -> int:
    async with game["session_factory"]() as db:
        return int(await db.scalar(select(func.count()).select_from(EconEvent)))


async def _worth(game, who) -> int:
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        return await stats_svc.net_worth(db, world, await db.get(Player, uuid.UUID(who["player_id"])))


async def _stock(game, who, good="bread", price=None, qty=10):
    await _grant(game, who, goods={good: qty})
    return await _post(game, who, "shop", {"good_id": good, "qty": qty,
                                           "price": price or T.GOODS[good].anchor})


async def _sale(game, who, coins: int, via: str = "rush", tip: int = 0):
    """Book a shop sale of `coins` on today's ledger (the rent reads events)."""
    from app.services.common import emit

    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            await emit(db, world, "shop_sale",
                       {"good": "bread", "qty": 1, "price": coins, "via": via, "tip": tip},
                       actor=uuid.UUID(who["player_id"]))


# -- B1: rent as a lease share --------------------------------------------------------------

def test_rent_is_a_fixed_part_plus_a_share_of_the_days_takings():
    assert T.SHOP_RENT == {"front_base": 10, "front_fine": 35, "front_grand": 80}
    assert T.SHOP_RENT_SHARE_PCT == {"front_base": 0, "front_fine": 4, "front_grand": 8}
    assert shopkit.rent_for("front_grand", 2329) == {
        "fixed": 80, "share_pct": 8, "takings": 2329, "share": 186, "due": 266}
    assert shopkit.rent_for("front_fine", 2329)["due"] == 35 + 93
    assert shopkit.rent_for("front_base", 99999)["due"] == 10
    # a quiet day costs the fixed part and nothing else
    assert shopkit.rent_for("front_grand", 0)["due"] == 80
    assert shopfront.rent_sentence(shopkit.rent_for("front_grand", 2329)) == \
        "Rent: 80 + 8% of 2,329 = 266"
    # the spec's complaint: 80 a night against a 3,179 rush. Now it bites.
    assert shopkit.rent_for("front_grand", 3179)["due"] >= 300


async def test_the_close_bills_the_share_and_the_dawn_till_shows_the_sum(game):
    alice, bob, carol = game["students"]
    await _grant(game, alice, coins=20000, renown=300)
    await _stock(game, alice, price=9999)
    await _post(game, alice, "shop/front", {"id": "front_fine"})
    await _post(game, alice, "shop/front", {"id": "front_grand"})
    await _sale(game, alice, 2000, "rush", tip=500)        # tips are not takings
    await _sale(game, alice, 329, "overnight")
    await _sale(game, alice, 700, "visit")                 # nor is a sale to a classmate
    await _stock(game, bob, price=9999)                    # Humble Front, sold nothing
    before = (await _row(game, alice)).coins
    bob_before = (await _row(game, bob)).coins
    await _close(game)
    assert (await _row(game, alice)).coins == before - 266
    assert (await _row(game, bob)).coins == bob_before - 10
    bill = (await _events(game, "rent_paid", alice))[-1].payload
    assert bill == {"coins": 266, "due": 266, "front": "front_grand", "short": 0,
                    "fixed": 80, "share_pct": 8, "takings": 2329, "share": 186}
    rent = (await _get(game, alice, "dawn"))["till"]["rent"]
    assert rent["line"] == "Rent: 80 + 8% of 2,329 = 266"
    assert (rent["coins"], rent["fixed"], rent["share"], rent["takings"]) == (266, 80, 186, 2329)
    assert rent["front_name"] == "Grand Front"
    # a purse that cannot cover the share pays what it has; nothing carries over
    await _sale(game, alice, 50000, "rush")
    await _set(game, alice, coins=100)
    await _close(game)
    last = (await _events(game, "rent_paid", alice))[-1].payload
    assert last["due"] == 80 + 4000 and last["coins"] == 100 and last["short"] == 3980
    assert (await _row(game, alice)).coins == 0


async def test_the_shop_screen_compares_every_front_on_the_players_own_last_three_days(game):
    alice = game["students"][0]
    await _grant(game, alice, coins=5000, renown=300)
    await _stock(game, alice, price=9999)
    await _post(game, alice, "shop/front", {"id": "front_fine"})
    takings = [1800, 0, 2400]
    days = []
    for t in takings:
        if t:
            await _sale(game, alice, t, "rush")
        days.append((await _close(game))["world_day"])
        await _post(game, alice, "shop", {"good_id": "bread", "qty": 10, "price": 9999})
    before = await _count_events(game)
    front = await _get(game, alice, "shop/front")
    assert await _count_events(game) == before             # a GET never writes
    rent = front["rent"]
    assert (rent["per_day"], rent["fixed"], rent["share_pct"], rent["front"]) == \
        (35, 35, 4, "front_fine")
    assert rent["text"] == "35 a night, plus 4% of the day's takings"
    assert rent["last"] == {"day": days[-1], "coins": 35 + 96, "fixed": 35, "share": 96,
                            "takings": 2400, "due": 131, "front": "front_fine"}
    by = {c["front"]: c for c in rent["compare"]}
    assert [c["front"] for c in rent["compare"]] == list(shopkit.FRONT_ORDER)
    assert [d["day"] for d in by["front_fine"]["days"]] == days
    assert [d["takings"] for d in by["front_grand"]["days"]] == takings
    assert [d["rent"] for d in by["front_base"]["days"]] == [10, 10, 10]
    assert [d["rent"] for d in by["front_fine"]["days"]] == [35 + 72, 35, 35 + 96]
    assert [d["rent"] for d in by["front_grand"]["days"]] == [80 + 144, 80, 80 + 192]
    assert by["front_grand"]["total"] == 80 * 3 + 144 + 192
    assert by["front_fine"]["current"] and by["front_fine"]["owned"]
    assert by["front_base"]["owned"] and not by["front_grand"]["owned"]
    assert rent["can_move"] is True
    kit = await _get(game, alice, "shop/kit")
    assert [(f["id"], f["rent"], f["rent_share_pct"]) for f in kit["fronts"]] == [
        ("front_base", 10, 0), ("front_fine", 35, 4), ("front_grand", 80, 8)]
    assert kit["rent"] == 35 and kit["rent_terms"]["share_pct"] == 4


async def test_moving_down_a_front_is_free_but_tonight_is_billed_at_the_grander_one(game):
    alice = game["students"][0]
    await _grant(game, alice, coins=20000, renown=300)       # Shopkeeper: 4 spots
    await _stock(game, alice, price=9999)
    await _post(game, alice, "shop/front", {"id": "front_fine"})
    await _post(game, alice, "shop/front", {"id": "front_grand"})
    for pid in ("sign_plain", "doormat", "easel", "awning_striped", "window_box", "lantern"):
        await _post(game, alice, "shop/kit/buy", {"id": pid})
    kit = await _get(game, alice, "shop/kit")
    assert kit["slots"]["open"] == 6 and kit["slots"]["used"] == 6
    # six pieces do not fit the Fine Front's five spots
    r = await _post(game, alice, "shop/front/move", {"id": "front_fine"}, expect=400)
    assert "Take a piece down first" in r["detail"] and "5" in r["detail"]
    await _post(game, alice, "shop/kit/equip", {"id": "lantern", "on": False})
    coins = (await _row(game, alice)).coins
    moved = await _post(game, alice, "shop/front/move", {"id": "front_fine"})
    assert moved["moved"] == "front_fine" and moved["front"] == "front_fine"
    assert (await _row(game, alice)).coins == coins          # nothing bought, nothing refunded
    assert [(f["id"], f["owned"], f["current"]) for f in moved["fronts"]] == [
        ("front_base", True, False), ("front_fine", True, True), ("front_grand", True, False)]
    assert moved["slots"]["open"] == 5 and moved["perks"]["walk_ins"] == 1 + 1 + 2
    await _post(game, alice, "shop/front/move", {"id": "front_fine"}, expect=400)   # already there
    await _post(game, alice, "shop/front/move", {"id": "nope"}, expect=400)
    # the landlord bills today at the grandest front the shop stood under today
    await _sale(game, alice, 1000, "rush")
    await _close(game)
    bill = (await _events(game, "rent_paid", alice))[-1].payload
    assert bill["front"] == "front_grand" and bill["due"] == 80 + 80
    # tomorrow it is the Fine Front's terms
    await _post(game, alice, "shop", {"good_id": "bread", "qty": 10, "price": 9999})
    await _sale(game, alice, 1000, "rush")
    await _close(game)
    bill = (await _events(game, "rent_paid", alice))[-1].payload
    assert bill["front"] == "front_fine" and bill["due"] == 35 + 40
    # and back up again, free: the Grand Front is still owned
    back = await _post(game, alice, "shop/front/move", {"id": "front_grand"})
    assert back["front"] == "front_grand" and back["slots"]["open"] == 6
    # a front never bought cannot be moved to
    bob = game["students"][1]
    r = await _post(game, bob, "shop/front/move", {"id": "front_grand"}, expect=400)
    assert "do not own" in r["detail"]


# -- B2: grades ---------------------------------------------------------------------------

def test_a_grade_always_adds_and_a_gilded_shop_costs_well_over_100000():
    assert shopkit.GRADE_NAMES == ("Plain", "Fine", "Gilded")
    assert shopkit.GRADE_COST_MULT == (1, 2, 5)
    for v in range(1, 31):
        plain, fine, gilt = (shopkit.graded_value(v, g) for g in (0, 1, 2))
        assert plain == v < fine < gilt                      # every grade is a step up
        assert fine <= max(v + 1, round(v * 1.5) + 1) and gilt <= max(v * 2, 3)
    assert [shopkit.graded_value(1, g) for g in (0, 1, 2)] == [1, 2, 3]
    assert [shopkit.graded_value(10, g) for g in (0, 1, 2)] == [10, 15, 20]
    assert [shopkit.graded_value(15, g) for g in (0, 1, 2)] == [15, 23, 30]
    for pid, p in shopkit.PIECES.items():
        if p["earned_by"]:
            assert shopkit.max_grade(p) == 0, pid            # earned pieces stay as they are
            continue
        assert shopkit.max_grade(p) == 2, pid
        texts = [shopkit.perk_text(p, g) for g in (0, 1, 2)]
        assert len(set(texts)) == 3, (pid, texts)            # each grade reads differently
        assert shopkit.grade_price(p, 1) == 2 * p["price"]
        assert shopkit.grade_price(p, 2) == 5 * p["price"]
    assert shopkit.full_gilded_price() > 100_000
    # the caps still bound a shop where everything is gilded
    hung = [pid for pid in shopkit.PIECES]
    perks = shopkit.perks_of(hung, "front_grand", {pid: 2 for pid in hung})
    assert all(perks[k] <= cap for k, cap in shopkit.PERK_CAPS.items())
    # ... and the last grade of the dearest pieces is not swallowed by a cap
    plain = shopkit.perks_of(["peacock"], "front_base")["tip_pct"]
    gilt = shopkit.perks_of(["peacock"], "front_base", {"peacock": 2})["tip_pct"]
    assert (plain, gilt) == (15, 30) and gilt < shopkit.PERK_CAPS["tip_pct"]


async def test_grading_a_piece_costs_coppers_raises_its_perk_and_survives_a_swap(game):
    alice = game["students"][0]
    await _grant(game, alice, coins=10000)
    await _post(game, alice, "shop/kit/buy", {"id": "awning_striped"})
    r = await _post(game, alice, "shop/kit/grade", {"id": "easel"}, expect=400)
    assert "do not own" in r["detail"]
    kit = await _get(game, alice, "shop/kit")
    piece = next(p for p in kit["pieces"] if p["id"] == "awning_striped")
    assert piece["grade"] == 0 and piece["grade_name"] == "Plain" and piece["max_grade"] == 2
    assert piece["perk"] == piece["base_perk"] == {"kind": "walk_ins", "value": 2}
    assert piece["next_grade"] == {"grade": 1, "name": "Fine", "price": 560, "affordable": True,
                                   "short": 0, "perk": {"kind": "walk_ins", "value": 3},
                                   "perk_text": "+3 walk-ins every rush",
                                   # trust round: what it really adds, after the caps
                                   "adds": {"walk_ins": 1}, "capped": False, "cap_note": None}
    assert [(g["grade"], g["name"], g["price"]) for g in piece["grades"]] == [
        (0, "Plain", 280), (1, "Fine", 560), (2, "Gilded", 1400)]
    assert kit["grades"] == {} and kit["perks"]["walk_ins"] == 2
    unowned = next(p for p in kit["pieces"] if p["id"] == "easel")
    assert unowned["next_grade"] is None and len(unowned["grades"]) == 3
    earned = next(p for p in kit["pieces"] if p["id"] == "trophy_shelf")
    assert earned["max_grade"] == 0 and earned["next_grade"] is None
    worth = await _worth(game, alice)
    coins = (await _row(game, alice)).coins
    out = await _post(game, alice, "shop/kit/grade", {"id": "awning_striped"})
    assert (out["graded"], out["grade"], out["grade_name"], out["paid"]) == \
        ("awning_striped", 1, "Fine", 560)
    assert out["coins"] == coins - 560 == (await _row(game, alice)).coins
    assert out["grades"] == {"awning_striped": 1} and out["perks"]["walk_ins"] == 3
    piece = next(p for p in out["pieces"] if p["id"] == "awning_striped")
    assert piece["perk"]["value"] == 3 and piece["perk_text"] == "+3 walk-ins every rush"
    assert piece["base_perk"]["value"] == 2 and piece["next_grade"]["price"] == 1400
    assert await _worth(game, alice) == worth                # a grade is on the books at cost
    assert (await _events(game, "kit_graded", alice))[-1].payload["grade"] == 1
    out = await _post(game, alice, "shop/kit/grade", {"id": "awning_striped"})
    assert out["grade"] == 2 and out["paid"] == 1400 and out["perks"]["walk_ins"] == 4
    assert next(p for p in out["pieces"] if p["id"] == "awning_striped")["next_grade"] is None
    r = await _post(game, alice, "shop/kit/grade", {"id": "awning_striped"}, expect=400)
    assert "already gilded" in r["detail"]
    # the grade is the piece's: swap it out and back and it is still gilded
    await _post(game, alice, "shop/kit/buy", {"id": "awning_green"})
    swapped = await _post(game, alice, "shop/kit/equip", {"id": "awning_green", "on": True})
    assert swapped["swapped"] == "awning_striped" and swapped["perks"]["walk_ins"] == 2
    back = await _post(game, alice, "shop/kit/equip", {"id": "awning_striped", "on": True})
    assert back["perks"]["walk_ins"] == 4 and back["grades"] == {"awning_striped": 2}
    # Shop Row and the shop screen carry the grades, so a gilt trim shows
    front = await _get(game, alice, "shop/front")
    assert front["grades"] == {"awning_striped": 2} and front["perks"]["walk_ins"] == 4
    row = next(r for r in await _get(game, game["students"][1], "shops")
               if r["player_id"] == alice["player_id"])
    assert row["grades"] == {"awning_striped": 2}
    # short purse: refused, nothing changes
    await _set(game, alice, coins=100)
    await _post(game, alice, "shop/kit/grade", {"id": "awning_green"}, expect=400)
    assert (await _row(game, alice)).coins == 100
    # an earned piece cannot be graded
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            me = await db.get(Player, uuid.UUID(alice["player_id"]))
            await shopkit.grant_piece(db, world, me, "trophy_shelf", "test")
    r = await _post(game, alice, "shop/kit/grade", {"id": "trophy_shelf"}, expect=400)
    assert "earned" in r["detail"]


async def test_the_clock_pieces_say_what_their_seconds_bring(game):
    kit = await _get(game, game["students"][0], "shop/kit")
    lantern = next(p for p in kit["pieces"] if p["id"] == "lantern")
    assert lantern["perk_text"] == "+10 seconds on the rush clock, and 2 closing-time customers"
    assert lantern["grades"][2]["perk_text"] == \
        "+20 seconds on the rush clock, and 4 closing-time customers"
    bunting = next(p for p in kit["pieces"] if p["id"] == "bunting")
    assert bunting["grades"][1]["perk_text"] == \
        "streaks earn stars from 2 sales, and customers wait 1 seconds longer"
    assert kit["kit_value"]["full_gilded"] == shopkit.full_gilded_price() > 100_000


# -- B3: spots for coins ------------------------------------------------------------------

async def test_two_extra_spots_can_be_bought_and_never_pass_ten(game):
    alice = game["students"][0]
    await _set(game, alice, coins=1999)
    kit = await _get(game, alice, "shop/kit")
    assert kit["slots"]["next_spot"] == {"n": 1, "price": 2000, "affordable": False, "short": 1}
    await _post(game, alice, "shop/kit/spot", expect=400)                    # one copper short
    await _grant(game, alice, coins=20000)
    worth = await _worth(game, alice)
    coins = (await _row(game, alice)).coins
    out = await _post(game, alice, "shop/kit/spot")
    assert (out["bought_spot"], out["paid"], out["coins"]) == (1, 2000, coins - 2000)
    assert out["slots"]["open"] == 3 and out["slots"]["bought"] == 1
    assert out["slots"]["next_spot"]["n"] == 2 and out["slots"]["next_spot"]["price"] == 5000
    assert await _worth(game, alice) == worth                # a spot is on the books at cost
    out = await _post(game, alice, "shop/kit/spot")
    assert out["bought_spot"] == 2 and out["paid"] == 5000
    assert out["slots"] == {"open": 4, "used": 0, "rank": 2, "front": 0, "bought": 2, "max": 10,
                            "next_spot": None}
    r = await _post(game, alice, "shop/kit/spot", expect=400)
    assert "every spot" in r["detail"]
    # with a free spot a recolour is an addition, and all four pieces hang
    for pid in ("sign_plain", "doormat", "easel", "basket"):
        got = await _post(game, alice, "shop/kit/buy", {"id": pid})
        assert got["auto_equipped"], pid
    assert (await _get(game, alice, "shop/front"))["slots"]["used"] == 4
    # never past the ten the art supports: a Magnate under the Grand Front has ten
    bob = game["students"][1]
    await _grant(game, bob, coins=30000, renown=renown_svc.RANKS[-1].floor)
    await _post(game, bob, "shop/front", {"id": "front_fine"})
    await _post(game, bob, "shop/front", {"id": "front_grand"})
    kit = await _get(game, bob, "shop/kit")
    assert kit["slots"]["open"] == 10 and kit["slots"]["next_spot"] is None
    await _post(game, bob, "shop/kit/spot", expect=400)


# -- B4: the Patrons' Wall ---------------------------------------------------------------

def test_the_patron_ladder_rises_and_pays_one_renown_per_hundred_coppers():
    assert [(t[0], t[2]) for t in patron_svc.TIERS] == [
        ("lamp", 1200), ("bench", 2500), ("well", 5000), ("clock", 9000), ("statue", 15000)]
    prices = [t[2] for t in patron_svc.TIERS]
    assert prices == sorted(prices) and patron_svc.STONE_STEP == 1000
    assert [patron_svc.renown_for(p) for p in prices] == [12, 25, 50, 90, 150]
    # a rich merchant can buy their way to a prestige star: every fixture
    # together is 327 renown, one star and a good part of the next
    assert renown_svc.PRESTIGE_STEP < sum(patron_svc.renown_for(p) for p in prices) \
        < 2 * renown_svc.PRESTIGE_STEP


async def test_endowing_is_public_permanent_named_after_the_shop_and_in_order(game):
    alice, bob, carol = game["students"]
    await _post(game, alice, "profile", {"shop_name": "The Rosy Loaf"})
    before = await _count_events(game)
    view = await _get(game, alice, "patrons")
    assert await _count_events(game) == before               # a GET never writes
    assert [t["id"] for t in view["tiers"]] == ["lamp", "bench", "well", "clock", "statue"]
    assert [t["state"] for t in view["tiers"]] == ["next", "later", "later", "later", "later"]
    assert view["me"] == {"total": 0, "rank": None, "of": 0, "first_patron": False,
                          "plaques": [], "best": None, "to_first": 0,
                          "next": {"tier": "lamp", "name": "Street Lamp", "price": 1200,
                                   "renown": 12, "affordable": False, "short": 1000,
                                   "fixture": "The Rosy Loaf Street Lamp"},
                          # numbers round: the real path past the place above / the title
                          "to_first_path": None, "above": None,
                          "tie_rule": "Ties go to the earlier gift."}
    assert view["first_patron"] is None and view["wall"] == [] and view["ranking"] == []
    assert view["stone"] == {"step": 1000, "renown_per_step": 10, "open": False,
                             "max_coins": 50000}
    r = await _post(game, alice, "patrons/endow", {"tier": "lamp"}, expect=400)   # short purse
    assert (await _row(game, alice)).coins == 200
    await _grant(game, alice, coins=10000)
    r = await _post(game, alice, "patrons/endow", {"tier": "bench"}, expect=400)
    assert "comes after the street lamp" in r["detail"]
    r = await _post(game, alice, "patrons/endow", {"coins": 1000}, expect=400)
    assert "stone comes with the statue" in r["detail"]
    r = await _post(game, alice, "patrons/endow", {"tier": "castle"}, expect=400)
    me = await _row(game, alice)
    coins, renown, worth = me.coins, int(me.renown or 0), await _worth(game, alice)
    out = await _post(game, alice, "patrons/endow", {"tier": "lamp"})
    assert out["endowed"]["fixture"] == "The Rosy Loaf Street Lamp"
    assert (out["paid"], out["coins"], out["renown_gained"]) == (1200, coins - 1200, 12)
    me = await _row(game, alice)
    # the achievement for a first plaque pays its own renown on top
    assert me.coins == coins - 1200 and int(me.renown) >= renown + 12
    assert await _worth(game, alice) == worth - 1200          # a gift: the coppers are gone
    assert out["title"]["moved"] and out["title"]["from"] is None
    assert out["title"]["line"] == "The Rosy Loaf is First Patron of Agora."
    v = out["patrons"]
    assert v["me"]["total"] == 1200 and v["me"]["rank"] == 1 and v["me"]["first_patron"]
    assert v["me"]["next"]["tier"] == "bench" and v["me"]["next"]["fixture"] == "The Rosy Loaf Bench"
    assert [t["state"] for t in v["tiers"]][:2] == ["owned", "next"]
    assert v["first_patron"]["shop_name"] == "The Rosy Loaf"
    assert v["first_patron"]["since_day"] == game["world"].get("world_day", v["wall"][0]["day"])
    assert v["wall"][0]["me"] and v["wall"][0]["tier"] == "lamp"
    # the same tier twice is refused, with the plaque left alone
    r = await _post(game, alice, "patrons/endow", {"tier": "lamp"}, expect=400)
    assert "already carries your name" in r["detail"]
    # the plaque keeps the name it was cast with when the shop is renamed
    await _post(game, alice, "profile", {"shop_name": "Loaf and Ladle"})
    v = await _get(game, bob, "patrons")
    assert v["wall"][0]["fixture"] == "The Rosy Loaf Street Lamp" and not v["wall"][0]["me"]
    assert v["wall"][0]["shop_name"] == "Loaf and Ladle"
    assert v["ranking"][0]["first_patron"] and v["ranking"][0]["name"] == (await _row(game, alice)).merchant_name
    assert v["me"]["to_first"] == 1201 and v["me"]["rank"] is None
    for row in v["wall"] + v["ranking"]:
        assert "@" not in str(row)                           # never an email on the wall
    # honours: the first plaque and holding the title
    async with game["session_factory"]() as db:
        got = set((await db.scalars(select(PlayerAchievement.achievement_id).where(
            PlayerAchievement.player_id == uuid.UUID(alice["player_id"])))).all())
    assert {"patron", "first_patron"} <= got


async def test_the_title_changes_hands_and_the_town_hears_about_it(game):
    alice, bob, carol = game["students"]
    await _post(game, alice, "profile", {"shop_name": "The Rosy Loaf"})
    await _post(game, bob, "profile", {"shop_name": "The Golden Fleece"})
    await _grant(game, alice, coins=40000)
    await _grant(game, bob, coins=40000)
    await _post(game, alice, "patrons/endow", {"tier": "lamp"})
    out = await _post(game, bob, "patrons/endow", {"tier": "lamp"})
    assert out["title"] is None                               # a tie: Alice got there first
    assert out["patrons"]["first_patron"]["shop_name"] == "The Rosy Loaf"
    assert out["patrons"]["me"]["to_first"] == 1
    out = await _post(game, bob, "patrons/endow")              # no body: the next fixture
    assert out["endowed"]["tier"] == "bench"
    assert out["title"] == {"moved": True,
                            "to": {"name": (await _row(game, bob)).merchant_name,
                                   "shop_name": "The Golden Fleece"},
                            "from": {"name": (await _row(game, alice)).merchant_name,
                                     "shop_name": "The Rosy Loaf"},
                            "line": "The Golden Fleece is First Patron of Agora."}
    titles = await _events(game, "patron_title")
    assert [e.payload["shop"] for e in titles] == ["The Rosy Loaf", "The Golden Fleece"]
    async with game["session_factory"]() as db:
        posts = (await db.scalars(select(CrierPost).where(
            CrierPost.kind == "news", CrierPost.title.like("%First Patron%")))).all()
    assert len(posts) == 2 and "takes the title from The Rosy Loaf" in posts[-1].body
    # a well makes the paper on its own; a lamp or a bench does not
    await _post(game, alice, "patrons/endow", {"tier": "bench"})
    out = await _post(game, alice, "patrons/endow", {"tier": "well"})
    assert out["title"]["moved"]                               # 8,700 beats 3,700
    out = await _post(game, bob, "patrons/endow", {"tier": "well"})
    assert out["title"] is None                                # equal totals: no change
    async with game["session_factory"]() as db:
        wells = (await db.scalars(select(CrierPost).where(
            CrierPost.title == "The town has a new well"))).all()
    assert len(wells) == 1 and "The Golden Fleece Well" in wells[0].body
    # Shop Row and the profile carry the plaque line
    row = {r["player_id"]: r for r in await _get(game, carol, "shops")}
    assert row[alice["player_id"]]["patron"] == {
        "total": 8700, "plaques": 3, "first_patron": True,
        "best": {"tier": "well", "fixture": "The Rosy Loaf Well"}}
    assert row[bob["player_id"]]["patron"]["first_patron"] is False
    assert row[carol["player_id"]]["patron"] is None
    assert (await _get(game, alice, "profile"))["patron"]["total"] == 8700
    assert (await _get(game, carol, "profile"))["patron"] is None
    assert (await _get(game, alice, "shop/front"))["owner"]["patron"]["first_patron"] is True
    # the morning after: the dawn names what was endowed and who holds the title
    await _close(game)
    d = (await _get(game, carol, "dawn"))["patrons"]
    lines = [n["line"] for n in d["news"]]
    # the latest six, newest first: the day's LAST change of title is in, and
    # the first lamp of the morning is what a busy day leaves out
    assert len(lines) == 6 and lines[0] == "The Golden Fleece endowed a well."
    assert lines.index("The Rosy Loaf is First Patron of Agora.") \
        < lines.index("The Golden Fleece is First Patron of Agora.")
    assert "The Rosy Loaf endowed a street lamp." not in lines
    assert d["first_patron"]["shop_name"] == "The Rosy Loaf" and not d["first_patron"]["mine"]
    assert all(not n["mine"] for n in d["news"])
    assert any(n["mine"] for n in (await _get(game, alice, "dawn"))["patrons"]["news"])
    await _close(game)
    assert (await _get(game, carol, "dawn"))["patrons"] is None    # a quiet day says nothing


async def test_the_stone_is_open_ended_and_buys_standing_but_no_wars_points(game):
    alice = game["students"][0]
    await _grant(game, alice, coins=200000)
    for tier in patron_svc.TIER_IDS:
        await _post(game, alice, "patrons/endow", {"tier": tier})
    r = await _post(game, alice, "patrons/endow", {"tier": "statue"}, expect=400)
    assert "every fixture" in r["detail"]
    view = await _get(game, alice, "patrons")
    assert view["stone"]["open"] and view["me"]["next"]["tier"] == "stone"
    assert view["me"]["next"]["price"] == 1000 and view["me"]["total"] == 32700
    for bad in (500, 1500, 0, -1000, 51000):
        await _post(game, alice, "patrons/endow", {"coins": bad}, expect=400)
    me = await _row(game, alice)
    coins, renown = me.coins, int(me.renown)
    out = await _post(game, alice, "patrons/endow", {"coins": 30000})
    assert out["endowed"]["tier"] == "stone" and out["paid"] == 30000
    assert out["renown_gained"] == 300 and out["coins"] == coins - 30000
    assert int((await _row(game, alice)).renown) == renown + 300
    out = await _post(game, alice, "patrons/endow", {"tier": "stone"})        # one step
    assert out["paid"] == 1000 and out["patrons"]["me"]["total"] == 63700
    # the stone grows the statue's plaque; the wall still has five plaques
    async with game["session_factory"]() as db:
        rows = (await db.scalars(select(PatronEndowment).where(
            PatronEndowment.player_id == uuid.UUID(alice["player_id"])))).all()
    assert len(rows) == 5 and {r.tier: r.coins for r in rows}["statue"] == 15000 + 31000
    # renown bought on the wall lifts rank and prestige ...
    total = int((await _row(game, alice)).renown)
    assert total >= patron_svc.renown_for(63700)
    # ... but scores nothing in the Market Wars: the event's `amount` is 0
    bought = [e.payload for e in await _events(game, "renown", alice)
              if e.payload.get("reason") == "patron"]
    assert len(bought) == 7 and all(p["amount"] == 0 for p in bought)
    assert sum(p["unscored"] for p in bought) == 637
    assert all(tournament_svc._units("renown", p) in (None, ("renown", 0)) for p in bought)
    # the dawn still tells the merchant what yesterday's giving earned
    await _close(game)
    assert (await _get(game, alice, "dawn"))["renown"]["earned"] >= 637


async def test_buying_standing_can_reach_a_prestige_star_and_the_trophy_shelf(game):
    alice = game["students"][0]
    await _grant(game, alice, coins=200000,
                 renown=renown_svc.RANKS[-1].floor)             # a Magnate with no stars
    assert renown_svc.prestige_stars(int((await _row(game, alice)).renown)) == 0
    for tier in patron_svc.TIER_IDS:
        await _post(game, alice, "patrons/endow", {"tier": tier})
    out = await _post(game, alice, "patrons/endow", {"coins": 30000})
    assert renown_svc.prestige_stars(out["renown"]) >= 1
    async with game["session_factory"]() as db:
        owned = set((await db.scalars(select(PlayerCosmetic.cosmetic_id).where(
            PlayerCosmetic.player_id == uuid.UUID(alice["player_id"])))).all())
    assert "trophy_shelf" in owned


# -- C1: the Auction Ring plays for real money ----------------------------------------------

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


async def _rushes(game, who, takings: list[int]):
    """Give `who` finished rushes that took these amounts today."""
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            for i, coins in enumerate(takings):
                db.add(RushSession(
                    world_id=world.id, player_id=uuid.UUID(who["player_id"]),
                    world_day=world.world_day, ordinal=10 + i, status="finished",
                    started_at=datetime.now(timezone.utc), duration_s=60, seed=f"t{i}",
                    perks={}, customers=[], results=[], stock_start={}, tag_log=[],
                    context={}, idx=0, streak=0, best_streak=0, stars=0, revenue=coins,
                    units=5, walked=0, tips=0, renown=0))


async def _ring(game, who, tail="", body=None, expect=200, get=False):
    url = f"/worlds/{game['world_id']}/ring{tail}"
    c = game["client"]
    r = (await c.get(url, headers=hdr(who["token"])) if get
         else await c.post(url, headers=hdr(who["token"]), json=body or {}))
    assert r.status_code == expect, r.text
    return r.json()


async def _cart(game, cart_id) -> RingCart:
    async with game["session_factory"]() as db:
        return await db.get(RingCart, uuid.UUID(cart_id))


def test_a_cart_is_sized_to_a_fifth_to_a_third_of_the_ringers_rush_with_a_floor_by_rank():
    for i in range(300):
        rng = random.Random(i)
        avg = rng.choice([0, 300, 1200, 2140, 4643, 9000])
        rank = rng.randrange(6)
        going = rng.choice([8, 45, 70, 160, 270, 400])
        st = ring_svc.stake_for(random.Random(f"s{i}"), avg, rank, going)
        assert 20 <= st["share_pct"] <= 35 and st["floor"] == ring_svc.STAKE_FLOOR[rank]
        assert 1 <= st["units"] <= ring_svc.MAX_UNITS
        want = max(st["floor"], avg * st["share_pct"] / 100)
        if st["units"] < ring_svc.MAX_UNITS:
            # within one unit's price of the value aimed at (share_pct is the
            # share rounded to a whole percent, hence the half-percent of slack)
            assert abs(st["units"] * going - want) <= going + avg * 0.005 + 1, (avg, rank, going, st)
    # the tester's complaint: a cart worth 10 to 50 coppers to a 1,200+ rush
    st = ring_svc.stake_for(random.Random(1), 1200, 3, 45)
    assert st["units"] * 45 >= 240
    # floors rise with rank, so a rich newcomer's cart is still worth ringing for
    assert list(ring_svc.STAKE_FLOOR) == sorted(ring_svc.STAKE_FLOOR)


def test_every_cart_has_townsfolk_rivals_who_can_empty_it_after_a_good_look():
    for i in range(400):
        rng = random.Random(i)
        going = rng.choice([8, 20, 44, 150, 270, 480])
        band = (max(1, round(going * 0.3)), round(going * 2.5))
        kind = rng.choice(["buy", "sell"])
        spec = ring_svc.deal_schedule(random.Random(f"s{i}"), kind, going, band,
                                      {"ceiling": None, "floor": None})
        units = rng.randint(1, 40)
        host = "caravan:tam"
        rivals = ring_svc.deal_rivals(random.Random(f"r{i}"), kind, "grain", units, going,
                                      spec, host)
        assert rivals, (kind, going, spec)
        assert len(rivals) >= min(2, units)                       # at least two (one unit: one)
        assert sum(r["qty"] for r in rivals) >= units             # together they can empty it
        assert len({r["persona"] for r in rivals}) == len(rivals)
        assert all(T.FOLK[r["persona"]].kind == "townsfolk" for r in rivals)
        for r in rivals:
            assert 1 <= r["k"] <= spec["n_steps"] and r["qty"] >= 1
            # nobody jumps before the ringer has had about six seconds to look
            assert r["k"] * spec["step_ms"] >= min(ring_svc.RIVAL_FIRST_MS,
                                                   spec["n_steps"] * spec["step_ms"]) - spec["step_ms"]
            # a rival's price is never better than the going price for them
            assert (r["price"] <= going if kind == "buy" else r["price"] >= going)
        # the walk itself: 15 to 25 seconds from the opening price to the limit
        walk = spec["n_steps"] * spec["step_ms"]
        assert walk <= ring_svc.WALK_MS_MAX + spec["step_ms"]


async def test_waiting_can_lose_the_whole_cart_to_the_townsfolk(game, clock):
    ann = game["students"][0]
    await _grant(game, ann, coins=50000)
    await _rushes(game, ann, [2000, 2400, 2020])                 # an average rush of 2,140
    cart = await _ring(game, ann, "/carts", {"kind": "buy", "good_id": "lumber"})
    c = await _cart(game, cart["id"])
    stake = cart["stake"]
    assert stake["avg_rush"] == 2140 and 20 <= stake["dealt_pct"] <= 35
    assert stake["share_pct"] == round(stake["value"] * 100 / 2140)
    assert stake["value"] == cart["units"] * cart["going"]
    assert 0.18 * 2140 <= stake["value"] <= 0.38 * 2140
    assert "coppers" in stake["line"] and cart["rare"] is False
    rivals = c.extra["rivals"]
    assert len(rivals) >= 2 and sum(r["qty"] for r in rivals) >= cart["units"]
    assert cart["rivals_total"] == len(cart["rivals"]) >= 2
    # nothing hidden leaves the server: no rival price, no trigger step
    flat = str(cart)
    for r in rivals:
        assert all(set(row) == {"key", "who", "wants", "tell", "say"} for row in cart["rivals"])
        assert f"'k': {r['k']}" not in flat
    assert all(row["who"]["kind"] == "townsfolk" for row in cart["rivals"])
    assert ring_svc.WALK_MS_MIN <= c.n_steps * c.step_ms <= ring_svc.WALK_MS_MAX + c.step_ms
    assert cart["clock"]["total_ms"] >= c.n_steps * c.step_ms
    # the tells warm up as the first rival's price comes near
    first = min(rivals, key=lambda r: r["k"])
    clock.ms = c.started_ms + (first["k"] - 1) * c.step_ms
    v = await _ring(game, ann, f"/carts/{cart['id']}/tick")
    assert v["status"] == "open" and max(r["tell"] for r in v["rivals"]) == 2
    assert v["left"] == cart["units"]
    # sit on your hands and they take the lot
    coins = (await _row(game, ann)).coins
    clock.ms = c.started_ms + c.n_steps * c.step_ms + c.last_call_ms + 50
    v = await _ring(game, ann, f"/carts/{cart['id']}/tick")
    assert v["status"] == "done" and v["left"] == 0 and v["mine"]["qty"] == 0
    assert v["reveal"]["verdict"] == "snatched" and v["reveal"]["stars"] == 0
    assert (await _row(game, ann)).coins == coins                 # nothing of hers moved
    shown = v["reveal"]["town_rivals"]
    assert [x["price"] for x in shown] == [r["price"] for r in rivals]
    assert sum(x["took"] for x in shown) == cart["units"]
    taken = [t for t in v["takers"] if not t["mine"]]
    assert sum(t["qty"] for t in taken) == cart["units"] and all(t.get("rival") for t in taken)


async def test_beating_a_rival_to_it_under_the_market_earns_the_stars(game, clock):
    ann, ben, _ = game["students"]
    await _grant(game, ann, coins=50000)
    await _grant(game, ben, goods={"lumber": 60})
    # the lane will sell lumber at 80: the Market's price to beat
    await game["client"].post(f"/worlds/{game['world_id']}/orders", headers=hdr(ben["token"]),
                              json={"good_id": "lumber", "side": "sell", "qty": 60, "price": 80})
    cart = await _ring(game, ann, "/carts", {"kind": "buy", "good_id": "lumber"})
    c = await _cart(game, cart["id"])
    first = min(c.extra["rivals"], key=lambda r: r["k"])
    # one step before the first rival's price comes up
    clock.ms = c.started_ms + (first["k"] - 1) * c.step_ms + 5
    price = ring_svc.price_at(c, first["k"] - 1)
    out = await _ring(game, ann, f"/carts/{cart['id']}/grab",
                      {"qty": cart["units"], "price": price})
    assert out["ok"] and out["qty"] == cart["units"] and out["price"] == price
    assert out["saved"] == (80 - price) * cart["units"] > 0
    rev = out["cart"]["reveal"]
    assert rev["beat_rival"] is True and rev["beat_market"] is True
    assert rev["ref"]["kind"] == "rival" and rev["ref"]["price"] == first["price"]
    assert rev["stars"] == 3 and rev["verdict"] == "steel"
    assert rev["town_rivals"] and all(x["took"] == 0 for x in rev["town_rivals"])


async def test_merchants_see_rare_goods_carts_and_the_rest_do_not(game, clock):
    ann, ben, _ = game["students"]
    async with game["session_factory"]() as db:
        async with db.begin():
            (await db.get(World, uuid.UUID(game["world_id"]))).current_week = 5
    await _grant(game, ann, coins=90000, renown=1200)             # Merchant or better
    await _grant(game, ben, coins=90000, renown=300)              # Shopkeeper
    front = await _ring(game, ann, get=True)
    assert front["limits"]["max_units"] == 60
    # the Merchant's bell may bring a rare-goods cart: they are on her list, flagged
    rare = {o["good_id"] for o in front["offers"]["buy"] if o["rare"]}
    assert rare and rare <= set(ring_svc.RARE_GOODS)
    assert all(o["rare"] == (o["good_id"] in ring_svc.RARE_GOODS)
               for o in front["offers"]["buy"])
    # ... and they come up as often as anything she needs (whatever is in her pack)
    async with game["session_factory"]() as db:
        from app.services import shops as shops_svc

        world = await db.get(World, uuid.UUID(game["world_id"]))
        me = await db.get(Player, uuid.UUID(ann["player_id"]))
        pool = await ring_svc.offers(db, world, me, "buy", await shops_svc.going_map(db, world),
                                     {}, [])
    top = max(o["weight"] for o in pool)
    assert all(o["weight"] >= 9 for o in pool if o["good_id"] in rare) and top >= 9
    v = await _ring(game, ann, "/carts", {"kind": "buy", "good_id": "tools"})
    assert v["rare"] is True and v["good_id"] == "tools"
    # the Shopkeeper's list flags nothing, and naming a rare good gets an ordinary cart
    front = await _ring(game, ben, get=True)
    assert not any(o["rare"] for o in front["offers"]["buy"])
    v = await _ring(game, ben, "/carts", {"kind": "buy", "good_id": "tools"})
    assert v["rare"] is False


# -- C1: the weekly prize cart --------------------------------------------------------------

async def _week(game, week: int):
    async with game["session_factory"]() as db:
        async with db.begin():
            (await db.get(World, uuid.UUID(game["world_id"]))).current_week = week


async def _prize(game, cart_id) -> RingPrize:
    async with game["session_factory"]() as db:
        return await db.get(RingPrize, uuid.UUID(cart_id))


def test_the_prize_walk_is_long_enough_to_read_and_always_has_rivals():
    for i in range(300):
        worth = random.Random(i).choice([540, 1080, 2160, 3000, 4200, 6000, 9000])
        d = ring_svc.deal_prize(random.Random(f"p{i}"), worth)
        assert d["open"] > worth > d["floor"] >= round(worth * 0.44)
        assert 2 <= len(d["rivals"]) <= 3
        assert len({r["persona"] for r in d["rivals"]}) == len(d["rivals"])
        first = d["rivals"][0]
        assert first["k"] == min(r["k"] for r in d["rivals"])
        # the keenest rival pays under what it is worth, so there is a bargain to win,
        # and never jumps in the first six seconds
        assert d["floor"] <= first["price"] <= worth
        assert first["k"] * d["step_ms"] >= ring_svc.RIVAL_FIRST_MS
        assert 15_000 <= d["n_steps"] * d["step_ms"] <= 26_000


def test_the_crier_announces_a_prize_cart_for_every_week_from_the_second():
    beats = [b for b in T.standard_script(12)
             if b["kind"] == "announce" and "prize cart" in b["params"]["title"].lower()]
    # the last night of weeks 1 to 6, read on the first morning of weeks 2 to 7
    assert [b["world_day"] for b in beats] == [6, 13, 20, 27, 34, 41]
    assert set(T.RING_PRIZES) == {2, 3, 4, 5, 6, 7} and T.RING_PRIZES[7] == "bell_ring"
    for week, pid in T.RING_PRIZES.items():
        assert pid in shopkit.PIECES and pid in T.RING_PRIZE_NAMES
    assert "Olive Tree" in beats[2]["params"]["body"]
    assert all("one go" in b["params"]["body"] for b in beats)


async def test_the_prize_cart_is_one_go_a_week_and_grabbing_pays_and_hands_over_a_fine_piece(
        game, clock):
    ann = game["students"][0]
    front = await _ring(game, ann, get=True)                       # week 2: the lantern
    p = front["prize"]
    assert p["week"] == 2 and p["status"] == "open" and p["kind"] == "piece"
    assert p["piece"]["id"] == "lantern" and p["piece"]["grade"] == 1
    assert p["piece"]["grade_name"] == "Fine"
    assert p["worth"] == 360 + 720 and p["mine"] is None
    assert "Fine Brass Lantern" in p["line"]
    await _grant(game, ann, coins=5000)
    before = await _count_events(game)
    cart = await _ring(game, ann, "/prize")
    assert cart["status"] == "open" and cart["price_now"] == cart["open_price"] > cart["worth"]
    assert cart["rivals_total"] == len(cart["rivals"]) >= 2 and cart["can_afford"] is True
    assert all(set(r) == {"key", "who", "wants", "tell", "say"} for r in cart["rivals"])
    row = await _prize(game, cart["id"])
    for hidden in ("floor", "floor_price", "n_steps", "seed"):
        assert hidden not in cart
    assert str(row.floor_price) not in str(cart["rivals"])
    again = await _ring(game, ann, "/prize")                       # a second tap: the same cart
    assert again["id"] == cart["id"]
    assert (await _ring(game, ann, get=True))["prize"]["status"] == "running"
    # a GET is a pure read
    n = await _count_events(game)
    await _ring(game, ann, f"/prize/{cart['id']}", get=True)
    assert await _count_events(game) == n == before + 1
    # one step before the keenest rival: take it
    first = row.rivals[0]
    clock.ms = row.started_ms + (first["k"] - 1) * row.step_ms + 5
    v = await _ring(game, ann, f"/prize/{cart['id']}", get=True)
    assert v["status"] == "open" and max(r["tell"] for r in v["rivals"]) == 2
    price = v["price_now"]
    assert price == row.open_price - row.step * (first["k"] - 1) < row.worth
    coins = (await _row(game, ann)).coins
    worth_before = await _worth(game, ann)
    out = await _ring(game, ann, f"/prize/{cart['id']}/grab", {"price": price})
    assert out["won"] is True and out["paid"] == price and out["coins"] == coins - price
    assert (await _row(game, ann)).coins == coins - price
    assert out["piece"]["id"] == "lantern" and out["piece"]["grade"] == 1
    assert out["reveal"]["verdict"] == "beat_rival" and out["reveal"]["saved"] == row.worth - price
    assert out["reveal"]["floor"] == row.floor_price
    assert [r["price"] for r in out["reveal"]["rivals"]] == [r["price"] for r in row.rivals]
    assert out["stars"] == 3 and out["renown"] == 7
    kit = await _get(game, ann, "shop/kit")
    assert kit["grades"] == {"lantern": 1} and "lantern" in kit["equipped"]
    assert kit["perks"]["duration"] == 15
    # a bargain is a bargain on the books: worth rose by what was saved
    assert await _worth(game, ann) == worth_before + (row.worth - price)
    # one go a week
    r = await _ring(game, ann, "/prize", expect=400)
    assert "next week" in r["detail"]
    assert (await _ring(game, ann, get=True))["prize"]["status"] == "won"
    # grabbing again changes nothing
    out2 = await _ring(game, ann, f"/prize/{cart['id']}/grab", {"price": price})
    assert out2["won"] is True and (await _row(game, ann)).coins == coins - price
    # next week there is another, and since the lantern is Fine it is the week's own piece
    await _week(game, 3)
    assert (await _ring(game, ann, get=True))["prize"]["piece"]["id"] == "cat"


async def test_wait_too_long_and_a_rival_takes_the_prize(game, clock):
    ann = game["students"][0]
    await _grant(game, ann, coins=5000)
    cart = await _ring(game, ann, "/prize")
    row = await _prize(game, cart["id"])
    first = row.rivals[0]
    clock.ms = row.started_ms + first["k"] * row.step_ms + 5
    n = await _count_events(game)
    v = await _ring(game, ann, f"/prize/{cart['id']}", get=True)   # read from the clock alone
    assert v["status"] == "lost" and v["price_now"] is None and await _count_events(game) == n
    assert v["reveal"]["taken_by"]["who"]["name"] == T.FOLK[first["persona"]].name
    assert v["reveal"]["taken_by"]["price"] == first["price"]
    coins = (await _row(game, ann)).coins
    out = await _ring(game, ann, f"/prize/{cart['id']}/grab", {"price": first["price"]})
    assert out["won"] is False and out["reason"] == "rival"
    assert (await _row(game, ann)).coins == coins
    assert (await _prize(game, cart["id"])).status == "lost"
    assert (await _ring(game, ann, get=True))["prize"]["status"] == "lost"
    await _ring(game, ann, "/prize", expect=400)                   # no second go this week
    assert (await _get(game, ann, "shop/kit"))["grades"] == {}


async def test_the_prize_raises_a_piece_already_owned_and_the_last_week_sells_the_bell(
        game, clock):
    ann, ben, _ = game["students"]
    await _grant(game, ann, coins=20000)
    await _post(game, ann, "shop/kit/buy", {"id": "lantern"})
    p = (await _ring(game, ann, get=True))["prize"]
    assert p["piece"]["id"] == "lantern" and p["worth"] == 720      # the grade alone
    assert "raised to Fine" in p["line"]
    cart = await _ring(game, ann, "/prize")
    await _ring(game, ann, f"/prize/{cart['id']}/grab")             # at the opening price
    out = await _ring(game, ann, f"/prize/{cart['id']}", get=True)
    assert out["status"] == "won" and out["reveal"]["verdict"] == "over_worth"
    assert out["stars"] == 0                                        # paid over the Boutique
    assert (await _get(game, ann, "shop/kit"))["grades"] == {"lantern": 1}
    # trust round: a purse that could never finish the cart cannot spend the go
    await _set(game, ben, coins=5)
    p = (await _ring(game, ben, get=True))["prize"]
    assert p["can_call"] is False and p["short"] == p["need"] - 5 > 0 and p["save_line"]
    r = await _ring(game, ben, "/prize", expect=400)
    assert "still yours" in r["detail"]
    assert (await _ring(game, ben, get=True))["prize"]["mine"] is None      # the go is kept
    # a purse that could reach it calls; short at the grab: refused, the clock keeps running
    await _set(game, ben, coins=p["need"])
    assert (await _ring(game, ben, get=True))["prize"]["can_call"] is True
    cart = await _ring(game, ben, "/prize")
    await _set(game, ben, coins=5)
    r = await _ring(game, ben, f"/prize/{cart['id']}/grab", expect=400)
    assert "still falling" in r["detail"] and (await _row(game, ben)).coins == 5
    # week 7: the Ringmaster's Bell, a keepsake only the Ring sells
    await _week(game, 7)
    p = (await _ring(game, ann, get=True))["prize"]
    # sized to the merchant: three average rushes, never under 1,500 or over 6,000
    assert p["kind"] == "trophy" and p["piece"]["id"] == "bell_ring"
    assert p["worth"] == ring_svc.PRIZE_TROPHY_FLOOR == 1500
    assert ring_svc.short_name("Sir Percival Fopp") == "Sir Percival"
    assert ring_svc.short_name("Old Tam") == "Old Tam" and ring_svc.short_name("Mirela Voss") == "Mirela"
    await _post(game, ann, "shop/kit/buy", {"id": "bell_ring"}, expect=400)   # not for sale
    cart = await _ring(game, ann, "/prize")
    row = await _prize(game, cart["id"])
    clock.ms = row.started_ms + (row.rivals[0]["k"] - 1) * row.step_ms + 5
    out = await _ring(game, ann, f"/prize/{cart['id']}/grab")
    assert out["won"] and out["piece"]["id"] == "bell_ring"
    kit = await _get(game, ann, "shop/kit")
    bell = next(x for x in kit["pieces"] if x["id"] == "bell_ring")
    assert bell["owned"] and bell["max_grade"] == 0 and kit["perks"]["caravan"] >= 1
    # week 1 has no prize cart
    await _week(game, 1)
    assert (await _ring(game, ben, get=True))["prize"] is None
    await _ring(game, ben, "/prize", expect=400)


# -- C2: the Caravan plays for real money ---------------------------------------------------

async def _only_hold(game, who, **goods):
    async with game["session_factory"]() as db:
        async with db.begin():
            pid = uuid.UUID(who["player_id"])
            for inv in (await db.scalars(select(Inventory).where(
                    Inventory.player_id == pid))).all():
                inv.qty = 0
    await _grant(game, who, goods=goods)


async def _day(game, world_day: int, week: int | None = None):
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            world.world_day = world_day
            if week is not None:
                world.current_week = week


async def test_a_visitors_lot_is_worth_a_fifth_to_a_third_of_the_merchants_rush(game):
    alice, bob, _ = game["students"]
    await _only_hold(game, alice, bread=200)
    await _only_hold(game, bob, bread=200)
    await _rushes(game, alice, [6000, 6400, 5600])               # an average rush of 6,000
    deal = await _get(game, alice, "haggle")
    assert deal["side"] == "npc_buys" and deal["good"] == "bread" and deal["waiting"] is True
    value = deal["qty"] * deal["going"]
    assert 0.20 * 6000 - deal["going"] <= value <= 0.35 * 6000 + deal["going"]
    assert deal["stake"]["avg_rush"] == 6000 and deal["stake"]["value"] == value
    assert 19 <= deal["stake"]["share_pct"] <= 36
    assert deal["market_ref"] == deal["going"]
    # the same shop with no rush to its name gets the purse-sized lot of stage 4
    plain = await _get(game, bob, "haggle")
    purse = caravan_svc.PURSE_BASE + caravan_svc.PURSE_PER_WEEK * 2
    assert plain["qty"] <= caravan_svc.LOT_MAX
    assert plain["qty"] * plain["going"] <= purse + plain["going"] < value
    assert plain["stake"]["avg_rush"] == 0 and plain["stake"]["share_pct"] is None
    # and the deal still closes through the ledger, for the whole lot
    seated = await _post(game, alice, "haggle/open")
    coins = (await _row(game, alice)).coins
    done = await _post(game, alice, "haggle/accept", {"id": seated["id"]})
    assert done["state"] == "accepted"
    assert (await _row(game, alice)).coins == coins + done["accepted_price"] * done["qty"]
    assert done["reveal"]["room_left"] == done["reservation"] - done["accepted_price"] > 0


async def test_visitors_deal_in_the_merchants_own_chain(game):
    alice = game["students"][0]
    async with game["session_factory"]() as db:
        me = await db.get(Player, uuid.UUID(alice["player_id"]))
        world = await db.get(World, uuid.UUID(game["world_id"]))
        makes, needs = await caravan_svc.chain_of(db, world, me)
        apt = me.aptitude_good
    assert set(caravan_svc.CHAINS[apt]) <= makes
    assert needs and needs <= set(T.GOODS) and apt in needs
    # nothing worth a haggle in the pack: the visitor comes selling, and what
    # they bring is something this merchant's chain is made from
    seen = set()
    for d in range(30):
        await _day(game, 14 + d)
        await _only_hold(game, alice)
        await _set(game, alice, coins=5000)
        deal = await _get(game, alice, "haggle")
        assert deal["side"] == "npc_sells"
        seen.add(deal["good"])
        assert deal["in_chain"] is True, deal["good"]
    assert seen <= needs
    # holding both a chain good and a stranger's, the chain good is asked for most
    picks = []
    stranger = next(g for g in ("fish", "herbs") if g not in makes)
    for d in range(40):
        await _day(game, 60 + d, week=3)
        await _only_hold(game, alice, **{caravan_svc.CHAINS[apt][1]: 12, stranger: 20})
        picks.append((await _get(game, alice, "haggle"))["good"])
    assert picks.count(caravan_svc.CHAINS[apt][1]) > picks.count(stranger)


async def test_most_visitors_leave_room_past_their_opening(game):
    alice = game["students"][0]
    roomy = 0
    for d in range(60):
        await _day(game, 100 + d)
        await _only_hold(game, alice, bread=40)
        deal = await _get(game, alice, "haggle")
        async with game["session_factory"]() as db:
            world = await db.get(World, uuid.UUID(game["world_id"]))
            me = await db.get(Player, uuid.UUID(alice["player_id"]))
            row = await caravan_svc._deal(db, world, me, 0, [])
        assert row.opening < row.reservation                    # always some room
        roomy += (row.reservation - row.opening) >= 0.08 * deal["going"]
    assert roomy >= 48                                           # four in five leave real room


def test_a_grand_order_is_real_money_at_a_premium_with_a_one_day_deadline():
    assert caravan_svc.ORDER_FROM_WEEK == 2
    assert caravan_svc.ORDER_VALUE[0] >= 1.0                     # at least a whole rush
    assert 1.1 < caravan_svc.ORDER_PREMIUM[0] < caravan_svc.ORDER_PREMIUM[1] < 1.4
    assert max(caravan_svc.ORDER_OFFER_DAYS) + 1 < T.DAYS_PER_WEEK   # due inside the week
    assert list(caravan_svc.ORDER_VALUE_FLOOR) == sorted(caravan_svc.ORDER_VALUE_FLOOR)


async def _order_day(game, who) -> int:
    """The world day this week's grand order arrives for `who`."""
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        me = await db.get(Player, uuid.UUID(who["player_id"]))
        rng = caravan_svc._order_rng(world, me, int(world.current_week))
        return caravan_svc._order_week_start(world) + rng.choice(caravan_svc.ORDER_OFFER_DAYS)


async def test_the_weekly_grand_order_arrives_is_accepted_and_delivered(game):
    alice = game["students"][0]
    await _day(game, 21, week=4)                                  # the first day of a week
    assert (await _get(game, alice, "haggle"))["grand_order"] is None     # not here yet
    await _post(game, alice, "haggle/order/accept", expect=400)
    day = await _order_day(game, alice)
    await _day(game, day)
    await _rushes(game, alice, [3000, 3000])
    n = await _count_events(game)
    order = (await _get(game, alice, "haggle"))["grand_order"]
    assert await _count_events(game) == n                         # a GET never writes
    assert order["status"] == "offered" and order["id"] is None
    assert order["offered_day"] == day and order["deadline_day"] == day + 1
    assert order["days_left"] == 1 and order["closes"] == "tomorrow's close"
    async with game["session_factory"]() as db:
        me = await db.get(Player, uuid.UUID(alice["player_id"]))
        world = await db.get(World, uuid.UUID(game["world_id"]))
        makes, _ = await caravan_svc.chain_of(db, world, me)
    assert order["good_id"] in makes and order["good_id"] in T.RECIPES
    assert order["unit"] > order["market_unit"] and 15 <= order["premium_pct"] <= 35
    assert order["total"] == order["qty"] * order["unit"]
    assert 6 <= order["qty"] <= 40
    # worth a rush to a rush and a half (or the rank floor), at a premium
    assert order["total"] >= min(3000, order["qty"] * order["unit"])
    assert order["total"] >= 0.9 * 3000 or order["qty"] == 40
    assert str(order["qty"]) in order["line"] and f"{order['total']:,}" in order["line"]
    assert order["visitor"]["id"].startswith("caravan:")
    # delivering before saying yes is refused; saying yes moves no coppers
    await _post(game, alice, "haggle/order/deliver", expect=400)
    coins = (await _row(game, alice)).coins
    out = await _post(game, alice, "haggle/order/accept")
    assert out["grand_order"]["status"] == "accepted" and out["grand_order"]["id"]
    assert (await _row(game, alice)).coins == coins
    assert (out["grand_order"]["qty"], out["grand_order"]["unit"]) == (order["qty"], order["unit"])
    again = await _post(game, alice, "haggle/order/accept")
    assert again["grand_order"]["id"] == out["grand_order"]["id"]
    await _post(game, alice, "haggle/order/decline", expect=400)
    # short of the lot: refused, nothing moves
    await _only_hold(game, alice, **{order["good_id"]: order["qty"] - 1})
    r = await _post(game, alice, "haggle/order/deliver", expect=400)
    assert f"all {order['qty']} at once" in r["detail"]
    assert (await _row(game, alice)).coins == coins
    assert (await _get(game, alice, "haggle"))["grand_order"]["can_deliver"] is False
    # the whole lot, the next day (still inside the deadline): paid in full, once
    await _day(game, day + 1)
    await _only_hold(game, alice, **{order["good_id"]: order["qty"] + 3})
    view = (await _get(game, alice, "haggle"))["grand_order"]
    assert view["can_deliver"] is True and view["closes"] == "tonight's close"
    assert (await _get(game, alice, "dawn"))["caravan_order"]["status"] == "accepted"
    renown = int((await _row(game, alice)).renown or 0)
    paid = await _post(game, alice, "haggle/order/deliver")
    assert paid["paid"] == order["total"] and paid["coins"] == coins + order["total"]
    assert paid["grand_order"]["status"] == "filled" and paid["renown_gained"] == 10
    me = await _row(game, alice)
    assert me.coins == coins + order["total"] and int(me.renown) == renown + 10
    async with game["session_factory"]() as db:
        left = await db.scalar(select(Inventory.qty).where(
            Inventory.player_id == uuid.UUID(alice["player_id"]),
            Inventory.good_id == order["good_id"]))
    assert left == 3
    (ev,) = await _events(game, "grand_order_filled", alice)
    assert ev.payload["total"] == order["total"]
    await _post(game, alice, "haggle/order/deliver", expect=400)   # already paid
    assert (await _row(game, alice)).coins == coins + order["total"]


async def test_a_grand_order_not_delivered_by_the_close_is_missed_and_costs_nothing(game):
    alice, bob, _ = game["students"]
    await _day(game, 21, week=4)
    day = await _order_day(game, alice)
    await _day(game, day + 1)                                      # its last day
    order = (await _get(game, alice, "haggle"))["grand_order"]
    assert order["status"] == "offered" and order["days_left"] == 0
    await _post(game, alice, "haggle/order/accept")
    coins = (await _row(game, alice)).coins
    await _close(game)
    async with game["session_factory"]() as db:
        row = await db.scalar(select(GrandOrder).where(
            GrandOrder.player_id == uuid.UUID(alice["player_id"])))
    assert row.status == "missed" and row.settled_day == day + 1
    after = (await _row(game, alice)).coins
    assert after >= coins - 10                                     # rent at most; no penalty
    view = (await _get(game, alice, "haggle"))["grand_order"]
    assert view["status"] == "missed" and "left without them" in view["line"]
    assert (await _get(game, alice, "dawn"))["caravan_order"]["status"] == "missed"
    r = await _post(game, alice, "haggle/order/deliver", expect=400)
    assert "has gone" in r["detail"]
    # declining is remembered for the week; an order never answered just lapses
    bday = await _order_day(game, bob)
    if bday + 1 >= (await _row(game, bob)).last_active_day:        # still inside its window
        async with game["session_factory"]() as db:
            world = await db.get(World, uuid.UUID(game["world_id"]))
            today = world.world_day
        if bday <= today <= bday + 1:
            out = await _post(game, bob, "haggle/order/decline")
            assert out["grand_order"]["status"] == "declined"
            await _post(game, bob, "haggle/order/accept", expect=400)
        else:
            assert (await _get(game, bob, "haggle"))["grand_order"] is None
    # week 1 has no grand orders
    await _day(game, 3, week=1)
    assert (await _get(game, alice, "haggle"))["grand_order"] is None


# -- B6: the errand chest is a choice ---------------------------------------------------------

async def _finish_errands(game, who):
    """Freeze today's errands as one that is already done (reading the Crier),
    so the chest is ready: the chest needs every errand finished."""
    from app.models import DailyErrand

    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            pid = uuid.UUID(who["player_id"])
            d = errands_svc._DEF["crier"]
            db.add(DailyErrand(world_id=world.id, player_id=pid, world_day=world.world_day,
                               items=[{"id": f"d{world.world_day}-crier", "kind": "crier",
                                       "slot": d.slot, "target": 1,
                                       "renown": renown_svc.ERRAND_RENOWN[d.slot],
                                       "collected": False}]))
            db.add(EconEvent(world_id=world.id, world_day=world.world_day, kind="crier_read",
                             actor_player_id=pid, payload={}))


async def _chest_day(game, who, want: str) -> int:
    """Move to a day whose chest has a crate of kind `want`; returns its index."""
    for d in range(200, 400):
        await _day(game, d)
        async with game["session_factory"]() as db:
            world = await db.get(World, uuid.UUID(game["world_id"]))
            me = await db.get(Player, uuid.UUID(who["player_id"]))
            plan = errands_svc.crates(world, me, d)
        idx = next((i for i, c in enumerate(plan) if c["kind"] == want), None)
        if idx is not None:
            return idx
    raise AssertionError(f"no {want} crate in 200 days")


async def test_the_coin_crate_is_about_a_quarter_of_the_merchants_rush(game):
    alice = game["students"][0]
    idx = await _chest_day(game, alice, "coins")
    await _rushes(game, alice, [4000, 4400, 4200])               # an average rush of 4,200
    await _finish_errands(game, alice)
    view = await _get(game, alice, "errands")
    assert view["chest"]["claimable"] and view["chest"]["reveal"] is None
    offer = view["chest"]["offer"]
    assert offer[idx] == {"crate": idx, "kind": "coins", "label": "A purse of coppers",
                          "icon": "ui/coin"}
    assert "amount" not in str(offer)                             # amounts stay hidden
    coins = (await _row(game, alice)).coins
    out = await _post(game, alice, "errands/claim", {"crate": idx})
    got = out["reward"]
    assert got["kind"] == "coins" and 0.20 * 4200 - 5 <= got["amount"] <= 0.30 * 4200 + 5
    assert got["amount"] % 5 == 0 and out["coins"] == coins + got["amount"]
    assert (await _row(game, alice)).coins == coins + got["amount"]
    # the old chest paid 45 to 135 here: this one is worth opening
    assert got["amount"] > T.scaled(T.REWARDS["chest_coins"][1], 2)
    after = (await _get(game, alice, "errands"))["chest"]
    assert after["offer"] is None and after["reward"]["amount"] == got["amount"]
    assert "crates" not in after["reward"]
    assert [c["label"] for c in after["reveal"]] == [c["label"] for c in out["crates"]]
    assert len({c["kind"] for c in after["reveal"]}) == 3


async def test_a_stock_crate_and_a_kit_crate_land_through_the_ledger(game):
    alice, bob, _ = game["students"]
    idx = await _chest_day(game, alice, "stock")
    await _rushes(game, alice, [3000])
    await _finish_errands(game, alice)
    offer = (await _get(game, alice, "errands"))["chest"]["offer"][idx]
    assert offer["kind"] == "stock" and offer["label"].startswith("A crate of ")
    good = offer["good_id"]
    assert offer["icon"] == f"goods/{good}"
    async with game["session_factory"]() as db:
        held = int(await db.scalar(select(Inventory.qty).where(
            Inventory.player_id == uuid.UUID(alice["player_id"]),
            Inventory.good_id == good)) or 0)
    out = await _post(game, alice, "errands/claim", {"crate": idx})
    got = out["reward"]
    assert got["kind"] == "stock" and got["good_id"] == good
    assert 1 <= got["amount"] <= 24 and got["gained"] == got["amount"]
    assert got["label"] == (f"{got['amount']} {T.GOODS[good].name.lower()}" if got["amount"] > 1
                            else f"One lot of {T.GOODS[good].name.lower()}")
    # sized at about a fifth of a 3,000 rush at today's price
    going = (await _get(game, alice, "shop/front"))
    ref = next((x["going"] for x in going["shelves"] + going["stockable"]
                if x["good_id"] == good), None) or T.GOODS[good].anchor
    assert 0.12 * 3000 <= got["amount"] * ref <= 0.28 * 3000 + 2 * ref
    # numbers round: its `worth` is at what the Market pays (none when nobody buys)
    assert got["worth_at"] == "market_pays"
    assert got["worth"] is None or got["worth"] % got["amount"] == 0
    async with game["session_factory"]() as db:
        now = int(await db.scalar(select(Inventory.qty).where(
            Inventory.player_id == uuid.UUID(alice["player_id"]),
            Inventory.good_id == good)) or 0)
    assert now == held + got["amount"]
    (ev,) = await _events(game, "errand_chest", alice)
    assert ev.payload["kind"] == "stock" and ev.payload["good"] == good
    # a kit crate: a piece the merchant does not own, hung if there is room
    idx = await _chest_day(game, bob, "kit")
    await _finish_errands(game, bob)
    assert (await _get(game, bob, "errands"))["chest"]["offer"][idx]["label"] == \
        "Something for the shop"
    out = await _post(game, bob, "errands/claim", {"crate": idx})
    piece = out["reward"]["piece"]
    assert out["reward"]["kind"] == "kit" and piece["id"] in shopkit.PIECES
    assert shopkit.PIECES[piece["id"]]["price"] <= errands_svc.CHEST_KIT_MAX_PRICE
    kit = await _get(game, bob, "shop/kit")
    assert next(p for p in kit["pieces"] if p["id"] == piece["id"])["owned"]
    assert piece["equipped"] is True and piece["id"] in kit["equipped"]


# -- the rush: helpers ------------------------------------------------------------------------

PLAIN = dict(type="regular", persona="folk:docker", name="Big Osk", haggle=False, lowball=0.85,
             stretch=0.04, stick=0.0, rival=None, returning=False, touchy=False, upsell=False,
             second=0.7, regular=None, qty=1, good_id="bread")


async def _pin(game, sid, i, **fields):
    """Rewrite customer `i` of a session and redeal the opening on the counter."""
    async with game["session_factory"]() as db:
        async with db.begin():
            s = await db.get(RushSession, uuid.UUID(sid))
            customers = [dict(c) for c in s.customers]
            customers[i].update({**PLAIN, **fields})
            for k in ("script", "plain", "notice"):
                if k not in fields:
                    customers[i].pop(k, None)
            s.customers = customers
            l = await db.scalar(select(ShopListing).where(
                ShopListing.player_id == s.player_id,
                ShopListing.good_id == customers[i]["good_id"]))
            s.current = rush_svc._make_current(s, customers[i], l.price, l.qty)
            return s.current


async def _act(game, who, sid, i, action, expect=200, **more):
    return await _post(game, who, "shop/rush/act",
                       {"session_id": sid, "i": i, "action": action, **more}, expect=expect)


async def _tokens(game, who, n=1, reason="dev"):
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            me = await db.get(Player, uuid.UUID(who["player_id"]))
            return await rush_svc.grant_bell_token(db, world, me, reason, n=n)


async def _day_one_done(game, who, **stock):
    """Burn the merchant's opening day (grand opening and encore) and close it."""
    await _stock(game, who, **stock)
    for _ in range(2):
        s = await _post(game, who, "shop/rush")
        await _post(game, who, "shop/rush/finish", {"session_id": s["session_id"]})
    await _close(game)


async def _session(game, sid) -> RushSession:
    async with game["session_factory"]() as db:
        return await db.get(RushSession, uuid.UUID(sid))


async def _bare(game, who, good="bread", price=150):
    """Take the shelf down and empty the pack: a shop with nothing of its own
    to sell, which is who a supplier leaves a crate for."""
    await _post(game, who, "shop", {"good_id": good, "price": price, "qty": 0})
    async with game["session_factory"]() as db:
        async with db.begin():
            for inv in (await db.scalars(select(Inventory).where(
                    Inventory.player_id == uuid.UUID(who["player_id"])))).all():
                inv.qty = 0


# -- B5: a reason to hold a bell token --------------------------------------------------------

async def test_a_crate_rides_on_a_free_rush_before_any_token(game):
    """Trust round: a crate never costs a bell token while a free rush waits."""
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)          # day two: its free rush is waiting
    await _bare(game, alice)
    await _tokens(game, alice, 1)
    st = (await _get(game, alice, "shop/front"))["rush"]
    assert st["free_left"] == 1 and st["consignment"] is not None
    assert st["needs_token"] is False
    s = await _post(game, alice, "shop/rush", {"use_token": True, "consign": True})
    assert not s.get("token_spent") and s["tokens"]["held"] == 1


async def test_a_token_rung_with_bare_shelves_brings_a_consignment_crate(game, monkeypatch):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    monkeypatch.setattr(rush_svc, "rush_limit", lambda p: 0)    # today's free rush is used
    await _bare(game, alice)                                   # shelves bare, pack empty
    front = await _get(game, alice, "shop/front")
    in_pack = {g["good_id"]: g["held"] for g in front["stockable"]}
    st = front["rush"]
    assert st["available"] is False and st["consignment"] is None                 # no token yet
    await _tokens(game, alice, 2)
    n = await _count_events(game)
    st = (await _get(game, alice, "shop/front"))["rush"]
    assert await _count_events(game) == n                                         # a pure read
    crate = st["consignment"]
    assert st["available"] is True and st["reason"] is None and st["needs_token"] is True
    assert crate["good_id"] == "bread" and crate["supplier"]["id"] in T.GOOD_SELLERS["bread"]
    assert rush_svc.CONSIGN_UNITS[0] <= crate["qty"] <= rush_svc.CONSIGN_UNITS[1]
    going = (await _get(game, alice, "shop/front"))["shelves"][0]["going"]
    # numbers round: the crate ships at the day's one tag, and the supplier's
    # wholesale follows it (at least a fifth under going, at least 3/4 of the tag)
    tag = (await _get(game, alice, "shop/front"))["shelves"][0]["suggest"]["tag"]
    assert crate["suggest_tag"] == max(tag, crate["wholesale"] + 1)
    assert crate["wholesale"] == rush_svc.crate_wholesale(going, tag) < crate["suggest_tag"]
    assert crate["wholesale"] >= round(going * 0.8)
    assert crate["owed_if_all_sell"] == crate["qty"] * crate["wholesale"]
    assert str(crate["qty"]) in crate["line"] and crate["supplier"]["name"] in crate["line"]
    # a plain start still says the shelves are bare; the crate must be asked for
    await _post(game, alice, "shop/rush", {"use_token": True}, expect=400)
    held_before = (await _get(game, alice, "shop/regulars"))["tokens"]["held"]
    coins = (await _row(game, alice)).coins
    s = await _post(game, alice, "shop/rush", {"use_token": True, "consign": True})
    assert s["token_spent"] and s["consignment"]["qty"] == crate["qty"]
    assert s["tokens"]["held"] == held_before - 1
    assert [{k: x[k] for k in ("good_id", "price", "qty")} for x in s["shelves"]] == [
        {"good_id": "bread", "price": crate["suggest_tag"], "qty": crate["qty"]}]
    # numbers round: the counter carries the day's one tag, the crate's own tag
    assert s["shelves"][0]["suggest"]["tag"] == crate["suggest_tag"] or (
        crate["suggest_tag"] == crate["wholesale"] + 1)
    assert (await _row(game, alice)).coins == coins               # nothing is paid up front
    sid = s["session_id"]
    # the crate is the supplier's: it cannot be taken down into the pack mid-rush
    r = await _post(game, alice, "shop", {"good_id": "bread", "price": 150, "qty": 0}, expect=400)
    assert "supplier's until the rush is over" in r["detail"]
    # sell three at the tag, then close the shop
    tag = crate["suggest_tag"]
    for i in range(3):
        await _pin(game, sid, i, budget=tag * 2)
        r = await _act(game, alice, sid, i, "ring")
        assert r["result"]["sold"] and r["result"]["price"] == tag
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    c = reveal["consignment"]
    assert (c["sold"], c["returned"]) == (3, crate["qty"] - 3)
    assert c["owed"] == c["paid"] == 3 * crate["wholesale"] and c["short"] == 0
    assert c["kept"] == 3 * tag - 3 * crate["wholesale"] > 0
    assert "3 sold" in c["line"] and "went back on the cart" in c["line"]
    # the purse holds exactly what the counter took, less what the supplier is owed
    assert (await _row(game, alice)).coins == coins + 3 * tag - 3 * crate["wholesale"]
    # what did not sell went back: the shelf is bare again and nothing reached the pack
    front = await _get(game, alice, "shop/front")
    assert front["shelves"][0]["qty"] == 0
    assert {g["good_id"]: g["held"] for g in front["stockable"]} == in_pack
    (ev,) = await _events(game, "consignment_settled", alice)
    assert ev.payload["sold"] == 3 and ev.payload["paid"] == 3 * crate["wholesale"]
    # Pip is not told the crate "sold out": the units that went back were unsold
    row = await _session(game, sid)
    assert (row.question or {}).get("shape") != "sold_out_cheap"
    assert reveal["curves"]["bread"]["your_units"] == 3
    # settled once: reading the reveal again changes nothing
    again = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert again["consignment"]["paid"] == c["paid"]
    assert (await _row(game, alice)).coins == coins + 3 * tag - 3 * crate["wholesale"]
    # a crate is for a bare shop
    await _stock(game, alice, qty=5)
    r = await _post(game, alice, "shop/rush", {"use_token": True, "consign": True}, expect=400)
    assert "bare shop" in r["detail"]


async def test_a_crate_left_open_is_settled_by_the_close_before_the_night_shoppers(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _bare(game, alice)
    await _tokens(game, alice, 1)
    s = await _post(game, alice, "shop/rush", {"use_token": True, "consign": True})
    qty = s["consignment"]["qty"]
    coins = (await _row(game, alice)).coins
    nights = len([e for e in await _events(game, "shop_sale", alice)
                  if e.payload.get("via") == "overnight" and e.payload.get("qty")])
    await _close(game)                                            # she never came back
    row = await _session(game, s["session_id"])
    assert row.status == "finished" and row.context["consign"]["settled"] is True
    assert row.context["consign"]["returned"] == qty and row.context["consign"]["owed"] == 0
    async with game["session_factory"]() as db:
        shelf = await db.scalar(select(ShopListing).where(
            ShopListing.player_id == uuid.UUID(alice["player_id"]),
            ShopListing.good_id == "bread"))
    assert shelf.qty == 0                                         # nothing sold overnight
    assert len([e for e in await _events(game, "shop_sale", alice)
                if e.payload.get("via") == "overnight" and e.payload.get("qty")]) == nights
    assert (await _row(game, alice)).coins == coins - 10          # the night's rent, no more


async def test_a_token_earned_with_a_full_rope_becomes_effort_or_renown(game):
    alice = game["students"][0]
    out = await _tokens(game, alice, 3)
    assert out["granted"] == 3 and "converted" not in out
    await _set(game, alice, effort=10)
    out = await _tokens(game, alice, 1, reason="chest")
    assert out["granted"] == 0 and out["capped"] is True
    assert out["converted"]["kind"] == "effort" and out["converted"]["amount"] == 5
    assert "rope is full" in out["converted"]["line"]
    assert (await _row(game, alice)).effort == 15
    # rested already: the token becomes renown instead (never nothing)
    await _set(game, alice, effort=T.BALANCE["effort_cap"])
    renown = int((await _row(game, alice)).renown or 0)
    out = await _tokens(game, alice, 1, reason="streak")
    assert out["converted"] == {"kind": "renown", "amount": 5, "effort": 0, "renown": 5,
                                "line": "Your rope is full, so the token became 5 renown."}
    me = await _row(game, alice)
    assert int(me.renown) == renown + 5 and me.effort == T.BALANCE["effort_cap"]
    assert (await _get(game, alice, "shop/regulars"))["tokens"]["held"] == 3
    assert len(await _events(game, "bell_token_converted", alice)) == 2


# -- B7: seconds that count -------------------------------------------------------------------

def _queue(perks: dict, seed: int = 1) -> list[dict]:
    ctx = {"going": {"bread": {"going": 150}}, "conditions": []}
    full = {**shopkit.PERK_ZERO, **perks}
    return rush_svc._deal(random.Random(seed), ctx, {"bread": 99}, full,
                          {"bread": {"name": "the Market", "price": 150}})


def test_every_five_seconds_of_clock_brings_a_closing_time_customer():
    assert rush_svc.CLOSING_EVERY_S == 5 and rush_svc.CUSTOMER_CAP == 24
    for seed in range(20):
        base = _queue({}, seed)
        assert len(base) in (10, 11) and not any(c.get("closing") for c in base)
        for secs, extra in ((5, 1), (10, 2), (15, 3), (20, 4)):
            q = _queue({"duration": secs}, seed)
            closing = [c for c in q if c.get("closing")]
            assert len(closing) == extra and q[-extra:] == closing      # seated last
            assert len(q) == len(base) + extra
            assert all(c["type"] != "caravan" for c in closing)
        # no face twice in one rush, closing-time customers included
        q = _queue({"duration": 20, "walk_ins": 6}, seed)
        faces = [c["persona"] for c in q]
        assert len(faces) == len(set(faces)), sorted(faces)
    # even a fully dressed shop keeps seats for the customers its clock pieces bring
    caps = shopkit.PERK_CAPS
    full = _queue({k: caps[k] for k in ("walk_ins", "flush", "regulars", "caravan", "duration")})
    assert len(full) == rush_svc.CUSTOMER_CAP
    assert sum(1 for c in full if c.get("closing")) == caps["duration"] // 5


async def test_the_start_payload_says_how_the_clock_was_spent(game):
    alice = game["students"][0]
    await _grant(game, alice, coins=5000)
    await _stock(game, alice, qty=40)
    await _post(game, alice, "shop/kit/buy", {"id": "lantern"})
    s = await _post(game, alice, "shop/rush")
    assert s["duration_s"] == 70 and s["closing_customers"] == 2
    assert s["customers_total"] == 12 and s["pace_s"] == round(70 * 0.9 / 12, 2)
    assert s["customer"]["closing"] is False and s["customer"]["arrive_s"] == 0.0
    row = await _session(game, s["session_id"])
    assert [bool(c.get("closing")) for c in row.customers][-2:] == [True, True]


# -- D: fresh faces and first minutes ---------------------------------------------------------

def test_eight_new_townsfolk_shop_at_the_counter_with_lines_of_their_own():
    new = {"folk:beekeeper": "shopper", "folk:lamplighter": "regular", "folk:mother": "thrifty",
           "folk:painter": "shopper", "folk:stable_lad": "regular", "folk:ratcatcher": "thrifty",
           "folk:clockmaker": "flush", "folk:dandy": "flush"}
    for pid, typ in new.items():
        assert pid in T.FOLK and T.FOLK[pid].portrait == "folk/" + pid.split(":")[1]
        assert rushfolk.PERSONA_TYPE[pid] == typ
        assert rushfolk.NEW_FOLK_BUYS[pid]
        for g in rushfolk.NEW_FOLK_BUYS[pid]:
            assert pid in rushfolk.RUSH_BUYERS[g] and pid not in T.GOOD_BUYERS.get(g, ())
    # every townsperson has two or three lines nobody else says
    for pid, typ in rushfolk.PERSONA_TYPE.items():
        if typ == "caravan":
            continue
        own = [line for (who, _key), lines in rushfolk.PERSONA_LINES.items() if who == pid
               for line in lines]
        assert len(own) >= 2, pid
    everyone = [line for lines in rushfolk.PERSONA_LINES.values() for line in lines]
    assert len(everyone) == len(set(everyone))
    for line in everyone + [l for ls in rushfolk.NOTICE_LINES.values() for l in ls]:
        assert "\u2014" not in line and len(line) <= 120
    # the new faces are dealt: a big enough crowd for the right good meets them
    met = set()
    for seed in range(60):
        ctx = {"going": {"tools": {"going": 270}}, "conditions": []}
        q = rush_svc._deal(random.Random(seed), ctx, {"tools": 99},
                           {**shopkit.PERK_ZERO, "walk_ins": 6},
                           {"tools": {"name": "the Market", "price": 270}})
        met |= {c["persona"] for c in q}
    assert set(new) <= met


def test_a_named_face_keeps_one_purse_character_per_good():
    secret = "world-secret"
    osk_bread = rushfolk.purse_character(secret, "folk:docker", "bread", "regular")
    assert osk_bread == rushfolk.purse_character(secret, "folk:docker", "bread", "regular")
    assert osk_bread != rushfolk.purse_character(secret, "folk:docker", "tools", "regular")
    assert osk_bread != rushfolk.purse_character("another-world", "folk:docker", "bread", "regular")
    # day to day the purse wobbles a little around the character, not across the crowd
    draws = [rushfolk.draw_budget(random.Random(d), 150, "bread", "regular", character=osk_bread)
             for d in range(200)]
    free = [rushfolk.draw_budget(random.Random(d), 150, "bread", "regular") for d in range(200)]
    def spread(xs):                      # the middle 80% of the purses, over the median
        xs = sorted(xs)
        return (xs[len(xs) * 9 // 10] - xs[len(xs) // 10]) / xs[len(xs) // 2]

    assert spread(draws) < 0.62 * spread(free)
    # ... and the crowd as a whole is spread as before (the two parts add up)
    assert abs(rushfolk.CHARACTER_SHARE ** 2 + rushfolk.DAILY_SHARE ** 2 - 1.0) < 0.01
    # (over many worlds: one world's seven regulars are seven draws, not a curve)
    crowd = []
    for w in range(60):
        for p in rushfolk.personas_of("regular"):
            ch = rushfolk.purse_character(f"world{w}", p, "bread", "regular")
            crowd += [rushfolk.draw_budget(random.Random(f"{w}{p}{d}"), 150, "bread", "regular",
                                           character=ch) for d in range(4)]
    assert 0.85 * spread(free) <= spread(crowd) <= 1.18 * spread(free)


def test_the_type_chip_never_contradicts_the_purse_tell():
    plain = {t[0] for ts in rushfolk.PURSE_TELLS.values() for t in ts}
    for seed in range(300):
        for bucket in ("plenty", "deep"):
            t = rushfolk.purse_tell("thrifty", "folk:monk", bucket, f"s{seed}", honest=True)
            # a penny-pincher with room never shows a fat purse or an open one
            assert t["id"] in ("purse_deeper_than_it_looks", "eyeing_dear_shelf"), t
            assert t["id"] not in plain
        t = rushfolk.purse_tell("flush", "folk:nobleman", "tight", f"s{seed}", honest=True)
        assert t["id"] == "light_pocket"          # a big spender never counts coppers out
    # the cue still says how much room there is: the skilled reader can use it
    assert rushfolk.purse_tell("thrifty", "folk:monk", "deep", "x", honest=True)["id"] != \
        rushfolk.purse_tell("thrifty", "folk:monk", "plenty", "x", honest=True)["id"]


async def test_the_grand_opening_clock_waits_for_a_coached_customer(game, monkeypatch):
    alice = game["students"][0]
    await _stock(game, alice, qty=30)
    s = await _post(game, alice, "shop/rush")
    assert s["grand_opening"] and s["customer"]["hold_clock"] is True and s["time_left_s"] == 60
    sid = s["session_id"]
    real = rush_svc._now
    from datetime import timedelta

    # forty seconds reading the first customer: the clock has not moved
    monkeypatch.setattr(rush_svc, "_now", lambda: real() + timedelta(seconds=40))
    v = await _get(game, alice, f"shop/rush/{sid}")
    assert v["time_left_s"] == 60 and v["customer"]["hold_clock"] is True
    r = await _act(game, alice, sid, 0, "ring")
    assert r["result"]["sold"] and r["time_left_s"] == 60          # the held seconds came back
    assert r["customer"]["hold_clock"] is True                    # the second coached customer
    monkeypatch.setattr(rush_svc, "_now", lambda: real() + timedelta(seconds=70))
    r = await _act(game, alice, sid, 1, "ring")
    assert r["time_left_s"] == 60
    r = await _act(game, alice, sid, 2, "ring")
    assert r["customer"]["hold_clock"] is False                   # the fourth is on the clock
    monkeypatch.setattr(rush_svc, "_now", lambda: real() + timedelta(seconds=90))
    r = await _act(game, alice, sid, 3, "next")
    assert 39 <= r["time_left_s"] <= 41                           # twenty seconds really ran
    row = await _session(game, sid)
    assert 69 <= row.context["held_s"] <= 71
    # a coached customer cannot hold the clock for ever
    assert rush_svc.HOLD_MAX_S == 120 and rush_svc.HOLD_TOTAL_S == 360
    # the grand opening's question is a plain recall of who paid
    monkeypatch.setattr(rush_svc, "_now", real)
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert reveal["void"] is False and reveal["question"]["shape"] == "counter_recall"
    assert "paid your" in reveal["question"]["prompt"]
    assert not any(ch.isdigit() for ch in reveal["question"]["choices"][0].replace(
        str(reveal["question"]["context"]["tag"]), ""))


async def test_a_too_dear_tag_can_be_called_back_once_and_it_is_a_gamble(game):
    """Trust round, directive 3: a callback is settled on the spot. Within the
    customer's limit it rings up at exactly the agreed price with no ask round
    after it; over the limit they walk. The tag never moves either way, the
    suggestion is a read (never `sure`) with a tell, and nobody who could not
    pay what the Market pays is called back."""
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    await _stock(game, alice, price=400, qty=20)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    floor = rush_svc._callback_floor(await _session(game, sid), "bread")
    cur = await _pin(game, sid, 0, budget=floor + 20)
    assert cur["kind"] == "walk"
    v = await _get(game, alice, f"shop/rush/{sid}")
    cust = v["customer"]
    assert cust["actions"] == ["next", "lower"]                   # the old first button is still first
    low = cust["opening"]["lower"]
    assert low["sure"] is False and low["shelf_tag_moves"] is False and low["min"] == 1
    assert low["odds"] in ("good", "even", "long") and low["tell"]
    assert floor <= low["suggest"] < 400
    for bad in (None, 400, 500, 0):
        await _act(game, alice, sid, 0, "lower", expect=400, **({"price": bad} if bad is not None else {}))
    # within their limit: sold on the spot at the agreed price, next customer up
    r = await _act(game, alice, sid, 0, "lower", price=floor + 20)
    res = r["result"]
    assert res["sold"] and res["price"] == floor + 20 and res["callback"] == "took"
    assert res["coins"] == (floor + 20) * res["qty"] and str(floor + 20) in res["line"]
    assert r["customer"]["i"] == 1                                # no second ask round
    assert r["shelves"][0]["price"] == 400                        # the tag on the shelf did not move
    assert r["customer"]["tag"] == 400                            # the next customer meets the tag
    # over their limit: refused, and the customer is lost
    await _pin(game, sid, 1, budget=floor + 5)
    r = await _act(game, alice, sid, 1, "lower", price=floor + 6)
    assert r["result"]["sold"] is False and r["result"]["callback"] == "refused"
    assert r["result"]["coins"] == 0 and r["customer"]["i"] == 2
    assert r["shelves"][0]["price"] == 400
    # somebody who could only pay under what the Market pays is let go: no callback
    cur = await _pin(game, sid, 2, budget=floor - 1)
    assert cur["kind"] == "walk" and "lower" not in cur
    row = await _session(game, sid)
    assert [e["price"] for e in row.tag_log if e["i"] >= 0] == []
    assert [x["callback"] for x in row.results] == ["took", "refused"]


def test_a_callback_is_refused_about_a_third_of_the_time():
    """The suggestion is a read through a noisy tell, not the customer's limit."""
    import random as _r
    rng = _r.Random(5)
    took = n = 0
    for k in range(3000):
        tag = 200
        cap = int(tag * rng.uniform(0.45, 0.99))
        c = {"i": k, "type": rng.choice(["regular", "thrifty", "flush", "shopper"]),
             "budget": cap, "rival": None, "good_id": "bread"}
        s = RushSession(seed=f"cb{k}", context={"going": {"bread": 80}})
        low = rush_svc._lower_to(s, c, tag)
        if low is None:
            continue
        n += 1
        took += int(low["suggest"] <= cap)
    assert n > 2000 and 0.55 <= took / n <= 0.8


async def test_one_customer_a_rush_notices_something_the_shopkeeper_did(game):
    alice = game["students"][0]
    await _post(game, alice, "profile", {"shop_name": "The Rosy Loaf"})
    await _day_one_done(game, alice, qty=40)
    await _grant(game, alice, coins=3000)
    await _post(game, alice, "shop/kit/buy", {"id": "awning_striped"})
    s = await _post(game, alice, "shop/rush")
    row = await _session(game, s["session_id"])
    noticing = [c for c in row.customers if c.get("notice")]
    assert len(noticing) == 1
    c = noticing[0]
    assert c["notice"]["kind"] in rushfolk.NOTICE_KINDS
    assert c["type"] != "caravan" and not c.get("regular")
    # walk the queue to that customer and read what they say
    out, said = s, None
    for _ in range(30):
        cust = out.get("customer")
        if not cust:
            break
        if cust["i"] == c["i"]:
            said = cust
            break
        out = await _act(game, alice, s["session_id"], cust["i"], "next")
    assert said is not None
    if said["opening"]["kind"] == "buy":
        assert said["opening"]["noticed"] == c["notice"]["kind"]
        assert ("Striped Awning" in said["opening"]["line"]
                or "The Rosy Loaf" in said["opening"]["line"])
    # everybody else says their own line and notices nothing
    first = s["customer"]
    if first["i"] != c["i"]:
        assert first["opening"]["noticed"] is None


async def test_one_tag_recommendation_per_shelf_knows_the_stock(game):
    alice = game["students"][0]
    await _day_one_done(game, alice, good="bread", qty=40)
    await _grant(game, alice, goods={"flour": 30})
    front = await _get(game, alice, "shop/front")
    pays = {g["good_id"]: g for g in (await _get(game, alice, "shop/pays"))["goods"]}
    shelf = next(x for x in front["shelves"] if x["good_id"] == "bread")
    full = shelf["suggest"]
    # numbers round: no crowd of her own yet (today's rush never counts), so
    # Pip reads the walk-ins: never under what stalls sell at
    assert full["source"] == "walk_ins" and full["confidence"] == "rough"
    assert pays["bread"]["suggest"] == full["tag"] and pays["bread"]["suggest_line"] == full["line"]
    assert "in 10 can pay" in full["line"] and full["qty"] >= 2
    if shelf["market_asks"]:
        assert full["tag"] >= shelf["market_asks"]
    # a good in the pack: advised as a rush's worth, never the whole pack
    flour = next(x for x in front["stockable"] if x["good_id"] == "flour")
    assert flour["suggest"]["qty"] <= flour["held"] and flour["suggest"]["qty"] < 30
    assert pays["flour"]["suggest"] == flour["suggest"]["tag"]
    # the tag is one per good per day: three loaves out, or four, the same tag
    for qty in (3, 4):
        await _post(game, alice, "shop", {"good_id": "bread", "price": 150, "qty": qty})
        front = await _get(game, alice, "shop/front")
        now = next(x for x in front["shelves"] if x["good_id"] == "bread")["suggest"]
        pays = {g["good_id"]: g for g in (await _get(game, alice, "shop/pays"))["goods"]}
        assert now["tag"] == full["tag"] and now["basis"] == full["basis"]
        assert now["crowd"] == full["crowd"]
        assert pays["bread"]["suggest"] == full["tag"]
    # the counter and the reveal show the same object, unchanged by the rush
    s = await _post(game, alice, "shop/rush")
    assert next(x for x in s["shelves"] if x["good_id"] == "bread")["suggest"]["tag"] == full["tag"]
    await _pin(game, s["session_id"], 0, budget=400)
    await _act(game, alice, s["session_id"], 0, "ring")
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": s["session_id"]})
    nxt = reveal["curves"]["bread"]["suggest_next"]
    front = await _get(game, alice, "shop/front")
    assert nxt == next(x for x in front["shelves"] if x["good_id"] == "bread")["suggest"]
    assert nxt["tag"] == full["tag"]


def test_the_scarce_recommendation_climbs_only_when_buyers_outnumber_the_shelf():
    plenty = rushfolk.recommend_tag(22, "ore", None, units=40, crowd=10)
    few = rushfolk.recommend_tag(22, "ore", None, units=4, crowd=10)
    one = rushfolk.recommend_tag(22, "ore", None, units=1, crowd=10)
    assert plenty == {"tag": rushfolk.sensible_tag(22, "ore"), "why": "most",
                      "can_pay_pct": plenty["can_pay_pct"]}
    assert few["why"] == "scarce" and few["tag"] > plenty["tag"]
    assert one["tag"] >= few["tag"] and 32 <= one["can_pay_pct"] <= few["can_pay_pct"]
    assert rushfolk.recommend_tag(22, "ore")["tag"] == plenty["tag"]       # no shelf: the plain tag


# -- finding 5: the levy is charged on shop sales ------------------------------------------

async def _levy(game, good: str, per_unit: int):
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            rules = dict(world.market_rules or {})
            rules["taxes"] = {**(rules.get("taxes") or {}), good: per_unit}
            world.market_rules = rules


async def test_a_levy_is_paid_on_counter_overnight_and_shop_row_sales(game):
    alice, bob, _ = game["students"]
    await _day_one_done(game, alice, qty=40)
    await _levy(game, "bread", 23)
    await _stock(game, alice, price=150, qty=40)
    sid = (await _post(game, alice, "shop/rush"))["session_id"]
    coins = (await _row(game, alice)).coins
    await _pin(game, sid, 0, budget=400, qty=2)
    r = await _act(game, alice, sid, 0, "ring")
    assert r["result"]["coins"] == 300 and r["result"]["levy"] == {"per_unit": 23, "coins": 46}
    assert (await _row(game, alice)).coins == coins + 300 - 46
    assert r["revenue"] == 300                                    # takings are what was paid
    await _pin(game, sid, 1, budget=100)
    walked = await _act(game, alice, sid, 1, "next")
    assert walked["result"]["levy"] is None
    reveal = await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    assert reveal["levy"]["coins"] == 46 and reveal["levy"]["per_unit"] == {"bread": 23}
    assert "46" in reveal["levy"]["line"]
    sale = [e.payload for e in await _events(game, "shop_sale", alice)
            if e.payload.get("via") == "rush" and e.payload.get("qty") == 2][-1]
    assert sale["tax"] == 46 and sale["tax_per_unit"] == 23
    # Shop Row: the seller pays it there too
    await _grant(game, bob, coins=2000)
    coins = (await _row(game, alice)).coins
    bob_coins = (await _row(game, bob)).coins
    await _post(game, bob, f"shops/{alice['player_id']}/buy", {"good_id": "bread", "qty": 2})
    assert (await _row(game, bob)).coins == bob_coins - 300
    assert (await _row(game, alice)).coins == coins + 300 - 46
    # an untaxed good pays nothing
    await _stock(game, alice, good="flour", price=70, qty=5)
    coins = (await _row(game, alice)).coins
    await _post(game, bob, f"shops/{alice['player_id']}/buy", {"good_id": "flour", "qty": 1})
    assert (await _row(game, alice)).coins == coins + 70


async def test_the_overnight_levy_shows_in_the_dawn_till(game):
    alice = game["students"][0]
    await _levy(game, "bread", 23)

    async def night(db, world):
        from app.services import shops as shops_svc

        return await shops_svc.run_retail_demand(db, world, random.Random(5))

    await _stock(game, alice, price=100, qty=30)                  # cheap: the night will buy
    before = (await _row(game, alice)).coins
    await _close(game)
    sales = [e.payload for e in await _events(game, "shop_sale", alice)
             if e.payload.get("via") == "overnight" and e.payload.get("qty")]
    assert sales, "the overnight shoppers bought nothing at 100"
    units = sum(s["qty"] for s in sales)
    assert all(s["tax"] == 23 * s["qty"] for s in sales)
    till = (await _get(game, alice, "dawn"))["till"]
    assert till["levy"] == {"coins": 23 * units, "rush": 0}
    assert till["total"] == 100 * units
    assert (await _row(game, alice)).coins == before + (100 - 23) * units - till["rent"]["coins"]
    # the lease share is taken on what the customers paid, not on what the Crown left
    assert till["rent"]["takings"] == 100 * units


# -- finding 2: the surplus question is only asked when it is true ---------------------------

def _fact(i, budget, outcome="bought", tag=10, good="wool"):
    return {"i": i, "name": f"C{i}", "type": "regular", "good_id": good, "qty": 1,
            "budget": budget, "purse": budget, "outcome": outcome,
            "sold_qty": 1 if outcome == "bought" else 0,
            "paid": tag if outcome == "bought" else 0, "action": "ring", "kind": "buy",
            "tag": tag, "rival": None, "ask": None, "push": None, "upsell": None,
            "second": 0.7, "returning": False}


def _facts_for(customers, stock, left, tag=10, good="wool"):
    return {"customers": customers, "stock_start": {good: stock}, "stock_end": {good: left},
            "tags": {good: [tag]}, "going": {good: 8}, "names": {g: T.GOODS[g].name for g in T.GOODS},
            "perks": dict(shopkit.PERK_ZERO), "equipped": [], "reason": "no_more", "unmet": 0}


def test_forty_fleeces_and_eight_buyers_is_about_buyers_not_the_tag():
    # the professor's rush: 49 wool out, 8 people wanted wool, all of them could pay
    came = [_fact(i, b) for i, b in enumerate((14, 13, 13, 12, 12, 11, 11, 10))]
    facts = _facts_for(came, stock=49, left=41)
    assert rq.left_on_shelf(facts, random.Random(1)) is None      # "a lower tag would clear it": false
    q = rq.few_buyers(facts, random.Random(1))
    assert q["context"] == {"good_id": "wool", "tag": 10, "demanded": 8, "supplied": 49,
                            "left": 41, "came": 8}
    assert "8 people came in for wool" in q["prompt"] and "41 are still on the shelf" in q["prompt"]
    assert q["choices"][0].startswith("No:") and len(q["why_wrong"]) == 4
    assert rq.SHAPES["few_buyers"] == "ch3-demand-vs-qd"
    built = [rq.build_question(facts, f"s{k}", "abcd1234") for k in range(30)]
    assert all(b is None or b["shape"] != "left_on_shelf" for b in built)
    assert any(b and b["shape"] == "few_buyers" for b in built)
    # two more looked at the tag and left: now a lower tag really would have sold more
    priced_out = came + [_fact(8, 9, "walked"), _fact(9, 7, "walked")]
    for c in priced_out[8:]:
        c["kind"] = "walk"
    facts = _facts_for(priced_out, stock=49, left=41)
    q = rq.left_on_shelf(facts, random.Random(1))
    assert q and q["choices"][0].endswith("a lower tag would sell more of it")
    assert "would have taken 10 at most" in q["explanation"]
    assert rq.few_buyers(facts, random.Random(1)) is None


# -- B8: late-term works ----------------------------------------------------------------------

def test_works_run_in_chain_order_and_say_what_they_return_before_the_bell():
    depth = production_svc.chain_depth
    assert [depth(g) for g in ("grain", "ore", "flour", "iron", "bread", "tools")] == \
        [0, 0, 1, 1, 2, 2]
    assert production_svc.TERM_LAST_DAY == 48 and production_svc.SCRAP_PCT == 30

    class W:
        world_day, current_week = 44, 7

    assert production_svc.nights_left(W) == 5
    t = production_svc.works_term(W, "bakery", 1)
    assert t == {"nights_left": 5, "cost": 1300, "net_a_night": 220, "returns": 1490,
                 "scrap": 390, "pays_back": True,
                 "line": "5 nights left: about 1,490 back on 1,300, 390 of it scrap at the "
                         "final bell."}
    W.world_day = 47
    late = production_svc.works_term(W, "bakery", 1)
    assert late["nights_left"] == 2 and late["pays_back"] is False and late["returns"] == 830
    # a tier is judged on what IT adds, not on the whole works
    W.world_day = 39
    up = production_svc.works_term(W, "bakery", 2)
    assert up["net_a_night"] == 550 - 220 and up["cost"] == 3300
    view = production_svc.term_view(W)
    assert view["nights_left"] == 10 and view["scrap_pct"] == 30
    assert set(view["works"]) == set(T.FACILITIES) and len(view["works"]["farm"]) == 3
    W.world_day = 60
    assert production_svc.nights_left(W) == 0


async def test_the_mine_feeds_the_smelter_the_same_night_whatever_was_built_first(game):
    from app.models import Facility

    alice = game["students"][0]
    await _grant(game, alice, coins=9000)
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            world.current_week = 4
            pid = uuid.UUID(alice["player_id"])
            # built in the "wrong" order: the smelter first, then the mine
            db.add(Facility(world_id=world.id, player_id=pid, kind="smelter", tier=1,
                            workers=0, active=True))
            await db.flush()
            db.add(Facility(world_id=world.id, player_id=pid, kind="mine", tier=1,
                            workers=0, active=True))
    await _close(game)
    made = {e.payload["kind"]: e.payload["qty"] for e in await _events(game, "production", alice)}
    assert made.get("mine", 0) > 0
    assert made.get("smelter", 0) > 0, "the smelter sat idle though the mine ran the same night"
    state = (await game["client"].get(_url(game, "state"), headers=hdr(alice["token"]))).json()
    term = state["world"]["term"]
    assert term["last_day"] == 48 and term["nights_left"] == 48 - state["world"]["day"] + 1
    assert term["works"]["mine"][0]["cost"] == 400


async def test_at_the_final_bell_every_works_pays_its_scrap_value_once(game):
    from app.models import Facility

    alice, bob, _ = game["students"]
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            world.world_day, world.current_week = 47, 7
            db.add(Facility(world_id=world.id, player_id=uuid.UUID(alice["player_id"]),
                            kind="farm", tier=2, workers=0, active=False))
    await _close(game)                                            # day 47: not the last
    assert await _events(game, "works_scrapped") == []
    coins = (await _row(game, alice)).coins
    bob_coins = (await _row(game, bob)).coins
    await _close(game)                                            # day 48: the final bell
    (ev,) = await _events(game, "works_scrapped", alice)
    scrap = (450 + 1100) * 30 // 100
    assert ev.payload["coins"] == scrap == 465 and ev.payload["kind"] == "farm"
    assert (await _row(game, alice)).coins == coins + scrap
    assert (await _row(game, bob)).coins == bob_coins             # no works, no scrap
    await _close(game)
    assert len(await _events(game, "works_scrapped")) == 1        # once
