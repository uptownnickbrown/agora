"""The final fix round (pedagogy, Crier, roster, forecast, instructor views).

Each test names the finding it pins: the keyword fallback grader never moves
mastery (extra-server 1), the Crier's polish costs at most two model calls per
edition (review 3), and the rest below.
"""
from __future__ import annotations

import asyncio
import types
import uuid

import pytest
from sqlalchemy import func, select

from app.models import CheckAttempt, MasteryEstimate, World
from app.pedagogy import tutor as tutor_svc
from app.pedagogy.bank import QUESTIONS
from app.services import crier as crier_svc
from tests.conftest import hdr
from tests.fakes import install_grader
from tests.test_crier_v2 import _Client, _close
from tests.test_crier_v2 import _post as _crier_post

pytestmark = pytest.mark.anyio


async def _with_db(game, fn):
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            return await fn(db, world)


async def _set_week(game, week: int):
    async def go(db, world):
        world.current_week = week
    await _with_db(game, go)


async def _ledger(game, i=0) -> tuple[int, int, list]:
    """(attempt rows, mastery attempts, mastery estimates) for student i."""
    pid = uuid.UUID(game["students"][i]["player_id"])

    async def go(db, world):
        rows = await db.scalar(select(func.count()).select_from(CheckAttempt).where(
            CheckAttempt.player_id == pid))
        est = (await db.execute(select(MasteryEstimate.lo_id, MasteryEstimate.attempts,
                                       MasteryEstimate.score)
                                .where(MasteryEstimate.player_id == pid)
                                .order_by(MasteryEstimate.lo_id))).all()
        return rows, sum(a for _, a, _ in est), [tuple(r) for r in est]
    return await _with_db(game, go)


# -- extra-server 1: an answer no model graded never counts ---------------------------------

# Wrong answers from the labelled set that the keyword count scored 100 on.
WRONG_BUT_KEYWORD_RICH = [
    ("w4-shut-free", "Because tonight's sales need to cover the rent and the upkeep, and if the "
                     "bakery doesn't run those bills can't be paid."),
    ("w4-shut-free", "Running it covers the fixed costs already spent, like the oven, so that "
                     "money isn't lost."),
]


@pytest.mark.parametrize("qid,answer", WRONG_BUT_KEYWORD_RICH)
async def test_a_keyword_graded_answer_never_moves_mastery(game, qid, answer):
    await _set_week(game, 4)
    q = QUESTIONS[qid]
    # the keyword count would have passed it: that is the failure this pins
    score, _, by = await tutor_svc.grade_free_text_by(
        types.SimpleNamespace(id=uuid.uuid4(), world_day=1, config={}), q, answer)
    assert by == "keywords"
    before = await _ledger(game)
    alice = game["students"][0]
    r = await game["client"].post(f"/worlds/{game['world_id']}/tutor/check",
                                  headers=hdr(alice["token"]),
                                  json={"question_id": qid, "answer": answer})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["counted"] is False and out["not_counted_reason"] == "grader_away"
    assert out["correct"] is None and out["score"] is None and out["effort_gained"] == 0
    assert "not marked" in out["feedback"] and "—" not in out["feedback"]
    assert await _ledger(game) == before          # no attempt row, no mastery change either way
    # the instructor's heatmap shows no pass for it
    r = await game["client"].get(f"/worlds/{game['world_id']}/tutor/mastery",
                                 headers=hdr(alice["token"]))
    row = next(m for m in r.json() if m["lo_id"] == q.los[0])
    assert not row["attempts"]


async def test_a_right_answer_is_not_marked_down_by_keywords_either(game):
    """No mastery change EITHER way: a keyword miss is as much a guess as a hit."""
    await _set_week(game, 4)
    before = await _ledger(game)
    alice = game["students"][0]
    r = await game["client"].post(
        f"/worlds/{game['world_id']}/tutor/check", headers=hdr(alice["token"]),
        json={"question_id": "w4-shut-free", "answer": "zzz nothing the rubric names"})
    assert r.json()["counted"] is False and await _ledger(game) == before


async def test_a_model_graded_answer_still_counts(game, monkeypatch):
    await _set_week(game, 4)
    install_grader(monkeypatch, "20|Rent is owed whether the ovens run or not.")
    before = await _ledger(game)
    alice = game["students"][0]
    r = await game["client"].post(
        f"/worlds/{game['world_id']}/tutor/check", headers=hdr(alice["token"]),
        json={"question_id": "w4-shut-free", "answer": WRONG_BUT_KEYWORD_RICH[0][1]})
    out = r.json()
    assert out["counted"] is True and out["graded_by"] == "model"
    assert out["correct"] is False and out["score"] == 20
    after = await _ledger(game)
    assert after[0] == before[0] + 1 and after[1] > before[1]


async def test_no_written_letter_is_dealt_while_nobody_can_mark_it(game, monkeypatch):
    """Keyless (or the budget spent): the daily letter and practice deal
    multiple choice, so a student is never handed a question that cannot count."""
    assert tutor_svc.grader_ready(types.SimpleNamespace(id=uuid.uuid4(), config={})) is False
    for week in (2, 4, 7):
        await _set_week(game, week)
        for i in range(3):
            tok = game["students"][i]["token"]
            r = await game["client"].get(f"/worlds/{game['world_id']}/tutor/check", headers=hdr(tok))
            assert r.status_code == 200
            if r.json():
                assert r.json()["kind"] == "mcq", r.json()["question_id"]
    r = await game["client"].get(f"/worlds/{game['world_id']}/tutor/check?lo=ch7-breakeven-shutdown",
                                 headers=hdr(game["students"][0]["token"]))
    assert r.json()["kind"] == "mcq"


# -- review 3: the Crier's polish cannot be replayed into the class's model budget ---------

async def test_replaying_open_costs_at_most_two_model_calls(game, monkeypatch):
    alice = game["students"][0]
    day = (await _close(game))["world_day"]
    client = _Client("not json")                      # a reply the checker rejects
    monkeypatch.setattr(crier_svc, "_llm_client", lambda: client)
    for _ in range(20):
        await _crier_post(game, alice, f"crier/editions/{day}/open")
    assert client.calls <= crier_svc.POLISH_MAX_TRIES == 2
    ed = await _crier_post(game, alice, f"crier/editions/{day}/open")
    assert ed["polished"] is False and ed["lead"]["headline"] == ed["lead"]["template"]["headline"]


async def test_concurrent_opens_make_one_model_call_at_a_time(game, monkeypatch):
    alice = game["students"][0]
    day = (await _close(game))["world_day"]
    calls = {"n": 0}

    async def slow(**kw):
        calls["n"] += 1
        await asyncio.sleep(0.05)
        return types.SimpleNamespace(
            content=[types.SimpleNamespace(type="text", text="junk")], stop_reason="end_turn",
            usage=types.SimpleNamespace(input_tokens=1000, output_tokens=40))

    monkeypatch.setattr(crier_svc, "_llm_client",
                        lambda: types.SimpleNamespace(messages=types.SimpleNamespace(create=slow)))
    await asyncio.gather(*[_crier_post(game, alice, f"crier/editions/{day}/open")
                           for _ in range(20)])
    for _ in range(5):
        await _crier_post(game, alice, f"crier/editions/{day}/open")
    assert calls["n"] <= 2


# -- review 2: a listed email opens the roster only once its owner has proved it -------------

async def _link_session(client, email: str) -> str:
    link = (await client.post("/auth/magic/request", json={"email": email})).json()
    r = await client.post("/auth/magic/redeem", json={"token": link["dev_token"]})
    assert r.status_code == 200, r.text
    return r.json()["token"]


async def test_registering_as_a_listed_classmate_does_not_open_the_roster(client):
    from tests.conftest import make_world, register

    prof = await register(client, name="Prof")
    w = await make_world(client, prof["token"])
    victim = "real.student@college.edu"
    r = await client.post(f"/worlds/{w['world_id']}/instructor/roster", headers=hdr(prof["token"]),
                          json={"mode": "emails", "add_emails": victim})
    assert r.status_code == 200, r.text
    # the squatter registers AS the classmate, with a password of their own
    r = await client.post("/auth/register", json={"email": victim, "display_name": "Real Student",
                                                  "password": "hunter2hunter2"})
    squat_token = r.json()["token"]
    r = await client.post("/join", headers=hdr(squat_token), json={"join_code": w["join_code"]})
    assert r.status_code == 400 and "link we email you" in r.json()["detail"]
    r = await client.post("/auth/login", json={"email": victim, "password": "hunter2hunter2"})
    r = await client.post("/join", headers=hdr(r.json()["token"]), json={"join_code": w["join_code"]})
    assert r.status_code == 400

    # the real student signs in with the link mailed to the address: the
    # account is theirs from here, and the squatter is out of it
    real_token = await _link_session(client, victim)
    assert (await client.get("/auth/me", headers=hdr(squat_token))).status_code == 401
    r = await client.post("/auth/login", json={"email": victim, "password": "hunter2hunter2"})
    assert r.status_code == 400
    r = await client.post("/join", headers=hdr(real_token), json={"join_code": w["join_code"]})
    assert r.status_code == 200, r.text
    # a second link sign-in ends nothing: the first proof is the only reset
    again = await _link_session(client, victim)
    assert (await client.get("/auth/me", headers=hdr(real_token))).status_code == 200
    assert (await client.get("/auth/me", headers=hdr(again))).status_code == 200


async def test_an_open_class_and_an_unlisted_address_are_unchanged(client):
    from tests.conftest import join, make_world, register

    prof = await register(client, name="Prof")
    w = await make_world(client, prof["token"])
    anyone = await register(client, name="Walk In")          # roster open: the old join
    assert (await join(client, anyone["token"], w["join_code"]))["world_id"] == w["world_id"]
    await client.post(f"/worlds/{w['world_id']}/instructor/roster", headers=hdr(prof["token"]),
                      json={"mode": "emails", "add_emails": "listed@college.edu"})
    outsider = await register(client, email="someone@else.com", name="Outsider")
    r = await client.post("/join", headers=hdr(outsider["token"]), json={"join_code": w["join_code"]})
    assert r.status_code == 400 and "not on it" in r.json()["detail"]


# -- finding 3: the Monday Brief counts the day nothing was sold under the cap ---------------

async def test_the_brief_counts_every_capped_day_including_the_one_with_no_trades(game):
    from app.models import Intervention, PriceSnapshot
    from app.pedagogy import demo_artifacts

    async def seed(db, world):
        world.world_day = 23
        world.current_week = 4
        for kind, day, good in (("supply_shock", 16, "grain"), ("price_ceiling", 18, "bread"),
                                ("repeal_ceiling", 21, "bread")):
            db.add(Intervention(world_id=world.id, kind=kind, world_day=day,
                                params={"good": good}))
        for day, close in ((14, 10), (15, 10), (16, 10), (17, 16), (18, 17), (19, 17)):
            db.add(PriceSnapshot(world_id=world.id, good_id="grain", world_day=day,
                                 close=close, volume=20))
        #                 day  close volume unfilled   (day 20: no trades, the worst day)
        for day, close, vol, unf in ((15, 147, 12, 0), (16, 147, 12, 0), (17, 190, 9, 0),
                                     (18, 230, 7, 0), (19, 147, 6, 11), (20, None, 0, 18),
                                     (21, 147, 7, 13), (22, 210, 8, 0)):
            db.add(PriceSnapshot(world_id=world.id, good_id="bread", world_day=day,
                                 close=close, volume=vol, unfilled_demand=unf))
        await db.flush()
        f = await demo_artifacts.drought_facts(db, world)
        return f, demo_artifacts._week3(f, {})

    f, (story, happened, questions) = await _with_db(game, seed)
    assert (f["capped_days"], f["capped_volume"], f["capped_unfilled"]) == (3, 13, 42)
    assert (f["bare_day"], f["bare_unfilled"]) == (20, 18)
    text = " ".join(story)
    assert "Over the 3 capped days 13 loaves changed hands and demand for 42 more" in text
    assert "On day 20 not one loaf was sold" in text
    line = next(h for h in happened if "sold at the cap" in h)
    assert "Days 19 to 21" in line and "42 more unfilled" in line and "day 20: none sold" in line
    assert any("in 3 days and demand for 42 more" in q for q in questions)


# -- finding 4: the night a ceiling starts, the console never prints a price over it as legal --

async def test_the_night_of_a_decree_the_console_prints_the_ceiling_not_the_morning_price(game):
    from app.models import DbTrade, Intervention, PriceSnapshot
    from app.services import detectors

    students = [uuid.UUID(s["player_id"]) for s in game["students"]]

    async def seed(db, world):
        day = world.world_day
        world.market_rules = {**(world.market_rules or {}), "ceilings": {"bread": 147}}
        db.add(Intervention(world_id=world.id, kind="price_ceiling", world_day=day,
                            params={"good": "bread", "price": 147}))
        db.add(PriceSnapshot(world_id=world.id, good_id="bread", world_day=day - 1,
                             close=240, volume=5))
        db.add(PriceSnapshot(world_id=world.id, good_id="bread", world_day=day,
                             close=245, volume=3, unfilled_demand=6))
        db.add(DbTrade(world_id=world.id, good_id="bread", buyer_player_id=students[0],
                       seller_player_id=students[1], price=245, qty=3, world_day=day))
        await db.flush()
        cards = await detectors._liquidity_and_shortage(db, world)
        return day, [c for c in cards if c.kind == "shortage"]

    day, cards = await _with_db(game, seed)
    (card,) = cards
    assert "3 units sold at up to 245 coppers before the decree and none at the legal price since" \
        in card.summary
    assert "against 3 units sold by merchants" not in card.summary
    assert card.payload["sold_before_decree"] == 3 and card.payload["sold_at_ceiling"] == 0

    r = await game["client"].get(f"/worlds/{game['world_id']}/instructor/dashboard",
                                 headers=hdr(game["instructor"]["token"]))
    assert r.status_code == 200, r.text
    bread = r.json()["charts"]["bread"]
    tonight = next(p for p in bread if p["day"] == day)
    assert tonight["close"] == 245 and tonight["ceiling"] == 147 and tonight["before_decree"] is True
    assert all("before_decree" not in p for p in bread if p["day"] < day)   # yesterday was free


# -- finding 2: a news call is not settled on a price nobody traded at ----------------------

async def _news_call_on_a_day_with(game, *, volume: int, close: int):
    """Today's question becomes the garments quiet-spell question (base 160),
    two students call it, the day closes at `close` on `volume` units."""
    from app.models import ForecastPick, PriceSnapshot
    from app.services import forecast as fc
    from tests.test_pip_v2 import _call, _forecast_row, _sound_chip

    row = await _forecast_row(game)

    async def retarget(db, world):
        f = await fc.forecast_for(db, world, world.world_day)
        f.template = "quiet_spell"
        f.spec = {**f.spec, "metric": "close", "good_id": "garments", "good_name": "Garments",
                  "base": 160, "up_at": 169, "down_at": 151}
        await db.flush()
        return f.spec
    spec = await _with_db(game, retarget)
    cid, _sup = _sound_chip(spec)
    await _call(game, 0, "down", 2, cid)          # the textbook call: demand fell, price falls
    await _call(game, 1, "same", 2, cid)

    async def close_day(db, world):
        db.add(PriceSnapshot(world_id=world.id, good_id="garments", world_day=world.world_day,
                             open=close, high=close, low=close, close=close, volume=volume))
        await db.flush()
        res = await fc.resolve_day(db, world)
        f = await fc.forecast_for(db, world, world.world_day)
        picks = (await db.scalars(select(ForecastPick).where(ForecastPick.forecast_id == f.id))).all()
        return res, f.state, dict(f.outcome), [(p.pick, p.correct, dict(p.reward)) for p in picks]
    return await _with_db(game, close_day)


async def test_a_news_call_nobody_traded_into_is_void_not_about_the_same(game):
    res, state, outcome, picks = await _news_call_on_a_day_with(game, volume=0, close=168)
    assert state == "void" and res["option"] is None and outcome["option"] is None
    assert outcome["untraded"] == {"tape": 168}
    assert "did not change hands" in outcome["explanation"] and "—" not in outcome["explanation"]
    # nobody is marked right or wrong, nobody is paid for the call, the reason still counts
    assert all(correct is None and reward["coins"] == 0 for _, correct, reward in picks)
    assert all(reward["reason_score"] is not None and reward["renown"] > 0 for *_, reward in picks)


async def test_a_news_call_with_trades_still_resolves(game):
    res, state, outcome, picks = await _news_call_on_a_day_with(game, volume=6, close=168)
    assert state == "resolved" and res["option"] == "same"
    assert {pick: correct for pick, correct, _ in picks} == {"down": False, "same": True}


async def test_an_untraded_price_that_moved_still_resolves(game):
    """Zero units with a quote outside the band is the stalls repricing: that is a move."""
    res, state, outcome, _ = await _news_call_on_a_day_with(game, volume=0, close=140)
    assert state == "resolved" and res["option"] == "down"


# -- review 6: two accounts cannot trade a "how many will change hands" call over the line ----

async def test_a_pair_passing_goods_to_and_fro_does_not_move_a_volume_call(game):
    from app.models import DbTrade, Player, PriceSnapshot
    from app.services import forecast as fc

    a, b, c = (uuid.UUID(s["player_id"]) for s in game["students"])
    spec = {"metric": "volume", "good_id": "bread", "base": 4, "up_at": 7, "down_at": 1}

    async def go(db, world):
        day = world.world_day
        npc = await db.scalar(select(Player.id).where(Player.world_id == world.id,
                                                      Player.is_npc.is_(True)))

        def trade(buyer, seller, qty, good="bread"):
            db.add(DbTrade(world_id=world.id, good_id=good, buyer_player_id=buyer,
                           seller_player_id=seller, price=150, qty=qty, world_day=day))
        # the town's own business: 4 units, one side is never a student pair
        trade(npc, a, 2), trade(c, npc, 2)
        # the loop: A and B hand the same ten loaves back and forth, twice
        for _ in range(2):
            trade(b, a, 10), trade(a, b, 10)
        snap = PriceSnapshot(world_id=world.id, good_id="bread", world_day=day,
                             close=150, volume=44)
        db.add(snap)
        await db.flush()
        looped = await fc._actual_inner(db, world, spec)
        total = await fc._actual_inner(db, world, {"metric": "total_volume"})
        # an honest sale between classmates still counts, up to a few units a pair
        trade(c, a, 2)
        snap.volume = 46
        await db.flush()
        honest = await fc._actual_inner(db, world, spec)
        trade(c, b, 30)                      # one big one-way block between two accounts
        snap.volume = 76
        await db.flush()
        block = await fc._actual_inner(db, world, spec)
        return looped[0], total[0], honest[0], block[0]

    looped, total, honest, block = await _with_db(game, go)
    assert looped == 4 and fc.option_for(looped, 7, 1) == "same"      # was 44 and "up"
    assert total == 4
    assert honest == 6
    assert block == 6 + fc.LIVE_VOLUME                                # 30 units count as 3


# -- finding 6: Pip can see the consignment crate that is on the student's shop screen --------

async def test_pip_sees_the_crate_and_does_the_arithmetic(game, monkeypatch):
    from app.models import Player
    from app.services import rush as rush_svc

    async def fake_offer(db, world, player, listings):
        return rush_svc._consign_public({"supplier": rush_svc.T.GOOD_SELLERS["flour"][0],
                                         "good_id": "flour", "qty": 16, "wholesale": 54, "tag": 84})
    monkeypatch.setattr(rush_svc, "consignment_offer", fake_offer)

    async def go(db, world):
        player = await db.get(Player, uuid.UUID(game["students"][0]["player_id"]))
        snap = await tutor_svc.student_snapshot(db, world, player)
        return snap, tutor_svc.snapshot_text(snap)
    snap, text = await _with_db(game, go)
    assert "Consignment crate on offer" in text and "at 54 coppers each" in text
    assert "each sale keeps 30" in text and "864 if all" in text
    assert snap["crate"] == {"supplier": snap["crate"]["supplier"], "good": "Flour", "qty": 16,
                             "wholesale": 54, "suggest_tag": 84, "owed_if_all_sell": 864}
    out = tutor_svc.canned_reply("Is the crate worth taking? He wants 109 a sack.", snap)
    assert "54" in out and "109" not in out and "about 30" in out and "goes back" in out
    assert "—" not in out
    assert "consignment" in tutor_svc.GAME_GUIDE


# -- review 3 (the cap in general): a burst of calls cannot all pass the cap ------------------

async def test_simultaneous_calls_stop_at_the_cap(monkeypatch):
    from app.pedagogy import llm

    world = types.SimpleNamespace(id=uuid.uuid4(), world_day=5, config={"llm_daily_budget_cents": 1})
    hold = llm._hold_for(llm.ROUTES["grade"], "claude-haiku-5-5")
    # Calls the cap has room to start: each starts while anything is left, so
    # ceil(cap / hold) (cap // hold + 1 was off by one when hold divides the cap).
    room = -(-llm.daily_cap_micros(world) // hold)
    sent = {"n": 0}

    async def slow(**kw):
        sent["n"] += 1
        await asyncio.sleep(0.02)
        return types.SimpleNamespace(
            content=[types.SimpleNamespace(type="text", text="70|ok")], stop_reason="end_turn",
            usage=types.SimpleNamespace(input_tokens=200, output_tokens=20))
    client = types.SimpleNamespace(messages=types.SimpleNamespace(create=slow))

    async def one():
        try:
            await llm.ask(client, "grade", world=world, system="s",
                          messages=[{"role": "user", "content": "x"}])
            return "sent"
        except llm.ModelUnavailable as exc:
            return exc.reason
    out = await asyncio.gather(*[one() for _ in range(room + 40)])
    assert sent["n"] == room and out.count("budget") == 40
    assert llm._HELD.get(llm._day_key(world), 0) == 0            # nothing stays held
    assert 0 < llm.spent_micros(world) < llm.daily_cap_micros(world)   # billed at the real cost


# -- finding 5: "About the same" beside a visible move prints the band it was judged on ------

def test_the_brief_prints_the_band_beside_an_about_the_same_that_moved():
    from app.pedagogy import playbook

    f = {"metric": "close", "base_when": "yesterday", "up_at": 190, "down_at": 154,
         "outcome": {"option": "same", "label": "About the same", "base": 172, "actual": 188}}
    out = playbook._outcome_phrase(f)
    assert "172" in out and "188" in out
    assert "counted anything from 155 to 189 as about the same" in out
    flat = playbook._outcome_phrase({**f, "outcome": {**f["outcome"], "actual": 172}})
    assert "counted anything" not in flat
    moved = playbook._outcome_phrase(
        {**f, "outcome": {"option": "up", "label": "Higher", "base": 172, "actual": 200}})
    assert "counted anything" not in moved


# -- roost finding 2: the paper names who called it against the room -------------------------

async def test_the_crier_names_who_called_it_against_the_room(game):
    from app.models import PriceSnapshot
    from app.services import forecast as fc
    from tests.test_pip_v2 import _call, _forecast_row, _sound_chip

    row = await _forecast_row(game)
    spec = row.spec
    cid, sup = _sound_chip(spec)
    others = [o["id"] for o in spec["options"] if o["id"] != sup]
    assert (await _call(game, 0, sup, 3, cid)).status_code == 200       # the one who is right
    await _call(game, 1, others[0], 2, cid)
    await _call(game, 2, others[0], 1, cid)

    async def go(db, world):
        value = {"up": spec["up_at"] + 5, "same": spec["base"],
                 "down": max(0, spec["down_at"] - 1)}[sup]
        if spec["metric"] in ("close", "volume", "total_volume"):
            db.add(PriceSnapshot(world_id=world.id, good_id=spec.get("good_id") or "grain",
                                 world_day=world.world_day, open=value, high=value, low=value,
                                 close=value, volume=max(1, value)))
        elif spec["metric"] == "stock":
            world.fish_stock = value
        elif spec["metric"] == "smog":
            world.smog = value
        await db.flush()
        res = await fc.resolve_day(db, world)
        facts = await crier_svc._gather(db, world, world.world_day)
        ed = await crier_svc.build_edition(db, world, world.world_day, with_teaser=False)
        return res, facts["call"], ed

    res, call, ed = await _with_db(game, go)
    if res["option"] != sup:            # a metric this fixture cannot steer: nothing to assert
        pytest.skip(f"could not steer a {spec['metric']} question")
    alice = game["students"][0]
    assert call["right"] == 1 and call["of"] == 3
    assert call["who"]["player_id"] == alice["player_id"]
    item = next(i for i in ed["items"] if i["kind"] == "call")
    assert "1 of" in item["text"] and "Nobody else did." in item["text"]
    assert "—" not in item["headline"] + item["text"] and "@" not in item["text"]


async def test_no_call_item_when_the_room_was_right(game):
    from tests.test_pip_v2 import _call, _forecast_row, _sound_chip
    from app.services import forecast as fc

    row = await _forecast_row(game)
    cid, sup = _sound_chip(row.spec)
    for i in range(3):
        await _call(game, i, sup, 2, cid)

    async def go(db, world):
        f = await fc.forecast_for(db, world, world.world_day)
        f.state, f.outcome = "resolved", {"option": sup, "label": "x"}
        from app.models import ForecastPick
        for p in (await db.scalars(select(ForecastPick).where(ForecastPick.forecast_id == f.id))).all():
            p.correct = True
        await db.flush()
        return (await crier_svc._gather(db, world, world.world_day))["call"]
    assert await _with_db(game, go) is None


# -- fix-guild's ask: the final edition prints the three honours of the Wars ----------------

def test_the_final_edition_prints_the_three_honours():
    def who(n, pid):
        return {"player_id": pid, "name": n, "shop": f"{n}'s shop", "shop_name": None,
                "portrait": "p1", "house": None}
    honours = [
        {"key": "best_rush", "title": "Bell of the Wars", "label": "Best rush", "unit": "stars",
         "value": 5, "who": who("Maya", "a")},
        {"key": "best_forecaster", "title": "Oracle of the Wars", "label": "Best forecaster",
         "unit": "calls right", "value": 4, "who": who("Omar", "b")},
        {"key": "best_steward", "title": "Keeper of the Harbour", "label": "Best steward",
         "unit": "fish put back", "value": 12, "who": who("Lena", "c")}]
    facts = {"day": 49, "prices": [], "rushes": [], "sellouts": [], "rankups": [], "undercuts": [],
             "produced": 40, "deals": 22, "volume": 90, "beat": None,
             "fishery": {"stock": 500, "capacity": 1000, "pct": 50, "delta_pct": 0.0},
             "merchants": [], "of": 0, "houses": [], "had_stats": False,
             "wars": {"index": 4, "of": 4, "leader": "Anchor", "leaders": ["Anchor"],
                      "leader_score": 900, "gap": 57, "top": who("Maya", "a"), "top_points": 120,
                      "top_house": "Anchor", "final": True, "honours": honours}}
    ed = crier_svc.compose(facts, seed="s", day=49, week=7)
    item = next(i for i in ed["items"] if i["kind"] == "honours")
    for name, title in (("Maya", "Bell of the Wars"), ("Omar", "Oracle of the Wars"),
                        ("Lena", "Keeper of the Harbour")):
        assert f"{title}: {name}" in item["text"]
    assert "with 12 fish put back" in item["text"] and "—" not in item["text"]
    assert [h["who"]["name"] for h in ed["honours"]] == ["Maya", "Omar", "Lena"]
    # any other day: no honours on the paper
    facts["wars"] = {**facts["wars"], "final": False, "honours": []}
    ed = crier_svc.compose(facts, seed="s", day=48, week=7)
    assert ed["honours"] == [] and not any(i["kind"] == "honours" for i in ed["items"])


async def test_a_written_letter_answered_while_pip_was_in_stays_the_days_letter(game, monkeypatch):
    """The budget running out mid-day must not deal a second letter."""
    alice = game["students"][0]
    pid = uuid.UUID(alice["player_id"])

    async def letter(db, world):
        from app.models import Player
        q = await tutor_svc.daily_question(db, world, await db.get(Player, pid))
        return q.id if q else None

    free = next(q for q in QUESTIONS.values() if q.kind == "free" and q.week <= 2)

    async def fake_daily(db, world, player, *, written):
        return free if written else next(q for q in QUESTIONS.values()
                                         if q.kind == "mcq" and q.week <= 2)
    monkeypatch.setattr(tutor_svc, "_daily_question", fake_daily)
    assert await _with_db(game, letter) != free.id                 # keyless: multiple choice
    install_grader(monkeypatch, "85|Right on the mechanism.")
    assert await _with_db(game, letter) == free.id                 # Pip is in: the written one
    r = await game["client"].post(f"/worlds/{game['world_id']}/tutor/check",
                                  headers=hdr(alice["token"]),
                                  json={"question_id": free.id, "answer": "a considered answer"})
    assert r.json()["counted"] is True
    monkeypatch.setattr(tutor_svc, "_client", lambda: None)        # then the budget runs out
    assert await _with_db(game, letter) == free.id                 # still today's (answered) letter
