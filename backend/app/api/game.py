"""The game layer's own routes: identity, rank, errands, the dawn report and
the Crier read cursor. All world-scoped under /worlds/{world_id}/...

Every GET here is a pure read. Anything that changes a merchant is a POST, so
deps.current_player holds the row lock while it runs. The exact JSON for each
route is written up in the overhaul's GAME_API.md.
"""
from __future__ import annotations

import logging

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from ..deps import DB, CurrentPlayer, WorldDep
from ..models import CrierPost, EconEvent, Team
from ..services import caravan as caravan_svc
from ..services import crier as crier_svc
from ..services import dawn as dawn_svc
from ..services import errands as errands_svc
from ..services import patron as patron_svc
from ..services import profile as profile_svc
from ..services import renown as renown_svc
from ..services.common import GameError, emit

router = APIRouter(tags=["game"])
log = logging.getLogger(__name__)

ENDED_STATES = ("epilogue", "archived")
ENDED_LINE = ("The final bell has rung and the town's books are closed. Your shop, your "
              "honours and the Crier are still here to look over.")


async def require_open_world(world: WorldDep) -> None:
    """Refuse a paying action once the instructor has ended the world. After
    the final bell nothing may earn coins, stars or renown (standings are
    final); reads, profile edits and finishing an open rush still work."""
    if world.state in ENDED_STATES:
        raise GameError(ENDED_LINE)


OPEN_WORLD = [Depends(require_open_world)]


# -- identity ------------------------------------------------------------------------

class ProfileIn(BaseModel):
    # Lengths are checked in the service so the refusal is a sentence the UI
    # can show, not a validation blob.
    shop_name: str | None = Field(default=None, max_length=200)
    portrait: str | None = Field(default=None, max_length=60)


async def _profile(db, player, changed: dict | None = None, world=None) -> dict:
    team = await db.get(Team, player.team_id) if player.team_id else None
    out = profile_svc.profile_view(player, team)
    out["renown"] = int(player.renown or 0)
    out["rank"] = renown_svc.rank_view(player.renown or 0)
    # The plaque line: what this merchant has endowed on the Patrons' Wall.
    out["patron"] = await patron_svc.brief(db, world, player) if world is not None else None
    if changed is not None:
        out["changed"] = sorted(changed)
    return out


@router.get("/worlds/{world_id}/profile")
async def get_profile(db: DB, world: WorldDep, player: CurrentPlayer):
    return await _profile(db, player, world=world)


@router.post("/worlds/{world_id}/profile")
async def set_profile(body: ProfileIn, db: DB, world: WorldDep, player: CurrentPlayer):
    changed = await profile_svc.set_profile(db, world, player,
                                            shop_name=body.shop_name,
                                            portrait=body.portrait)
    return await _profile(db, player, changed, world=world)


@router.get("/worlds/{world_id}/ranks")
async def ranks(db: DB, world: WorldDep, player: CurrentPlayer):
    """The rank ladder for the Guild Hall, with where this merchant stands."""
    return {"renown": int(player.renown or 0),
            "rank": renown_svc.rank_view(player.renown or 0),
            "ladder": renown_svc.ladder()}


# -- errands -------------------------------------------------------------------------

@router.get("/worlds/{world_id}/errands")
async def errands(db: DB, world: WorldDep, player: CurrentPlayer):
    return await errands_svc.view(db, world, player)


@router.post("/worlds/{world_id}/errands/collect", dependencies=OPEN_WORLD)
async def collect_errands(db: DB, world: WorldDep, player: CurrentPlayer):
    return await errands_svc.collect(db, world, player)


class ClaimIn(BaseModel):
    crate: int = 0


@router.post("/worlds/{world_id}/errands/claim", dependencies=OPEN_WORLD)
async def claim_chest(body: ClaimIn, db: DB, world: WorldDep, player: CurrentPlayer):
    return await errands_svc.claim(db, world, player, body.crate)


# -- the dawn report -------------------------------------------------------------------

@router.get("/worlds/{world_id}/dawn")
async def dawn(db: DB, world: WorldDep, player: CurrentPlayer, day: int | None = None):
    return await dawn_svc.report(db, world, player, day)


class SeenIn(BaseModel):
    day: int | None = None


@router.post("/worlds/{world_id}/dawn/seen")
async def dawn_seen(db: DB, world: WorldDep, player: CurrentPlayer,
                    body: SeenIn | None = None):
    """The player has watched the reveal: stop offering it. Also the moment
    today's errands are frozen (they were just shown)."""
    seen = await dawn_svc.mark_seen(db, world, player, body.day if body else None)
    await errands_svc.ensure_row(db, world, player)
    # ... and the moment today's caravan visitor is fixed (in a savepoint: the
    # camp can never stop the morning).
    try:
        async with db.begin_nested():
            await caravan_svc.seat_for_the_day(db, world, player)
    except Exception:  # noqa: BLE001
        log.exception("caravan: seating the day's visitor failed for world %s", world.id)
    return {"seen_day": seen, "dawn": await dawn_svc.dawn_pending(db, world, player)}


# -- the Crier read cursor ---------------------------------------------------------------

@router.post("/worlds/{world_id}/crier/read")
async def crier_read(db: DB, world: WorldDep, player: CurrentPlayer):
    """Mark everything printed so far as read (clears the hub badge)."""
    newest = await db.scalar(
        select(func.max(CrierPost.world_day)).where(CrierPost.world_id == world.id)
    )
    await crier_svc.mark_read(db, world, player)
    # One crier_read event per world day, so "Read today's Crier" can tick.
    already = await db.scalar(
        select(func.count()).select_from(EconEvent).where(
            EconEvent.world_id == world.id,
            EconEvent.actor_player_id == player.id,
            EconEvent.world_day == world.world_day,
            EconEvent.kind == "crier_read")
    )
    if not already:
        await emit(db, world, "crier_read", {"through_day": newest}, actor=player.id)
    return {"unread": 0, "read_through_day": newest}
