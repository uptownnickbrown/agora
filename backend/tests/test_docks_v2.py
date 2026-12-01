"""The Docks v2: two waters, kept-or-released fish, species on the catch, the
harbour gauge. The old cast contract is pinned in test_api_game; these tests
cover what is new and the rules that keep the commons honest."""
import uuid

import pytest
from sqlalchemy import select

from app import template as T
from app.models import EconEvent, FishingCatch, Inventory, Player, PlayerAchievement, World
from app.services import docks as docks_svc
from app.services import fun as fun_svc
from tests.conftest import hdr

pytestmark = pytest.mark.anyio


async def _grant(game, who, **body):
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/grant",
                                  headers=hdr(who["token"]), json=body)
    assert r.status_code == 200, r.text


async def _cast(game, who, water=None, expect=200):
    body = {"water": water} if water else None
    r = await game["client"].post(f"/worlds/{game['world_id']}/fishing/cast",
                                  headers=hdr(who["token"]), json=body)
    assert r.status_code == expect, r.text
    return r.json()


async def _docks(game, who) -> dict:
    r = await game["client"].get(f"/worlds/{game['world_id']}/docks", headers=hdr(who["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _release(game, who, catch_id, indices=None, expect=200):
    body = {"catch_id": catch_id}
    if indices is not None:
        body["indices"] = indices
    r = await game["client"].post(f"/worlds/{game['world_id']}/fishing/release",
                                  headers=hdr(who["token"]), json=body)
    assert r.status_code == expect, r.text
    return r.json()


async def _world(game, **fields):
    async with game["session_factory"]() as db:
        async with db.begin():
            w = await db.get(World, uuid.UUID(game["world_id"]))
            for k, v in fields.items():
                setattr(w, k, v)


async def _stock(game) -> int:
    async with game["session_factory"]() as db:
        return (await db.get(World, uuid.UUID(game["world_id"]))).fish_stock


async def _hold(game, who) -> int:
    st = (await game["client"].get(f"/worlds/{game['world_id']}/state",
                                   headers=hdr(who["token"]))).json()
    return st["inventory"].get("fish", 0)


async def _catch_until(game, who, water=None, trophy=False, tries=40):
    for _ in range(tries):
        out = await _cast(game, who, water)
        if out["qty"] and (not trophy or out["trophy"]):
            return out
        await _grant(game, who, effort=10)
    raise AssertionError("never landed a fish")


async def test_cast_stores_species_and_costs_three(game):
    alice = game["students"][0]
    await _grant(game, alice, effort=40)
    out = await _catch_until(game, alice)
    assert out["water"] == "shallows" and out["catch_id"]
    assert 650 <= out["strike_ms"] <= 900 and out["bite"] in ("light", "firm", "heavy")
    for i, f in enumerate(out["fish"]):
        assert f["index"] == i and f["species_id"] in fun_svc.SPECIES_BY_ID
        assert f["art"] == f"fish/{f['species_id']}" and f["released"] is False
        spec = fun_svc.SPECIES_BY_ID[f["species_id"]]
        if not f["trophy"]:
            assert spec["range"][0] <= f["weight"] <= spec["range"][1]
    assert out["harbour"]["band"] in ("teeming", "steady", "thinning", "scarce", "bare")
    async with game["session_factory"]() as db:
        row = await db.get(FishingCatch, uuid.UUID(out["catch_id"]))
        assert row.water == "shallows" and len(row.fish) == out["qty"] == row.fish_qty
        assert row.fish[0]["species_id"] == out["fish"][0]["species_id"]


async def test_deep_water_and_bad_water(game):
    alice = game["students"][0]
    await _grant(game, alice, effort=40)
    before = (await _docks(game, alice))["effort"]["have"]
    out = await _cast(game, alice, "deep")
    assert out["water"] == "deep" and 1400 <= out["bite_ms"] <= 2600
    assert (await _docks(game, alice))["effort"]["have"] == before - T.BALANCE["fishing_effort_cost"]
    r = await _cast(game, alice, "moat", expect=400)
    assert "shallows" in r["detail"]
    for f in out["fish"]:
        assert fun_svc.SPECIES_BY_ID[f["species_id"]]["odds"]["deep"] > 0 or f["trophy"]


async def test_both_waters_draw_down_one_stock(game):
    alice = game["students"][0]
    await _grant(game, alice, effort=300)
    start = await _stock(game)
    total = 0
    for water in ("shallows", "deep") * 6:
        total += (await _cast(game, alice, water))["qty"]
    assert total > 0
    assert await _stock(game) == start - total
    assert await _hold(game, alice) == total


async def test_release_returns_fish_and_builds_the_tally(game):
    alice = game["students"][0]
    await _grant(game, alice, effort=60)
    out = await _catch_until(game, alice)
    held, stock = await _hold(game, alice), await _stock(game)
    res = await _release(game, alice, out["catch_id"], [0])
    assert res["released"] == 1 and res["fish"][0]["released"] is True
    assert res["steward"]["released"] == 1 and res["steward"]["tier"]["name"] == "Tide Watcher"
    assert await _hold(game, alice) == held - 1 and await _stock(game) == stock + 1
    # the same fish cannot go back twice
    again = await _release(game, alice, out["catch_id"], [0], expect=400)
    assert "already back" in again["detail"]
    # the log keeps the glory: the fish is still in the collection
    state = await _docks(game, alice)
    assert state["mine"]["steward"]["released"] == 1
    assert any(c["discovered"] for c in state["mine"]["collection"])
    assert state["mine"]["lifetime_fish"] >= out["qty"]


async def test_release_rules(game):
    alice, bob = game["students"][:2]
    await _grant(game, alice, effort=60)
    out = await _catch_until(game, alice)
    # somebody else's catch
    await _release(game, bob, out["catch_id"], expect=400)
    # nonsense ids and indices
    await _release(game, alice, "not-a-uuid", expect=400)
    await _release(game, alice, out["catch_id"], [9], expect=400)
    # eaten or sold fish cannot be let go
    async with game["session_factory"]() as db:
        async with db.begin():
            row = await db.scalar(select(Inventory).where(
                Inventory.good_id == "fish", Inventory.qty > 0))
            row.qty = 0
    r = await _release(game, alice, out["catch_id"], expect=400)
    assert "eaten or sold" in r["detail"]


async def test_release_all_defaults_to_every_fish(game):
    alice = game["students"][0]
    await _grant(game, alice, effort=200)
    for _ in range(40):
        out = await _cast(game, alice, "deep")
        if out["qty"] >= 2:
            break
        await _grant(game, alice, effort=10)
    assert out["qty"] >= 2
    res = await _release(game, alice, out["catch_id"])
    assert res["released"] == out["qty"]


async def test_steward_achievement_after_ten(game):
    alice = game["students"][0]
    await _grant(game, alice, effort=400)
    let_go, award = 0, None
    for _ in range(60):
        out = await _cast(game, alice, "deep")
        if out["qty"]:
            res = await _release(game, alice, out["catch_id"])
            let_go += res["released"]
            award = award or res["achievement"]
        if let_go >= 10:
            break
        await _grant(game, alice, effort=10)
    assert let_go >= 10 and award and award["id"] == "harbour_steward"
    async with game["session_factory"]() as db:
        n = len((await db.scalars(select(PlayerAchievement).where(
            PlayerAchievement.achievement_id == "harbour_steward"))).all())
        assert n == 1


async def test_quota_counts_kept_fish_and_never_overshoots(game):
    alice = game["students"][0]
    await _world(game, fishing_rules={"quota": 2})
    await _grant(game, alice, effort=200)
    kept = 0
    for _ in range(30):
        r = await game["client"].post(f"/worlds/{game['world_id']}/fishing/cast",
                                      headers=hdr(alice["token"]), json={"water": "deep"})
        if r.status_code == 400:
            assert "quota" in r.json()["detail"]
            break
        kept += r.json()["qty"]
        assert kept <= 2, "a cast must never push the day past the quota"
    else:
        raise AssertionError("quota never bit")
    assert kept == 2
    state = await _docks(game, alice)
    assert state["quota"] == {"per_player_per_day": 2, "kept_today": 2, "left": 0}


async def test_closed_fishery(game):
    alice = game["students"][0]
    await _world(game, fishing_rules={"closed": True})
    r = await _cast(game, alice, expect=400)
    assert "closed" in r["detail"]
    assert (await _docks(game, alice))["closed"] is True


async def test_empty_harbour_feels_empty(game):
    alice = game["students"][0]
    await _world(game, fish_stock=0)
    await _grant(game, alice, effort=60)
    out = await _cast(game, alice, "deep")
    assert out["qty"] == 0 and out["miss_flavor"] in fun_svc.BARE_FLAVOR
    assert out["harbour"]["shadows"] == 0 and out["harbour"]["band"] == "bare"
    state = await _docks(game, alice)
    assert state["harbour"]["share"] == 0
    # a thin harbour gives out in the deep first
    assert fun_svc.hit_chance("deep", 0.2) < fun_svc.hit_chance("shallows", 0.2)
    assert fun_svc.hit_chance("deep", 0.0) == 0 == fun_svc.hit_chance("shallows", 0.0)
    for water in ("deep", "shallows"):
        chances = [fun_svc.hit_chance(water, r / 20) for r in range(21)]
        assert chances == sorted(chances)


async def test_cannot_catch_more_than_the_harbour_holds(game):
    alice = game["students"][0]
    await _world(game, fish_stock=1)
    await _grant(game, alice, effort=400)
    got = 0
    for _ in range(30):
        got += (await _cast(game, alice, "deep"))["qty"]
        await _grant(game, alice, effort=3)
    assert got <= 1 and await _stock(game) == 1 - got


async def test_shadows_follow_the_stock(game):
    class W:  # the scene only reads these two
        def __init__(self, stock, cap, config=None):
            self.fish_stock, self.config = stock, {"fish_capacity": cap, **(config or {})}
    counts = [fun_svc.shadow_count(W(s, 1000)) for s in (0, 5, 100, 300, 600, 1000)]
    assert counts[0] == 0 and counts[1] == 1 and counts == sorted(counts) and counts[-1] == 12


async def test_docks_state_shape_and_is_read_only(game):
    alice, bob = game["students"][:2]
    await _grant(game, alice, effort=80)
    await _grant(game, bob, effort=80)
    for who in (alice, bob):
        await _catch_until(game, who, "deep")
    first = await _docks(game, alice)
    again = await _docks(game, alice)
    assert first == again
    for key in ("harbour", "waters", "effort", "class_today", "hauls", "stewards", "mine",
                "quota", "closed", "meal"):
        assert key in first
    h = first["harbour"]
    assert h["capacity"] > 0 and 0 <= h["share"] <= 1 and h["trend"][-1]["live"] is True
    assert {w["id"] for w in first["waters"]} == {"shallows", "deep"}
    assert first["class_today"]["anglers"] == 2
    assert first["class_today"]["caught"] >= 2 and first["class_today"]["released"] == 0
    assert first["hauls"] and first["hauls"][0]["player"]["shop_name"]
    assert any(hl["mine"] for hl in first["hauls"])
    m = first["mine"]
    assert m["species_total"] == len(fun_svc.SPECIES) and m["species_found"] >= 1
    assert len(m["collection"]) == len(fun_svc.SPECIES)
    found = [c for c in m["collection"] if c["discovered"]]
    assert all(c["count"] >= 1 and c["first_day"] is not None for c in found)


async def test_trophy_wall(game):
    alice = game["students"][0]
    await _world(game, fish_stock=1200)
    await _grant(game, alice, effort=40)
    trophies = []
    for _ in range(400):
        out = await _cast(game, alice, "deep")
        await _grant(game, alice, effort=3)
        await _world(game, fish_stock=1200)
        if out["trophy"]:
            trophies.append(out)
            break
    assert trophies, "a deep cast should turn up a legend within a few hundred tries"
    t = trophies[0]
    big = [f for f in t["fish"] if f["trophy"]]
    assert len(big) == 1 and big[0]["weight"] >= 1500 and big[0]["trophy"] == t["trophy"]
    wall = (await _docks(game, alice))["mine"]["trophies"]
    assert wall and wall[0]["name"] == t["trophy"] and wall[0]["art"].startswith("fish/")


async def test_regen_logs_the_closing_stock_for_the_gauge(game):
    alice = game["students"][0]
    await _world(game, fish_stock=300)
    async with game["session_factory"]() as db:
        async with db.begin():
            w = await db.get(World, uuid.UUID(game["world_id"]))
            fun_svc.fishery_regen(w)
            log = w.config["fish_log"][str(w.world_day)]
            assert log["before"] == 300 and log["after"] == w.fish_stock > 300
    state = await _docks(game, alice)
    pts = state["harbour"]["trend"]
    assert len(pts) == 2 and pts[0]["share"] > pts[0]["low"] and pts[1]["live"]
    assert state["harbour"]["direction"] in ("rising", "steady", "falling")


async def test_fishing_is_worth_the_effort_now_that_fish_is_a_meal(game):
    """At the starting stock a cast should land more than one fish on average,
    and one fish eaten gives back more effort than a cast costs."""
    alice = game["students"][0]
    state = await _docks(game, alice)
    shallows = next(w for w in state["waters"] if w["id"] == "shallows")
    deep = next(w for w in state["waters"] if w["id"] == "deep")
    assert shallows["expected_fish"] >= 1.1 and deep["expected_fish"] >= 1.1
    assert deep["hit_pct"] < shallows["hit_pct"] and deep["trophy_pct"] > shallows["trophy_pct"]
    assert T.BALANCE["meal_effort"] > T.BALANCE["fishing_effort_cost"]
    assert shallows["expected_fish"] * T.BALANCE["meal_effort"] > T.BALANCE["fishing_effort_cost"]


async def test_cast_events_carry_the_water(game):
    alice = game["students"][0]
    await _grant(game, alice, effort=20)
    await _cast(game, alice, "deep")
    async with game["session_factory"]() as db:
        ev = (await db.scalars(select(EconEvent).where(EconEvent.kind == "fishing_cast"))).all()
        assert ev and ev[-1].payload["water"] == "deep"


async def test_steward_tiers():
    assert docks_svc.steward_view(0)["tier"] is None
    assert docks_svc.steward_view(0)["next"]["to_go"] == 1
    assert docks_svc.steward_view(5)["tier"]["name"] == "Pier Friend"
    assert docks_svc.steward_view(99)["next"] is None
