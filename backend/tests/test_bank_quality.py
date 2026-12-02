"""The question bank must not be beatable by looking at the options' shape.

Before the stage 4 content pass the correct option was the longest in 123 of
147 multiple-choice items, so "pick the longest" scored about 85% however the
options were shuffled. These tests keep length (and a few cheaper tells) from
carrying signal again. They read the bank as it is served: `tutor._plain` is
the last thing applied to an option before a student sees it.

Writing a new item: give all four options the same shape (all bare terms, or
all "claim, since reason"), keep the right one within a few characters of its
neighbours, and make every distractor a misconception a first-year would
actually hold.
"""
from __future__ import annotations

import re

from app.pedagogy import tutor
from app.pedagogy.bank import QUESTIONS
from app.pedagogy.bank_explanations import EXPLANATIONS

# A blind guess scores 25%. No strategy that looks only at option length may
# score above this, and none may fall so far below chance that eliminating a
# rank becomes the strategy instead.
RANK_SCORE_MAX = 0.35
RANK_SCORE_MIN = 0.15
# One item on its own: the right answer may not tower over (or hide under)
# its neighbours. Both conditions must hold for an option to "stand out".
STANDOUT_RATIO = 1.5
STANDOUT_CHARS = 15
# An option is one line on a phone. The longest in the bank is 91 characters.
OPTION_MAX_CHARS = 100


def _mcqs():
    return [q for q in QUESTIONS.values() if q.kind == "mcq"]


def _served(q) -> list[str]:
    return [tutor._plain(c) for c in q.choices]


def rank_scores(items: list[tuple[list[str], int]]) -> list[float]:
    """Expected score of "always pick the k-th longest option" for k = 0..3,
    breaking ties at random (an item where two options tie for longest gives
    half a point to rank 0 and half to rank 1)."""
    width = max(len(choices) for choices, _ in items)
    totals = [0.0] * width
    for choices, answer in items:
        lengths = sorted((len(c) for c in choices), reverse=True)
        mine = len(choices[answer])
        ranks = [i for i, n in enumerate(lengths) if n == mine]
        for r in ranks:
            totals[r] += 1 / len(ranks)
    return [t / len(items) for t in totals]


def stands_out(choices: list[str], answer: int) -> str | None:
    mine = len(choices[answer])
    others = sorted(len(c) for i, c in enumerate(choices) if i != answer)
    if mine >= STANDOUT_RATIO * others[-1] and mine - others[-1] >= STANDOUT_CHARS:
        return "long"
    if others[0] >= STANDOUT_RATIO * mine and others[0] - mine >= STANDOUT_CHARS:
        return "short"
    return None


def test_the_length_metric_can_fail():
    """The guard is live: a bank written the old way trips it."""
    padded = [(["short", "also short", "the long, careful, fully qualified one", "brief"], 2)] * 8
    fair = [(["one", "two", "six", "ten"], 0)] * 8
    assert rank_scores(padded)[0] == 1.0
    assert rank_scores(fair) == [0.25, 0.25, 0.25, 0.25]
    assert stands_out(*padded[0]) == "long"
    assert stands_out(["a much longer but wrong option", "an equally long wrong option",
                       "yet another long wrong option", "tiny"], 3) == "short"
    assert stands_out(*fair[0]) is None


def test_picking_the_longest_option_is_no_better_than_guessing():
    items = [(_served(q), q.answer) for q in _mcqs()]
    longest = rank_scores(items)[0]
    strictly = sum(
        1 for choices, answer in items
        if all(len(choices[answer]) > len(c) for i, c in enumerate(choices) if i != answer))
    assert longest <= RANK_SCORE_MAX, (
        f"'pick the longest option' scores {longest:.0%} across the bank "
        f"({strictly} of {len(items)} items have a strictly longest right answer)")
    assert strictly / len(items) <= RANK_SCORE_MAX


def test_no_length_rank_is_a_tell():
    """Neither "pick the longest" nor "pick the shortest" nor "never pick the
    longest": the right answer's length rank is spread about evenly."""
    scores = rank_scores([(_served(q), q.answer) for q in _mcqs()])
    for rank, score in enumerate(scores):
        assert RANK_SCORE_MIN <= score <= RANK_SCORE_MAX, (
            f"the option ranked {rank} by length (0 = longest) is right in {score:.0%} of items")


def test_the_right_answer_never_stands_out_by_length():
    flagged = {q.id: (stands_out(_served(q), q.answer), [len(c) for c in _served(q)])
               for q in _mcqs() if stands_out(_served(q), q.answer)}
    assert not flagged, flagged


def test_options_are_plain_distinct_and_short_enough_to_read():
    for q in _mcqs():
        assert len(q.choices) == 4, q.id
        assert 0 <= q.answer < 4, q.id
        assert len({c.casefold().strip() for c in q.choices}) == 4, q.id
        for c in q.choices:
            assert c == c.strip() and c, (q.id, c)
            # No dash chains: an option is a plain phrase, and what is served
            # is exactly what was written (so the lengths above are the real ones).
            assert "—" not in c and "–" not in c and " - " not in c, (q.id, c)
            assert tutor._plain(c) == c, (q.id, c)
            assert len(c) <= OPTION_MAX_CHARS, (q.id, len(c), c)


_STOP = frozenset("the a an of to and or is are it its that this for in on at by with as be not "
                  "but from than then so".split())
_QUOTED_TRAP = re.compile(
    r'"([^"]+)"\s+(?:tempts|is (?:the|a) (?:classic |common |tempting )?trap)')


def _words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9']+", text.lower()) if w not in _STOP}


def test_every_item_is_explained_and_quoted_traps_are_real_options():
    """An explanation that says '"X" tempts' must be quoting a distractor the
    student can actually see, in roughly the words it is written in."""
    stale = []
    for q in _mcqs():
        assert EXPLANATIONS.get(q.id), q.id
        assert "—" not in EXPLANATIONS[q.id], q.id
        distractors = [_words(c) for i, c in enumerate(q.choices) if i != q.answer]
        for phrase in _QUOTED_TRAP.findall(EXPLANATIONS[q.id]):
            words = _words(phrase)
            if not words:
                continue
            best = max(len(words & d) / len(words) for d in distractors)
            if best < 0.6:
                stale.append((q.id, phrase))
    assert not stale, stale


# ---------------------------------------------------------------------------
# Feedback keyed to the wrong option a student picked (`why_wrong`).
#
# bank_explanations.WRONG[item id][option index as written in bank.py] is one
# or two plain sentences about that particular mistake. A wrong answer's
# `feedback` leads with it, and the response carries it alone as `why_wrong`.
# ---------------------------------------------------------------------------
import json  # noqa: E402
import uuid  # noqa: E402
from types import SimpleNamespace  # noqa: E402

import pytest  # noqa: E402

from app.models import GeneratedQuestion, Player, World  # noqa: E402
from app.pedagogy.bank import LEARNING_OBJECTIVES  # noqa: E402
from app.pedagogy.bank_explanations import WRONG  # noqa: E402
from tests.conftest import hdr, pos_of  # noqa: E402

NOTE_WORDS = (12, 50)
_POSITION_WORDS = re.compile(
    r"\b(first|second|third|fourth|last|above|below) (option|choice|answer)s?\b"
    r"|\ball of the above\b|\bnone of the above\b", re.I)
_POSITION_LETTERS = re.compile(r"\b(option|choice|answer) [A-D1-4]\b")


@pytest.fixture
def anyio_backend():
    return "asyncio"


def _authored(q) -> list[str]:
    """The options in the order they are written in bank.py."""
    return [q.choices[q.bank_index(j)] for j in range(len(q.choices))]


def test_every_wrong_option_has_its_own_note_and_the_right_one_has_none():
    mcq = {q.id: q for q in _mcqs()}
    assert set(WRONG) == set(mcq), (set(mcq) - set(WRONG), set(WRONG) - set(mcq))
    assert any(q.diagram for q in mcq.values())          # diagram items are in this too
    for q in mcq.values():
        options, right, notes = _authored(q), q.authored_index(q.answer), WRONG[q.id]
        assert set(notes) == set(range(len(options))) - {right}, q.id
        assert len(set(notes.values())) == len(notes), q.id      # three mistakes, three notes
        for j, text in notes.items():
            where = (q.id, j, text)
            assert text and text == text.strip() and tutor._plain(text) == text, where
            assert "—" not in text and "–" not in text, where
            assert NOTE_WORDS[0] <= len(text.split()) <= NOTE_WORDS[1], where
            assert len(re.findall(r"[.?!](?:\s|$)", text)) <= 2, where
            # A student's shuffle moves the options: a note may not name one by place.
            assert not _POSITION_WORDS.search(text) and not _POSITION_LETTERS.search(text), where
            # It points at the idea that fixes the mistake; it does not hand over the
            # answer (short answers such as "Elastic" or "2 grain" are checked by eye).
            if len(options[right]) >= 20:
                assert options[right].lower() not in text.lower(), where


def test_the_note_follows_the_option_however_the_bank_is_rotated():
    rotated = 0
    for q in _mcqs():
        options = _authored(q)
        rotated += q.rot != 0
        assert tutor._why_wrong(q, q.answer) == "", q.id
        for b in range(len(q.choices)):
            if b != q.answer:
                assert q.choices[b] == options[q.authored_index(b)], q.id
                assert tutor._why_wrong(q, b) == WRONG[q.id][q.authored_index(b)], (q.id, b)
    assert rotated > 50          # the load-time rotation really is in play


# A note belongs to one option's wording, and WRONG is keyed by the option's
# index as written. These pins fail if options are reordered or reworded in
# bank.py without their notes being moved or re-read.
_PINS = [
    ("w1-opp-1", "The coins you could sell", "reward"),
    ("w2-eq-5", "The price to rise", "unsold"),
    ("w2-diag-equil", "At a price of 0", "zero"),
    ("w3-elastic-def", "0.33", "wrong way up"),
    ("w4-cost-3", "8.8 coppers", "average"),
    ("w5-mr-4", "275", "total revenue"),
    ("w6-commons-2", "A subsidy", "rewarding"),
    ("w7-anti-3", "A forced sale", "owning"),
]


def test_notes_sit_on_the_options_they_were_written_for():
    for qid, opening, phrase in _PINS:
        options = _authored(QUESTIONS[qid])
        at = [j for j, c in enumerate(options) if c.startswith(opening)]
        assert len(at) == 1, f"{qid}: the option starting {opening!r} changed; re-read its note in WRONG"
        assert phrase in WRONG[qid][at[0]], (qid, opening)


async def _answer(game, who, qid: str, bank_idx: int) -> dict:
    """Answer `qid` as `who`, tapping wherever THEIR shuffle shows the option
    the bank keeps at `bank_idx` (`_pos` in the result is where that was)."""
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            player = await db.get(Player, uuid.UUID(who["player_id"]))
            pos = tutor.display_pos(world, player.id, qid, len(QUESTIONS[qid].choices), bank_idx)
            out = await tutor.answer_check(db, world, player, qid, str(pos))
            return {**out, "_pos": pos}


@pytest.mark.anyio
async def test_a_wrong_answer_leads_with_the_note_for_the_option_picked(game):
    alice = game["students"][0]
    for qid in ("w1-opp-1", "w2-diag-equil"):          # a plain item and a diagram item
        q = QUESTIONS[qid]
        assert (q.diagram is not None) == (qid == "w2-diag-equil")
        heard = set()
        for b in (i for i in range(4) if i != q.answer):
            out = await _answer(game, alice, qid, b)
            note = WRONG[qid][q.authored_index(b)]
            assert out["correct"] is False and out["why_wrong"] == note, (qid, b)
            assert out["feedback"].startswith(f"Not quite. {note} The answer: \""), out["feedback"]
            assert tutor._plain(EXPLANATIONS[qid]) in out["feedback"]   # the general why still follows
            heard.add(out["why_wrong"])
        assert len(heard) == 3
        # the first answer counted and the rest did not: both shapes carry the field
        right = await _answer(game, alice, qid, q.answer)
        assert right["correct"] is True and right["why_wrong"] is None
        assert right["feedback"].startswith("Precisely so.")
        assert not any(note in right["feedback"] for note in WRONG[qid].values())


@pytest.mark.anyio
async def test_the_shuffle_does_not_change_which_note_a_student_gets(game):
    tapped: dict[tuple[str, int], set[int]] = {}
    for qid in ("w1-opp-1", "w1-marg-3", "w2-eq-5", "w2-diag-supply-shock"):
        q = QUESTIONS[qid]
        for b in (i for i in range(4) if i != q.answer):
            for who in game["students"]:
                out = await _answer(game, who, qid, b)
                assert out["why_wrong"] == WRONG[qid][q.authored_index(b)], (qid, b)
                tapped.setdefault((qid, b), set()).add(out["_pos"])
    # the same option sat in different places for different students, and
    # every one of them heard the note written for it
    assert any(len(places) > 1 for places in tapped.values())


@pytest.mark.anyio
async def test_the_answer_route_carries_why_wrong_with_no_api_key(game, monkeypatch):
    """No model: nothing is generated, the bank serves, and a wrong answer still
    gets the note for the option tapped. Read the way a client would."""
    monkeypatch.setattr(tutor, "_client", lambda: None)
    client, wid = game["client"], game["world_id"]
    bob = game["students"][1]
    for _ in range(8):
        check = (await client.get(f"/worlds/{wid}/tutor/check?lo=ch3-equilibrium",
                                  headers=hdr(bob["token"]))).json()
        assert "question_id" in check and not check.get("generated"), check
        if check["kind"] == "mcq":
            break
        # the draw is seeded on the attempt count, so a GET alone serves the same
        # free-text item again: answer it to move on (integrate4 de-flake)
        await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(bob["token"]),
                          json={"question_id": check["question_id"], "answer": "supply meets demand"})
    assert check["kind"] == "mcq", check
    q = QUESTIONS[check["question_id"]]
    assert "why_wrong" not in check                       # nothing about it rides with the question
    pos = next(p for p in range(4) if str(p) != pos_of(check))
    r = await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(bob["token"]),
                          json={"question_id": q.id, "answer": str(pos)})
    out = r.json()
    assert r.status_code == 200 and out["correct"] is False
    note = WRONG[q.id][_authored(q).index(check["choices"][pos])]
    assert out["why_wrong"] == note and out["feedback"].startswith("Not quite. " + note)
    # the keys the client already reads are all still there
    assert {"correct", "score", "feedback", "effort_gained", "counted", "correct_choice",
            "correct_pos", "choice_ids", "class_split", "why_wrong"} <= set(out)
    r = await client.post(f"/worlds/{wid}/tutor/check", headers=hdr(bob["token"]),
                          json={"question_id": q.id, "answer": pos_of(check)})
    assert r.json()["correct"] is True and r.json()["why_wrong"] is None


# -- questions Pip writes on the fly carry the same notes -------------------------------

_GEN = {
    "prompt": "Where does a market clear?",
    "choices": ["Where supply meets demand", "At the highest price", "At zero",
                "Wherever the Crown says"],
    "answer": 0, "explanation": "Both sides agree there.",
    "why_wrong": ["",
                  "The highest price is what the keenest buyer would pay. Few sellers would find takers there.",
                  "A price of zero would suit buyers, but no seller would turn up at it.",
                  "Nobody decrees this price. Look at what buyers and sellers do between them."],
}


def test_a_generated_item_carries_a_note_per_wrong_choice_or_none_at_all():
    parse = tutor._parse_generated
    assert "why_wrong" in tutor.GENERATE_SYSTEM
    assert parse(json.dumps(_GEN))["why_wrong"] == _GEN["why_wrong"]
    # keyed by index instead of listed; a note on the right choice is dropped
    keyed = parse(json.dumps({**_GEN, "why_wrong": {"0": "not wanted", "1": "one", "3": "three"}}))
    assert keyed["why_wrong"] == ["", "one", "", "three"]
    # left out, misshapen or garbled: the question is still good, with no notes
    bare = {k: v for k, v in _GEN.items() if k != "why_wrong"}
    for reply in (bare, {**bare, "why_wrong": "nope"}, {**bare, "why_wrong": ["only", "three", "notes"]},
                  {**bare, "why_wrong": 7}, {**bare, "why_wrong": None}):
        got = parse(json.dumps(reply))
        assert got is not None and got["why_wrong"] == [""] * 4, reply
    mixed = parse(json.dumps({**_GEN, "why_wrong": ["", 5, None, "  spaced \n out  "]}))
    assert mixed["why_wrong"] == ["", "", "", "spaced out"]
    long = parse(json.dumps({**_GEN, "why_wrong": ["", "x" * 900, "", ""]}))
    assert len(long["why_wrong"][1]) == tutor.WHY_WRONG_MAX


def test_generated_notes_ride_in_the_explanation_column_and_old_rows_still_read():
    notes = ["", "one", "two", "three"]
    packed = tutor._pack_notes("Both sides agree there.", notes)
    assert tutor._unpack_notes(packed, 4) == ("Both sides agree there.", notes)
    assert tutor._pack_notes("Plain.", [""] * 4) == "Plain."     # nothing to carry: a plain sentence
    for old in ("Supply meets demand and both sides agree.", "", None, "{not json", '{"other": 1}'):
        assert tutor._unpack_notes(old, 4) == (old or "", [""] * 4)
    # notes that do not fit the row's choices are read as none
    assert tutor._unpack_notes(json.dumps({"why": "W.", "why_wrong": ["a"]}), 4) == ("W.", [""] * 4)


class _Model:
    """A stand-in Anthropic client that always writes the same question."""

    def __init__(self, text: str):
        self.text, self.calls = text, []
        self.messages = SimpleNamespace(create=self._create)

    async def _create(self, **kw):
        self.calls.append(kw)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=self.text)],
                               usage=SimpleNamespace(input_tokens=30, output_tokens=12))


@pytest.mark.anyio
async def test_a_generated_question_answers_with_the_note_for_the_choice_picked(game, monkeypatch):
    alice = game["students"][0]
    model = _Model(json.dumps(_GEN))
    monkeypatch.setattr(tutor, "_client", lambda: model)
    async with game["session_factory"]() as db:            # a request-like session (autobegin)
        world = await db.get(World, uuid.UUID(game["world_id"]))
        player = await db.get(Player, uuid.UUID(alice["player_id"]))
        served = [await tutor._generate_practice_question(
            db, world, player, LEARNING_OBJECTIVES["ch3-equilibrium"]) for _ in range(8)]
        await db.commit()
    assert all(served) and "why_wrong" in model.calls[0]["system"][0]["text"]
    assert not any("why_wrong" in p or "explanation" in p for p in served)   # served with nothing extra
    note_for = dict(zip(_GEN["choices"], _GEN["why_wrong"]))
    keys = set()
    for p in served:
        async with game["session_factory"]() as db:
            async with db.begin():
                world = await db.get(World, uuid.UUID(game["world_id"]))
                player = await db.get(Player, uuid.UUID(alice["player_id"]))
                row = await db.get(GeneratedQuestion, uuid.UUID(p["question_id"][4:]))
                keys.add(row.answer)
                # tap a wrong choice by reading the served options, as a client would
                pos = next(i for i, c in enumerate(p["choices"]) if c != _GEN["choices"][0])
                out = await tutor.answer_check(db, world, player, p["question_id"], str(pos))
                right = await tutor.answer_check(
                    db, world, player, p["question_id"], str(p["choices"].index(_GEN["choices"][0])))
        assert out["correct"] is False and out["why_wrong"] == note_for[p["choices"][pos]]
        assert out["feedback"] == (f"Not quite. {out['why_wrong']} The answer: "
                                   "\"Where supply meets demand\". Both sides agree there.")
        assert right["correct"] is True and right["why_wrong"] is None
    assert len(keys) > 1       # rows are stored turned; each note stayed with its choice


@pytest.mark.anyio
async def test_a_generated_question_without_notes_says_what_it_always_said(game):
    alice = game["students"][0]
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            player = await db.get(Player, uuid.UUID(alice["player_id"]))
            row = GeneratedQuestion(
                world_id=world.id, player_id=player.id, lo_id="ch3-equilibrium",
                world_day=world.world_day, prompt=_GEN["prompt"], choices=list(_GEN["choices"]),
                answer=0, explanation="Supply meets demand and both sides agree.")   # a row from before
            db.add(row)
            await db.flush()
            qid = f"gen:{row.id}"
            out = await tutor.answer_check(db, world, player, qid,
                                           str(tutor.display_pos(world, player.id, qid, 4, 2)))
    assert out["correct"] is False and out["why_wrong"] is None
    assert out["feedback"] == ("Not quite. The answer: \"Where supply meets demand\". "
                               "Supply meets demand and both sides agree.")
