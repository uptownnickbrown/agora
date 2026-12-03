"""Stage-2 integration tuning: instructor-feed thresholds on the v2 price
scale, a dev close that lets the seeded class play the day, seeds that leave
an open street (stalls, stocked and dressed shops, a rush history), and the
kit outfitting used by seeds, the demo visitor and dev presets."""
from __future__ import annotations

import random
import uuid

import pytest
from sqlalchemy import select

from app.models import (
    DbOrder,
    DetectedMoment,
    EconEvent,
    Player,
    PlayerCosmetic,
    PriceSnapshot,
    RushSession,
    ShopListing,
    World,
)
from app.services import demo_seed, detectors, devkit, shopkit
from tests.bots import Bot
from tests.conftest import hdr

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


# -- instructor feed: price moves --------------------------------------------------------

def test_cheap_goods_do_not_spam_the_feed():
    move = detectors.price_move
    # Grain wobbling a copper or two around 6 is weather, not news (v1 rules
    # flagged every one of these: z > 2.5 on a flat series, or +40%).
    assert move([6, 6, 6, 6, 7]) is None
    assert move([5, 6, 5, 6, 8]) is None
    assert move([6, 6, 6, 6, 9]) is None            # +3 coppers: under the floor
    assert move([8, 8, 7, 8, 5]) is None
    # A real doubling is still news.
    assert move([6, 6, 6, 6, 12])[0] == "price_spike"
    assert move([12, 12, 11, 12, 5])[0] == "price_crash"


def test_dear_goods_need_a_real_move():
    move = detectors.price_move
    # Bread drifting 157 -> 175 (11%) on a quiet series is not a spike...
    assert move([155, 158, 157, 158, 175]) is None
    # ... a festival run to 199 is, and so is a glut.
    kind, z, mean = move([155, 158, 157, 158, 199])
    assert kind == "price_spike" and z > 3 and 156 < mean < 158
    assert move([130, 135, 133, 134, 57])[0] == "price_crash"
    # A good that is always jumpy has to jump further than usual.
    assert move([150, 190, 140, 200, 205]) is None
    assert move([150]) is None and move([]) is None


async def test_a_spike_is_reported_once_not_daily(game):
    wid = uuid.UUID(game["world_id"])
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, wid)
            world.world_day = 12
            for day, close in zip(range(6, 13), (70, 71, 70, 69, 70, 110, 112)):
                db.add(PriceSnapshot(world_id=wid, good_id="flour", world_day=day,
                                     close=close, volume=10))
        async with db.begin():
            world = await db.get(World, wid)
            # Day 12 is still far above the week's average, but day 11 already
            # made the feed.
            db.add(DetectedMoment(world_id=wid, world_day=11, kind="price_spike",
                                  severity="notable", summary="x", payload={"good": "flour"}))
            await db.flush()
            assert [m for m in await detectors._price_moves(db, world)
                    if m.payload["good"] == "flour"] == []
        async with db.begin():
            world = await db.get(World, wid)
            # Four days on it would be news again.
            world.world_day = 16
            for day, close in zip(range(13, 17), (72, 70, 71, 118)):
                db.add(PriceSnapshot(world_id=wid, good_id="flour", world_day=day,
                                     close=close, volume=10))
            await db.flush()
            hits = [m for m in await detectors._price_moves(db, world)
                    if m.payload["good"] == "flour"]
            assert [m.kind for m in hits] == ["price_spike"]
            assert "118" in hits[0].summary


# -- the kit: outfitting for seeds, visitors and presets -----------------------------------

async def test_outfit_follows_the_real_slot_rules(game):
    wid = uuid.UUID(game["world_id"])
    alice = game["students"][0]
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, wid)
            p = await db.get(Player, uuid.UUID(alice["player_id"]))
            coins = p.coins
            # A Peddler: two slots, the humble front, only pieces with no rank bar.
            out = await shopkit.outfit(db, world, p, rng=random.Random(1))
            # stage 5: the slots say where they come from (rank, front, bought)
            assert out["front"] == "front_base" and out["slots"] == {
                "open": 2, "used": 2, "rank": 2, "front": 0, "bought": 0, "max": 10}
            assert all(shopkit.PIECES[pid]["rank"] in (None, "peddler")
                       for pid in out["equipped"])
            # Again: nothing doubles, nothing is taken down.
            again = await shopkit.outfit(db, world, p, rng=random.Random(2))
            assert again["equipped"] == out["equipped"]
            # A Shopkeeper with the Fine Front: five slots, one piece to a slot.
            # (balance v3: rank alone now lets a Shopkeeper buy the Grand Front;
            # what the seeds hang is what the days played could have paid for.)
            p.renown = 520
            assert shopkit.best_front_for(p) == "front_grand"
            assert shopkit.best_front_for(p, budget=shopkit.seed_budget(25)) == "front_fine"
            assert shopkit.best_front_for(p, budget=shopkit.seed_budget(5)) == "front_base"
            out = await shopkit.outfit(db, world, p, front="front_fine",
                                       rng=random.Random(3))
            assert out["front"] == "front_fine" and out["slots"] == {
                "open": 5, "used": 5, "rank": 4, "front": 1, "bought": 0, "max": 10}
            slots = [shopkit.PIECES[pid]["slot"] for pid in out["equipped"]]
            assert len(slots) == len(set(slots))
            # An explicit wardrobe: owns all of it, hangs only what fits.
            out = await shopkit.outfit(
                db, world, p, own=list(shopkit.PIECES), hang=["awning_gold", "awning_green"])
            assert set(out["owned"]) == set(shopkit.PIECES)
            assert out["slots"]["used"] <= out["slots"]["open"]
            assert p.coins == coins                  # dressing a seeded life is not a purchase
    # The real routes agree with what was hung.
    front = (await game["client"].get(f"/worlds/{game['world_id']}/shop/front",
                                      headers=hdr(alice["token"]))).json()
    assert front["front"] == "front_fine" and front["slots"]["used"] == 5


# -- the dev close: the seeded class plays the day ------------------------------------------

async def _seed_class(game, personas=("trader", "producer")) -> list[Bot]:
    """Mark bob and carol as the seeded class (as scripts/seed_midcourse does)."""
    bots = [Bot(player_id=uuid.UUID(s["player_id"]), persona=persona, shopkeeper=True)
            for s, persona in zip(game["students"][1:], personas)]
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            devkit.remember_class(world, bots, rounds_played=0)
    return bots


async def test_dev_close_lets_the_seeded_class_play(game):
    client, wid = game["client"], game["world_id"]
    alice, bob, carol = game["students"]
    h = hdr(alice["token"])
    await _seed_class(game)
    before = (await client.get(f"/worlds/{wid}/state", headers=h)).json()

    r = await client.post(f"/dev/worlds/{wid}/close", headers=h, json={"days": 3})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["closed"] == 3 and out["day"] == 3
    # Both classmates took their turn on each of the three days, and the new
    # day's morning has been played too (half the class by the second sitting).
    assert [rep["class_turns"] for rep in out["reports"]] == [2, 2, 2]
    assert out["class_morning_turns"] >= 1

    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(wid))
        assert world.config[devkit.CLASS_PLAYED_KEY] == {"day": 3, "rounds": 2}
        assert len(world.config[devkit.CLASS_KEY]) == 2
        mates = [uuid.UUID(bob["player_id"]), uuid.UUID(carol["player_id"])]
        me = uuid.UUID(alice["player_id"])
        # The classmates worked on every closed day; the caller did nothing.
        days = {(pid, day) for pid, day in (await db.execute(
            select(EconEvent.actor_player_id, EconEvent.world_day).where(
                EconEvent.world_id == world.id, EconEvent.kind == "gathered"))).all()}
        for pid in mates:
            assert {(pid, 0), (pid, 1), (pid, 2)} <= days
        assert not any(pid == me for pid, _ in days)
        # They keep shop: shelves stocked, at least one rush run and finished.
        stocked = (await db.scalars(select(ShopListing).where(
            ShopListing.world_id == world.id, ShopListing.player_id.in_(mates)))).all()
        assert {l.player_id for l in stocked} == set(mates)
        rushes = (await db.scalars(select(RushSession).where(
            RushSession.world_id == world.id, RushSession.player_id.in_(mates)))).all()
        assert rushes and all(s.status == "finished" for s in rushes)
        assert not (await db.scalars(select(RushSession).where(
            RushSession.player_id == me))).all()

    after = (await client.get(f"/worlds/{wid}/state", headers=h)).json()
    assert after["inventory"] == before["inventory"]         # nobody played my pack

    # A second close finishes the morning that was already played (no bot
    # plays twice in one day), and `play: false` is the old bare close.
    out = (await client.post(f"/dev/worlds/{wid}/close", headers=h)).json()
    assert out["reports"][0]["class_turns"] in (0, 1)
    out = (await client.post(f"/dev/worlds/{wid}/close", headers=h,
                             json={"days": 1, "play": False})).json()
    assert out["reports"][0]["class_turns"] == 0 and out["class_morning_turns"] == 0


async def test_dev_close_without_a_seeded_class_is_the_plain_close(game):
    alice = game["students"][0]
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/close",
                                  headers=hdr(alice["token"]), json={"days": 1})
    out = r.json()
    assert out["closed"] == 1 and out["reports"][0]["class_turns"] == 0
    assert out["class_morning_turns"] == 0


# -- seeds: the street is open ---------------------------------------------------------------

async def test_seeds_leave_the_street_open_and_dressed(game):
    client, wid = game["client"], game["world_id"]
    alice, bob, carol = game["students"]
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(wid))
            for s in game["students"]:
                (await db.get(Player, uuid.UUID(s["player_id"]))).renown = 0
            dressed = await demo_seed.dress_classmates(db, world)
            street = await demo_seed.open_for_business(db, world)
        assert dressed == 3
        # Everyone holds a starting pack, so everyone has a shelf; two in
        # three have a stall standing.
        assert street["shops"] == 3 and street["stalls"] >= 2 and street["lanes"] >= 2
        async with db.begin():
            world = await db.get(World, uuid.UUID(wid))
            assert await demo_seed.open_for_business(db, world) == street     # idempotent
        kit = (await db.scalars(select(PlayerCosmetic).where(
            PlayerCosmetic.world_id == uuid.UUID(wid)))).all()
        hung = {c.player_id for c in kit if c.equipped and c.cosmetic_id in shopkit.PIECES}
        assert len(hung) == 3                         # every door has something on it
        stalls = (await db.scalars(select(DbOrder).where(
            DbOrder.world_id == uuid.UUID(wid), DbOrder.status == "open",
            DbOrder.side == "sell"))).all()
        assert all(o.remaining > 0 for o in stalls)

    # Shop Row, as a classmate sees it: open doors with goods and dressing.
    row = (await client.get(f"/worlds/{wid}/shops", headers=hdr(alice["token"]))).json()
    rows = row["shops"] if isinstance(row, dict) else row
    others = [r for r in rows if not r["me"]]
    assert len(others) == 2 and all(r["open"] and r["shelves"] for r in others)
    assert all(r["equipped"] for r in others)
