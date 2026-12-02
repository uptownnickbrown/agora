"""Every model route against the shapes the 5.5 models actually return.

The 5.5 models think by default, so a reply can open with a (blank) thinking
block, stop at max_tokens before any text, or come back as a refusal. Each
route must show the model's text when there is text, and its canned fallback
for everything else: a refusal, a cut-off reply, an API error, no API key, and
an exhausted daily budget. Nothing here talks to the network.
"""
import json
import uuid
from types import SimpleNamespace

import anthropic
import httpx
import pytest

from app.config import get_settings
from app.models import Player, World
from app.pedagogy import llm
from app.pedagogy import playbook as playbook_svc
from app.pedagogy import tutor as tutor_svc
from app.pedagogy.bank import LEARNING_OBJECTIVES, QUESTIONS
from app.services import caravan as caravan_svc
from app.services import crier as crier_svc
from tests.conftest import hdr, pos_of

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


# -- a stand-in client ------------------------------------------------------------------------

def _thinking():
    return SimpleNamespace(type="thinking", thinking="", signature="sig")


def _response(scenario: str, text: str):
    usage = SimpleNamespace(input_tokens=1200, output_tokens=300, cache_read_input_tokens=0,
                            cache_creation_input_tokens=0)
    if scenario == "thinking_first":
        return SimpleNamespace(content=[_thinking(), SimpleNamespace(type="text", text=text)],
                               stop_reason="end_turn", usage=usage)
    if scenario == "refusal":
        return SimpleNamespace(content=[], stop_reason="refusal", usage=usage,
                               stop_details=SimpleNamespace(category="general_harms"))
    if scenario == "max_tokens":
        return SimpleNamespace(content=[_thinking()], stop_reason="max_tokens", usage=usage)
    raise AssertionError(scenario)


class FakeClient:
    def __init__(self, scenario: str, text: str = ""):
        self.scenario, self.text = scenario, text
        self.calls: list[dict] = []
        self.messages = self

    def with_options(self, **kw):
        return self

    async def create(self, **kw):
        self.calls.append(kw)
        if self.scenario == "error":
            raise anthropic.APITimeoutError(request=httpx.Request("POST", "https://api.invalid"))
        return _response(self.scenario, self.text)


SCENARIOS = ("thinking_first", "refusal", "max_tokens", "error", "no_key", "budget")


def _world_stub():
    return SimpleNamespace(id=uuid.uuid4(), world_day=3, config={})


def _exhaust(world):
    tutor_svc._record_usage(world, llm.daily_cap_micros(world))


# -- helpers for the routes that need a real world ------------------------------------------

def _u(game, tail):
    return f"/worlds/{game['world_id']}/{tail}"


async def _post(game, i, tail, body=None, who=None):
    who = who or game["students"][i]
    r = await game["client"].post(_u(game, tail), headers=hdr(who["token"]), json=body or {})
    assert r.status_code == 200, r.text
    return r.json()


async def _get(game, i, tail):
    r = await game["client"].get(_u(game, tail), headers=hdr(game["students"][i]["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _with_world(game, fn):
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            return await fn(db, world)


def _install(monkeypatch, module, attr, scenario, text):
    """Point a route's client seam at a fake for this scenario. Returns the
    fake, or None for "no_key" (the suite runs keyless, so the real seam
    already returns None)."""
    if scenario == "no_key":
        monkeypatch.setattr(module, attr, lambda: None)
        return None
    client = FakeClient("thinking_first" if scenario == "budget" else scenario, text)
    monkeypatch.setattr(module, attr, lambda: client)
    return client


# -- route by route ---------------------------------------------------------------------------

@pytest.mark.parametrize("scenario", SCENARIOS)
async def test_pip_chat(game, monkeypatch, scenario):
    text = "Elastic means buyers react a lot to a price change."
    client = _install(monkeypatch, tutor_svc, "_client", scenario, text)
    if scenario == "budget":
        await _with_world(game, lambda db, w: _async(_exhaust, w))
    out = await _post(game, 0, "tutor/chat", {"message": "what is elasticity?"})
    if scenario == "thinking_first":
        assert out["reply"] == text
        (call,) = client.calls
        assert call["model"] == get_settings().model_tutor
        assert call["messages"][-1]["role"] == "user"
        assert "temperature" not in call and "top_p" not in call
        assert call["output_config"]["effort"] == llm.ROUTES["pip_chat"].effort
    else:
        assert "Elasticity is how hard buyers react" in out["reply"]      # the canned reply
        if scenario == "budget":
            assert client.calls == []


@pytest.mark.parametrize("scenario", SCENARIOS)
async def test_grade(monkeypatch, scenario):
    world = _world_stub()
    q = SimpleNamespace(prompt="Why do prices differ between towns?",
                        rubric="Names transport cost or arbitrage.", keywords=("arbitrage",))
    client = _install(monkeypatch, tutor_svc, "_client", scenario, "85|Right on the mechanism.")
    if scenario == "budget":
        _exhaust(world)
    score, feedback = await tutor_svc.grade_free_text(world, q, "because of arbitrage")
    if scenario == "thinking_first":
        assert (score, feedback) == (85, "Right on the mechanism.")
        (call,) = client.calls
        assert call["model"] == get_settings().model_grader
        assert "thinking" not in call                                    # the grader thinks (adaptive is the default)
    else:
        assert (score, feedback) == (70, "A solid instinct. I can see the key idea in there.")
        if scenario == "budget":
            assert client.calls == []


@pytest.mark.parametrize("scenario", SCENARIOS)
async def test_refine(game, monkeypatch, scenario):
    # The first answer is marked by a model: a keyword guess is never recorded.
    monkeypatch.setattr(tutor_svc, "_client",
                        lambda c=FakeClient("thinking_first", "70|A fair start."): c)
    first = await _post(game, 0, "tutor/check", {"question_id": "w1-free-1",
                                                 "answer": "prices differ between towns"})
    assert first["counted"] is True and first["graded_by"] == "model"
    client = _install(monkeypatch, tutor_svc, "_client", scenario, "85|Right on the mechanism.")
    if scenario == "budget":
        await _with_world(game, lambda db, w: _async(_exhaust, w))
    out = await _post(game, 0, "tutor/check/refine",
                      {"question_id": "w1-free-1",
                       "answer": "goods move to where they are valued more, so prices converge"})
    if scenario == "thinking_first":
        assert out["counted"] is True and out["score"] == 85
        (call,) = client.calls
        roles = [m["role"] for m in call["messages"]]
        assert roles[0] == "user" and roles[-1] == "user"               # never a prefill
        assert call["model"] == get_settings().model_tutor
    else:
        assert out["counted"] is False and out["score"] == first["score"]   # the old mark stands
        if scenario == "budget" or scenario == "no_key":
            assert "away from his desk" in out["feedback"]
        else:
            assert "monocle fogged" in out["feedback"]


async def test_grade_text_without_a_score_falls_back_to_keywords(monkeypatch):
    q = SimpleNamespace(prompt="Why do prices differ between towns?",
                        rubric="Names transport cost or arbitrage.", keywords=("arbitrage",))
    client = FakeClient("thinking_first", "A thoughtful answer, well done.")
    monkeypatch.setattr(tutor_svc, "_client", lambda: client)
    score, _ = await tutor_svc.grade_free_text(_world_stub(), q, "because of arbitrage")
    assert score == 70 and len(client.calls) == 1


async def _answer_wrong(game, i=0) -> str:
    check = await _get(game, i, "tutor/check")
    if not check or not check.get("choices"):
        for lo, o in LEARNING_OBJECTIVES.items():
            if o.week <= 2:
                check = await _get(game, i, f"tutor/check?lo={lo}")
                if check.get("choices") and not check["question_id"].startswith("gen:"):
                    break
    q = QUESTIONS[check["question_id"]]
    wrong = (q.answer + 1) % len(q.choices)
    out = await _post(game, i, "tutor/check", {"question_id": q.id,
                                               "answer": pos_of(check, bank_index=wrong)})
    assert out["correct"] is False
    return q.id


@pytest.mark.parametrize("scenario", SCENARIOS)
async def test_appeal(game, monkeypatch, scenario):
    monkeypatch.setattr(tutor_svc, "_client", lambda: None)
    qid = await _answer_wrong(game)
    client = _install(monkeypatch, tutor_svc, "_client", scenario,
                      "92|Fair point: the wording allows that reading.")
    if scenario == "budget":
        await _with_world(game, lambda db, w: _async(_exhaust, w))
    out = await _post(game, 0, "tutor/check/refine",
                      {"question_id": qid,
                       "answer": "both readings hold here, and the stem says usually"})
    assert out["appeal"] is True
    if scenario == "thinking_first":
        assert out["upheld"] is True and out["score"] == 92
        assert out["feedback"] == "Fair point: the wording allows that reading."
        (call,) = client.calls
        assert call["model"] == get_settings().model_tutor
    else:
        assert out["upheld"] is None and "ledger for your instructor" in out["feedback"]
        if scenario == "budget":
            assert client.calls == []


_GEN = {
    "prompt": "Where does a market clear?",
    "choices": ["Where supply meets demand", "At the highest price", "At zero",
                "Wherever the Crown says"],
    "answer": 0, "explanation": "Both sides agree there.",
    "why_wrong": ["", "Few sellers would find takers there.",
                  "No seller would turn up at a price of zero.",
                  "Nobody decrees this price."],
}


@pytest.mark.parametrize("scenario", SCENARIOS)
async def test_generate(game, monkeypatch, scenario):
    client = _install(monkeypatch, tutor_svc, "_client", scenario, json.dumps(_GEN))
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        player = await db.get(Player, uuid.UUID(game["students"][0]["player_id"]))
        if scenario == "budget":
            _exhaust(world)
        out = await tutor_svc._generate_practice_question(
            db, world, player, LEARNING_OBJECTIVES["ch3-equilibrium"])
        await db.commit()
    if scenario == "thinking_first":
        assert out is not None and out["prompt"] == _GEN["prompt"]
        (call,) = client.calls
        assert call["output_config"]["format"]["type"] == "json_schema"
        assert call["output_config"]["effort"] == "medium"
    else:
        assert out is None                     # the caller falls back to the hand-written bank


async def _closed_day(game):
    r = await game["client"].post(_u(game, "instructor/close-day"),
                                  headers=hdr(game["instructor"]["token"]))
    assert r.status_code == 200, r.text
    return r.json()["world_day"]


@pytest.mark.parametrize("scenario", SCENARIOS)
async def test_crier_polish(game, monkeypatch, scenario):
    day = await _closed_day(game)
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        tpl = (await crier_svc.edition_row(db, world, day)).data["lead"]["template"]
    nums = " ".join(crier_svc._NUM.findall(tpl["headline"] + " " + tpl["lede"]))
    text = json.dumps({"headline": "The square speaks, politely",
                       "lede": f"A tidy close at the stalls, with the pigeons unbothered {nums}."})
    client = _install(monkeypatch, crier_svc, "_llm_client", scenario, text)
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        if scenario == "budget":
            _exhaust(world)
        changed = await crier_svc.polish(db, world, day)
        await db.commit()
        row = await crier_svc.edition_row(db, world, day)
    if scenario == "thinking_first":
        assert changed is True and row.data["lead"]["headline"] == "The square speaks, politely"
        (call,) = client.calls
        assert call["output_config"]["format"]["schema"]["required"] == ["headline", "lede"]
    else:
        assert changed is False and row.data["lead"]["headline"] == tpl["headline"]


_HAGGLE = {
    "persona": {"id": "vex", "full": "Grandmother Vex"}, "side": "npc_buys",
    "good_name": "grain", "qty": 2, "mood": "firm", "their_offer": 127, "your_ask": 190,
    "patience": 2, "patience_max": 3, "line": "127 is my number, poppet.", "state": "open",
}


@pytest.mark.parametrize("scenario", SCENARIOS)
async def test_caravan_line(monkeypatch, scenario):
    world = _world_stub()
    text = "Poppet, 127 is my number, and my hip agrees with it."
    client = _install(monkeypatch, caravan_svc, "_flavour_client", scenario, text)
    if scenario == "budget":
        _exhaust(world)
    # `flavoured` is the gate (key, budget, switch); `_ask_model` is the call.
    seam = caravan_svc._flavour_client()
    line = None
    if seam is not None and tutor_svc._budget_remaining(world) > 0:
        try:
            line = await caravan_svc._ask_model(seam, world, dict(_HAGGLE))
        except Exception:  # noqa: BLE001 - the caller keeps the canned line
            line = None
    if scenario == "thinking_first":
        assert line == text
        (call,) = client.calls
        assert call["model"] == get_settings().model_classify
    else:
        assert line is None                    # the canned line stays
        if scenario == "budget":
            assert client.calls == []


@pytest.mark.parametrize("scenario", SCENARIOS)
async def test_playbook(monkeypatch, scenario):
    world = _world_stub()
    md = "# Lecture Playbook, Week 1\n\n## What happened\n- Grain rose to 40 coppers."
    client = _install(monkeypatch, playbook_svc, "_client", scenario,
                      "# Lecture Playbook, Week 1\n\n## What happened\n- Grain rose to 40 coppers, "
                      "a fine hook for scarcity.")
    if scenario == "budget":
        _exhaust(world)
    out = await playbook_svc._polish(md, None, world)
    if scenario == "thinking_first":
        assert out.endswith("a fine hook for scarcity.")
        (call,) = client.calls
        assert call["model"] == get_settings().model_playbook
        assert "thinking" not in call                                  # Opus: effort only
    else:
        assert out is None                     # the caller serves the unpolished notes
        if scenario == "budget":
            assert client.calls == []


async def _async(fn, *a):
    return fn(*a)


# -- the shared layer --------------------------------------------------------------------------

def test_the_defaults_are_the_current_models():
    s = get_settings()
    assert (s.model_classify, s.model_grader, s.model_tutor, s.model_playbook) == (
        "claude-haiku-5-5", "claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5")


def test_thinking_off_is_spelled_per_model():
    off = llm.ROUTES["crier_polish"]
    assert llm._thinking_param(off, "claude-haiku-5-5") == {"type": "disabled"}
    assert llm._thinking_param(off, "claude-sonnet-5-5") == {"type": "between_tools"}
    assert llm._thinking_param(off, "claude-opus-5-5") is None
    assert llm._thinking_param(llm.ROUTES["pip_chat"], "claude-sonnet-5-5") is None
    # Haiku 4.5 has no effort parameter; pointing a setting back at it still works.
    kw = llm.request_for(off, "claude-haiku-4-5", system="s",
                         messages=[{"role": "user", "content": "x"}])
    assert "output_config" not in kw


def test_no_request_ends_on_an_assistant_turn_or_starts_on_one():
    route = llm.ROUTES["refine"]
    kw = llm.request_for(route, "claude-sonnet-5-5", system="s", messages=[
        {"role": "assistant", "content": "earlier reply"},
        {"role": "user", "content": "q"}])
    assert [m["role"] for m in kw["messages"]] == ["user"]
    with pytest.raises(ValueError):
        llm.request_for(route, "claude-sonnet-5-5", system="s", messages=[
            {"role": "user", "content": "q"}, {"role": "assistant", "content": "prefill"}])
    for name in llm.ROUTES:
        kw = llm.request_for(llm.ROUTES[name], getattr(get_settings(),
                             llm.ROUTES[name].model_setting), system="s",
                             messages=[{"role": "user", "content": "x"}])
        assert not {"temperature", "top_p", "top_k"} & kw.keys()
        assert "budget_tokens" not in json.dumps(kw)


def test_calls_are_priced_in_micro_dollars():
    usage = {"input_tokens": 1000, "output_tokens": 200, "cache_read_input_tokens": 5000,
             "cache_creation_input_tokens": 0}
    # Sonnet 5.5: 1000 x $2 + 200 x $10 + 5000 x $0.10 per MTok = $0.0045
    assert llm.cost_micros("claude-sonnet-5-5", usage) == 4500
    # Haiku 5.5: 1000 x 0.10 + 200 x 0.50 + 5000 x 0.01 = 250 micro-dollars
    assert llm.cost_micros("claude-haiku-5-5", usage) == 250
    # Opus 5.5 with a cache write: 1000 x 4 + 1000 x 5 + 200 x 20 = 13,000
    assert llm.cost_micros("claude-opus-5-5", {**usage, "cache_read_input_tokens": 0,
                                               "cache_creation_input_tokens": 1000}) == 13000
    # Over 100K prompt tokens Haiku 5.5 bills the higher card.
    assert llm.cost_micros("claude-haiku-5-5", {"input_tokens": 200_000}) == 100_000
    # An unknown model is never free.
    assert llm.cost_micros("claude-someday-9", {"output_tokens": 1}) > 0
    assert llm.cost_micros("claude-sonnet-5-5", {}) == 0


def test_the_daily_cap_is_cents_with_a_per_world_knob():
    world = _world_stub()
    assert llm.daily_cap_micros(world) == get_settings().llm_daily_budget_cents * 10_000
    world.config = {"llm_daily_budget_cents": 25}
    assert llm.daily_cap_micros(world) == 250_000
    world.config = {"llm_daily_budget_cents": "lots"}                  # junk falls back
    assert llm.daily_cap_micros(world) == get_settings().llm_daily_budget_cents * 10_000
    assert tutor_svc._budget_remaining(world) == llm.daily_cap_micros(world)
    tutor_svc._record_usage(world, 1234)
    assert tutor_svc._budget_remaining(world) == llm.daily_cap_micros(world) - 1234
    world.world_day += 1                                               # a new day starts fresh
    assert tutor_svc._budget_remaining(world) == llm.daily_cap_micros(world)


async def test_a_refused_or_cut_off_call_still_counts_against_the_budget():
    world = _world_stub()
    for scenario in ("refusal", "max_tokens"):
        before = llm.spent_micros(world)
        with pytest.raises(llm.ModelUnavailable):
            await llm.ask(FakeClient(scenario), "grade", world=world, system="s",
                          messages=[{"role": "user", "content": "x"}])
        assert llm.spent_micros(world) > before


def test_grading_thinks_because_it_decides_mastery():
    """The written-answer grader runs with adaptive thinking: with thinking off
    it passed 18% of wrong-but-plausible answers on the labelled set."""
    route = llm.ROUTES["grade"]
    assert route.thinking == "adaptive" and route.max_tokens >= 2000
    assert llm._thinking_param(route, "claude-haiku-5-5") is None
