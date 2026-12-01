"""Shop v2 routes: the shop screen, the Rush, dressing and Shop Row.

Every state change is a POST (deps.current_player locks the acting player's
row on non-GET); every GET is a pure read. The exact JSON is written up in
the overhaul's SHOP_API.md. The old `POST/GET /shop` listing routes stay in
api/student.py and the old Boutique routes in api/fun.py.
"""
from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..deps import DB, CurrentPlayer, WorldDep
from ..services import rush as rush_svc
from ..services import shopfront, shopkit

router = APIRouter(tags=["shop"])


# -- the shop screen ---------------------------------------------------------------------

@router.get("/worlds/{world_id}/shop/front")
async def shop_front(db: DB, world: WorldDep, player: CurrentPlayer):
    return await shopfront.front_view(db, world, player)


# -- the Rush ----------------------------------------------------------------------------

class TagIn(BaseModel):
    good_id: str = Field(max_length=40)
    price: int


class ActIn(BaseModel):
    session_id: str = Field(max_length=64)
    i: int
    action: str = Field(max_length=16)
    tag: TagIn | None = None


class SessionIn(BaseModel):
    session_id: str = Field(max_length=64)


class AnswerIn(BaseModel):
    session_id: str = Field(max_length=64)
    choice: int


@router.post("/worlds/{world_id}/shop/rush")
async def rush_start(db: DB, world: WorldDep, player: CurrentPlayer):
    return await rush_svc.start(db, world, player)


@router.get("/worlds/{world_id}/shop/rush/{session_id}")
async def rush_view(session_id: str, db: DB, world: WorldDep, player: CurrentPlayer):
    return await rush_svc.view(db, world, player, session_id)


@router.post("/worlds/{world_id}/shop/rush/act")
async def rush_act(body: ActIn, db: DB, world: WorldDep, player: CurrentPlayer):
    tag = body.tag.model_dump() if body.tag else None
    return await rush_svc.act(db, world, player, body.session_id, body.i, body.action, tag)


@router.post("/worlds/{world_id}/shop/rush/finish")
async def rush_finish(body: SessionIn, db: DB, world: WorldDep, player: CurrentPlayer):
    return await rush_svc.finish_session(db, world, player, body.session_id)


@router.post("/worlds/{world_id}/shop/rush/answer")
async def rush_answer(body: AnswerIn, db: DB, world: WorldDep, player: CurrentPlayer):
    return await rush_svc.answer(db, world, player, body.session_id, body.choice)


# -- dressing ----------------------------------------------------------------------------

class PieceIn(BaseModel):
    id: str = Field(max_length=60)


class EquipIn(BaseModel):
    id: str = Field(max_length=60)
    on: bool = True


@router.get("/worlds/{world_id}/shop/kit")
async def kit(db: DB, world: WorldDep, player: CurrentPlayer):
    return await shopkit.kit_view(db, player)


@router.post("/worlds/{world_id}/shop/kit/buy")
async def kit_buy(body: PieceIn, db: DB, world: WorldDep, player: CurrentPlayer):
    done = await shopkit.buy(db, world, player, body.id)
    return {**await shopkit.kit_view(db, player), **done}


@router.post("/worlds/{world_id}/shop/kit/equip")
async def kit_equip(body: EquipIn, db: DB, world: WorldDep, player: CurrentPlayer):
    done = await shopkit.equip(db, world, player, body.id, body.on)
    await db.flush()
    return {**await shopkit.kit_view(db, player), **done}


@router.post("/worlds/{world_id}/shop/front")
async def front_buy(body: PieceIn, db: DB, world: WorldDep, player: CurrentPlayer):
    done = await shopkit.buy_front(db, world, player, body.id)
    await db.flush()
    return {**await shopkit.kit_view(db, player), **done}


# -- Shop Row ----------------------------------------------------------------------------

class VisitBuyIn(BaseModel):
    good_id: str = Field(max_length=40)
    qty: int


@router.get("/worlds/{world_id}/shops")
async def shop_row(db: DB, world: WorldDep, player: CurrentPlayer):
    return await shopfront.row_view(db, world, player)


@router.post("/worlds/{world_id}/shops/{player_id}/buy")
async def shop_row_buy(player_id: str, body: VisitBuyIn, db: DB, world: WorldDep,
                       player: CurrentPlayer):
    return await shopfront.visit_buy(db, world, player, player_id, body.good_id, body.qty)
