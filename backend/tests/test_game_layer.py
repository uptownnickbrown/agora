"""The game layer: identity, renown and rank, daily errands, the richer /state,
the dawn report and the boards.

Tests lean on the dev grant endpoint for resources (coins, goods, effort) so
they assert the game layer and not the economy's balance numbers.
"""
import math
import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import func, select

from app import template as T
from app.models import (
    CrierPost,
    DailyErrand,
    EconEvent,
    Inventory,
    Player,
    ScheduledEvent,
    World,
)
from app.services import dawn as dawn_svc
from app.services import errands as errands_svc
from app.services import profile as profile_svc
from app.services import renown as renown_svc
from tests.conftest import hdr, join, make_world, register

pytestmark = pytest.mark.anyio

PLACES = {"market", "shop", "workshop", "docks", "ring", "roost", "crier", "guild",
          "tavern", "caravan"}


@pytest.fixture
def anyio_backend():
    return "asyncio"


# -- helpers ------------------------------------------------------------------------

async def _state(game, student) -> dict:
    r = await game["client"].get(f"/worlds/{game['world_id']}/state",
                                 headers=hdr(student["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _grant(game, student, **body) -> dict:
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/grant",
                                  headers=hdr(student["token"]), json=body)
    assert r.status_code == 200, r.text
    return r.json()


async def _close(game) -> dict:
    r = await game["client"].post(
        f"/worlds/{game['world_id']}/instructor/close-day",
        headers=hdr(game["instructor"]["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _errands(game, student) -> dict:
    r = await game["client"].get(f"/worlds/{game['world_id']}/errands",
                                 headers=hdr(student["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _pin_seed(game, seed="errand-test") -> None:
    """Pin the world's rng seed so the errands dealt are the same every run."""
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            world.config = {**(world.config or {}), "rng_seed": seed}


async def _count(game, model, *where) -> int:
    async with game["session_factory"]() as db:
        return await db.scalar(select(func.count()).select_from(model).where(*where))


async def _trade(game, seller, buyer, good, qty, price) -> None:
    """A clean student-to-student sale of `qty` at `price`."""
    client, wid = game["client"], game["world_id"]
    await _grant(game, seller, goods={good: qty})
    await _grant(game, buyer, coins=qty * price)
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(seller["token"]),
                          json={"good_id": good, "side": "sell", "qty": qty,
                                "price": price})
    assert r.status_code == 200, r.text
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(buyer["token"]),
                          json={"good_id": good, "side": "buy", "qty": qty,
                                "price": price})
    assert r.status_code == 200, r.text
    assert sum(t["qty"] for t in r.json()["trades"]) == qty, r.text


async def _progress(game, student, errand_id) -> dict:
    return next(i for i in (await _errands(game, student))["items"]
                if i["id"] == errand_id)


async def _fulfil(game, me, partner, item) -> None:
    """Do whatever the errand asks, through the real routes."""
    client, wid = game["client"], game["world_id"]
    h = hdr(me["token"])
    kind, n = item["kind"], item["target"]
    if kind == "puzzle":
        from app.services import fun as fun_svc

        async with game["session_factory"]() as db:
            key = fun_svc.puzzle_of_the_day(await db.get(World, uuid.UUID(wid)))
        for group in key["groups"]:
            r = await client.post(f"/worlds/{wid}/puzzle/guess", headers=h,
                                  json={"terms": group["terms"]})
            assert r.status_code == 200, r.text
    elif kind == "check":
        q = (await client.get(f"/worlds/{wid}/tutor/check", headers=h)).json()
        r = await client.post(f"/worlds/{wid}/tutor/check", headers=h,
                              json={"question_id": q["question_id"], "answer": "0"})
        assert r.status_code == 200, r.text
    elif kind == "crier":
        assert (await client.post(f"/worlds/{wid}/crier/read", headers=h)).status_code == 200
    elif kind == "haggle":
        assert (await client.get(f"/worlds/{wid}/haggle", headers=h)).status_code == 200
        assert (await client.post(f"/worlds/{wid}/haggle/walk", headers=h)).status_code == 200
    elif kind == "fish":
        for _ in range(n):
            r = await client.post(f"/worlds/{wid}/fishing/cast", headers=h)
            assert r.status_code == 200, r.text
    elif kind == "sell":
        await _trade(game, me, partner, "grain", n, 31)
    elif kind == "buy":
        await _trade(game, partner, me, "wool", n, 29)
    elif kind == "trade_both":
        await _trade(game, me, partner, "grain", 1, 31)
        await _trade(game, partner, me, "wool", 1, 29)
    elif kind == "revenue":
        await _trade(game, me, partner, "wood", 10, math.ceil(n / 10))
    elif kind == "shop":
        await _grant(game, me, goods={"grain": n})
        r = await client.post(f"/worlds/{wid}/shop", headers=h,
                              json={"good_id": "grain", "price": 30, "qty": n})
        assert r.status_code == 200, r.text
    elif kind == "gather":
        good = item.get("good") or me["aptitude"]
        for _ in range(40):   # yields may vary; gather until the errand ticks
            if (await _progress(game, me, item["id"]))["done"]:
                break
            r = await client.post(f"/worlds/{wid}/gather", headers=h,
                                  json={"good_id": good, "effort": 2})
            assert r.status_code == 200, r.text
    elif kind == "craft":
        recipe = next(r for r in T.RECIPES.values() if r.unlock_week <= 2)
        await _grant(game, me, goods={g: need * n for g, need in recipe.inputs.items()})
        r = await client.post(f"/worlds/{wid}/craft", headers=h,
                              json={"output": recipe.output, "runs": n})
        assert r.status_code == 200, r.text
    elif kind == "effort":
        r = await client.post(f"/worlds/{wid}/gather", headers=h,
                              json={"good_id": me["aptitude"], "effort": n})
        assert r.status_code == 200, r.text
    elif kind in ("rush", "rush_stars"):
        # Stock a shelf at a steal, open the shop and serve everyone who comes.
        await _grant(game, me, goods={"grain": 40})
        r = await client.post(f"/worlds/{wid}/shop", headers=h,
                              json={"good_id": "grain", "price": 2, "qty": 40})
        assert r.status_code == 200, r.text
        out = (await client.post(f"/worlds/{wid}/shop/rush", headers=h)).json()
        sid = out["session_id"]
        for _ in range(40):
            cust = out.get("customer")
            if out.get("done") or not cust:
                break
            action = "ring" if "ring" in cust["actions"] else cust["actions"][0]
            r = await client.post(f"/worlds/{wid}/shop/rush/act", headers=h,
                                  json={"session_id": sid, "i": cust["i"], "action": action})
            assert r.status_code == 200, r.text
            out = r.json()
        r = await client.post(f"/worlds/{wid}/shop/rush/finish", headers=h,
                              json={"session_id": sid})
        assert r.status_code == 200, r.text
    elif kind == "visit":
        ph = hdr(partner["token"])
        await _grant(game, partner, goods={"wool": 3})
        r = await client.post(f"/worlds/{wid}/shop", headers=ph,
                              json={"good_id": "wool", "price": 5, "qty": 3})
        assert r.status_code == 200, r.text
        r = await client.post(f"/worlds/{wid}/shops/{partner['player_id']}/buy", headers=h,
                              json={"good_id": "wool", "qty": 1})
        assert r.status_code == 200, r.text
    else:
        raise AssertionError(f"no way to fulfil {kind}")


async def _force_errands(game, student, kinds_targets) -> list[dict]:
    """Freeze a chosen set of errands for today (as a POST would), so each
    kind's progress can be tested on purpose rather than by luck of the deal."""
    items = []
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            for kind, target in kinds_targets:
                d = errands_svc._DEF[kind]
                item = {"id": f"d{world.world_day}-{kind}", "kind": kind,
                        "slot": d.slot, "target": target,
                        "renown": renown_svc.ERRAND_RENOWN[d.slot], "collected": False}
                if kind == "gather":
                    item["good"] = student["aptitude"]
                items.append(item)
            db.add(DailyErrand(world_id=world.id,
                               player_id=uuid.UUID(student["player_id"]),
                               world_day=world.world_day, items=items))
    return items


# -- identity ---------------------------------------------------------------------------

async def test_identity_defaults_then_choice(game):
    client, wid = game["client"], game["world_id"]
    alice, bob = game["students"][0], game["students"][1]
    me = (await _state(game, alice))["player"]
    assert me["shop_name"] == "Student's"            # "<first name>'s"
    assert me["portrait"] in profile_svc.PORTRAITS   # never a blank face
    assert me["profile_set"] == {"shop_name": False, "portrait": False}
    house = me["house"]
    assert house["name"].startswith("House ") and house["color"].startswith("#")
    assert house["key"] == house["name"].removeprefix("House ").lower()

    r = await client.post(f"/worlds/{wid}/profile", headers=hdr(alice["token"]),
                          json={"shop_name": "  The   Gilded’s  Ledger ",
                                "portrait": "a03"})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["shop_name"] == "The Gilded's Ledger"   # trimmed, collapsed, straight quote
    assert out["portrait"] == "avatars/a03"
    assert out["changed"] == ["portrait", "shop_name"]
    assert len(out["portraits"]) == 16 and out["limits"]["shop_name_max"] == 28
    me = (await _state(game, alice))["player"]
    assert me["shop_name"] == "The Gilded's Ledger" and me["portrait"] == "avatars/a03"
    assert me["profile_set"] == {"shop_name": True, "portrait": True}

    # Only one field: the other is left alone. The long form of the id works too.
    r = await client.post(f"/worlds/{wid}/profile", headers=hdr(alice["token"]),
                          json={"portrait": "avatars/a16"})
    assert r.json()["portrait"] == "avatars/a16"
    assert r.json()["shop_name"] == "The Gilded's Ledger"
    assert r.json()["changed"] == ["portrait"]

    # Shop names are unique on the Row, whatever the capitals.
    r = await client.post(f"/worlds/{wid}/profile", headers=hdr(bob["token"]),
                          json={"shop_name": "the gilded's LEDGER"})
    assert r.status_code == 400 and "already trades" in r.json()["detail"]

    # An empty name hands the sign back to the default.
    r = await client.post(f"/worlds/{wid}/profile", headers=hdr(alice["token"]),
                          json={"shop_name": ""})
    assert r.json()["shop_name"] == "Student's" and not r.json()["shop_name_custom"]
    r = await client.get(f"/worlds/{wid}/profile", headers=hdr(alice["token"]))
    assert r.json()["portrait"] == "avatars/a16" and r.json()["rank"]["id"] == "peddler"


@pytest.mark.parametrize("bad", [
    {"shop_name": "A"},                               # too short
    {"shop_name": "x" * 29},                          # too long for the sign
    {"shop_name": "<script>alert(1)</script>"},       # unsafe characters
    {"shop_name": "Shop\nRow"[:4] + "\u0000"},        # control character
    {"shop_name": "'Quoted"},                         # must start alphanumeric
    {"shop_name": "Sh1t Shack"},                      # the sign painter has standards
    {"portrait": "a17"},                              # only a01..a16
    {"portrait": "a00"},
    {"portrait": "avatars/../../etc/passwd"},
    {"portrait": "goods/bread"},
])
async def test_identity_rejects_bad_input(game, bad):
    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]
    r = await client.post(f"/worlds/{wid}/profile", headers=hdr(alice["token"]), json=bad)
    assert r.status_code == 400, r.text
    assert isinstance(r.json()["detail"], str) and r.json()["detail"]
    me = (await _state(game, alice))["player"]
    assert me["profile_set"] == {"shop_name": False, "portrait": False}


def test_shop_name_rules():
    ok = profile_svc.validate_shop_name
    assert ok("Copper & Crumb") == "Copper & Crumb"
    assert ok("José's No. 9!") == "José's No. 9!"
    assert ok("Glass & Brass Classics") == "Glass & Brass Classics"   # no false alarms
    assert profile_svc.default_shop_name("Nadia R.") == "Nadia's"
    assert profile_svc.default_shop_name("  ") == "Merchant's"
    assert profile_svc.normalize_portrait("A07") == "avatars/a07"


# -- renown and rank ------------------------------------------------------------------------

def test_rank_ladder_math():
    floors = [(r.name, r.floor) for r in renown_svc.RANKS]
    # floors calibrated to what a seven-week term really earns (sim/income.py:
    # the top of the class is a Magnate by about day 35, with stars to follow)
    assert floors == [("Peddler", 0), ("Hawker", 80), ("Shopkeeper", 250),
                      ("Trader", 600), ("Merchant", 950), ("Magnate", 1500)]
    for renown, name in [(0, "Peddler"), (79, "Peddler"), (80, "Hawker"),
                         (249, "Hawker"), (250, "Shopkeeper"), (599, "Shopkeeper"),
                         (600, "Trader"), (949, "Trader"), (950, "Merchant"),
                         (1499, "Merchant"), (1500, "Magnate"), (10**6, "Magnate")]:
        assert renown_svc.rank_of(renown).name == name, renown
    mid = renown_svc.rank_view(165)
    assert mid == {"id": "hawker", "name": "Hawker", "index": 1, "floor": 80,
                   "next_at": 250, "next": "Shopkeeper", "to_next": 85,
                   "progress": 0.5, "slots": 3, "prestige": None}
    top = renown_svc.rank_view(5000)
    assert top["id"] == "magnate" and top["next_at"] is None and top["progress"] == 1.0
    # ... and renown keeps meaning something past the top rank: prestige stars
    assert top["prestige"]["stars"] == (5000 - 1500) // renown_svc.PRESTIGE_STEP == 14
    assert top["prestige"]["to_next"] == 1500 + 15 * renown_svc.PRESTIGE_STEP - 5000
    assert renown_svc.rank_view(1500)["prestige"]["stars"] == 0
    assert renown_svc.rank_view(0)["progress"] == 0.0
    assert renown_svc.rank_view(-50)["id"] == "peddler"
    slots = [r.slots for r in renown_svc.RANKS]
    assert slots == sorted(slots) and len(set(slots)) == 6   # each rank opens more
    from app.services import shopkit
    assert shopkit.RANK_SLOTS == {r.id: r.slots for r in renown_svc.RANKS}


async def test_renown_award_logs_and_ranks_up(game):
    wid = uuid.UUID(game["world_id"])
    pid = uuid.UUID(game["students"][0]["player_id"])
    async with game["session_factory"]() as db:
        async with db.begin():
            world, player = await db.get(World, wid), await db.get(Player, pid)
            first = await renown_svc.award(db, world, player, 60, "test")
            assert first["renown"] == 60 and first["rank_up"] is None
            second = await renown_svc.award(db, world, player, 60, "test")
            assert second["renown"] == 120
            assert second["rank_up"]["from"]["id"] == "peddler"
            assert second["rank_up"]["to"] == {
                "id": "hawker", "name": "Hawker", "slots": 3,
                "perk": renown_svc.RANKS[1].perk}
            # Renown never goes down and a zero grant leaves no trace.
            assert (await renown_svc.award(db, world, player, 0, "test"))["amount"] == 0
            assert (await renown_svc.award(db, world, player, -500, "test"))["renown"] == 120
            npc = await db.scalar(select(Player).where(Player.world_id == wid,
                                                       Player.is_npc))
            assert (await renown_svc.award(db, world, npc, 50, "test"))["amount"] == 0
            assert not npc.renown
    events = await _count(game, EconEvent, EconEvent.kind == "renown",
                          EconEvent.actor_player_id == pid)
    assert events == 2
    me = (await _state(game, game["students"][0]))["player"]
    assert me["renown"] == 120 and me["rank"]["id"] == "hawker"
    assert me["rank"]["progress"] == round(40 / 170, 4) and me["rank"]["next_at"] == 250


async def test_achievement_pays_renown_once(game):
    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]
    assert (await _state(game, alice))["player"]["renown"] == 0
    inst = (await client.get(f"/worlds/{wid}/merchant", headers=hdr(alice["token"]))).json()
    legs = [{"port": port, "buy": {}} for port in inst["ports"][:-1]]
    r = await client.post(f"/worlds/{wid}/merchant/submit", headers=hdr(alice["token"]),
                          json={"legs": legs})
    assert r.status_code == 200, r.text
    state = await _state(game, alice)
    assert any(a["id"] == "traveling_merchant" for a in state["achievements"])
    assert state["player"]["renown"] == renown_svc.ACHIEVEMENT_RENOWN
    # Awarding the same achievement again is a no-op, for renown too.
    out = await _grant(game, alice, achievements=["traveling_merchant"])
    assert out["renown"] == renown_svc.ACHIEVEMENT_RENOWN
    # A trophy is worth a little more.
    out = await _grant(game, alice, achievements=["trophy:Old Whiskerjaw"])
    assert out["renown"] == renown_svc.ACHIEVEMENT_RENOWN + renown_svc.TROPHY_RENOWN


async def test_renown_is_never_a_grade_input(game):
    client, wid = game["client"], game["world_id"]
    prof, alice = game["instructor"], game["students"][0]
    before = (await client.get(f"/worlds/{wid}/instructor/gradebook",
                               headers=hdr(prof["token"]))).json()
    await _grant(game, alice, renown=5000)
    assert (await _state(game, alice))["player"]["rank"]["id"] == "magnate"
    after = (await client.get(f"/worlds/{wid}/instructor/gradebook",
                              headers=hdr(prof["token"]))).json()
    assert before == after


# -- errands: dealing ---------------------------------------------------------------------------

async def test_errands_are_dealt_deterministically(game):
    await _pin_seed(game)
    alice = game["students"][0]
    first = await _errands(game, alice)
    assert first == await _errands(game, alice)
    assert first["day"] == 0 and first["of"] == 3 and first["done"] == 0
    assert not first["all_done"] and first["collectable"] == 0
    chest = dict(first["chest"])
    offer = chest.pop("offer")
    assert chest == {"claimable": False, "claimed": False, "crates": 3,
                     "bonus_renown": errands_svc.FULL_SET_RENOWN,
                     "picked": None, "reward": None, "reveal": None}
    # Stage 5: three shut crates, labelled by kind (three different kinds, one
    # of them coppers), with no amount anywhere on a label.
    assert [o["crate"] for o in offer] == [0, 1, 2]
    assert len({o["kind"] for o in offer}) == 3 and "coins" in {o["kind"] for o in offer}
    assert all(o["label"] and o["icon"] and not any(ch.isdigit() for ch in o["label"])
               for o in offer)
    assert all(set(o) <= {"crate", "kind", "label", "icon", "good_id"} for o in offer)
    assert [i["slot"] for i in first["items"]] == ["easy", "trade", "work"]
    assert [i["renown"] for i in first["items"]] == [10, 15, 20]
    for item in first["items"]:
        assert set(item) == {"id", "kind", "slot", "title", "detail", "target",
                             "progress", "done", "go", "renown", "collected"}
        assert item["go"] in PLACES and item["target"] >= 1
        assert item["progress"] == 0 and not item["done"] and not item["collected"]
        assert item["title"] and item["detail"]
        assert "—" not in item["title"] + item["detail"]   # no em-dashes in Pip's voice
    # Reading errands never writes: no row until a POST touches the day.
    assert await _count(game, DailyErrand) == 0


async def test_errand_deal_is_pure_and_varied(game):
    await _pin_seed(game)
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        players = [await db.get(Player, uuid.UUID(s["player_id"]))
                   for s in game["students"]]
    alice = players[0]
    week_of = {}
    previous: set[str] = set()
    seen: set[str] = set()
    for day in range(0, 28):
        items = errands_svc.deal(world, alice, day=day)
        assert items == errands_svc.deal(world, alice, day=day)      # pure
        kinds = {i["kind"] for i in items}
        assert len(kinds) == 3
        assert not kinds & previous, f"day {day} repeats yesterday: {kinds & previous}"
        assert all(i["id"] == f"d{day}-{i['kind']}" for i in items)
        previous, seen = kinds, seen | kinds
        week_of[day] = kinds
    assert len(seen) >= 9, f"four weeks should range across the pool: {seen}"
    # Week 1 never asks for a verb that does not exist yet.
    week1 = {i["kind"] for d in range(7) for i in errands_svc.deal(world, alice, day=d, week=1)}
    assert "craft" not in week1
    # A quota or a closed season takes fishing off the list.
    world.fishing_rules = {"quota": 2}
    assert all(i["kind"] != "fish" for d in range(28)
               for i in errands_svc.deal(world, alice, day=d))
    world.fishing_rules = {}
    # Merchants do not all get the same list.
    deals = {tuple(i["kind"] for i in errands_svc.deal(world, p, day=3)) for p in players}
    assert len(deals) >= 2


async def test_errands_freeze_on_first_post(game):
    await _pin_seed(game)
    client, wid = game["client"], game["world_id"]
    alice, prof = game["students"][0], game["instructor"]
    before = await _errands(game, alice)
    r = await client.post(f"/worlds/{wid}/errands/collect", headers=hdr(alice["token"]))
    assert r.status_code == 200 and r.json()["collected"] == []
    assert await _count(game, DailyErrand) == 1
    # The instructor advances the week at noon: today's errands do not change.
    r = await client.post(f"/worlds/{wid}/instructor/advance-week",
                          headers=hdr(prof["token"]))
    assert r.status_code == 200
    after = await _errands(game, alice)
    assert [(i["id"], i["target"]) for i in after["items"]] == \
        [(i["id"], i["target"]) for i in before["items"]]


# -- errands: progress from the event log ---------------------------------------------------------

@pytest.mark.parametrize("kinds_targets", [
    [("crier", 1), ("sell", 4), ("gather", 6)],
    [("puzzle", 1), ("buy", 3), ("craft", 2)],
    [("check", 1), ("shop", 6), ("effort", 12)],
    [("haggle", 1), ("trade_both", 2), ("revenue", 200)],
    [("fish", 2), ("sell", 6), ("effort", 12)],
    [("crier", 1), ("visit", 1), ("rush", 1)],      # the v2 shop verbs
])
async def test_errand_progress_comes_from_the_event_log(game, kinds_targets):
    alice, bob = game["students"][0], game["students"][1]
    await _grant(game, alice, effort=80)
    items = await _force_errands(game, alice, kinds_targets)
    assert (await _errands(game, alice))["done"] == 0
    for n, item in enumerate(items, start=1):
        await _fulfil(game, alice, bob, item)
        view = await _errands(game, alice)
        got = next(i for i in view["items"] if i["id"] == item["id"])
        assert got["done"] and got["progress"] == got["target"], got   # capped at target
        assert view["done"] == n
    view = await _errands(game, alice)
    assert view["all_done"] and view["collectable"] == 3 and view["chest"]["claimable"]
    # Bob did the other half of those trades; none of it counts for him wrongly.
    state = await _state(game, alice)
    assert state["errands"] == {"done": 3, "of": 3, "claimable": True,
                                "claimed": False, "collectable": 3}


def test_every_errand_kind_reads_the_ledger():
    led = errands_svc.DayLedger(
        gathered={"wool": 9, "grain": 2}, gather_effort=5, crafted=3, craft_effort=6,
        casts=2, fish=3, puzzle_done=1, checks=2, shelf={"wool": 4, "cloth": 2},
        shop_coins=120, shop_sold=4, haggles=1, crier_reads=1, meals=1,
        rushes=1, rush_stars=4, visits=2, forecasts=1, released=2,
        sold_qty=5, sold_coins=150, bought_qty=0, bought_coins=0)
    want = {"puzzle": 1, "check": 2, "crier": 1, "haggle": 1, "fish": 2, "meal": 1,
            # trade_both: a sale (5 at the Market, 4 over the counter) and a purchase
            # (none at the Market, 2 on Shop Row: stage 5 counts the Row and the counter)
            "sell": 5, "buy": 0, "shop": 6, "trade_both": 2, "craft": 3,
            "rush": 1, "rush_stars": 4, "visit": 2,
            "forecast": 1, "land": 3, "release": 2,
            "effort": 5 + 6 + 2 * T.BALANCE["fishing_effort_cost"], "revenue": 270}
    # no purchase anywhere: only the sale half is done
    alone = errands_svc.DayLedger(shop_sold=4)
    assert errands_svc.progress_of({"kind": "trade_both", "target": 2}, alone) == 1
    for kind, expected in want.items():
        assert errands_svc.progress_of({"kind": kind, "target": 1}, led) == expected, kind
    assert errands_svc.progress_of({"kind": "gather", "good": "wool"}, led) == 9
    assert errands_svc.progress_of({"kind": "gather"}, led) == 11
    assert set(want) | {"gather"} == {d.kind for d in errands_svc.POOL}
    for d in errands_svc.POOL:   # every kind has copy and a real place to go
        title, detail = errands_svc.describe({"kind": d.kind, "target": 2, "good": "wool"})
        assert title and detail and d.go in PLACES


async def test_meal_errand_waits_for_the_verb_and_reads_its_event(game, monkeypatch):
    alice = game["students"][0]
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        player = await db.get(Player, uuid.UUID(alice["player_id"]))
    monkeypatch.setattr(errands_svc, "meals_exist", lambda: False)
    assert all(i["kind"] != "meal" for d in range(40)
               for i in errands_svc.deal(world, player, day=d))
    monkeypatch.setattr(errands_svc, "meals_exist", lambda: True)
    assert any(i["kind"] == "meal" for d in range(40)
               for i in errands_svc.deal(world, player, day=d))
    await _force_errands(game, alice, [("meal", 1), ("sell", 4), ("gather", 6)])
    async with game["session_factory"]() as db:
        async with db.begin():
            db.add(EconEvent(world_id=world.id, world_day=world.world_day, kind="meal",
                             actor_player_id=player.id, payload={"good": "bread"}))
    meal = next(i for i in (await _errands(game, alice))["items"] if i["kind"] == "meal")
    assert meal["done"] and meal["go"] == "workshop"


# -- errands: collect and the chest --------------------------------------------------------------------

async def test_collect_pays_renown_once(game):
    client, wid = game["client"], game["world_id"]
    alice, bob = game["students"][0], game["students"][1]
    items = await _force_errands(game, alice, [("crier", 1), ("sell", 4), ("gather", 6)])
    await _fulfil(game, alice, bob, items[0])
    r = await client.post(f"/worlds/{wid}/errands/collect", headers=hdr(alice["token"]))
    out = r.json()
    assert [c["kind"] for c in out["collected"]] == ["crier"]
    assert out["renown_gained"] == 10 and out["renown"] == 10
    assert out["rank"]["id"] == "peddler" and out["rank_up"] is None
    assert out["errands"]["collectable"] == 0
    assert next(i for i in out["errands"]["items"] if i["kind"] == "crier")["collected"]
    # Again: nothing new, nothing paid.
    out = (await client.post(f"/worlds/{wid}/errands/collect",
                             headers=hdr(alice["token"]))).json()
    assert out["collected"] == [] and out["renown_gained"] == 0 and out["renown"] == 10
    assert await _count(game, EconEvent, EconEvent.kind == "errand_done") == 1


async def test_chest_needs_all_three_and_opens_exactly_once(game):
    client, wid = game["client"], game["world_id"]
    alice, bob = game["students"][0], game["students"][1]
    await _grant(game, alice, effort=40)
    items = await _force_errands(game, alice, [("crier", 1), ("sell", 4), ("gather", 6)])
    h = hdr(alice["token"])

    r = await client.post(f"/worlds/{wid}/errands/claim", headers=h, json={"crate": 1})
    assert r.status_code == 400 and "finish all three" in r.json()["detail"]
    for item in items:
        await _fulfil(game, alice, bob, item)
    for bad in (3, -1):
        r = await client.post(f"/worlds/{wid}/errands/claim", headers=h, json={"crate": bad})
        assert r.status_code == 400

    before = (await _state(game, alice))["player"]
    r = await client.post(f"/worlds/{wid}/errands/claim", headers=h, json={"crate": 1})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["crate"] == 1 and len(out["crates"]) == 3
    assert [c["picked"] for c in out["crates"]] == [False, True, False]
    assert out["crates"][1]["kind"] == out["reward"]["kind"]
    # Stage 5: three DIFFERENT kinds, one of them always coppers.
    kinds = [c["kind"] for c in out["crates"]]
    assert len(set(kinds)) == 3 and "coins" in kinds
    assert set(kinds) <= {"coins", "effort", "renown", "stock", "fish", "kit"}
    for c in out["crates"]:
        assert c["label"]
        if c["kind"] == "coins":
            # balance v3: 30-90 at the week-1 scale, x1.5 in the fixture's week 2
            # (the floor: with no rush behind her the crate is not sized up)
            assert T.scaled(30, 2) <= c["amount"] <= T.scaled(90, 2) and c["amount"] % 5 == 0
    # The claim collected the three errands (10 + 15 + 20) and the full-set bonus.
    assert [c["kind"] for c in out["collected"]] == ["crier", "sell", "gather"]
    reward = out["reward"]
    crate_renown = reward["gained"] if reward["kind"] == "renown" else 0
    assert out["renown"] == 45 + errands_svc.FULL_SET_RENOWN + crate_renown
    assert out["renown_gained"] == out["renown"]
    after = (await _state(game, alice))["player"]
    assert after["renown"] == out["renown"]
    if reward["kind"] == "coins":
        assert after["coins"] == before["coins"] + reward["amount"] == out["coins"]
    elif reward["kind"] == "effort":
        assert after["effort"] == before["effort"] + reward["gained"] == out["effort"]
        # The crate never lifts effort past the cap (the dev grant above may
        # already have put Alice over it, in which case the crate adds nothing).
        assert reward["gained"] == max(0, min(reward["amount"],
                                              T.BALANCE["effort_cap"] - before["effort"]))
    elif reward["kind"] in ("stock", "fish"):
        inv = (await _state(game, alice))["inventory"]
        assert reward["gained"] == reward["amount"] >= 1
        assert inv[reward["good_id"]] >= reward["amount"]
    assert await _count(game, EconEvent, EconEvent.kind == "errand_chest") == 1

    # Exactly once: a second pick, of any crate, is refused and pays nothing.
    for crate in (0, 1, 2):
        r = await client.post(f"/worlds/{wid}/errands/claim", headers=h, json={"crate": crate})
        assert r.status_code == 400 and "already opened" in r.json()["detail"]
    final = (await _state(game, alice))["player"]
    assert (final["coins"], final["effort"], final["renown"]) == \
        (after["coins"], after["effort"], after["renown"])
    assert await _count(game, EconEvent, EconEvent.kind == "errand_chest") == 1

    view = await _errands(game, alice)
    assert view["chest"]["claimed"] and not view["chest"]["claimable"]
    assert view["chest"]["picked"] == 1 and view["chest"]["reward"]["kind"] == reward["kind"]
    assert [c["picked"] for c in view["chest"]["reveal"]] == [False, True, False]
    state = await _state(game, alice)
    assert state["errands"]["claimed"] and not state["errands"]["claimable"]
    assert not state["badges"]["chest_ready"]


async def test_chest_contents_are_fixed_before_the_choice(game):
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        player = await db.get(Player, uuid.UUID(game["students"][0]["player_id"]))
    kinds = set()
    for day in range(60):
        dealt = errands_svc.crates(world, player, day)
        assert dealt == errands_svc.crates(world, player, day)
        assert len(dealt) == 3
        for c in dealt:
            kinds.add(c["kind"])
            if c["kind"] == "coins":
                # balance v3: 30-90 before the week's scale (x1.5 in week 2)
                lo, hi = T.REWARDS["chest_coins"]
                assert T.scaled(lo, world.current_week) <= c["amount"] \
                    <= T.scaled(hi, world.current_week)
                assert c["amount"] % 5 == 0
            elif c["kind"] == "effort":
                assert c["amount"] in errands_svc.CHEST_EFFORTS
            elif c["kind"] == "renown":
                assert c["amount"] in errands_svc.CHEST_RENOWN
            elif c["kind"] == "fish":
                assert c["good_id"] == "fish" and 3 <= c["amount"] <= 5
            elif c["kind"] == "stock":
                assert c["good_id"] in T.GOODS and T.GOODS[c["good_id"]].unlock_week <= 2
            else:
                assert c["kind"] == "kit" and c["amount"] == 1
        # stage 5: three different kinds every day, one of them always coppers
        assert len({c["kind"] for c in dealt}) == 3 and any(c["kind"] == "coins" for c in dealt)
        assert errands_svc.offer(world, player, day) == errands_svc.offer(world, player, day)
        assert [o["kind"] for o in errands_svc.offer(world, player, day)] == [c["kind"] for c in dealt]
    assert kinds == {"coins", "effort", "renown", "stock", "fish", "kit"}


async def test_a_new_day_deals_new_errands_and_a_new_chest(game):
    alice, bob = game["students"][0], game["students"][1]
    client, wid = game["client"], game["world_id"]
    items = await _force_errands(game, alice, [("crier", 1), ("sell", 4), ("shop", 4)])
    for item in items:
        await _fulfil(game, alice, bob, item)
    r = await client.post(f"/worlds/{wid}/errands/claim", headers=hdr(alice["token"]),
                          json={"crate": 0})
    assert r.status_code == 200
    await _close(game)
    view = await _errands(game, alice)
    assert view["day"] == 1 and view["done"] == 0
    assert not view["chest"]["claimed"] and not view["chest"]["claimable"]
    assert all(i["id"].startswith("d1-") for i in view["items"])


# -- /state --------------------------------------------------------------------------------------------

async def test_state_keeps_old_keys_and_adds_the_game_layer(game):
    alice = game["students"][0]
    state = await _state(game, alice)
    for key in ("world", "player", "goods", "inventory", "facilities", "open_orders",
                "achievements", "cosmetics", "loan", "nudge", "licenses",
                "check_available", "daily_bonus", "effort_cap", "effort_per_day"):
        assert key in state, key
    for key in ("id", "week", "day", "state", "market_rules", "fishing_rules", "smog",
                "demo"):
        assert key in state["world"], key
    for key in ("id", "merchant", "coins", "effort", "aptitude"):
        assert key in state["player"], key

    world, me = state["world"], state["player"]
    assert isinstance(world["secs_to_close"], int) and 0 <= world["secs_to_close"] <= 2 * 86400
    assert world["dev"] is True and world["variant"] is None
    assert world["conditions"] == []
    assert set(world["headline"]) == {"title", "kind", "day", "art"}
    assert world["headline"]["title"] and world["headline"]["day"] == 0
    assert world["headline"]["kind"] == "news"       # the welcome edition
    assert me["renown"] == 0
    assert set(me["rank"]) >= {"id", "name", "floor", "next_at", "progress"}
    assert me["rank"]["id"] == "peddler" and me["rank"]["next_at"] == 80
    assert set(me["house"]) >= {"id", "name", "color"}
    assert isinstance(me["net_worth"], int) and me["net_worth"] >= me["coins"]
    assert me["standing"]["of"] == 3 and 1 <= me["standing"]["pos"] <= 3
    assert state["streaks"]["login"] == 1 and state["streaks"]["puzzle"] == 0
    assert set(state["errands"]) >= {"done", "of", "claimable"}
    assert state["errands"]["of"] == 3
    assert set(state["badges"]) >= {
        "crier_unread", "puzzle_open", "check_ready", "haggle_open", "open_stalls",
        "shop_empty", "effort_brimming", "loan"}
    assert state["dawn"] == {"day": None, "pending": False}


async def test_state_badges_follow_play(game):
    client, wid = game["client"], game["world_id"]
    alice, bob = game["students"][0], game["students"][1]
    h = hdr(alice["token"])
    badges = (await _state(game, alice))["badges"]
    assert badges["crier_unread"] >= 1          # the welcome edition
    assert badges["puzzle_open"] and badges["haggle_open"] and badges["shop_empty"]
    assert badges["check_ready"] and badges["open_stalls"] == 0
    assert not badges["effort_brimming"] and not badges["loan"]

    assert (await client.post(f"/worlds/{wid}/crier/read", headers=h)).json() == {
        "unread": 0, "read_through_day": 0}
    await _fulfil(game, alice, bob, {"kind": "puzzle", "target": 1})
    await _fulfil(game, alice, bob, {"kind": "check", "target": 1})
    await _fulfil(game, alice, bob, {"kind": "haggle", "target": 1})
    await _fulfil(game, alice, bob, {"kind": "shop", "target": 3})
    await _grant(game, alice, goods={"grain": 2}, effort=20)
    r = await client.post(f"/worlds/{wid}/orders", headers=h,
                          json={"good_id": "grain", "side": "sell", "qty": 2, "price": 990})
    assert r.json()["status"] == "open"
    state = await _state(game, alice)
    badges = state["badges"]
    assert badges["crier_unread"] == 0 and not badges["puzzle_open"]
    assert not badges["check_ready"] and not badges["haggle_open"]
    assert not badges["shop_empty"] and badges["open_stalls"] == 1
    assert badges["effort_brimming"]
    assert state["streaks"]["puzzle"] == 1

    # A fresh edition relights the Crier; reading it once a day logs one event.
    await _close(game)
    assert (await _state(game, alice))["badges"]["crier_unread"] >= 1
    for _ in range(2):
        assert (await client.post(f"/worlds/{wid}/crier/read", headers=h)).status_code == 200
    assert (await _state(game, alice))["badges"]["crier_unread"] == 0
    assert await _count(game, EconEvent, EconEvent.kind == "crier_read",
                        EconEvent.world_day == 1) == 1


async def test_reads_do_not_write(game):
    client, wid = game["client"], game["world_id"]
    alice, bob = game["students"][0], game["students"][1]
    await _trade(game, alice, bob, "grain", 3, 30)
    await _close(game)
    await _state(game, alice)                     # the one allowed write: the chest
    events = await _count(game, EconEvent)
    for path in ("state", "errands", "dawn", "dawn?day=0", "leaderboards", "profile",
                 "ranks", "state", "errands"):
        r = await client.get(f"/worlds/{wid}/{path}", headers=hdr(alice["token"]))
        assert r.status_code == 200, (path, r.text)
    assert await _count(game, EconEvent) == events
    assert await _count(game, DailyErrand) == 0
    async with game["session_factory"]() as db:
        player = await db.get(Player, uuid.UUID(alice["player_id"]))
        assert player.dawn_seen_day == -1 and player.crier_read_count == 0


async def test_net_worth_counts_what_is_tied_up(game):
    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]
    h = hdr(alice["token"])
    await _grant(game, alice, goods={"grain": 20}, coins=300)
    base = (await _state(game, alice))["player"]["net_worth"]
    # A stall, a shelf and a bid: the goods and coins are still hers.
    await client.post(f"/worlds/{wid}/orders", headers=h,
                      json={"good_id": "grain", "side": "sell", "qty": 5, "price": 990})
    await client.post(f"/worlds/{wid}/shop", headers=h,
                      json={"good_id": "grain", "price": 990, "qty": 6})
    r = await client.post(f"/worlds/{wid}/orders", headers=h,
                          json={"good_id": "wool", "side": "buy", "qty": 4, "price": 5})
    assert r.json()["status"] == "open"
    state = await _state(game, alice)
    assert state["player"]["net_worth"] == base
    assert state["badges"]["open_stalls"] == 1 and state["badges"]["open_bids"] == 1


# -- the town's clock, repaint and news ---------------------------------------------------------------------

def test_secs_to_close_counts_to_the_nightly_cron():
    world = World(state="active", config={})
    utc = timezone.utc
    assert dawn_svc.secs_to_close(world, datetime(2026, 3, 1, 3, 0, tzinfo=utc)) == 7140
    assert dawn_svc.secs_to_close(world, datetime(2026, 3, 1, 4, 59, tzinfo=utc)) == 86400
    assert dawn_svc.secs_to_close(world, datetime(2026, 3, 1, 5, 0, tzinfo=utc)) == 86340
    # Closed by hand earlier today: tonight's cron will skip this world.
    world.config = {"last_close_date": "2026-03-01"}
    assert dawn_svc.secs_to_close(world, datetime(2026, 3, 1, 3, 0, tzinfo=utc)) == 7140 + 86400
    # ...but the cron's own close at 04:59 does not push tomorrow's away.
    assert dawn_svc.secs_to_close(world, datetime(2026, 3, 1, 5, 0, tzinfo=utc)) == 86340
    for state in ("epilogue", "archived", "draft"):
        assert dawn_svc.secs_to_close(World(state=state, config={})) is None
    assert dawn_svc.secs_to_close(World(state="active",
                                        config={"demo_candidate": True})) is None


def test_event_art_matches_the_frontend_mapping():
    cases = {
        "The Lantern Festival begins!": "events/festival",
        "Drought! The fields crack and the grain withers.": "events/drought",
        "The Bread Decree is repealed.": "events/decree",
        "By royal decree: bread shall not sell above 150 coppers!": "events/decree",
        "A trade caravan arrives, hungry for wares!": "events/merchant",
        "The Guild offers Charters": "events/charter",
        "The Crown auctions 4 exclusive Glowdye licenses!": "events/auction",
        "Gray skies over the district": "events/gray_skies",
        "Emergency fishery quota": "events/fishery_collapse",
        "THE MARKET WARS BEGIN": "events/market_wars",
        "Day 12 Market Close: Bread soars to 240!": None,
        "A warm welcome and a fair reward": None,     # "war" inside a word is not a war
        "": None,
    }
    for title, slot in cases.items():
        assert dawn_svc.event_art(title) == slot, title
    assert dawn_svc.event_art(None) is None


async def _intervene(game, kind, params, headline=None):
    r = await game["client"].post(
        f"/worlds/{game['world_id']}/instructor/interventions",
        headers=hdr(game["instructor"]["token"]),
        json={"kind": kind, "params": params, "headline": headline})
    assert r.status_code == 200, r.text


async def test_variant_follows_what_is_in_force(game):
    alice = game["students"][0]
    wid = uuid.UUID(game["world_id"])
    assert (await _state(game, alice))["world"]["variant"] is None

    # An ordinary demand bump is a condition, but not a festival.
    await _intervene(game, "demand_shock", {"goods": ["bread"], "price_mult": 1.4,
                                            "qty_mult": 1.2, "days": 2})
    world = (await _state(game, alice))["world"]
    assert world["variant"] is None and world["conditions"][0]["kind"] == "boom"

    await _intervene(game, "supply_shock", {"good": "grain", "price_mult": 1.6,
                                            "qty_mult": 0.45, "days": 3},
                     headline="Drought! The fields crack and the grain withers.")
    world = (await _state(game, alice))["world"]
    assert world["variant"] == "drought"
    drought = next(c for c in world["conditions"] if c["kind"] == "drought")
    assert drought["goods"] == ["grain"] and drought["art"] == "events/drought"
    assert drought["since_day"] == 0 and drought["until_day"] == 2
    assert drought["title"] == "Drought! The fields crack and the grain withers."
    assert world["headline"]["art"] == "events/drought"

    await _intervene(game, "demand_shock", {"goods": ["garments", "bread"],
                                            "price_mult": 1.7, "qty_mult": 1.8, "days": 2},
                     headline="The Lantern Festival begins!")
    world = (await _state(game, alice))["world"]
    assert world["variant"] == "festival"            # festival outranks drought
    assert world["headline"]["title"] == "The Lantern Festival begins!"

    async with game["session_factory"]() as db:
        async with db.begin():
            w = await db.get(World, wid)
            w.state = "tournament"
    assert (await _state(game, alice))["world"]["variant"] == "tournament"
    async with game["session_factory"]() as db:
        async with db.begin():
            w = await db.get(World, wid)
            w.state = "active"

    # Shocks run out on their own: two closes later the festival is over, the
    # three-day drought is on its last day, then nothing.
    await _close(game)
    assert (await _state(game, alice))["world"]["variant"] == "festival"
    await _close(game)
    assert (await _state(game, alice))["world"]["variant"] == "drought"
    await _close(game)
    assert (await _state(game, alice))["world"]["variant"] is None

    async with game["session_factory"]() as db:
        async with db.begin():
            w = await db.get(World, wid)
            w.smog = dawn_svc.SMOG_VARIANT_FLOOR
    assert (await _state(game, alice))["world"]["variant"] == "smog"

    await _intervene(game, "price_ceiling", {"good": "bread", "price": 150})
    kinds = {c["kind"] for c in (await _state(game, alice))["world"]["conditions"]}
    assert {"smog", "ceiling"} <= kinds


async def test_teaser_only_tells_what_the_town_already_knows(game):
    wid = uuid.UUID(game["world_id"])

    async def teaser():
        async with game["session_factory"]() as db:
            return await dawn_svc.teaser(db, await db.get(World, wid))

    # The fixture world is manual-paced and its script lies weeks ahead.
    assert await teaser() is None
    async with game["session_factory"]() as db:
        async with db.begin():
            await db.execute(ScheduledEvent.__table__.delete().where(
                ScheduledEvent.world_id == wid))
            db.add(ScheduledEvent(world_id=wid, world_day=1, kind="supply_shock",
                                  params={"good": "grain", "days": 10,
                                          "headline": "Drought! The grain withers."}))
            db.add(ScheduledEvent(world_id=wid, world_day=2, kind="demand_shock",
                                  params={"goods": ["garments", "bread"], "days": 3,
                                          "headline": "The Lantern Festival begins!"}))
    # A drought tomorrow and an unannounced festival: both secret.
    assert await teaser() is None
    async with game["session_factory"]() as db:
        async with db.begin():
            db.add(CrierPost(world_id=wid, world_day=0, kind="news",
                             title="The Lantern Festival approaches!", body="Soon."))
    t = await teaser()
    assert t["kind"] == "festival" and t["in_days"] == 3 and t["day"] == 3
    assert t["title"] == "The Lantern Festival opens in 3 days"
    assert "garments and bread" in t["detail"] and t["art"] == "events/festival"
    assert "rought" not in str(t)

    # An open auction is public, and sooner.
    async with game["session_factory"]() as db:
        async with db.begin():
            db.add(ScheduledEvent(world_id=wid, world_day=0, kind="license_auction_close",
                                  params={"good": "glowdye", "auction_id": "g1",
                                          "licenses": 4}))
    t = await teaser()
    assert t["kind"] == "auction" and t["in_days"] == 0
    assert t["title"] == "Sealed bids for the glowdye licences close tonight"

    # Calendar pacing: the turn of the week is common knowledge two days out.
    async with game["session_factory"]() as db:
        async with db.begin():
            await db.execute(ScheduledEvent.__table__.delete().where(
                ScheduledEvent.world_id == wid))
            w = await db.get(World, wid)
            w.config = {**w.config, "pacing": "calendar"}
            w.world_day = 5
    t = await teaser()
    assert t["kind"] == "new_week" and t["in_days"] == 2
    assert t["title"] == "Week 3 opens in 2 days" and "herbs" in t["detail"]
    async with game["session_factory"]() as db:
        async with db.begin():
            (await db.get(World, wid)).world_day = 3
    assert await teaser() is None


# -- the dawn report --------------------------------------------------------------------------------------------

async def test_dawn_is_empty_before_the_first_close(game):
    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]
    r = await client.get(f"/worlds/{wid}/dawn", headers=hdr(alice["token"]))
    assert r.status_code == 200
    d = r.json()
    assert d["day"] is None and d["till"]["sales"] == [] and d["works"]["produced"] == []
    assert d["stalls"]["sold"] == [] and d["movers"] == [] and d["achievements"] == []
    assert d["headline"] is None and d["teaser"] is None and d["house"] is None
    r = await client.get(f"/worlds/{wid}/dawn?day=0", headers=hdr(alice["token"]))
    assert r.status_code == 400


async def test_dawn_names_the_townsperson_not_the_npc_account(game):
    """A deal with the town is a deal with a face: the dawn report names the
    persona the lane showed (and carries its portrait), never the NPC account."""
    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]
    h = hdr(alice["token"])
    await _grant(game, alice, goods={"grain": 4})
    async with game["session_factory"]() as db:
        async with db.begin():
            from app.services import npc as npc_svc
            from app.services import townsfolk

            # The fixture's town is paused: wake the grain buyers for this test.
            world = await db.get(World, uuid.UUID(wid))
            await townsfolk.set_paused(db, world, False, good_id="grain")
            await npc_svc.refresh_npc_orders(db, world)
    r = await client.post(f"/worlds/{wid}/orders", headers=h,
                          json={"good_id": "grain", "side": "sell", "qty": 2})
    assert r.status_code == 200, r.text
    fills = r.json()["fills"]
    assert fills and r.json()["filled_qty"] == 2
    await _close(game)

    d = (await client.get(f"/worlds/{wid}/dawn", headers=h)).json()
    sold = d["stalls"]["sold"]
    assert sold and sum(row["qty"] for row in sold) == 2
    npc_names = {"The Townsfolk", "The Caravans", "Countryside"}
    for row in sold:
        assert row["kind"] in ("townsfolk", "caravan")
        assert row["to"] not in npc_names
        assert row["portrait"]
    assert {row["to"] for row in sold} == {f["with"]["name"] for f in fills}


async def test_dawn_report_after_a_real_day(game):
    client, wid = game["client"], game["world_id"]
    alice, bob = game["students"][0], game["students"][1]
    h = hdr(alice["token"])
    # balance v3: a farm (450) and a bakery (1300) are real money now
    await _grant(game, alice, coins=2200, goods={"grain": 40})

    # A day's work: a farm that will run, a bakery with nothing to bake, a
    # stocked shelf, a sale to Bob, a stall priced too high to sell, a trophy.
    for kind in ("farm", "bakery"):
        r = await client.post(f"/worlds/{wid}/facilities", headers=h, json={"kind": kind})
        assert r.status_code == 200, r.text
    r = await client.post(f"/worlds/{wid}/shop", headers=h,
                          json={"good_id": "grain", "price": 20, "qty": 12})
    assert r.status_code == 200, r.text
    await _trade(game, alice, bob, "grain", 5, 33)
    r = await client.post(f"/worlds/{wid}/orders", headers=h,
                          json={"good_id": "grain", "side": "sell", "qty": 3, "price": 990})
    assert r.json()["status"] == "open"
    await _grant(game, alice, achievements=["silver_tongue"])
    await _state(game, alice)                     # day-0 visit: the streak begins
    report = await _close(game)
    assert report["world_day"] == 0

    state = await _state(game, alice)             # opens the day-1 streak chest
    assert state["dawn"] == {"day": 0, "pending": True}
    assert state["badges"]["dawn_pending"]
    r = await client.get(f"/worlds/{wid}/dawn", headers=h)
    assert r.status_code == 200, r.text
    d = r.json()
    assert set(d) >= {"day", "week", "till", "works", "stalls", "movers", "worth",
                      "standing", "house", "headline", "achievements", "streak", "teaser"}
    assert d["day"] == 0 and d["week"] == 2 and d["today"] == 1
    assert d["latest"] and not d["seen"]

    # The till: what the shop sold overnight, straight from the shop_sale log.
    till = d["till"]
    assert till["sales"], "a shelf priced under the going rate sells overnight"
    for row in till["sales"]:
        assert set(row) == {"good", "qty", "price", "coins"}
        assert row["coins"] == row["qty"] * row["price"]
    assert till["sales"][0]["good"] == "grain" and till["sales"][0]["price"] == 20
    assert till["total"] == sum(r["coins"] for r in till["sales"]) > 0
    assert till["units"] == sum(r["qty"] for r in till["sales"])

    # The works: the farm produced and paid upkeep; the bakery sat idle, and says why.
    works = d["works"]
    farm = next(p for p in works["produced"] if p["facility"] == "farm")
    assert farm["good"] == "grain" and farm["qty"] > 0 and farm["name"]
    assert works["upkeep"] == sum(p["upkeep"] for p in works["produced"]) > 0
    assert [i["facility"] for i in works["idle"]] == ["bakery"]
    assert works["idle"][0]["reason"] == "no_inputs" and "flour" in works["idle"][0]["detail"]
    assert "flour" in works["idle"][0]["needs"]

    # The stalls: who bought, what came home unsold.
    stalls = d["stalls"]
    assert stalls["sold"] == [{"good": "grain", "qty": 5, "price": 33,
                               "to": "Student 1", "kind": "player",
                               "portrait": stalls["sold"][0]["portrait"],
                               "coins": 165}]
    assert stalls["sold"][0]["portrait"].startswith("avatars/a")
    assert stalls["total"] == 165 and stalls["units"] == 5
    assert stalls["returned"] == [{"good": "grain", "qty": 3}]
    assert d["purchases"]["bought"] == []

    # Movers: the good she holds, valued at the new close.
    grain = next(m for m in d["movers"] if m["good"] == "grain")
    assert set(grain) >= {"good", "close", "prev", "change_pct", "held", "value_change"}
    assert grain["close"] == 33 and grain["held"] > 0
    assert grain["value_change"] == grain["held"] * (grain["close"] - grain["prev"])
    assert grain["change_pct"] == round(100 * (33 - grain["prev"]) / grain["prev"], 1)

    assert d["worth"]["now"] > 0 and d["worth"]["prev"] is None and d["worth"]["delta"] is None
    assert d["standing"]["pos"] == 1 and d["standing"]["of"] == 3
    assert d["standing"]["prev_pos"] is None
    assert d["standing"]["passed"] == [] and d["standing"]["passed_by"] == []
    assert d["house"]["name"].startswith("House ") and d["house"]["of"] == 6
    assert d["house"]["pos"] == 1
    assert set(d["headline"]) == {"title", "kind", "day", "art", "body"}
    assert d["headline"]["day"] == 0 and d["headline"]["title"]
    names = [a["id"] for a in d["achievements"]]
    assert "silver_tongue" in names and "first_trade" in names   # one in the moment, one at the close
    assert all(set(a) == {"id", "name", "trophy", "renown"} for a in d["achievements"])
    assert d["renown"]["earned"] == 30 * len(names) == d["renown"]["total"]
    assert d["streak"] == {"count": 2, "coins": state["daily_bonus"]["coins"]}
    assert d["streak"]["coins"] > 0
    assert d["teaser"] is None
    assert d["errands"]["day"] == 1 and len(d["errands"]["items"]) == 3
    assert d["effort"]["now"] == (await _state(game, alice))["player"]["effort"]

    # Bob's morning: he bought from Alice, by name.
    b = (await client.get(f"/worlds/{wid}/dawn", headers=hdr(bob["token"]))).json()
    assert b["purchases"]["bought"] == [{"good": "grain", "qty": 5, "price": 33,
                                         "from": "Student 0", "kind": "player",
                                         "portrait": b["purchases"]["bought"][0]["portrait"],
                                         "coins": 165}]
    assert b["stalls"]["sold"] == [] and b["till"]["sales"] == []
    assert b["works"] == {"produced": [], "upkeep": 0, "idle": [],
                          # numbers round: upkeep (owed run or idle) and wages apart
                          "upkeep_only": 0, "wages": 0}
    assert b["standing"]["of"] == 3

    # Watching it clears the flag and freezes today's errands.
    r = await client.post(f"/worlds/{wid}/dawn/seen", headers=h)
    assert r.json() == {"seen_day": 0, "dawn": {"day": 0, "pending": False}}
    assert not (await _state(game, alice))["badges"]["dawn_pending"]
    assert (await client.get(f"/worlds/{wid}/dawn", headers=h)).json()["seen"]
    assert await _count(game, DailyErrand, DailyErrand.world_day == 1) == 1


async def test_dawn_tracks_worth_and_rivals_across_days(game):
    client, wid = game["client"], game["world_id"]
    alice, bob, cara = game["students"]
    await _close(game)                             # day 0: everyone level
    first = (await client.get(f"/worlds/{wid}/dawn", headers=hdr(cara["token"]))).json()
    start_pos = first["standing"]["pos"]
    await _grant(game, cara, coins=5000)           # day 1: Cara leaps ahead
    await _grant(game, alice, coins=10)
    await _close(game)

    d = (await client.get(f"/worlds/{wid}/dawn", headers=hdr(cara["token"]))).json()
    assert d["day"] == 1
    # A quiet day's lead story is the market report, minus its filing prefix.
    assert d["headline"]["kind"] == "market_report" and d["headline"]["day"] == 1
    assert d["headline"]["title"] and "Market Close" not in d["headline"]["title"]
    assert d["worth"]["delta"] == d["worth"]["now"] - d["worth"]["prev"] >= 5000
    assert d["standing"]["pos"] == 1 and d["standing"]["prev_pos"] == start_pos
    if start_pos > 1:
        assert d["standing"]["passed"] and d["standing"]["passed_by"] == []
        assert set(d["standing"]["passed"]) <= {"Student 0", "Student 1"}
    assert d["house"]["pos"] == 1 and d["house"]["delta"] >= 5000

    others = [(await client.get(f"/worlds/{wid}/dawn", headers=hdr(s["token"]))).json()
              for s in (alice, bob)]
    overtaken = [o for o in others if o["standing"]["prev_pos"] < start_pos]
    assert all(o["standing"]["passed_by"] == ["Student 2"] for o in overtaken)
    assert len(overtaken) == start_pos - 1

    # Yesterday's report is still there to be read; tomorrow's is not.
    old = (await client.get(f"/worlds/{wid}/dawn?day=0", headers=hdr(cara["token"]))).json()
    assert old["day"] == 0 and not old["latest"] and old["teaser"] is None
    assert old["errands"] is None and old["standing"]["pos"] == start_pos
    for bad in (2, 99, -1):
        r = await client.get(f"/worlds/{wid}/dawn?day={bad}", headers=hdr(cara["token"]))
        assert r.status_code == 400

    # Seen is a high-water mark and cannot be set to the future.
    r = await client.post(f"/worlds/{wid}/dawn/seen", headers=hdr(cara["token"]),
                          json={"day": 99})
    assert r.json()["seen_day"] == 1
    r = await client.post(f"/worlds/{wid}/dawn/seen", headers=hdr(cara["token"]),
                          json={"day": 0})
    assert r.json()["seen_day"] == 1


async def test_dawn_reads_the_economy_slices_optional_events(game):
    """Idle facilities, walk-outs and meals may arrive as events of their own;
    when they do the report uses them instead of guessing."""
    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]
    pid, world_id = uuid.UUID(alice["player_id"]), uuid.UUID(wid)
    async with game["session_factory"]() as db:
        async with db.begin():
            for kind, payload in [
                ("facility_idle", {"kind": "bakery", "reason": "no_coins"}),
                ("shop_sale", {"good": "grain", "qty": 2, "price": 30, "turned_away": 3}),
                ("shop_sale", {"good": "grain", "qty": 1, "price": 30}),
                ("shop_walkout", {"good": "wool", "qty": 2, "price": 80}),
            ]:
                db.add(EconEvent(world_id=world_id, world_day=0, kind=kind,
                                 actor_player_id=pid, payload=payload))
    await _close(game)
    d = (await client.get(f"/worlds/{wid}/dawn", headers=hdr(alice["token"]))).json()
    name = T.FACILITIES["bakery"].name
    assert d["works"]["idle"] == [{
        "facility": "bakery", "name": name, "reason": "no_coins", "needs": {},
        "detail": f"Your {name} could not cover its upkeep."}]
    assert d["till"]["sales"] == [{"good": "grain", "qty": 3, "price": 30, "coins": 90}]
    assert d["till"]["walked"] == 5


# -- leaderboards -----------------------------------------------------------------------------------------------

async def test_leaderboards_mark_you_and_carry_identity(game):
    client, wid = game["client"], game["world_id"]
    alice, bob, cara = game["students"]
    await client.post(f"/worlds/{wid}/profile", headers=hdr(bob["token"]),
                      json={"shop_name": "Wool & Whistle", "portrait": "a09"})
    await _grant(game, bob, renown=320, coins=900)
    await _grant(game, cara, renown=40)

    boards = (await client.get(f"/worlds/{wid}/leaderboards",
                               headers=hdr(bob["token"]))).json()
    assert set(boards) == {"wealth", "renown", "puzzle_streaks", "biggest_catch", "houses"}
    wealth = boards["wealth"]
    assert [r["pos"] for r in wealth] == [1, 2, 3]
    assert [r["you"] for r in wealth] == [True, False, False]
    assert wealth[0]["merchant"] == "Student 1" and wealth[0]["net_worth"] >= 1100
    assert wealth == sorted(wealth, key=lambda r: -r["net_worth"])
    for row in wealth:
        assert set(row) == {"pos", "player_id", "merchant", "shop_name", "portrait",
                            "rank", "house", "you", "net_worth"}
        assert row["portrait"] in profile_svc.PORTRAITS
        assert set(row["rank"]) == {"id", "name", "stars"}       # stars: prestige, 0 below Magnate
        assert row["house"]["color"].startswith("#")
    assert wealth[0]["shop_name"] == "Wool & Whistle" and wealth[0]["portrait"] == "avatars/a09"
    assert wealth[0]["rank"] == {"id": "shopkeeper", "name": "Shopkeeper", "stars": 0}
    assert wealth[1]["shop_name"] == "Student's"

    renown = boards["renown"]
    assert [(r["merchant"], r["renown"]) for r in renown] == [
        ("Student 1", 320), ("Student 2", 40), ("Student 0", 0)]
    assert [r["you"] for r in renown] == [True, False, False]

    houses = boards["houses"]
    assert len(houses) == 6 and sum(1 for h in houses if h["you"]) == 1
    mine = next(h for h in houses if h["you"])
    assert mine["members"] == 1 and mine["pos"] == 1 and mine["renown"] == 320
    for h in houses:
        assert set(h) >= {"house", "net_worth", "members", "id", "key", "color", "you", "pos"}

    # The same boards through Alice's eyes: she is the one marked.
    hers = (await client.get(f"/worlds/{wid}/leaderboards",
                             headers=hdr(alice["token"]))).json()
    assert [r["merchant"] for r in hers["wealth"] if r["you"]] == ["Student 0"]
    assert (await _state(game, bob))["player"]["standing"]["pos"] == 1


async def test_boards_include_streaks_and_catches_with_you(game):
    client, wid = game["client"], game["world_id"]
    alice, bob = game["students"][0], game["students"][1]
    await _fulfil(game, alice, bob, {"kind": "puzzle", "target": 1})
    await _grant(game, alice, effort=60)
    for _ in range(6):
        await client.post(f"/worlds/{wid}/fishing/cast", headers=hdr(alice["token"]))
    boards = (await client.get(f"/worlds/{wid}/leaderboards",
                               headers=hdr(alice["token"]))).json()
    streak = boards["puzzle_streaks"][0]
    assert streak["you"] and streak["streak"] == 1 and streak["alive"] and streak["pos"] == 1
    assert streak["portrait"] and streak["shop_name"]
    if boards["biggest_catch"]:
        assert boards["biggest_catch"][0]["you"] and boards["biggest_catch"][0]["weight"] > 0


async def test_long_boards_always_show_your_row(client, session_factory):
    prof = await register(client, name="Prof Long")
    world = await make_world(client, prof["token"])
    students = []
    for i in range(23):
        s = await register(client, name=f"Merchant {i:02d}")
        students.append({**s, **await join(client, s["token"], world["join_code"])})
    wid = world["world_id"]
    last = students[-1]
    async with session_factory() as db:
        async with db.begin():
            me = await db.get(Player, uuid.UUID(last["player_id"]))
            me.coins = 1                     # dead last: one copper, an empty pack
            await db.execute(Inventory.__table__.update().where(
                Inventory.player_id == me.id).values(qty=0))
    boards = (await client.get(f"/worlds/{wid}/leaderboards",
                               headers=hdr(last["token"]))).json()
    assert len(boards["wealth"]) == 21 and boards["wealth"][-1]["you"]
    assert boards["wealth"][-1]["pos"] == 23
    assert [r["pos"] for r in boards["wealth"][:20]] == list(range(1, 21))
    state = (await client.get(f"/worlds/{wid}/state", headers=hdr(last["token"]))).json()
    assert state["player"]["standing"]["pos"] == 23 and state["player"]["standing"]["of"] == 23
    assert state["player"]["standing"]["ahead"]["merchant"].startswith("Merchant")
    assert state["player"]["standing"]["behind"] is None


# -- the demo visitor --------------------------------------------------------------------------------------------

async def test_demo_visitor_has_an_identity_a_rank_and_a_dawn(client, session_factory):
    prof = await register(client, name="Prof Demo")
    world = await make_world(client, prof["token"])
    classmates = []
    for name in ("Maya Okafor", "Diego Santos", "Priya Nair", "Tom Becker"):
        s = await register(client, name=name)
        classmates.append({**s, **await join(client, s["token"], world["join_code"])})
    async with session_factory() as db:
        async with db.begin():
            w = await db.get(World, uuid.UUID(world["world_id"]))
            w.config = {**(w.config or {}), "is_demo": True, "rng_seed": "agora-demo"}
            w.current_week, w.world_day = 4, 25
            # Twenty-five days in, the class has made its money.
            for mate, coins in zip(classmates, (6000, 8000, 10000, 12000)):
                (await db.get(Player, uuid.UUID(mate["player_id"]))).coins = coins

    r = await client.post("/demo/student")
    assert r.status_code == 200, r.text
    visitor = r.json()
    vh, wid = hdr(visitor["token"]), visitor["world_id"]
    state = (await client.get(f"/worlds/{wid}/state", headers=vh)).json()
    me = state["player"]
    assert me["profile_set"] == {"shop_name": True, "portrait": True}
    assert me["shop_name"] in profile_svc.SHOP_NAME_BANK
    assert me["portrait"] in profile_svc.PORTRAITS
    # 25 days of errands at 14-20 a day plus three achievements: a Shopkeeper
    # (balance v3 floors: 250, with Trader at 600 in sight).
    assert 25 * 14 + 90 <= me["renown"] <= 25 * 20 + 90
    assert me["rank"]["id"] == "shopkeeper"
    assert state["dawn"] == {"day": 24, "pending": True}

    d = (await client.get(f"/worlds/{wid}/dawn", headers=vh)).json()
    assert d["day"] == 24 and len(d["till"]["sales"]) == 2 and d["till"]["total"] > 0
    assert len(d["works"]["produced"]) == 2 and d["works"]["idle"] == []
    assert d["works"]["upkeep"] > 0
    assert d["worth"]["delta"] > 0 and d["standing"]["pos"] is not None
    # A Shopkeeper's door: the Fine Front with every slot hung, and a week of
    # rush tags behind each shelf (the dots on the price ruler).
    front = (await client.get(f"/worlds/{wid}/shop/front", headers=vh)).json()
    assert front["front"] == "front_fine"
    assert front["slots"]["used"] == front["slots"]["open"] == 5
    assert len(front["shelves"]) == 2
    for shelf in front["shelves"]:
        dots = front["history"][shelf["good_id"]]
        assert len(dots) >= 5 and any(d["sold"] for d in dots)
    # (a 6-copper raw good has few distinct tags; the crafted shelf shows the spread)
    spread = [front["history"][s["good_id"]] for s in front["shelves"]]
    assert max(len({d["price"] for d in dots}) for dots in spread) >= 3
    assert any(d["walked"] for dots in spread for d in dots)
    # Dropped into the thick of the class, not the bottom of the board.
    standing = me["standing"]
    assert standing["of"] == 5 and standing["pos"] in (2, 3), standing
    assert standing["ahead"] and standing["behind"]

    # The class the visitor meets has faces, signs and ranks of its own.
    boards = (await client.get(f"/worlds/{wid}/leaderboards", headers=vh)).json()
    rows = [r for r in boards["wealth"] if not r["you"]]
    assert len(rows) == 4 and len({r["portrait"] for r in rows}) == 4
    named = [r for r in rows if r["shop_name"] in profile_svc.SHOP_NAME_BANK]
    assert len(named) >= 2 and len({r["shop_name"] for r in rows}) == 4
    assert me["shop_name"] not in {r["shop_name"] for r in rows}
    async with session_factory() as db:
        dressed = (await db.scalars(select(Player).where(
            Player.world_id == uuid.UUID(wid), ~Player.is_npc, ~Player.is_visitor))).all()
        portraits = {p.merchant_name: (p.portrait, p.shop_name) for p in dressed}
    assert all(portrait for portrait, _ in portraits.values())

    # A second visitor does not see the first on the boards, and the class is
    # dressed exactly once (same faces as before).
    second = (await client.post("/demo/student")).json()
    boards2 = (await client.get(f"/worlds/{wid}/leaderboards",
                                headers=hdr(second["token"]))).json()
    assert len(boards2["wealth"]) == 5 and sum(r["you"] for r in boards2["wealth"]) == 1
    assert me["id"] not in [r["player_id"] for r in boards2["wealth"]]
    async with session_factory() as db:
        again = (await db.scalars(select(Player).where(
            Player.world_id == uuid.UUID(wid), ~Player.is_npc, ~Player.is_visitor))).all()
    assert {p.merchant_name: (p.portrait, p.shop_name) for p in again} == portraits
