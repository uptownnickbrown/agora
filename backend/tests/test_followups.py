"""Stage 4 follow-ups: Call It that cannot be gamed or pinned to a dead good,
errands that stay doable and honest, the Crier's unread count and sentence
case, Shop Row cheers, the Honours wall, the gather preview, the Tavern's class
block, the practice appeal path, the playtest kit's new presets and the close's
new lock assertion.
"""
from __future__ import annotations

import random
import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app import template as T
from app.models import (
    CheckAttempt,
    CrierPost,
    DailyErrand,
    DbTrade,
    EconEvent,
    FishingCatch,
    Forecast,
    ForecastPick,
    License,
    MasteryEstimate,
    Player,
    PriceSnapshot,
    RushSession,
    World,
)
from app.pedagogy import tutor as tutor_svc
from app.pedagogy.bank import QUESTIONS
from app.services import cheers as cheers_svc
from app.services import crier as crier_svc
from app.services import devkit
from app.services import errands as errands_svc
from app.services import forecast as fc
from app.services import honours as honours_svc
from app.services import locking
from app.services import yields as yields_svc
from app.services.close import enter_close, run_daily_close
from app.services.common import GameError
from tests.conftest import hdr, pos_of

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


# -- helpers -----------------------------------------------------------------------------

async def _with_db(game, fn):
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            return await fn(db, world)


async def _player(db, game, i=0) -> Player:
    return await db.get(Player, uuid.UUID(game["students"][i]["player_id"]))


def _pid(game, i) -> uuid.UUID:
    return uuid.UUID(game["students"][i]["player_id"])


async def _get(game, i, path):
    r = await game["client"].get(f"/worlds/{game['world_id']}/{path}",
                                 headers=hdr(game["students"][i]["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _post(game, i, path, body=None):
    return await game["client"].post(f"/worlds/{game['world_id']}/{path}",
                                     headers=hdr(game["students"][i]["token"]), json=body or {})


async def _close(game) -> dict:
    r = await game["client"].post(f"/worlds/{game['world_id']}/instructor/close-day",
                                  headers=hdr(game["instructor"]["token"]))
    assert r.status_code == 200, r.text
    return r.json()


def _facts(goods: dict, **kw) -> fc.Facts:
    base = dict(day=10, week=3, goods=goods, total_volume=sum(g.volume for g in goods.values()),
                conditions=[], teaser=None, ended=[], repealed=[], auction_recent=False,
                titles=[], smog=0, fish_stock=300, fish_cap=480, quota=None, ceilings={},
                smog_levy=None)
    base.update(kw)
    return fc.Facts(**base)


def _gf(gid, close=10, volume=0, series=None, moves=0, recent=False) -> fc.GoodFacts:
    return fc.GoodFacts(gid, gid.title(), close=close, volume=volume,
                        series=series or [close] * 4, moves=moves, recent_move=recent)


def _trade(world, seller, buyer, good, qty, price, day=None, seq=0) -> DbTrade:
    return DbTrade(world_id=world.id, good_id=good, buyer_player_id=buyer,
                   seller_player_id=seller, price=price, qty=qty,
                   world_day=world.world_day if day is None else day, seq=seq)


# =========================================================================================
# Call It
# =========================================================================================

async def test_the_days_price_is_a_band_clamped_vwap_not_the_last_print(game):
    """One late wash print cannot decide the day for the class."""
    a, b = _pid(game, 0), _pid(game, 1)

    async def go(db, world):
        world.world_day = 9
        for i in range(5):
            db.add(_trade(world, a, b, "grain", 4, 8, seq=i))          # 20 units at the going price
        db.add(_trade(world, a, b, "grain", 1, 1000, seq=99))          # the late wash print
        await db.flush()
        return await fc.day_figures(db, world, 9, {"grain": 1000})

    out = await _with_db(game, go)
    price, how = out["grain"]
    assert how == "vwap" and 8 <= price <= 10, out      # the wash is clamped to the band top and weighs 1 in 21

    async def thin(db, world):
        world.world_day = 9
        for t in (await db.scalars(select(DbTrade).where(DbTrade.world_id == world.id))).all():
            await db.delete(t)
        await db.flush()
        db.add(_trade(world, a, b, "grain", 1, 1000, seq=1))
        await db.flush()
        return await fc.day_figures(db, world, 9, {"grain": 1000})

    price, how = (await _with_db(game, thin))["grain"]
    assert how == "close" and price < 1000             # too thin to average: the close, held in the band


async def test_a_price_question_resolves_on_that_figure_and_says_so(game):
    a, b = _pid(game, 0), _pid(game, 1)

    async def go(db, world):
        world.world_day = 9
        facts = _facts({"grain": _gf("grain", close=8, volume=9, series=[8, 8, 9, 8, 8])})
        spec = fc.build_spec(facts, fc.BY_KEY["quiet_close"], {"good": "grain"}, random.Random(1))
        db.add(Forecast(world_id=world.id, world_day=9, template="quiet_close",
                        lo_id=spec["lo_id"], good_id="grain", state="open", spec=spec))
        for i in range(5):
            db.add(_trade(world, a, b, "grain", 4, 8, seq=i))
        db.add(_trade(world, a, b, "grain", 1, 1000, seq=99))
        db.add(PriceSnapshot(world_id=world.id, good_id="grain", world_day=9, open=8, high=1000,
                             low=8, close=1000, volume=21))
        await db.flush()
        await fc.resolve_day(db, world)
        return (await fc.forecast_for(db, world, 9)).outcome

    out = await _with_db(game, go)
    assert out["actual"] <= 10 and out["option"] != "up", out        # not decided by the 1000 print
    assert "average of the day's trades" in out["explanation"]


async def test_questions_are_never_pinned_to_a_good_that_barely_trades():
    busy = _gf("flour", close=20, volume=12, series=[18, 20, 19, 21], moves=3, recent=True)
    sleepy = _gf("tools", close=284, volume=1, series=[284, 284, 284, 284])
    still = _gf("iron", close=50, volume=9, series=[50, 50, 50, 50], moves=0, recent=False)
    f = _facts({"flour": busy, "tools": sleepy, "iron": still})
    rng = random.Random(1)
    assert f.alive
    assert fc._pick_good(f, ["tools", "iron"], rng) is None       # nothing live to ask about
    assert fc._pick_good(f, ["tools", "flour"], rng) == "flour"
    assert fc._t_charter(_facts({"tools": sleepy, "flour": busy}, titles=["the guild offers charters"]),
                         rng) is None
    assert fc._t_quiet_close(f, rng) == {"good": "flour"}         # a price that sat still for three days is a free "same"
    # a world nobody is playing has nothing to choose between: the gate stays open
    idle = _facts({"tools": _gf("tools", volume=0), "iron": _gf("iron", volume=0)}, total_volume=0)
    assert not idle.alive and fc._t_quiet_close(idle, rng) is not None


def test_a_quiet_days_bands_leave_a_real_spread_of_outcomes():
    rng = random.Random(7)
    counts = {"up": 0, "same": 0, "down": 0}
    for _ in range(400):
        price, series = 30, []
        for _ in range(8):
            price = max(5, price + rng.choice((-3, -2, -1, 0, 1, 2, 3)))
            series.append(price)
        up_at, down_at = fc.thresholds("close", 0.12, series[-1], series[:-1], quiet=True)
        nxt = max(5, series[-1] + rng.choice((-3, -2, -1, 0, 1, 2, 3)))
        counts[fc.option_for(nxt, up_at, down_at)] += 1
    n = sum(counts.values())
    assert all(counts[k] / n >= 0.15 for k in counts), counts     # no answer is a free one
    assert counts["same"] / n <= 0.65, counts                     # and "same" is not the safe default


async def test_a_question_is_not_asked_twice_in_a_week(game):
    async def go(db, world):
        world.world_day = 12
        for d in range(7, 12):
            for gid in ("grain", "wood", "wool", "fish", "flour"):
                db.add(PriceSnapshot(world_id=world.id, good_id=gid, world_day=d,
                                     open=10, high=14, low=8, close=10 + (d + len(gid)) % 5,
                                     volume=8))
        await db.flush()
        asked: set = set()
        for d in range(12, 19):
            world.world_day = d
            for gid in ("grain", "wood", "wool", "fish", "flour"):
                db.add(PriceSnapshot(world_id=world.id, good_id=gid, world_day=d - 1,
                                     open=10, high=14, low=8, close=10 + (d + len(gid)) % 5,
                                     volume=8)) if d > 12 else None
            await db.flush()
            row = await fc.ensure_forecast(db, world)
            assert row is not None
            q = (row.template, row.good_id)
            assert q not in asked, f"day {d} repeats {q}"
            asked.add(q)
        return asked

    asked = await _with_db(game, go)
    assert len(asked) == 7


async def test_feathers_are_a_weekly_allowance_and_a_call_is_never_refused(game):
    async def prime(db, world):
        world.world_day = 10
        world.current_week = 2
        for d in range(6, 10):                                       # four earlier calls, 3 feathers each
            f = Forecast(world_id=world.id, world_day=d, template="quiet_close", lo_id="x",
                         good_id="grain", state="resolved", spec={"week": 2, "key": {}},
                         outcome={})
            db.add(f)
            await db.flush()
            db.add(ForecastPick(world_id=world.id, forecast_id=f.id, player_id=_pid(game, 0),
                                world_day=d, pick="up", confidence=3, reason="r1"))
        for gid in ("grain", "wood", "wool"):
            db.add(PriceSnapshot(world_id=world.id, good_id=gid, world_day=9, open=9, high=12,
                                 low=8, close=10, volume=9))
        await db.flush()
        return await fc.ensure_forecast(db, world)

    row = await _with_db(game, prime)
    out = await _get(game, 0, "forecast")
    feathers = out["today"]["feathers"]
    assert feathers == {"week": 2, "allowance": fc.WEEKLY_FEATHERS, "spent": 12, "left": 0,
                        "max_today": 1}
    chip = next(iter(row.spec["key"]))
    r = await _post(game, 0, "forecast", {"pick": "up", "confidence": 3, "reason": chip})
    assert r.status_code == 400 and "feather" in r.json()["detail"]
    r = await _post(game, 0, "forecast", {"pick": "up", "confidence": 1, "reason": chip})
    assert r.status_code == 200, r.text
    assert r.json()["today"]["feathers"]["spent"] == 13 and r.json()["today"]["mine"]["confidence"] == 1
    # a classmate with a fresh week can still stake three
    r = await _post(game, 1, "forecast", {"pick": "up", "confidence": 3, "reason": chip})
    assert r.status_code == 200 and r.json()["today"]["feathers"]["left"] == fc.WEEKLY_FEATHERS - 3
    # library callers (bots, the seeder) are trimmed, not refused
    async def trimmed(db, world):
        p = await _player(db, game, 0)
        await fc.submit(db, world, p, "same", 3, chip, None)
        return (await db.scalar(select(ForecastPick).where(
            ForecastPick.forecast_id == row.id, ForecastPick.player_id == p.id))).confidence

    assert await _with_db(game, trimmed) == 1


async def test_a_thin_tape_and_a_defied_lesson_are_called_out(game):
    a, b = _pid(game, 0), _pid(game, 1)

    async def go(db, world):
        world.world_day = 9
        facts = _facts({"grain": _gf("grain", close=8, volume=9, series=[8, 8, 9, 8, 8])})
        spec = fc.build_spec(facts, fc.BY_KEY["festival_on"], {"good": "grain"}, random.Random(1))
        db.add(Forecast(world_id=world.id, world_day=9, template="festival_on",
                        lo_id=spec["lo_id"], good_id="grain", state="open", spec=spec))
        db.add(_trade(world, a, b, "grain", 1, 2, seq=1))              # one unit changed hands, below base
        db.add(PriceSnapshot(world_id=world.id, good_id="grain", world_day=9, open=2, high=2,
                             low=2, close=2, volume=1))
        await db.flush()
        await fc.resolve_day(db, world)
        return (await fc.forecast_for(db, world, 9)).outcome

    out = await _with_db(game, go)
    assert out["option"] == "down"
    assert "Only 1 unit changed hands" in out["explanation"]
    assert "textbook reasoning pointed to" in out["explanation"]       # said plainly, not explained away


async def test_the_call_it_view_carries_the_class_lean_once_sealed(game):
    async def prime(db, world):                       # the prelude's snapshots are the market
        return await fc.ensure_forecast(db, world)

    row = await _with_db(game, prime)
    chip = next(iter(row.spec["key"]))
    assert (await _get(game, 0, "forecast"))["today"]["class_split"] is None
    for i in range(3):
        assert (await _post(game, i, "forecast", {"pick": "up", "confidence": 1,
                                                  "reason": chip})).status_code == 200
    split = (await _get(game, 0, "forecast"))["today"]["class_split"]
    assert split["n"] == 3 and next(o for o in split["options"] if o["id"] == "up")["n"] == 3


# =========================================================================================
# Errands
# =========================================================================================

async def test_errands_do_not_count_wash_trades_or_flips(game):
    a, b, c = _pid(game, 0), _pid(game, 1), _pid(game, 2)

    async def go(db, world):
        world.world_day = 5
        me = await _player(db, game, 0)
        rows = [
            _trade(world, a, a, "grain", 10, 8, seq=1),          # with oneself
            _trade(world, a, b, "grain", 3, 9000, seq=2),        # at a silly price
            _trade(world, a, b, "wool", 14, 8, seq=3),           # 14 to one classmate: 12 count
            _trade(world, c, a, "wood", 5, 7, seq=4),            # bought 5 wood from carol ...
            _trade(world, a, b, "wood", 5, 7, seq=5),            # ... and flipped them to bob: nets to 0
            _trade(world, b, a, "flour", 2, 20, seq=6),          # bought flour from bob ...
            _trade(world, a, b, "flour", 2, 20, seq=7),          # ... and sold it straight back: 0
        ]
        for r in rows:
            db.add(r)
        await db.flush()
        return await errands_svc.day_ledger(db, world, me, 5)

    led = await _with_db(game, go)
    assert led.sold_qty == 12, led                  # only the 12 wool; nothing else counts as honest selling
    assert led.sold_coins == 12 * 8


async def test_the_same_errand_is_not_dealt_again_within_three_days(game):
    async def go(db, world):
        me = await _player(db, game, 0)
        world.current_week = 4
        days = [{i["kind"] for i in errands_svc.deal(world, me, day=d, week=4)} for d in range(40)]
        for d in range(1, 40):
            window = set().union(*days[max(0, d - 3):d])
            assert not days[d] & window, f"day {d} repeats {days[d] & window}"
        return len(set().union(*days))

    assert await _with_db(game, go) >= 12


async def test_an_errand_nobody_can_finish_is_swapped_for_an_equivalent(game):
    """No effort left for an "effort" errand: it becomes another work errand
    that can still be done, the same slot and the same renown."""
    await _post(game, 0, "errands/collect")                       # freezes today's row
    pid = _pid(game, 0)

    async def go(db, world):
        me = await _player(db, game, 0)
        row = await db.scalar(select(DailyErrand).where(DailyErrand.player_id == pid))
        d = errands_svc._DEF["effort"]
        items = [dict(i) for i in row.items]
        items[2] = {"id": f"d{world.world_day}-effort", "kind": "effort", "slot": d.slot,
                    "target": 15, "renown": items[2]["renown"], "collected": False}
        row.items = items
        me.effort = 0
        await db.flush()
        return items[2]["renown"]

    renown = await _with_db(game, go)
    view = await _get(game, 0, "errands")
    work = view["items"][2]
    assert work["kind"] != "effort" and work["slot"] == "work" and work["swapped_from"] == "effort"
    assert work["renown"] == renown and not work["done"]
    # frozen by the next POST, and the same on every read
    assert (await _post(game, 0, "errands/collect")).status_code == 200
    again = (await _get(game, 0, "errands"))["items"][2]
    assert again["kind"] == work["kind"] and again["swapped_from"] == "effort"


async def test_the_earn_stars_errand_swaps_once_the_rushes_are_used(game):
    await _post(game, 0, "errands/collect")
    pid = _pid(game, 0)

    async def go(db, world):
        from datetime import datetime, timezone

        row = await db.scalar(select(DailyErrand).where(DailyErrand.player_id == pid))
        d = errands_svc._DEF["rush_stars"]
        items = [dict(i) for i in row.items]
        items[2] = {"id": f"d{world.world_day}-rush_stars", "kind": "rush_stars", "slot": d.slot,
                    "target": 3, "renown": items[2]["renown"], "collected": False}
        row.items = items
        db.add(RushSession(world_id=world.id, player_id=pid, world_day=world.world_day, ordinal=1,
                           status="finished", started_at=datetime.now(timezone.utc),
                           finished_at=datetime.now(timezone.utc), stars=1))
        await db.flush()

    await _with_db(game, go)
    work = (await _get(game, 0, "errands"))["items"][2]
    assert work["kind"] != "rush_stars" and work["swapped_from"] == "rush_stars"


# =========================================================================================
# The Crier
# =========================================================================================

def test_a_polished_lead_comes_back_in_sentence_case():
    keep = frozenset({"Mira's"})
    assert crier_svc.sentence_case("Bakers Rejoice As Bread Prices Climb In Mira's Square", keep) \
        == "Bakers rejoice as bread prices climb in Mira's Square"
    assert crier_svc.sentence_case("Bread climbs as the Lantern Festival arrives") \
        == "Bread climbs as the Lantern Festival arrives"          # already sentence case: untouched
    assert crier_svc.sentence_case("Mira sells the bread to Tomas") == "Mira sells the bread to Tomas"
    lead = {"template": {"headline": "Bread climbs 12 percent", "lede": "Buyers lined up all day, 12 deals."}}
    out = crier_svc._parse_polish(
        '{"headline": "Bread Climbs 12 Percent As Buyers Line Up", '
        '"lede": "Buyers Lined Up All Day For 12 Deals Struck At The Square."}', lead)
    assert out["headline"] == "Bread climbs 12 percent as buyers line up"
    assert out["lede"].startswith("Buyers lined up all day for 12 deals")


async def test_the_unread_badge_counts_papers_not_posts(game):
    async def posts(db, world):
        for i in range(4):                                       # a busy day's four posts
            db.add(CrierPost(world_id=world.id, world_day=0, kind="news", title=f"Extra {i}",
                             body="x"))

    await _with_db(game, posts)
    state = await _get(game, 0, "state")
    assert state["badges"]["crier_unread"] == 1                  # the welcome paper, not five posts
    assert (await _post(game, 0, "crier/read")).json()["unread"] == 0
    await _close(game)
    assert (await _get(game, 0, "state"))["badges"]["crier_unread"] == 1      # one new edition
    await _close(game)
    assert (await _get(game, 0, "state"))["badges"]["crier_unread"] == 2


async def test_cheers_once_a_day_public_counts_and_the_best_window(game):
    bob = str(_pid(game, 1))
    r = await _post(game, 0, f"shops/{bob}/cheer", {"stamp": "window"})
    assert r.status_code == 200 and r.json()["shop"]["today"] == 1
    r = await _post(game, 0, f"shops/{bob}/cheer", {"stamp": "fair"})
    assert r.status_code == 400 and "today's stamp" in r.json()["detail"]
    r = await _post(game, 1, f"shops/{bob}/cheer", {"stamp": "cheer"})
    assert r.status_code == 400                                   # not your own window
    assert (await _post(game, 2, f"shops/{bob}/cheer", {"stamp": "nonsense"})).status_code == 400
    assert (await _post(game, 2, f"shops/{uuid.uuid4()}/cheer", {"stamp": "cheer"})).status_code == 400
    assert (await _post(game, 2, f"shops/{bob}/cheer", {"stamp": "cheer"})).status_code == 200
    counts = await _get(game, 1, "shops/cheers")
    assert counts["shops"][bob] == {"today": 2, "week": 2}
    assert counts["mine"]["left_today"] == 1 and counts["stamps"]
    assert (await _get(game, 0, "shops/cheers"))["mine"]["left_today"] == 0
    assert "stamped" not in str(counts["shops"])                  # counts only, never who

    before = await _with_db(game, lambda db, w: _player(db, game, 1))
    renown_before = int(before.renown or 0)
    await _close(game)
    async def after(db, world):
        p = await _player(db, game, 1)
        paper, _ = await crier_svc.edition_data(db, world, 0)
        return int(p.renown or 0), paper

    renown_after, paper = await _with_db(game, after)
    assert renown_after >= renown_before + cheers_svc.BEST_WINDOW_RENOWN
    windows = [it for it in paper["items"] if it["kind"] == "window"]
    assert windows and "best window" in (windows[0]["headline"] + windows[0]["text"]).lower() \
        or windows and "window" in windows[0]["text"].lower() or windows


async def test_one_stamp_does_not_make_a_best_window(game):
    bob = str(_pid(game, 1))
    assert (await _post(game, 0, f"shops/{bob}/cheer", {"stamp": "window"})).status_code == 200

    async def go(db, world):
        return await cheers_svc.best_window(db, world, world.world_day)

    assert await _with_db(game, go) is None                      # needs two different merchants


# =========================================================================================
# Tavern, Honours, gather preview
# =========================================================================================

async def test_the_puzzle_carries_the_class_block_as_counts(game):
    out = await _get(game, 0, "puzzle")
    assert out["class"] == {"solved": 0, "finished": 0, "of": 3}
    from app.services import fun as fun_svc

    async def key(db, world):
        return fun_svc.puzzle_of_the_day(world)

    puzzle = await _with_db(game, key)
    for group in puzzle["groups"]:
        r = await _post(game, 0, "puzzle/guess", {"terms": group["terms"]})
        assert r.status_code == 200, r.text
    assert r.json()["class"] == {"solved": 1, "finished": 1, "of": 3}
    assert (await _get(game, 1, "puzzle"))["class"] == {"solved": 1, "finished": 1, "of": 3}
    assert "player" not in str(out["class"])


async def test_the_honours_wall_lists_everything_with_hints(game):
    from app.services import fun as fun_svc

    out = await _get(game, 0, "honours")
    ids = {i["id"] for i in out["items"]}
    assert set(fun_svc.ACHIEVEMENTS) <= ids
    assert {f"trophy:{n}" for _, n in fun_svc.TROPHIES} <= ids
    assert out["of"] == len(out["items"]) and out["earned"] == 0
    for it in out["items"]:
        assert it["hint"] and not it["earned"] and it["name"]
    angler = next(i for i in out["items"] if i["id"] == "master_angler")
    assert angler["progress"] == {"have": 0, "need": 50}

    async def award(db, world):
        p = await _player(db, game, 0)
        await fun_svc.award(db, world, p, "first_trade")

    await _with_db(game, award)
    out = await _get(game, 0, "honours")
    first = next(i for i in out["items"] if i["id"] == "first_trade")
    assert first["earned"] and first["hint"] is None and first["day"] == 0 and out["earned"] == 1


async def test_the_two_honours_nothing_used_to_award_are_now_reachable(game):
    a, b = _pid(game, 0), _pid(game, 1)

    async def go(db, world):
        me = await _player(db, game, 0)
        assert await honours_svc.sweep_extra(db, world, me) == []
        db.add(_trade(world, a, b, "cloth", 40, 20, seq=1))
        db.add(License(world_id=world.id, good_id="glowdye", player_id=a, source="grant",
                       price_paid=0))
        await db.flush()
        return await honours_svc.sweep_extra(db, world, me)

    assert sorted(await _with_db(game, go)) == ["cloth_baron", "monopolist"]
    await _close(game)                                            # the close awards them
    out = await _get(game, 0, "honours")
    assert {i["id"] for i in out["items"] if i["earned"]} >= {"cloth_baron", "monopolist"}


async def test_the_gather_preview_tells_the_truth_about_a_drought(game):
    async def drought(db, world):
        world.market_rules = {**(world.market_rules or {}),
                              "yields": {"grain": {"mult": 0.5, "until": world.world_day + 3}}}

    await _with_db(game, drought)
    me = game["students"][0]
    out = await _get(game, 0, "gather/preview")
    grain = next(g for g in out["goods"] if g["good_id"] == "grain")
    apt = T.BALANCE["aptitude_multiplier"] if me["aptitude"] == "grain" else 1
    assert grain["weather"] == 0.5 and grain["per_effort"] == round(0.5 * apt, 2)
    assert "drought" in grain["note"].lower() and out["weather"]
    wood = next(g for g in out["goods"] if g["good_id"] == "wood")
    assert wood["weather"] == 1.0 and wood["note"] is None
    # the state's goods say the same, so the screen can show it before any tap
    goods = {g["id"]: g for g in (await _get(game, 0, "state"))["goods"]}
    assert goods["grain"]["yield"]["per_effort"] == grain["per_effort"]
    # and it is the number gather really uses
    r = await _post(game, 0, "gather", {"good_id": "grain", "effort": 10})
    assert r.status_code == 200
    assert r.json()["gathered"] == grain["for_effort"]["10"]["plain"]


# =========================================================================================
# Practice appeals
# =========================================================================================

class _Model:
    def __init__(self, text):
        self.text = text
        self.calls = 0
        self.messages = self

    async def create(self, **kw):
        self.calls += 1
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=self.text)],
                               usage=SimpleNamespace(input_tokens=10, output_tokens=10))


async def _mcq_check(game, i=0) -> dict:
    """A multiple-choice question for this student: today's letter when it is
    one, else a practice item from this week's objectives."""
    check = await _get(game, i, "tutor/check")
    if check.get("choices"):
        return check
    from app.pedagogy.bank import LEARNING_OBJECTIVES

    for lo, o in LEARNING_OBJECTIVES.items():
        if o.week <= 2:
            check = await _get(game, i, f"tutor/check?lo={lo}")
            if check.get("choices") and not check["question_id"].startswith("gen:"):
                return check
    raise AssertionError("no multiple-choice item found")


async def _answer_wrong(game, i=0) -> str:
    check = await _mcq_check(game, i)
    q = QUESTIONS[check["question_id"]]
    wrong = (q.answer + 1) % len(q.choices)
    r = await _post(game, i, "tutor/check", {"question_id": q.id,
                                             "answer": pos_of(check, bank_index=wrong)})
    assert r.status_code == 200 and r.json()["correct"] is False, r.text
    return q.id


async def test_a_wrong_practice_answer_can_be_appealed_without_a_key(game, monkeypatch):
    monkeypatch.setattr(tutor_svc, "_client", lambda: None)
    qid = await _answer_wrong(game)
    r = await _post(game, 0, "tutor/check/refine",
                    {"question_id": qid, "answer": "the wording says 'usually', and mine is usual"})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["appeal"] and out["upheld"] is None and "instructor" in out["feedback"]
    assert out["counted"] is False and out["appeals_left"] == tutor_svc.APPEALS_PER_DAY - 1

    async def events(db, world):
        return [e.payload for e in (await db.scalars(select(EconEvent).where(
            EconEvent.kind == "check_appealed"))).all()]

    logged = await _with_db(game, events)
    assert len(logged) == 1 and logged[0]["question"] == qid and logged[0]["upheld"] is None
    r = await _post(game, 0, "tutor/check/refine",
                    {"question_id": qid, "answer": "the wording says 'usually', and mine is usual"})
    assert r.status_code == 400 and "already" in r.json()["detail"]


async def test_an_upheld_appeal_adds_evidence_but_never_a_perfect_mark(game, monkeypatch):
    qid = await _answer_wrong(game)
    model = _Model("92|Fair point: the wording allows that reading.")
    monkeypatch.setattr(tutor_svc, "_client", lambda: model)

    async def lo_of(db, world):
        return QUESTIONS[qid].los[0], (await db.scalar(select(MasteryEstimate).where(
            MasteryEstimate.player_id == _pid(game, 0),
            MasteryEstimate.lo_id == QUESTIONS[qid].los[0])))

    lo, before = await _with_db(game, lo_of)
    r = await _post(game, 0, "tutor/check/refine",
                    {"question_id": qid, "answer": "both readings hold here, and the stem says 'usually'"})
    out = r.json()
    assert r.status_code == 200 and out["upheld"] is True and out["counted"] is True
    assert model.calls == 1 and out["picked"]
    _, after = await _with_db(game, lo_of)
    assert after.attempts == before.attempts + 1 and after.score > before.score

    async def ev(db, world):
        return [e.payload for e in (await db.scalars(select(EconEvent).where(
            EconEvent.kind == "evidence_recorded"))).all() if e.payload["question"].endswith(":appeal")]

    recorded = await _with_db(game, ev)
    assert recorded and max(p["score"] for p in recorded) <= tutor_svc.APPEAL_EVIDENCE_CAP


async def test_a_right_answer_or_a_bare_shrug_cannot_be_appealed(game, monkeypatch):
    monkeypatch.setattr(tutor_svc, "_client", lambda: None)
    check = await _mcq_check(game, 1)
    r = await _post(game, 1, "tutor/check", {"question_id": check["question_id"],
                                             "answer": pos_of(check)})
    assert r.json()["correct"] is True
    r = await _post(game, 1, "tutor/check/refine",
                    {"question_id": check["question_id"], "answer": "this was marked right but fine"})
    assert r.status_code == 400 and "nothing to appeal" in r.json()["detail"]
    qid = await _answer_wrong(game, 0)
    r = await _post(game, 0, "tutor/check/refine", {"question_id": qid, "answer": "no"})
    assert r.status_code == 400


async def test_the_letter_brings_a_new_weeks_objectives_first_and_stays_put(game):
    from app.pedagogy.bank import LEARNING_OBJECTIVES

    async def pick(db, world):
        p = await _player(db, game, 0)
        a = await tutor_svc.daily_question(db, world, p)
        b = await tutor_svc.daily_question(db, world, p)
        return a, b

    a, b = await _with_db(game, pick)
    assert a.id == b.id                                          # stable all day
    current = {lo for lo, o in LEARNING_OBJECTIVES.items() if o.week == 2}
    assert set(a.los) & current, (a.id, a.los)                   # week two's ideas, not a leftover


async def test_a_good_answer_never_lowers_a_seal():
    from app.pedagogy import evidence

    row = SimpleNamespace(score=950, attempts=5)

    class FakeDb:
        async def scalar(self, *_a, **_k):
            return row

    await evidence.update_mastery(FakeDb(), SimpleNamespace(id=1), SimpleNamespace(id=2), "x", 92)
    assert row.score == 950 and row.attempts == 6                # a 92 on a 95 seal is not a step back
    await evidence.update_mastery(FakeDb(), SimpleNamespace(id=1), SimpleNamespace(id=2), "x", 30)
    assert row.score < 950                                       # a weak answer still moves it


# =========================================================================================
# The playtest kit, the close, the world's ending conditions
# =========================================================================================

async def test_the_tycoon_gets_a_full_catch_book_and_a_fortnight_of_calls(game):
    async def prime(db, world):
        world.world_day = 20
        for gid in ("grain", "wood", "wool"):
            db.add(PriceSnapshot(world_id=world.id, good_id=gid, world_day=19, open=9, high=12,
                                 low=8, close=10, volume=9))

    await _with_db(game, prime)
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/preset",
                                  headers=hdr(game["students"][0]["token"]),
                                  json={"name": "tycoon"})
    assert r.status_code == 200, r.text
    out = r.json()
    from app.services import fun as fun_svc

    assert out["catch_book"]["species"] == len(fun_svc.SPECIES)
    assert len(out["catch_book"]["trophies"]) == len(fun_svc.TROPHIES)
    assert out["forecast_history"]["calls"] >= 10

    docks = await _get(game, 0, "docks")
    assert all(s["discovered"] for s in docks["mine"]["collection"])
    assert len(docks["mine"]["trophies"]) == len(fun_svc.TROPHIES)
    assert docks["mine"]["species_found"] == docks["mine"]["species_total"]
    assert docks["mine"]["steward"]["released"] == 12            # the preset's release count
    ledger = (await _get(game, 0, "forecast/history?limit=30"))["items"]
    assert len(ledger) >= 10 and all(i["pick"] and i["reward"] for i in ledger)
    forecast = await _get(game, 0, "forecast")
    assert forecast["streak"]["days"] >= 1

    # a smaller preset keeps its smaller book, and re-applying replaces it
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/preset",
                                  headers=hdr(game["students"][0]["token"]),
                                  json={"name": "apprentice"})
    assert r.json()["catch_book"]["species"] == 3


async def test_grants_can_top_up_the_book_and_the_history(game):
    async def prime(db, world):
        world.world_day = 12

    await _with_db(game, prime)
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/grant",
                                  headers=hdr(game["students"][1]["token"]),
                                  json={"catch_species": 4, "forecast_days": 5})
    assert r.status_code == 200, r.text
    assert r.json()["catch_book"]["species"] == 4 and r.json()["forecast_history"]["calls"] >= 1
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/grant",
                                  headers=hdr(game["students"][1]["token"]),
                                  json={"catch_species": 20})
    assert r.json()["catch_book"]["species"] <= len(__import__("app.services.fun", fromlist=["x"]).SPECIES) - 4


async def test_the_finale_scene_opens_the_fund_and_the_wars(game):
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/scene",
                                  headers=hdr(game["students"][0]["token"]),
                                  json={"variant": "finale"})
    assert r.status_code == 200, r.text
    state = await _get(game, 0, "state")
    assert state["world"]["week"] >= 5 and state["world"]["state"] == "tournament"
    r = await game["client"].post(f"/dev/worlds/{game['world_id']}/scene",
                                  headers=hdr(game["students"][0]["token"]),
                                  json={"variant": "finale"})
    assert r.status_code == 200                                   # idempotent: no second war


async def test_the_close_refuses_to_upgrade_a_shared_gate(game):
    """A caller holding the world's gate SHARED must not walk into the close:
    two upgraders deadlock. The refusal is a hard error, not a log line."""
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            db.info[locking._INFO_KEY] = {
                locking.gate_key(world.id): (db.sync_session.get_transaction(), locking.SHARED)}
            with pytest.raises(RuntimeError, match="SHARED gate"):
                await enter_close(db, world)
            db.info.pop(locking._INFO_KEY)
            humans = await enter_close(db, world)                  # no gate held: fine
            assert len(humans) == 3


async def test_endings_are_reported_for_two_days(game):
    async def go(db, world):
        from app.services import dawn as dawn_svc
        from app.services import interventions as int_svc

        world.world_day = 8
        await int_svc.execute(db, world, "supply_shock",
                              {"good": "grain", "price_mult": 1.6, "qty_mult": 0.45, "days": 2},
                              headline="Drought! The fields crack.")
        world.world_day = 10                                      # the shock ran days 8 and 9
        ended = await dawn_svc.ended_conditions(db, world)
        active = await dawn_svc.conditions(db, world)
        world.world_day = 13
        later = await dawn_svc.ended_conditions(db, world)
        return ended, active, later

    ended, active, later = await _with_db(game, go)
    assert len(ended) == 1 and ended[0]["kind"] == "drought" and ended[0]["goods"] == ["grain"]
    assert ended[0]["ended_day"] == 10 and all(c["kind"] != "drought" for c in active)
    assert later == []
