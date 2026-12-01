"""Stage 4 follow-ups: the Honours, the gather preview and Shop Row cheers.
Paths are under /worlds/{world_id}. GETs never write."""
from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..deps import DB, CurrentPlayer, WorldDep
from ..services import cheers as cheers_svc
from ..services import honours as honours_svc
from ..services import yields as yields_svc

router = APIRouter(tags=["followups"])


@router.get("/worlds/{world_id}/honours")
async def honours(db: DB, world: WorldDep, player: CurrentPlayer):
    """Every honour the game can give: earned ones with their day, the rest
    with a hint (and, for the counting ones, how far along you are)."""
    return await honours_svc.view(db, world, player)


@router.get("/worlds/{world_id}/gather/preview")
async def gather_preview(db: DB, world: WorldDep, player: CurrentPlayer):
    """What one effort of gathering brings in today, per good, with the
    weather named. Read before spending effort; it is the number `gather` uses."""
    return yields_svc.preview(world, player)


@router.get("/worlds/{world_id}/shops/cheers")
async def shop_cheers(db: DB, world: WorldDep, player: CurrentPlayer):
    """Public stamp counts per shop (today and the last seven days), and the
    stamp you may still leave today. Counts only."""
    return await cheers_svc.view(db, world, player)


class CheerIn(BaseModel):
    stamp: str = Field(max_length=16)       # "window" | "fair" | "cheer"


@router.post("/worlds/{world_id}/shops/{player_id}/cheer")
async def shop_cheer(player_id: str, body: CheerIn, db: DB, world: WorldDep,
                     player: CurrentPlayer):
    """Leave today's one stamp on a classmate's shop."""
    return await cheers_svc.leave(db, world, player, player_id, body.stamp)
