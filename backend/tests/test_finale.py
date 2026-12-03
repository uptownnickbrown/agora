"""Stage 4, section D: the Market Wars (real rules) and the town project.

What is pinned here:
  * houses are mixed-specialty and stay balanced in size;
  * the Wars' schedule rides in the tournament_start event, the race is
    recomputed from econ_events, is stable under re-computation, and matches
    the snapshots the close files;
  * caps, the handicap, the daily house objective, and what never scores
    (visitors, dev grants, events outside the window, the prizes themselves);
  * the final bell: champion banner + title, three individual honours, the
    Crier's lead, the dawn block;
  * the town project: announcement, public gifts, exact coin movement,
    funding, lighting (harbour, effort, town perks), failure with full
    refunds, and the free riders getting the light all the same;
  * the Call It template, the letter question, the Crier items, the
    instructor read, and that every GET is a pure read.
"""
from __future__ import annotations

import uuid

import pytest
from sqlalchemy import func, select, update

from app import template as T
from app.models import (
    CrierEdition,
    CrierPost,
    EconEvent,
    Player,
    PlayerAchievement,
    PlayerCosmetic,
    ProjectContribution,
    ScheduledEvent,
    Team,
    TownProject,
    World,
)
from app.services import project as project_svc
from app.services import renown as renown_svc
from app.services import tournament as wars
from app.services import worlds as worlds_svc
from app.services.common import emit

from tests.conftest import hdr, join, make_world, quiet_npcs, register

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


DAY = lambda week, d: (week - 1) * T.DAYS_PER_WEEK + d   # noqa: E731 - the script's own clock
WARS_START = DAY(7, 1)        # the beat fires at this day's close
FIRST, LAST = WARS_START + 1, DAY(7, 5)
ANNOUNCE, DEADLINE, LIGHT = DAY(5, 2), DAY(6, 5), DAY(6, 7)


# -- helpers ------------------------------------------------------------------------

@pytest.fixture()
async def town(client, session_factory):
    """A quiet world with an instructor and seven students (six houses, one of
    two members: the handicap has something to do)."""
    return await _town(client, session_factory, 7)


async def _town(client, session_factory, n: int) -> dict:
    instructor = await register(client, name="Prof. Marshall")
    world = await make_world(client, instructor["token"])
    students = []
    for i in range(n):
        s = await register(client, name=f"Student {i}")
        j = await join(client, s["token"], world["join_code"])
        students.append({**s, **j})
    await quiet_npcs(session_factory, world["world_id"])
    return {"client": client, "instructor": instructor, "world_id": world["world_id"],
            "students": students, "session_factory": session_factory}


async def _jump(town, day: int, week: int, state: str = "active") -> None:
    """Put the world on `day` of `week`. Beats before that day are marked
    fired, so the first close runs only what is due from then on."""
    wid = uuid.UUID(town["world_id"])
    async with town["session_factory"]() as db:
        async with db.begin():
            await db.execute(update(World).where(World.id == wid).values(
                world_day=day, current_week=week, state=state))
            await db.execute(update(ScheduledEvent).where(
                ScheduledEvent.world_id == wid, ScheduledEvent.world_day < day)
                .values(executed=True))


async def _close(town, n: int = 1) -> None:
    for _ in range(n):
        r = await town["client"].post(f"/worlds/{town['world_id']}/instructor/close-day",
                                      headers=hdr(town["instructor"]["token"]))
        assert r.status_code == 200, r.text


async def _get(town, who, path: str):
    r = await town["client"].get(f"/worlds/{town['world_id']}/{path}", headers=hdr(who["token"]))
    assert r.status_code == 200, r.text
    return r.json()


async def _post(town, who, path: str, body: dict | None = None):
    return await town["client"].post(f"/worlds/{town['world_id']}/{path}",
                                     headers=hdr(who["token"]), json=body or {})


async def _give(town, who, coins) -> dict:
    r = await _post(town, who, "project/contribute", {"coins": coins})
    assert r.status_code == 200, r.text
    return r.json()


async def _coins(town, who) -> int:
    async with town["session_factory"]() as db:
        return int(await db.scalar(select(Player.coins).where(
            Player.id == uuid.UUID(who["player_id"]))))


async def _set_coins(town, who, coins: int) -> None:
    async with town["session_factory"]() as db:
        async with db.begin():
            await db.execute(update(Player).where(
                Player.id == uuid.UUID(who["player_id"])).values(coins=coins))


async def _did(town, who, kind: str, payload: dict | None = None, day: int | None = None):
    """Write one event the way the game does (services.common.emit)."""
    wid = uuid.UUID(town["world_id"])
    async with town["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, wid)
            real_day = world.world_day
            if day is not None:
                world.world_day = day
            if kind == "renown":
                player = await db.get(Player, uuid.UUID(who["player_id"]))
                await renown_svc.award(db, world, player, payload["amount"], payload["reason"])
            else:
                await emit(db, world, kind, payload or {}, actor=uuid.UUID(who["player_id"]))
            await db.flush()
            world.world_day = real_day


async def _events(town, kind: str) -> list[EconEvent]:
    async with town["session_factory"]() as db:
        return list((await db.scalars(select(EconEvent).where(
            EconEvent.world_id == uuid.UUID(town["world_id"]), EconEvent.kind == kind)
            .order_by(EconEvent.id))).all())


async def _house_of(town, who) -> str:
    async with town["session_factory"]() as db:
        p = await db.get(Player, uuid.UUID(who["player_id"]))
        return str(p.team_id)


async def _begin_wars(town) -> None:
    """Close the day the Market Wars beat fires on: day one of the Wars opens."""
    await _jump(town, WARS_START, 7)
    await _close(town)


def _row(race: list[dict], team_id: str) -> dict:
    return next(r for r in race if r["house"]["id"] == team_id)


# -- houses -------------------------------------------------------------------------

def test_house_slots_stay_balanced_and_rotate():
    for n in range(1, 40):
        sizes = [0] * 6
        for i in range(n):
            sizes[worlds_svc.house_slot(i, 6)] += 1
        assert max(sizes) - min(sizes) <= 1
    # the first six joiners land where they always did
    assert [worlds_svc.house_slot(i, 6) for i in range(6)] == [0, 1, 2, 3, 4, 5]
    # every house collects all three specialties once three rounds have joined
    for house in range(6):
        aptitudes = {i % 3 for i in range(18) if worlds_svc.house_slot(i, 6) == house}
        assert aptitudes == {0, 1, 2}
    assert worlds_svc.house_slot(5, 0) == 0


async def test_houses_are_mixed_specialty(client, session_factory):
    town = await _town(client, session_factory, 18)
    async with session_factory() as db:
        players = (await db.scalars(select(Player).where(
            Player.world_id == uuid.UUID(town["world_id"]), ~Player.is_npc))).all()
        teams = (await db.scalars(select(Team).where(
            Team.world_id == uuid.UUID(town["world_id"])))).all()
    assert len(teams) == 6
    for team in teams:
        members = [p for p in players if p.team_id == team.id]
        assert len(members) == 3
        assert {p.aptitude_good for p in members} == {"grain", "wool", "wood"}


# -- the Market Wars: before, and the start ------------------------------------------

async def test_tournament_is_idle_until_it_begins_and_the_rules_are_public(town):
    alice = town["students"][0]
    t = await _get(town, alice, "tournament")
    assert t["status"] == "idle" and t["race"] == [] and t["me"] is None and t["final"] is None
    assert t["starts"] is None                       # week 1: the date is not out yet
    keys = {s["key"] for s in t["rules"]["sources"]}
    assert keys == {"renown", "stars", "errands", "calls", "steward"}
    assert all(s["points"] > 0 and s["cap"] > 0 for s in t["rules"]["sources"])
    assert t["rules"]["prizes"]["house"]["cosmetic"] == "banner_wars"
    assert {h["key"] for h in t["rules"]["prizes"]["honours"]} == {
        "best_rush", "best_forecaster", "best_steward"}
    # from week six the Guild posts when it starts
    await _jump(town, DAY(6, 3), 6)
    t = await _get(town, alice, "tournament")
    assert t["status"] == "idle"
    assert t["starts"] == {"day": FIRST, "in_days": FIRST - DAY(6, 3)}


async def test_the_start_beat_freezes_the_schedule_into_the_event(town):
    alice = town["students"][0]
    await _begin_wars(town)
    (start,) = await _events(town, "tournament_start")
    p = start.payload
    assert p["first_day"] == FIRST and p["last_day"] == LAST and LAST - FIRST + 1 == 4
    assert len(p["objectives"]) == 4 and len(set(p["objectives"])) == 4
    assert set(p["objectives"]) <= set(wars.OBJECTIVES)
    assert sorted(p["sizes"].values()) == [1, 1, 1, 1, 1, 2]

    state = await _get(town, alice, "state")
    assert state["world"]["state"] == "tournament" and state["world"]["variant"] == "tournament"
    t = await _get(town, alice, "tournament")
    assert t["status"] == "active" and t["day"] == 1 and t["of"] == 4
    assert [s["day"] for s in t["schedule"]] == [FIRST, FIRST + 1, FIRST + 2, LAST]
    assert [s["state"] for s in t["schedule"]] == ["today", "ahead", "ahead", "ahead"]
    assert [s["objective"]["key"] for s in t["schedule"]] == p["objectives"]
    assert t["objective"]["key"] == p["objectives"][0] and t["objective"]["progress"] == 0
    assert len(t["race"]) == 6 and all(r["score"] == 0 for r in t["race"])
    assert sum(1 for r in t["race"] if r["you"]) == 1
    assert t["me"]["counts"] and t["me"]["points"] == 0 and t["handicap"]["largest"] == 2
    # the Crier announced it, with the rules in plain words
    async with town["session_factory"]() as db:
        post = await db.scalar(select(CrierPost).where(
            CrierPost.world_id == uuid.UUID(town["world_id"]), CrierPost.kind == "event",
            CrierPost.world_day == WARS_START))
    assert "MARKET WARS" in post.title.upper() and "coppers do not" in post.body


async def test_the_deal_of_objectives_is_seeded_from_the_world_secret(town):
    async with town["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(town["world_id"]))
        a = wars.deal_objectives(world, FIRST, 4)
        assert a == wars.deal_objectives(world, FIRST, 4)
        seeds = set()
        for i in range(12):
            world.config = {**world.config, "rng_seed": f"s{i}"}
            seeds.add(tuple(wars.deal_objectives(world, FIRST, 4)))
        assert len(seeds) > 3                       # the secret, not the world id, decides
        assert len(wars.deal_objectives(world, FIRST, 7)) == 7
        db.expunge_all()


# -- scoring -------------------------------------------------------------------------

async def test_scores_come_from_the_event_log_with_caps_handicap_and_objective(town):
    s = town["students"]
    alice, pair_a, pair_b = s[0], s[1], s[6]         # s[1] and s[6] share a house (2 members)
    assert await _house_of(town, pair_a) == await _house_of(town, pair_b)
    await _begin_wars(town)

    # before the window, and a dev grant inside it: neither scores
    await _did(town, alice, "rush_finished", {"stars": 9, "revenue": 50}, day=FIRST - 2)
    await _did(town, alice, "renown", {"amount": 500, "reason": "dev_grant"})
    assert (await _get(town, alice, "tournament"))["me"]["points"] == 0

    # alice (a house of one): stars over the cap, an errand, a right call, fish over the cap
    await _did(town, alice, "rush_finished", {"stars": 10, "revenue": 300})
    await _did(town, alice, "rush_finished", {"stars": 9, "revenue": 280})     # 19 stars: cap 15
    await _did(town, alice, "errand_done", {"id": "e1", "kind": "easy", "renown": 10})
    await _did(town, alice, "renown", {"amount": 30, "reason": "errand:easy"})
    await _did(town, alice, "forecast_called", {"forecast": "x", "template": "quiet_close"})
    await _did(town, alice, "forecast_reward", {"forecast": "x", "coins": 5, "confidence": 1})
    await _did(town, alice, "fishing_release", {"qty": 4})
    await _did(town, alice, "fishing_release", {"qty": 4})                      # 8 fish: cap 5
    expect_alice = 15 * 6 + 10 + 30 + 25 + 5 * 5
    # the pair: one works, one does nothing
    await _did(town, pair_a, "renown", {"amount": 60, "reason": "errand:work"})

    t = await _get(town, alice, "tournament")
    assert t["me"]["points"] == expect_alice == t["me"]["today"]["points"]
    by_key = {x["key"]: x for x in t["me"]["today"]["sources"]}
    assert by_key["stars"]["units"] == 15 and by_key["steward"]["units"] == 5
    assert by_key["calls"]["units"] == 1 and by_key["errands"]["units"] == 1
    assert by_key["renown"]["units"] == 30

    obj = t["objective"]
    spec = wars.OBJECTIVES[obj["key"]]
    progress = {"stars": 15, "errands": 1, "placed": 1, "steward": 5, "renown": 30}[spec["source"]]
    assert obj["target"] == max(1, -(-int(spec["per_member"] * 100) // 100))   # ceil for one member
    met = progress >= obj["target"]
    assert obj["met"] == met and obj["bonus"] == wars.BONUS_PER_MEMBER
    # a house of one in a town whose largest house has two: points x 2 / 1
    mine = _row(t["race"], await _house_of(town, alice))
    assert mine["score"] == (expect_alice + (wars.BONUS_PER_MEMBER if met else 0)) * 2
    assert mine["pos"] == 1 and mine["behind"] == 0 and mine["you"]
    assert mine["days"][0] == mine["score"] and mine["days"][1:] == [0, 0, 0]

    # the pair's house is not scaled (it is the largest): 60 renown, plus its own bonus if met
    pair = _row(t["race"], await _house_of(town, pair_a))
    pair_view = await _get(town, pair_a, "tournament")
    pair_met = pair_view["objective"]["met"]
    assert pair_view["objective"]["target"] == max(1, -(-int(spec["per_member"] * 200) // 100))
    assert pair["score"] == 60 + (2 * wars.BONUS_PER_MEMBER if pair_met else 0)
    assert pair["members"] == 2
    assert [m["points"] for m in pair_view["house"]] == [60, 0]
    assert pair_view["me"]["house_rank"] == 1 and pair_view["me"]["house_of"] == 2

    # stable under re-computation, for every viewer
    again = await _get(town, alice, "tournament")
    assert again == t
    other = await _get(town, s[2], "tournament")
    assert [(r["house"]["id"], r["score"]) for r in other["race"]] == \
           [(r["house"]["id"], r["score"]) for r in t["race"]]
    # the honours so far: named, with the value that earned them
    hon = {h["key"]: h for h in t["honours"]}
    assert hon["best_rush"]["merchant"] == alice["merchant"] and hon["best_rush"]["value"] == 10
    assert hon["best_forecaster"]["value"] == 1
    assert hon["best_steward"]["value"] == 8          # the honour counts every fish, uncapped


async def test_visitors_play_but_do_not_score_for_a_house(town):
    alice, visitor = town["students"][1], town["students"][2]
    async with town["session_factory"]() as db:
        async with db.begin():
            await db.execute(update(Player).where(
                Player.id == uuid.UUID(visitor["player_id"])).values(is_visitor=True))
    await _begin_wars(town)
    (start,) = await _events(town, "tournament_start")
    assert await _house_of(town, visitor) not in start.payload["sizes"]
    await _did(town, visitor, "rush_finished", {"stars": 5, "revenue": 90})
    t = await _get(town, visitor, "tournament")
    assert t["me"]["counts"] is False and t["me"]["points"] == 30
    assert all(r["score"] == 0 for r in t["race"]) and len(t["race"]) == 5
    assert t["honours"] == []
    assert (await _get(town, alice, "tournament"))["honours"] == []


async def test_a_tournament_day_closes_into_a_snapshot_and_the_crier_leads_with_it(town):
    alice, bob = town["students"][0], town["students"][2]
    await _begin_wars(town)
    await _did(town, alice, "rush_finished", {"stars": 4, "revenue": 120})
    await _did(town, bob, "errand_done", {"id": "e1", "kind": "easy", "renown": 10})
    before = await _get(town, alice, "tournament")
    await _close(town)

    (snap,) = await _events(town, "tournament_day")
    assert snap.world_day == FIRST and snap.payload["index"] == 1 and not snap.payload["final"]
    after = await _get(town, alice, "tournament")
    assert after["day"] == 2 and after["schedule"][0]["state"] == "done"
    # the snapshot IS the recomputation
    assert [(b["team"], b["score"]) for b in snap.payload["board"]] == \
           [(r["house"]["id"], r["score"]) for r in after["race"]]
    assert [(r["house"]["id"], r["days"][0]) for r in after["race"]] == \
           [(r["house"]["id"], r["days"][0]) for r in before["race"]]

    async with town["session_factory"]() as db:
        wid = uuid.UUID(town["world_id"])
        post = await db.scalar(select(CrierPost).where(
            CrierPost.world_id == wid, CrierPost.kind == "event", CrierPost.world_day == FIRST))
        edition = await db.scalar(select(CrierEdition).where(
            CrierEdition.world_id == wid, CrierEdition.world_day == FIRST))
    assert post.title.startswith("Market Wars, day 1 of 4:") and "leads by" in post.title
    lead = edition.data["lead"]
    assert lead["kind"] == "beat" and "Market Wars" in lead["headline"]
    assert lead["art"] == "events/market_wars"
    kinds = [it["kind"] for it in edition.data["items"]]
    assert "wars" in kinds and "houses" not in kinds
    item = next(it for it in edition.data["items"] if it["kind"] == "wars")
    assert item["who"]["name"] == "Student" and "House" in item["headline"] + item["text"]

    dawn = await _get(town, alice, "dawn")
    block = dawn["tournament"]
    assert block["index"] == 1 and block["of"] == 4 and not block["final"]
    assert block["house"]["pos"] == 1 and block["house"]["day_score"] == block["house"]["score"]
    assert block["me"]["points"] == 24 and block["me"]["sources"][0]["key"] == "stars"
    assert block["next"]["key"] == after["schedule"][1]["objective"]["key"]
    assert len(block["race"]) == 6


async def test_the_final_bell_names_a_champion_and_awards_the_prizes(town):
    s = town["students"]
    alice, bob, carol = s[0], s[2], s[3]            # three houses of one
    await _begin_wars(town)
    await _did(town, alice, "rush_finished", {"stars": 6, "revenue": 200})
    await _did(town, bob, "fishing_release", {"qty": 3})
    await _close(town)
    await _did(town, alice, "forecast_reward", {"forecast": "x", "coins": 5, "confidence": 1})
    await _did(town, carol, "rush_finished", {"stars": 2, "revenue": 40})
    await _close(town, 2)
    # last day: the tournament_end beat fires at the START of this close, and
    # the day's own events must still count
    await _did(town, alice, "errand_done", {"id": "e9", "kind": "easy", "renown": 10})
    live = await _get(town, alice, "tournament")
    assert live["status"] == "active" and live["day"] == 4
    await _close(town)

    (final,) = await _events(town, "tournament_final")
    assert final.world_day == LAST
    champ_team = await _house_of(town, alice)
    assert final.payload["champion"]["team"] == champ_team
    assert len(await _events(town, "tournament_day")) == 4
    assert len(await _events(town, "tournament_end")) == 1

    t = await _get(town, alice, "tournament")
    assert t["status"] == "over" and t["objective"] is None
    assert (await _get(town, alice, "state"))["world"]["state"] == "active"
    # the recomputed race is the final tally, prizes and all later play notwithstanding
    assert [(r["house"]["id"], r["score"]) for r in t["race"]] == \
           [(b["team"], b["score"]) for b in final.payload["standings"]]
    assert [(r["house"]["id"], r["score"]) for r in t["race"]] == \
           [(r["house"]["id"], r["score"]) for r in live["race"]]
    await _did(town, bob, "rush_finished", {"stars": 15, "revenue": 900}, day=LAST)   # after the bell
    assert (await _get(town, alice, "tournament"))["race"] == t["race"]

    fin = t["final"]
    assert fin["champion"]["id"] == champ_team and fin["won"] is True
    assert (await _get(town, bob, "tournament"))["final"]["won"] is False
    hon = {h["key"]: h for h in fin["honours"]}
    assert hon["best_rush"]["player_id"] == alice["player_id"] and hon["best_rush"]["you"]
    assert hon["best_forecaster"]["player_id"] == alice["player_id"]
    assert hon["best_steward"]["player_id"] == bob["player_id"]
    assert {x["title"] for x in t["titles"]} == {
        "Champion of the Market Wars", "Bell of the Wars", "Oracle of the Wars"}
    assert [x["title"] for x in (await _get(town, bob, "tournament"))["titles"]] == [
        "Keeper of the Harbour"]

    async with town["session_factory"]() as db:
        banner = (await db.scalars(select(PlayerCosmetic.player_id).where(
            PlayerCosmetic.cosmetic_id == wars.BANNER_COSMETIC))).all()
        achieved = {(a.player_id, a.achievement_id) for a in (await db.scalars(
            select(PlayerAchievement).where(
                PlayerAchievement.world_id == uuid.UUID(town["world_id"])))).all()}
        post = (await db.scalars(select(CrierPost).where(
            CrierPost.world_id == uuid.UUID(town["world_id"]), CrierPost.kind == "event",
            CrierPost.world_day == LAST))).all()
    assert [str(p) for p in banner] == [alice["player_id"]]
    assert (uuid.UUID(alice["player_id"]), "market_wars_champion") in achieved
    assert (uuid.UUID(alice["player_id"]), "wars_best_rush") in achieved
    assert (uuid.UUID(bob["player_id"]), "wars_best_steward") in achieved
    assert (uuid.UUID(bob["player_id"]), "market_wars_champion") not in achieved
    assert any(p.title.startswith("The Market Wars conclude:") and "triumphant" in p.title
               for p in post)

    dawn = await _get(town, alice, "dawn")
    assert dawn["tournament"]["final"] and dawn["tournament"]["won"]
    assert dawn["tournament"]["champion"]["id"] == champ_team
    assert {a["id"] for a in dawn["achievements"]} >= {"market_wars_champion", "wars_best_rush"}
    names = {a["id"]: a["name"] for a in dawn["achievements"]}
    assert names["market_wars_champion"] == "Market Wars Champion"
    assert names["wars_best_rush"] == "Bell of the Wars"
    # a later close does not reopen or re-award anything
    await _close(town)
    assert len(await _events(town, "tournament_final")) == 1
    assert (await _get(town, alice, "tournament"))["race"] == t["race"]


async def test_a_dead_heat_of_zeros_crowns_nobody(town):
    await _begin_wars(town)
    await _close(town, 4)
    (final,) = await _events(town, "tournament_final")
    assert final.payload["champion"] is None and final.payload["honours"] == []
    async with town["session_factory"]() as db:
        assert not (await db.scalars(select(PlayerCosmetic).where(
            PlayerCosmetic.cosmetic_id == wars.BANNER_COSMETIC))).all()
    t = await _get(town, town["students"][0], "tournament")
    assert t["status"] == "over" and t["final"]["won"] is False


async def test_a_dead_heat_at_the_top_shares_the_crown(town):
    """Two houses level on score and objectives: the alphabet orders the
    table but never picks the winner. Both are champions, both bannered."""
    s = town["students"]
    alice, bob, carol = s[0], s[2], s[3]            # three houses of one
    await _begin_wars(town)
    for who in (alice, bob):
        await _did(town, who, "errand_done", {"id": "e1", "kind": "easy", "renown": 10})
    # (carol does nothing: any act of hers could meet the day's seeded objective)
    await _close(town)
    t = await _get(town, carol, "tournament")
    a, b = _row(t["race"], await _house_of(town, alice)), _row(t["race"], await _house_of(town, bob))
    assert a["score"] == b["score"] > 0 and a["pos"] == b["pos"] == 1
    async with town["session_factory"]() as db:
        day_post = (await db.scalars(select(CrierPost).where(
            CrierPost.world_id == uuid.UUID(town["world_id"]), CrierPost.kind == "event",
            CrierPost.world_day == FIRST))).all()
    assert any(" level on " in p.title and "leads by 0" not in p.title for p in day_post)
    await _close(town, 3)

    (final,) = await _events(town, "tournament_final")
    crowned = {c["team"] for c in final.payload["champions"]}
    assert crowned == {await _house_of(town, alice), await _house_of(town, bob)}
    assert final.payload["champion"]["team"] in crowned
    for who, won in ((alice, True), (bob, True), (carol, False)):
        fin = (await _get(town, who, "tournament"))["final"]
        assert fin["won"] is won and len(fin["champions"]) == 2
    async with town["session_factory"]() as db:
        banner = {str(p) for p in (await db.scalars(select(PlayerCosmetic.player_id).where(
            PlayerCosmetic.cosmetic_id == wars.BANNER_COSMETIC))).all()}
        post = (await db.scalars(select(CrierPost).where(
            CrierPost.world_id == uuid.UUID(town["world_id"]), CrierPost.kind == "event",
            CrierPost.world_day == LAST))).all()
    assert banner == {alice["player_id"], bob["player_id"]}
    assert any("dead heat" in p.title and "share the crown" in p.title for p in post)
    dawn = (await _get(town, bob, "dawn"))["tournament"]
    assert dawn["won"] is True and len(dawn["champions"]) == 2


async def test_a_stage_set_by_hand_still_has_rules(town):
    """The playtest kit's scene (or a state flip) has no start event: the
    Wars run from that day for four, and reads do not fall over."""
    alice = town["students"][0]
    await _jump(town, 20, 3, state="tournament")
    t = await _get(town, alice, "tournament")
    assert t["status"] == "active" and t["day"] == 1 and t["of"] == 4
    assert len(t["schedule"]) == 4 and t["objective"] is not None
    await _did(town, alice, "errand_done", {"id": "e1", "kind": "easy", "renown": 10})
    assert (await _get(town, alice, "tournament"))["me"]["points"] == 10
    r = await town["client"].post(f"/dev/worlds/{town['world_id']}/scene",
                                  headers=hdr(alice["token"]), json={"variant": "tournament"})
    assert r.status_code == 200, r.text
    assert (await _get(town, alice, "tournament"))["first_day"] == 20


async def test_a_failing_finale_hook_never_stops_the_close(town, monkeypatch):
    async def boom(db, world):
        raise RuntimeError("the tally caught fire")

    monkeypatch.setattr(wars, "close_hook", boom)
    monkeypatch.setattr(project_svc, "close_hook", boom)
    await _begin_wars(town)
    await _close(town)
    state = await _get(town, town["students"][0], "state")
    assert state["world"]["day"] == FIRST + 1


# -- the town project ------------------------------------------------------------------

async def test_no_project_before_the_announcement(town):
    alice = town["students"][0]
    p = await _get(town, alice, "project")
    assert p == {"exists": False, "state": "none", "key": None, "name": None, "today": 0}
    r = await _post(town, alice, "project/contribute", {"coins": 50})
    assert r.status_code == 400 and "no project" in r.json()["detail"]
    assert (await _get(town, alice, "dawn"))["project"] is None


async def _announce(town) -> dict:
    await _jump(town, ANNOUNCE, 5)
    await _close(town)
    return await _get(town, town["students"][0], "project")


async def test_the_announcement_opens_the_fund(town):
    p = await _announce(town)
    assert p["exists"] and p["state"] == "open" and p["key"] == "lighthouse"
    # balance v3: 400 a head (was 200), about two thirds of a week-5 day each
    assert p["target"] == 400 * 8 and p["raised"] == 0 and p["pct"] == 0     # floor of 8 heads
    assert p["fair_share"] == 400 and p["merchants"] == 7 and p["silent"] == 7
    assert p["announced_day"] == ANNOUNCE + 1 and p["deadline_day"] == DEADLINE
    assert p["days_left"] == DEADLINE - ANNOUNCE and p["light_day"] == LIGHT + 1
    assert {e["key"] for e in p["effects"]} >= {"harbour", "effort"}
    assert p["me"] == {"given": 0, "gifts": 0, "refunded": 0, "can_give": True, "min": 10,
                       "max": T.BALANCE["starting_coins"], "fair_share_met": False}
    assert p["givers"] == [] and p["history"] == []
    alice = town["students"][0]
    state = await _get(town, alice, "state")
    assert state["world"]["headline"]["title"] == "The town means to build a lighthouse"
    dawn = await _get(town, alice, "dawn")
    assert dawn["project"]["news"] == "announced" and dawn["project"]["raised"] == 0
    assert dawn["teaser"]["kind"] == "project" and "lighthouse fund closes" in dawn["teaser"]["title"]
    # announcing twice (a replayed beat) makes no second fund
    async with town["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(town["world_id"]))
            await project_svc.announce(db, world, {"key": "lighthouse"})
        assert await db.scalar(select(func.count()).select_from(TownProject)) == 1


async def test_a_gift_moves_exactly_its_coppers_and_is_public_by_name(town):
    alice, bob = town["students"][0], town["students"][1]
    await _announce(town)
    start = await _coins(town, alice)

    for bad in (0, 5, -20):
        r = await _post(town, alice, "project/contribute", {"coins": bad})
        assert r.status_code == 400 and "smallest gift" in r.json()["detail"]
    for unparseable in (12.5, "50", True, None):
        r = await _post(town, alice, "project/contribute", {"coins": unparseable})
        assert r.status_code == 422
    r = await _post(town, alice, "project/contribute", {"coins": start + 1})
    assert r.status_code == 400 and "not enough coins" in r.json()["detail"]
    assert await _coins(town, alice) == start

    out = await _give(town, alice, 60)
    assert out["taken"] == 60 and out["coins"] == start - 60 and not out["funded"]
    assert out["renown"]["gained"] == project_svc.GIFT_RENOWN
    out2 = await _give(town, alice, 40)
    assert out2["renown"] is None                    # the name goes on the list once
    assert await _coins(town, alice) == start - 100

    p = await _get(town, bob, "project")
    assert p["raised"] == 100 and p["remaining"] == p["target"] - 100
    assert p["pct"] == 100 * 100 // p["target"]
    (row,) = p["givers"]
    assert row["merchant"] == alice["merchant"] and row["coins"] == 100 and not row["you"]
    assert "email" not in str(p) and p["givers_count"] == 1 and p["silent"] == 6
    assert p["history"] == [{"day": ANNOUNCE + 1, "coins": 100, "matched": 0, "raised": 100}]
    assert p["me"]["given"] == 0
    mine = await _get(town, alice, "project")
    assert mine["me"]["given"] == 100 and mine["me"]["gifts"] == 2 and mine["givers"][0]["you"]

    events = await _events(town, "project_contribution")
    assert [e.payload["coins"] for e in events] == [60, 40]
    assert events[-1].payload["raised"] == 100 and str(events[0].actor_player_id) == alice["player_id"]
    async with town["session_factory"]() as db:
        proj = await db.scalar(select(TownProject))
        total = await db.scalar(select(func.sum(ProjectContribution.coins)))
    assert proj.raised == total == 100


async def test_demo_visitors_gifts_are_counted_but_not_named(town):
    alice, visitor = town["students"][0], town["students"][2]
    await _announce(town)
    async with town["session_factory"]() as db:
        async with db.begin():
            await db.execute(update(Player).where(
                Player.id == uuid.UUID(visitor["player_id"])).values(is_visitor=True))
    await _give(town, visitor, 30)
    p = await _get(town, alice, "project")
    assert p["raised"] == 30 and p["givers"] == [] and p["others"] == 30
    own = await _get(town, visitor, "project")
    assert [g["you"] for g in own["givers"]] == [True] and own["others"] == 0
    inst = (await _get(town, town["instructor"], "instructor/finale"))["project"]
    assert inst["visitor_coins"] == 30 and all(m["coins"] == 0 for m in inst["merchants"])


async def _fund(town, givers: list[dict]) -> dict:
    """Fill the fund from the given merchants' purses (the last one tops up,
    and so gives the most)."""
    target = (await _get(town, givers[0], "project"))["target"]
    share = target // len(givers) - 50
    out = {}
    for i, who in enumerate(givers):
        await _set_coins(town, who, 5000)
        out = await _give(town, who, share if i < len(givers) - 1 else 5000)
    return out


async def test_a_full_fund_is_lit_and_everyone_gets_the_light(town):
    s = town["students"]
    alice, bob, rider = s[0], s[1], s[5]
    await _announce(town)
    out = await _fund(town, [alice, bob])
    target = out["project"]["target"]
    # the last gift is capped at what the fund still needed
    assert out["funded"] and out["taken"] == target // 2 + 50 and out["asked"] == 5000
    assert out["coins"] == 5000 - out["taken"]
    assert out["project"]["state"] == "funded" and out["project"]["remaining"] == 0
    assert out["project"]["me"]["can_give"] is False
    r = await _post(town, rider, "project/contribute", {"coins": 50})
    assert r.status_code == 400 and "full" in r.json()["detail"]
    (funded,) = await _events(town, "project_funded")
    assert funded.payload["raised"] == target and funded.payload["givers"] == 2
    state = await _get(town, rider, "state")
    assert "lighthouse" not in {c["kind"] for c in state["world"]["conditions"]}
    assert project_svc.town_perks(World(config={})) == {"walk_ins": 0, "effort": 0}

    async with town["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(town["world_id"]))
        cap_before = world.config["fish_capacity"]
    # spend the riders' effort so the lamp's extra shows at dawn
    async with town["session_factory"]() as db:
        async with db.begin():
            await db.execute(update(Player).where(
                Player.world_id == uuid.UUID(town["world_id"]), ~Player.is_npc).values(effort=0))
    await _jump(town, LIGHT, 7)
    coins_before = {x["player_id"]: await _coins(town, x) for x in s}
    await _close(town)

    p = await _get(town, rider, "project")
    assert p["state"] == "lit" and p["lit_day"] == LIGHT + 1 and p["me"]["given"] == 0
    async with town["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(town["world_id"]))
        assert world.config["fish_capacity"] == cap_before + cap_before * 25 // 100
        assert project_svc.town_perks(world) == {"walk_ins": 2, "effort": 3}
        assert project_svc.with_town_perks(world, {"walk_ins": 1, "tip_pct": 5}) == {
            "walk_ins": 3, "tip_pct": 5}
        efforts = {str(pl.id): pl.effort for pl in (await db.scalars(select(Player).where(
            Player.world_id == world.id, ~Player.is_npc))).all()}
        achieved = {(str(a.player_id), a.achievement_id) for a in (await db.scalars(
            select(PlayerAchievement).where(PlayerAchievement.world_id == world.id))).all()}
    # every merchant woke with the lamp's extra effort, givers and free riders alike
    assert set(efforts.values()) == {T.BALANCE["effort_per_day"] + 3}
    assert (alice["player_id"], "lighthouse_patron") in achieved
    assert (bob["player_id"], "lighthouse_patron") in achieved
    assert (bob["player_id"], "lighthouse_founder") in achieved      # the larger gift
    assert not any(pid == rider["player_id"] for pid, _ in achieved)
    # lighting moves no coppers: the gifts were the price
    assert {x["player_id"]: await _coins(town, x) for x in s} == coins_before

    state = await _get(town, rider, "state")
    cond = next(c for c in state["world"]["conditions"] if c["kind"] == "lighthouse")
    assert cond["title"] == "The lighthouse is lit" and cond["effort"] == 3
    dawn = await _get(town, rider, "dawn")
    assert dawn["project"]["news"] == "lit" and dawn["project"]["lit"]
    assert dawn["project"]["effort_bonus"] == 3 and dawn["project"]["given"] == 0
    assert (await _get(town, alice, "dawn"))["project"]["patron"] is True
    # the effect is paid again at every later dawn, and logged each time
    async with town["session_factory"]() as db:
        async with db.begin():
            await db.execute(update(Player).where(
                Player.id == uuid.UUID(rider["player_id"])).values(effort=5))
    await _close(town)
    async with town["session_factory"]() as db:
        assert (await db.get(Player, uuid.UUID(rider["player_id"]))).effort == 5 + 20 + 3
        world = await db.get(World, uuid.UUID(town["world_id"]))
        assert world.config["fish_capacity"] == cap_before + cap_before * 25 // 100   # once only
    effects = await _events(town, "project_effect")
    assert len(effects) == 2 and effects[-1].payload["effort"] == 3
    assert len(await _events(town, "project_lit")) == 1


async def test_effort_from_the_lamp_respects_the_cap(town):
    alice = town["students"][0]
    await _announce(town)
    await _fund(town, [alice])
    async with town["session_factory"]() as db:
        async with db.begin():
            await db.execute(update(Player).where(
                Player.id == uuid.UUID(alice["player_id"])).values(effort=T.BALANCE["effort_cap"]))
    await _jump(town, LIGHT, 7)
    await _close(town)
    async with town["session_factory"]() as db:
        assert (await db.get(Player, uuid.UUID(alice["player_id"]))).effort == T.BALANCE["effort_cap"]


async def test_a_short_fund_refunds_every_copper(town):
    s = town["students"]
    alice, bob = s[0], s[1]
    await _announce(town)
    a0, b0 = await _coins(town, alice), await _coins(town, bob)
    await _give(town, alice, 70)
    await _give(town, alice, 30)
    await _give(town, bob, 45)
    await _jump(town, DEADLINE, 6)
    await _give(town, bob, 15)                       # the deadline day itself still counts
    a1, b1 = await _coins(town, alice), await _coins(town, bob)
    assert (a0 - a1, b0 - b1) == (100, 60)
    await _close(town)

    p = await _get(town, alice, "project")
    assert p["state"] == "failed" and p["me"]["refunded"] == 100 and not p["me"]["can_give"]
    refunds = {str(e.actor_player_id): e.payload["coins"] for e in await _events(town, "project_refund")}
    assert refunds == {alice["player_id"]: 100, bob["player_id"]: 60}
    (failed,) = await _events(town, "project_failed")
    assert failed.payload["refunded"] == 160 and failed.payload["givers"] == 2
    # the close also charges and pays other things; the refund itself is exact
    dawn = await _get(town, alice, "dawn")
    assert dawn["project"]["news"] == "failed" and dawn["project"]["refund"] == 100
    r = await _post(town, alice, "project/contribute", {"coins": 50})
    assert r.status_code == 400 and "went home" in r.json()["detail"]
    async with town["session_factory"]() as db:
        rows = (await db.scalars(select(ProjectContribution))).all()
        assert all(r.refunded for r in rows) and len(rows) == 4
        post = await db.scalar(select(CrierPost).where(
            CrierPost.title == "The lighthouse fund falls short"))
        assert "Every copper has gone home" in post.body
    # the light never comes: a later lighting beat does nothing, and nothing is refunded twice
    await _jump(town, LIGHT, 7)
    await _close(town)
    assert (await _get(town, alice, "project"))["state"] == "failed"
    assert len(await _events(town, "project_refund")) == 2
    assert len(await _events(town, "project_lit")) == 0


async def test_refund_is_exactly_the_gift(town):
    """Coins conserved through give and refund, with nothing else in the close
    moving the giver's purse (no shop, no works, no loan)."""
    alice = town["students"][0]
    await _announce(town)
    await _jump(town, DEADLINE, 6)
    await _set_coins(town, alice, 1000)
    await _give(town, alice, 400)
    assert await _coins(town, alice) == 600
    async with town["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(town["world_id"]))
            assert await project_svc.deadline(db, world) is True
            assert await project_svc.deadline(db, world) is False      # idempotent
    assert await _coins(town, alice) == 1000


async def test_two_gifts_cannot_overshoot_the_target(town):
    alice, bob = town["students"][0], town["students"][1]
    p = await _announce(town)
    await _set_coins(town, alice, 5000)
    await _set_coins(town, bob, 5000)
    await _give(town, alice, p["target"] - 7)
    out = await _give(town, bob, 300)
    assert out["taken"] == 7 and out["funded"] and out["coins"] == 5000 - 7
    assert out["project"]["raised"] == p["target"]
    # with less than the usual minimum left, the minimum is what is left
    assert (await _get(town, bob, "project"))["me"]["min"] == 0


# -- learning hooks --------------------------------------------------------------------

async def test_call_it_can_ask_about_the_lighthouse_fund(town):
    import random

    from app.services import forecast as fc

    s = town["students"]
    await _announce(town)
    async with town["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(town["world_id"]))
        assert (await fc.gather_facts(db, world)).project is None     # no day of giving yet
    await _give(town, s[0], 50)
    await _give(town, s[1], 20)
    await _close(town)
    await _give(town, s[2], 25)                                        # today: one giver so far
    async with town["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(town["world_id"]))
        facts = await fc.gather_facts(db, world)
        assert facts.project["givers_yesterday"] == 2 and facts.project["raised"] == 95
        tpl = fc.BY_KEY["lighthouse_fund"]
        assert tpl.lo == "ch13-public-goods" and not tpl.quiet
        params = tpl.trigger(facts, random.Random(1))
        spec = fc.build_spec(facts, tpl, params, random.Random(2))
        assert spec["metric"] == "givers" and spec["unit"] == "merchants" and spec["base"] == 2
        assert (spec["up_at"], spec["down_at"]) == (4, 0)
        assert "95 of the 3200 coppers" in spec["prompt"]
        assert [o["detail"] for o in spec["options"]] == [
            "4 merchants or more", "1 to 3 merchants", "none at all"]
        assert {v["supports"] for v in spec["key"].values()} == {"up", "same", "down"}
        assert max(v["score"] for v in spec["key"].values()) == 100
        # it resolves against the day's givers, a figure one merchant moves by at most one
        assert await fc._actual(db, world, spec) == 1
        assert fc.option_for(1, spec["up_at"], spec["down_at"]) == "same"
        assert "1 merchant put coppers" in fc._actual_line(spec, 1)
        # and it is what the day actually asks while the fund is the news
        chosen = await fc.choose_spec(db, world)
        assert chosen["template"] == "lighthouse_fund"


async def test_the_letter_has_a_public_goods_question_for_givers():
    from app.pedagogy.bank import QUESTIONS, questions_for_context
    from app.pedagogy.bank_explanations import EXPLANATIONS

    q = QUESTIONS["w6-pub-lighthouse"]
    assert q.los == ("ch13-public-goods",) and q.kind == "mcq" and len(q.choices) == 4
    assert "let the others pay" in q.choices[q.answer]
    assert q in questions_for_context(6, {"project_contribution"})
    assert q in questions_for_context(7, {"project_refund"})
    assert q not in questions_for_context(5, {"project_contribution"})
    assert "free ride" in EXPLANATIONS[q.id]
    # length carries no signal: the right answer is not the longest
    assert len(q.choices[q.answer]) < max(len(c) for c in q.choices)


# -- the Crier's items (the composer is pure) ----------------------------------------

def _facts(**extra) -> dict:
    return {"day": 44, "prices": [], "rushes": [], "sellouts": [], "rankups": [], "undercuts": [],
            "produced": 0, "deals": 0, "volume": 0, "beat": None, "fishery": None,
            "merchants": [], "of": 0,
            "houses": [{"short": "Quill", "net_worth": 900, "prev_pos": 1},
                       {"short": "Anchor", "net_worth": 500, "prev_pos": 2}],
            "had_stats": False, **extra}


def test_the_crier_prints_the_wars_and_the_fund():
    from app.services.crier import compose

    who = {"player_id": "p1", "name": "Maya", "shop": "Maya's shop"}
    ed = compose(_facts(
        wars={"index": 2, "of": 4, "leader": "Quill", "leader_score": 300, "gap": 40,
              "top": who, "top_points": 120, "top_house": "Anchor", "final": False},
        project={"state": "open", "target": 6000, "raised": 2400, "pct": 40, "day_coins": 500,
                 "day_givers": 3, "top": who, "top_coins": 300, "givers_total": 9,
                 "days_left": 2}), seed="s", day=44, week=7)
    items = {it["kind"]: it for it in ed["items"]}
    assert "Maya" in items["wars"]["headline"] + items["wars"]["text"]
    assert "120 points" in items["wars"]["text"] and "Quill" in items["wars"]["text"]
    assert items["wars"]["who"] == who
    assert "2400 coppers of 6000 coppers" in items["project"]["text"].replace(" the ", " ")
    assert "300 coppers" in items["project"]["text"]
    assert "houses" not in items                      # the net-worth table steps aside

    quiet = compose(_facts(
        wars=None,
        project={"state": "open", "target": 6000, "raised": 2400, "pct": 40, "day_coins": 0,
                 "day_givers": 0, "top": None, "top_coins": 0, "givers_total": 9,
                 "days_left": 1}), seed="s", day=38, week=6)
    items = {it["kind"]: it for it in quiet["items"]}
    assert "2400 coppers" in items["project"]["text"] and items["project"]["who"] is None
    assert "houses" in items
    # facts without the finale keys (older callers) still compose
    plain = _facts()
    assert {it["kind"] for it in compose(plain, seed="s", day=3, week=1)["items"]} >= {"houses"}


# -- the instructor's read, and reads that only read -----------------------------------

async def test_the_instructor_sees_house_scores_and_every_contribution(town):
    s = town["students"]
    alice, bob = s[1], s[2]
    await _announce(town)
    await _give(town, alice, 120)
    empty = (await _get(town, town["instructor"], "instructor/finale"))["tournament"]
    assert empty["status"] == "idle" and empty["houses"] == [] and empty["rules"]["sources"]
    await _begin_wars(town)
    await _did(town, alice, "rush_finished", {"stars": 3, "revenue": 60})
    await _did(town, bob, "errand_done", {"id": "e1", "kind": "easy", "renown": 10})

    out = await _get(town, town["instructor"], "instructor/finale")
    t, p = out["tournament"], out["project"]
    assert t["status"] == "active" and len(t["houses"]) == 6 and len(t["schedule"]) == 4
    top = t["houses"][0]
    assert top["house"].startswith("House ") and top["pos"] == 1 and top["score"] > 0
    assert set(top["days"][0]) == {"day", "points", "bonus", "score", "objective_met"}
    assert len(t["merchants"]) == 7
    row = next(m for m in t["merchants"] if m["merchant"] == alice["merchant"])
    assert row["stars"] == 3 and row["points"] == 18 and row["active_days"] == 1
    assert t["honours"][0]["merchant"] == alice["merchant"]

    assert p["state"] == "failed" and p["enrolled"] == 7 and p["givers"] == 1 and p["non_givers"] == 6
    assert len(p["merchants"]) == 7                    # non-givers are listed, at zero
    mine = next(m for m in p["merchants"] if m["merchant"] == alice["merchant"])
    assert mine["coins"] == 120 and mine["gifts"] == 1 and mine["refunded"]
    assert sum(h["coins"] for h in p["houses"]) == 120
    # no emails, no assessment data, and students cannot read it
    assert "@" not in str(out) and "mastery" not in str(out)
    r = await town["client"].get(f"/worlds/{town['world_id']}/instructor/finale",
                                 headers=hdr(alice["token"]))
    assert r.status_code == 403


async def test_the_finale_reads_never_write(town):
    alice = town["students"][0]
    await _announce(town)
    await _give(town, alice, 30)
    await _begin_wars(town)
    await _did(town, alice, "rush_finished", {"stars": 3, "revenue": 60})

    async def counts() -> tuple:
        async with town["session_factory"]() as db:
            out = []
            for model in (EconEvent, CrierPost, PlayerAchievement, PlayerCosmetic,
                          ProjectContribution, TownProject):
                out.append(await db.scalar(select(func.count()).select_from(model)))
            p = await db.get(Player, uuid.UUID(alice["player_id"]))
            return (*out, p.coins, p.effort, p.renown)

    before = await counts()
    for path in ("tournament", "project", "dawn"):
        await _get(town, alice, path)
        await _get(town, alice, path)
    await _get(town, town["instructor"], "instructor/finale")
    assert await counts() == before
