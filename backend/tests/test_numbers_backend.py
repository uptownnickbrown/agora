"""The numbers round (fix-backend): every number on screen is true.

  * directive 4: coppers never buy Market Wars points, directly or through an
    achievement or renown a purchase sets off;
  * directive 3: a Market buy that fills at once is checked against what it
    will really cost, and a refusal names the figure;
  * directive 1: Pip's chat context carries the day's one tag and its basis.
"""
from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select, update

from app.models import Player
from app.services import tournament as wars

from tests.test_finale import _begin_wars, _get, _post, _set_coins, _town

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture()
async def town(client, session_factory):
    return await _town(client, session_factory, 7)


def _scores(t: dict) -> list[tuple[str, int]]:
    return [(r["house"]["id"], r["score"]) for r in t["race"]]


# -- directive 4: coppers do not buy Wars points ---------------------------------------

def test_renown_set_off_by_coppers_never_scores():
    for reason in ("patron", "project_gift", "achievement:patron", "achievement:first_patron",
                   "achievement:lighthouse_patron", "achievement:lighthouse_founder",
                   "achievement:monopolist"):
        assert wars._units("renown", {"amount": 30, "reason": reason}) is None, reason
    # renown that was played for still scores
    assert wars._units("renown", {"amount": 30, "reason": "achievement:first_trade"}) == ("renown", 30)
    assert wars._units("renown", {"amount": 12, "reason": "errand:easy"}) == ("renown", 12)


async def test_buying_anything_with_coppers_during_the_wars_leaves_the_tally_alone(town):
    alice = town["students"][0]
    await _begin_wars(town)
    await _set_coins(town, alice, 60_000)
    async with town["session_factory"]() as db:
        async with db.begin():
            await db.execute(update(Player).where(
                Player.id == uuid.UUID(alice["player_id"])).values(renown=300))
    before = await _get(town, alice, "tournament")

    bought = []
    for path, body in (("patrons/endow", {"tier": "lamp"}),        # patron + first patron
                       ("shop/kit/buy", {"id": "basket"}),
                       ("shop/kit/grade", {"id": "basket"}),
                       ("shop/kit/spot", None),
                       ("shop/front", {"id": "front_fine"})):
        r = await _post(town, alice, path, body)
        assert r.status_code == 200, (path, r.text)
        bought.append(path)
    assert len(bought) == 5

    # the lamp did earn its achievements (rank renown still lifts the player) ...
    from app.models import PlayerAchievement
    async with town["session_factory"]() as db:
        got = set((await db.scalars(select(PlayerAchievement.achievement_id).where(
            PlayerAchievement.player_id == uuid.UUID(alice["player_id"])))).all())
    assert "patron" in got

    # ... and not one point moved for anyone
    after = await _get(town, alice, "tournament")
    assert after["me"]["points"] == before["me"]["points"] == 0
    assert _scores(after) == _scores(before)
    renown = next(x for x in after["me"]["today"]["sources"] if x["key"] == "renown")
    assert renown["units"] == 0


def test_the_wars_standing_names_the_leader_once():
    import types

    from app.services.tournament import standing_of

    def house(name, score, pos):
        return {"team_id": uuid.uuid4(), "team": types.SimpleNamespace(
            id=uuid.uuid4(), name=name), "score": score, "pos": pos}
    board = [house("House Anchor", 700, 1), house("House Lantern", 600, 2),
             house("House Quill", 551, 3)]
    st = standing_of(board, board[2]["team_id"], "now")
    assert st["leader"]["gap"] == 149 and "149 behind House Anchor" in st["line"]
    assert st["above"]["gap"] == 49        # what it takes to pass, kept for the Guild card


# -- directive 1: Pip recognises the tag the shelf calls his ----------------------------

from tests.conftest import hdr  # noqa: E402
from tests.test_stage5_backend import _edit, _town_day, town3  # noqa: E402,F401


async def test_pip_sees_the_same_tag_the_shelf_card_calls_his(town3):  # noqa: F811
    from app.models import ShopListing
    from app.pedagogy import tutor

    student = town3["students"][0]
    await _town_day(town3, 0.3)

    async def shelve(db, world):
        me = await db.get(Player, uuid.UUID(student["player_id"]))
        db.add(ShopListing(world_id=world.id, player_id=me.id, good_id="grain", qty=8,
                           price=17))
        await db.flush()
    await _edit(town3, shelve)
    r = await town3["client"].get(f"/worlds/{town3['world_id']}/shop/pays",
                                  headers=hdr(student["token"]))
    assert r.status_code == 200, r.text
    rows = {x["good_id"]: x for x in r.json()["goods"]}
    shelf_tag = int(rows["grain"]["suggest"])

    async def snap(db, world):
        me = await db.get(Player, uuid.UUID(student["player_id"]))
        s = await tutor.student_snapshot(db, world, me)
        return s, tutor.snapshot_text(s)
    s, text = await _edit(town3, snap)
    assert s["tags"]["grain"]["tag"] == shelf_tag
    assert s["tags"]["grain"]["basis"]
    assert f"grain {shelf_tag} (basis:" in text and "Pip's tag for today" in text
    # the canned Pip (no key) owns it too, rather than "I can't see a {tag}"
    reply = tutor.canned_reply(f"Why does the shelf say Pip says {shelf_tag} for grain?", s)
    assert f"{shelf_tag} for grain is my tag for today" in reply
    # and gives the real forecast rule (two minutes after sealing, not "until the close")
    fc = tutor.canned_reply("How does the forecast work?", s)
    assert "two minutes" in fc and "until the close" not in fc


# -- directive 3: a Buy costs what the button says -------------------------------------

from tests.conftest import game  # noqa: E402,F401


async def _coins_of(game, who) -> int:  # noqa: F811
    async with game["session_factory"]() as db:
        return int(await db.scalar(select(Player.coins).where(
            Player.id == uuid.UUID(who["player_id"]))))


async def _purse(game, who, coins: int) -> None:  # noqa: F811
    async with game["session_factory"]() as db:
        async with db.begin():
            await db.execute(update(Player).where(
                Player.id == uuid.UUID(who["player_id"])).values(coins=coins))


async def test_a_buy_is_held_at_what_it_really_costs(game):  # noqa: F811
    client, wid = game["client"], game["world_id"]
    alice, carol = game["students"][0], game["students"][2]
    good = alice["aptitude"]

    async def order(who, side, qty, price):
        return await client.post(f"/worlds/{wid}/orders", headers=hdr(who["token"]),
                                 json={"good_id": good, "side": side, "qty": qty,
                                       "price": price})
    for p in (40, 50):
        assert (await order(alice, "sell", 1, p)).status_code == 200
    alice_before = await _coins_of(game, alice)

    # "Buy 2 now -90" to a purse of 85: refused, and the refusal names the figure
    await _purse(game, carol, 85)
    r = await order(carol, "buy", 2, 50)
    assert r.status_code == 400
    assert "costs 90" in r.text and "purse holds 85" in r.text
    assert await _coins_of(game, carol) == 85

    # to a purse of 95 (under 2 x 50 = 100): it goes through at 90, as the button said
    await _purse(game, carol, 95)
    r = await order(carol, "buy", 2, 50)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["filled_qty"] == 2 and out["order_id"] is None
    assert sorted(t["price"] for t in out["trades"]) == [40, 50]
    assert out["coins_delta"] == -90 and await _coins_of(game, carol) == 5
    assert await _coins_of(game, alice) == alice_before + 90      # nothing minted or lost


async def test_a_short_buy_fills_what_it_can_and_escrows_only_the_rest(game):  # noqa: F811
    client, wid = game["client"], game["world_id"]
    alice, carol = game["students"][0], game["students"][2]
    good = alice["aptitude"]
    h = hdr(carol["token"])
    r = await client.post(f"/worlds/{wid}/orders", headers=hdr(alice["token"]),
                          json={"good_id": good, "side": "sell", "qty": 1, "price": 40})
    assert r.status_code == 200
    await _purse(game, carol, 85)
    r = await client.post(f"/worlds/{wid}/orders", headers=h,
                          json={"good_id": good, "side": "buy", "qty": 2, "price": 50})
    assert r.status_code == 400 and "90 in all" in r.text and "purse holds 85" in r.text
    await _purse(game, carol, 95)
    r = await client.post(f"/worlds/{wid}/orders", headers=h,
                          json={"good_id": good, "side": "buy", "qty": 2, "price": 50})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["filled_qty"] == 1 and out["order_id"]
    assert await _coins_of(game, carol) == 95 - 40 - 50
    r = await client.delete(f"/worlds/{wid}/orders/{out['order_id']}", headers=h)
    assert r.status_code == 200
    assert await _coins_of(game, carol) == 95 - 40               # the sign's 50 comes back


# -- finding 7: the Call It reveal adds up, and a written line says how to score higher -

def test_the_call_it_renown_adds_up_and_a_low_line_says_what_would_raise_it():
    import types

    from app.services import forecast as fc

    spec = {"reasons": [{"id": "r1", "text": "Fewer buyers at every price, so it settles lower."},
                        {"id": "r2", "text": "Sellers will hold out."}],
            "key": {"r1": {"supports": "down", "score": 100},
                    "r2": {"supports": "up", "score": 20}}}
    pick = types.SimpleNamespace(correct=True, confidence=2, pick="down", reason="r1",
                                 because="the slump moves the demand curve left")
    reward = {"coins": 10, "renown": 13, "streak": 4, "because_score": 68}
    out = fc._reward_explained(spec, pick, "down", reward)
    parts = out["renown_parts"]
    assert sum(x["amount"] for x in parts) == 13
    assert parts[0] == {"label": "right, with 2 feathers", "amount": fc.RENOWN_RIGHT[2]}
    assert "68 of 100" in out["because_tip"] and "Fewer buyers at every price" in out["because_tip"]
    # a full mark needs no tip; an unexplained total shows no sum rather than a wrong one
    assert fc._reward_explained(spec, pick, "down", {**reward, "because_score": 90})["because_tip"] is None
    assert fc._reward_explained(spec, pick, "down", {**reward, "renown": 99})["renown_parts"] is None


# -- findings-crier 1: a polished lead never narrates a direction the facts do not state

def test_a_polish_that_invents_a_fall_on_a_rising_day_is_rejected():
    import json

    from app.services import crier as crier_svc

    lead = {"template": {"headline": "Garments climb to 164",
                         "lede": "Garments rose 6 to 164 as a quiet spell is announced."},
            "body": []}
    bad = json.dumps({"headline": "Garments at 164, up 6",
                      "lede": "Tags cut to keep things moving: garments 164, up 6, and prices "
                              "sag while it lasts."})
    good = json.dumps({"headline": "Garments climb to 164",
                       "lede": "Garments rose 6 to 164 as the town hushes."})
    assert crier_svc._parse_polish(bad, lead) is None
    assert crier_svc._parse_polish(good, lead)["headline"] == "Garments climb to 164"


# -- findings-guild 5: the day the fund fills tops the Crier's column -----------------

def test_the_crier_tops_its_column_with_the_full_lighthouse_fund():
    from app.services.crier import compose
    from tests.test_finale import _facts

    amara = {"player_id": "p1", "name": "Amara", "shop": "Amara's shop"}
    ed = compose(_facts(
        wars=None,
        project={"state": "funded", "target": 6000, "raised": 6000, "pct": 100, "day_coins": 40,
                 "day_givers": 1, "top": amara, "top_coins": 40, "givers_total": 9,
                 "days_left": 0, "funded_today": True, "finisher": amara,
                 "matched_today": 40, "light_day": 41}), seed="s", day=40, week=6)
    first = ed["items"][0]
    assert first["kind"] == "project" and first["headline"] == "The lighthouse fund is full!"
    assert "Amara laid down the last copper, and the Guild matched 40 coppers" in first["text"]
    assert "6000 coppers raised by 9 givers" in first["text"]


# -- directive 2: Pip's "rent tonight" is the shop's own figure ------------------------

async def test_pip_quotes_the_same_rent_tonight_as_the_shop(town3):  # noqa: F811
    from app.pedagogy import tutor

    student = town3["students"][0]
    await _town_day(town3, 0.3)
    r = await town3["client"].get(f"/worlds/{town3['world_id']}/shop/front",
                                  headers=hdr(student["token"]))
    assert r.status_code == 200, r.text
    due = r.json()["rent"]["tonight"]["due"]

    async def snap(db, world):
        me = await db.get(Player, uuid.UUID(student["player_id"]))
        s = await tutor.student_snapshot(db, world, me)
        return s, tutor.snapshot_text(s)
    s, text = await _edit(town3, snap)
    assert s["lease"]["tonight"]["due"] == due
    assert f"Rent tonight" in text and f": {due} (the same figure" in text


def test_canned_pip_names_rent_tonight_from_the_shop():
    from app.pedagogy import tutor

    snap = {"lease": {"front": "Fine Front", "fixed": 35, "share_pct": 4, "last_night": None,
                      "tonight": {"due": 131, "so_far": True, "line": "x"}}}
    reply = tutor.canned_reply("how much is my rent?", snap)
    assert reply.startswith("Your rent tonight so far is 131, the same figure your shop shows.")


# -- findings-guild 15: an honour is not won by default ---------------------------------

async def test_keeper_of_the_harbour_needs_three_fish_put_back(town):
    from tests.test_finale import _did

    alice, bob = town["students"][0], town["students"][2]
    await _begin_wars(town)
    await _did(town, alice, "fishing_release", {"qty": 1})
    t = await _get(town, alice, "tournament")
    assert "best_steward" not in {h["key"] for h in t["honours"]}
    rule = next(h for h in t["rules"]["prizes"]["honours"] if h["key"] == "best_steward")
    assert rule["min"] == 3
    await _did(town, bob, "fishing_release", {"qty": 3})
    t = await _get(town, alice, "tournament")
    hon = {h["key"]: h for h in t["honours"]}
    assert hon["best_steward"]["player_id"] == bob["player_id"] and hon["best_steward"]["value"] == 3
