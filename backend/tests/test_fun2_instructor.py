"""Fun-loop round 2, the instructor's side and Pip: one test (or a few) per
playtest finding.

The Monday Brief is clean HTML with a table, callouts and a check-in list that
is never left out; a forecast an intervention landed on is voided, not blamed
on the class; a sunk-cost answer earns no credit; a disengagement alert names
people and clears when they are back; a roster cannot be switched on empty by
one tap; the playbook has no placeholder and no advice for a lesson already
running, and is polished once, not on every view; participation
discriminates and the weights can be seen and changed; a lesson preview names
what would confound it; Pip can see today's letter and the student's own till.
"""
from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models import (
    CheckAttempt,
    DetectedMoment,
    EconEvent,
    Forecast,
    ForecastPick,
    Intervention,
    MasteryEstimate,
    Player,
    PlayerDayStat,
    PriceSnapshot,
    World,
)
from app.pedagogy import checkin, grades, playbook as playbook_svc, tutor
from app.pedagogy.bank import QUESTIONS
from app.services import digest as digest_svc
from app.services import forecast as forecast_svc
from app.services import honours as honours_svc
from app.services.email import markdown_to_html

from tests.conftest import hdr

pytestmark = pytest.mark.anyio


@pytest.fixture()
def anyio_backend():
    return "asyncio"


def _inst(game) -> dict:
    return hdr(game["instructor"]["token"])


async def _iget(game, path: str):
    r = await game["client"].get(f"/worlds/{game['world_id']}/instructor/{path}",
                                 headers=_inst(game))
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


def _week_day(world) -> int:
    """A day inside the world's current week (the playbook's window)."""
    return (world.current_week - 1) * 7 + 1


# -- finding 3: the brief is HTML, not Markdown ---------------------------------------------------

BRIEF_MD = """## Call It: what the class predicted

| Day | Prompt | Good | Answer |
|---|---|---|---|
| 17 | Grain is short | bread | About the same |
| 18 | The decree | bread | Fewer |

> **Teaching hook:** Put the two days side by side.

- **Day 15** (market_concentration): one seller held most of the grain.
- **Day 17** (price_spike): flour spiked.
"""


def _assert_clean_brief_html(html: str) -> None:
    """What a mail client must never be shown."""
    assert "| ---" not in html and "|---" not in html and "---|" not in html
    assert "&gt; " not in html and "\n&gt;" not in html
    assert "**" not in html
    assert not re.search(r"\([a-z]+(?:_[a-z]+)+\)", html), "a snake_case kind in parentheses"
    assert not re.search(r"<p[^>]*>\s*\|", html), "a table row printed as a paragraph"


def test_the_brief_renders_a_table_and_callouts_and_names_kinds_in_words():
    html = markdown_to_html(playbook_svc.present(BRIEF_MD))
    _assert_clean_brief_html(html)
    assert html.count("<table") == 1 and html.count("<tr") == 3
    assert "<th" in html and "Grain is short" in html
    assert "<b style='letter-spacing:0.04em'>Teaching hook.</b> Put the two days" in html
    assert "border-left:4px solid" in html                    # a styled callout, not a quote mark
    assert "(Market concentration)" in html and "(Price spike)" in html


def test_a_table_that_arrives_on_one_line_is_still_a_table():
    one_line = "| Day | Good | |---|---| | 17 | bread | | 18 | flour |"
    html = markdown_to_html(playbook_svc.present(one_line))
    _assert_clean_brief_html(html)
    assert "<table" in html and html.count("<tr") == 3


async def test_the_real_brief_has_no_raw_markdown_or_code_names(game):
    async def seed(db, world):
        db.add(DetectedMoment(world_id=world.id, world_day=_week_day(world), kind="price_spike",
                              severity="notable", summary="Flour spiked to 130.",
                              payload={"good": "flour"}))
        db.add(DetectedMoment(world_id=world.id, world_day=_week_day(world),
                              kind="market_concentration", severity="alert",
                              summary="One seller holds most of the grain.",
                              payload={"good": "grain"}))
    await _edit(game, seed)
    digest_svc._CACHE.clear()
    out = await _iget(game, "digest/preview?week=2")
    _assert_clean_brief_html(out["html"])
    assert "(Price spike)" in out["html"] and "(Market concentration)" in out["html"]
    assert "price_spike" not in out["markdown"]


# -- finding 4: "Check in with" is always there, with a reason ------------------------------------

async def test_the_brief_names_who_to_check_in_with_and_why(game):
    quiet, weak, fine = game["students"]

    async def seed(db, world):
        world.world_day = 12
        world.current_week = 2
        for s in game["students"]:
            p = await db.get(Player, _pid(s))
            p.last_active_day = 12
        (await db.get(Player, _pid(quiet))).last_active_day = 6
        for s, score in ((quiet, 800), (fine, 850), (weak, 300)):
            db.add(MasteryEstimate(world_id=world.id, player_id=_pid(s),
                                   lo_id="ch3-equilibrium", score=score, attempts=4))
        for n in range(3):
            db.add(CheckAttempt(world_id=world.id, player_id=_pid(weak), question_id=f"q{n}",
                                world_day=11, answer="1", correct=False, score=0))
    await _edit(game, seed)
    digest_svc._CACHE.clear()
    out = await _iget(game, "digest/preview?week=2")
    block = out["markdown"].split("### Check in with")[1].split("\n\n")[0]
    assert "no activity since day 6 (6 days)" in block
    # Both mastery figures, each named (stage 5: the heatmap said 65 and the
    # gradebook 58 for one student, with nothing to say why).
    assert "mastery 30% on what is assessed (class 65%)" in block
    assert "graded with blanks as 0" in block and "equilibrium 30%" in block
    assert "last 3 tutor checks wrong" in block
    assert block.count("\n- ") == 2                       # the third student is fine
    assert re.search(r"<h3[^>]*>Check in with</h3>", out["html"])
    # The console's card and the feed carry the same people.
    week = await _iget(game, "this-week")
    card = next(i for i in week["items"] if i["key"] == "check_in")
    assert {s["player_id"] for s in card["students"]} == {quiet["player_id"], weak["player_id"]}
    assert all(s["nudge"]["subject"] and "Hi " in s["nudge"]["body"] for s in card["students"])
    feed = await _iget(game, "feed")
    assert {s["player_id"] for s in feed["check_in"]} == {quiet["player_id"], weak["player_id"]}


async def test_when_nobody_needs_a_word_the_brief_says_so(game):
    async def seed(db, world):
        for s in game["students"]:
            (await db.get(Player, _pid(s))).last_active_day = world.world_day
    await _edit(game, seed)
    digest_svc._CACHE.clear()
    out = await _iget(game, "digest/preview?week=1")
    block = out["markdown"].split("### Check in with")[1].split("\n\n")[0]
    assert "Nobody this week" in block
    week = await _iget(game, "this-week")
    card = next(i for i in week["items"] if i["key"] == "check_in")
    assert card["students"] == [] and card["title"] == "Nobody needs a nudge this week"


def test_a_nudge_is_about_what_the_instructor_can_see():
    quiet = checkin.nudge_email("Econ 101", {"merchant": "Diego R.", "inactive_days": 6,
                                             "last_active_day": 19, "reasons": ["no activity"]})
    assert "quiet since day 19" in quiet["body"] and quiet["body"].startswith("Hi Diego,")
    rush = checkin.nudge_email("Econ 101", {
        "merchant": "Lena F.", "inactive_days": 0, "reasons": ["no Shop Rush in 8 days"],
        "weakest": {"short": "Shift vs. movement", "pct": 30}})
    assert "Shop Rush" in rush["body"] and "shift vs. movement" not in rush["body"]
    weak = checkin.nudge_email("Econ 101", {
        "merchant": "Grace C.", "inactive_days": 0,
        "reasons": ["mastery 56% (class 76%), price elasticity 16%"],
        "weakest": {"short": "Price elasticity", "pct": 16}})
    assert "price elasticity" in weak["body"]
    for mail in (quiet, rush, weak):
        assert "grade" not in mail["body"].lower() and "—" not in mail["body"]


# -- finding 5: a Call It result does not contradict itself ---------------------------------------

def test_a_price_settled_on_no_trades_does_not_claim_an_average():
    spec = {"good_name": "Medicine", "base": 154, "metric": "close"}
    thin = forecast_svc._actual_line(spec, 142, "close")
    assert "average" in thin and "too few units" in thin      # says why there is no average
    assert "the average of the day's trades by units" not in thin
    full = forecast_svc._actual_line(spec, 142, "vwap")
    assert "the average of the day's trades by units" in full


def test_about_the_same_is_never_one_copper_wide_on_a_quiet_day():
    # A flat week: every recent day-to-day swing is a copper or none.
    up_at, down_at = forecast_svc.thresholds("close", 0.05, 154, [154, 155, 154, 154, 153, 154],
                                             quiet=True)
    assert up_at - 154 >= 154 * forecast_svc.QUIET_BAND_MIN - 1
    assert 154 - down_at >= 154 * forecast_svc.QUIET_BAND_MIN - 1
    assert (up_at - 1) - (down_at + 1) >= 8, (up_at, down_at)


# -- finding 6: an intervention that lands mid-question voids it ----------------------------------

async def _open_price_question(db, world, good: str = "bread") -> Forecast:
    row = Forecast(
        world_id=world.id, world_day=world.world_day, template="drought_downstream",
        good_id=good, lo_id="ch3-shift-vs-movement", state="open",
        spec={"kicker": "Grain is short", "prompt": "Where will bread settle today?",
              "metric": "close", "good_id": good, "good_name": "Bread", "base": 200,
              "up_at": 220, "down_at": 180,
              "options": [{"id": "up", "label": "Higher"}, {"id": "same", "label": "About the same"},
                          {"id": "down", "label": "Lower"}],
              "reasons": [{"id": "r1", "text": "Dearer grain makes dearer bread."}],
              "key": {"r1": {"supports": "up", "score": 100}}})
    db.add(row)
    await db.flush()
    return row


async def test_a_ceiling_that_lands_mid_question_voids_it_and_nobody_is_blamed(game):
    a, b, _ = game["students"]

    async def seed(db, world):
        world.world_day = 9                                    # inside week 2, the playbook's window
        row = await _open_price_question(db, world)
        for s in (a, b):
            db.add(ForecastPick(world_id=world.id, forecast_id=row.id, player_id=_pid(s),
                                world_day=world.world_day, pick="up", confidence=2,
                                reason="r1"))
        db.add(PriceSnapshot(world_id=world.id, good_id="bread", world_day=world.world_day,
                             close=200, volume=4))
        # The instructor caps bread an hour after the question went up.
        db.add(Intervention(world_id=world.id, world_day=world.world_day, kind="price_ceiling",
                            params={"good": "bread", "price": 200},
                            crier_copy="The Royal Granary decrees: bread shall not exceed its old price!",
                            created_at=datetime.now(timezone.utc) + timedelta(hours=1)))
        await db.flush()
        await forecast_svc.resolve_day(db, world)
        return row.id
    fid = await _edit(game, seed)

    async def read(db, world):
        row = await db.get(Forecast, fid)
        picks = (await db.scalars(select(ForecastPick).where(
            ForecastPick.forecast_id == fid))).all()
        pb = await playbook_svc.build_playbook(db, world, world.current_week, polish=False)
        return row.state, row.outcome, [p.correct for p in picks], pb
    state, outcome, marks, pb = await _edit(game, read)
    assert state == "void"
    assert marks == [None, None]                               # nobody marked wrong
    assert "not your reasoning" in outcome["explanation"]
    assert outcome["confound"]["kind"] == "price_ceiling"
    assert pb["forecasts"] == []                               # not in the class's record
    assert [c["day"] for c in pb["confounded"]] == [outcome["confound"]["day"]]
    assert "not graded on the outcome" in pb["markdown"]
    assert "not the students' reasoning" in pb["markdown"]
    assert not any("Grain is short" in q for q in pb["discussion_questions"])


async def test_an_intervention_already_in_force_does_not_void_the_question(game):
    async def seed(db, world):
        db.add(Intervention(world_id=world.id, world_day=world.world_day, kind="price_ceiling",
                            params={"good": "bread", "price": 200}, crier_copy="Capped.",
                            created_at=datetime.now(timezone.utc) - timedelta(hours=3)))
        row = await _open_price_question(db, world)
        row.created_at = datetime.now(timezone.utc)
        return await forecast_svc.confound_for(db, world, row)
    assert await _edit(game, seed) is None


# -- finding 7: the sunk-cost answer earns no credit ----------------------------------------------

def _shutdown_free():
    return next(q for q in QUESTIONS.values() if q.kind == "free" and q.trap)


async def test_a_sunk_cost_answer_is_caught_without_a_model(game, monkeypatch):
    monkeypatch.setattr(tutor, "_client", lambda: None)
    q = _shutdown_free()
    world = World(id=uuid.uuid4(), config={})
    score, feedback = await tutor.grade_free_text(
        world, q, "Because it already paid for the oven, so it has to keep baking to get "
                  "that money back")
    assert score <= tutor.TRAP_MAX_SCORE
    assert feedback.startswith(tutor.TRAP_OPENER)
    assert tutor.free_band(score, feedback)["id"] == "trap"
    # The right idea is still credited, and an answer that names the trap to
    # reject it is not caught by the trap words.
    good, _ = await tutor.grade_free_text(
        world, q, "Tonight's sales still cover the flour, and the rent is owed either way.")
    assert good >= 60


def test_the_header_over_a_written_answer_agrees_with_its_mark():
    assert tutor.free_band(40)["header"] != "Most of the way there"
    assert tutor.free_band(40)["id"] == "partial"
    assert tutor.free_band(65)["id"] == "nearly"
    assert tutor.free_band(10)["id"] == "miss"
    assert tutor.free_band(10, tutor.TRAP_OPENER + " Look at tonight only.")["id"] == "trap"


def test_the_shutdown_rubric_keeps_fixed_costs_out_of_tonights_decision():
    q = _shutdown_free()
    assert "avoid" in q.rubric and "owed whether it bakes or not" in q.rubric
    assert "labor you'd pay anyway" not in q.rubric
    assert "NO CREDIT" in tutor.GRADER_SYSTEM and "0 to 15" in tutor.GRADER_SYSTEM
    assert "sunk-cost" in q.trap


# -- finding 8: a disengagement alert is about people ---------------------------------------------

async def test_a_disengagement_alert_names_people_and_clears_when_they_are_back(game):
    gone, _, _ = game["students"]

    async def seed(db, world):
        world.world_day = 12
        for s in game["students"]:
            (await db.get(Player, _pid(s))).last_active_day = 12
        p = await db.get(Player, _pid(gone))
        p.last_active_day = 5
        m = DetectedMoment(
            world_id=world.id, world_day=12, kind="disengagement", severity="info",
            summary=f"1 student has been inactive for five days or more: {p.merchant_name}",
            payload={"count": 1, "players": [{"player_id": str(p.id),
                                               "merchant": p.merchant_name,
                                               "last_active_day": 5}]})
        db.add(m)
        await db.flush()
        return str(m.id)
    mid = await _edit(game, seed)
    card = next(m for m in (await _iget(game, "feed"))["moments"] if m["id"] == mid)
    assert not card["summary"].endswith("..")
    assert card["resolved"] is False and card["handled"] is False
    [row] = card["students"]
    assert row["player_id"] == gone["player_id"] and row["last_active_day"] == 5
    assert row["inactive_days"] == 7 and row["back"] is False
    assert row["email"] and row["nudge"]["body"].startswith("Hi ")

    out = await _ipost(game, f"moments/{mid}/handled", {"handled": True})
    assert out["handled"] is True
    card = next(m for m in (await _iget(game, "feed"))["moments"] if m["id"] == mid)
    assert card["handled"] is True

    async def back(db, world):
        (await db.get(Player, _pid(gone))).last_active_day = 12
    await _edit(game, back)
    card = next(m for m in (await _iget(game, "feed"))["moments"] if m["id"] == mid)
    assert card["resolved"] is True and card["students"][0]["back"] is True


async def test_marking_an_alert_handled_is_refused_across_worlds(game):
    await _ipost(game, f"moments/{uuid.uuid4()}/handled", {"handled": True}, expect=400)


# -- finding 9: a roster is never switched on empty by one tap ------------------------------------

async def test_an_empty_allow_list_cannot_be_switched_on_by_accident(game):
    r = await game["client"].post(f"/worlds/{game['world_id']}/instructor/roster",
                                  headers=_inst(game), json={"mode": "emails"})
    assert r.status_code == 400 and "empty" in r.json()["detail"]
    assert (await _iget(game, "roster"))["mode"] == "open"        # nothing changed
    r = await game["client"].post(f"/worlds/{game['world_id']}/instructor/roster",
                                  headers=_inst(game), json={"mode": "codes"})
    assert r.status_code == 400
    # The list can be built while joining is still open, then switched on.
    out = await _ipost(game, "roster", {"list_current": True})
    assert out["mode"] == "open" and out["counts"]["listed_emails"] == 3
    out = await _ipost(game, "roster", {"mode": "emails"})
    assert out["mode"] == "emails"
    # Closing joining on purpose is still possible, with a plain yes.
    await _ipost(game, "roster", {"mode": "open"})
    await _ipost(game, "roster", {"remove_emails": [e["email"] for e in out["emails"]]})
    out = await _ipost(game, "roster", {"mode": "emails", "allow_empty": True})
    assert out["mode"] == "emails" and out["counts"]["listed_emails"] == 0


async def test_a_roster_file_from_an_lms_is_imported_as_it_is(game):
    text = ("Student,ID,SIS Login ID,Email\n"
            "\"Okafor, Amara\",1001,aokafor,Amara.Okafor@agora-u.edu\n"
            "\"Reyes, Diego\",1002,dreyes,diego.reyes@agora-u.edu\n"
            "Points Possible,,,\n"
            "\"Reyes, Diego\",1002,dreyes,diego.reyes@agora-u.edu\n")
    out = await _ipost(game, "roster", {"import_text": text})
    assert out["imported"] == {"found": 2, "added": 2}
    assert [e["email"] for e in out["emails"]] == ["amara.okafor@agora-u.edu",
                                                   "diego.reyes@agora-u.edu"]
    assert out["mode"] == "open"


# -- finding 10: the playbook has no placeholder and no stale advice ------------------------------

async def test_a_quiet_week_has_no_placeholder_line(game):
    async def read(db, world):
        return await playbook_svc.build_playbook(db, world, world.current_week, polish=False)
    pb = await _edit(game, read)
    assert "Day - (-)" not in pb["markdown"] and "Day -" not in pb["markdown"]
    assert "No market signals were flagged this week" in pb["markdown"]


def test_a_scheduled_repeal_reads_as_a_repeal():
    assert playbook_svc._beat_words("tax", {"good": "garments", "per_unit": 0}) == \
        "the garments tax is lifted"
    assert playbook_svc._beat_words("tax", {"good": "garments", "per_unit": 23}) == \
        "a tax on garments begins"
    assert playbook_svc._beat_words("repeal_ceiling", {"good": "bread"}) == \
        "the bread ceiling is repealed"
    assert playbook_svc._beat_words("subsidy", {"good": "wool", "per_unit": 0}) == \
        "the wool subsidy ends"


async def test_a_running_lesson_is_reported_as_running_not_suggested_again(game):
    async def to_week_4(db, world):
        world.current_week = 4
        world.world_day = 24
    await _edit(game, to_week_4)
    before = await _iget(game, "playbook?week=4")
    assert any("A per-unit tax and who bears it" in s for s in before["suggested_next"])
    await _ipost(game, "lessons", {"lesson_id": "tax_wedge"})
    after = await _iget(game, "playbook?week=4")
    nxt = after["suggested_next"]
    assert nxt[0].startswith("Running now: the lesson “A per-unit tax and who bears it”")
    assert "garments close" in nxt[0] and "through day 27" in nxt[0]
    assert not any(s.startswith("If elasticity is still a weak objective") for s in nxt)
    assert after["lessons_running"][0]["id"] == "tax_wedge"
    # The lesson's own tax is not reported back to the instructor as a clash.
    view = next(x for x in (await _iget(game, "lessons"))["lessons"] if x["id"] == "tax_wedge")
    assert view["running"] is True
    assert not any("already taxed" in c for c in view["conflicts"])
    week = await _iget(game, "this-week")
    card = next(i for i in week["items"] if i["key"] == "lesson")
    assert card["title"].startswith("Lesson running")


# -- finding 11: participation discriminates; the weights are visible and can be changed ----------

def test_participation_is_days_played_not_points_pooled():
    # One enormous day does not pay for a silent fortnight.
    assert grades.participation_share([60] + [0] * 13, 5) == pytest.approx(0.1)
    # Five full days in seven is all of it; two days off a week cost nothing.
    assert grades.participation_share([6, 6, 6, 6, 6, 0, 0], 5) == 1.0
    # Half a day's play is half a day's credit.
    assert grades.participation_share([3] * 7, 5) == pytest.approx(0.7)
    assert grades.participation_share([], 5) == 0.0


async def test_the_grade_weights_can_be_seen_and_changed(game):
    busy, idle, _ = game["students"]

    async def seed(db, world):
        for day in range(1, 8):
            db.add(PlayerDayStat(world_id=world.id, player_id=_pid(busy), world_day=day,
                                 coins=0, net_worth=0, participation=8))
            db.add(PlayerDayStat(world_id=world.id, player_id=_pid(idle), world_day=day,
                                 coins=0, net_worth=0, participation=6 if day <= 2 else 0))
    await _edit(game, seed)
    settings = await _iget(game, "grade-settings")
    assert settings["weights"] == {"participation": 0.5, "mastery": 0.5}
    assert settings["participation"]["days_per_week"] == 5 and "100%" in settings["participation"]["rule"]
    rows = {r["player_id"]: r for r in await _iget(game, "gradebook")}
    assert rows[busy["player_id"]]["participation"] == 1.0
    assert rows[idle["player_id"]]["participation"] == pytest.approx(0.4)
    assert rows[idle["player_id"]]["days_active"] == 2 and rows[idle["player_id"]]["days_open"] == 7

    out = await _ipost(game, "grade-weights", {"participation": 0.2, "mastery": 0.8,
                                               "participation_days_per_week": 2})
    assert out["settings"]["weights"] == {"participation": 0.2, "mastery": 0.8}
    rows = {r["player_id"]: r for r in await _iget(game, "gradebook")}
    assert rows[idle["player_id"]]["participation"] == 1.0          # two days a week asked
    assert rows[idle["player_id"]]["grade"] == pytest.approx(
        0.2 * 1.0 + 0.8 * rows[idle["player_id"]]["mastery"], abs=0.002)
    await _ipost(game, "grade-weights", {"participation": 0, "mastery": 0}, expect=400)


async def test_the_exports_are_in_percent_with_a_login_id_and_a_canvas_layout(game):
    r = await game["client"].get(f"/worlds/{game['world_id']}/instructor/gradebook.csv",
                                 headers=_inst(game))
    head, first = r.text.strip().split("\n")[:2]
    assert head.split(",")[:7] == ["student", "email", "login_id", "section",
                                   "participation_pct", "mastery_pct", "grade_pct"]
    cells = first.split(",")
    assert cells[2] == cells[1].split("@")[0] and cells[3]
    assert all(0 <= float(x) <= 100 for x in cells[4:7])
    r = await game["client"].get(
        f"/worlds/{game['world_id']}/instructor/gradebook.csv?format=canvas", headers=_inst(game))
    lines = r.text.strip().split("\n")
    assert lines[0].startswith("Student,ID,SIS User ID,SIS Login ID,Section,")
    assert lines[1].startswith("Points Possible,")


# -- finding 16: a playbook view never waits on the model -----------------------------------------

class _CountingPolish:
    def __init__(self):
        self.calls = 0

    async def __call__(self, md, db=None, world=None):
        self.calls += 1
        return md.replace("# Lecture Playbook", "# Lecture Playbook (written)")


async def test_the_polished_playbook_is_written_once_and_kept(game, monkeypatch):
    polish = _CountingPolish()
    monkeypatch.setattr(playbook_svc, "_polish", polish)
    monkeypatch.setattr(playbook_svc, "_client", lambda: object())
    playbook_svc._POLISHED.clear()

    first = await _iget(game, "playbook")
    assert polish.calls == 0                                   # a view never calls the model
    assert first["polished"] is False and first["can_polish"] is True

    written = await _ipost(game, "playbook/polish")
    assert polish.calls == 1 and written["polished"] is True
    assert "(written)" in written["markdown"]

    again = await _iget(game, "playbook")
    assert polish.calls == 1                                   # served from the store
    assert again["polished"] is True and again["can_polish"] is False
    assert again["markdown"] == written["markdown"]
    await _ipost(game, "playbook/polish")
    assert polish.calls == 1                                   # same notes: nothing to write

    await _ipost(game, "playbook/polish", {"fresh": True})
    assert polish.calls == 2                                   # the instructor asked

    async def news(db, world):
        db.add(DetectedMoment(world_id=world.id, world_day=_week_day(world), kind="price_spike",
                              severity="notable", summary="Flour spiked to 130.", payload={}))
    await _edit(game, news)
    changed = await _iget(game, "playbook")
    assert changed["polished"] is False and changed["can_polish"] is True   # the inputs changed
    assert changed["notes_hash"] != again["notes_hash"]
    assert polish.calls == 2


# -- finding 18: a lesson preview names what would confound it ------------------------------------

async def test_a_lesson_preview_warns_of_a_shock_on_its_good_and_offers_another(game):
    async def shock(db, world):
        world.current_week = 4
        from app.services import interventions as int_svc

        await int_svc.execute(db, world, "demand_shock",
                              {"goods": ["garments"], "price_mult": 0.8, "qty_mult": 0.6,
                               "days": 3})
    await _edit(game, shock)
    view = next(x for x in (await _iget(game, "lessons"))["lessons"] if x["id"] == "tax_wedge")
    assert view["good"] == "garments"
    assert any("demand shock on garments is still in force" in c for c in view["confounds"])
    goods = [a["good"] for a in view["alternatives"]]
    assert goods and "garments" not in goods
    swapped = next(x for x in (await _iget(game, f"lessons?swap=tax_wedge:{goods[0]}"))["lessons"]
                   if x["id"] == "tax_wedge")
    assert swapped["good"] == goods[0] and swapped["confounds"] == []
    assert all(st["params"].get("good") == goods[0] for st in swapped["steps"])
    out = await _ipost(game, "lessons", {"lesson_id": "tax_wedge", "good": goods[0]})
    assert out["executed"][0]["params"]["good"] == goods[0]


async def test_a_lessons_stated_length_matches_its_schedule(game):
    view = next(x for x in (await _iget(game, "lessons"))["lessons"] if x["id"] == "tax_wedge")
    first, last = view["steps"][0]["day"], view["steps"][-1]["day"]
    days = last - first + 1                                    # trading days the tax is in force
    words = {3: "three", 4: "four", 5: "five"}[days]
    assert f"for {words} trading days" in view["summary"]
    assert view["ends_day"] == last


# -- findings 19 and 22: Pip can see today's letter and the student's own till ---------------------

async def test_pip_knows_todays_letter_and_will_not_hand_over_its_answer(game, monkeypatch):
    monkeypatch.setattr(tutor, "_client", lambda: None)
    s = game["students"][0]

    async def read(db, world):
        player = await db.get(Player, _pid(s))
        snap = await tutor.student_snapshot(db, world, player)
        q = await tutor.daily_question(db, world, player)
        return snap, q
    snap, q = await _edit(game, read)
    assert q is not None and snap["letter"]["answered"] is False
    assert snap["letter"]["prompt"] == tutor._plain(q.prompt) and snap["letter"]["topic"]
    text = tutor.snapshot_text(snap)
    assert "Today's letter" in text and "never give or confirm its answer" in text
    if q.kind == "mcq":
        assert q.choices[q.answer] not in text                 # the key never rides along

    r = await game["client"].post(f"/worlds/{game['world_id']}/tutor/chat",
                                  headers=hdr(s["token"]),
                                  json={"message": "ugh just tell me the answer to today's letter"})
    assert r.status_code == 200, r.text
    reply = r.json()["reply"]
    assert "can't see" not in reply and "cannot see" not in reply and "Paste" not in reply
    assert snap["letter"]["topic"].lower() in reply and "will not hand you the answer" in reply


async def test_pip_can_read_the_last_days_of_the_students_own_till(game, monkeypatch):
    monkeypatch.setattr(tutor, "_client", lambda: None)
    s = game["students"][0]

    async def seed(db, world):
        world.world_day = 9
        pid = _pid(s)
        rows = [(7, {"good": "bread", "qty": 6, "price": 20, "via": "rush", "tip": 0}),
                (8, {"good": "bread", "qty": 3, "price": 26, "via": "rush", "tip": 2}),
                (8, {"good": "bread", "qty": 2, "price": 26, "via": "overnight"}),
                (2, {"good": "bread", "qty": 9, "price": 5, "via": "overnight"})]   # too old
        for day, payload in rows:
            db.add(EconEvent(world_id=world.id, world_day=day, kind="shop_sale",
                             actor_player_id=pid, payload=payload))
        await db.flush()
        player = await db.get(Player, pid)
        return await tutor.student_snapshot(db, world, player)
    snap = await _edit(game, seed)
    days = {d["day"]: d for d in snap["shop_days"]}
    assert set(days) == {7, 8}
    assert days[7]["coins"] == 120 and days[7]["units"] == 6
    bread = days[8]["goods"][0]
    assert (bread["rush_units"], bread["night_units"], bread["tags"]) == (3, 2, [26])
    # numbers round: the 2 in tips are on top of the takings, said once and apart
    assert days[8]["coins"] == 3 * 26 + 2 * 26 and days[8]["tips"] == 2
    text = tutor.snapshot_text(snap)
    assert "Day 7: 6 bread sold at 20 for 120 coppers" in text
    assert ("Day 8: 5 bread sold at 26 for 130 coppers (3 in the rush, 2 overnight or to "
            "visitors); 130 coppers in all, plus 2 in tips on top.") in text

    r = await game["client"].post(
        f"/worlds/{game['world_id']}/tutor/chat", headers=hdr(s["token"]),
        json={"message": "I raised my bread tag yesterday and sold fewer loaves but I'm not "
                         "sure if I made more money. How do I tell?"})
    reply = r.json()["reply"]
    assert "120 coppers" in reply and "130 coppers" in reply and "2 in tips" in reply
    assert "don't have" not in reply and "do not have" not in reply


# -- finding 21: the appeal speaks to the student; every honour says how it is earned -------------

def test_an_appeal_reply_faces_the_student():
    assert tutor.to_second_person("The student overlooks that purchasing power fell.") == \
        "You overlook that purchasing power fell."
    assert tutor.to_second_person("Fair, but the student's reading skips the sellers.") == \
        "Fair, but your reading skips the sellers."
    assert "the student" not in tutor.to_second_person(
        "The student is right that prices rose; the student has missed why.").lower()
    assert "'you'" in tutor.APPEAL_SYSTEM and "never 'the student'" in tutor.APPEAL_SYSTEM


async def test_the_canned_appeal_reply_says_you(game, monkeypatch):
    """No key: the appeal is logged for a person and the note is to the student."""
    monkeypatch.setattr(tutor, "_client", lambda: None)
    s = game["students"][0]
    q = next(q for q in QUESTIONS.values() if q.kind == "mcq" and q.week <= 2)

    async def seed(db, world):
        wrong = (q.answer + 1) % len(q.choices)
        db.add(CheckAttempt(world_id=world.id, player_id=_pid(s), question_id=q.id,
                            world_day=world.world_day, answer=str(q.authored_index(wrong)),
                            correct=False, score=0))
        await db.flush()
        player = await db.get(Player, _pid(s))
        return await tutor.appeal_check(db, world, player, q.id,
                                        "I read the question as asking about the short run.")
    out = await _edit(game, seed)
    assert out["upheld"] is None
    assert "your reasoning" in out["feedback"] and "Your mark stands" in out["feedback"]
    assert "the student" not in out["feedback"].lower()


def test_every_honour_says_how_it_is_earned():
    from app.services import renown as renown_svc

    ids = set(getattr(renown_svc, "ACHIEVEMENTS", {})) or set(honours_svc.HINTS)
    missing = sorted(a for a in ids if a not in honours_svc.HINTS)
    assert not missing, missing
    for aid in ("lighthouse_patron", "lighthouse_founder", "market_wars_champion",
                "wars_best_rush", "wars_best_forecaster", "wars_best_steward"):
        hint = honours_svc.HINTS[aid]
        assert hint != honours_svc.GENERIC_HINT and len(hint.split()) >= 6


# -- finding 15: the console shows what is worth the instructor's time this week ------------------

async def test_this_week_is_three_or_four_things_with_minutes_and_a_place_to_go(game):
    week = await _iget(game, "this-week")
    keys = [i["key"] for i in week["items"]]
    assert keys == ["brief", "lesson", "check_in", "objective"]
    assert all(i["tab"] in {"playbook", "interventions", "dashboard", "feed", "heatmap"}
               for i in week["items"])
    assert week["minutes"] == sum(i["minutes"] for i in week["items"]) <= 45
    lesson = week["items"][1]
    assert lesson["lesson_id"] == "floor_surplus" and "one-click lesson" in lesson["title"]
    assert not any("((" in i["detail"] or "))" in i["detail"] for i in week["items"])
    # A student cannot read it.
    r = await game["client"].get(f"/worlds/{game['world_id']}/instructor/this-week",
                                 headers=hdr(game["students"][0]["token"]))
    assert r.status_code in (401, 403)


def test_a_grade_is_read_whichever_end_the_score_is_on():
    """The live grader answered the sunk-cost answer with the trap sentence
    first and "Score: 8|" last; that reply must not fall through to keywords."""
    assert tutor.parse_grade("85|Right on the mechanism.") == (85, "Right on the mechanism.")
    late = ("That's the trap this question is about. The oven's cost is already spent."
            "\n\nScore: 8|")
    score, feedback = tutor.parse_grade(late)
    assert score == 8 and feedback.startswith(tutor.TRAP_OPENER) and "Score" not in feedback
    assert tutor.parse_grade("Close, name who is rationed. | 55") == \
        (55, "Close, name who is rationed.")
    assert tutor.parse_grade("140|over the top")[0] == 100
    with pytest.raises(ValueError):
        tutor.parse_grade("I would rather not say.")
