"""The Patrons' Wall (stage 5): `GET /patrons` and `POST /patrons/endow`.

The GET is a pure read. The POST runs under the acting player's row lock
(deps.current_player) and the shared world gate: it writes only that player's
rows plus inserts (services/patron.py). JSON: STAGE5_API.md section 4.
"""
from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..deps import DB, CurrentPlayer, WorldDep
from .game import OPEN_WORLD
from ..services import patron as patron_svc

router = APIRouter(tags=["patrons"])


class EndowIn(BaseModel):
    tier: str | None = Field(default=None, max_length=12)
    coins: int | None = None          # the stone only: a multiple of 1,000


@router.get("/worlds/{world_id}/patrons")
async def patrons(db: DB, world: WorldDep, player: CurrentPlayer):
    return await patron_svc.view(db, world, player)


@router.post("/worlds/{world_id}/patrons/endow", dependencies=OPEN_WORLD)
async def endow(db: DB, world: WorldDep, player: CurrentPlayer, body: EndowIn | None = None):
    return await patron_svc.endow(db, world, player, tier=body.tier if body else None,
                                  coins=body.coins if body else None)
