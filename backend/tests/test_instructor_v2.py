"""Stage 4, the instructor side: the authenticated CSV download, the class
roster (allow-list and personal codes), suspected second accounts in the feed,
evidence by source in the heatmap and gradebook, the v2 playbook (Call It, the
shop floor, calendar-driven next moves, renderer-safe markdown), the week's
price story on the v2 price scale, lessons (several interventions behind one
click, with a preview), and the demo world's curated playbook and brief, whose
every figure is read from the world it is shown in."""
from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import select

from app import template as T
from app.models import (
    DbTrade,
    EconEvent,
    Forecast,
    ForecastPick,
    Intervention,
    Inventory,
    Player,
    PriceSnapshot,
    RushSession,
    ScheduledEvent,
    World,
)
from app.pedagogy import playbook as playbook_svc
from app.pedagogy.evidence import record_evidence
from app.services import digest as digest_svc
from app.services import roster as roster_svc
from app.services.email import markdown_to_html

from tests.conftest import hdr, join, register

pytestmark = pytest.mark.anyio


@pytest.fixture()
def anyio_backend():
    return "asyncio"


# -- helpers ------------------------------------------------------------------------

def _inst(game) -> dict:
    return hdr(game["instructor"]["token"])


async def _iget(game, path: str, **kw):
    return await game["client"].get(f"/worlds/{game['world_id']}/instructor/{path}",
                                    headers=_inst(game), **kw)


async def _ipost(game, path: str, body: dict | None = None):
    return await game["client"].post(f"/worlds/{game['world_id']}/instructor/{path}",
                                     headers=_inst(game), json=body or {})


async def _with_world(game, fn):
    """Run fn(db, world) in one committed transaction."""
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            return await fn(db, world)


def _pid(student: dict) -> uuid.UUID:
    return uuid.UUID(student["player_id"])


# -- the gradebook export -------------------------------------------------------------

async def test_the_gradebook_csv_is_an_authenticated_download(game):
    path = f"/worlds/{game['world_id']}/instructor/gradebook.csv"
    # What the old "Export CSV" link did: a bare GET, no token.
    bare = await game["client"].get(path)
    assert bare.status_code == 401 and bare.json() == {"detail": "missing bearer token"}
    # A student's token is not enough either.
    assert (await game["client"].get(path, headers=hdr(game["students"][0]["token"]))
            ).status_code == 403
    r = await game["client"].get(path, headers=_inst(game))
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/csv")
    disposition = r.headers["content-disposition"]
    assert disposition.startswith("attachment;")
    assert re.search(r'filename="agora-gradebook-week\d+-day\d+\.csv"', disposition)
    lines = r.text.strip().split("\n")
    # fun2 finding 11: percentages, a login id and the section; fractions and a
    # bare email column were not something a gradebook could take in
    assert lines[0].strip() == ("student,email,login_id,section,participation_pct,mastery_pct,"
                                "grade_pct,days_active,days_open,objectives_assessed,"
                                "objectives_total")
    canvas = await game["client"].get(path + "?format=canvas", headers=_inst(game))
    rows = canvas.text.strip().split("\n")
    assert rows[0].strip() == ("Student,ID,SIS User ID,SIS Login ID,Section,Agora grade,"
                               "Agora participation,Agora mastery")
    assert rows[1].strip().startswith("Points Possible,,,,,100,100,100")
    assert len(rows) == 2 + len(game["students"])
    assert "-canvas-" in canvas.headers["content-disposition"]
    assert len(lines) == 1 + len(game["students"])


async def test_a_second_click_on_close_day_is_refused_when_the_day_is_sent(game):
    day = (await _iget(game, "dashboard")).json()["world"]["day"]
    first = await _ipost(game, "close-day", {"expected_day": day})
    assert first.status_code == 200
    second = await _ipost(game, "close-day", {"expected_day": day})   # the double click
    assert second.status_code == 400 and "already closed" in second.json()["detail"]
    assert (await _iget(game, "dashboard")).json()["world"]["day"] == day + 1
    week = (await _iget(game, "dashboard")).json()["world"]["week"]
    assert (await _ipost(game, "advance-week", {"expected_week": week})).status_code == 200
    again = await _ipost(game, "advance-week", {"expected_week": week})
    assert again.status_code == 400 and "already been advanced" in again.json()["detail"]


# -- the class roster ---------------------------------------------------------------

async def test_the_roster_is_open_by_default_and_instructor_only(game):
    view = (await _iget(game, "roster")).json()
    assert view["mode"] == "open" and view["counts"]["members"] == 3
    assert view["unlisted"] == [] and all(m["listed"] for m in view["members"])
    assert (await _iget(game, "dashboard")).json()["world"]["roster_mode"] == "open"
    student = hdr(game["students"][0]["token"])
    base = f"/worlds/{game['world_id']}/instructor/roster"
    assert (await game["client"].get(base, headers=student)).status_code == 403
    assert (await game["client"].post(base, headers=student,
                                      json={"mode": "emails"})).status_code == 403
    assert (await _ipost(game, "roster", {"mode": "sometimes"})).status_code == 400


async def test_an_email_allow_list_admits_only_listed_accounts(game):
    code = game["world"]["join_code"]
    listed_email = f"listed-{uuid.uuid4().hex[:6]}@test.edu"
    r = await _ipost(game, "roster", {
        "mode": "emails",
        "add_emails": f"{listed_email.upper()}, not-an-email\n{listed_email}"})
    out = r.json()
    assert r.status_code == 200 and out["mode"] == "emails"
    assert [e["email"] for e in out["emails"]] == [listed_email]      # lower-cased, once
    assert out["rejected"] == ["not-an-email"]
    # The three students already in the class are unlisted but stay members.
    assert out["counts"]["unlisted"] == 3
    assert (await game["client"].post("/join", headers=hdr(game["students"][0]["token"]),
                                      json={"join_code": code})).status_code == 200

    stranger = await register(game["client"])
    refused = await game["client"].post("/join", headers=hdr(stranger["token"]),
                                        json={"join_code": code})
    assert refused.status_code == 400
    assert "not on it" in refused.json()["detail"]
    listed = await register(game["client"], email=listed_email)
    # Registering proves nothing about the address: the listed student signs in
    # with the link mailed to it, and that session joins.
    unproved = await game["client"].post("/join", headers=hdr(listed["token"]),
                                         json={"join_code": code})
    assert unproved.status_code == 400 and "link we email you" in unproved.json()["detail"]
    link = (await game["client"].post("/auth/magic/request", json={"email": listed_email})).json()
    listed = (await game["client"].post("/auth/magic/redeem",
                                        json={"token": link["dev_token"]})).json()
    joined = await join(game["client"], listed["token"], code)
    assert joined["world_id"] == game["world_id"]

    out = (await _ipost(game, "roster", {"list_current": True})).json()
    assert out["counts"]["unlisted"] == 0
    assert next(e for e in out["emails"] if e["email"] == listed_email)["joined"] is True
    # Nobody was let in or created for the refused account.
    async with game["session_factory"]() as db:
        players = (await db.scalars(select(Player).where(
            Player.world_id == uuid.UUID(game["world_id"]), ~Player.is_npc))).all()
    assert len(players) == 4
    # Removing an address and reopening the class.
    out = (await _ipost(game, "roster", {"remove_emails": [listed_email],
                                         "mode": "open"})).json()
    assert out["mode"] == "open" and listed_email not in [e["email"] for e in out["emails"]]
    late = await register(game["client"])
    await join(game["client"], late["token"], code)


async def test_personal_codes_admit_one_account_each(game):
    code = game["world"]["join_code"]
    out = (await _ipost(game, "roster", {"mode": "codes", "new_seats": 2,
                                         "seat_label": "Row A"})).json()
    assert out["mode"] == "codes" and out["counts"]["seats"] == 2
    seats = [s["seat"] for s in out["seats"]]
    assert all(re.fullmatch(r"[A-Z2-9]{6}", s) for s in seats)
    assert out["seats"][0]["join_with"] == f"{code}-{seats[0]}"

    first = await register(game["client"], name="Ada Seat")
    bare = await game["client"].post("/join", headers=hdr(first["token"]),
                                     json={"join_code": code})
    assert bare.status_code == 400 and "personal join codes" in bare.json()["detail"]
    wrong = await game["client"].post("/join", headers=hdr(first["token"]),
                                      json={"join_code": f"{code}-ZZZZZZ"})
    assert wrong.status_code == 400 and "not on this class's list" in wrong.json()["detail"]
    # Lower case and stray spaces are forgiven.
    ok = await game["client"].post("/join", headers=hdr(first["token"]),
                                   json={"join_code": f" {code}-{seats[0].lower()} "})
    assert ok.status_code == 200 and ok.json()["merchant"] == "Ada Seat"

    second = await register(game["client"])
    taken = await game["client"].post("/join", headers=hdr(second["token"]),
                                      json={"join_code": f"{code}-{seats[0]}"})
    assert taken.status_code == 400 and "already been used" in taken.json()["detail"]
    # The holder can come back with the bare class code (already a member).
    assert (await game["client"].post("/join", headers=hdr(first["token"]),
                                      json={"join_code": code})).status_code == 200

    view = (await _iget(game, "roster")).json()
    claimed = next(s for s in view["seats"] if s["seat"] == seats[0])
    assert claimed["claimed"] and claimed["merchant"] == "Ada Seat"
    assert view["counts"]["seats_claimed"] == 1
    # A claimed seat cannot be revoked; an unused one can.
    view = (await _ipost(game, "roster", {"revoke_seats": seats})).json()
    assert [s["seat"] for s in view["seats"]] == [seats[0]]
    # An unknown class code still gets the ordinary answer.
    nope = await game["client"].post("/join", headers=hdr(second["token"]),
                                     json={"join_code": "deadbeef-ABCDEF"})
    assert nope.status_code == 400 and "no world" in nope.json()["detail"]


async def test_the_demo_world_keeps_its_roster_open(game):
    async def mark(db, world):
        world.config = {**(world.config or {}), "is_demo": True}
    await _with_world(game, mark)
    r = await _ipost(game, "roster", {"mode": "emails"})
    assert r.status_code == 400 and "demo" in r.json()["detail"]


# -- suspected second accounts --------------------------------------------------------

async def _trade(db, world, buyer, seller, price, qty, day):
    db.add(DbTrade(world_id=world.id, good_id="grain", buyer_player_id=buyer,
                   seller_player_id=seller, price=price, qty=qty, world_day=day))


async def test_the_feed_names_an_account_that_only_feeds_another(game):
    main, alt, honest = game["students"]

    async def history(db, world):
        world.world_day = 6
        # The alt: every deal is with the main account, three days running...
        for day in (3, 4, 5):
            await _trade(db, world, _pid(main), _pid(alt), 5, 10, day)
        db.add(EconEvent(world_id=world.id, world_day=5, kind="shop_visit_bought",
                         actor_player_id=_pid(alt),
                         payload={"seller_id": str(_pid(main)), "good": "bread",
                                  "qty": 1, "price": 180, "total": 180}))
        # ... it has answered nothing and has been emptied.
        alt_row = await db.get(Player, _pid(alt))
        alt_row.coins = 0
        for inv in (await db.scalars(select(Inventory).where(
                Inventory.player_id == alt_row.id))).all():
            inv.qty = 0
        # The honest student trades with the main account too, and with the
        # alt once, but studies and still owns their endowment.
        await _trade(db, world, _pid(honest), _pid(main), 8, 6, 4)
        await _trade(db, world, _pid(honest), _pid(alt), 8, 1, 4)
        honest_row = await db.get(Player, _pid(honest))
        await record_evidence(db, world, honest_row, "ch2-scarcity", 100, "check", "q1")
    await _with_world(game, history)

    feed = (await _iget(game, "feed")).json()
    assert feed["roster_mode"] == "open"
    alts = feed["suspected_alts"]
    assert [a["player_id"] for a in alts] == [alt["player_id"]]
    hit = alts[0]
    assert hit["counterpart"]["player_id"] == main["player_id"]
    assert hit["severity"] == "alert"                      # idle AND emptied
    assert hit["deals"] == 4 and hit["coppers"] == 3 * 50 + 180
    assert hit["paid"] == 180 and hit["received"] == 150
    assert (hit["day_lo"], hit["day_hi"]) == (3, 5)
    assert hit["share"] >= 0.8
    text = " ".join(hit["reasons"])
    assert "answered no check" in text and "worth 0 coppers" in text
    assert hit["summary"].startswith("Student 1 may be a second account for Student 0")
    # The instructor sees who they are; nothing here reaches a student route.
    assert hit["email"] and hit["counterpart"]["email"]


async def test_an_ordinary_trading_pair_is_not_flagged(game):
    a, b, _ = game["students"]

    async def history(db, world):
        world.world_day = 6
        for day in (3, 4, 5):
            await _trade(db, world, _pid(a), _pid(b), 8, 10, day)
        for student in (a, b):
            row = await db.get(Player, _pid(student))
            await record_evidence(db, world, row, "ch2-scarcity", 100, "check", "q1")
    await _with_world(game, history)
    # Both deal only with each other, but both study and both are solvent.
    assert (await _iget(game, "feed")).json()["suspected_alts"] == []


def _visit(world, buyer, seller, good, price, qty, day):
    """What services/shopfront.visit_buy records for the buyer."""
    return EconEvent(world_id=world.id, world_day=day, kind="shop_visit_bought",
                     actor_player_id=buyer,
                     payload={"seller_id": str(seller), "good": good, "qty": qty,
                              "price": price, "total": price * qty})


async def test_two_deals_are_enough_when_they_are_a_round_trip_at_a_loss(game):
    """The Shop Row hand-over needs only two deals: the second account buys a
    good at the top of the band and sells it straight back near the bottom."""
    main, alt, honest = game["students"]

    async def history(db, world):
        world.world_day = 6
        db.add(_visit(world, _pid(alt), _pid(main), "garments", 182, 1, 5))
        db.add(_visit(world, _pid(main), _pid(alt), "garments", 103, 1, 5))
        # The main account studies; the second one has done nothing else.
        row = await db.get(Player, _pid(main))
        await record_evidence(db, world, row, "ch2-scarcity", 100, "check", "q1")
        # Two deals at one price between two other students are just trade.
        db.add(_visit(world, _pid(honest), _pid(main), "bread", 150, 1, 5))
    await _with_world(game, history)

    alts = (await _iget(game, "feed")).json()["suspected_alts"]
    assert [a["player_id"] for a in alts] == [alt["player_id"]]
    hit = alts[0]
    assert hit["deals"] == 2 and hit["round_trip_loss"] == 79
    assert (hit["paid"], hit["received"]) == (182, 103)
    assert any("bought garments from Student 0 at 182 coppers and sold garments back at 103 "
               "(79 coppers handed over that way)" in r for r in hit["reasons"])


async def test_two_deals_at_a_fair_price_are_not_a_hand_over(game):
    main, alt, _ = game["students"]

    async def history(db, world):
        world.world_day = 6
        # Bought and sold back at the same tag, and a pair where the "loss"
        # is pocket change: neither is flagged on two deals.
        db.add(_visit(world, _pid(alt), _pid(main), "garments", 150, 1, 5))
        db.add(_visit(world, _pid(main), _pid(alt), "garments", 145, 1, 5))
    await _with_world(game, history)
    assert (await _iget(game, "feed")).json()["suspected_alts"] == []


async def test_a_roster_marks_a_suspect_who_is_not_on_it(game):
    main, alt, _ = game["students"]

    async def history(db, world):
        for day in (1, 1, 1):
            await _trade(db, world, _pid(main), _pid(alt), 6, 10, day)
        row = await db.get(Player, _pid(alt))
        row.coins = 0
        for inv in (await db.scalars(select(Inventory).where(
                Inventory.player_id == row.id))).all():
            inv.qty = 0
    await _with_world(game, history)
    await _ipost(game, "roster", {"mode": "emails", "add_emails": [main["email"]]
                                  if "email" in main else "someone@test.edu"})
    hit = (await _iget(game, "feed")).json()["suspected_alts"][0]
    assert any("not on the class roster" in r for r in hit["reasons"])


# -- evidence by source ---------------------------------------------------------------

async def test_the_heatmap_and_gradebook_say_where_evidence_came_from(game):
    alice, bob, _ = game["students"]

    async def study(db, world):
        a = await db.get(Player, _pid(alice))
        b = await db.get(Player, _pid(bob))
        await record_evidence(db, world, a, "ch2-scarcity", 100, "check", "q1")
        await record_evidence(db, world, a, "ch2-scarcity", 0, "shop_rush", "rq:1")
        await record_evidence(db, world, a, "ch3-equilibrium", 100, "forecast", "fc:1", 0.5)
        await record_evidence(db, world, a, "ch3-equilibrium", 100, "forecast", "fc:1:call", 0.3)
        await record_evidence(db, world, b, "ch2-scarcity", 100, "shop_rush", "rq:2")
    await _with_world(game, study)

    heat = (await _iget(game, "heatmap")).json()
    assert heat["evidence"] == {"check": 1, "rush": 2, "forecast": 2}
    assert set(heat["evidence_names"]) == {"check", "rush", "forecast"}
    by_lo = {lo["id"]: lo for lo in heat["los"]}
    assert by_lo["ch2-scarcity"]["evidence"] == {"check": 1, "rush": 2, "forecast": 0}
    assert by_lo["ch3-equilibrium"]["evidence"] == {"check": 0, "rush": 0, "forecast": 2}
    assert by_lo["ch2-opportunity-cost"]["evidence"] == {"check": 0, "rush": 0, "forecast": 0}
    # A rush question and a forecast move the same estimate the grid shows.
    assert by_lo["ch3-equilibrium"]["assessed"] == 1 and by_lo["ch2-scarcity"]["assessed"] == 2
    assert all(s["player_id"] for s in heat["students"])

    rows = {r["player_id"]: r for r in (await _iget(game, "gradebook")).json()}
    assert rows[alice["player_id"]]["evidence"] == {"check": 1, "rush": 1, "forecast": 2}
    assert rows[bob["player_id"]]["evidence"] == {"check": 0, "rush": 1, "forecast": 0}
    assert rows[game["students"][2]["player_id"]]["evidence"] == {"check": 0, "rush": 0,
                                                                 "forecast": 0}
    assert rows[alice["player_id"]]["mastery"] > 0
    # The export's columns are pinned.
    csv = (await _iget(game, "gradebook.csv")).text
    assert "evidence" not in csv.split("\n")[0]


# -- the playbook reads the v2 game ---------------------------------------------------

async def _resolved_forecast(db, world, day, picks, metric=None):
    """One resolved Call It question with a keyed misconception chip."""
    row = Forecast(
        world_id=world.id, world_day=day, template="drought_grain",
        lo_id="ch3-shift-vs-movement", good_id="grain", state="resolved",
        spec={"kicker": "The drought", "prompt": "Where will grain close?",
              "reasons": [{"id": "r1", "text": "Less grain reaches the market, so the price rises."},
                          {"id": "r2", "text": "A drought hurts farmers, so the price must fall."}],
              "key": {"r1": {"supports": "up", "score": 100},
                      "r2": {"supports": "down", "score": 0}},
              **({"metric": metric} if metric else {})},
        outcome={"option": "up", "label": "Higher", "actual": 14, "base": 5,
                 "explanation": "Grain closed at 14 (yesterday 5). The price rose."})
    db.add(row)
    await db.flush()
    for player_id, pick, reason, correct in picks:
        db.add(ForecastPick(world_id=world.id, forecast_id=row.id, player_id=player_id,
                            world_day=day, pick=pick, confidence=1, reason=reason,
                            correct=correct))
    return row


async def test_the_playbook_reports_call_it_the_shop_floor_and_evidence(game):
    a, b, c = (_pid(s) for s in game["students"])

    async def week(db, world):
        world.world_day = 9                      # week 2 = days 8..14
        await _resolved_forecast(db, world, 8, [(a, "up", "r1", True),
                                                (b, "down", "r2", False),
                                                (c, "down", "r2", False)])
        now = datetime.now(timezone.utc)
        for player_id, correct in ((a, True), (b, False), (b, True)):
            db.add(RushSession(
                world_id=world.id, player_id=player_id, world_day=8,
                ordinal=1 if correct else 2, status="finished", started_at=now,
                units=4, revenue=120, walked=3,
                question={"lo_id": "ch5-total-revenue", "answer": 0},
                answer_choice=0 if correct else 1, answer_correct=correct))
        player = await db.get(Player, a)
        world.world_day = 8
        await record_evidence(db, world, player, "ch5-total-revenue", 100, "shop_rush", "rq:1")
        await record_evidence(db, world, player, "ch3-shift-vs-movement", 100, "forecast", "fc")
        world.world_day = 9
        db.add(ScheduledEvent(world_id=world.id, world_day=16, kind="supply_shock",
                              params={"good": "grain", "headline": "Drought! The fields crack."}))
        # A lesson's later steps carry no Crier headline of their own.
        db.add(ScheduledEvent(world_id=world.id, world_day=15, kind="repeal_floor",
                              params={"good": "wool"}))
    await _with_world(game, week)

    pb = (await _iget(game, "playbook", params={"week": 2})).json()
    f = pb["forecasts"][0]
    assert (f["day"], f["calls"], f["right"]) == (8, 3, 1)
    assert f["split"] == {"up": 1, "down": 2}
    assert f["misconception"] == {
        "text": "A drought hurts farmers, so the price must fall.", "count": 2}
    assert f["lo_short"] == "Shift vs. movement"
    shop = pb["shop"]
    assert (shop["rushes"], shop["students"], shop["walked"]) == (3, 2, 9)
    assert (shop["answered"], shop["correct"]) == (3, 2)
    assert shop["weakest"]["short"] == "Revenue test"
    assert pb["evidence"] == {"check": 0, "rush": 1, "forecast": 1}

    md = pb["markdown"]
    assert "## Call It: what the class predicted" in md
    assert "the answer was “Higher” (5 → 14). 1 of 3 students called it." in md
    assert "Most common unsound reason (2 students): “A drought hurts farmers" in md
    assert "## On the shop floor" in md and "3 Shop Rushes by 2 students" in md
    assert "answered correctly 2 times out of 3 (67%)" in md
    assert "1 Shop Rush question and 1 Call It record" in md
    # The class's most-missed forecast becomes the first discussion question.
    assert pb["discussion_questions"][0].startswith("Day 8, Call It (The drought, grain)")
    assert "Why is it tempting, and where does it fail?" in pb["discussion_questions"][0]
    # Next week's calendar is read from the world, not asserted from memory.
    # (The standard script books its own week-3 beats; the one added above is among them.)
    first = pb["suggested_next"][0]
    assert first.startswith("Already on the calendar for week 3: day ")
    assert "day 16 (“Drought! The fields crack.”)" in first
    assert "day 15 (the wool floor is withdrawn)" in first    # said in words, not as a headline
    # v2 vocabulary: no v1 mechanics in the standing prompts.
    assert "charter-holder" not in md and "the tape" not in md


async def test_a_price_forecast_names_its_figure_and_a_clean_miss_reads_sensibly(game):
    """Call It settles a price question on the day's volume-weighted price,
    which can differ from the close the Dashboard charts: the playbook says
    which figure it is quoting. And "0 of 3 called it. What separated the
    students who called it..." is not a question."""
    a, b, c = (_pid(s) for s in game["students"])

    async def week(db, world):
        world.world_day = 9
        row = await _resolved_forecast(db, world, 8, [(a, "down", "r1", False),
                                                      (b, "down", "r1", False),
                                                      (c, "down", "r1", False)],
                                       metric="close")
        assert row.spec["metric"] == "close"
    await _with_world(game, week)

    pb = (await _iget(game, "playbook", params={"week": 2})).json()
    assert pb["forecasts"][0]["metric"] == "close" and pb["forecasts"][0]["right"] == 0
    md = pb["markdown"]
    assert ("the answer was “Higher” (day price 5 → 14 coppers). "
            "None of the 3 students who answered called it.") in md
    assert playbook_svc.DAY_PRICE_NOTE in md
    q = pb["discussion_questions"][0]
    assert "none of the 3 students who answered called it." in q
    assert "What separated" not in q
    assert q.endswith("What did the class expect to happen, and what did the market do instead?")


def test_every_forecast_metric_has_words_for_its_figure():
    from app.services import forecast as forecast_svc

    assert set(forecast_svc.UNITS) <= set(playbook_svc.FIGURE_WORDS)
    f = {"outcome": {"label": "More", "base": 12, "actual": 30}, "metric": "volume"}
    assert playbook_svc._outcome_phrase(f) == "the answer was “More” (12 → 30 units traded)"


async def test_a_visitors_forecast_does_not_count_in_the_class_split(game):
    a, b, _ = (_pid(s) for s in game["students"])

    async def week(db, world):
        world.world_day = 9
        (await db.get(Player, b)).is_visitor = True
        await _resolved_forecast(db, world, 8, [(a, "up", "r1", True),
                                                (b, "down", "r2", False)])
    await _with_world(game, week)
    f = (await _iget(game, "playbook", params={"week": 2})).json()["forecasts"][0]
    assert (f["calls"], f["right"]) == (1, 1) and f["misconception"] is None


def test_tidy_markdown_joins_wrapped_lines_and_drops_stray_asterisks():
    wrapped = ("# Lecture Playbook\n*Elasticity (Ch. 5)*\n\n## The week\n"
               "- The weakest spots: **Elasticity drivers (59%)** and **Scarcity &\n"
               "  choice (63%)** are aimed at.\n"
               "- Bread spiked the day *before* the drought, ***twice*** over.\n"
               "1. A stray * here and one at the end*\n\n"
               "A paragraph that was wrapped\nover two lines.\n"
               "* a star bullet with __underscores__ and snake_case_kept")
    tidy = playbook_svc.tidy_markdown(wrapped)
    lines = tidy.split("\n")
    assert lines[0] == "# Lecture Playbook" and lines[1] == "*Elasticity (Ch. 5)*"
    assert ("- The weakest spots: **Elasticity drivers (59%)** and "
            "**Scarcity & choice (63%)** are aimed at.") in lines
    assert "- Bread spiked the day *before* the drought, **twice** over." in lines
    assert "A paragraph that was wrapped over two lines." in lines
    assert "- a star bullet with **underscores** and snake_case_kept" in lines
    html = markdown_to_html(tidy)
    assert "*" not in html
    assert "<b>Scarcity &amp; choice (63%)</b>" in html and "<i>before</i>" in html
    # The old renderer input, for the record: the same text unwrapped by hand
    # is what the preview used to get wrong.
    # ... and the renderer itself no longer lets a literal asterisk through.
    assert "*" not in markdown_to_html(wrapped)


def test_detector_kinds_are_shown_in_words():
    md = "- **Day 17** (price_spike): Grain spiked.\n- **Day 20** (market_concentration): x"
    shown = playbook_svc.present(md)
    assert "- **Day 17** (Price spike): Grain spiked." in shown
    assert "(Market concentration)" in shown
    assert playbook_svc.kind_label("repeal_ceiling") == "Repeal ceiling"


class _WrappingModel:
    """A polish that hard-wraps and leaves an unpaired asterisk, as models do."""

    def __init__(self):
        self.messages = self

    async def create(self, **kw):
        class _Block:
            type = "text"
            text = ("# Lecture Playbook — Week 1\n\n## What happened\n"
                    "- **Day 2** (price_spike): Grain spiked, **well\n"
                    "  above** its average.*\n")

        class _Response:
            content = [_Block()]
        return _Response()


async def test_a_polished_playbook_still_reaches_the_brief_without_stray_symbols(
        game, monkeypatch):
    monkeypatch.setattr(playbook_svc, "_client", lambda: _WrappingModel())
    digest_svc._CACHE.clear()
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        msg = await digest_svc.build_digest(db, world, 1)
    assert "- **Day 2** (Price spike): Grain spiked, **well above** its average." in msg.text
    assert "*" not in msg.html and "<b>well above</b>" in msg.html
    # No key: the same route, the unpolished playbook, the same guarantee.
    monkeypatch.setattr(playbook_svc, "_client", lambda: None)
    digest_svc._CACHE.clear()
    r = await _iget(game, "digest/preview")
    assert r.status_code == 200 and "Lecture Playbook" in r.json()["markdown"]
    assert "*" not in r.json()["html"]


# -- the week's price story on the v2 price scale -------------------------------------

async def _snap(db, world, good, day, close, volume=10, unfilled=0):
    db.add(PriceSnapshot(world_id=world.id, good_id=good, world_day=day, close=close,
                         open=close, high=close, low=close, volume=volume,
                         unfilled_demand=unfilled))


async def test_the_weeks_mover_is_the_move_that_mattered_not_the_cheapest_wobble(game):
    async def prices(db, world):
        world.world_day = 8
        for day, grain, bread, herbs in ((1, 5, 150, 20), (4, 6, 165, 30), (7, 7, 185, 40)):
            await _snap(db, world, "grain", day, grain, volume=200)   # +40%, two coppers
            await _snap(db, world, "bread", day, bread, volume=12)    # +23%, 35 coppers
            await _snap(db, world, "herbs", day, herbs, volume=0)     # +100%, never traded
    await _with_world(game, prices)
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        mover = await digest_svc.week_mover(db, world, 1)
        line = await digest_svc._week_mover(db, world, 1)
        digest_svc._CACHE.clear()
        msg = await digest_svc.build_digest(db, world, 1)
    assert mover["good"] == "bread" and (mover["first"], mover["last"]) == (150, 185)
    assert line == "**Bread** climbed 23% this week (150 → 185)"
    assert msg.subject.endswith("Week 1: Bread up 23%")
    assert "**Bread** climbed 23% this week (150 → 185)." in msg.text


async def test_a_week_of_small_moves_has_no_price_story(game):
    async def prices(db, world):
        world.world_day = 8
        for day, grain in ((1, 5), (7, 7)):
            await _snap(db, world, "grain", day, grain, volume=300)
    await _with_world(game, prices)
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        assert await digest_svc.week_mover(db, world, 1) is None


async def test_the_catalog_carries_each_goods_price_scale(game):
    async def prices(db, world):
        await _snap(db, world, "bread", 1, 171)
    await _with_world(game, prices)
    cat = (await _iget(game, "interventions")).json()
    goods = {g["id"]: g for g in cat["goods"]}
    assert goods["bread"]["anchor"] == T.GOODS["bread"].anchor
    assert goods["bread"]["last_close"] == 171
    assert goods["grain"]["last_close"] == T.GOODS["grain"].anchor      # no close yet
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        assert (cat["day"], cat["week"]) == (world.world_day, 2)


# -- the intervention preview -----------------------------------------------------------

async def _preview(game, kind, params):
    r = await _ipost(game, "interventions/preview", {"kind": kind, "params": params})
    assert r.status_code == 200, r.text
    return r.json()["preview"]


async def test_the_preview_states_the_effect_in_this_worlds_figures(game):
    async def prices(db, world):
        await _snap(db, world, "garments", 1, 160)
        await _snap(db, world, "bread", 1, 150)
        world.market_rules = {**(world.market_rules or {}), "floors": {"wool": 9}}
    await _with_world(game, prices)

    tax = await _preview(game, "tax", {"good": "garments", "per_unit": 20})
    assert "pay 20 coppers on every unit sold" in tax and "12% of the last close (160)" in tax
    # Whether a control binds is read from the last close, not asserted.
    binding = await _preview(game, "price_ceiling", {"good": "bread", "price": 120})
    assert "below its last close (150), so it will bind" in binding
    slack = await _preview(game, "price_ceiling", {"good": "bread", "price": 200})
    assert "above its last close (150), so it will not bind unless the price rises" in slack
    floor = await _preview(game, "price_floor", {"good": "bread", "price": 200})
    assert "so it will bind: buyers thin out" in floor
    # A repeal says what is in force, and says so when nothing is.
    assert "Removes the floor on wool (9 coppers)" in await _preview(
        game, "repeal_floor", {"good": "wool"})
    assert "No ceiling is in force on bread" in await _preview(
        game, "repeal_ceiling", {"good": "bread"})
    assert "Each of the 3 merchants in this world receives 50 coppers (150 in all)" in \
        await _preview(game, "stimulus", {"amount": 50})


async def test_the_preview_never_raises_and_never_writes(game):
    from app.services import interventions as int_svc

    # What the handler would refuse, the preview explains.
    assert (await _preview(game, "tax", {"good": "garments", "per_unit": -5})) == \
        "This cannot run as entered: a tax cannot be less than 0."
    assert "unknown good" in await _preview(game, "tax", {"good": "nope", "per_unit": 1})
    assert "Unknown intervention" in await _preview(game, "nope", {})
    # Every kind in the catalog answers with a sentence, filled in or not.
    full = {"good": "grain", "goods": ["garments"], "price": 9, "per_unit": 2, "days": 3,
            "price_mult": 1.5, "qty_mult": 0.5, "per_player_per_day": 3, "closed": True,
            "licenses": 2, "auction_id": "a1", "amount": 10, "divest_fraction": 0.5, "fine": 5,
            "player_id": game["students"][0]["player_id"]}
    for kind in int_svc.CATALOG:
        for params in ({}, full):
            text = await _preview(game, kind, params)
            assert len(text) > 20 and text.endswith("."), (kind, params, text)
    # Instructor copy: plain, no aside to the reader.
    assert "annoyed" not in await _preview(game, "price_ceiling", {"good": "bread", "price": 1})
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        rules = world.market_rules or {}
        assert not rules.get("taxes") and not rules.get("ceilings")
        assert (await db.scalars(select(Intervention).where(
            Intervention.world_id == world.id))).all() == []


# -- lessons ------------------------------------------------------------------------

async def test_a_lesson_previews_its_exact_steps(game):
    async def prices(db, world):
        await _snap(db, world, "wool", 1, 10)
    await _with_world(game, prices)
    out = (await _iget(game, "lessons")).json()
    day = out["day"]
    by_id = {l["id"]: l for l in out["lessons"]}
    assert set(by_id) == {"ceiling_shortage", "shortage_today", "floor_surplus", "tax_wedge",
                          "commons_rescue"}
    floor = by_id["floor_surplus"]
    assert floor["available"] and floor["unavailable_reason"] is None
    assert [(s["day"], s["when"], s["kind"]) for s in floor["steps"]] == [
        (day, "now", "price_floor"), (day + 4, f"at the close of day {day + 4}", "repeal_floor")]
    assert floor["steps"][0]["params"] == {"good": "wool", "price": 15}
    assert "Last close 10, so the floor is 15 coppers." in floor["steps"][0]["what"]
    assert floor["ends_day"] == day + 4 and floor["watch"] and floor["debrief"]
    ceiling = by_id["ceiling_shortage"]
    assert [s["kind"] for s in ceiling["steps"]] == ["supply_shock", "price_ceiling",
                                                     "repeal_ceiling"]
    # A preview changes nothing.
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        assert not (world.market_rules or {}).get("floors")
    # A student cannot see or start one.
    student = hdr(game["students"][0]["token"])
    base = f"/worlds/{game['world_id']}/instructor/lessons"
    assert (await game["client"].get(base, headers=student)).status_code == 403
    assert (await game["client"].post(base, headers=student,
                                      json={"lesson_id": "floor_surplus"})).status_code == 403


async def test_starting_a_lesson_runs_the_first_step_and_schedules_the_rest(game):
    day = (await _iget(game, "lessons")).json()["day"]
    r = await _ipost(game, "lessons", {"lesson_id": "floor_surplus"})
    out = r.json()
    assert r.status_code == 200, r.text
    assert [e["kind"] for e in out["executed"]] == ["price_floor"]
    assert [(s["day"], s["kind"]) for s in out["scheduled"]] == [(day + 4, "repeal_floor")]
    floor_price = out["executed"][0]["params"]["price"]
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        assert world.market_rules["floors"] == {"wool": floor_price}
        beats = (await db.scalars(select(ScheduledEvent).where(
            ScheduledEvent.world_id == world.id, ScheduledEvent.kind == "repeal_floor"))).all()
        assert [(b.world_day, b.executed) for b in beats] == [(day + 4, False)]
        runs = (await db.scalars(select(Intervention).where(
            Intervention.world_id == world.id, Intervention.kind == "price_floor"))).all()
        assert len(runs) == 1                                  # an ordinary intervention
    # The students read it as Crier news; the feed lists it.
    feed = (await _iget(game, "feed")).json()
    assert feed["interventions"][0]["kind"] == "price_floor"

    # A second click does not stack a second floor and a second repeal.
    again = await _ipost(game, "lessons", {"lesson_id": "floor_surplus"})
    assert again.status_code == 400 and "still playing out" in again.json()["detail"]
    view = {l["id"]: l for l in (await _iget(game, "lessons")).json()["lessons"]}
    assert not view["floor_surplus"]["available"]
    # the floor in force is the lesson's own: it is "running", not a conflict
    assert view["floor_surplus"]["running"] and view["floor_surplus"]["conflicts"] == []

    # The scheduled repeal fires at the close that ends its day.
    for _ in range(5):
        assert (await _ipost(game, "close-day")).status_code == 200
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        assert not (world.market_rules or {}).get("floors")
        assert world.world_day == day + 5


async def test_a_lesson_is_refused_whole_when_it_cannot_run(game):
    assert (await _ipost(game, "lessons", {"lesson_id": "nope"})).status_code == 400
    day = (await _iget(game, "lessons")).json()["day"]
    past = await _ipost(game, "lessons", {"lesson_id": "floor_surplus", "start_day": day - 1})
    assert past.status_code == 400 and "today or on a future" in past.json()["detail"]

    async def week_one(db, world):
        world.current_week = 1
    await _with_world(game, week_one)
    view = {l["id"]: l for l in (await _iget(game, "lessons")).json()["lessons"]}
    assert not view["tax_wedge"]["available"]
    assert "not traded until week 2" in view["tax_wedge"]["unavailable_reason"]
    r = await _ipost(game, "lessons", {"lesson_id": "tax_wedge"})
    assert r.status_code == 400
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        assert not (world.market_rules or {}).get("taxes")
        assert (await db.scalars(select(ScheduledEvent).where(
            ScheduledEvent.world_id == world.id, ScheduledEvent.kind == "tax"))).all() == []


async def test_the_dashboard_reports_every_rule_in_force(game):
    """The chips under World vitals read these: a closed fishery, a quota, a
    soot levy and a drought are in force as much as a ceiling is."""
    assert (await _ipost(game, "lessons", {"lesson_id": "commons_rescue"})).status_code == 200
    for kind, params in (("fishing_quota", {"per_player_per_day": 2}),
                         ("smog_tax", {"per_unit": 3}),
                         ("supply_shock", {"good": "grain", "price_mult": 1.6, "qty_mult": 0.45,
                                           "days": 4, "gather_mult": 0.45})):
        r = await _ipost(game, "interventions", {"kind": kind, "params": params})
        assert r.status_code == 200, r.text
    world = (await _iget(game, "dashboard")).json()["world"]
    assert world["fishing_rules"] == {"closed": True, "quota": 2}
    assert world["market_rules"]["smog_tax_per_unit"] == 3
    drought = world["market_rules"]["yields"]["grain"]
    assert drought["mult"] == 0.45 and drought["until"] == world["day"] + 4
    assert world["roster_mode"] == "open"


async def test_a_lesson_can_be_booked_for_a_later_day(game):
    day = (await _iget(game, "lessons")).json()["day"]
    preview = (await _iget(game, "lessons", params={"start_day": day + 2})).json()
    commons = next(l for l in preview["lessons"] if l["id"] == "commons_rescue")
    assert [s["day"] for s in commons["steps"]] == [day + 2, day + 4, day + 4]
    out = (await _ipost(game, "lessons", {"lesson_id": "commons_rescue",
                                          "start_day": day + 2})).json()
    assert out["executed"] == [] and len(out["scheduled"]) == 3
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        assert not (world.fishing_rules or {}).get("closed")


# -- the demo world's curated playbook and brief --------------------------------------

async def _scripted_demo(game, *, with_beats: bool = True, unfilled: int = 9):
    """A small demo world four weeks in: the drought on day 16, the Bread
    Decree on day 18, its repeal on day 21 and the quiet spell on day 24, with
    this world's own (deliberately odd) prices."""
    async def build(db, world):
        world.config = {**(world.config or {}), "is_demo": True}
        world.current_week, world.world_day = 4, 25
        grain = {14: 6, 15: 6, 16: 7, 17: 13, 18: 19, 19: 17, 20: 16, 21: 15}
        bread = {14: 151, 15: 158, 16: 163, 17: 211, 18: 237,
                 19: 163, 20: 163, 21: 163, 22: 229, 23: 214, 24: 201}
        for day, close in grain.items():
            await _snap(db, world, "grain", day, close, volume=40)
        for day, close in bread.items():
            capped = 19 <= day <= 21
            await _snap(db, world, "bread", day, close, volume=2 if capped else 6,
                        unfilled=unfilled if capped else 0)
        for day, close in {21: 188, 22: 186, 23: 185, 24: 181, 25: 149}.items():
            await _snap(db, world, "garments", day, close)
        if with_beats:
            for day, kind, params in (
                    (16, "supply_shock", {"good": "grain"}),
                    (18, "price_ceiling", {"good": "bread", "anchor": "pre_shock"}),
                    (21, "repeal_ceiling", {"good": "bread"}),
                    (24, "demand_shock", {"goods": ["tools", "garments"]})):
                db.add(Intervention(world_id=world.id, kind=kind, params=params,
                                    world_day=day, crier_copy="News."))
    await _with_world(game, build)


async def test_the_demo_playbook_is_curated_prose_around_this_worlds_figures(game):
    await _scripted_demo(game)
    pb = (await _iget(game, "playbook", params={"week": 3})).json()
    assert pb["canned"] is True and pb["week"] == 3
    md = pb["markdown"]
    story = md.split("## The week in one paragraph\n")[1].split("\n")[0]
    # Every figure is this world's: the cap is the last close on or before the
    # drought (163), the peak is the best free close (237 on day 18), and the
    # capped days are 19 to 21 (2 loaves and 9 unfilled a day).
    assert "close of day 16" in story
    assert "Grain, 7 coppers that day, closed as high as 19 on day 18." in story
    assert "from 163 to 237 by day 18" in story
    assert "capped bread at its old price of 163" in story
    assert "Over the 3 capped days 6 loaves changed hands and demand for 27 more went unfilled" in story
    assert "repealed at the close of day 21" in story
    assert "Bread closed at 229 the next day." in story
    assert "- **Days 19 to 21**: 6 loaves sold at the cap, demand for 27 more unfilled." in md
    assert "against a cap of 163" in md
    # The v1 figures and mechanics are gone.
    for stale in ("456", "103 →", "136", "Charter Choice", "120 coppers to build"):
        assert stale not in md
    # The live sections are still there, and nothing was polished by a model.
    assert "## Misconceptions to address" in md or "## Suggested next moves" in md
    assert "*" not in markdown_to_html(md)

    wk4 = (await _iget(game, "playbook", params={"week": 4})).json()
    assert wk4["canned"] is True
    assert "## The week so far" in wk4["markdown"]
    assert "A quiet spell began at the close of day 24" in wk4["markdown"]
    assert "Garments, 181 before it, have closed as low as 149 since." in wk4["markdown"]
    assert "Bread closes at 229 (the cap was 163)" in wk4["markdown"]
    # A week with no curated copy is the live playbook.
    wk2 = (await _iget(game, "playbook", params={"week": 2})).json()
    assert "canned" not in wk2


async def test_a_curated_sentence_is_dropped_when_its_premise_is_false(game):
    await _scripted_demo(game, unfilled=0)
    md = (await _iget(game, "playbook", params={"week": 3})).json()["markdown"]
    assert "went unfilled" not in md.split("## What happened")[0]
    assert "with no demand left unfilled: ask whether the cap was binding at all" in md
    assert "Was the ceiling binding?" in md


async def test_the_demo_falls_back_to_the_live_playbook_without_its_script(game):
    await _scripted_demo(game, with_beats=False)
    for week in (3, 4):
        pb = (await _iget(game, "playbook", params={"week": week})).json()
        assert "canned" not in pb and "Lecture Playbook" in pb["markdown"]
        assert "The week in one paragraph" not in pb["markdown"]


async def test_the_demo_brief_agrees_with_the_live_tabs(game):
    await _scripted_demo(game)
    digest_svc._CACHE.clear()
    out = (await _iget(game, "digest/preview")).json()          # week 3
    assert out["to"] == "you@your-university.edu" and out["enabled"] is True
    assert out["attachments"] == ["agora-gradebook-week3.csv"]
    md = out["markdown"]
    assert "capped bread at its old price of 163" in md          # the curated playbook inside
    assert "*" not in out["html"]
    # The sixty-second version is computed from the same tables as the tabs.
    grades = (await _iget(game, "gradebook")).json()
    part = sum(r["participation"] for r in grades) / len(grades)
    mastery = sum(r["mastery"] for r in grades) / len(grades)
    assert f"- {len(grades)} students · participation {part:.0%} · mastery {mastery:.0%}." in md
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        mover = await digest_svc.week_mover(db, world, 3)
    assert f"**{mover['name']}** climbed {mover['pct']:.0%} this week " \
           f"({mover['first']} → {mover['last']})." in md
    assert out["subject"].endswith(f"{mover['name']} up {mover['pct']:.0%}")
    # The demo never sends.
    sent = await _ipost(game, "digest/send")
    assert sent.status_code == 400


async def test_the_briefs_weakest_objectives_are_the_playbooks(game):
    """Week 3's brief, read in week 4, must not name a week-4 objective that
    the week-3 playbook below it never mentions."""
    a, b, _ = game["students"]

    async def study(db, world):
        world.current_week, world.world_day = 4, 25
        for student in (a, b):
            row = await db.get(Player, _pid(student))
            await record_evidence(db, world, row, "ch7-average-cost", 0, "check", "q")   # week 4
            await record_evidence(db, world, row, "ch3-equilibrium", 40, "check", "q")   # week 2
    await _with_world(game, study)
    digest_svc._CACHE.clear()
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        msg = await digest_svc.build_digest(db, world, 3)
    fast = msg.text.split("# Lecture Playbook")[0]
    assert "Weakest objective: Equilibrium (" in fast
    assert "Marginal vs. average" not in msg.text
    assert "**Equilibrium** (class average" in msg.text
