"""Stage 5, section E and the round-2 instructor and pedagogy findings.

  * One price of record: the Market board, the lane, the Crier's market report,
    the instructor's charts and Call It print one figure for a closed day.
  * "Shortage by nightfall": the same-day lesson, end to end on a live week-3
    town (the Dashboard chart and the Feed show the shortage that night), and
    in a world whose course script already has a drought and a bread decree.
  * Stopping a running lesson.
"""
import uuid

import pytest
from sqlalchemy import select

from app import template as T
from app.engine.flow import FlowCurve, plan_side, shortfall
from app.engine.orderbook import BUY
from app.models import (
    DbTrade,
    DetectedMoment,
    Intervention,
    PriceSnapshot,
    ScheduledEvent,
    World,
)
from app.services import forecast as forecast_svc
from app.services import interventions as int_svc
from app.services import prices as prices_svc
from app.services import townsfolk
from tests.conftest import hdr, join, make_world, register

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


def _inst(game) -> dict:
    return hdr(game["instructor"]["token"])


async def _iget(game, path: str, **kw):
    r = await game["client"].get(f"/worlds/{game['world_id']}/instructor/{path}",
                                 headers=_inst(game), **kw)
    assert r.status_code == 200, r.text
    return r.json()


async def _ipost(game, path: str, body: dict | None = None, expect: int = 200):
    r = await game["client"].post(f"/worlds/{game['world_id']}/instructor/{path}",
                                  headers=_inst(game), json=body or {})
    assert r.status_code == expect, r.text
    return r.json()


async def _edit(game, fn):
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            return await fn(db, world)


def _pid(student) -> uuid.UUID:
    return uuid.UUID(student["player_id"])


async def _snap(db, world, good, day, close, volume=0, unfilled=0):
    """Set (or write) one day's snapshot for a good."""
    row = await db.scalar(select(PriceSnapshot).where(
        PriceSnapshot.world_id == world.id, PriceSnapshot.good_id == good,
        PriceSnapshot.world_day == day))
    if row is None:
        row = PriceSnapshot(world_id=world.id, good_id=good, world_day=day)
        db.add(row)
    row.open = row.high = row.low = row.close = close
    row.volume, row.unfilled_demand = volume, unfilled


async def _days(game, n: int = 3):
    """Close `n` quiet days so the world has a yesterday."""
    for _ in range(n):
        await _ipost(game, "close-day")


def _trade(world, buyer, seller, good, price, qty, day, seq):
    return DbTrade(world_id=world.id, good_id=good, price=price, qty=qty, world_day=day,
                   buyer_player_id=_pid(buyer), seller_player_id=_pid(seller), seq=seq)


# =====================================================================================
# One price of record
# =====================================================================================

def test_the_day_price_is_the_units_weighted_average_or_the_last_price():
    # Enough units between merchants: the average by units, inside the band.
    assert prices_svc.settle([(10, 9), (20, 1)], 20, 1, 100) == (11, "vwap")
    # One late print far outside the band cannot decide the day.
    assert prices_svc.settle([(10, 9), (900, 1)], 900, 1, 30) == (12, "vwap")
    # Too few units to average: the day's last price in the lane stands.
    assert prices_svc.settle([(14, 2)], 8, 1, 100) == (8, "close")
    assert prices_svc.settle([], None, 1, 100) is None


async def test_every_screen_prints_one_price_for_yesterday(game):
    """Testers found a good at 8 in the Crier and 14 in Call It: the Crier
    printed the day's last trade, Call It the day's average. Now the board,
    the lane, the Crier, the instructor's chart and the forecast's base are
    one figure, and the raw last trade rides along under its own name."""
    a, b = game["students"][0], game["students"][1]
    await _days(game)

    async def seed(db, world):
        day = world.world_day
        # Yesterday grain traded mostly at 14, and one late unit printed at 8.
        await _snap(db, world, "grain", day - 2, 12, volume=6)
        await _snap(db, world, "grain", day - 1, 8, volume=13)
        db.add(_trade(world, a, b, "grain", 14, 12, day - 1, 1))
        db.add(_trade(world, a, b, "grain", 8, 1, day - 1, 2))
        return day
    day = await _edit(game, seed)
    record = 14                      # (14*12 + 8*1) / 13 = 13.54 -> 14
    wid, student = game["world_id"], hdr(a["token"])

    board = (await game["client"].get(f"/worlds/{wid}/market/board", headers=student)).json()
    grain = next(g for g in board["goods"] if g["id"] == "grain")
    assert grain["day_price_yesterday"] == record and grain["last_close"] == record
    assert grain["last_print"] == 8
    assert grain["spark"][-1] == record
    assert grain["day_price"] is None, "nothing has printed today"

    lane = (await game["client"].get(f"/worlds/{wid}/markets/grain/lane", headers=student)).json()
    assert lane["last_close"] == record and lane["day_price_yesterday"] == record
    assert lane["history"][-1] == {"day": day - 1, "close": record, "print": 8, "volume": 13}

    hist = (await game["client"].get(f"/worlds/{wid}/markets/grain/history",
                                     headers=student)).json()
    assert hist[-1]["close"] == 8 and hist[-1]["day_price"] == record

    async def read(db, world):
        from app.services import crier

        facts = await crier._gather(db, world, day - 1)
        row = next(p for p in facts["prices"] if p["good"] == "grain")
        fc = await forecast_svc.gather_facts(db, world)
        quotes = await prices_svc.quotes(db, world)
        return row, fc.goods["grain"].close, quotes["grain"]
    row, call_it_base, quote = await _edit(game, read)
    assert row["close"] == record and row["day_price"] == record and row["last_print"] == 8
    assert row["prev"] == 12 and row["delta"] == 2 and row["trail"][-1] == record
    assert call_it_base == record, "Call It asks about the same figure"
    assert quote["day_price_yesterday"] == record

    charts = (await _iget(game, "dashboard"))["charts"]["grain"]
    assert charts[-1]["close"] == record and charts[-1]["print"] == 8


async def test_todays_day_price_so_far_follows_the_days_trades(game):
    a, b = game["students"][0], game["students"][1]
    await _days(game)

    async def seed(db, world):
        day = world.world_day
        await _snap(db, world, "wool", day - 1, 9, volume=4)
        db.add(_trade(world, a, b, "wool", 10, 3, day, 5))
        db.add(_trade(world, a, b, "wool", 12, 1, day, 6))
    await _edit(game, seed)
    board = (await game["client"].get(f"/worlds/{game['world_id']}/market/board",
                                      headers=hdr(a["token"]))).json()
    wool = next(g for g in board["goods"] if g["id"] == "wool")
    # (10*3 + 12*1) / 4 = 10.5 -> 10 (banker's rounding, as the resolution uses)
    assert wool["day_price"] == round((10 * 3 + 12 * 1) / 4) and wool["day_price_how"] == "vwap"
    assert wool["day_price_yesterday"] == 9
    assert wool["going"] == 12, "the live price is still the last print"

    # The forecast resolves on this very function.
    async def figs(db, world):
        return await forecast_svc.day_figures(db, world, world.world_day, {"wool": 12})
    assert (await _edit(game, figs))["wool"] == (wool["day_price"], "vwap")


# =====================================================================================
# The queue at a binding ceiling is unfilled demand the same night
# =====================================================================================

def test_buyers_still_queueing_at_a_ceiling_count_as_unserved():
    """`u` counted only the buyers whose patience had run out, which takes
    half a day to begin: on the day a ceiling was decreed the night recorded
    no shortage while the square stood full of people who could not buy."""
    curve = FlowCurve(BUY, ref=100, q_ref=40, elasticity=1.0)

    def afternoon(**law):
        desired, state = plan_side(curve, None, {}, 0.0, mark=100)
        for _ in range(5):          # a quarter of a day, and nobody sells
            resting = {p: q for p, (q, _k) in desired.items()}
            desired, state = plan_side(curve, state, resting, 0.05, **law)
        return state

    capped = afternoon(ceiling=90)
    assert capped["u"] < 1, "hardly anybody has given up yet"
    assert capped["w"] > 3, "but the queue grew, and nobody in it was served"
    assert shortfall(capped) == pytest.approx(capped["u"] + capped["w"])
    # Free to move, an unserved crowd is a price about to change, not a shortage.
    assert shortfall(afternoon()) == 0.0


# =====================================================================================
# "Shortage by nightfall"
# =====================================================================================

@pytest.fixture()
async def town3(client, session_factory):
    """A LIVE week-3 town (the caravans and townsfolk are trading): an
    instructor and three students, a few days of price history."""
    prof = await register(client, name="Prof. Marshall")
    world = await make_world(client, prof["token"], expected_students=12, rng_seed="stage5")
    students = []
    for i in range(3):
        s = await register(client, name=f"Student {i}")
        students.append({**s, **(await join(client, s["token"], world["join_code"]))})
    game = {"client": client, "instructor": prof, "students": students,
            "world_id": world["world_id"], "session_factory": session_factory}
    for _ in range(2):
        await _ipost(game, "advance-week")
    for _ in range(3):
        await _town_day(game, 0.7)
        await _ipost(game, "close-day")
    return game


async def _town_day(game, days: float, ticks: int = 4):
    async def run(db, world):
        for _ in range(ticks):
            await townsfolk.tick(db, world, days / ticks)
    await _edit(game, run)


async def test_the_fifth_lesson_previews_exactly_what_it_does(town3):
    out = await _iget(town3, "lessons")
    day = out["day"]
    by_id = {l["id"]: l for l in out["lessons"]}
    assert set(by_id) == {"ceiling_shortage", "shortage_today", "floor_surplus", "tax_wedge",
                          "commons_rescue"}, "the four lessons are kept and one is added"
    lesson = by_id["shortage_today"]
    assert lesson["title"] == "Shortage by nightfall" and lesson["available"]
    assert [(s["kind"], s["day"], s["when"]) for s in lesson["steps"]] == [
        ("supply_shock", day, "now"), ("price_ceiling", day, "now"),
        ("repeal_ceiling", day + 3, f"at the close of day {day + 3}")]
    # The summary says: at once, the ceiling at the pre-drought price, the
    # shortage recorded tonight, the repeal three days later.
    text = lesson["summary"]
    for phrase in ("both parts take effect at once", "its price before the drought",
                   "Tonight's close records that unfilled demand as a shortage",
                   "repealed three days later"):
        assert phrase in text, phrase
    # The ceiling's number is fixed in the preview, from prices before the drought.
    ceiling = lesson["steps"][1]
    wid, student = town3["world_id"], hdr(town3["students"][0]["token"])
    board = (await town3["client"].get(f"/worlds/{wid}/market/board", headers=student)).json()
    bread = next(g for g in board["goods"] if g["id"] == "bread")
    assert ceiling["params"] == {"good": "bread",
                                 "price": min(bread["day_price_yesterday"], bread["going"])}
    assert f"at {ceiling['params']['price']} coppers, its price before the drought" in ceiling["what"]
    assert "In force at once" in ceiling["what"]


async def test_shortage_by_nightfall_end_to_end(town3):
    """The owner's line: "One click on Wednesday starts a drought and caps the
    price of bread. By nightfall the shelves are empty and your students have
    a shortage to argue about." Morning trading, the click at midday, the
    afternoon, the close: the shortage is on the Dashboard and in the Feed
    that night, and the repeal follows three days later."""
    wid, student = town3["world_id"], hdr(town3["students"][0]["token"])
    await _town_day(town3, 0.35)                                # the morning
    day = (await _iget(town3, "lessons"))["day"]
    preview = next(l for l in (await _iget(town3, "lessons"))["lessons"]
                   if l["id"] == "shortage_today")
    cap = preview["steps"][1]["params"]["price"]

    out = await _ipost(town3, "lessons", {"lesson_id": "shortage_today"})
    assert [e["kind"] for e in out["executed"]] == ["supply_shock", "price_ceiling"]
    assert out["executed"][1]["params"]["price"] == cap, "the click decrees the previewed price"
    assert [(s["day"], s["kind"]) for s in out["scheduled"]] == [(day + 3, "repeal_ceiling")]

    # Both are in force at once.
    lane = (await town3["client"].get(f"/worlds/{wid}/markets/bread/lane", headers=student)).json()
    assert lane["rules"]["ceiling"] == cap
    assert "ceiling" in lane["tags"] and "drought" in lane["tags"]
    assert lane["going"] <= cap, "nothing is 'going for' more than the law allows"
    board = (await town3["client"].get(f"/worlds/{wid}/market/board", headers=student)).json()
    assert next(g for g in board["goods"] if g["id"] == "bread")["going"] <= cap
    assert all(s["price"] <= cap for s in lane["stalls"]), "nothing is on offer above the cap"

    await _town_day(town3, 0.35)                                # the afternoon
    lane = (await town3["client"].get(f"/worlds/{wid}/markets/bread/lane", headers=student)).json()
    assert lane["best_buy"] == cap, "buyers stand at the legal price"
    assert not [s for s in lane["stalls"] if s["owner"]["kind"] == "caravan"], \
        "and the caravans' shelves are empty at it"

    await _ipost(town3, "close-day")                            # nightfall

    # The Dashboard chart shows bread's unfilled demand for that very day...
    bread = (await _iget(town3, "dashboard"))["charts"]["bread"]
    tonight = next(p for p in bread if p["day"] == day)
    assert tonight["unfilled"] >= 3, tonight
    before = [p["unfilled"] for p in bread if p["day"] < day]
    assert max(before, default=0) == 0, "no shortage before the decree"
    # ...and the Feed carries a shortage card for it.
    feed = await _iget(town3, "feed")
    card = next(m for m in feed["moments"] if m["kind"] == "shortage" and m["day"] == day)
    assert card["severity"] == "alert"
    assert "Shortage under the ceiling" in card["summary"] and "bread" in card["summary"]
    assert f"legal price of {cap} coppers" in card["summary"]
    # The morning's trades were over the cap: the card never calls them sales at
    # the legal price, and the chart's point says its day price is from before
    # the decree (the header prints the ceiling in force, not that figure).
    if tonight["close"] is not None and tonight["close"] > cap:
        assert tonight["ceiling"] == cap and tonight["before_decree"] is True
    assert all("before_decree" not in p for p in bread if p["day"] < day)
    payload = card["payload"] if "payload" in card else card.get("data", {})
    if (payload or {}).get("sold_before_decree"):
        assert "before the decree" in card["summary"]
        assert f"against {payload['volume']} sold by merchants" not in card["summary"]
    # The students' own record has it too.
    hist = (await town3["client"].get(f"/worlds/{wid}/markets/bread/history",
                                      headers=student)).json()
    assert hist[-1]["day"] == day and hist[-1]["unfilled_demand"] == tonight["unfilled"]

    # While it runs it is "running", it cannot be launched twice, and the
    # older ceiling lesson cannot be stacked on the same market.
    view = {l["id"]: l for l in (await _iget(town3, "lessons"))["lessons"]}
    assert view["shortage_today"]["running"] and not view["shortage_today"]["available"]
    # Its card shows the schedule it was launched with, not a fresh preview.
    assert [(s["day"], s["when"]) for s in view["shortage_today"]["steps"]] == [
        (day, f"done on day {day}"), (day, f"done on day {day}"),
        (day + 3, f"at the close of day {day + 3}")]
    assert f"In force now at {cap} coppers" in view["shortage_today"]["steps"][1]["what"]
    assert not view["ceiling_shortage"]["available"]
    assert "Shortage by nightfall" in view["ceiling_shortage"]["unavailable_reason"]

    # The repeal follows three days later, at the close of day + 3.
    for n in range(1, 4):
        await _town_day(town3, 0.7)
        async def rules(db, world):
            return dict((world.market_rules or {}).get("ceilings") or {})
        assert await _edit(town3, rules) == {"bread": cap}, f"still capped on day {day + n}"
        await _ipost(town3, "close-day")
    assert await _edit(town3, rules) == {}
    bread = (await _iget(town3, "dashboard"))["charts"]["bread"]
    capped = [p for p in bread if day <= p["day"] <= day + 3]
    assert all(p["unfilled"] >= 3 for p in capped), capped
    # The drought outlasts the ceiling (six days), so the cap comes off into a dear market.
    conds = (await town3["client"].get(f"/worlds/{wid}/state", headers=student)).json()
    assert any(c["kind"] == "drought" for c in conds["world"]["conditions"])


async def test_the_lesson_fits_a_world_whose_script_already_has_a_drought_and_a_decree(town3):
    """The seeded week-3 world: the course script started a drought two days
    ago and has its own bread decree on the calendar for tonight. The lesson
    must not start a second drought, must cap bread at the price before the
    drought that is running, and must replace the scripted decree (which
    would otherwise overwrite the lesson's ceiling at tonight's close)."""
    async def script(db, world):
        day = world.world_day
        await int_svc.execute(db, world, "supply_shock", {
            "good": "grain", "price_mult": 1.6, "qty_mult": 0.45, "days": 10,
            "gather_mult": 0.45, "downstream": ["flour", "bread"]})
        for offset, kind in ((2, "price_ceiling"), (5, "repeal_ceiling")):
            db.add(ScheduledEvent(world_id=world.id, world_day=day + offset, kind=kind,
                                  params={"good": "bread", "anchor": "pre_shock"}))
        return day
    shock_day = await _edit(town3, script)
    for _ in range(2):
        await _town_day(town3, 0.7)
        await _ipost(town3, "close-day")
    await _town_day(town3, 0.35)
    day = shock_day + 2

    async def pre_drought(db, world):
        rec = (await prices_svc.record(db, world, 0, shock_day - 1, ["bread"]))["bread"]
        return rec[max(rec)]["price"], max(rec)
    old_price, old_day = await _edit(town3, pre_drought)

    lesson = next(l for l in (await _iget(town3, "lessons"))["lessons"]
                  if l["id"] == "shortage_today")
    first, ceiling, _repeal = lesson["steps"]
    assert first["skipped"] and first["when"] == "skipped"
    assert "A drought is already in force on grain" in first["what"]
    assert "does not start a second one" in first["what"]
    assert ceiling["params"]["price"] <= old_price
    assert f"on day {old_day}, the last day before the drought" in ceiling["what"]
    assert sum("course calendar already has" in c for c in lesson["conflicts"]) == 2

    out = await _ipost(town3, "lessons", {"lesson_id": "shortage_today"})
    assert [e["kind"] for e in out["executed"]] == ["price_ceiling"]
    assert [s["kind"] for s in out["skipped"]] == ["supply_shock"]
    assert sorted(r["kind"] for r in out["replaced"]) == ["price_ceiling", "repeal_ceiling"]
    cap = out["executed"][0]["params"]["price"]

    async def droughts(db, world):
        rows = (await db.scalars(select(Intervention).where(
            Intervention.world_id == world.id, Intervention.kind == "supply_shock"))).all()
        return len(rows)
    assert await _edit(town3, droughts) == 1, "one drought, not two"

    await _town_day(town3, 0.35)
    await _ipost(town3, "close-day")

    async def after(db, world):
        snap = await db.scalar(select(PriceSnapshot).where(
            PriceSnapshot.world_id == world.id, PriceSnapshot.good_id == "bread",
            PriceSnapshot.world_day == day))
        cards = (await db.scalars(select(DetectedMoment).where(
            DetectedMoment.world_id == world.id, DetectedMoment.world_day == day,
            DetectedMoment.kind == "shortage"))).all()
        return dict(world.market_rules["ceilings"]), snap.unfilled_demand, len(cards)
    ceilings, unfilled, cards = await _edit(town3, after)
    assert ceilings == {"bread": cap}, "tonight's scripted decree did not overwrite it"
    assert unfilled >= 3 and cards == 1


# =====================================================================================
# Stopping a lesson
# =====================================================================================

async def test_a_running_lesson_can_be_stopped_and_lifts_at_tonights_close(game):
    await _days(game, 2)

    async def prices(db, world):
        await _snap(db, world, "garments", world.world_day - 1, 150, volume=5)
    await _edit(game, prices)
    day = (await _iget(game, "lessons"))["day"]
    await _ipost(game, "lessons", {"lesson_id": "tax_wedge"})
    view = next(l for l in (await _iget(game, "lessons"))["lessons"] if l["id"] == "tax_wedge")
    assert view["running"] and view["can_stop"]
    assert "the levy on garments is lifted" in view["stop"]
    assert "its 1 remaining step is cancelled" in view["stop"]
    assert "tonight's close" in view["stop"]

    out = await _ipost(game, "lessons/stop", {"lesson_id": "tax_wedge"})
    assert out["cancelled"] == 1 and out["lifts"] == ["the levy on garments is lifted"]

    async def state(db, world):
        beats = (await db.scalars(select(ScheduledEvent).where(
            ScheduledEvent.world_id == world.id, ScheduledEvent.kind == "tax",
            ~ScheduledEvent.executed))).all()
        return dict((world.market_rules or {}).get("taxes") or {}), [
            (b.world_day, b.params.get("per_unit")) for b in beats]
    taxes, beats = await _edit(game, state)
    assert taxes.get("garments"), "today finishes under the levy the class has seen all day"
    assert beats == [(day, 0)], "one lift, dated today, in place of the lesson's own"

    view = next(l for l in (await _iget(game, "lessons"))["lessons"] if l["id"] == "tax_wedge")
    assert not view["running"] and not view["can_stop"] and not view["available"]
    assert "stopped today" in view["unavailable_reason"]
    # Stopping twice is refused in a sentence.
    again = await _ipost(game, "lessons/stop", {"lesson_id": "tax_wedge"}, expect=400)
    assert "not running" in again["detail"]

    await _ipost(game, "close-day")
    taxes, beats = await _edit(game, state)
    assert taxes == {} and beats == []
    view = next(l for l in (await _iget(game, "lessons"))["lessons"] if l["id"] == "tax_wedge")
    assert view["available"], "and it can be launched again the next day"
    # A student cannot stop a lesson.
    r = await game["client"].post(
        f"/worlds/{game['world_id']}/instructor/lessons/stop",
        headers=hdr(game["students"][0]["token"]), json={"lesson_id": "tax_wedge"})
    assert r.status_code == 403


async def test_stopping_the_drought_lesson_ends_the_drought_with_today(town3):
    day = (await _iget(town3, "lessons"))["day"]
    await _ipost(town3, "lessons", {"lesson_id": "shortage_today"})
    out = await _ipost(town3, "lessons/stop", {"lesson_id": "shortage_today"})
    assert "the ceiling on bread is repealed" in out["summary"]
    assert "the drought ends with today" in out["summary"]
    wid, student = town3["world_id"], hdr(town3["students"][0]["token"])
    conds = (await town3["client"].get(f"/worlds/{wid}/state", headers=student)).json()
    kinds = {c["kind"]: c for c in conds["world"]["conditions"]}
    assert kinds["drought"]["until_day"] == day and "ceiling" in kinds
    await _ipost(town3, "close-day")
    conds = (await town3["client"].get(f"/worlds/{wid}/state", headers=student)).json()
    assert not {c["kind"] for c in conds["world"]["conditions"]} & {"drought", "ceiling"}

    async def state(db, world):
        rows = (await db.scalars(select(ScheduledEvent).where(
            ScheduledEvent.world_id == world.id, ~ScheduledEvent.executed,
            ScheduledEvent.world_day <= day + 3,
            ScheduledEvent.kind.in_(("repeal_ceiling", "price_ceiling"))))).all()
        return (world.market_rules or {}).get("yields"), len(rows)
    yields, pending = await _edit(town3, state)
    assert not yields and pending == 0, "the lesson's own repeal is gone"


# =====================================================================================
# Call It: a news question is asked against the price BEFORE the news
# =====================================================================================

def _gf(gid, by_day: dict, volume: int = 9, vols: dict | None = None) -> forecast_svc.GoodFacts:
    days = sorted(by_day)
    series = [by_day[d] for d in days][-7:]
    gf = forecast_svc.GoodFacts(gid, T.GOODS[gid].name, close=series[-1], volume=volume,
                                series=series, by_day=dict(by_day),
                                vol_by_day=dict(vols or {d: volume for d in days}))
    gf.recent_move = True
    gf.moves = 3
    if len(series) >= 2 and series[-2]:
        gf.move = (series[-1] - series[-2]) / series[-2]
    return gf


def _facts(day: int, goods: dict, **kw) -> forecast_svc.Facts:
    base = dict(day=day, week=3, goods=goods, total_volume=40, conditions=[], teaser=None,
                ended=[], repealed=[], auction_recent=False, titles=[], smog=0,
                fish_stock=300, fish_cap=480, quota=None, ceilings={}, smog_levy=None)
    base.update(kw)
    return forecast_svc.Facts(**base)


def _spec(facts, key: str):
    import random

    tpl = forecast_svc.BY_KEY[key]
    params = tpl.trigger(facts, random.Random(1))
    return None if params is None else forecast_svc.build_spec(facts, tpl, params,
                                                               random.Random(1))


def _sound(spec) -> set[str]:
    return {k["supports"] for k in spec["key"].values() if k["score"] >= 80}


def test_a_drought_question_is_asked_against_the_price_before_the_drought():
    """The playtest: the drought sent bread from 173 to 245 on its first day.
    Asked the next morning against "245 yesterday", the answer was "about the
    same" and one student in eight was right, all for reasoning correctly.
    Against the price before the drought, the same day is plainly "higher"."""
    drought = {"kind": "drought", "goods": ["grain"], "since_day": 16, "until_day": 25,
               "before_day": 16, "title": "Drought"}
    bread = _gf("bread", {13: 202, 14: 237, 15: 173, 16: 173, 17: 245})
    grain = _gf("grain", {13: 7, 14: 6, 15: 5, 16: 6, 17: 9})
    facts = _facts(18, {"bread": bread, "grain": grain}, conditions=[drought],
                   touched={"grain", "flour", "bread"})
    spec = _spec(facts, "drought_downstream")
    assert spec["good_id"] == "bread"
    assert spec["base"] == 173 and spec["base_day"] == 16
    assert "settled at 173 on day 16, before the drought began" in spec["prompt"]
    assert "yesterday" not in spec["prompt"]
    assert spec["context"]["base_label"] == "Day 16, before the drought began"
    # Today's 244 (flat on yesterday's 245) is "higher", and that is what the
    # sound reason on the card argues for.
    assert forecast_svc.option_for(244, spec["up_at"], spec["down_at"]) == "up"
    assert _sound(spec) == {"up"}
    # The words printed with the outcome name the same day.
    line = forecast_svc._actual_line(spec, 244)
    assert "it was 173 on day 16, before the drought began" in line and "yesterday" not in line

    # On the first morning the price before the news IS yesterday's.
    first = _facts(17, {"bread": _gf("bread", {14: 237, 15: 173, 16: 173}), "grain": grain},
                   conditions=[drought], touched={"grain", "flour", "bread"})
    spec = _spec(first, "drought_downstream")
    assert spec["base"] == 173 and "yesterday, before the drought began" in spec["prompt"]


def test_grain_is_not_asked_about_on_the_first_day_of_a_drought():
    """Merchants sell their own grain into the town's bids, which only rise
    once the caravans stop filling them: grain's day price sat at 5 on the
    drought's first day and was 13 the day after. The first morning asks about
    bread or flour (which move that day); grain waits a day."""
    drought = {"kind": "drought", "goods": ["grain"], "since_day": 16, "until_day": 25,
               "before_day": 16}
    grain = _gf("grain", {14: 5, 15: 4, 16: 5})
    bread = _gf("bread", {14: 223, 15: 164, 16: 154})
    day17 = _facts(17, {"grain": grain, "bread": bread}, conditions=[drought])
    assert _spec(day17, "drought_grain") is None
    assert _spec(day17, "drought_downstream")["good_id"] == "bread"
    grain18 = _gf("grain", {15: 4, 16: 5, 17: 5})
    spec = _spec(_facts(18, {"grain": grain18, "bread": bread}, conditions=[drought]),
                 "drought_grain")
    assert spec["base"] == 5 and spec["base_day"] == 16
    assert forecast_svc.option_for(13, spec["up_at"], spec["down_at"]) == "up"


def test_news_that_ended_is_asked_against_its_last_day():
    ended = [{"kind": "demand_shock", "hot": True, "scarce": False, "goods": ["bread"],
              "downstream": [], "copy": "The Lantern Festival begins!", "last_day": 14}]
    bread = _gf("bread", {12: 164, 13: 202, 14: 237, 15: 173})
    spec = _spec(_facts(16, {"bread": bread}, ended=ended, touched={"bread"}), "lanterns_out")
    assert spec["base"] == 237 and "on day 14, the festival's last day" in spec["prompt"]
    assert forecast_svc.option_for(173, spec["up_at"], spec["down_at"]) == "down"
    assert _sound(spec) == {"down"}

    # The rains are back: a question of its own, with supply shifting back.
    over = [{"kind": "supply_shock", "hot": False, "scarce": True, "goods": ["grain"],
             "downstream": ["flour", "bread"], "copy": "Drought!", "last_day": 25}]
    grain = _gf("grain", {23: 14, 24: 13, 25: 14})
    spec = _spec(_facts(26, {"grain": grain}, ended=over, touched={"grain"}), "drought_over")
    assert spec is not None and spec["kicker"] == "The rains are back"
    assert "settled at 14 yesterday, the drought's last day" in spec["prompt"]
    assert _sound(spec) == {"down"}
    assert "Nothing else is in the news" not in spec["prompt"]


def test_a_quiet_question_never_claims_no_news_about_a_good_the_news_touches():
    """Grain jumped 20% in the middle of a drought and the question said
    "Nothing else is in the news"."""
    drought = {"kind": "drought", "goods": ["grain"], "since_day": 16, "until_day": 25,
               "before_day": 16}
    grain = _gf("grain", {20: 12, 21: 11, 22: 15})
    wool = _gf("wool", {20: 10, 21: 10, 22: 15})
    facts = _facts(23, {"grain": grain, "wool": wool}, conditions=[drought],
                   touched={"grain", "flour", "bread"})
    jump = _spec(facts, "quiet_jump")
    assert jump["good_id"] == "wool", "the jump with no news behind it, not the drought's"
    assert "nothing in the news explains it" in jump["prompt"]
    only = _facts(23, {"grain": grain}, conditions=[drought], touched={"grain", "flour", "bread"})
    assert _spec(only, "quiet_jump") is None and _spec(only, "quiet_close") is None
    for key in ("quiet_jump", "quiet_slide", "quiet_close"):
        prompt = forecast_svc.BY_KEY[key].prompt
        assert "Nothing else is in the news" not in prompt and "No news today" not in prompt


def test_after_a_jump_with_no_news_the_sound_reasoning_is_a_pull_back():
    """A wrong claim was marked right: "with no news the new price mostly
    holds" scored 100 after an unexplained jump. With nothing having shifted
    supply or demand, a price above where they meet draws a surplus that
    pulls it back; that is the intro-micro answer, and it scores 100 now."""
    for key, back in (("quiet_jump", "down"), ("quiet_slide", "up")):
        reasons = forecast_svc.BY_KEY[key].reasons
        top = max(reasons, key=lambda r: r[1])
        assert top[0] == back and top[1] == 100, key
        holds = next(r for r in reasons if "mostly holds" in r[2])
        assert holds[0] == "same" and holds[1] == 60, key
        momentum = [r for r in reasons if "because it is" in r[2]]
        assert momentum and momentum[0][1] == 0


def test_about_the_same_means_about_the_same_on_a_news_question():
    # 172 -> 188 (9%) was "about the same"; a 9% fall was too.
    up_at, down_at = forecast_svc.thresholds("close", 0.12, 172, [170, 174, 172, 168, 172])
    assert forecast_svc.option_for(188, up_at, down_at) == "up"
    assert forecast_svc.option_for(157, up_at, down_at) == "down"
    assert forecast_svc.option_for(176, up_at, down_at) == "same"
    # The shock's own spike does not widen the band (the median swing is used).
    up_at, down_at = forecast_svc.thresholds("close", 0.12, 249, [174, 178, 174, 263, 249])
    assert up_at - 249 <= round(249 * 0.10)
    # A quiet band is never a third of the price wide.
    up_at, down_at = forecast_svc.thresholds("close", 0.12, 68, [40, 75, 50, 68, 90], quiet=True)
    assert up_at - 68 <= 9


async def test_the_resolved_view_carries_each_reasons_key_but_todays_does_not(game):
    await _days(game)
    wid, student = game["world_id"], hdr(game["students"][0]["token"])
    today = (await game["client"].get(f"/worlds/{wid}/forecast", headers=student)).json()
    assert today["today"] is not None
    assert all(set(r) == {"id", "text"} for r in today["today"]["reasons"]), \
        "an open question never shows which reason is sound"
    chip = today["today"]["reasons"][0]["id"]
    r = await game["client"].post(f"/worlds/{wid}/forecast", headers=student,
                                  json={"pick": "same", "confidence": 1, "reason": chip})
    assert r.status_code == 200, r.text
    await _ipost(game, "close-day")
    out = (await game["client"].get(f"/worlds/{wid}/forecast", headers=student)).json()
    if out["yesterday"] is not None:           # a quiet world can void a price question
        for reason in out["yesterday"]["reasons"]:
            assert reason["supports"] in ("up", "same", "down")
            assert 0 <= reason["score"] <= 100 and reason["sound"] == (reason["score"] >= 80)


# =====================================================================================
# The Monday Brief: no repeated hook, no wrong lesson
# =====================================================================================

def test_each_price_signal_says_what_is_specific_to_it():
    from app.services.detectors import move_story

    drought = [{"kind": "drought", "goods": ["grain"]}]
    grain = move_story("grain", True, 9, 19.0, drought)
    bread = move_story("bread", True, 6, 6.2, drought)
    wool = move_story("wool", True, 14, 9.0, [])
    thin = move_story("medicine", False, 1, 0.4, [])
    assert len({grain, bread, wool, thin}) == 4, "no two signals share a line"
    assert "during the drought" in grain
    assert "price up and quantity down is what a fall in supply looks like" in grain
    assert "bread is made from grain" in bread and "hardly moved" in bread
    assert "nothing in the news to explain it" in wool
    assert "price up and quantity up is what a rise in demand looks like" in wool
    assert "Too few units" in thin
    # The diagnosis is the textbook one in all four corners.
    assert "fall in demand" in move_story("wool", False, 4, 9.0, [])
    assert "rise in supply" in move_story("wool", False, 14, 9.0, [])
    for line in (grain, bread, wool, thin):
        assert "Worth asking the class whether supply shifted or demand did" not in line


def test_a_flat_day_inside_a_big_week_is_never_read_as_nothing_happened():
    """The brief's hook said "four answers of no change... our instinct to
    expect drama every time news breaks" in a week grain rose 200%."""
    from app.pedagogy import playbook as pb

    charts = {"grain": [{"day": d, "close": c, "volume": 9, "unfilled": 0}
                        for d, c in ((15, 4), (16, 6), (17, 5), (18, 13), (19, 12))]}
    forecasts = [{"day": 17, "template": "drought_grain", "kicker": "The drought",
                  "good": "grain", "metric": "close", "calls": 8, "right": 0,
                  "base_when": "yesterday, before the drought began", "misconception": None,
                  "outcome": {"option": "same", "label": "About the same", "base": 6,
                              "actual": 5}}]
    pb._note_week_moves(forecasts, charts)
    f = forecasts[0]
    assert f["week_move"] == {"from": 4, "from_day": 15, "to": 13, "to_day": 18,
                              "pct": (13 - 4) / 4}
    assert "rose 225%" in f["week_note"] and "from 4 on day 15 to 13 on day 18" in f["week_note"]
    assert "not that the news did nothing" in f["week_note"]
    q = pb._forecast_questions(forecasts)[0]
    assert "Why did the move take days to arrive" in q
    assert "what did the market do instead" not in q
    # The polish is told the same thing in so many words.
    assert "must never conclude that news does not move prices" in pb.POLISH_SYSTEM
    assert "Do not repeat a sentence" in pb.POLISH_SYSTEM
    # A week that really was flat gets no such note.
    flat = [dict(forecasts[0], week_move=None, week_note=None)]
    flat[0].pop("week_move"), flat[0].pop("week_note")
    pb._note_week_moves(flat, {"grain": [{"day": 15, "close": 6}, {"day": 16, "close": 7}]})
    assert "week_note" not in flat[0]


def test_an_anchored_question_is_reported_with_its_day():
    from app.pedagogy import playbook as pb

    f = {"metric": "close", "base_when": "on day 16, before the drought began",
         "outcome": {"label": "Higher", "option": "up", "base": 173, "actual": 244}}
    assert pb._outcome_phrase(f) == ("the answer was “Higher” (day price 173 on day 16, "
                                     "before the drought began → 244 coppers)")
    f["base_when"] = "yesterday"
    assert pb._outcome_phrase(f) == "the answer was “Higher” (day price 173 → 244 coppers)"
    assert "last trade of the day" not in pb.DAY_PRICE_NOTE


# =====================================================================================
# The instructor's numbers: Gini, check-ins, one mastery figure, the recommended good
# =====================================================================================

async def test_the_gini_coefficient_is_between_zero_and_one(game):
    """The dashboard printed "wealth inequality (Gini) 2079"."""
    from app.models import WorldDayStat

    async def seed(db, world):
        db.add(WorldDayStat(world_id=world.id, world_day=1, gini_bp=2079, total_volume=5,
                            active_players=3, smog=0, fish_stock=300))
        db.add(WorldDayStat(world_id=world.id, world_day=2, gini_bp=10000, total_volume=5,
                            active_players=3, smog=0, fish_stock=300))
    await _edit(game, seed)
    vitals = (await _iget(game, "dashboard"))["vitals"]
    assert [v["gini"] for v in vitals] == [0.21, 1.0]
    assert all(0.0 <= v["gini"] <= 1.0 for v in vitals)


async def test_check_ins_find_the_student_who_turns_up_every_other_day(game):
    """Diego played 13 of 26 days and had the lowest grade in the class, and
    was on no check-in list, because he had always been seen "recently"."""
    from app.models import MasteryEstimate, Player, PlayerDayStat

    extra = []
    for i in range(2):                      # five students: a median means something
        s = await register(game["client"], name=f"Student {i + 3}")
        extra.append({**s, **(await join(game["client"], s["token"], game["world"]["join_code"]))})
    every_other, *steady = game["students"] + extra

    async def seed(db, world):
        world.world_day = 26
        world.current_week = 4
        for s in [every_other, *steady]:
            player = await db.get(Player, _pid(s))
            player.last_active_day = 26          # everyone was seen today
            for day in range(1, 27):
                played = day % 2 == 0 if s is every_other else True
                db.add(PlayerDayStat(world_id=world.id, player_id=player.id, world_day=day,
                                     coins=0, net_worth=0, participation=8 if played else 0))
            for lo in ("ch3-equilibrium", "ch3-shift-vs-movement", "ch3-price-ceiling"):
                db.add(MasteryEstimate(world_id=world.id, player_id=player.id, lo_id=lo,
                                       score=640 if s is every_other else 700, attempts=4))
    await _edit(game, seed)

    feed = await _iget(game, "feed")
    rows = {r["player_id"]: r for r in feed["check_in"]}
    assert set(rows) == {every_other["player_id"]}, "the steady students are left alone"
    row = rows[every_other["player_id"]]
    assert any(r.startswith("played 13 of 26 days and answered 0 Shop Rush questions")
               for r in row["reasons"]), row["reasons"]
    assert any(r.startswith("grade ") and "class median" in r for r in row["reasons"])
    assert row["days_active"] == 13 and row["days_open"] == 26
    assert "13 of the 26 days" in row["nudge"]["body"]
    # The same person leads the "This week" card and the Monday Brief.
    week = await _iget(game, "this-week")
    item = next(i for i in week["items"] if i["key"] == "check_in")
    assert [s["player_id"] for s in item["students"]] == [every_other["player_id"]]
    brief = (await _iget(game, "digest/preview", params={"week": 3}))
    assert "played 13 of 26 days" in (brief.get("markdown") or brief.get("text") or str(brief))


async def test_the_two_mastery_figures_are_each_named(game):
    """The heatmap row said 65 and the gradebook 58 for the same student: one
    skips blank objectives, the other counts them 0. Both are sent, each
    under its own name, and the heatmap's graded figure IS the gradebook's."""
    from app.models import MasteryEstimate

    a = game["students"][0]

    async def seed(db, world):
        world.current_week = 3
        for lo, score in (("ch3-equilibrium", 800), ("ch3-shift-vs-movement", 600)):
            db.add(MasteryEstimate(world_id=world.id, player_id=_pid(a), lo_id=lo,
                                   score=score, attempts=3))
    await _edit(game, seed)
    heat = await _iget(game, "heatmap")
    row = next(s for s in heat["students"] if s["player_id"] == a["player_id"])
    book = next(r for r in await _iget(game, "gradebook") if r["player_id"] == a["player_id"])
    assert row["avg"] == 70 and row["assessed"] == 2
    assert row["graded"] == round(book["mastery"] * 100) < row["avg"]
    assert heat["objectives"] == book["los_total"] and heat["class_graded"] is not None


async def test_this_week_recommends_the_lesson_on_a_good_that_is_clear(game):
    """The card said "run the tax lesson on garments sellers" while a demand
    shock was on garments, and the preview it linked to then flagged garments."""
    async def shock(db, world):
        world.current_week = 4
        await int_svc.execute(db, world, "demand_shock",
                              {"goods": ["garments"], "price_mult": 0.8, "qty_mult": 0.6,
                               "days": 3})
    await _edit(game, shock)
    item = next(i for i in (await _iget(game, "this-week"))["items"] if i["key"] == "lesson")
    assert item["lesson_id"] == "tax_wedge"
    assert item["good"] and item["good"] != "garments"
    name = T.GOODS[item["good"]].name.lower()
    assert item["title"].endswith(f"on {name}")
    assert f"on {name} sellers" in item["detail"], "the summary is written for the clear good"
    assert f"On {name} this week, not garments" in item["detail"]
    assert "a demand shock on garments is still in force" in item["detail"]
    assert "garments sellers" not in item["detail"]
    # What it links to is clean.
    view = next(x for x in (await _iget(game, f"lessons?swap=tax_wedge:{item['good']}"))["lessons"]
                if x["id"] == "tax_wedge")
    assert view["good"] == item["good"] and view["confounds"] == [] and view["available"]


async def test_the_brief_says_the_gradebook_exports_and_claims_no_import(game):
    brief = await _iget(game, "digest/preview")
    text = str(brief)
    assert "exports as a CSV for your LMS gradebook" in text
    assert "imports directly" not in text and "most LMS" not in text


# =====================================================================================
# Pip can see the board, knows how long the news has run, and names the concept
# =====================================================================================

async def test_pip_sees_the_live_board_and_how_long_the_news_has_run(game, monkeypatch):
    """Pip said "I can't see the garments board from here" while the student's
    forecast screen showed garments at 168, and called a quiet spell in its
    third day this morning's news."""
    from app.models import Player
    from app.pedagogy import tutor

    monkeypatch.setattr(tutor, "_client", lambda: None)
    a, b = game["students"][0], game["students"][1]
    await _days(game, 4)

    async def seed(db, world):
        world.current_week = 4
        day = world.world_day
        await _snap(db, world, "garments", day - 1, 180, volume=6)
        db.add(_trade(world, a, b, "garments", 168, 4, day, 11))
        await db.flush()
        await int_svc.execute(db, world, "demand_shock", {
            "goods": ["tools", "garments"], "price_mult": 0.7, "qty_mult": 0.6, "days": 5},
            headline="A quiet spell falls over the market.")
        # ...which began two days ago.
        iv = await db.scalar(select(Intervention).where(
            Intervention.world_id == world.id, Intervention.kind == "demand_shock"))
        iv.world_day = day - 2
        await db.flush()
        player = await db.get(Player, _pid(a))
        snap = await tutor.student_snapshot(db, world, player)
        live = (await prices_svc.quotes(db, world, player=player))["garments"]
        return day, snap, tutor.snapshot_text(snap), live
    day, snap, text, live = await _edit(game, seed)

    # The board is the one the screens print (services/prices.quotes), in the
    # two live numbers only (the trust round): no "going", no "Market price".
    g = snap["market"]["garments"]
    assert "going" not in g
    assert (g["pays"], g["asks"]) == (live["market_pays"], live["market_asks"])
    assert snap["market"]["garments"]["yesterday"] == 180
    assert snap["market"]["garments"]["today"] == 168
    words = ((f"the Market pays {live['market_pays']}" if live["market_pays"]
              else "no buyer is waiting in the Market") + ", "
             + (f"stalls sell at {live['market_asks']}" if live["market_asks"]
                else "no stall is selling"))
    assert f"garments: {words}" in text and "yesterday's day price 180" in text
    assert "garments going" not in text
    assert "you CAN see the board" in text
    # The news carries its age.
    news = next(n for n in snap["news"] if n["kind"] == "slump")
    assert news["since_day"] == day - 2
    assert f"since day {day - 2}, 3 days running" in text and f"through day {day + 2}" in text


def test_pip_names_the_revenue_test_when_the_students_own_numbers_show_it():
    """Wool at 11 x 5 = 55 against 8 x 7 = 56 on two different days: Pip gives the
    till's numbers and says two days are two crowds, never "unit elastic"."""
    from app.pedagogy import tutor

    def day(d, tag, units):
        return {"day": d, "coins": tag * units, "units": units,
                "goods": [{"good": "wool", "tags": [tag], "units": units,
                           "coins": tag * units, "rush_units": units, "night_units": 0,
                           "rush_coins": tag * units, "night_coins": 0}]}

    unit = tutor.revenue_tests([day(22, 11, 5), day(23, 8, 7)])
    assert [(t["good"], t["verdict"]) for t in unit] == [("wool", "unit elastic")]
    assert unit[0]["high"]["coins"] == 55 and unit[0]["low"]["coins"] == 56
    # The other two corners of the total revenue test, the right way round.
    assert tutor.revenue_tests([day(22, 11, 6), day(23, 8, 7)])[0]["verdict"] == "inelastic"
    assert tutor.revenue_tests([day(22, 11, 3), day(23, 8, 7)])[0]["verdict"] == "elastic"
    # One tag on every day, or a day sold at two tags: nothing to compare.
    assert tutor.revenue_tests([day(22, 8, 5), day(23, 8, 7)]) == []
    mixed = day(22, 11, 5)
    mixed["goods"][0]["tags"] = [9, 11]
    assert tutor.revenue_tests([mixed, day(23, 11, 4)]) == []

    snap = {"name": "Maya T.", "week": 5, "day": 24, "coins": 100, "effort": 10,
            "effort_cap": 40, "renown": 300, "rank": {"name": "Shopkeeper"}, "holdings": {},
            "shop_days": [day(22, 11, 5), day(23, 8, 7)], "revenue_tests": unit}
    text = tutor.snapshot_text(snap)
    assert "wool: 5 at 11 = 55 (day 22) against 7 at 8 = 56 (day 23)" in text
    # The trust round: two days are two crowds. Pip is told the till is not a
    # demand reading and where a clean one is (the rush card, the practice bell).
    assert "unit elastic demand over that range" not in text and "NAME the concept" not in text
    assert "not a clean comparison" in text and "practice bell" in text
    reply = tutor.canned_reply("Is my wool elastic? I tried two tags.", snap)
    assert "55 coppers" in reply and "56" in reply
    assert "not a clean comparison" in reply and "elastic demand" not in reply
    assert "rush card" in reply and "practice bell" in reply


def test_pip_and_the_ledger_name_the_same_weakest_seal():
    """Pip named one "weakest seal" and the Roost another. One rule now: this
    week's thinnest (an unpressed seal is thinnest of all) unless all of this
    week's stand at 85 or more, else the thinnest so far."""
    from app.pedagogy import tutor
    from app.pedagogy.bank import LEARNING_OBJECTIVES

    week = 3
    now = sorted(lo.id for lo in LEARNING_OBJECTIVES.values() if lo.week == week)
    old = sorted(lo.id for lo in LEARNING_OBJECTIVES.values() if lo.week < week)
    assert len(now) >= 2 and old

    # The lowest number overall is an old seal, but this week has thin ones.
    est = {old[0]: (200, 4), **{lo: (700, 3) for lo in now}}
    est[now[1]] = (550, 3)
    first = tutor.weakest_seals(est, week)[0]
    assert first["lo_id"] == now[1] and first["pct"] == 55
    # An unpressed seal this week comes before any pressed one.
    est.pop(now[0])
    first = tutor.weakest_seals(est, week)[0]
    assert first["lo_id"] == now[0] and first["unseen"] and first["pct"] is None
    # This week all at 85 or more: the thinnest of everything taught.
    est = {old[0]: (200, 4), **{lo: (900, 5) for lo in now},
           **{lo: (800, 3) for lo in old[1:]}}
    seals = tutor.weakest_seals(est, week)
    assert seals[0]["lo_id"] == old[0] and len(seals) <= 3
    text = tutor.snapshot_text({"name": "Maya T.", "week": week, "day": 15, "coins": 1,
                                "effort": 1, "effort_cap": 40, "renown": 0,
                                "rank": {"name": "Peddler"}, "holdings": {}, "weak": seals})
    assert f"Their weakest seal (always name THIS one" in text
    assert LEARNING_OBJECTIVES[old[0]].short in text
