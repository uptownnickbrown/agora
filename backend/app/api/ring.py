"""The Auction Ring: carts (stage 4). Exact JSON in the overhaul's RING_API.md.

Every state change is a POST and runs under the world's EXCLUSIVE gate
(deps.EXCLUSIVE_ROUTES: a cart's step pays the classmates whose resting
orders it fills) and the acting player's row lock. Every GET is a pure read:
the clock is the server's, and the lazy posting of due steps happens only in
the POSTs (`tick` is the poll), in the daily close, and whenever anybody else
in the class rings.
"""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..deps import DB, CurrentPlayer, WorldDep
from ..services import ring as ring_svc

router = APIRouter(tags=["ring"])


class BellIn(BaseModel):
    kind: Literal["buy", "sell"]
    good_id: str | None = Field(default=None, max_length=40)


class DealIn(BaseModel):
    qty: int = Field(default=1, ge=1, le=100)
    price: int = Field(ge=1, le=1_000_000)   # the price on the player's screen


@router.get("/worlds/{world_id}/ring")
async def ring(db: DB, world: WorldDep, player: CurrentPlayer):
    return await ring_svc.ring_view(db, world, player)


@router.post("/worlds/{world_id}/ring/carts")
async def ring_bell(body: BellIn, db: DB, world: WorldDep, player: CurrentPlayer):
    return await ring_svc.ring_bell(db, world, player, body.kind, body.good_id)


@router.get("/worlds/{world_id}/ring/carts/{cart_id}")
async def cart(cart_id: str, db: DB, world: WorldDep, player: CurrentPlayer):
    return await ring_svc.cart_view(db, world, player, cart_id)


@router.post("/worlds/{world_id}/ring/carts/{cart_id}/tick")
async def cart_tick(cart_id: str, db: DB, world: WorldDep, player: CurrentPlayer):
    return await ring_svc.tick(db, world, player, cart_id)


@router.post("/worlds/{world_id}/ring/carts/{cart_id}/grab")
async def cart_grab(cart_id: str, body: DealIn, db: DB, world: WorldDep,
                    player: CurrentPlayer):
    return await ring_svc.act(db, world, player, cart_id, "buy", body.qty, body.price)


@router.post("/worlds/{world_id}/ring/carts/{cart_id}/sell")
async def cart_sell(cart_id: str, body: DealIn, db: DB, world: WorldDep,
                    player: CurrentPlayer):
    return await ring_svc.act(db, world, player, cart_id, "sell", body.qty, body.price)


# -- the weekly prize cart (stage 5; STAGE5_API.md section 5) ----------------------------
# The merchant against the town: only the acting player's rows are written, so
# these run under the shared gate and the player's own lock.

class PrizeGrabIn(BaseModel):
    price: int | None = Field(default=None, ge=1, le=10_000_000)   # the price on the screen


@router.post("/worlds/{world_id}/ring/prize")
async def prize_bell(db: DB, world: WorldDep, player: CurrentPlayer):
    return await ring_svc.prize_bell(db, world, player)


@router.get("/worlds/{world_id}/ring/prize/{cart_id}")
async def prize_cart(cart_id: str, db: DB, world: WorldDep, player: CurrentPlayer):
    return await ring_svc.prize_cart_view(db, world, player, cart_id)


@router.post("/worlds/{world_id}/ring/prize/{cart_id}/grab")
async def prize_grab(cart_id: str, db: DB, world: WorldDep, player: CurrentPlayer,
                     body: PrizeGrabIn | None = None):
    return await ring_svc.prize_grab(db, world, player, cart_id,
                                     body.price if body else None)
