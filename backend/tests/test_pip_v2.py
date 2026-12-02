"""Pip v2 (Stage 3 A): Call It, the daily forecast; checks without the exploits;
the Ledger of Seals; the evidence sink; the persona and its canned replies."""
import re
import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import template as T
from app.db import Base
from app.models import (
    CheckAttempt,
    EconEvent,
    Forecast,
    ForecastPick,
    MasteryEstimate,
    Player,
    PriceSnapshot,
    User,
    World,
)
from app.pedagogy import tutor as tutor_svc
from app.pedagogy.bank import LEARNING_OBJECTIVES, QUESTIONS
from app.pedagogy.evidence import band_of, record_evidence
from app.services import forecast as fc
from app.services import worlds as worlds_svc
from app.services.close import run_daily_close
from app.services.common import GameError
from tests.conftest import hdr, pos_of

pytestmark = pytest.mark.anyio

EM_DASH = "—"


@pytest.fixture
def anyio_backend():
    return "asyncio"


# -- helpers --------------------------------------------------------------------------------

async def _with_db(game, fn):
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            return await fn(db, world)


async def _player(db, game, i=0) -> Player:
    return await db.get(Player, uuid.UUID(game["students"][i]["player_id"]))


async def _forecast_row(game) -> Forecast:
    async def go(db, world):
        row = await fc.ensure_forecast(db, world)
        return row

    return await _with_db(game, go)


def _sound_chip(spec: dict) -> tuple[str, str]:
    cid, key = max(spec["key"].items(), key=lambda kv: kv[1]["score"])
    return cid, key["supports"]


async def _call(game, i, pick, conf, chip, because=None):
    client, wid = game["client"], game["world_id"]
    body = {"pick": pick, "confidence": conf, "reason": chip}
    if because is not None:
        body["because"] = because
    return await client.post(f"/worlds/{wid}/forecast",
                             headers=hdr(game["students"][i]["token"]), json=body)


async def _set_close(game, spec, value: int):
    """Put today's actual figure on the books, as the close would: a snapshot
    for price and volume questions, the harbour or the haze for the others."""
    async def go(db, world):
        metric = spec["metric"]
        if metric in ("close", "volume", "total_volume"):
            good = spec.get("good_id") or "grain"
            db.add(PriceSnapshot(world_id=world.id, good_id=good, world_day=world.world_day,
                                 open=value, high=value, low=value, close=value, volume=value))
        elif metric == "stock":
            world.fish_stock = value
        elif metric == "smog":
            world.smog = value

    await _with_db(game, go)


# -- templates ---------------------------------------------------------------------------------

def test_templates_are_well_formed():
    assert len(fc.TEMPLATES) >= 10
    keys = [t.key for t in fc.TEMPLATES]
    assert len(set(keys)) == len(keys)
    for t in fc.TEMPLATES:
        assert t.lo in LEARNING_OBJECTIVES, t.key
        assert t.metric in fc.LABELS, t.key
        assert 3 <= len(t.reasons) <= 4, t.key
        assert any(score >= 80 for _, score, _ in t.reasons), f"{t.key} needs a sound chip"
        assert any(score <= 20 for _, score, _ in t.reasons), f"{t.key} needs a fallacy chip"
        assert {sup for sup, _, _ in t.reasons} <= set(fc.OPTION_IDS), t.key
        assert set(t.explain) == set(fc.OPTION_IDS), t.key
        assert t.keywords and t.rubric
        blob = " ".join([t.kicker, t.prompt, *t.explain.values(), *(x for _, _, x in t.reasons)])
        assert EM_DASH not in blob, t.key
        assert not re.search(r"\bcoo\b", blob, re.I), t.key
        assert not re.search(r"[\U0001F300-\U0001FAFF]", blob), t.key


def test_thresholds_leave_a_real_middle():
    for metric in fc.MIN_DELTA:
        for base in (0, 1, 3, 8, 40, 272, 1000):
            if base == 0 and metric == "close":
                continue                 # a price of nothing is never asked about
            up, down = fc.thresholds(metric, 0.12, base)
            assert up - down >= 2 and up > base >= down >= 0
            for v in range(down - 1, up + 2):
                assert fc.option_for(max(v, 0), up, down) in ("up", "same", "down")
    # A price question about news: "about the same" is about 5%, widened by a
    # jumpy good's own wobble to 10% at most (stage 5: a 9% move was being
    # marked "about the same").
    up, down = fc.thresholds("close", 0.12, 100, [100, 101, 100, 99])
    assert (up, down) == (105, 95)
    up, down = fc.thresholds("close", 0.12, 100, [100, 130, 90, 140])   # a jumpy good
    assert 5 < up - 100 <= 10
    # A volume keeps the template's share, widened by its recent swing.
    up, down = fc.thresholds("volume", 0.25, 20, [20, 40, 10, 44])
    assert up - 20 > 5


def test_option_details_state_the_thresholds_in_coppers():
    facts = SimpleNamespace(
        day=5, week=2, total_volume=12, smog=0, fish_stock=300, fish_cap=480, quota=None,
        goods={"garments": SimpleNamespace(id="garments", close=160, volume=8,
                                           series=[150, 155, 160], move=0.03)})
    import random

    tpl = fc.BY_KEY["festival_on"]
    spec = fc.build_spec(facts, tpl, {"good": "garments"}, random.Random(1))
    assert spec["base"] == 160 and spec["metric"] == "close"
    details = {o["id"]: o["detail"] for o in spec["options"]}
    assert details["up"].endswith("coppers or more") and details["down"].endswith("coppers or less")
    assert str(spec["up_at"]) in details["up"] and str(spec["down_at"]) in details["down"]
    assert [o["label"] for o in spec["options"]] == ["Higher", "About the same", "Lower"]
    assert len(spec["reasons"]) == 4 and set(spec["key"]) == {r["id"] for r in spec["reasons"]}


async def test_every_scripted_beat_gets_its_question():
    """Run a bare world through the whole script (no students) and ask what the
    question would be each day. Every scripted beat must be covered by its own
    template, and quiet days must have a question too."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as db:
        async with db.begin():
            prof = User(email="prof@agora-u.edu", display_name="Prof", is_instructor=True)
            db.add(prof)
            await db.flush()
            world = await worlds_svc.create_world(
                db, prof, "Econ 101", "A", {"expected_students": 12, "pacing": "calendar",
                                            "rng_seed": "pip-coverage"})
            world.state = "active"
            wid = world.id
    used: dict[str, list[int]] = {}
    quiet_days = 0
    for _ in range(7 * T.DAYS_PER_WEEK):
        async with factory() as db:
            async with db.begin():
                world = await db.get(World, wid)
                if world.current_week >= 6 and world.smog == 0:
                    world.smog = 40       # no works in a bare world: the haze needs a source
                row = await fc.forecast_for(db, world, world.world_day)
                if row is None:
                    await fc.open_today(db, world)
                    row = await fc.forecast_for(db, world, world.world_day)
                assert row is not None, f"no question on day {world.world_day}"
                used.setdefault(row.template, []).append(world.world_day)
                quiet_days += fc.BY_KEY[row.template].quiet
                await run_daily_close(db, world)
    needed = {"festival_eve", "festival_on", "lanterns_out", "drought_grain", "drought_downstream",
              "ceiling_volume", "ceiling_lifted", "quiet_spell", "caravan_rush", "charter_choice",
              "licence_auction", "gray_skies", "soot_levy", "harbour_quota", "market_wars"}
    missing = needed - set(used)
    assert not missing, f"scripted beats without a question: {missing} (used {used})"
    assert quiet_days >= 1
    assert len(used) >= 12   # a varied diet, not one question on repeat
    # festival before drought before auctions: each lands on its own side of its beat
    assert max(used["festival_eve"]) < min(used["festival_on"]) <= min(used["lanterns_out"])
    assert min(used["ceiling_lifted"]) > min(used["ceiling_volume"])
    await engine.dispose()


async def test_the_question_is_deterministic_and_get_never_writes(game):
    client, wid = game["client"], game["world_id"]
    tok = game["students"][0]["token"]
    r1 = await client.get(f"/worlds/{wid}/forecast", headers=hdr(tok))
    r2 = await client.get(f"/worlds/{wid}/forecast", headers=hdr(tok))
    assert r1.status_code == 200
    a, b = r1.json()["today"], r2.json()["today"]
    assert a["id"] is None and a == b                       # ephemeral, identical
    assert a["prompt"] and len(a["options"]) == 3 and len(a["reasons"]) >= 3
    assert "key" not in a and "explain" not in a            # the answer key stays server-side
    assert a["mine"] is None and a["closes_in_s"] is None or a["closes_in_s"] >= 0

    async def count(db, world):
        return await db.scalar(select(func.count()).select_from(Forecast))

    assert await _with_db(game, count) == 0                  # GET wrote nothing
    row = await _forecast_row(game)
    assert row.spec["prompt"] == a["prompt"]                 # the row is the ephemeral spec
    r3 = await client.get(f"/worlds/{wid}/forecast", headers=hdr(tok))
    assert r3.json()["today"]["id"] == str(row.id)


# -- calling it ---------------------------------------------------------------------------------

async def test_call_validation_and_revision(game):
    row = await _forecast_row(game)
    cid, sup = _sound_chip(row.spec)
    other = next(o["id"] for o in row.spec["options"] if o["id"] != sup)
    assert (await _call(game, 0, "sideways", 2, cid)).status_code == 400
    assert (await _call(game, 0, sup, 2, "nope")).status_code == 400
    assert (await _call(game, 0, sup, 4, cid)).status_code == 422
    r = await _call(game, 0, sup, 2, cid, "because the supply shifted and the price follows it")
    assert r.status_code == 200, r.text
    mine = r.json()["today"]["mine"]
    assert mine["pick"] == sup and mine["confidence"] == 2 and mine["revisions"] == 0
    # changed mind before the close: same row, revised
    r = await _call(game, 0, other, 3, cid)
    assert r.json()["today"]["mine"]["pick"] == other and r.json()["today"]["mine"]["revisions"] == 1

    async def count(db, world):
        return await db.scalar(select(func.count()).select_from(ForecastPick))

    assert await _with_db(game, count) == 1
    # an index works too, and the option ids are the contract
    r = await _call(game, 0, 1, 1, cid)
    assert r.json()["today"]["mine"]["pick"] == "same"


async def test_resolution_pays_through_the_ledger_and_writes_evidence(game):
    row = await _forecast_row(game)
    spec = row.spec
    cid, sup = _sound_chip(spec)
    wrong_pick = next(o for o in ("up", "same", "down") if o != sup)
    fallacy = min(spec["key"].items(), key=lambda kv: kv[1]["score"])[0]
    await _call(game, 0, sup, 3, cid, "the supply and demand story explains the price move")
    await _call(game, 1, wrong_pick, 3, fallacy)
    await _call(game, 2, wrong_pick, 1, cid)

    # make `sup` the true outcome
    value = {"up": spec["up_at"] + 5, "same": spec["base"], "down": max(0, spec["down_at"] - 1)}[sup]
    await _set_close(game, spec, value)

    async def before(db, world):
        out = []
        for i in range(3):
            p = await _player(db, game, i)
            out.append((p.coins, p.renown))
        return out

    start = await _with_db(game, before)

    async def resolve(db, world):
        return await fc.resolve_day(db, world)

    res = await _with_db(game, resolve)
    assert res["option"] == sup and res["calls"] == 3

    async def after(db, world):
        out = []
        for i in range(3):
            p = await _player(db, game, i)
            out.append((p.coins, p.renown))
        events = (await db.execute(select(EconEvent.kind, EconEvent.payload).where(
            EconEvent.kind.in_(("forecast_reward", "evidence_recorded", "renown")))
        )).all()
        return out, events

    end, events = await _with_db(game, after)
    # the right caller is paid coppers (confidence 3) and renown; nobody loses anything
    # (balance v3: the base 50 for three feathers grows with the week, x1.5 in
    # the fixture's week 2, so a right call is worth noticing when it is earned)
    assert end[0][0] - start[0][0] == fc.coins_right(2, 3) == 75
    assert fc.COINS_RIGHT[3] == T.REWARDS["forecast_right"][3] == 50
    assert end[0][1] - start[0][1] >= fc.RENOWN_RIGHT[3] + fc.RENOWN_CALLED
    for i in range(3):
        assert end[i][0] >= start[i][0] and end[i][1] >= start[i][1]
    assert end[1][0] == start[1][0] and end[1][1] - start[1][1] == fc.RENOWN_CALLED   # 3 feathers, wrong
    assert end[2][1] - start[2][1] == fc.RENOWN_CALLED + fc.RENOWN_UNSURE_WRONG[1]     # honest doubt
    assert any(k == "forecast_reward" for k, _ in events)
    forecast_evidence = [p for k, p in events if k == "evidence_recorded" and p["source"] == "forecast"]
    assert {p["lo_id"] for p in forecast_evidence} == {spec["lo_id"]}
    assert len(forecast_evidence) >= 4        # 3 reasons + 1 outcome (+ the because line)
    assert all(p["weight"] < 1 for p in forecast_evidence)

    # a reason is graded whatever the luck: the fallacy chip scored low, the sound one high
    async def picks(db, world):
        rows = (await db.scalars(select(ForecastPick).order_by(ForecastPick.created_at))).all()
        return {str(p.player_id): p for p in rows}

    by_player = await _with_db(game, picks)
    p0 = by_player[game["students"][0]["player_id"]]
    p1 = by_player[game["students"][1]["player_id"]]
    assert p0.correct is True and p0.reward["reason_score"] == 100
    assert p1.correct is False and p1.reward["reason_score"] < 40
    # it cannot pay twice
    assert await _with_db(game, resolve) is None


async def test_dawn_yesterday_class_split_and_streak(game):
    client, wid = game["client"], game["world_id"]
    row = await _forecast_row(game)
    spec = row.spec
    cid, sup = _sound_chip(spec)
    for i in range(3):
        await _call(game, i, sup, 2, cid)
    await _set_close(game, spec, spec["base"])

    async def close(db, world):
        await fc.resolve_day(db, world)
        world.world_day += 1
        await fc.open_today(db, world)

    await _with_db(game, close)
    tok = game["students"][0]["token"]
    out = (await client.get(f"/worlds/{wid}/forecast", headers=hdr(tok))).json()
    y = out["yesterday"]
    assert y["day"] == 0 and y["state"] == "resolved" and y["explanation"]
    assert y["mine"]["pick"] == sup and y["reward"]["renown"] >= fc.RENOWN_CALLED
    assert y["class_split"]["n"] == 3
    assert sum(o["pct"] for o in y["class_split"]["options"]) in (99, 100, 101)
    assert any(o["mine"] for o in y["class_split"]["options"])
    assert any(r["sound"] for r in y["reasons"])
    assert out["today"]["day"] == 1 and out["today"]["mine"] is None
    assert out["streak"]["days"] == 1
    # the dawn report carries the same section; /state lights the badge again
    dawn = (await client.get(f"/worlds/{wid}/dawn", headers=hdr(tok))).json()
    assert dawn["forecast"]["day"] == 0 and dawn["forecast"]["explanation"] == y["explanation"]
    state = (await client.get(f"/worlds/{wid}/state", headers=hdr(tok))).json()
    assert state["badges"]["forecast_open"] is True
    await _call(game, 0, sup, 1, cid)
    state = (await client.get(f"/worlds/{wid}/state", headers=hdr(tok))).json()
    assert state["badges"]["forecast_open"] is False


async def test_a_class_of_two_sees_no_split(game):
    row = await _forecast_row(game)
    cid, sup = _sound_chip(row.spec)
    await _call(game, 0, sup, 1, cid)
    await _call(game, 1, sup, 1, cid)
    await _set_close(game, row.spec, row.spec["base"])

    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            await fc.resolve_day(db, world)
            row2 = await fc.forecast_for(db, world, world.world_day)
            view = await fc.resolved_view(db, world, await _player(db, game, 0), row2)
    assert view["class_split"] is None


async def test_a_quiet_market_voids_the_question_kindly(game):
    row = await _forecast_row(game)
    cid, sup = _sound_chip(row.spec)
    await _call(game, 0, sup, 3, cid)

    async def resolve(db, world):
        if row.spec["metric"] in ("close", "volume"):
            await db.execute(PriceSnapshot.__table__.delete())     # no tape for the day
        return await fc.resolve_day(db, world)

    res = await _with_db(game, resolve)
    if row.spec["metric"] in ("close", "volume"):
        assert res["option"] is None
        async with game["session_factory"]() as db:
            f = await db.scalar(select(Forecast))
            p = await db.scalar(select(ForecastPick))
        assert f.state == "void" and p.correct is None and p.reward["coins"] == 0
        assert p.reward["renown"] >= fc.RENOWN_CALLED


async def test_the_close_runs_the_hooks(game):
    """The real close resolves today's question and opens tomorrow's."""
    row = await _forecast_row(game)
    cid, sup = _sound_chip(row.spec)
    await _call(game, 0, sup, 2, cid)

    async def close(db, world):
        await run_daily_close(db, world)
        return world.world_day

    day = await _with_db(game, close)
    assert day == 1

    async def check(db, world):
        rows = (await db.scalars(select(Forecast).order_by(Forecast.world_day))).all()
        return [(f.world_day, f.state) for f in rows]

    states = await _with_db(game, check)
    assert states[0][0] == 0 and states[0][1] in ("resolved", "void")
    assert states[-1] == (1, "open")


# -- checks ---------------------------------------------------------------------------------------

async def test_choices_shuffle_per_student_and_answer_by_position(game):
    """The payload is the bank's choices in this student's own order. The answer
    goes back as the POSITION tapped; `choice_ids` is always 0..n-1, so nothing
    in the payload says which bank index (and so which answer) is which."""
    client, wid = game["client"], game["world_id"]
    seen = {}
    first_pos = 0
    total = 0
    for i in range(3):
        tok = game["students"][i]["token"]
        for lo in ("ch3-shift-vs-movement", "ch3-shortage-surplus", "ch3-equilibrium",
                   "ch2-opportunity-cost", "ch2-budget-constraint"):
            q = (await client.get(f"/worlds/{wid}/tutor/check?lo={lo}", headers=hdr(tok))).json()
            if q["kind"] != "mcq":
                continue
            bank = QUESTIONS[q["question_id"]]
            assert q["choice_ids"] == list(range(len(bank.choices)))
            assert sorted(q["choices"]) == sorted(tutor_svc._plain(c) for c in bank.choices)
            seen.setdefault(q["question_id"], set()).add(tuple(q["choices"]))
            first_pos += q["choices"][0] == tutor_svc._plain(bank.choices[bank.answer])
            total += 1
    assert total >= 8
    assert first_pos / total < 0.55           # v1 had the right answer first 78% of the time
    # the same student gets the same order every time (no refresh-shuffling to peek)
    tok = game["students"][0]["token"]
    a = (await client.get(f"/worlds/{wid}/tutor/check?lo=ch3-shift-vs-movement", headers=hdr(tok))).json()
    b = (await client.get(f"/worlds/{wid}/tutor/check?lo=ch3-shift-vs-movement", headers=hdr(tok))).json()
    assert a["choices"] == b["choices"] and a["choice_ids"] == b["choice_ids"]
    # answering with the POSITION of the right option is correct, whatever the order
    bank = QUESTIONS[a["question_id"]]
    right = pos_of(a)
    r = await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(tok),
                          json={"question_id": a["question_id"], "answer": right})
    out = r.json()
    assert out["correct"] and out["counted"]
    assert out["correct_pos"] == int(right) and out["correct_choice"] == out["correct_pos"]
    assert a["choices"][out["correct_pos"]] == tutor_svc._plain(bank.choices[bank.answer])
    # an option number outside the question is an error, not a wrong answer
    r = await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(tok),
                          json={"question_id": a["question_id"], "answer": "9"})
    assert r.status_code == 400


async def test_wrong_answer_cools_down_and_same_day_repeats_earn_nothing(game):
    client, wid = game["client"], game["world_id"]
    tok = game["students"][0]["token"]
    q = (await client.get(f"/worlds/{wid}/tutor/check?lo=ch3-shift-vs-movement", headers=hdr(tok))).json()
    bank = QUESTIONS[q["question_id"]]
    wrong = pos_of(q, (bank.answer + 1) % len(bank.choices))
    right = pos_of(q)
    r = (await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(tok),
                           json={"question_id": q["question_id"], "answer": wrong})).json()
    assert r["correct"] is False and r["counted"] is True

    async def attempts(db, world):
        p = await _player(db, game, 0)
        rows = (await db.scalars(select(MasteryEstimate).where(
            MasteryEstimate.player_id == p.id))).all()
        n = await db.scalar(select(func.count()).select_from(CheckAttempt).where(
            CheckAttempt.player_id == p.id))
        return sum(m.attempts for m in rows), n

    before = await _with_db(game, attempts)
    # trying it again right away (right this time) shows the answer but moves nothing
    r = (await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(tok),
                           json={"question_id": q["question_id"], "answer": right})).json()
    assert r["counted"] is False and r["not_counted_reason"] == "same_day" and r["effort_gained"] == 0
    assert await _with_db(game, attempts) == before
    # it is not served again for a while, not even by practice
    for _ in range(5):
        again = (await client.get(f"/worlds/{wid}/tutor/check?lo=ch3-shift-vs-movement",
                                  headers=hdr(tok))).json()
        assert again["question_id"] != q["question_id"]
        await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(tok),
                          json={"question_id": again["question_id"],
                                "answer": pos_of(again) if again["kind"] == "mcq" else "a shift"})

    async def next_day(db, world):
        world.world_day += 1

    await _with_db(game, next_day)
    r = (await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(tok),
                           json={"question_id": q["question_id"], "answer": right})).json()
    assert r["counted"] is False and r["not_counted_reason"] == "cooldown"
    await _with_db(game, next_day)
    r = (await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(tok),
                           json={"question_id": q["question_id"], "answer": right})).json()
    assert r["counted"] is True and r["correct"] is True


async def test_class_split_after_answering(game):
    client, wid = game["client"], game["world_id"]
    qid = "w2-diag-demand-shift"
    bank = QUESTIONS[qid]
    outs = []
    async def shown_at(i: int, bank_index: int) -> str:
        # the position student `i` sees that option at (their own shuffle)
        async def get(db, world):
            return tutor_svc.display_pos(world, game["students"][i]["player_id"], qid,
                                         len(bank.choices), bank_index)
        return str(await _with_db(game, get))

    for i in range(3):
        tok = game["students"][i]["token"]
        ans = bank.answer if i < 2 else (bank.answer + 1) % 4
        r = await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(tok),
                              json={"question_id": qid, "answer": await shown_at(i, ans)})
        assert r.status_code == 200, r.text
        outs.append(r.json())
    assert outs[0]["class_split"] is None and outs[1]["class_split"] is None   # fewer than three
    split = outs[2]["class_split"]
    assert split["n"] == 3
    right = next(o for o in split["options"] if o["correct"])
    assert right["n"] == 2 and right["pct"] == 67
    mine = next(o for o in split["options"] if o["mine"])
    assert not mine["correct"]
    # positions follow THIS student's shuffled order
    assert [o["choice_id"] for o in split["options"]] == outs[2]["choice_ids"]


async def test_daily_letter_is_stable_answered_once_and_clears_the_badge(game):
    client, wid = game["client"], game["world_id"]
    tok = game["students"][0]["token"]
    state = (await client.get(f"/worlds/{wid}/state", headers=hdr(tok))).json()
    assert state["check_available"] is True and state["badges"]["check_ready"] is True
    a = (await client.get(f"/worlds/{wid}/tutor/check", headers=hdr(tok))).json()
    b = (await client.get(f"/worlds/{wid}/tutor/check", headers=hdr(tok))).json()
    assert a["question_id"] == b["question_id"] and a["daily"] is True
    # practice does not use up the letter
    p = (await client.get(f"/worlds/{wid}/tutor/check?lo=ch3-equilibrium", headers=hdr(tok))).json()
    await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(tok),
                      json={"question_id": p["question_id"],
                            "answer": "0" if p["kind"] == "mcq" else "equilibrium supply demand price"})
    state = (await client.get(f"/worlds/{wid}/state", headers=hdr(tok))).json()
    assert state["check_available"] is True
    q = QUESTIONS[a["question_id"]]
    ans = pos_of(a) if q.kind == "mcq" else " ".join(q.keywords)
    r = await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(tok),
                          json={"question_id": a["question_id"], "answer": ans})
    assert r.status_code == 200
    state = (await client.get(f"/worlds/{wid}/state", headers=hdr(tok))).json()
    assert state["check_available"] is False and state["badges"]["check_ready"] is False
    done = (await client.get(f"/worlds/{wid}/tutor/check", headers=hdr(tok))).json()
    assert done["done"] is True and done["answered_today"] is True
    # a classmate's letter is untouched
    other = (await client.get(f"/worlds/{wid}/tutor/check", headers=hdr(game["students"][1]["token"]))).json()
    assert other.get("question_id")


async def test_later_week_questions_are_refused(game):
    client, wid = game["client"], game["world_id"]
    tok = game["students"][0]["token"]
    later = next(q for q in QUESTIONS.values() if all(LEARNING_OBJECTIVES[lo].week >= 6 for lo in q.los))
    r = await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(tok),
                          json={"question_id": later.id, "answer": "0"})
    assert r.status_code == 400


# -- the Ledger of Seals ----------------------------------------------------------------------------

def test_bands():
    assert band_of(None, 0) == "unseen"
    assert band_of(200, 1) == "bronze"
    assert band_of(700, 1) == "silver"
    assert band_of(900, 2) == "silver"      # strong, but too little evidence for gold
    assert band_of(900, 3) == "gold"
    assert band_of(790, 5) == "silver"


async def test_mastery_shows_bands_sources_and_weeks(game):
    client, wid = game["client"], game["world_id"]
    tok = game["students"][0]["token"]
    rows = (await client.get(f"/worlds/{wid}/tutor/mastery", headers=hdr(tok))).json()
    assert rows and all(r["band"] == "unseen" and r["attempts"] == 0 for r in rows)
    assert all(r["short"] and r["text"] and r["week"] <= 2 for r in rows)
    lo = "ch3-equilibrium"

    async def feed(db, world):
        p = await _player(db, game, 0)
        await record_evidence(db, world, p, lo, 100, "shop_rush", "rq1")
        await record_evidence(db, world, p, lo, 100, "forecast", "fc:0:x", 0.5)
        await record_evidence(db, world, p, lo, 100, "check", "w2-eq-1")

    await _with_db(game, feed)
    rows = (await client.get(f"/worlds/{wid}/tutor/mastery", headers=hdr(tok))).json()
    row = next(r for r in rows if r["lo_id"] == lo)
    assert row["band"] == "gold" and row["next_band"] is None
    assert row["sources"] == {"check": 1, "rush": 1, "forecast": 1}
    assert [e["source"] for e in row["recent"]] == ["check", "forecast", "rush"]
    assert row["text"] == LEARNING_OBJECTIVES[lo].text          # the verbatim objective stays
    led = (await client.get(f"/worlds/{wid}/tutor/ledger", headers=hdr(tok))).json()
    wk2 = next(w for w in led["weeks"] if w["week"] == 2)
    assert wk2["current"] and wk2["seals"]["gold"] == 1
    assert led["totals"]["gold"] == 1 and led["totals"]["unseen"] == len(rows) - 1


async def test_the_sink_weights_evidence_and_rejects_unknown_objectives(game):
    lo = "ch3-equilibrium"

    async def go(db, world):
        a, b = await _player(db, game, 0), await _player(db, game, 1)
        full = await record_evidence(db, world, a, lo, 100, "check", "q", 1.0)
        light = await record_evidence(db, world, b, lo, 100, "forecast", "q", 0.25)
        assert full["score"] > light["score"] > 500
        with pytest.raises(GameError):
            await record_evidence(db, world, a, "ch99-nope", 100, "check", "q")

    await _with_db(game, go)


# -- Pip's voice --------------------------------------------------------------------------------------

def test_the_persona_and_guide_follow_the_house_rules():
    assert EM_DASH not in tutor_svc.PIP_SYSTEM and EM_DASH not in tutor_svc.GAME_GUIDE
    assert "Never open with \"Coo\"" in tutor_svc.PIP_SYSTEM
    assert "first sentence" in tutor_svc.PIP_SYSTEM and "at most one question" in tutor_svc.PIP_SYSTEM
    g = tutor_svc.GAME_GUIDE
    # the numbers in the guide are the numbers in the game
    assert f"cap of {T.BALANCE['effort_cap']}" in g and f"+{T.BALANCE['effort_per_day']} each dawn" in g
    assert f"{T.BALANCE['fishing_effort_cost']} effort a cast" in g
    assert f"+{T.BALANCE['meal_effort']} effort" in g and f"{T.BALANCE['meals_per_day']} meals" in g
    assert f"{T.BALANCE['scrubber_cost']} coppers" in g
    assert f"{T.BALANCE['fresh_start_coins']} coppers if you hold under 30" in g
    from app.services import renown as renown_svc
    from app.services import rush as rush_svc
    from app.services import shopkit

    for r in renown_svc.RANKS:
        assert f"{r.name} {r.floor}" in g or (r.floor == 0 and "Peddler 0" in g)
    assert f"{rush_svc.RENOWN_PER_STAR} renown" in g and str(rush_svc.RENOWN_DAILY_CAP) in g
    assert f"{shopkit.FRONTS['front_fine']['price']} coppers" in g
    # balance v3: the Grand Front is 7,500 (was 2,500), and the guide says so
    assert "7,500" in g and shopkit.FRONTS["front_grand"]["price"] == 7500
    assert f"{renown_svc.PRESTIGE_STEP} renown earns a prestige star" in g
    for fid in ("front_base", "front_fine", "front_grand"):
        assert f"{T.SHOP_RENT[fid]} " in g
    assert shopkit.RANK_SLOTS["peddler"] == 2 and shopkit.RANK_SLOTS["magnate"] == 8
    # it describes what the game does, not what the course script will do next
    for beat in ("Lantern Festival", "drought", "Bread Decree", "soot levy"):
        assert beat.lower() not in g.lower()


async def test_chat_without_a_key_is_useful_and_uses_the_students_numbers(game):
    client, wid = game["client"], game["world_id"]
    tok = game["students"][0]["token"]

    async def ask(msg):
        r = await client.post(f"/worlds/{wid}/tutor/chat", headers=hdr(tok), json={"message": msg})
        assert r.status_code == 200
        return r.json()["reply"]

    replies = {m: await ask(m) for m in (
        "how much effort do I have?", "what is elasticity?", "how does the shop rush work?",
        "how do I fish", "what is a price ceiling", "what is call it?", "tell me a joke")}
    assert len(set(replies.values())) == len(replies)
    for m, reply in replies.items():
        assert len(reply) > 40, m
        assert EM_DASH not in reply and not reply.lower().startswith("coo"), m
    assert "40 of 40" in replies["how much effort do I have?"] or "of 40" in replies["how much effort do I have?"]
    assert "3 effort" in replies["how do I fish"]
    assert "Great Library" not in " ".join(replies.values())

    async def ctx(db, world):
        p = await _player(db, game, 0)
        return await tutor_svc._student_context(db, world, p)

    text = await _with_db(game, ctx)
    assert "coppers" in text and "effort" in text and "Rank Peddler" in text
    assert "week 2" in text


def test_canned_price_talk_names_the_two_live_market_numbers():
    snap = {"all_going": {"bread": {"pays": 140, "asks": 152, "yesterday": 147}},
            "conditions": ["A festival fills the square."], "board": {}, "rank": {}}
    out = tutor_svc.canned_reply("why is bread so expensive?", snap)
    assert "the Market pays 140" in out and "stalls sell at 152" in out
    assert "festival" in out.lower() and EM_DASH not in out and "147" not in out
    out = tutor_svc.canned_reply("what should I charge for bread", snap)
    assert "stalls sell at 152" in out and "will not set your price" in out
    assert "Market price" not in out and "going for" not in out


async def test_a_fake_model_clarification_does_not_rerecord_the_old_mark(game, monkeypatch):
    client, wid = game["client"], game["world_id"]
    tok = game["students"][0]["token"]
    qid = "w1-free-1"
    from tests.fakes import install_grader

    install_grader(monkeypatch)     # a written answer counts only when a model marked it
    r = await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(tok),
                          json={"question_id": qid, "answer": "prices differ between towns"})
    assert r.status_code == 200 and r.json()["counted"]

    class FakeMessages:
        def __init__(self, text):
            self.text = text

        async def create(self, **kw):
            return SimpleNamespace(content=[SimpleNamespace(type="text", text=self.text)],
                                   usage=SimpleNamespace(input_tokens=10, output_tokens=10))

    def fake_client(text):
        return lambda: SimpleNamespace(messages=FakeMessages(text))

    async def attempts(db, world):
        p = await _player(db, game, 0)
        return sum((await db.scalars(select(MasteryEstimate.attempts).where(
            MasteryEstimate.player_id == p.id))).all())

    before = await _with_db(game, attempts)
    monkeypatch.setattr(tutor_svc, "_client", fake_client("Good question. Think about who is the short side."))
    r = await client.post(f"/worlds/{wid}/tutor/check/refine", headers=hdr(tok),
                          json={"question_id": qid, "answer": "what do you mean by that?"})
    out = r.json()
    assert r.status_code == 200 and out["counted"] is False and "short side" in out["feedback"]
    assert await _with_db(game, attempts) == before
    monkeypatch.setattr(tutor_svc, "_client", fake_client("85|Right on the mechanism."))
    r = await client.post(f"/worlds/{wid}/tutor/check/refine", headers=hdr(tok),
                          json={"question_id": qid, "answer": "buying low and selling high moves goods "
                                                              "to where they are valued more"})
    out = r.json()
    assert out["counted"] is True and out["score"] == 85
    assert await _with_db(game, attempts) > before


async def test_llm_chat_path_uses_the_snapshot_and_strips_dashes(game, monkeypatch):
    client, wid = game["client"], game["world_id"]
    tok = game["students"][0]["token"]
    seen = {}

    class FakeMessages:
        async def create(self, **kw):
            seen.update(kw)
            return SimpleNamespace(content=[SimpleNamespace(type="text",
                                                            text="Short answer " + EM_DASH + " yes.")],
                                   usage=SimpleNamespace(input_tokens=10, output_tokens=10))

    monkeypatch.setattr(tutor_svc, "_client", lambda: SimpleNamespace(messages=FakeMessages()))
    r = await client.post(f"/worlds/{wid}/tutor/chat", headers=hdr(tok), json={"message": "is it good?"})
    assert r.json()["reply"] == "Short answer, yes."
    sent = seen["messages"][-1]["content"]
    assert "GAME CONTEXT" in sent and "coppers" in sent and sent.endswith("is it good?")
    assert seen["system"][0]["cache_control"] == {"type": "ephemeral"}   # the guide stays cached
    assert "Professor Pip" in seen["system"][0]["text"] and "HOW AGORA WORKS" in seen["system"][0]["text"]


async def test_forecast_because_is_marked_by_the_model_and_never_by_keywords(game, monkeypatch):
    from tests.fakes import install_grader

    row = await _forecast_row(game)
    cid, sup = _sound_chip(row.spec)
    kw = " ".join(row.spec["keywords"])
    await _call(game, 0, sup, 2, cid, kw)               # keyless: every rubric word, no marker
    install_grader(monkeypatch, "82|Sound reasoning.")
    await _call(game, 1, sup, 2, cid, "fewer loaves reach the square so buyers bid them up")
    await _call(game, 2, sup, 2, cid, "short")

    async def get(db, world):
        rows = (await db.scalars(select(ForecastPick))).all()
        return {str(p.player_id): p.because_score for p in rows}

    scores = await _with_db(game, get)
    ids = [s["player_id"] for s in game["students"]]
    # a keyword guess is not a mark, so it is not stored (and so never becomes evidence)
    assert scores[ids[0]] is None and scores[ids[1]] == 82 and scores[ids[2]] is None
