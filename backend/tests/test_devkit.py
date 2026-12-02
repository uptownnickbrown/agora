"""The playtest kit: grant, presets, close, tick, week, scenes. Dev and test
servers only, and provably absent everywhere else."""
import uuid

import pytest
from fastapi import FastAPI
from sqlalchemy import func, select

from app import template as T
from app.api import dev as dev_api
from app.config import get_settings
from app.models import DbOrder, EconEvent, Facility, Player, World
from app.services import devkit
from app.services import profile as profile_svc
from tests.conftest import hdr, register

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


async def _state(game, student) -> dict:
    r = await game["client"].get(f"/worlds/{game['world_id']}/state",
                                 headers=hdr(student["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _dev(game, student, path, body=None, expect=200) -> dict:
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/{path}",
                                  headers=hdr(student["token"]), json=body)
    assert r.status_code == expect, r.text
    return r.json()


# -- the catalog ------------------------------------------------------------------------

async def test_presets_catalog(game):
    r = await game["client"].get("/dev/presets")
    assert r.status_code == 200
    out = r.json()
    assert [p["name"] for p in out["presets"]] == ["fresh", "apprentice",
                                                   "shopkeeper", "tycoon"]
    ranks = [p["rank"]["id"] for p in out["presets"]]
    assert ranks == ["peddler", "hawker", "shopkeeper", "magnate"]
    for p in out["presets"]:
        assert p["label"] and p["blurb"] and 1 <= p["min_week"] <= 7
    assert out["scenes"] == ["festival", "drought", "smog", "tournament", "finale", "clear"]
    assert "awning_striped" in out["cosmetics"] and "peacock" in out["cosmetics"]
    assert "first_trade" in out["achievements"]
    assert any(a.startswith("trophy:") for a in out["achievements"])


# -- grant ---------------------------------------------------------------------------------

async def test_grant_everything(game):
    alice = game["students"][0]
    before = await _state(game, alice)
    out = await _dev(game, alice, "grant", {
        "coins": 750, "effort": 15, "renown": 320,
        "goods": {"bread": 6, "grain": 4},
        "cosmetics": ["peacock", "sign_gilt"],
        "achievements": ["first_trade", "trophy:Old Whiskerjaw"]})
    assert out["coins"] == before["player"]["coins"] + 750
    assert out["effort"] == before["player"]["effort"] + 15
    # 320 granted, plus what the achievement and the trophy are worth.
    assert out["renown"] == 320 + 30 + 40
    assert out["rank"]["id"] == "shopkeeper"
    assert out["rank_up"]["from"]["id"] == "peddler" and out["rank_up"]["to"]["id"] == "shopkeeper"
    assert out["inventory"] == {"bread": 6,
                                "grain": before["inventory"].get("grain", 0) + 4}
    assert out["cosmetics"] == ["peacock", "sign_gilt"]
    assert out["achievements"] == ["first_trade", "trophy:Old Whiskerjaw"]
    assert out["unknown_cosmetics"] == []

    state = await _state(game, alice)
    assert state["player"]["coins"] == out["coins"]
    assert state["player"]["effort"] == out["effort"]
    assert state["player"]["renown"] == 390
    assert state["inventory"]["bread"] == 6
    assert set(state["cosmetics"]) == {"peacock", "sign_gilt"}
    assert {a["id"] for a in state["achievements"]} == {"first_trade",
                                                        "trophy:Old Whiskerjaw"}
    async with game["session_factory"]() as db:
        logged = await db.scalar(select(func.count()).select_from(EconEvent).where(
            EconEvent.kind == "dev_grant"))
    assert logged == 1


async def test_grant_is_forgiving_but_not_sloppy(game):
    alice = game["students"][0]
    # Taking more than there is floors at zero instead of erroring.
    out = await _dev(game, alice, "grant", {"coins": -999_999, "effort": -500,
                                            "goods": {"grain": -9999}})
    assert out["coins"] == 0 and out["effort"] == 0 and out["inventory"] == {"grain": 0}
    # Granting twice does not double up cosmetics or achievements.
    for _ in range(2):
        out = await _dev(game, alice, "grant", {"cosmetics": ["peacock"],
                                                "achievements": ["silver_tongue"]})
    assert out["cosmetics"] == ["peacock"] and out["achievements"] == ["silver_tongue"]
    assert out["renown"] == 30
    # An achievement that carries a prize brings it, even if the prize was
    # handed over by itself first.
    await _dev(game, alice, "grant", {"cosmetics": ["hat_wayfarer"]})
    out = await _dev(game, alice, "grant", {"achievements": ["traveling_merchant"]})
    assert out["cosmetics"].count("hat_wayfarer") == 1
    # A cosmetic the catalog does not know yet is granted and flagged.
    out = await _dev(game, alice, "grant", {"cosmetics": ["lantern_brass"]})
    assert out["unknown_cosmetics"] == ["lantern_brass"]
    assert "lantern_brass" in out["cosmetics"]

    await _dev(game, alice, "grant", {"goods": {"unobtainium": 3}}, expect=400)
    await _dev(game, alice, "grant", {"cosmetics": ["<img src=x>"]}, expect=400)
    await _dev(game, alice, "grant", {"renown": -5}, expect=422)


# -- presets ---------------------------------------------------------------------------------

async def _preset(game, student, name, **extra) -> dict:
    return await _dev(game, student, "preset", {"name": name, **extra})


async def _mastery(game, student) -> list[dict]:
    r = await game["client"].get(f"/worlds/{game['world_id']}/tutor/mastery",
                                 headers=hdr(student["token"]))
    return [m for m in r.json() if m["pct"] is not None]


async def test_preset_fresh_resets_to_day_one(game):
    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]
    h = hdr(alice["token"])
    # Make a mess first: a stall, a shelf, a works, a name, renown, a loan-free purse.
    await _dev(game, alice, "grant", {"coins": 900, "renown": 800,
                                      "cosmetics": ["peacock"],
                                      "achievements": ["first_trade"]})
    await client.post(f"/worlds/{wid}/profile", headers=h,
                      json={"shop_name": "Temporary Glory", "portrait": "a02"})
    await client.post(f"/worlds/{wid}/facilities", headers=h, json={"kind": "farm"})
    await client.post(f"/worlds/{wid}/shop", headers=h,
                      json={"good_id": "grain", "price": 40, "qty": 5})
    r = await client.post(f"/worlds/{wid}/orders", headers=h,
                          json={"good_id": "grain", "side": "sell", "qty": 5, "price": 990})
    assert r.json()["status"] == "open"

    out = await _preset(game, alice, "fresh")
    assert out["preset"] == "fresh" and not out["week_changed"] and out["week"] == 2
    state = await _state(game, alice)
    me = state["player"]
    assert me["coins"] == T.BALANCE["starting_coins"]
    assert me["effort"] == T.BALANCE["effort_per_day"]
    assert me["renown"] == 0 and me["rank"]["id"] == "peddler"
    assert me["shop_name"] == "Student's"
    assert me["profile_set"] == {"shop_name": False, "portrait": False}
    assert state["inventory"] == {alice["aptitude"]: T.BALANCE["starting_endowment_qty"]}
    assert state["facilities"] == [] and state["open_orders"] == []
    assert state["cosmetics"] == [] and state["achievements"] == []
    assert state["loan"] is None and state["badges"]["shop_empty"]
    shop = (await client.get(f"/worlds/{wid}/shop", headers=h)).json()
    assert shop == []
    assert await _mastery(game, alice) == []
    async with game["session_factory"]() as db:
        still_open = await db.scalar(select(func.count()).select_from(DbOrder).where(
            DbOrder.player_id == uuid.UUID(alice["player_id"]), DbOrder.status == "open"))
    assert still_open == 0


async def test_preset_apprentice(game):
    client, wid = game["client"], game["world_id"]
    bob = game["students"][1]          # wool: pasture, cloth
    out = await _preset(game, bob, "apprentice")
    assert out["week"] == 2 and not out["week_changed"]
    state = await _state(game, bob)
    me = state["player"]
    assert me["coins"] == 420 and me["renown"] == 140 and me["rank"]["id"] == "hawker"
    assert me["shop_name"] == "The Lucky Sheaf" and me["portrait"] == "avatars/a05"
    assert state["inventory"] == {"wool": 24, "cloth": 6, "fish": 3}
    assert [(f["kind"], f["tier"], f["workers"]) for f in state["facilities"]] == [
        ("pasture", 1, 0)]
    shop = {l["good_id"]: l for l in
            (await client.get(f"/worlds/{wid}/shop", headers=hdr(bob["token"]))).json()}
    assert set(shop) == {"wool", "cloth"}
    assert shop["wool"]["qty"] == 8 and shop["wool"]["price"] > 0
    assert shop["wool"]["sold_total"] == 14 and shop["cloth"]["price"] > shop["wool"]["price"]
    assert set(state["cosmetics"]) == {"awning_striped", "sign_plain", "doormat",
                                       "hat_wayfarer"}
    # A Hawker's three slots are full, on the humble front.
    front = (await client.get(f"/worlds/{wid}/shop/front", headers=hdr(bob["token"]))).json()
    assert front["front"] == "front_base"
    assert set(front["equipped"]) == {"awning_striped", "sign_plain", "doormat"}
    # stage 5: the slots say where they come from, and what the next one costs
    assert front["slots"] == {"open": 3, "used": 3, "rank": 3, "front": 0, "bought": 0,
                              "max": 10, "next_spot": {"n": 1, "price": 2000,
                                                       "affordable": False, "short": 1580}}
    assert out["front"] == "front_base"
    assert out["slots"] == {k: v for k, v in front["slots"].items() if k != "next_spot"}
    # a bell token on the rope; the rush history is written on the days already
    # gone (none on a world's first day), and with one nobody is offered a
    # tutored grand opening mid-course
    # (`held` on the shop screen also counts the streak's token waiting at the door)
    tokens = front["rush"]["tokens"]
    assert out["bell_tokens"] == 1 and tokens["held"] == 1 + len(tokens["waiting"])
    assert out["rush_history"] in ([], [340], [260, 340])
    assert front["rush"]["grand_opening"] is (out["rush_history"] == [])
    assert {a["id"] for a in state["achievements"]} == {"traveling_merchant", "first_trade"}
    assert state["streaks"]["login"] == 3 and state["streaks"]["puzzle"] == 2
    assert state["daily_bonus"] is None            # the streak is already counted today
    assert not state["badges"]["shop_empty"]
    mastery = await _mastery(game, bob)
    assert mastery and all(m["week"] <= 2 for m in mastery)


async def test_preset_shopkeeper(game):
    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]        # grain: farm, mill, bakery
    out = await _preset(game, alice, "shopkeeper")
    assert out["week"] == 4 and out["week_changed"]
    state = await _state(game, alice)
    assert state["world"]["week"] == 4
    me = state["player"]
    assert me["coins"] == 1400 and me["renown"] == 520
    assert me["rank"]["id"] == "shopkeeper" and me["rank"]["slots"] == 4
    assert me["shop_name"] == "Thimble & Thread" and me["portrait"] == "avatars/a09"
    inv = state["inventory"]
    assert inv["grain"] == 30 and inv["flour"] == 14 and inv["bread"] == 8 + 5
    assert inv["herbs"] == 6 and inv["ore"] == 4 and inv["fish"] == 4
    works = {f["kind"]: (f["tier"], f["workers"]) for f in state["facilities"]}
    assert works == {"farm": (2, 2), "mill": (2, 1), "bakery": (1, 0)}
    shop = {l["good_id"]: l for l in
            (await client.get(f"/worlds/{wid}/shop", headers=hdr(alice["token"]))).json()}
    assert set(shop) == {"bread", "flour", "grain", "fish"}
    assert all(l["price"] > 0 and l["qty"] > 0 and l["sold_total"] > 0
               for l in shop.values())
    # A dressed shop: the Fine Front and all five of its slots hung.
    front = (await client.get(f"/worlds/{wid}/shop/front", headers=hdr(alice["token"]))).json()
    assert front["front"] == "front_fine"
    assert front["slots"] == {"open": 5, "used": 5, "rank": 4, "front": 1, "bought": 0,
                              "max": 10, "next_spot": {"n": 1, "price": 2000,
                                                       "affordable": False, "short": 600}}
    # stage 5: two Fine pieces, a street lamp on the Patrons' Wall, a rush history
    assert front["grades"] == {"awning_gold": 1, "lantern": 1}
    assert front["owner"]["patron"]["total"] == 1200
    assert front["owner"]["patron"]["best"]["fixture"] == "Thimble & Thread Street Lamp"
    assert set(front["equipped"]) == {"awning_gold", "sign_gilt", "bunting", "lantern",
                                      "window_box"}
    # the lantern is Fine in this preset (stage 5): fifteen seconds, not ten
    assert front["perks"]["walk_ins"] >= 4 and front["perks"]["duration"] == 15
    assert {"front_fine", "cat", "awning_striped"} <= set(state["cosmetics"])
    ids = {a["id"] for a in state["achievements"]}
    assert len(ids) == 6 and any(i.startswith("trophy:") for i in ids)
    assert state["streaks"]["login"] == 9 and state["streaks"]["login_best"] == 12
    mastery = await _mastery(game, alice)
    assert len(mastery) >= 8 and any(m["pct"] <= 40 for m in mastery)


async def test_preset_tycoon_and_a_night_of_it(game):
    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]
    h = hdr(alice["token"])
    out = await _preset(game, alice, "tycoon")
    assert out["week"] == 6 and out["licenses"] == ["glowdye"]
    state = await _state(game, alice)
    me = state["player"]
    assert me["coins"] == 6000 and me["effort"] == 40     # balance v3 (was 9,500)
    assert me["renown"] == 1950 and me["rank"]["id"] == "magnate"
    assert me["rank"]["next_at"] is None and me["rank"]["slots"] == 8
    assert me["shop_name"] == "The Gilded Ledger"
    assert me["standing"]["pos"] == 1
    assert state["licenses"] == ["glowdye"]
    inv = state["inventory"]
    for good in ("grain", "flour", "bread", "tapestries", "tools", "glowdye",
                 "medicine", "iron", "garments"):
        assert inv.get(good, 0) > 0, good
    works = {f["kind"]: f for f in state["facilities"]}
    assert set(works) == {"farm", "mill", "bakery", "atelier", "smithy", "smelter",
                          "dyeworks"}
    assert len(state["facilities"]) == 7           # one of each, never doubled
    assert works["farm"]["tier"] == 3 and works["farm"]["workers"] == 4
    assert works["bakery"]["scrubber"] and not works["farm"]["scrubber"]
    shop = (await client.get(f"/worlds/{wid}/shop", headers=h)).json()
    assert len(shop) == 6 and all(l["price"] > 0 and l["qty"] > 0 for l in shop)
    # The whole wardrobe is owned; the Grand Front's ten slots are hung, one
    # piece to a slot (the real rules: the kit would refuse more).
    from app.services import shopkit

    assert set(state["cosmetics"]) == set(devkit.known_cosmetics()) | {"front_fine",
                                                                       "front_grand"}
    assert set(shopkit.PIECES) <= set(devkit.known_cosmetics())
    front = (await client.get(f"/worlds/{wid}/shop/front", headers=h)).json()
    assert front["front"] == "front_grand"
    assert front["slots"] == {"open": 10, "used": 10, "rank": 8, "front": 2, "bought": 0,
                              "max": 10, "next_spot": None}
    # Stage 5: the tycoon still has things to want. Three pieces raised, two
    # dozen grades left to buy, most of them out of this purse's reach; the
    # clock and the statue ahead on the Patrons' Wall.
    assert front["grades"] == {"awning_gold": 2, "sign_gilt": 1, "fountain_small": 1}
    kit = (await client.get(f"/worlds/{wid}/shop/kit", headers=h)).json()
    left = [p["next_grade"] for p in kit["pieces"] if p["next_grade"]]
    assert len(left) >= 24
    # four next grades cost more than the 6,000 purse (7,000 to 15,000) ...
    assert sorted(g["price"] for g in left if not g["affordable"]) == [7000, 8400, 13000, 15000]
    # ... and plenty are within it
    assert sum(1 for g in left if g["affordable"]) >= 8
    wall = (await client.get(f"/worlds/{wid}/patrons", headers=h)).json()
    assert wall["me"]["total"] == 8700 and wall["me"]["next"]["tier"] == "clock"
    assert wall["me"]["next"]["affordable"] is False
    places = [shopkit.PIECES[pid]["slot"] for pid in front["equipped"]]
    assert len(places) == len(set(places)) == 10
    assert {"awning_gold", "peacock", "fountain_small"} <= set(front["equipped"])
    assert front["perks"]["forecast"] and front["perks"]["walk_ins"] >= 8
    kit = (await client.get(f"/worlds/{wid}/shop/kit", headers=h)).json()
    assert kit  # the wardrobe view reads a fully owned kit without complaint
    assert {a["id"] for a in state["achievements"]} == set(devkit.known_achievements())
    assert len([a for a in state["achievements"] if a["trophy"]]) == 3
    assert state["streaks"] == {"login": 21, "puzzle": 14,
                                "login_best": 30, "puzzle_best": 19}
    mastery = await _mastery(game, alice)
    assert len(mastery) >= 20
    assert sum(m["pct"] for m in mastery) / len(mastery) > 70

    # The preset is a real, closable state: one night later the works have
    # run, the shop has sold, and the dawn report has all of it.
    closed = await _dev(game, alice, "close", {"days": 1})
    assert closed["closed"] == 1 and closed["day"] == 1
    d = (await client.get(f"/worlds/{wid}/dawn", headers=h)).json()
    assert d["day"] == 0
    produced = {p["facility"] for p in d["works"]["produced"]}
    assert {"farm", "mill", "bakery"} <= produced and d["works"]["upkeep"] > 0
    assert d["till"]["total"] > 0 and len(d["till"]["sales"]) >= 3
    assert d["worth"]["now"] > 6000 and d["standing"]["pos"] == 1
    assert (await _state(game, alice))["dawn"]["pending"]


async def test_presets_fit_every_aptitude_and_can_be_reapplied(game):
    client, wid = game["client"], game["world_id"]
    for student in game["students"]:
        for name in ("tycoon", "shopkeeper", "apprentice", "fresh", "shopkeeper"):
            await _preset(game, student, name)
        state = await _state(game, student)
        assert state["player"]["renown"] == 520
        assert state["inventory"][student["aptitude"]] == 30
        assert state["facilities"], student["aptitude"]
        async with game["session_factory"]() as db:
            n = await db.scalar(select(func.count()).select_from(Facility).where(
                Facility.player_id == uuid.UUID(student["player_id"])))
        assert n == len(state["facilities"])       # the old works are gone, not stacked
    # Two testers on one preset: the second keeps a default sign instead of a clash.
    names = [(await _state(game, s))["player"]["shop_name"] for s in game["students"]]
    assert names.count("Thimble & Thread") == 1
    assert (await _dev(game, game["students"][0], "preset", {"name": "emperor"},
                       expect=400))["detail"].startswith("unknown preset")


async def test_preset_can_leave_the_week_alone(game):
    alice = game["students"][0]
    out = await _preset(game, alice, "tycoon", set_week=False)
    assert out["week"] == 2 and not out["week_changed"]
    state = await _state(game, alice)
    assert state["world"]["week"] == 2
    # Only what exists in week 2 is handed over; nothing from later weeks leaks in.
    unlocked = {g["id"] for g in state["goods"]}
    assert set(state["inventory"]) <= unlocked
    assert all(T.FACILITIES[f["kind"]].unlock_week <= 2 for f in state["facilities"])
    assert state["licenses"] == []


# -- world controls -------------------------------------------------------------------------------

async def test_close_days(game):
    alice = game["students"][0]
    out = await _dev(game, alice, "close", {"days": 3})
    assert out["closed"] == 3 and out["day"] == 3
    assert [r["closed_day"] for r in out["reports"]] == [0, 1, 2]
    assert (await _state(game, alice))["world"]["day"] == 3
    out = await _dev(game, alice, "close")          # no body: one day
    assert out["closed"] == 1 and out["day"] == 4
    for bad in (0, 31, -2):
        await _dev(game, alice, "close", {"days": bad}, expect=400)
    # The instructor can drive it too.
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/close",
                                  headers=hdr(game["instructor"]["token"]),
                                  json={"days": 1})
    assert r.status_code == 200 and r.json()["day"] == 5


async def test_tick(game):
    alice = game["students"][0]
    out = await _dev(game, alice, "tick")
    assert out["ticked"] is True and out["day"] == 0
    assert isinstance(out["via"], str) and "." in out["via"]
    fn, source = devkit._find_tick()
    assert callable(fn) and source == out["via"]


async def test_week_jump(game):
    alice = game["students"][0]
    out = await _dev(game, alice, "week", {"week": 5})
    assert out == {"week": 5, "from": 2, "state": "active", "day": 0}
    state = await _state(game, alice)
    assert state["world"]["week"] == 5
    assert "glowdye" in {g["id"] for g in state["goods"]}
    assert (await _dev(game, alice, "week", {"week": 1}))["week"] == 1   # back is allowed
    for bad in (0, 8):
        await _dev(game, alice, "week", {"week": bad}, expect=400)


async def test_scenes_repaint_the_town(game):
    alice = game["students"][0]
    assert (await _state(game, alice))["world"]["variant"] is None
    for variant in ("drought", "festival", "tournament"):
        out = await _dev(game, alice, "scene", {"variant": variant})
        assert out["variant"] == variant, out
        assert (await _state(game, alice))["world"]["variant"] == variant
    state = await _state(game, alice)
    assert state["world"]["state"] == "tournament"
    assert state["world"]["headline"]["art"] == "events/market_wars"
    out = await _dev(game, alice, "scene", {"variant": "clear"})
    assert out["variant"] is None and out["conditions"] == []
    assert (await _state(game, alice))["world"]["state"] == "active"
    out = await _dev(game, alice, "scene", {"variant": "smog"})
    assert out["variant"] == "smog"
    assert (await _dev(game, alice, "scene", {"variant": "clear"}))["variant"] is None
    await _dev(game, alice, "scene", {"variant": "meteor"}, expect=400)
    # A staged scene survives a real close (the close must not choke on it).
    await _dev(game, alice, "scene", {"variant": "festival"})
    await _dev(game, alice, "close", {"days": 1})
    assert (await _state(game, alice))["world"]["variant"] == "festival"


async def test_dress_class(game):
    alice = game["students"][0]
    out = await _dev(game, alice, "dress-class")
    assert out == {"dressed": 3}
    boards = (await game["client"].get(f"/worlds/{game['world_id']}/leaderboards",
                                       headers=hdr(alice["token"]))).json()
    assert len({r["portrait"] for r in boards["wealth"]}) == 3
    state = await _state(game, alice)
    assert state["player"]["profile_set"]["portrait"]
    assert (await _dev(game, alice, "dress-class")) == {"dressed": 0}   # once is enough
    assert all(r["shop_name"] in profile_svc.SHOP_NAME_BANK
               or r["shop_name"].endswith("'s") for r in boards["wealth"])


# -- who may use it ----------------------------------------------------------------------------------

async def test_dev_routes_need_a_member_of_the_world(game):
    client, wid = game["client"], game["world_id"]
    r = await client.post(f"/dev/worlds/{wid}/close", json={"days": 1})
    assert r.status_code == 401
    outsider = await register(client, name="Passing Stranger")
    for path, body in [("close", {"days": 1}), ("tick", None), ("week", {"week": 3}),
                       ("scene", {"variant": "festival"}), ("dress-class", None),
                       ("grant", {"coins": 5}), ("preset", {"name": "tycoon"})]:
        r = await client.post(f"/dev/worlds/{wid}/{path}", headers=hdr(outsider["token"]),
                              json=body)
        assert r.status_code == 403, (path, r.text)
    # The instructor has no merchant to grant to, but can run the world.
    prof = game["instructor"]
    r = await client.post(f"/dev/worlds/{wid}/grant", headers=hdr(prof["token"]),
                          json={"coins": 5})
    assert r.status_code == 403
    r = await client.post(f"/dev/worlds/{wid}/week", headers=hdr(prof["token"]),
                          json={"week": 3})
    assert r.status_code == 200
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(wid))
        assert world.world_day == 0 and world.current_week == 3


async def test_dev_router_is_absent_outside_dev(game, monkeypatch):
    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]
    assert (await _state(game, alice))["world"]["dev"] is True

    for env in ("prod", "production", "staging"):
        monkeypatch.setattr(get_settings(), "env", env)
        # 1. The router is never mounted on an app built in this environment.
        prod_app = FastAPI()
        assert dev_api.mount(prod_app) is False
        assert not [r for r in prod_app.routes if getattr(r, "path", "").startswith("/dev")]
        # 2. Even on an app that has it mounted (this test app), every handler refuses.
        assert (await client.get("/dev/presets")).status_code == 404
        for path, body in [("grant", {"coins": 10_000}), ("preset", {"name": "tycoon"}),
                           ("close", {"days": 1}), ("tick", None), ("week", {"week": 7}),
                           ("scene", {"variant": "tournament"}), ("dress-class", None)]:
            r = await client.post(f"/dev/worlds/{wid}/{path}",
                                  headers=hdr(alice["token"]), json=body)
            assert r.status_code == 404, (env, path, r.text)
        # 3. The shell is told there are no dev tools.
        assert (await _state(game, alice))["world"]["dev"] is False

    # Nothing happened to the player or the world while it was locked.
    monkeypatch.setattr(get_settings(), "env", "dev")
    state = await _state(game, alice)
    assert state["player"]["coins"] == T.BALANCE["starting_coins"]
    assert state["world"]["day"] == 0 and state["world"]["week"] == 2
    assert state["world"]["state"] != "tournament"
    async with game["session_factory"]() as db:
        player = await db.get(Player, uuid.UUID(alice["player_id"]))
        assert not player.renown and player.portrait is None

    for env in ("dev", "test"):
        monkeypatch.setattr(get_settings(), "env", env)
        dev_app = FastAPI()
        assert dev_api.mount(dev_app) is True
        paths = {getattr(r, "path", "") for r in dev_app.routes}
        assert {"/dev/presets", "/dev/worlds/{world_id}/grant",
                "/dev/worlds/{world_id}/preset", "/dev/worlds/{world_id}/close",
                "/dev/worlds/{world_id}/tick", "/dev/worlds/{world_id}/week"} <= paths


async def test_a_preset_mid_course_has_a_rush_history_and_no_grand_opening(game):
    """Stage 5: on a world with days behind it a preset writes finished rushes
    on those days, so stakes are sized (stats.avg_rush) and a mid-course
    shopkeeper is not offered a tutored grand opening (playtest finding)."""
    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]
    await _dev(game, alice, "close", {"days": 3})
    out = await _preset(game, alice, "shopkeeper")
    assert out["rush_history"] == [980, 1240, 1110] and out["patron_total"] == 1200
    h = hdr(alice["token"])
    front = (await client.get(f"/worlds/{wid}/shop/front", headers=h)).json()
    assert front["rush"]["grand_opening"] is False
    r = await client.post(f"/worlds/{wid}/ring/carts", headers=h, json={"kind": "buy"})
    assert r.status_code == 200, r.text
    stake = r.json()["stake"]
    assert stake["avg_rush"] == (980 + 1240 + 1110) // 3
    assert stake["value"] >= 0.18 * stake["avg_rush"]
