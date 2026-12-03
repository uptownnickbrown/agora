"""The Crier v2: editions built at the close, the composer's templates, stamps,
lazy backfill, and the optional LLM polish (with its no-key fallback)."""
import json
import types
import uuid

import pytest
from sqlalchemy import func, select

from app import template as T
from app.models import (
    CrierEdition,
    CrierPost,
    CrierStamp,
    EconEvent,
    Player,
    PlayerDayStat,
    PriceSnapshot,
    ScheduledEvent,
    Team,
    World,
    WorldDayStat,
)
from app.services import crier as crier_svc
from tests.conftest import hdr

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


def _u(game, tail):
    return f"/worlds/{game['world_id']}/{tail}"


async def _get(game, who, tail, expect=200):
    r = await game["client"].get(_u(game, tail), headers=hdr(who["token"]))
    assert r.status_code == expect, r.text
    return r.json()


async def _post(game, who, tail, body=None, expect=200):
    r = await game["client"].post(_u(game, tail), headers=hdr(who["token"]), json=body)
    assert r.status_code == expect, r.text
    return r.json()


async def _close(game) -> dict:
    r = await game["client"].post(_u(game, "instructor/close-day"),
                                  headers=hdr(game["instructor"]["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _world(game, db) -> World:
    return await db.get(World, uuid.UUID(game["world_id"]))


async def _seed_day(game, day: int, *, bread=(150, 190), events=(), orders=(), posts=(),
                    fish=(900, 880)):
    """Fabricate a closed day `day` (and the one before) so a test controls
    exactly what the paper has to report."""
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await _world(game, db)
            for d, close in ((day - 1, bread[0]), (day, bread[1])):
                db.add(PriceSnapshot(world_id=world.id, good_id="bread", world_day=d, open=close,
                                     high=close, low=close, close=close, volume=12))
                db.add(PriceSnapshot(world_id=world.id, good_id="grain", world_day=d, open=8,
                                     high=8, low=8, close=8, volume=30))
            for d, stock in ((day - 1, fish[0]), (day, fish[1])):
                db.add(WorldDayStat(world_id=world.id, world_day=d, gini_bp=0, total_volume=0,
                                    active_players=3, smog=0, fish_stock=stock))
            players = (await db.scalars(select(Player).where(
                Player.world_id == world.id, ~Player.is_npc).order_by(Player.merchant_name))).all()
            for i, p in enumerate(players):
                for d, w in ((day - 1, 500 + 10 * i), (day, 500 + 40 * (2 - i))):
                    db.add(PlayerDayStat(world_id=world.id, player_id=p.id, world_day=d,
                                         coins=w, net_worth=w, participation=1))
            for who, kind, payload in events:
                p = players[who]
                db.add(EconEvent(world_id=world.id, world_day=day, kind=kind,
                                 actor_player_id=p.id, payload=payload))
            for who, payload in orders:
                db.add(EconEvent(world_id=world.id, world_day=day, kind="order_placed",
                                 actor_player_id=players[who].id, payload=payload))
            for kind, title, body in posts:
                db.add(CrierPost(world_id=world.id, world_day=day, kind=kind, title=title, body=body))
    return day


async def _build(game, day, **kw):
    async with game["session_factory"]() as db:
        world = await _world(game, db)
        return await crier_svc.build_edition(db, world, day, **kw)


# -- the paper at the close ------------------------------------------------------------

async def test_the_close_prints_an_edition(game):
    alice = game["students"][0]
    report = await _close(game)
    day = report["world_day"]
    async with game["session_factory"]() as db:
        n = await db.scalar(select(func.count()).select_from(CrierEdition))
    assert n == 1
    listing = await _get(game, alice, "crier/editions")
    assert listing["latest"] == day
    cover = listing["editions"][0]
    assert cover["day"] == day and cover["headline"] and cover["lede"]
    assert [s["id"] for s in listing["stamps"]] == ["cheer", "laugh", "gasp", "clip"]

    ed = await _get(game, alice, f"crier/editions/{day}")
    assert ed["day"] == day and ed["dateline"].startswith("Market Day")
    assert ed["masthead"]["title"] == "The Agora Crier"
    assert ed["lead"]["id"] == "lead" and ed["lead"]["headline"]
    assert 3 <= len(ed["items"]) <= 5
    assert [it["id"] for it in ed["items"]] == [f"i{i}" for i in range(1, len(ed["items"]) + 1)]
    assert ed["nav"] == {"prev": None, "next": None, "latest": day}
    for key in ("prices", "standings", "teaser", "fishery", "stamps"):
        assert key in ed
    assert ed["teaser"]["title"] and ed["teaser"]["detail"]


async def test_old_crier_endpoints_still_work(game):
    alice = game["students"][0]
    await _close(game)
    posts = await _get(game, alice, "crier")
    assert any(p["kind"] == "market_report" for p in posts)
    read = await _post(game, alice, "crier/read")
    assert read["unread"] == 0


async def test_a_broken_paper_never_stops_the_close(game, monkeypatch):
    async def boom(*a, **k):
        raise RuntimeError("the press jammed")
    monkeypatch.setattr(crier_svc, "build_edition", boom)
    report = await _close(game)
    assert "world_day" in report
    async with game["session_factory"]() as db:
        assert await db.scalar(select(func.count()).select_from(CrierEdition)) == 0
        assert await db.scalar(select(func.count()).select_from(CrierPost)) >= 1


# -- what makes the lead ---------------------------------------------------------------

async def test_a_scripted_beat_leads_with_its_painting(game):
    day = await _seed_day(game, 30, posts=[
        ("market_report", "Day 30 Market Close: Bread soars to 190!", "Bread: 190 coppers"),
        ("event", "The Lantern Festival opens!", "Lanterns line the square. Revelers will want bread.\n\nStalls stay open late.")])
    ed = await _build(game, day)
    assert ed["lead"]["kind"] == "beat"
    assert ed["lead"]["headline"] == "The Lantern Festival opens!"
    assert ed["lead"]["art"] == "events/festival"
    assert ed["lead"]["scripted"] is True
    assert ed["lead"]["lede"].startswith("Lanterns line the square")
    # the mover is not lost: it becomes an item
    assert any(it["kind"] == "mover" for it in ed["items"])


async def test_the_biggest_honest_mover_leads_otherwise(game):
    day = await _seed_day(game, 31, bread=(150, 190))
    ed = await _build(game, day)
    assert ed["lead"]["kind"] == "mover" and ed["lead"]["good"] == "bread"
    assert "Bread" in ed["lead"]["headline"] or "bread" in ed["lead"]["headline"]
    assert any("190" in p for p in ed["lead"]["body"])
    # the table agrees with the story
    row = next(p for p in ed["prices"] if p["good"] == "bread")
    assert (row["close"], row["prev"], row["delta"], row["dir"]) == (190, 150, 40, "up")
    assert row["trail"][-2:] == [150, 190]
    down = await _seed_day(game, 60, bread=(200, 160))
    assert (await _build(game, down))["lead"]["kind"] == "mover"


async def test_a_flat_day_gets_a_quiet_piece(game):
    day = await _seed_day(game, 32, bread=(150, 152))
    ed = await _build(game, day)
    assert ed["lead"]["kind"] == "quiet"
    assert ed["lead"]["headline"] and ed["lead"]["body"]
    assert len(ed["items"]) >= 3


# -- named items from real events -----------------------------------------------------

async def test_items_come_from_what_really_happened(game):
    day = await _seed_day(
        game, 33,
        events=[(0, "rush_finished", {"revenue": 412, "units": 7, "stars": 2}),
                (1, "rush_finished", {"revenue": 90, "units": 2, "stars": 0}),
                (2, "shop_sale", {"good": "bread", "qty": 5, "price": 150, "via": "overnight",
                                  "turned_away": 2, "sold_out": True}),
                (1, "renown", {"amount": 30, "reason": "x", "total": 130, "rank_up": "hawker"})],
        orders=[(2, {"good": "bread", "side": "sell", "qty": 4, "price": 120, "filled": 0})],
        bread=(150, 152), fish=(900, 900))
    ed = await _build(game, day)
    kinds = {it["kind"] for it in ed["items"]}
    assert {"rush", "rank", "sellout", "undercut"} <= kinds
    rush = next(it for it in ed["items"] if it["kind"] == "rush")
    assert "412" in rush["text"] and rush["who"]["name"] == "Student"
    assert rush["who"]["player_id"]
    rank = next(it for it in ed["items"] if it["kind"] == "rank")
    assert "Hawker" in rank["headline"] + rank["text"]
    under = next(it for it in ed["items"] if it["kind"] == "undercut")
    assert "120" in under["headline"] + under["text"]
    assert len(ed["items"]) <= 5


async def test_the_fishery_gauge_and_voice_follow_the_pond(game):
    day = await _seed_day(game, 34, fish=(700, 640), bread=(150, 151))
    ed = await _build(game, day)
    async with game["session_factory"]() as db:
        cap = int((await _world(game, db)).config.get("fish_capacity", T.BALANCE["fish_capacity"]))
    assert ed["fishery"]["pct"] == round(100 * 640 / cap)
    fish = next(it for it in ed["items"] if it["kind"] == "fishery")
    assert ("harbour" in (fish["headline"] + fish["text"]).lower()
            or "fish" in fish["text"].lower())      # the Docks' word (was "pond")


async def test_standings_box_names_the_top_merchants_and_houses(game):
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await _world(game, db)
            a, b = Team(world_id=world.id, name="House Lantern"), Team(world_id=world.id, name="House Anchor")
            db.add_all([a, b])
            await db.flush()
            ps = (await db.scalars(select(Player).where(
                Player.world_id == world.id, ~Player.is_npc).order_by(Player.merchant_name))).all()
            ps[0].team_id, ps[1].team_id, ps[2].team_id = a.id, b.id, b.id
    day = await _seed_day(game, 35, bread=(150, 151))
    ed = await _build(game, day)
    merchants = ed["standings"]["merchants"]
    assert [m["pos"] for m in merchants] == [1, 2, 3]
    assert merchants[0]["net_worth"] >= merchants[1]["net_worth"]
    assert merchants[0]["portrait"] and merchants[0]["shop_name"]
    assert len(ed["standings"]["houses"]) == 2
    assert any(it["kind"] == "houses" for it in ed["items"])


async def test_no_assessment_data_ever_reaches_the_paper(game):
    day = await _seed_day(game, 36, events=[(0, "rush_finished", {"revenue": 50, "units": 2, "stars": 1}),
                                            (1, "check_answered", {"correct": True, "lo": "LO1"}),
                                            (2, "evidence_recorded", {"lo_id": "L1", "score": 0.3})])
    text = json.dumps(await _build(game, day)).lower()
    for word in ("mastery", "score", "lo_id", "grade", "evidence", "check_answered", "quiz"):
        assert word not in text


# -- determinism, variety, voice ------------------------------------------------------

async def test_the_same_day_prints_the_same_paper(game):
    day = await _seed_day(game, 37, events=[(0, "rush_finished", {"revenue": 77, "units": 3, "stars": 1})])
    assert await _build(game, day) == await _build(game, day)


def _all_templates():
    names = [n for n in dir(crier_svc) if n.startswith(("LEAD_", "ITEM_", "TEASER_")) and n != "LEAD_MOVER_WHY"]
    return [(n, t) for n in names for t in getattr(crier_svc, n)]


def test_there_are_plenty_of_templates_and_none_dash():
    tpls = _all_templates()
    assert len({t[0] for _, t in tpls}) == len(tpls) >= 12
    for _, (tid, head, text) in tpls:
        assert "—" not in head + text and "--" not in head + text
        assert "!!" not in head


def test_consecutive_days_do_not_reuse_templates():
    facts = {"day": 1, "prices": [], "rushes": [], "sellouts": [], "rankups": [], "undercuts": [],
             "produced": 40, "deals": 22, "volume": 90, "beat": None,
             "fishery": {"stock": 500, "capacity": 1000, "pct": 50, "delta_pct": 0.0},
             "merchants": [], "of": 0, "houses": [], "had_stats": False}
    prev: set[str] = set()
    for day in range(1, 30):
        ed = crier_svc.compose(facts, seed=f"w:{day}", day=day, week=1, prev_tpl=prev, teaser=None)
        now = set(ed["tpl"].values())
        # every slot that has an alternative picks a different template than yesterday
        assert not (now & prev), (day, now & prev)
        prev = now


def test_compose_is_pure_and_teaser_modes():
    facts = {"day": 2, "prices": [], "rushes": [], "sellouts": [], "rankups": [], "undercuts": [],
             "produced": 0, "deals": 0, "volume": 0, "beat": None, "fishery": None,
             "merchants": [], "of": 0, "houses": [], "had_stats": False}
    a = crier_svc.compose(facts, seed="s", day=2, week=1, teaser=None)
    b = crier_svc.compose(facts, seed="s", day=2, week=1, teaser=None)
    assert a == b and len(a["items"]) == 3
    assert a["teaser"]["kind"] == "none"
    assert crier_svc.compose(facts, seed="s", day=2, week=1, teaser=False)["teaser"] is None
    real = {"kind": "festival", "title": "The Lantern Festival opens tomorrow", "detail": "", "art": "events/festival", "in_days": 1}
    assert crier_svc.compose(facts, seed="s", day=2, week=1, teaser=real)["teaser"]["title"] == real["title"]


async def test_tomorrows_teaser_is_only_ever_public(game):
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await _world(game, db)
            today = world.world_day
            db.add(ScheduledEvent(world_id=world.id, world_day=today + 1, kind="supply_shock",
                                  params={"headline": "Secret blight strikes the grain!", "goods": ["grain"]}))
            db.add(ScheduledEvent(world_id=world.id, world_day=today + 1, kind="demand_shock",
                                  params={"headline": "x", "public": True,
                                          "teaser": "A travelling fair is due in the square"}))
    report = await _close(game)
    ed = await _get(game, game["students"][0], f"crier/editions/{report['world_day']}")
    assert ed["teaser"]["title"] == "A travelling fair is due in the square"
    assert "blight" not in json.dumps(ed).lower()


# -- stamps ---------------------------------------------------------------------------

async def test_stamps_are_structured_one_per_item_and_public(game):
    alice, bob = game["students"][0], game["students"][1]
    day = (await _close(game))["world_day"]
    base = f"crier/editions/{day}/stamp"
    r = await _post(game, alice, base, {"item": "lead", "stamp": "cheer"})
    assert (r["item"], r["stamp"], r["total"], r["mine"]) == ("lead", "cheer", 1, "cheer")
    await _post(game, bob, base, {"item": "lead", "stamp": "cheer"})
    r = await _post(game, bob, base, {"item": "lead", "stamp": "laugh"})   # replaces bob's
    assert r["counts"]["cheer"] == 1 and r["counts"]["laugh"] == 1 and r["total"] == 2
    ed = await _get(game, alice, f"crier/editions/{day}")
    assert ed["stamps"]["by_item"]["lead"]["mine"] == "cheer"
    assert ed["stamps"]["by_item"]["lead"]["counts"]["laugh"] == 1
    other = await _get(game, bob, f"crier/editions/{day}")
    assert other["stamps"]["by_item"]["lead"]["mine"] == "laugh"
    r = await _post(game, alice, base, {"item": "lead", "stamp": "cheer"})  # same again lifts it
    assert r["removed"] is True and r["stamp"] is None and r["total"] == 1 and r["mine"] is None
    async with game["session_factory"]() as db:
        assert await db.scalar(select(func.count()).select_from(CrierStamp)) == 1


async def test_stamps_refuse_free_text_and_unknown_stories(game):
    alice = game["students"][0]
    day = (await _close(game))["world_day"]
    base = f"crier/editions/{day}/stamp"
    await _post(game, alice, base, {"item": "lead", "stamp": "you are all fools"}, expect=400)
    await _post(game, alice, base, {"item": "i99", "stamp": "cheer"}, expect=400)
    await _post(game, alice, f"crier/editions/{day + 50}/stamp", {"item": "lead", "stamp": "cheer"}, expect=400)
    first_item = (await _get(game, alice, f"crier/editions/{day}"))["items"][0]["id"]
    await _post(game, alice, base, {"item": first_item, "stamp": "gasp"})


# -- backfill: GETs never write -------------------------------------------------------

async def test_an_old_day_is_built_lazily_and_stored_only_on_open(game):
    alice = game["students"][0]
    day = await _seed_day(game, 40, bread=(150, 190))
    async with game["session_factory"]() as db:
        before = await db.scalar(select(func.count()).select_from(CrierEdition))
    ed = await _get(game, alice, f"crier/editions/{day}")
    assert ed["lead"]["kind"] == "mover" and ed["teaser"] is None
    listing = await _get(game, alice, "crier/editions")
    assert {e["day"] for e in listing["editions"]} == {39, 40}
    async with game["session_factory"]() as db:
        assert await db.scalar(select(func.count()).select_from(CrierEdition)) == before
    opened = await _post(game, alice, f"crier/editions/{day}/open")
    assert opened["lead"]["headline"] == ed["lead"]["headline"]
    async with game["session_factory"]() as db:
        assert await db.scalar(select(func.count()).select_from(CrierEdition)) == before + 1
    await _get(game, alice, "crier/editions/999", expect=404)
    await _post(game, alice, "crier/editions/999/open", expect=404)


# -- the optional polish --------------------------------------------------------------

class _Resp:
    def __init__(self, text):
        self.content = [types.SimpleNamespace(type="text", text=text)]
        self.usage = types.SimpleNamespace(input_tokens=100, output_tokens=40)


class _Client:
    def __init__(self, text):
        self.messages = types.SimpleNamespace(create=self._create)
        self.text, self.calls = text, 0

    async def _create(self, **kw):
        self.calls += 1
        return _Resp(self.text)


async def test_no_key_means_template_text_and_no_polish(game):
    day = (await _close(game))["world_day"]
    async with game["session_factory"]() as db:
        world = await _world(game, db)
        assert crier_svc._llm_client() is None   # tests run keyless
        assert await crier_svc.polish(db, world, day) is False
        row = await crier_svc.edition_row(db, world, day)
        assert row.polished is False and row.data["lead"]["polished"] is False
    ed = await _post(game, game["students"][0], f"crier/editions/{day}/open")
    assert ed["polished"] is False and ed["lead"]["headline"] == ed["lead"]["template"]["headline"]


async def test_polish_rewrites_the_lead_and_keeps_the_template(game, monkeypatch):
    day = await _seed_day(game, 41, bread=(150, 190))
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await _world(game, db)
            db.add(CrierEdition(world_id=world.id, world_day=day,
                                data=await crier_svc.build_edition(db, world, day, with_teaser=False)))
    async with game["session_factory"]() as db:
        tpl = (await crier_svc.edition_row(db, await _world(game, db), day)).data["lead"]["template"]
    nums = " ".join(crier_svc._NUM.findall(tpl["headline"] + " " + tpl["lede"]))
    client = _Client(json.dumps({"headline": "Bread rises to 190 coppers",
                                 "lede": f"Up from 150 yesterday, and the bakers are practically whistling ({nums})."}))
    monkeypatch.setattr(crier_svc, "_llm_client", lambda: client)
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await _world(game, db)
            assert await crier_svc.polish(db, world, day) is True
            assert await crier_svc.polish(db, world, day) is False     # once only
    assert client.calls == 1
    ed = await _get(game, game["students"][0], f"crier/editions/{day}")
    assert ed["polished"] is True
    assert ed["lead"]["headline"] == "Bread rises to 190 coppers"
    assert ed["lead"]["template"]["headline"] == tpl["headline"]
    assert ed["lead"]["template"]["lede"]


async def test_polish_rejects_lost_facts_dashes_and_junk(game, monkeypatch):
    day = await _seed_day(game, 42, bread=(150, 190))
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await _world(game, db)
            db.add(CrierEdition(world_id=world.id, world_day=day,
                                data=await crier_svc.build_edition(db, world, day, with_teaser=False)))
    for text in ("not json", json.dumps({"headline": "Bread is up", "lede": "Prices changed a lot today, folks."}),
                 json.dumps({"headline": "x", "lede": "y"})):
        monkeypatch.setattr(crier_svc, "_llm_client", lambda t=text: _Client(t))
        async with game["session_factory"]() as db:
            async with db.begin():
                world = await _world(game, db)
                assert await crier_svc.polish(db, world, day) is False
                # each rejected reply is its own case here: hand the try back
                row = await crier_svc.edition_row(db, world, day)
                row.data = {**row.data, "polish_tries": 0}
    async with game["session_factory"]() as db:
        tpl = (await crier_svc.edition_row(db, await _world(game, db), day)).data["lead"]["template"]
    nums = " ".join(crier_svc._NUM.findall(tpl["headline"] + " " + tpl["lede"]))
    dashed = json.dumps({"headline": "Bread \u2014 up at 190", "lede": f"From 150 \u2014 a rise for the bakers, {nums}."})
    monkeypatch.setattr(crier_svc, "_llm_client", lambda: _Client(dashed))
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await _world(game, db)
            assert await crier_svc.polish(db, world, day) is True
            row = await crier_svc.edition_row(db, world, day)
            assert "—" not in row.data["lead"]["headline"] + row.data["lead"]["lede"]


async def test_a_failing_model_leaves_the_template(game, monkeypatch):
    day = (await _close(game))["world_day"]

    class Boom:
        messages = types.SimpleNamespace(create=None)

    async def create(**kw):
        raise RuntimeError("overloaded")
    Boom.messages = types.SimpleNamespace(create=create)
    monkeypatch.setattr(crier_svc, "_llm_client", lambda: Boom())
    async with game["session_factory"]() as db:
        world = await _world(game, db)
        assert await crier_svc.polish(db, world, day) is False


async def test_an_edition_once_read_never_changes_its_lead(game, monkeypatch):
    """Numbers round (findings-crier 2): the same edition led with one headline
    and then another on reload, because opening it queued a polish. The
    worker polishes after the close; once anyone has read it, it is frozen."""
    alice = game["students"][0]
    day = (await _close(game))["world_day"]
    async with game["session_factory"]() as db:
        tpl = (await crier_svc.edition_row(db, await _world(game, db), day)).data["lead"]["template"]
    nums = " ".join(crier_svc._NUM.findall(tpl["headline"] + " " + tpl["lede"]))
    client = _Client(json.dumps({"headline": "The square speaks, politely",
                                 "lede": f"A tidy close at the stalls, with the pigeons unbothered {nums}."}))
    monkeypatch.setattr(crier_svc, "_llm_client", lambda: client)
    first = await _post(game, alice, f"crier/editions/{day}/open")
    assert first["polished"] is False                      # the response never waits for the model
    again = await _get(game, alice, f"crier/editions/{day}")
    assert again["polished"] is False and again["lead"]["headline"] == first["lead"]["headline"]
    async with game["session_factory"]() as db:
        async with db.begin():
            assert await crier_svc.polish(db, await _world(game, db), day) is False
    assert client.calls == 0
    # an edition nobody has read yet is still polished (the worker, after the close)
    day2 = (await _close(game))["world_day"]
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await _world(game, db)
            await crier_svc.edition_data(db, world, day2, persist=True)
    async with game["session_factory"]() as db:
        async with db.begin():
            tpl2 = (await crier_svc.edition_row(db, await _world(game, db), day2)).data["lead"]["template"]
    nums2 = " ".join(crier_svc._NUM.findall(tpl2["headline"] + " " + tpl2["lede"]))
    client2 = _Client(json.dumps({"headline": "The square speaks, politely",
                                  "lede": f"A tidy close at the stalls, with the pigeons unbothered {nums2}."}))
    monkeypatch.setattr(crier_svc, "_llm_client", lambda: client2)
    await crier_svc.polish_in_background(uuid.UUID(game["world_id"]), day2)
    read = await _post(game, alice, f"crier/editions/{day2}/open")
    assert read["polished"] is True and read["lead"]["headline"] == "The square speaks, politely"
