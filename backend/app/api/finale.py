"""The finale: the Market Wars and the town project. Paths are under
/worlds/{world_id}. Contract: design/FINALE_API.md.

GET  /tournament           the race, today's house objective, my contribution, the schedule
GET  /project              the town project: the fund, who gave, what it buys
POST /project/contribute   {coins}: a gift of coppers to the fund

The two GETs are pure reads. The POST runs under the acting player's lock and
the world's shared gate (it writes the giver's purse, an insert, and the fund
row, which it locks itself after the player row).
"""
from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, StrictInt

from ..deps import DB, CurrentPlayer, WorldDep
from ..services import fun as fun_svc
from ..services import project as project_svc
from ..services import tournament as tournament_svc

router = APIRouter(tags=["finale"])

# The finale's achievements by name in every achievement list (fun.achievement_name).
for _names in (tournament_svc.ACHIEVEMENT_NAMES, project_svc.ACHIEVEMENT_NAMES):
    for _id, _name in _names.items():
        fun_svc.ACHIEVEMENTS.setdefault(_id, _name)


class ContributeIn(BaseModel):
    coins: StrictInt


@router.get("/worlds/{world_id}/tournament")
async def tournament(db: DB, world: WorldDep, player: CurrentPlayer):
    return await tournament_svc.view(db, world, player)


@router.get("/worlds/{world_id}/project")
async def project(db: DB, world: WorldDep, player: CurrentPlayer):
    return await project_svc.view(db, world, player)


@router.post("/worlds/{world_id}/project/contribute")
async def contribute(body: ContributeIn, db: DB, world: WorldDep, player: CurrentPlayer):
    return await project_svc.contribute(db, world, player, body.coins)
