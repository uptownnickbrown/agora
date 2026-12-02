from __future__ import annotations

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..deps import DB, CurrentPlayer, WorldDep
from .game import OPEN_WORLD
from ..services import caravan as caravan_svc
from ..services import docks as docks_svc
from ..services import fun as fun_svc
from ..services.common import GameError

router = APIRouter(tags=["fun"])


@router.get("/worlds/{world_id}/puzzle")
async def puzzle(db: DB, world: WorldDep, player: CurrentPlayer):
    return await fun_svc.get_puzzle_state(db, world, player)


class GuessIn(BaseModel):
    terms: list[str] = Field(min_length=4, max_length=4)


@router.post("/worlds/{world_id}/puzzle/guess", dependencies=OPEN_WORLD)
async def guess(body: GuessIn, db: DB, world: WorldDep, player: CurrentPlayer):
    return await fun_svc.guess_puzzle(db, world, player, body.terms)


class CastIn(BaseModel):
    water: str = "shallows"  # "shallows" | "deep"


@router.post("/worlds/{world_id}/fishing/cast", dependencies=OPEN_WORLD)
async def cast(db: DB, world: WorldDep, player: CurrentPlayer, body: CastIn | None = None):
    return await fun_svc.cast_line(db, world, player, body.water if body else None)


class ReleaseIn(BaseModel):
    catch_id: str
    indices: list[int] | None = Field(default=None, max_length=8)  # None = every fish in it


@router.post("/worlds/{world_id}/fishing/release", dependencies=OPEN_WORLD)
async def release(body: ReleaseIn, db: DB, world: WorldDep, player: CurrentPlayer):
    return await docks_svc.release(db, world, player, body.catch_id, body.indices)


@router.get("/worlds/{world_id}/docks")
async def docks(db: DB, world: WorldDep, player: CurrentPlayer):
    return await docks_svc.docks_state(db, world, player)


@router.get("/worlds/{world_id}/merchant")
async def merchant(db: DB, world: WorldDep, player: CurrentPlayer):
    return await fun_svc.merchant_state(db, world, player)


class MerchantIn(BaseModel):
    legs: list[dict]


@router.post("/worlds/{world_id}/merchant/submit", dependencies=OPEN_WORLD)
async def merchant_submit(body: MerchantIn, db: DB, world: WorldDep, player: CurrentPlayer):
    return await fun_svc.merchant_submit(db, world, player, body.legs)


# -- the Caravan: a haggle with a person (services/caravan.py, design/CARAVAN_API.md) --
#
# Every POST runs under the acting player's lock and the world's shared gate
# (deps.current_player). The service decides the outcome and moves the money;
# `flavoured` may then swap the visitor's canned line for a model-written one,
# after committing and releasing everything the request held. It is never told
# the visitor's limit and cannot change an outcome.

@router.get("/worlds/{world_id}/haggle")
async def haggle(db: DB, world: WorldDep, player: CurrentPlayer):
    return await fun_svc.haggle_state(db, world, player)


@router.post("/worlds/{world_id}/haggle/open", dependencies=OPEN_WORLD)
async def haggle_open(db: DB, world: WorldDep, player: CurrentPlayer):
    out = await caravan_svc.open_visitor(db, world, player)
    return await caravan_svc.flavoured(db, world, player, out)


class CounterIn(BaseModel):
    price: int | None = Field(default=None, gt=0, le=100_000)
    stance: Literal["hold", "sweeten", "middle"] | None = None
    # Optional: the `id` of the table the client is looking at. A mismatch is
    # refused (the visitor changed between the look and the answer).
    id: str | None = Field(default=None, max_length=64)


@router.post("/worlds/{world_id}/haggle/counter", dependencies=OPEN_WORLD)
async def haggle_counter(body: CounterIn, db: DB, world: WorldDep, player: CurrentPlayer):
    if (body.price is None) == (body.stance is None):
        raise GameError("send a price or a stance (hold, sweeten, middle), one of the two")
    out = await caravan_svc.counter(db, world, player, price=body.price, stance=body.stance,
                                    expect=body.id)
    return await caravan_svc.flavoured(db, world, player, out)


class AcceptIn(BaseModel):
    id: str | None = Field(default=None, max_length=64)


@router.post("/worlds/{world_id}/haggle/accept", dependencies=OPEN_WORLD)
async def haggle_accept(db: DB, world: WorldDep, player: CurrentPlayer,
                        body: AcceptIn | None = None):
    out = await caravan_svc.accept(db, world, player, expect=body.id if body else None)
    return await caravan_svc.flavoured(db, world, player, out)


class OfferIn(BaseModel):
    price: int = Field(gt=0, le=100_000)


@router.post("/worlds/{world_id}/haggle/offer", dependencies=OPEN_WORLD)
async def haggle_offer(body: OfferIn, db: DB, world: WorldDep, player: CurrentPlayer):
    # The v1 route: a counter with a price, answered with the v1 keys as well.
    out = await fun_svc.haggle_offer(db, world, player, body.price)
    return await caravan_svc.flavoured(db, world, player, out)


# -- the weekly grand order (stage 5; STAGE5_API.md section 6) ---------------------------

@router.post("/worlds/{world_id}/haggle/order/accept", dependencies=OPEN_WORLD)
async def haggle_order_accept(db: DB, world: WorldDep, player: CurrentPlayer):
    return await caravan_svc.order_accept(db, world, player)


@router.post("/worlds/{world_id}/haggle/order/decline")
async def haggle_order_decline(db: DB, world: WorldDep, player: CurrentPlayer):
    return await caravan_svc.order_decline(db, world, player)


@router.post("/worlds/{world_id}/haggle/order/deliver", dependencies=OPEN_WORLD)
async def haggle_order_deliver(db: DB, world: WorldDep, player: CurrentPlayer):
    return await caravan_svc.order_deliver(db, world, player)


@router.post("/worlds/{world_id}/haggle/walk")
async def haggle_walk(db: DB, world: WorldDep, player: CurrentPlayer):
    out = await fun_svc.haggle_walk(db, world, player)
    return await caravan_svc.flavoured(db, world, player, out)


@router.get("/worlds/{world_id}/boutique")
async def boutique(db: DB, world: WorldDep, player: CurrentPlayer):
    return fun_svc.COSMETICS["boutique"]


class BuyIn(BaseModel):
    cosmetic_id: str


@router.post("/worlds/{world_id}/boutique/buy", dependencies=OPEN_WORLD)
async def buy(body: BuyIn, db: DB, world: WorldDep, player: CurrentPlayer):
    await fun_svc.buy_cosmetic(db, world, player, body.cosmetic_id)
    return {"bought": body.cosmetic_id, "coins": player.coins}
