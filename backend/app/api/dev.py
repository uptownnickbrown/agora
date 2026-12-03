"""Playtest kit routes (bible section 10). DEV AND TEST ONLY.

Fails closed. The kit is on only when AGORA_DEV_TOOLS=true is set explicitly
AND settings.env is dev or test (config.dev_tools_enabled); the env default is
"prod", so a deploy that sets neither has no kit. Two locks, on purpose:
1. `mount(app)` only includes this router when the kit is on, so in production
   the paths do not exist at all.
2. Every handler depends on `_dev_only`, which 404s when the kit is off even
   if the router were ever mounted by mistake.

Grant and preset act on the ACTING player. Close, tick, week and scene act on
the whole world, so they ask only that the caller belongs to it (a player or
its instructor).
"""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, FastAPI, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select

from ..config import DEV_ENVS, dev_tools_enabled
from ..deps import DB, CurrentPlayer, CurrentUser, WorldDep
from ..models import Player
from ..services import demo_seed
from ..services import devkit
from ..services.worlds import instructor_for_world

__all__ = ["DEV_ENVS", "dev_enabled", "mount", "router"]


def dev_enabled() -> bool:
    return dev_tools_enabled()


def _dev_only() -> None:
    if not dev_enabled():
        raise HTTPException(404, "Not Found")


router = APIRouter(prefix="/dev", tags=["dev"], dependencies=[Depends(_dev_only)])


def mount(app: FastAPI) -> bool:
    """Include the dev router if (and only if) the playtest kit is switched on
    (AGORA_DEV_TOOLS=true on a dev or test server)."""
    if not dev_enabled():
        return False
    app.include_router(router)
    return True


async def _member(db: DB, world: WorldDep, user: CurrentUser) -> None:
    """The caller plays in this world, teaches it, or is a platform admin."""
    if user.is_platform_admin:
        return
    enrolled = await db.scalar(
        select(Player.id).where(Player.world_id == world.id, Player.user_id == user.id)
    )
    if enrolled is None and await instructor_for_world(db, world) != user.id:
        raise HTTPException(403, "you are not part of this world")


Member = Annotated[None, Depends(_member)]


@router.get("/presets")
async def presets():
    return {"presets": devkit.presets_catalog(), "scenes": list(devkit.SCENES),
            "cosmetics": devkit.known_cosmetics(),
            "achievements": devkit.known_achievements()}


class GrantIn(BaseModel):
    coins: int = Field(default=0, ge=-10_000_000, le=10_000_000)
    effort: int = Field(default=0, ge=-999, le=999)
    renown: int = Field(default=0, ge=0, le=100_000)
    goods: dict[str, int] = Field(default_factory=dict)
    cosmetics: list[str] = Field(default_factory=list, max_length=64)
    achievements: list[str] = Field(default_factory=list, max_length=64)
    catch_species: int = Field(default=0, ge=0, le=20)     # new species in the Docks book
    forecast_days: int = Field(default=0, ge=0, le=30)     # past days of Call It history
    bell_tokens: int = Field(default=0, ge=0, le=3)        # extra rushes on the bell rope


@router.post("/worlds/{world_id}/grant")
async def grant(body: GrantIn, db: DB, world: WorldDep, player: CurrentPlayer):
    return await devkit.grant(db, world, player, coins=body.coins, effort=body.effort,
                              renown=body.renown, goods=body.goods,
                              cosmetics=body.cosmetics, achievements=body.achievements,
                              catch_species=body.catch_species,
                              forecast_days=body.forecast_days,
                              bell_tokens=body.bell_tokens)


class PresetIn(BaseModel):
    name: str
    set_week: bool = True


@router.post("/worlds/{world_id}/preset")
async def preset(body: PresetIn, db: DB, world: WorldDep, player: CurrentPlayer):
    return await devkit.apply_preset(db, world, player, body.name, body.set_week)


class CloseIn(BaseModel):
    days: int = 1
    play: bool = True      # let the seeded classmates play each day first


@router.post("/worlds/{world_id}/close")
async def close(db: DB, world: WorldDep, user: CurrentUser, _: Member,
                body: CloseIn | None = None):
    # The caller's own merchant sits the class day out: their day is theirs.
    me = await db.scalar(
        select(Player).where(Player.world_id == world.id, Player.user_id == user.id))
    out = await devkit.close_days(db, world, body.days if body else 1, actor=me,
                                  play=body.play if body else True)
    from ..bus import bus

    for report in out["reports"]:
        bus.publish(str(world.id), {"type": "day_closed", "day": report["closed_day"]})
    return out


@router.post("/worlds/{world_id}/tick")
async def tick(db: DB, world: WorldDep, _: Member):
    return await devkit.tick(db, world)


class WeekIn(BaseModel):
    week: int


@router.post("/worlds/{world_id}/week")
async def week(body: WeekIn, db: DB, world: WorldDep, _: Member):
    return await devkit.set_week_to(db, world, body.week)


class SceneIn(BaseModel):
    variant: str


@router.post("/worlds/{world_id}/scene")
async def scene(body: SceneIn, db: DB, world: WorldDep, _: Member):
    return await devkit.scene(db, world, body.variant)


@router.post("/worlds/{world_id}/dress-class")
async def dress_class(db: DB, world: WorldDep, _: Member):
    """Give every seeded classmate a shop name, a portrait and renown that
    fits their history, so boards and Shop Row look lived in."""
    return {"dressed": await demo_seed.dress_classmates(db, world)}
