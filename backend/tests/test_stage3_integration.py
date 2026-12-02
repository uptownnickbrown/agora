"""Stage-3 integration follow-ups: errands that can never block the chest,
errands for the new verbs, a dev close that leaves the street open, classmates
who make something for the shop window, one slot table for rank and shop, a
dawn report that knows about the paper, the call and the harbour, and a demo
visitor who has been to the new places."""
from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select

from app import template as T
from app.models import (
    DailyErrand,
    EconEvent,
    FishingCatch,
    ForecastPick,
    Inventory,
    Player,
    ShopListing,
    World,
)
from app.services import devkit, shopkit
from app.services import errands as errands_svc
from app.services import renown as renown_svc
from app.services import stats as stats_svc
from tests.bots import Bot
from tests.conftest import hdr, join, make_world, register

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


async def _force(game, student, kinds) -> None:
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            items = []
            for kind in kinds:
                d = errands_svc._DEF[kind]
                items.append({"id": f"d{world.world_day}-{kind}", "kind": kind,
                              "slot": d.slot, "target": 1,
                              "renown": renown_svc.ERRAND_RENOWN[d.slot],
                              "collected": False})
            db.add(DailyErrand(world_id=world.id,
                               player_id=uuid.UUID(student["player_id"]),
                               world_day=world.world_day, items=items))


async def _errands(game, student) -> dict:
    r = await game["client"].get(f"/worlds/{game['world_id']}/errands",
                                 headers=hdr(student["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _event(game, student, kind, payload) -> None:
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            db.add(EconEvent(world_id=world.id, world_day=world.world_day, kind=kind,
                             actor_player_id=uuid.UUID(student["player_id"]),
                             payload=payload))


# -- the Shop Row errand never blocks the chest ------------------------------------------

async def test_bare_shop_row_gives_the_visit_errand_a_second_way(game):
    client, wid = game["client"], game["world_id"]
    alice, bob, _ = game["students"]
    h = hdr(alice["token"])
    await _force(game, alice, ["crier", "visit", "land"])

    # Nobody has stock: the errand says so and a Market purchase will do.
    visit = next(i for i in (await _errands(game, alice))["items"] if i["kind"] == "visit")
    assert not visit["done"] and visit["go"] == "market"
    assert "Market" in visit["title"]

    # A classmate stocks a shelf: the errand is the plain Shop Row one again
    # (nothing was stored by the GET).
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(wid))
            listing = ShopListing(world_id=world.id, player_id=uuid.UUID(bob["player_id"]),
                                  good_id="grain", price=9, qty=3, sold_total=0)
            db.add(listing)
    visit = next(i for i in (await _errands(game, alice))["items"] if i["kind"] == "visit")
    assert visit["go"] == "shop" and visit["title"] == "Buy something on Shop Row"

    # The shelf sells out. A POST now freezes the second way for the day...
    async with game["session_factory"]() as db:
        async with db.begin():
            row = await db.scalar(select(ShopListing).where(
                ShopListing.player_id == uuid.UUID(bob["player_id"])))
            row.qty = 0
    r = await client.post(f"/worlds/{wid}/errands/collect", headers=h)
    assert r.status_code == 200 and r.json()["collected"] == []
    async with game["session_factory"]() as db:
        stored = (await db.scalar(select(DailyErrand).where(
            DailyErrand.player_id == uuid.UUID(alice["player_id"])))).items
        assert next(i for i in stored if i["kind"] == "visit")["alt"] is True
    # ... so it stays even when a shelf fills up again later.
    async with game["session_factory"]() as db:
        async with db.begin():
            row = await db.scalar(select(ShopListing).where(
                ShopListing.player_id == uuid.UUID(bob["player_id"])))
            row.qty = 5
    led = errands_svc.DayLedger(bought_qty=2)
    item = {"kind": "visit", "target": 1, "alt": True}
    assert errands_svc.progress_of(item, led) == 1
    assert errands_svc.progress_of({"kind": "visit", "target": 1}, led) == 0
    visit = next(i for i in (await _errands(game, alice))["items"] if i["kind"] == "visit")
    assert visit["go"] == "market"


# -- errands for the new verbs ---------------------------------------------------------------

async def test_new_verbs_tick_their_errands(game):
    alice = game["students"][0]
    await _force(game, alice, ["forecast", "release", "land"])
    view = await _errands(game, alice)
    assert [i["go"] for i in view["items"]] == ["roost", "docks", "docks"]
    assert view["done"] == 0
    await _event(game, alice, "forecast_called", {"template": "quiet_close"})
    await _event(game, alice, "fishing_cast", {"qty": 2, "water": "deep"})
    await _event(game, alice, "fishing_release", {"qty": 1})
    view = await _errands(game, alice)
    assert view["all_done"] and view["chest"]["claimable"]
    for item in view["items"]:
        assert item["title"] and item["detail"] and "—" not in item["detail"]


def test_new_errands_are_dealt_and_respect_the_fishery():
    kinds = {d.kind for d in errands_svc.POOL}
    assert {"forecast", "crier", "land", "release"} <= kinds
    world = World(id=uuid.uuid4(), fishing_rules={"closed": True}, config={})
    for kind in ("fish", "land", "release"):
        assert not errands_svc._eligible(errands_svc._DEF[kind], world, 3)
    world.fishing_rules = {}
    for kind in ("fish", "land", "release", "forecast"):
        assert errands_svc._eligible(errands_svc._DEF[kind], world, 1)
    assert "forecast_called" in stats_svc.PARTICIPATION_KINDS


# -- one slot table --------------------------------------------------------------------------

def test_rank_slots_are_the_shop_slots():
    assert shopkit.RANK_SLOTS == {r.id: r.slots for r in renown_svc.RANKS}
    assert [r.slots for r in renown_svc.RANKS] == [2, 3, 4, 5, 6, 8]
    for pid in ("bench", "easel"):
        piece = shopkit.PIECES[pid]
        assert piece["price"] and shopkit.perk_text(piece)


# -- the dev kit's next day: an open street ----------------------------------------------------

async def test_next_day_leaves_the_class_open_and_calling(game):
    client, wid = game["client"], game["world_id"]
    alice, bob, carol = game["students"]
    bots = [Bot(player_id=uuid.UUID(s["player_id"]), persona=p, shopkeeper=True)
            for s, p in zip((bob, carol), ("trader", "angler"))]
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(wid))
            devkit.remember_class(world, bots, rounds_played=0)
    r = await client.post(f"/dev/worlds/{wid}/close", headers=hdr(alice["token"]),
                          json={"days": 2})
    assert r.status_code == 200, r.text

    rows = (await client.get(f"/worlds/{wid}/shops", headers=hdr(alice["token"]))).json()
    rows = rows["shops"] if isinstance(rows, dict) else rows
    others = [s for s in rows if not s["me"]]
    assert len(others) == 2 and all(s["open"] for s in others), others
    mine = next(s for s in rows if s["me"])
    assert not mine["shelves"]                       # nobody stocked my shop for me

    async with game["session_factory"]() as db:
        mates = [uuid.UUID(bob["player_id"]), uuid.UUID(carol["player_id"])]
        # Neither has a works, yet somebody made something for the window.
        made = (await db.execute(select(EconEvent.payload).where(
            EconEvent.kind == "crafted", EconEvent.actor_player_id.in_(mates)))).all()
        assert made
        goods = {l.good_id for l in (await db.scalars(select(ShopListing).where(
            ShopListing.player_id.in_(mates)))).all()}
        held = {i.good_id for i in (await db.scalars(select(Inventory).where(
            Inventory.player_id.in_(mates), Inventory.qty > 0))).all()}
        assert any(T.GOODS[g].tier != "raw" for g in goods | held)
        # The classmates called the forecast; the caller did not.
        picks = (await db.scalars(select(ForecastPick).where(
            ForecastPick.world_id == uuid.UUID(wid)))).all()
        assert picks and all(p.player_id in mates for p in picks)


# -- the dawn report knows the new places ------------------------------------------------------

async def test_dawn_carries_the_paper_the_call_and_the_harbour(game):
    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]
    h = hdr(alice["token"])
    r = await client.post(f"/dev/worlds/{wid}/close", headers=h, json={"days": 1})
    assert r.status_code == 200, r.text
    d = (await client.get(f"/worlds/{wid}/dawn", headers=h)).json()
    assert d["edition"]["day"] == d["day"] and d["edition"]["headline"]
    assert d["harbour"]["band"] and 0 <= d["harbour"]["share"] <= 1
    assert d["call"] and d["call"]["prompt"] and d["call"]["called"] is False
    # Reading the report writes nothing.
    again = (await client.get(f"/worlds/{wid}/dawn", headers=h)).json()
    assert again["edition"] == d["edition"] and again["call"] == d["call"]


# -- the demo visitor has been everywhere ---------------------------------------------------------

async def test_demo_visitor_has_a_call_a_catch_book_and_an_unread_paper(client,
                                                                        session_factory):
    prof = await register(client, name="Prof Demo")
    world = await make_world(client, prof["token"])
    mates = []
    for name in ("Maya Okafor", "Diego Santos", "Priya Nair", "Tom Becker"):
        s = await register(client, name=name)
        mates.append({**s, **await join(client, s["token"], world["join_code"])})
    wid = world["world_id"]
    # Two real closes, so there is a paper and a resolved forecast to have called.
    r = await client.post(f"/dev/worlds/{wid}/close", headers=hdr(mates[0]["token"]),
                          json={"days": 2})
    assert r.status_code == 200, r.text
    async with session_factory() as db:
        async with db.begin():
            w = await db.get(World, uuid.UUID(wid))
            w.config = {**(w.config or {}), "is_demo": True, "rng_seed": "agora-demo"}

    r = await client.post("/demo/student")
    assert r.status_code == 200, r.text
    visitor = r.json()
    vh = hdr(visitor["token"])
    assert visitor["world_id"] == wid
    async with session_factory() as db:
        pid = await db.scalar(select(Player.id).where(
            Player.world_id == uuid.UUID(wid), Player.is_visitor))
        catches = (await db.scalars(select(FishingCatch).where(
            FishingCatch.player_id == pid))).all()
        species = {f["species_id"] for c in catches for f in c.fish}
        assert len(species) >= 2 and sum(c.released_qty for c in catches) >= 1
        picks = (await db.scalars(select(ForecastPick).where(
            ForecastPick.player_id == pid))).all()

    docks = (await client.get(f"/worlds/{wid}/docks", headers=vh)).json()
    assert docks["mine"]["species_found"] == len(species)
    state = (await client.get(f"/worlds/{wid}/state", headers=vh)).json()
    assert state["badges"]["crier_unread"] == 1          # this morning's paper
    fc = (await client.get(f"/worlds/{wid}/forecast", headers=vh)).json()
    if picks:          # yesterday resolved cleanly (not a void day): a call to reveal
        y = fc["yesterday"]
        assert y["mine"]["pick"] == picks[0].pick == y["outcome"]["option"]
        assert y["correct"] is True and y["reward"]["coins"] > 0
        assert y["reward"]["renown"] > 0 and y["reward"]["streak"] == 3


# -- the caravan visitor knows what the square is paying ------------------------------------------

async def test_caravan_limit_follows_the_going_price(game):
    from app.models import HaggleSession, PriceSnapshot

    client, wid = game["client"], game["world_id"]
    alice = game["students"][0]
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(wid))
            # Every good the visitor might ask for trades at twice its anchor: well
            # away from the anchor, and inside the band the town itself can trade
            # at (the limit is held to that band, see test_hardening_exploits).
            have = {p.good_id: p for p in (await db.scalars(select(PriceSnapshot).where(
                PriceSnapshot.world_id == world.id,
                PriceSnapshot.world_day == world.world_day - 1))).all()}
            for g in T.GOODS.values():
                if g.id in have:
                    have[g.id].close = g.anchor * 2
                else:
                    db.add(PriceSnapshot(world_id=world.id, good_id=g.id,
                                         world_day=world.world_day - 1,
                                         close=g.anchor * 2, volume=10))
            # ... and still does this morning: the visitor reads today's square as
            # well as last night's close (a buyer takes the lower of the two).
            from app.models import DbTrade
            from app.services.market import stamp

            pid = uuid.UUID(alice["player_id"])
            for i, g in enumerate(T.GOODS.values()):
                db.add(DbTrade(world_id=world.id, good_id=g.id, buyer_player_id=pid,
                               seller_player_id=pid, price=g.anchor * 2, qty=1,
                               world_day=world.world_day, seq=stamp() + i))
    # GET /haggle only previews the waiting visitor; the POST seats them.
    r = await client.post(f"/worlds/{wid}/haggle/open", headers=hdr(alice["token"]))
    assert r.status_code == 200, r.text
    async with game["session_factory"]() as db:
        s = await db.scalar(select(HaggleSession).where(
            HaggleSession.player_id == uuid.UUID(alice["player_id"])))
        going = T.GOODS[s.good_id].anchor * 2
        if s.side == "npc_buys":      # pays over the square, never an insult under it
            assert going * 1.15 - 1 <= s.reservation <= going * 1.7 + 1
        else:
            assert going * 0.55 - 1 <= s.reservation <= going * 0.95 + 1
