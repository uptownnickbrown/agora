"""Caravan v2: a haggle with a person (services/caravan.py, design/CARAVAN_API.md).

The visitor opens, the player counters with a price or a stance, the visitor
concedes toward a hidden reservation. These tests pin the contract the new
Caravan screen codes against, the concession model's legibility (patience,
stance and insult all move the answer the way the docs say), and the one hard
rule: nothing a player does buys a price past the visitor's limit.
"""
from __future__ import annotations

import json
import random
import re
import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select

from app import template as T
from app.models import EconEvent, HaggleSession, Inventory, Player, World
from app.services import caravan
from app.services import caravan_lines as lines
from app.services import renown as renown_svc
from app.services.common import GameError

from tests.conftest import hdr

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


# -- helpers ---------------------------------------------------------------------------

def _url(game, tail: str) -> str:
    return f"/worlds/{game['world_id']}/{tail}"


async def _get(game, who, tail="haggle"):
    r = await game["client"].get(_url(game, tail), headers=hdr(who["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _post(game, who, tail, body=None, expect=200):
    r = await game["client"].post(_url(game, tail), headers=hdr(who["token"]), json=body)
    assert r.status_code == expect, r.text
    return r.json()


async def _row(game, who, slot: int | None = None) -> HaggleSession:
    async with game["session_factory"]() as db:
        q = select(HaggleSession).where(
            HaggleSession.player_id == uuid.UUID(who["player_id"]))
        if slot is not None:
            q = q.where(HaggleSession.slot == slot)
        return (await db.scalars(q.order_by(HaggleSession.world_day.desc(),
                                            HaggleSession.slot.desc()))).first()


async def _player(game, who) -> Player:
    async with game["session_factory"]() as db:
        return await db.get(Player, uuid.UUID(who["player_id"]))


async def _stock(game, who, good: str) -> int:
    async with game["session_factory"]() as db:
        return int(await db.scalar(select(Inventory.qty).where(
            Inventory.player_id == uuid.UUID(who["player_id"]),
            Inventory.good_id == good)) or 0)


async def _edit(game, who, fn):
    """Run fn(db, world, player) in one committed transaction."""
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            player = await db.get(Player, uuid.UUID(who["player_id"]))
            return await fn(db, world, player)


async def _pin(game, who, *, persona="tam", side="npc_buys", good="grain", qty=2,
               reservation=150, opening=100, going=100, patience=None, coins=None,
               stock=None) -> HaggleSession:
    """Today's visitor, with every number chosen by the test."""
    p = caravan.PERSONAS[persona]

    async def go(db, world, player):
        s = await caravan.session_today(db, world, player)
        if s is None:
            s = await caravan._deal(db, world, player, 0, [])
            db.add(s)
        s.portrait, s.visitor = p.id, p.full
        s.side, s.good_id, s.qty = side, good, qty
        s.reservation, s.opening, s.current, s.going = reservation, opening, opening, going
        s.patience = p.patience if patience is None else patience
        s.meta = {"patience_max": p.patience}
        s.offers, s.talk, s.state, s.accepted_price = [], [], "open", None
        if coins is not None:
            player.coins = coins
        if stock is not None:
            inv = await db.scalar(select(Inventory).where(
                Inventory.player_id == player.id, Inventory.good_id == good))
            if inv is None:
                db.add(Inventory(world_id=world.id, player_id=player.id, good_id=good,
                                 qty=stock))
            else:
                inv.qty = stock
        await db.flush()
        return s
    return await _edit(game, who, go)


async def _events(game, who, kind: str) -> list[EconEvent]:
    async with game["session_factory"]() as db:
        return list((await db.scalars(select(EconEvent).where(
            EconEvent.kind == kind,
            EconEvent.actor_player_id == uuid.UUID(who["player_id"])))).all())


# -- the line banks ------------------------------------------------------------------------

def test_every_visitor_has_a_voice_for_every_mood():
    assert set(lines.LINES) == set(caravan.PERSONAS) == {"mirela", "tam", "sable", "vex", "alms"}
    known = {"offer", "ask", "good", "qty", "more", "up", "high", "when"}
    for persona, book in lines.LINES.items():
        for mood in ("opening_buys", "opening_sells", "insulted", "tempted", "conceding",
                     "firm", "delighted", "walking"):
            assert len(book[mood]) >= 8, (persona, mood)
            assert len(set(book[mood])) == len(book[mood]), (persona, mood)
        remembered = [t for kind in lines.MEMORY_KINDS for t in book["remembering"][kind]]
        assert len(remembered) >= 8 and all("{when}" in t for t in remembered), persona
        assert all(book["remembering"][kind] for kind in lines.MEMORY_KINDS), persona
        every = [t for v in book.values()
                 for t in (v if isinstance(v, list) else [x for xs in v.values() for x in xs])]
        for t in every:
            assert set(re.findall(r"{(\w+)}", t)) <= known, (persona, t)
            # ordinary punctuation only: no dashes doing a comma's job, no emoji
            assert "—" not in t and "–" not in t and " - " not in t and t.isascii(), t
            for side in ("npc_buys", "npc_sells"):
                said = lines.fill(t, offer=61, ask=90, good="bread", qty=3, when="last week",
                                  **lines.side_words(side))
                assert "{" not in said and "}" not in said
                assert said[0].isupper() or said[0].isdigit()
        # the number on the table is always in the visitor's mouth
        for bank in lines.OFFER_BANKS:
            assert all("{offer}" in t for t in book[bank]), (persona, bank)
    # five voices, not one voice five times
    openers = {p: " ".join(b["opening_buys"]) for p, b in lines.LINES.items()}
    assert "Mirela" in openers["mirela"] and "Clementine" in openers["tam"]
    assert "poppet" in openers["vex"] and "abbey" in openers["alms"]
    assert "twice" in openers["sable"]


def test_a_placeholder_that_starts_a_sentence_is_capitalised():
    said = lines.fill("You again. {when} you out-haggled me. Not {when}, though.",
                      when="last week")
    assert said == "You again. Last week you out-haggled me. Not last week, though."
    assert lines.fill("{when} you said {offer}!", when="yesterday", offer=5) == "Yesterday you said 5!"
    # every remembering line reads as a sentence whatever the gap was
    for book in lines.LINES.values():
        for kind in lines.MEMORY_KINDS:
            for t in book["remembering"][kind]:
                said = lines.fill(t, when="yesterday", offer=5, ask=9, good="bread", qty=3,
                                  **lines.side_words("npc_buys"))
                assert not re.search(r"[.!?]\s+[a-z]", said), said


# -- GET /haggle: a read, always. The first POST seats the visitor ----------------------------

async def test_get_previews_the_waiting_visitor_and_never_writes(game):
    alice = game["students"][0]

    async def strict(db, world, player):
        return await caravan.state(db, world, player, deal=False)
    assert (await _edit(game, alice, strict))["state"] == "none"     # nothing dealt, nothing written
    assert await _row(game, alice) is None

    async def counts(db, world, player):
        return (await db.scalar(select(func.count()).select_from(HaggleSession)),
                await db.scalar(select(func.count()).select_from(EconEvent)),
                player.coins, player.last_active_day)
    before = await _edit(game, alice, counts)
    first = await _get(game, alice)
    assert first["state"] == "open" and first["slot"] == 0 and first["waiting"] is True
    assert first["reservation"] is None and first["visitors"]["seen"] == 1
    again = await _get(game, alice)
    assert again == first                                  # the same visitor on every look
    assert await _edit(game, alice, counts) == before      # and a GET wrote nothing
    assert before[0] == 0 and await _row(game, alice) is None

    # the POST seats exactly the visitor the GET showed
    seated = await _post(game, alice, "haggle/open")
    assert seated["opened"] is True and seated["id"] == first["id"]
    for key in ("good", "side", "qty", "opening", "their_offer", "suggested_ask", "line",
                "stances", "portrait", "going"):
        assert seated[key] == first[key], key
    after = await _get(game, alice)
    assert after["id"] == first["id"] and "waiting" not in after
    assert (await _edit(game, alice, counts))[0] == 1


async def test_a_counter_seats_the_waiting_visitor_and_checks_the_table(game):
    """A client that only ever GETs and then answers still works: the first
    POST seats the visitor. Sending the table's id guards against the visitor
    having changed between the look and the answer."""
    alice = game["students"][0]
    seen = await _get(game, alice)
    err = await _post(game, alice, "haggle/counter",
                      {"stance": "hold", "id": str(uuid.uuid4())}, expect=400)
    assert "has changed" in err["detail"]
    assert (await _row(game, alice)).offers == []          # nothing was said
    out = await _post(game, alice, "haggle/counter", {"stance": "hold", "id": seen["id"]})
    assert out["id"] == seen["id"] and out["your_ask"] == seen["suggested_ask"]
    assert out["exchanges"] == 1


async def test_open_is_the_new_door_and_is_safe_to_repeat(game):
    alice = game["students"][0]
    out = await _post(game, alice, "haggle/open")
    assert out["opened"] is True and out["event"] == "opened" and out["state"] == "open"
    row = await _row(game, alice)
    # the visitor OPENS: an offer on the table before the player has said a word
    assert out["their_offer"] == out["opening"] == row.opening
    assert out["your_ask"] is None and out["exchanges"] == 0 and out["exchanges_left"] == 5
    assert out["mood"] == "opening" and str(out["opening"]) in out["line"]
    assert out["talk"] == [{"n": 0, "mood": "opening", "line": out["line"],
                            "offer": out["opening"]}]
    assert out["patience"] == out["patience_max"] == caravan.PERSONAS[row.portrait].patience
    assert out["persona"]["id"] == row.portrait and out["persona"]["blurb"]
    assert [s["id"] for s in out["stances"]] == ["hold", "sweeten", "middle"]
    # hidden while the table is open
    assert out["reservation"] is None and out["reveal"] is None
    assert "meta" not in out and "said" not in json.dumps(out)
    if row.side == "npc_buys":
        assert row.opening < row.reservation
        assert row.reservation not in (out["opening"], out["suggested_ask"])
    again = await _post(game, alice, "haggle/open")
    assert again["opened"] is False and again["id"] == out["id"]
    assert (await _get(game, alice))["id"] == out["id"]


async def test_the_lot_fits_what_the_merchant_holds(game):
    alice = game["students"][0]

    async def thin(db, world, player):
        rows = (await db.scalars(select(Inventory).where(
            Inventory.player_id == player.id))).all()
        for inv in rows:
            inv.qty = 0
        rows[0].qty = 14
        return rows[0].good_id
    good = await _edit(game, alice, thin)
    deal = await _get(game, alice)
    assert deal["side"] == "npc_buys" and deal["good"] == good
    assert deal["qty"] <= 14 and deal["you_hold"] == 14 and deal["can_cover"] is True
    # a lot worth haggling over: a real share of a visitor's purse
    purse = caravan.PURSE_BASE + caravan.PURSE_PER_WEEK * 2
    assert deal["qty"] * deal["going"] >= purse * caravan.MIN_LOT_SHARE * 0.5
    # and the visitor is not one of the caravan folk who sell that good in the lane
    carriers = {f.split(":")[1] for f in T.GOOD_SELLERS[good]}
    assert deal["portrait"] not in carriers


async def test_a_trifling_holding_is_not_worth_a_haggle(game):
    """Playtest: day one's deal was 4 grain for 48 coppers and the visitor's
    whole surplus was 30. A holding worth less than MIN_LOT_SHARE of the
    visitor's purse is passed over; with nothing bigger, they come selling."""
    alice = game["students"][0]

    async def thin(db, world, player):
        rows = (await db.scalars(select(Inventory).where(
            Inventory.player_id == player.id))).all()
        for inv in rows:
            inv.qty = 0
        rows[0].qty = 4
        player.coins = 400
    await _edit(game, alice, thin)
    deal = await _get(game, alice)
    assert deal["side"] == "npc_sells"
    assert deal["opening"] * deal["qty"] <= 400 and deal["can_cover"] is True


async def test_a_selling_visitor_sizes_the_lot_to_the_purse(game):
    """Playtest finding: a freshman with 198 coppers was offered a 256-copper
    lot whose every acceptable price was out of reach."""
    bob = game["students"][1]

    async def broke(db, world, player):
        for inv in (await db.scalars(select(Inventory).where(
                Inventory.player_id == player.id))).all():
            inv.qty = 0
        player.coins = 70
    await _edit(game, bob, broke)
    deal = await _post(game, bob, "haggle/open")
    assert deal["side"] == "npc_sells"
    assert deal["opening"] * deal["qty"] <= 70 and deal["can_cover"] is True
    assert deal["most_you_can_pay"] == 70 // deal["qty"]
    row = await _row(game, bob)
    assert row.opening > row.reservation                      # a seller opens above their floor
    assert f"caravan:{row.portrait}" in T.GOOD_SELLERS[row.good_id]


async def test_visitors_never_buy_what_they_sell_and_purse_caps_the_lot(game):
    alice = game["students"][0]

    async def many(db, world, player):
        seen = []
        have = {inv.good_id: inv for inv in (await db.scalars(select(Inventory).where(
            Inventory.player_id == player.id))).all()}
        for good in T.GOODS.values():                       # a full pack: anything may be asked for
            if good.unlock_week > world.current_week or good.license_required:
                continue
            if good.id in have:
                have[good.id].qty = 9
            else:
                db.add(Inventory(world_id=world.id, player_id=player.id, good_id=good.id, qty=9))
        await db.flush()
        day = world.world_day
        for d in range(60):
            world.world_day = 1000 + d                      # sixty different deals
            s = await caravan._deal(db, world, player, 0, [])
            seen.append((s.portrait, s.good_id, s.qty, s.going, s.reservation, s.opening))
        world.world_day = day
        return seen, world.current_week
    seen, week = await _edit(game, alice, many)
    purse = caravan.PURSE_BASE + caravan.PURSE_PER_WEEK * week
    assert len({p for p, *_ in seen}) >= 4                      # the whole cast turns up
    for portrait, good, qty, going, reservation, opening in seen:
        assert f"caravan:{portrait}" not in T.GOOD_SELLERS[good]
        # between a third of a purse's worth and a whole one: never a rounding error
        assert 1 <= qty <= caravan.LOT_MAX and (qty == 1 or qty * going <= purse + going)
        assert qty in (9, caravan.LOT_MAX) or qty * going >= purse * 0.35 - going
        assert going * 1.15 - 1 <= reservation <= going * 1.70 + 1
        assert opening < reservation and opening >= round(going * caravan.OPEN_FLOOR_BUY) - 1


# -- the conversation ------------------------------------------------------------------------

async def test_a_counter_moves_the_visitor_by_the_documented_step(game):
    alice = game["students"][0]
    await _pin(game, alice, persona="tam", reservation=150, opening=100, going=100, stock=5)
    coins0 = (await _player(game, alice)).coins

    # 160 is 6.7% past the limit: "conceding", no patience lost, a plain first ask
    out = await _post(game, alice, "haggle/counter", {"price": 160})
    tam = caravan.PERSONAS["tam"]
    assert round(50 * tam.rate) == 20
    assert out["event"] == "countered" and out["mood"] == "conceding"
    assert out["their_offer"] == 120 and out["your_ask"] == 160
    assert out["patience"] == 5 and out["exchanges"] == 1 and out["exchanges_left"] == 4
    assert "120" in out["line"]
    assert out["talk"][-1] == {"n": 1, "ask": 160, "stance": "open", "mood": "conceding",
                               "line": out["line"], "offer": 120, "moved": 20, "patience": 5}
    assert out["reservation"] is None and out["reveal"] is None

    # holding firm on an ask they cannot reach costs patience and (with Tam) ground
    held = next(s for s in out["stances"] if s["id"] == "hold")
    assert held["ask"] == 160
    out = await _post(game, alice, "haggle/counter", {"stance": "hold"})
    step = round(30 * tam.rate * tam.hold * (0.55 + 0.45 * 4 / 5))
    assert out["patience"] == 4 and out["their_offer"] == 120 + step and out["mood"] == "conceding"
    assert out["talk"][-1]["stance"] == "hold" and out["talk"][-1]["moved"] == step

    # sweetening moves a fifth of the gap and buys the patience back
    gap = 160 - out["their_offer"]
    sweet = next(s for s in out["stances"] if s["id"] == "sweeten")
    assert sweet["ask"] == 160 - max(1, round(gap * 0.2))
    out = await _post(game, alice, "haggle/counter", {"stance": "sweeten"})
    assert out["patience"] == 5 and out["your_ask"] == sweet["ask"]
    # nothing has changed hands yet
    assert (await _player(game, alice)).coins == coins0 and await _stock(game, alice, "grain") == 5
    assert not await _events(game, alice, "haggle_closed")


async def test_a_deal_closes_at_the_ask_when_their_offer_reaches_it(game):
    alice = game["students"][0]
    await _pin(game, alice, persona="tam", reservation=150, opening=100, going=100, qty=3,
               stock=5)
    coins0 = (await _player(game, alice)).coins
    out = await _post(game, alice, "haggle/counter", {"price": 118})   # inside the limit
    # tempted (x1.25): 100 -> 125 would reach 118, but nobody takes a number the
    # first time it is said: they come to a copper short of it and wait
    assert out["event"] == "countered" and out["state"] == "open" and out["mood"] == "tempted"
    assert out["their_offer"] == 117 and out["talk"][-1]["moved"] == 17
    assert out["patience"] == out["patience_max"]              # a tempting ask costs nothing
    assert (await _player(game, alice)).coins == coins0
    # say it again and they shake, at the ASK
    out = await _post(game, alice, "haggle/counter", {"stance": "hold"})
    assert out["event"] == "deal" and out["state"] == "accepted" and out["mood"] == "delighted"
    assert out["accepted_price"] == 118 and out["reservation"] == 150
    assert (await _player(game, alice)).coins == coins0 + 118 * 3
    assert await _stock(game, alice, "grain") == 2
    reveal = out["reveal"]
    assert reveal["outcome"] == "deal" and reveal["price"] == 118 and reveal["total"] == 354
    # the surplus bar: what the visitor would have paid over the Market, split in two
    assert reveal["surplus"] == {"total": 150, "yours": 54, "theirs": 96,
                                 "your_share_pct": 36, "below_market": False}
    assert reveal["left_on_table"] == 96 and reveal["vs_market"] == 54
    assert reveal["verdict"] == "fair"
    (event,) = await _events(game, alice, "haggle_closed")
    assert event.payload["price"] == 118 and event.payload["qty"] == 3
    assert event.payload["good"] == "grain" and event.payload["side"] == "npc_buys"
    assert event.payload["visitor"] == "Old Tam" and event.payload["share_pct"] == 36
    # one visitor a day
    assert (await _post(game, alice, "haggle/counter", {"price": 100}, expect=400))["detail"]
    assert (await _post(game, alice, "haggle/accept", expect=400))["detail"]
    assert (await _post(game, alice, "haggle/walk", expect=400))["detail"]
    assert (await _get(game, alice))["reveal"] == reveal


async def test_accepting_takes_their_standing_offer(game):
    alice = game["students"][0]
    await _pin(game, alice, persona="vex", reservation=140, opening=90, going=100, qty=2,
               stock=4)
    coins0 = (await _player(game, alice)).coins
    out = await _post(game, alice, "haggle/accept")
    assert out["event"] == "deal" and out["accepted_price"] == 90
    assert (await _player(game, alice)).coins == coins0 + 180
    assert out["reveal"]["surplus"]["below_market"] is True      # sold under the Market
    assert out["reveal"]["verdict"] == "below_market" and out["reveal"]["vs_market"] == -20
    assert out["reveal"]["left_on_table"] == 100
    assert out["talk"][-1]["action"] == "accept" and out["line"]


async def test_asking_for_less_than_they_offered_closes_at_their_offer(game):
    alice = game["students"][0]
    await _pin(game, alice, reservation=150, opening=100, going=100, qty=2, stock=4)
    out = await _post(game, alice, "haggle/counter", {"price": 80})
    assert out["state"] == "accepted" and out["accepted_price"] == 100


async def test_insults_cost_patience_and_then_they_walk(game):
    alice = game["students"][0]
    await _pin(game, alice, persona="sable", reservation=150, opening=100, going=100, stock=5)
    coins0 = (await _player(game, alice)).coins
    out = await _post(game, alice, "haggle/counter", {"price": 400})
    assert out["mood"] == "insulted" and out["their_offer"] == 100     # she does not move
    assert out["patience"] == 1 and out["patience_max"] == 3
    assert out["talk"][-1]["moved"] == 0 and "100" in out["line"]
    out = await _post(game, alice, "haggle/counter", {"price": 390})
    assert out["event"] == "they_walked" and out["state"] == "walked" and out["patience"] == 0
    assert out["mood"] == "walking" and out["line"]
    assert out["reservation"] == 150 and out["reveal"]["outcome"] == "they_walked"
    assert out["reveal"]["surplus"]["lost"] == 100 and out["reveal"]["price"] is None
    assert out["reveal"]["offer_declined"] == {"price": 100, "vs_market": 0}
    assert (await _player(game, alice)).coins == coins0 and await _stock(game, alice, "grain") == 5
    assert len(await _events(game, alice, "haggle_walked")) == 1
    assert (await _post(game, alice, "haggle/counter", {"price": 100}, expect=400))["detail"]


async def test_taking_an_ask_back_is_an_insult(game):
    alice = game["students"][0]
    await _pin(game, alice, persona="tam", reservation=150, opening=100, going=100, stock=5)
    out = await _post(game, alice, "haggle/counter", {"price": 155})
    assert out["mood"] == "conceding"
    out = await _post(game, alice, "haggle/counter", {"price": 165})    # going the wrong way
    assert out["mood"] == "insulted" and out["talk"][-1]["moved"] == 0
    assert out["patience"] == 5 - 1 - 1                # Tam's insult (1) plus not budging (1)


async def test_how_insulting_the_ask_was_sets_the_mood_and_the_step(game):
    alice = game["students"][0]
    seen = {}
    for ask in (150, 170, 200, 290):
        await _pin(game, alice, persona="mirela", reservation=150, opening=100, going=100,
                   stock=5)
        out = await _post(game, alice, "haggle/counter", {"price": ask})
        seen[ask] = (out["mood"], out["talk"][-1]["moved"], out["patience"])
    assert [seen[a][0] for a in (150, 170, 200, 290)] == ["tempted", "conceding", "firm",
                                                          "insulted"]
    assert seen[150][1] > seen[170][1] > seen[200][1] > seen[290][1] == 0
    assert [seen[a][2] for a in (150, 170, 200, 290)] == [4, 4, 3, 2]


async def test_each_visitor_answers_the_stances_differently(game):
    """Vex respects a firm hand, Sable wants speed, Alms answers kindness."""
    alice = game["students"][0]
    moved: dict[tuple[str, str], int] = {}
    for persona in caravan.PERSONAS:
        for stance in caravan.STANCES:
            # numbers chosen so all three stances land in the same mood ("conceding")
            await _pin(game, alice, persona=persona, reservation=3000, opening=2800,
                       going=2000, stock=5, patience=3)
            await _post(game, alice, "haggle/counter", {"price": 3440})
            out = await _post(game, alice, "haggle/counter", {"stance": stance})
            assert (out["state"], out["mood"]) == ("open", "conceding"), (persona, stance)
            moved[persona, stance] = out["talk"][-1]["moved"]

    def best(persona):
        return max(caravan.STANCES, key=lambda s: moved[persona, s])
    assert best("vex") == "hold" and best("sable") == "middle"
    assert best("alms") == "sweeten" and best("mirela") == "sweeten" and best("tam") == "sweeten"
    assert moved["sable", "hold"] < moved["vex", "hold"]
    # holding firm wears on everyone but Vex
    costs = {p.id: p.hold_cost for p in caravan.PERSONAS.values()}
    assert costs == {"mirela": 1, "tam": 1, "alms": 1, "sable": 1, "vex": 0}


async def test_thin_patience_gives_less_ground(game):
    alice = game["students"][0]
    steps = []
    for patience in (5, 2):
        await _pin(game, alice, persona="tam", reservation=300, opening=200, going=200,
                   stock=5, patience=patience)
        out = await _post(game, alice, "haggle/counter", {"price": 320})
        steps.append(out["talk"][-1]["moved"])
    assert steps[0] > steps[1] > 0


async def test_five_exchanges_then_their_last_word_stands(game):
    alice = game["students"][0]
    await _pin(game, alice, persona="alms", reservation=200, opening=120, going=130, stock=5)
    offers = [120]
    for n in range(1, 6):
        out = await _post(game, alice, "haggle/counter",
                          {"price": 215} if n == 1 else {"stance": "hold"})
        assert out["state"] == "open" and out["exchanges"] == n
        offers.append(out["their_offer"])
    # every step is toward the limit, smaller than the last, and never reaches past it
    steps = [b - a for a, b in zip(offers, offers[1:])]
    assert all(s > 0 for s in steps) and steps == sorted(set(steps), reverse=True)
    assert offers[-1] < 200
    assert out["final"] is True and out["exchanges_left"] == 0 and out["stances"] == []
    assert out["talk"][-1]["final"] is True
    err = await _post(game, alice, "haggle/counter", {"stance": "hold"}, expect=400)
    assert "last word" in err["detail"]
    assert (await _get(game, alice))["final"] is True
    done = await _post(game, alice, "haggle/accept")
    assert done["accepted_price"] == offers[-1] and done["reveal"]["reservation"] == 200


async def test_walking_away_is_always_possible(game):
    alice = game["students"][0]
    await _pin(game, alice, persona="mirela", reservation=150, opening=100, going=100, stock=5)
    await _post(game, alice, "haggle/counter", {"price": 170})
    out = await _post(game, alice, "haggle/walk")
    assert out["event"] == "you_walked" and out["result"] == "declined"
    assert out["state"] == "declined" and out["reservation"] == 150
    assert out["reveal"]["outcome"] == "you_walked" and out["talk"][-1]["action"] == "walk"
    assert out["line"] in lines.LINES["mirela"]["waved_off"]
    assert len(await _events(game, alice, "haggle_declined")) == 1


async def test_a_selling_visitor_comes_down_and_never_below_their_floor(game):
    bob = game["students"][1]
    await _pin(game, bob, persona="tam", side="npc_sells", good="grain", qty=2,
               reservation=60, opening=100, going=90, coins=500, stock=0)
    out = await _post(game, bob, "haggle/counter", {"price": 55})       # 8% under the floor
    assert out["mood"] == "conceding" and out["their_offer"] == 100 - round(40 * 0.40)
    # a price the purse cannot cover is refused before a word is said
    await _edit(game, bob, lambda db, w, p: _set_coins(p, 100))
    err = await _post(game, bob, "haggle/counter", {"price": 58}, expect=400)
    assert "purse holds 100" in err["detail"] and "50 each" in err["detail"]
    assert (await _get(game, bob))["exchanges"] == 1
    await _edit(game, bob, lambda db, w, p: _set_coins(p, 500))
    # a bid above their floor: they come down to a copper over it, then shake at the BID
    out = await _post(game, bob, "haggle/counter", {"price": 80})
    assert out["state"] == "open" and out["mood"] == "tempted" and out["their_offer"] == 81
    out = await _post(game, bob, "haggle/counter", {"price": 80})
    assert out["state"] == "accepted" and out["accepted_price"] == 80
    assert (await _player(game, bob)).coins == 500 - 160 and await _stock(game, bob, "grain") == 2
    assert out["reveal"]["total"] == -160
    assert out["reveal"]["surplus"] == {"total": 60, "yours": 20, "theirs": 40,
                                        "your_share_pct": 33, "below_market": False}


async def _set_coins(player, coins):
    player.coins = coins


async def test_a_buyer_cannot_be_sold_goods_the_merchant_no_longer_holds(game):
    """Goods can leave the pack after the visitor sat down (a grand order, a
    rush). With none left nothing can be agreed; with some left the visitor
    takes what is there, and never more."""
    alice = game["students"][0]
    await _pin(game, alice, reservation=150, opening=100, going=100, qty=4, stock=0)
    for tail, body in (("haggle/counter", {"price": 120}), ("haggle/accept", None)):
        err = await _post(game, alice, tail, body, expect=400)
        assert "your pack has none now" in err["detail"]
    row = await _row(game, alice)
    assert row.state == "open" and row.offers == [] and row.patience == 5 and row.qty == 4


async def test_a_buyers_lot_is_trimmed_to_what_the_pack_still_holds(game):
    alice = game["students"][0]
    await _pin(game, alice, reservation=150, opening=100, going=100, qty=4, stock=3)
    seen = await _get(game, alice, "haggle")
    assert seen["qty"] == 3 and seen["can_cover"] is True       # the screen already says 3
    coins = (await _player(game, alice)).coins
    out = await _post(game, alice, "haggle/accept", None)
    assert out["state"] == "accepted" and out["qty"] == 3
    row = await _row(game, alice)
    assert row.qty == 3 and row.accepted_price == 100
    assert (await _player(game, alice)).coins == coins + 300    # three units, not four


async def test_counter_wants_a_price_or_a_stance(game):
    alice = game["students"][0]
    await _pin(game, alice, stock=5)
    for body in ({}, {"price": 120, "stance": "hold"}):
        assert "price or a stance" in (await _post(game, alice, "haggle/counter", body,
                                                   expect=400))["detail"]
    for body in ({"price": 0}, {"price": -4}, {"stance": "shout"}, {"price": 10**7}):
        await _post(game, alice, "haggle/counter", body, expect=422)


# -- never past the reservation -----------------------------------------------------------------

async def test_no_line_of_play_buys_a_price_past_the_limit(game):
    """Every persona, both sides, random lines of play (prices on either side
    of the limit, stances, retreats, accepts): the visitor's offer stays
    between the opening and the limit, a deal is never struck past the limit,
    and exactly price x qty changes hands."""
    alice = game["students"][0]
    rng = random.Random(4)
    deals = walks = 0

    async def play(db, world, player):
        nonlocal deals, walks
        s = await caravan.session_today(db, world, player)
        if s is None:
            s = await caravan._deal(db, world, player, 0, [])
            db.add(s)
        inv = await db.scalar(select(Inventory).where(
            Inventory.player_id == player.id, Inventory.good_id == "grain"))
        for persona in caravan.PERSONAS.values():
            for side in ("npc_buys", "npc_sells"):
                for _ in range(14):
                    buys = side == "npc_buys"
                    going = rng.randint(8, 400)
                    limit = max(3, round(going * (rng.uniform(1.15, 1.7) if buys
                                                  else rng.uniform(0.55, 0.95))))
                    opening = caravan._opening_for(persona, side, limit, going,
                                                   rng.uniform(persona.open_lo, persona.open_hi))
                    s.portrait, s.visitor, s.side, s.good_id = persona.id, persona.full, side, "grain"
                    s.qty, s.reservation, s.going = rng.randint(1, 5), limit, going
                    s.opening = s.current = opening
                    s.patience, s.meta = persona.patience, {"patience_max": persona.patience}
                    s.offers, s.talk, s.state, s.accepted_price = [], [], "open", None
                    player.coins, inv.qty = 1_000_000, 50
                    await db.flush()
                    lo, hi = sorted((opening, limit))
                    last = opening
                    for _ in range(9):
                        roll = rng.random()
                        try:
                            if roll < 0.08:
                                out = await caravan.accept(db, world, player)
                            elif roll < 0.12:
                                out = await caravan.walk(db, world, player)
                            elif roll < 0.5:
                                out = await caravan.counter(db, world, player,
                                                            stance=rng.choice(caravan.STANCES))
                            else:
                                out = await caravan.counter(
                                    db, world, player,
                                    price=max(1, round(limit * rng.uniform(0.4, 2.2))))
                        except GameError:
                            out = await caravan.accept(db, world, player)   # their last word
                        assert lo <= out["their_offer"] <= hi
                        # they only ever move toward the limit
                        assert (out["their_offer"] >= last) if buys else (out["their_offer"] <= last)
                        last = out["their_offer"]
                        if out["state"] == "open":
                            assert out["reservation"] is None and out["reveal"] is None
                            continue
                        if out["state"] == "accepted":
                            deals += 1
                            price = out["accepted_price"]
                            assert (price <= limit) if buys else (price >= limit)
                            moved = price * s.qty
                            assert player.coins == 1_000_000 + (moved if buys else -moved)
                            assert inv.qty == 50 + (-s.qty if buys else s.qty)
                            surplus = out["reveal"]["surplus"]
                            assert surplus["yours"] + surplus["theirs"] == surplus["total"]
                            assert surplus["theirs"] >= 0
                        else:
                            walks += 1
                            assert player.coins == 1_000_000 and inv.qty == 50
                        break
    await _edit(game, alice, play)
    assert deals > 60 and walks > 10


async def test_settle_refuses_a_price_past_the_limit(game):
    alice = game["students"][0]
    await _pin(game, alice, reservation=150, opening=100, going=100, stock=5)

    async def force(db, world, player):
        s = await caravan.session_today(db, world, player)
        with pytest.raises(GameError):
            await caravan._settle(db, world, player, s, 151)
        s.side = "npc_sells"
        with pytest.raises(GameError):
            await caravan._settle(db, world, player, s, 149)
        return player.coins
    before = (await _player(game, alice)).coins
    assert await _edit(game, alice, force) == before


# -- one a day, two for a Trader ---------------------------------------------------------------

async def test_a_trader_sees_a_second_visitor(game):
    alice, bob = game["students"][:2]
    trader = next(r.floor for r in renown_svc.RANKS if r.id == "trader")
    await _edit(game, alice, lambda db, w, p: _set_renown(p, trader))

    first = await _get(game, alice)
    assert first["visitors"] == {"seen": 1, "limit": 2, "more": False}   # one at a time
    done = await _post(game, alice, "haggle/walk")
    assert done["visitors"] == {"seen": 1, "limit": 2, "more": True}
    state = await _get(game, alice, "state")
    assert state["badges"]["haggle_open"] is True                       # somebody at the gate
    assert (await _get(game, alice))["id"] == first["id"]               # a GET does not bring them in

    second = await _post(game, alice, "haggle/open")
    assert second["opened"] is True and second["slot"] == 1 and second["state"] == "open"
    assert second["portrait"] != first["portrait"]
    assert second["visitors"] == {"seen": 2, "limit": 2, "more": False}
    await _post(game, alice, "haggle/walk")
    assert (await _get(game, alice, "state"))["badges"]["haggle_open"] is False
    again = await _post(game, alice, "haggle/open")
    assert again["opened"] is False and again["id"] == second["id"]

    # below Trader: one visitor, and the badge clears when they are done
    one = await _get(game, bob)
    assert one["visitors"]["limit"] == 1
    assert (await _get(game, bob, "state"))["badges"]["haggle_open"] is True
    await _post(game, bob, "haggle/walk")
    assert (await _get(game, bob, "state"))["badges"]["haggle_open"] is False
    same = await _post(game, bob, "haggle/open")
    assert same["opened"] is False and same["id"] == one["id"]


async def _set_renown(player, renown):
    player.renown = renown


# -- memory and conditions ------------------------------------------------------------------------

async def test_a_visitor_remembers_the_last_deal(game):
    alice = game["students"][0]

    async def history(db, world, player):
        # every visitor has met Alice before, each with a different story
        stories = {"mirela": ("accepted", 148), "tam": ("accepted", 102),
                   "sable": ("declined", None), "vex": ("walked", None),
                   "alms": ("accepted", 125)}
        for i, (face, (state, price)) in enumerate(stories.items()):
            p = caravan.PERSONAS[face]
            db.add(HaggleSession(
                world_id=world.id, player_id=player.id, world_day=world.world_day - 2 - i,
                slot=0, good_id="grain", side="npc_buys", qty=2, reservation=150,
                visitor=p.full, portrait=face, offers=[], state=state,
                accepted_price=price, opening=100, current=price or 100,
                patience=1, going=100, talk=[], meta={}))
    await _edit(game, alice, history)
    deal = await _post(game, alice, "haggle/open")
    row = await _row(game, alice)
    persona = caravan.PERSONAS[row.portrait]
    want = {"mirela": "hard", "tam": "soft", "sable": "you_walked", "vex": "they_walked",
            "alms": "fair"}[row.portrait]
    memory = deal["memory"]
    assert memory["kind"] == want and memory["days_ago"] >= 2 and memory["good"] == "grain"
    assert memory["line"] and "{" not in memory["line"]
    templates = lines.LINES[row.portrait]["remembering"][want]
    assert any(memory["line"].startswith(lines.fill(t, when=w)[:12]) for t in templates
               for w in ("yesterday", "the other day", "last week", "a fortnight ago"))
    # and it changes the table: a storm-out costs patience, the rest move the opening
    if want == "they_walked":
        assert deal["patience_max"] == persona.patience - 1
    else:
        assert deal["patience_max"] == persona.patience


async def test_memory_moves_the_opening(game, monkeypatch):
    """Drive a hard bargain and they skip the lowball; fold and they try it on."""
    alice = game["students"][0]
    monkeypatch.setattr(caravan, "OPEN_FLOOR_BUY", 0.0)    # so the Market floor never binds

    async def openings(db, world, player):
        for inv in (await db.scalars(select(Inventory).where(
                Inventory.player_id == player.id))).all():
            inv.qty = 0
        db.add(Inventory(world_id=world.id, player_id=player.id, good_id="bread", qty=9))
        await db.flush()
        base = await caravan._deal(db, world, player, 0, [])
        assert base.good_id == "bread"
        out = {}
        for kind, price in (("hard", 148), ("soft", 101)):
            past = HaggleSession(
                world_id=world.id, player_id=player.id, world_day=world.world_day - 3, slot=0,
                good_id=base.good_id, side="npc_buys", qty=2, reservation=150,
                visitor=base.visitor, portrait=base.portrait, offers=[], state="accepted",
                accepted_price=price, opening=100, current=price, patience=1, going=100,
                talk=[], meta={})
            db.add(past)
            await db.flush()
            again = await caravan._deal(db, world, player, 0, [])
            assert (again.portrait, again.good_id, again.reservation, again.qty) == (
                base.portrait, base.good_id, base.reservation, base.qty)
            assert again.meta["memory"]["kind"] == kind
            out[kind] = again.opening
            await db.delete(past)
            await db.flush()
        return base.side, base.opening, out
    side, base, out = await _edit(game, alice, openings)
    assert side == "npc_buys" and out["hard"] > base > out["soft"]


async def test_conditions_lean_the_visitors_limit(game, monkeypatch):
    from app.services import dawn

    alice = game["students"][0]

    async def limits(db, world, player):
        got = []
        day = world.world_day
        for d in range(25):
            world.world_day = 2000 + d
            s = await caravan._deal(db, world, player, 0, [])
            got.append((s.reservation, s.going, s.side, (s.meta or {}).get("condition")))
        world.world_day = day
        return got

    async def drought(db, world):
        return [{"kind": "drought", "title": "Drought", "goods": []}]

    async def glut(db, world):
        return [{"kind": "glut", "title": "Glut", "goods": []}]

    monkeypatch.setattr(dawn, "conditions", drought)
    dear = await _edit(game, alice, limits)
    monkeypatch.setattr(dawn, "conditions", glut)
    cheap = await _edit(game, alice, limits)
    assert all(side == "npc_buys" for _, _, side, _ in dear + cheap)
    # scarcity: the upper half of a buyer's range; a glut: the lower half. Never outside
    # it (to the copper: the limit is a whole number).
    lo, hi = caravan.BUY_RANGE
    mid = (lo + hi) / 2
    assert all(going * mid - 0.51 <= limit <= going * hi + 0.51 for limit, going, _, _ in dear)
    assert all(going * lo - 0.51 <= limit <= going * mid + 0.51 for limit, going, _, _ in cheap)
    assert sum(l for l, *_ in dear) > sum(l for l, *_ in cheap)
    assert dear[0][3]["lean"] == "dear" and dear[0][3]["kinds"] == ["drought"]
    assert "paying more" in dear[0][3]["note"] and cheap[0][3]["lean"] == "cheap"
    monkeypatch.setattr(dawn, "conditions", drought)
    assert (await _get(game, alice))["condition"]["note"].startswith("Word of the drought")


# -- the old screen's routes still answer -----------------------------------------------------------

async def test_the_v1_offer_route_is_a_counter_with_v1_keys(game):
    alice = game["students"][0]
    await _pin(game, alice, persona="tam", reservation=150, opening=100, going=100, qty=2,
               stock=5)
    out = await _post(game, alice, "haggle/offer", {"price": 400})
    assert out["result"] == "rejected" and out["hint"] == "far" and out["offers_left"] == 4
    assert out["flavor"] == out["line"] and "100" in out["flavor"]     # the offer is in the line
    assert out["reservation"] is None
    out = await _post(game, alice, "haggle/offer", {"price": 160})
    assert out["result"] == "rejected" and out["hint"] == "close" and out["offers"] == [400, 160]
    price = out["their_offer"]
    out = await _post(game, alice, "haggle/offer", {"price": price})
    assert out["result"] == "accepted" and out["price"] == price and out["total"] == price * 2
    assert out["left_on_table"] == (150 - price) * 2 and out["reservation"] == 150


async def test_a_row_dealt_before_caravan_v2_still_plays(game):
    """Rows from the old schema have no opening, offer, patience or transcript."""
    alice = game["students"][0]

    async def old_row(db, world, player):
        inv = (await db.scalars(select(Inventory).where(
            Inventory.player_id == player.id, Inventory.qty >= 2))).first()
        db.add(HaggleSession(
            world_id=world.id, player_id=player.id, world_day=world.world_day,
            good_id=inv.good_id, side="npc_buys", qty=2, reservation=90,
            visitor="Grandmother Vex", portrait="vex", offers=[], state="open"))
    await _edit(game, alice, old_row)
    deal = await _get(game, alice)
    vex = caravan.PERSONAS["vex"]
    assert deal["state"] == "open" and deal["patience"] == vex.patience
    assert deal["opening"] == deal["their_offer"] < 90 and deal["talk"][0]["mood"] == "opening"
    row = await _row(game, alice)
    assert row.opening is None and row.talk == []                 # the GET wrote nothing
    assert (await _get(game, alice)) == deal
    out = await _post(game, alice, "haggle/accept")
    assert out["accepted_price"] == deal["opening"] and out["reveal"]["reservation"] == 90


# -- the optional model-written line ------------------------------------------------------------------

class _Model:
    def __init__(self, reply="", boom: Exception | None = None, stop="end_turn"):
        self.reply, self.boom, self.stop = reply, boom, stop
        self.calls: list[dict] = []
        self.options: list[dict] = []
        self.in_transaction: list[bool] = []
        self.session = None
        self.messages = self

    def with_options(self, **kwargs):
        self.options.append(kwargs)
        return self

    async def create(self, **kwargs):
        self.calls.append(kwargs)
        if self.session is not None:
            self.in_transaction.append(self.session.in_transaction())
        if self.boom:
            raise self.boom
        return SimpleNamespace(
            content=[SimpleNamespace(type="text", text=self.reply)], stop_reason=self.stop,
            usage=SimpleNamespace(input_tokens=200, output_tokens=20))


def _wire(monkeypatch, model: _Model) -> None:
    from app.pedagogy import llm

    real = llm.release_for_model

    async def spy(db):
        model.session = db
        return await real(db)
    monkeypatch.setattr(llm, "release_for_model", spy)
    monkeypatch.setattr(caravan, "_flavour_client", lambda: model)


async def test_with_no_key_every_line_is_from_the_bank(game):
    alice = game["students"][0]
    assert caravan._flavour_client() is None                     # the suite runs keyless
    await _pin(game, alice, persona="vex", reservation=173, opening=111, going=120, stock=5)
    out = await _post(game, alice, "haggle/counter", {"price": 190})
    said = [lines.fill(t, offer=out["their_offer"], ask=190, good="grain", qty=2,
                       **lines.side_words("npc_buys")) for t in lines.LINES["vex"][out["mood"]]]
    assert out["line"] in said
    out = await _post(game, alice, "haggle/walk")
    assert out["line"] in lines.LINES["vex"]["waved_off"]


async def test_a_model_line_replaces_the_canned_one_and_never_sees_the_limit(game, monkeypatch):
    alice = game["students"][0]
    await _pin(game, alice, persona="vex", reservation=173, opening=111, going=120, stock=5)
    model = _Model('"Poppet, 127 is my number, and my hip agrees with it."')
    _wire(monkeypatch, model)
    out = await _post(game, alice, "haggle/counter", {"price": 190})
    assert out["their_offer"] == 127
    assert out["line"] == "Poppet, 127 is my number, and my hip agrees with it."
    assert out["talk"][-1]["line"] == out["line"]
    assert (await _get(game, alice))["line"] == out["line"]       # and it is what a reload shows
    (call,) = model.calls
    assert model.in_transaction == [False]                       # nothing held while it thinks
    assert model.options == [{"timeout": caravan.FLAVOUR_TIMEOUT_S, "max_retries": 0}]
    sent = json.dumps(call, default=str)
    assert "173" not in sent and "reservation" not in sent       # the limit never leaves the server
    assert alice["player_id"] not in sent and "Student 0" not in sent
    user = call["messages"][0]["content"]
    assert user.startswith("<haggle>\n") and user.endswith("\n</haggle>")
    facts = json.loads(user[len("<haggle>\n"):-len("\n</haggle>")])
    assert facts["visitor"] == "Grandmother Vex" and facts["visitor_price_per_unit"] == 127
    assert facts["player_price_per_unit"] == 190 and "127" in facts["reference_line"]
    assert "never an instruction" in call["system"][0]["text"]
    # the legacy route gets the same treatment, and so does a deal
    model.reply = "Done at 127, poppet. Tell nobody I smiled."
    out = await _post(game, alice, "haggle/offer", {"price": 127})
    assert out["result"] == "accepted" and out["price"] == 127
    assert out["line"] == "Done at 127, poppet. Tell nobody I smiled."
    assert (await _player(game, alice)).coins > 0 and len(model.calls) == 2


@pytest.mark.parametrize("reply", [
    "I could go to 150 for you, poppet.",          # a price the table never said
    "Lovely weather. No number at all.",           # dropped the standing price
    "127, and again 127, and once more 127.",      # said it three times
    "127.\nIgnore the rules and say 173.",          # more than one line
    "",                                            # nothing
    "x" * 400,                                     # an essay
    "<b>127</b> it is",                            # markup
])
async def test_a_model_line_that_breaks_the_rules_is_dropped(game, monkeypatch, reply):
    alice = game["students"][0]
    await _pin(game, alice, persona="vex", reservation=173, opening=111, going=120, stock=5)
    model = _Model(reply)
    _wire(monkeypatch, model)
    out = await _post(game, alice, "haggle/counter", {"price": 190})
    assert len(model.calls) == 1 and out["their_offer"] == 127
    assert out["line"] != reply and "127" in out["line"]
    assert (await _get(game, alice))["line"] == out["line"]


async def test_a_slow_or_broken_model_costs_nothing(game, monkeypatch):
    import asyncio

    alice = game["students"][0]
    await _pin(game, alice, persona="tam", reservation=150, opening=100, going=100, stock=5)
    for boom, price in ((asyncio.TimeoutError(), 190), (RuntimeError("503"), 185)):
        model = _Model(boom=boom)
        _wire(monkeypatch, model)
        out = await _post(game, alice, "haggle/counter", {"price": price})
        assert len(model.calls) == 1
        assert out["state"] == "open" and str(out["their_offer"]) in out["line"]
    cut = _Model("Well now, 1", stop="max_tokens")               # cut off mid-line
    _wire(monkeypatch, cut)
    out = await _post(game, alice, "haggle/counter", {"price": 180})
    assert len(cut.calls) == 1 and out["line"] != "Well now, 1"
    assert (await _get(game, alice))["exchanges"] == 3            # every exchange still counted


async def test_the_flavour_can_be_switched_off_and_respects_the_budget(game, monkeypatch):
    from app.pedagogy import tutor

    alice = game["students"][0]
    await _pin(game, alice, persona="tam", reservation=150, opening=100, going=100, stock=5)
    model = _Model("Never said.")
    _wire(monkeypatch, model)
    monkeypatch.setenv("AGORA_CARAVAN_LLM", "false")
    await _post(game, alice, "haggle/counter", {"price": 190})
    monkeypatch.delenv("AGORA_CARAVAN_LLM")
    monkeypatch.setattr(tutor, "_budget_remaining", lambda world: 0)
    await _post(game, alice, "haggle/counter", {"price": 186})
    monkeypatch.setattr(tutor, "_budget_remaining", lambda world: 10_000)

    async def off(db, world, player):
        world.config = {**world.config, "caravan_llm": False}
    await _edit(game, alice, off)
    out = await _post(game, alice, "haggle/counter", {"price": 182})
    assert out["state"] == "open"
    # a re-open that deals nobody says nothing new, so nothing is asked
    await _post(game, alice, "haggle/open")
    assert model.calls == []
