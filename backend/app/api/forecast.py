"""Call It: Pip's daily forecast. Paths are under /worlds/{world_id}."""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..deps import DB, CurrentPlayer, WorldDep
from ..services import forecast as forecast_svc

router = APIRouter(tags=["forecast"])


class CallIn(BaseModel):
    pick: str | int                       # an option id ("up" | "same" | "down")
    confidence: int = Field(ge=1, le=3)   # feathers
    reason: str                           # a reason chip id from today's question
    because: Annotated[str, Field(max_length=400)] | None = None


@router.get("/worlds/{world_id}/forecast")
async def get_forecast(db: DB, world: WorldDep, player: CurrentPlayer):
    """Today's question, yesterday's result and the streak. Read-only."""
    return await forecast_svc.view(db, world, player)


@router.post("/worlds/{world_id}/forecast")
async def call_it(body: CallIn, db: DB, world: WorldDep, player: CurrentPlayer):
    """Call today's question. One call per day, revisable until the close."""
    return await forecast_svc.submit(db, world, player, body.pick, body.confidence,
                                     body.reason, body.because, strict=True)


@router.get("/worlds/{world_id}/forecast/history")
async def forecast_history(db: DB, world: WorldDep, player: CurrentPlayer, limit: int = 14):
    """The resolved forecasts this student called, newest first."""
    return {"items": await forecast_svc.history(db, world, player, limit)}
