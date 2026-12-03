from __future__ import annotations

import uuid

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..bus import bus
from ..deps import DB, CurrentPlayer, WorldDep
from ..services import market as market_svc
from ..services import production as prod_svc
from ..services import townsfolk
from . import catalog

router = APIRouter(tags=["market"])
# GET /worlds/{id}/catalog rides on this router (main.py's list is not ours).
router.include_router(catalog.router)


class OrderIn(BaseModel):
    good_id: str
    side: str
    qty: int = Field(gt=0, le=10_000)
    price: int | None = Field(default=None, gt=0, le=1_000_000)
    ttl_days: int = Field(default=1, ge=1, le=2)


@router.post("/worlds/{world_id}/orders")
async def place_order(body: OrderIn, db: DB, world: WorldDep, player: CurrentPlayer):
    result = await market_svc.place_order(
        db, world, player, body.good_id, body.side, body.qty, body.price, body.ttl_days
    )
    for trade in result["trades"]:
        bus.publish(str(world.id), {"type": "trade", **trade})
    return result


@router.delete("/worlds/{world_id}/orders/{order_id}")
async def cancel_order(order_id: uuid.UUID, db: DB, world: WorldDep, player: CurrentPlayer):
    await market_svc.cancel_order(db, world, player, order_id)
    return {"cancelled": True}


@router.post("/worlds/{world_id}/market/pulse")
async def pulse(db: DB, world: WorldDep, player: CurrentPlayer):
    """Keep the market breathing while a market screen is open. Any enrolled
    player may call it as often as they like; the world itself ticks at most
    once a minute (a stamp in world.config, checked under the world row lock)."""
    out = await townsfolk.pulse(db, world)
    merged: dict[tuple, dict] = {}
    for pr in out["prints"]:
        slot = merged.setdefault((pr["good_id"], pr["price"]),
                                 {"type": "trade", "good_id": pr["good_id"],
                                  "price": pr["price"], "qty": 0, "town": True})
        slot["qty"] += pr["qty"]
        slot["town"] = slot["town"] and pr["town"]
    for message in merged.values():
        bus.publish(str(world.id), message)
    return {"ticked": out["ticked"], "next_in": out["next_in"]}


@router.get("/worlds/{world_id}/market/board")
async def board(db: DB, world: WorldDep, player: CurrentPlayer):
    return await market_svc.market_board(db, world, player)


@router.get("/worlds/{world_id}/markets/{good_id}/lane")
async def lane(good_id: str, db: DB, world: WorldDep, player: CurrentPlayer):
    return await market_svc.market_lane(db, world, player, good_id)


@router.get("/worlds/{world_id}/markets/{good_id}/book")
async def book(good_id: str, db: DB, world: WorldDep, player: CurrentPlayer):
    return await market_svc.book_snapshot(db, world, good_id)


@router.get("/worlds/{world_id}/markets/{good_id}/history")
async def history(good_id: str, db: DB, world: WorldDep, player: CurrentPlayer):
    return await market_svc.price_history(db, world, good_id)


@router.get("/worlds/{world_id}/markets/{good_id}/tape")
async def tape(good_id: str, db: DB, world: WorldDep, player: CurrentPlayer):
    return await market_svc.trade_tape(db, world, good_id)


# -- meals (economy v2) -------------------------------------------------------------

class MealIn(BaseModel):
    good_id: str


@router.post("/worlds/{world_id}/meal")
async def eat(body: MealIn, db: DB, world: WorldDep, player: CurrentPlayer):
    """Eat one loaf or one fish for effort (twice a world day)."""
    return await prod_svc.eat_meal(db, world, player, body.good_id)


@router.get("/worlds/{world_id}/meal")
async def meal_status(db: DB, world: WorldDep, player: CurrentPlayer):
    return await prod_svc.meal_status(db, world, player)
