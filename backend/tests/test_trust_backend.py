"""The trust round (server side of pedagogy, prices, the lesson and the console):
every number a student or instructor is shown is a true one."""
from __future__ import annotations

import pytest

from app.engine.flow import FlowCurve, pin_at_ceiling, standing_queue
from app.engine.orderbook import BUY
from app.services import interventions, townsfolk

from tests.conftest import hdr
from tests.test_stage5_backend import (  # noqa: F401
    _edit, _iget, _ipost, _town_day, anyio_backend, town3)

pytestmark = pytest.mark.anyio


# -- 4. "Shortage by nightfall" delivers what its preview promises -----------------

def test_a_ceiling_pins_every_keen_buyer_at_the_cap_as_one_queue():
    curve = FlowCurve(side=BUY, ref=200, q_ref=12, elasticity=1.2)
    state = {"t": 150.0, "c": 0.6, "u": 0.0, "w": 0.0}        # the touch sat under the cap
    out = pin_at_ceiling(curve, state, 180)
    assert int(out["t"]) == 180, "buyers stand at the legal price at once"
    want = sum(r.flow for r in curve.rungs() if r.price >= 180) * curve.touch_patience_days
    assert out["c"] == pytest.approx(want, abs=0.01) and out["c"] > 0.6
    assert out["w"] == pytest.approx(out["c"] - 0.6, abs=0.01), "the queue counts as waiting today"
    assert standing_queue(out, 180) == pytest.approx(out["c"])
    assert standing_queue(out, None) == 0, "no ceiling, no queue at a cap"
    assert standing_queue({"t": 120.0, "c": 5}, 180) == 0, "a touch under the cap is not pinned"


async def _lane(game, student):
    wid = game["world_id"]
    return (await game["client"].get(f"/worlds/{wid}/markets/bread/lane",
                                     headers=hdr(student["token"]))).json()


async def _queue_at(game, good, cap) -> int:
    async def read(db, world):
        from sqlalchemy import func, select

        from app.models import DbOrder
        _by, town, _car = await townsfolk.ensure_curves(db, world)
        return int(await db.scalar(select(func.coalesce(func.sum(DbOrder.remaining), 0)).where(
            DbOrder.world_id == world.id, DbOrder.good_id == good, DbOrder.status == "open",
            DbOrder.side == "buy", DbOrder.player_id == town.id, DbOrder.price == cap)) or 0)
    return await _edit(game, read)


async def _shortage_night(game, day, cap):
    bread = (await _iget(game, "dashboard"))["charts"]["bread"]
    tonight = next(p for p in bread if p["day"] == day)
    feed = await _iget(game, "feed")
    card = next((m for m in feed["moments"] if m["kind"] == "shortage" and m["day"] == day), None)
    return tonight, card


async def test_the_lesson_queues_buyers_at_the_cap_and_records_the_shortage_with_no_ticks(town3):
    """The dev drawer's "Next day" (and a close run soon after the click) runs
    no market ticks between the decree and the close. The professor saw "1
    units" and no Feed card on that path."""
    student = town3["students"][0]
    day = (await _iget(town3, "lessons"))["day"]
    out = await _ipost(town3, "lessons", {"lesson_id": "shortage_today"})
    cap = out["executed"][1]["params"]["price"]
    lane = await _lane(town3, student)
    assert lane["best_buy"] == cap, "the keen buyers stand at the legal price at once"
    queued = await _queue_at(town3, "bread", cap)
    assert queued >= 3, queued
    await _ipost(town3, "close-day")
    tonight, card = await _shortage_night(town3, day, cap)
    assert tonight["unfilled"] >= 3, tonight
    assert card is not None and f"legal price of {cap} coppers" in card["summary"]
    assert " 1 units" not in card["summary"]


async def test_the_lesson_records_the_shortage_when_a_drought_is_already_running(town3):
    """A week-4 world whose drought began yesterday: the lesson is the ceiling
    alone, and the night still records the shortage and posts the card."""
    async def drought(db, world):
        await interventions.execute(db, world, "supply_shock", {
            "good": "grain", "price_mult": 1.6, "qty_mult": 0.45, "days": 6,
            "downstream": ["flour", "bread"]})
    await _edit(town3, drought)
    await _town_day(town3, 0.6)
    await _ipost(town3, "close-day")
    await _town_day(town3, 0.3)
    day = (await _iget(town3, "lessons"))["day"]
    out = await _ipost(town3, "lessons", {"lesson_id": "shortage_today"})
    assert [e["kind"] for e in out["executed"]] == ["price_ceiling"], "no second drought"
    cap = out["executed"][0]["params"]["price"]
    assert (await _lane(town3, town3["students"][0]))["best_buy"] == cap
    await _town_day(town3, 0.2)
    await _ipost(town3, "close-day")
    tonight, card = await _shortage_night(town3, day, cap)
    assert tonight["unfilled"] >= 3, tonight
    assert card is not None and "bread" in card["summary"]


# -- 1. One vocabulary for the Market's price ---------------------------------------

# Keys that, wherever they sit in a payload beside a good, say what the Market
# does with that good. Each must be one of the two live numbers or the
# labelled day price of record (services/prices.quotes for that player).
MARKET_KEYS = {"market_pays", "market_asks", "pays", "asks", "market_ref", "market",
               "going", "market_price", "day_price_yesterday", "yesterday"}


def _price_claims(node, good=None, path=""):
    """Yield (path, good, key, value) for every market-price key with an int
    value that sits under a known good (by a "good"/"good_id"/"id" field or a
    dict keyed by good id)."""
    from app import template as T

    if isinstance(node, dict):
        here = good
        for k in ("good", "good_id", "id"):
            if isinstance(node.get(k), str) and node[k] in T.GOODS:
                here = node[k]
        for k, v in node.items():
            sub = k if isinstance(k, str) and k in T.GOODS else here
            if k in MARKET_KEYS and isinstance(v, int) and not isinstance(v, bool) and sub:
                yield (f"{path}.{k}", sub, k, v)
            elif isinstance(v, (dict, list)):
                yield from _price_claims(v, sub, f"{path}.{k}")
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from _price_claims(v, good, f"{path}[{i}]")


async def _truth(game, student):
    import uuid as _uuid

    from app.models import Player
    from app.services import prices as prices_svc

    async def read(db, world):
        me = await db.get(Player, _uuid.UUID(student["player_id"]))
        q = await prices_svc.quotes(db, world, player=me)
        return {g: {v for v in (r["market_pays"], r["market_asks"], r["day_price_yesterday"])
                    if v is not None} for g, r in q.items()}
    return await _edit(game, read)


async def test_pip_quotes_the_market_only_in_its_two_live_numbers(town3):
    import uuid as _uuid

    from app.models import Player
    from app.pedagogy import tutor

    student = town3["students"][0]
    await _town_day(town3, 0.3)

    async def snap(db, world):
        me = await db.get(Player, _uuid.UUID(student["player_id"]))
        s = await tutor.student_snapshot(db, world, me)
        return s, tutor.snapshot_text(s)
    s, text = await _edit(town3, snap)
    truth = await _truth(town3, student)
    claims = list(_price_claims({k: s[k] for k in ("board", "all_going", "market")}))
    assert claims, "Pip's context carries the live Market numbers"
    bad = [c for c in claims if c[3] not in truth.get(c[1], set())]
    assert not bad, bad
    assert "the Market pays" in text and "stalls sell at" in text
    assert " going " not in text and "Market price" not in text.replace('"the Market price"', "")


@pytest.mark.parametrize("path", ["shop/front", "haggle"])
async def test_shop_and_haggle_payloads_quote_only_the_live_numbers(town3, path):
    """The economy builder's payloads carry `market_pays` / `market_asks`
    (NOTES, trust round): when they do, they are the live numbers."""
    student = town3["students"][0]
    wid = town3["world_id"]
    r = await town3["client"].get(f"/worlds/{wid}/{path}", headers=hdr(student["token"]))
    if r.status_code != 200:
        pytest.skip(f"{path}: {r.status_code}")
    truth = await _truth(town3, student)
    claims = [c for c in _price_claims(r.json()) if c[2] in ("market_pays", "market_asks")]
    bad = [c for c in claims if c[3] not in truth.get(c[1], set())]
    assert not bad, bad


async def test_a_call_is_void_for_no_trade_only_when_the_board_counts_none(town3):
    """The board's "5 dealt today" counts the town's own deals; the Call It
    void rule now counts the same units."""
    from app.services import forecast as forecast_svc
    from app.services import prices as prices_svc

    await _town_day(town3, 0.4)

    async def read(db, world):
        q = await prices_svc.quotes(db, world)
        return {g: (r["volume_today"], await forecast_svc.units_dealt_today(db, world, g))
                for g, r in q.items()}
    both = await _edit(town3, read)
    assert all(a == b for a, b in both.values()), both
    assert any(a > 0 for a, _ in both.values()), "the town traded today"


# -- 5. A refined written answer keeps its refined mark after a reload ---------------

async def test_the_answered_letter_comes_back_with_every_answer_and_the_mark_that_stands(
        town3, monkeypatch):
    import asyncio

    from tests.fakes import install_grader

    student = town3["students"][0]
    client, wid, h = town3["client"], town3["world_id"], hdr(student["token"])
    # a written letter for today
    from app.pedagogy import tutor
    from app.pedagogy.bank import QUESTIONS
    free = next(q for q in QUESTIONS.values() if q.kind == "free" and q.week <= 3)

    async def pick(db, world, player):
        return free
    monkeypatch.setattr(tutor, "daily_question", pick)
    g = install_grader(monkeypatch, "8|Not yet: name the mechanism.")
    r = await client.post(f"/worlds/{wid}/tutor/check", headers=h,
                          json={"question_id": free.id, "answer": "Prices go up because they do."})
    assert r.status_code == 200, r.text
    await asyncio.sleep(1.1)          # SQLite stamps attempts to the second
    g.text = "20|Closer: a higher output price pushes firms to make more."
    r = await client.post(f"/worlds/{wid}/tutor/check/refine", headers=h,
                          json={"question_id": free.id,
                                "answer": "Sellers would produce less at a higher price."})
    assert r.status_code == 200, r.text
    assert r.json()["score"] == 20
    # the reload
    got = (await client.get(f"/worlds/{wid}/tutor/check", headers=h)).json()
    assert got["answered_today"] is True
    ex = got["exchange"]
    assert [t["score"] for t in ex["turns"]] == [8, 20]
    assert ex["standing"]["score"] == 20 and "Sellers would produce less" in ex["standing"]["answer"]
    assert "higher output price" in ex["standing"]["feedback"]
    assert ex["rounds_left"] == tutor.REFINES_PER_QUESTION_PER_DAY - 1


# -- 6. One rank and one gap in the Market Wars ---------------------------------------

def test_the_wars_standing_is_one_place_and_one_gap_to_the_leader():
    import types
    import uuid as _uuid

    from app.services.tournament import standing_of

    def house(name, score, pos):
        return {"team_id": _uuid.uuid4(), "team": types.SimpleNamespace(
            id=_uuid.uuid4(), name=name), "score": score, "pos": pos}
    board = [house("House Anchor", 652, 1), house("House Lantern", 590, 2),
             house("House Quill", 569, 3), house("House Bellows", 569, 3),
             house("House Ember", 400, 5)]
    st = standing_of(board, board[2]["team_id"], "now")
    assert st["pos"] == 3 and st["of"] == 5 and st["tied"]
    assert st["above"]["name"] == "House Lantern" and st["above"]["gap"] == 21
    assert st["below"]["name"] == "House Ember" and st["below"]["lead"] == 169
    # numbers round: the one gap every surface shows is to the leader
    assert st["leader"]["name"] == "House Anchor" and st["leader"]["gap"] == 83
    assert st["line"] == "House Quill is 3rd (shared) of 5, 83 behind House Anchor"
    top = standing_of(board, board[0]["team_id"], "at the close of day 46")
    assert top["above"] is None and top["leader"] is None
    assert top["line"].endswith("62 ahead of House Lantern")
    assert top["as_of"] == "at the close of day 46"


# -- the Feed: no price card on a day nobody traded the good, none before day 3 -------

async def test_no_price_card_without_a_merchant_trade_or_before_day_three(town3):
    from tests.test_stage5_backend import _snap

    from app.services import detectors

    from app import template as T
    a = T.GOODS["wool"].anchor

    async def run(db, world, volume):
        day = world.world_day = max(world.world_day, 8)
        for i, px in enumerate((a, a + 1, a, a + 1, a)):
            await _snap(db, world, "wool", day - 5 + i, px, volume=6)
        await _snap(db, world, "wool", day, int(a * 1.45) + 4, volume=volume)
        await db.flush()
        return [m for m in await detectors._price_moves(db, world)
                if (m.payload or {}).get("good") == "wool"]

    async def quiet(db, world):
        return await run(db, world, 0)

    async def traded(db, world):
        return await run(db, world, 5)

    async def early(db, world):
        world.world_day = 2
        return await detectors._price_moves(db, world)

    assert await _edit(town3, quiet) == []
    hit = await _edit(town3, traded)
    assert hit and "Wool spiked to" in hit[0].summary
    assert await _edit(town3, early) == []
