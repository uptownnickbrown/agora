"""World lifecycle: create from template, roster join, week pacing, town seeding."""
from __future__ import annotations

import random
import secrets
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    Course,
    CrierPost,
    Player,
    PriceSnapshot,
    ScheduledEvent,
    Section,
    Team,
    User,
    World,
)
from .common import GameError, adjust_goods, emit

HOUSE_NAMES = ["Lantern", "Anchor", "Quill", "Bellows", "Compass", "Ledger"]

APTITUDE_GOODS = ["grain", "wool", "wood"]  # week-1 gatherables

# -- the world's secret ----------------------------------------------------------
# Every "hidden" outcome (rush customers and budgets, chest crates, gather
# bumpers, haggle limits, fishing casts, the errand deal, the choice shuffle)
# is a seeded roll. The root of those seeds must be something no student can
# read: world and player ids are in every payload. Each world therefore keeps
# a random secret in `config["rng_seed"]`. It never leaves the server: no route
# serialises World.config, and nothing may start to.
SEED_KEY = "rng_seed"


def new_seed() -> str:
    return secrets.token_hex(16)


def seed_root(world: World) -> str:
    """The root for every seeded roll in this world. An explicit `rng_seed`
    wins (the pinned demo seed, the QA testbeds, tests). A world created before
    the secret existed falls back to its id until `ensure_seed` backfills it
    at its next daily close."""
    seed = (world.config or {}).get(SEED_KEY)
    return str(seed) if seed else str(world.id)


def ensure_seed(world: World) -> bool:
    """Lazy backfill: give a legacy world its secret. Call ONLY at a day
    boundary and with the world row locked (the daily close does): swapping the
    seed mid-day would redeal today's crates and errands, and writing
    World.config from an unlocked read could overwrite a concurrent close
    stamp. Returns True if a secret was written."""
    if (world.config or {}).get(SEED_KEY):
        return False
    world.config = {**(world.config or {}), SEED_KEY: new_seed()}
    return True


async def create_world(
    db: AsyncSession,
    instructor: User,
    course_title: str,
    section_name: str,
    config: dict | None = None,
) -> World:
    course = Course(instructor_id=instructor.id, title=course_title,
                    institution_id=instructor.institution_id)
    db.add(course)
    await db.flush()
    section = Section(course_id=course.id, name=section_name)
    db.add(section)
    await db.flush()
    n = (config or {}).get("expected_students", 30)
    world = World(
        section_id=section.id,
        join_code=secrets.token_hex(4),
        state="onboarding",
        # rng_seed sits BEFORE the caller's config so a pinned seed (the demo
        # world, QA testbeds, tests) still wins; a falsy one never does.
        config={"template": T.TEMPLATE_VERSION, "pacing": "manual",
                "grade_weights": {"participation": 0.5, "mastery": 0.5},
                "fish_capacity": T.BALANCE["fish_capacity_per_student"] * max(8, n),
                SEED_KEY: new_seed(),
                **{k: v for k, v in (config or {}).items()
                   if k != SEED_KEY or v}},
        fish_stock=T.BALANCE["fish_stock_per_student"] * max(8, n),
    )
    db.add(world)
    await db.flush()

    for name in HOUSE_NAMES:
        db.add(Team(world_id=world.id, name=f"House {name}"))

    # The town: townsfolk demand and caravan supply curves for every good,
    # scaled by the expected roster (services/townsfolk.py). Lazy import:
    # townsfolk -> market -> worlds.
    from .townsfolk import ensure_curves

    await ensure_curves(db, world)
    for beat in T.standard_script(n):
        db.add(ScheduledEvent(world_id=world.id, **beat))

    # The town existed before the students arrived: a welcome edition of the
    # Crier, and three days of caravan-ledger prices so day-one charts breathe.
    db.add(CrierPost(
        world_id=world.id, world_day=0, kind="news",
        title="The Agora opens its gates!",
        body=("Merchants of every stripe arrive this week. The caravans have "
              "kept the stalls stocked through the quiet season, and the "
              "townsfolk have kept buying: their ledger prices are chalked "
              "below. Trade well, neighbors, and mind the pigeons. One of "
              "them grades."),
    ))
    rng = random.Random(f"prelude:{seed_root(world)}")
    for good in T.GOODS.values():
        if good.unlock_week > 1 or good.id not in T.NPC_FLOWS:
            continue
        px = good.anchor
        for d in (-3, -2, -1):  # strictly before day 0 — close owns day 0+
            px = max(2, round(px * rng.uniform(0.94, 1.06)))
            db.add(PriceSnapshot(
                world_id=world.id, good_id=good.id, world_day=d,
                open=px, high=round(px * 1.05), low=round(px * 0.95),
                close=px, volume=rng.randint(6, 18)))

    await emit(db, world, "world_created", {"template": T.TEMPLATE_VERSION})
    await db.flush()
    return world


def house_order(teams: list) -> list:
    """The houses in their founding order (HOUSE_NAMES), whatever order the
    database hands them back in, so the deal below is the same everywhere."""
    def key(team) -> tuple:
        short = (team.name or "").removeprefix("House ").strip()
        return (HOUSE_NAMES.index(short) if short in HOUSE_NAMES else len(HOUSE_NAMES),
                team.name, str(team.id))
    return sorted(teams, key=key)


def house_slot(n_players: int, n_houses: int) -> int:
    """Which house the next merchant joins. Each round of `n_houses` joiners
    fills every house once (sizes never differ by more than one), and the
    round's starting house shifts by one each time. Aptitudes are dealt
    `n % 3`, so without the shift a house of six would only ever receive one
    specialty; with it every house collects all three, which is what lets a
    house trade within itself and what makes the Market Wars a team game."""
    if n_houses <= 0:
        return 0
    return (n_players % n_houses + n_players // n_houses) % n_houses


async def join_world(db: AsyncSession, user: User, join_code: str) -> Player:
    world = await db.scalar(select(World).where(World.join_code == join_code))
    if world is None:
        raise GameError("no world with that join code")
    if world.state in ("epilogue", "archived"):
        raise GameError("this world has ended")
    existing = await db.scalar(
        select(Player).where(Player.world_id == world.id, Player.user_id == user.id)
    )
    if existing:
        return existing

    # Deliberately unbalanced endowments: heavy in one good + a gathering
    # aptitude, so Week 1 trade is obviously valuable (spec §6 wk1).
    n_players = await db.scalar(
        select(func.count(Player.id)).where(Player.world_id == world.id, ~Player.is_npc)
    ) or 0
    aptitude = APTITUDE_GOODS[n_players % len(APTITUDE_GOODS)]
    teams = house_order((await db.scalars(select(Team).where(Team.world_id == world.id))).all())
    team = teams[house_slot(n_players, len(teams))] if teams else None

    player = Player(
        world_id=world.id,
        user_id=user.id,
        team_id=team.id if team else None,
        merchant_name=user.display_name,
        coins=T.BALANCE["starting_coins"],
        effort=T.BALANCE["effort_per_day"],
        aptitude_good=aptitude,
        last_active_day=world.world_day,
    )
    db.add(player)
    await db.flush()
    await adjust_goods(db, world.id, player, aptitude, T.BALANCE["starting_endowment_qty"])
    await emit(db, world, "player_joined", {"merchant": player.merchant_name}, actor=player.id)
    return player


async def get_world(db: AsyncSession, world_id: uuid.UUID) -> World:
    world = await db.get(World, world_id)
    if world is None:
        raise GameError("world not found")
    return world


async def advance_week(db: AsyncSession, world: World) -> None:
    if world.current_week >= 7:
        raise GameError("already in week 7 — end the world instead")
    world.current_week += 1
    if world.state == "onboarding":
        world.state = "active"
    # The week that just ended is due for an instructor email digest; the
    # worker's email_sweep sends it outside this transaction. (Dict
    # reassigned: JSON change tracking.)
    world.config = {**(world.config or {}),
                    "digest_due_week": world.current_week - 1}
    await emit(db, world, "week_advanced", {"week": world.current_week})
    # The goods this week unlocks open for trade NOW, with the townsfolk and
    # the caravans already in their lanes (an instructor who advances the week
    # mid-class must not present an empty market until the next tick).
    fresh = [g.id for g in T.GOODS.values() if g.unlock_week == world.current_week]
    if fresh and world.state in ("onboarding", "active", "tournament"):
        from .townsfolk import tick   # lazy: townsfolk -> market -> worlds

        await tick(db, world, 0.0, goods=fresh, keep_clock=True)


async def set_state(db: AsyncSession, world: World, state: str) -> None:
    allowed = {"draft", "onboarding", "active", "tournament", "epilogue", "archived"}
    if state not in allowed:
        raise GameError(f"unknown state {state}")
    world.state = state
    await emit(db, world, "world_state", {"state": state})


def good_unlocked(world: World, good_id: str) -> bool:
    good = T.GOODS.get(good_id)
    return good is not None and good.unlock_week <= world.current_week


async def instructor_for_world(db: AsyncSession, world: World) -> uuid.UUID:
    section = await db.get(Section, world.section_id)
    course = await db.get(Course, section.course_id)
    return course.instructor_id
