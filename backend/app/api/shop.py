"""Shop v2 routes: the shop screen, the Rush, dressing and Shop Row.

Every state change is a POST (deps.current_player locks the acting player's
row on non-GET); every GET is a pure read. The exact JSON is written up in
the overhaul's SHOP_API.md. The old `POST/GET /shop` listing routes stay in
api/student.py and the old Boutique routes in api/fun.py.
"""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..deps import DB, CurrentPlayer, WorldDep
from .game import OPEN_WORLD
from ..services import rush as rush_svc
from ..services import shopfront, shopkit
from ..services import shops as shops_svc

router = APIRouter(tags=["shop"])


# -- the shop screen ---------------------------------------------------------------------

@router.get("/worlds/{world_id}/shop/front")
async def shop_front(db: DB, world: WorldDep, player: CurrentPlayer):
    return await shopfront.front_view(db, world, player)


@router.get("/worlds/{world_id}/shop/pays")
async def shop_pays(db: DB, world: WorldDep, player: CurrentPlayer):
    """Does the shop pay? The Market's instant price against the tag most
    walk-ins can pay, per good, and what recent rushes really took."""
    return await shops_svc.pays_view(db, world, player)


@router.get("/worlds/{world_id}/shop/restock")
async def shop_restock_plan(db: DB, world: WorldDep, player: CurrentPlayer):
    """Stock like last time: the plan (writes nothing)."""
    return await shops_svc.restock_plan(db, world, player)


@router.post("/worlds/{world_id}/shop/restock", dependencies=OPEN_WORLD)
async def shop_restock(db: DB, world: WorldDep, player: CurrentPlayer):
    """Stock like last time: the last rush's shelves from the pack, at today's tags."""
    return await shops_svc.restock(db, world, player)


@router.get("/worlds/{world_id}/shop/regulars")
async def shop_regulars(db: DB, world: WorldDep, player: CurrentPlayer):
    return {"regulars": await rush_svc.regulars_view(db, player, limit=24),
            "tokens": await rush_svc.bell_tokens(db, player, world)}


# -- the Rush ----------------------------------------------------------------------------

class TagIn(BaseModel):
    good_id: str = Field(max_length=40)
    price: int


class ActIn(BaseModel):
    session_id: str = Field(max_length=64)
    i: int
    action: str = Field(max_length=16)
    tag: TagIn | None = None
    price: int | None = None          # action "push": the price named (default: the nudge)


class StartIn(BaseModel):
    use_token: bool = False           # ring a bell token when the free rushes are used
    consign: bool = False             # bare shelves: ring a token for a supplier's crate


class SessionIn(BaseModel):
    session_id: str = Field(max_length=64)


class AnswerIn(BaseModel):
    session_id: str = Field(max_length=64)
    choice: int


@router.post("/worlds/{world_id}/shop/rush", dependencies=OPEN_WORLD)
async def rush_start(db: DB, world: WorldDep, player: CurrentPlayer,
                     body: StartIn | None = None):
    return await rush_svc.start(db, world, player, use_token=bool(body and body.use_token),
                                consign=bool(body and body.consign))


@router.get("/worlds/{world_id}/shop/rush/{session_id}")
async def rush_view(session_id: str, db: DB, world: WorldDep, player: CurrentPlayer):
    return await rush_svc.view(db, world, player, session_id)


def _arrived() -> float:
    """When the request reached the handler chain, before any lock is waited
    on (on the rush's own clock, so a test that moves the clock moves this)."""
    return rush_svc._now().timestamp()


@router.post("/worlds/{world_id}/shop/rush/act", dependencies=OPEN_WORLD)
async def rush_act(arrived: Annotated[float, Depends(_arrived)], body: ActIn, db: DB,
                   world: WorldDep, player: CurrentPlayer):
    tag = body.tag.model_dump() if body.tag else None
    return await rush_svc.act(db, world, player, body.session_id, body.i, body.action, tag,
                              price=body.price, arrived=arrived)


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


@router.post("/worlds/{world_id}/shop/kit/buy", dependencies=OPEN_WORLD)
async def kit_buy(body: PieceIn, db: DB, world: WorldDep, player: CurrentPlayer):
    done = await shopkit.buy(db, world, player, body.id)
    return {**await shopkit.kit_view(db, player), **done}


@router.post("/worlds/{world_id}/shop/kit/equip")
async def kit_equip(body: EquipIn, db: DB, world: WorldDep, player: CurrentPlayer):
    done = await shopkit.equip(db, world, player, body.id, body.on)
    await db.flush()
    return {**await shopkit.kit_view(db, player), **done}


@router.post("/worlds/{world_id}/shop/front", dependencies=OPEN_WORLD)
async def front_buy(body: PieceIn, db: DB, world: WorldDep, player: CurrentPlayer):
    done = await shopkit.buy_front(db, world, player, body.id)
    await db.flush()
    return {**await shopkit.kit_view(db, player), **done}


@router.post("/worlds/{world_id}/shop/front/move", dependencies=OPEN_WORLD)
async def front_move(body: PieceIn, db: DB, world: WorldDep, player: CurrentPlayer):
    """Trade down (or back up) to a front already owned (stage 5: rent is a
    lease share, so which front to keep is a decision)."""
    done = await shopkit.move_front(db, world, player, body.id)
    await db.flush()
    return {**await shopkit.kit_view(db, player), **done}


@router.post("/worlds/{world_id}/shop/kit/grade", dependencies=OPEN_WORLD)
async def kit_grade(body: PieceIn, db: DB, world: WorldDep, player: CurrentPlayer):
    """Raise an owned piece one grade: Plain, Fine, Gilded."""
    done = await shopkit.grade_up(db, world, player, body.id)
    await db.flush()
    return {**await shopkit.kit_view(db, player), **done}


@router.post("/worlds/{world_id}/shop/kit/spot", dependencies=OPEN_WORLD)
async def kit_spot(db: DB, world: WorldDep, player: CurrentPlayer):
    """Buy the next extra dressing spot."""
    done = await shopkit.buy_spot(db, world, player)
    await db.flush()
    return {**await shopkit.kit_view(db, player), **done}


# -- Shop Row ----------------------------------------------------------------------------

class VisitBuyIn(BaseModel):
    good_id: str = Field(max_length=40)
    qty: int


@router.get("/worlds/{world_id}/shops")
async def shop_row(db: DB, world: WorldDep, player: CurrentPlayer):
    return await shopfront.row_view(db, world, player)


@router.post("/worlds/{world_id}/shops/{player_id}/buy", dependencies=OPEN_WORLD)
async def shop_row_buy(player_id: str, body: VisitBuyIn, db: DB, world: WorldDep,
                       player: CurrentPlayer):
    return await shopfront.visit_buy(db, world, player, player_id, body.good_id, body.qty)
