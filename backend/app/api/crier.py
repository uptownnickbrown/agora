"""The Crier v2 routes: the paper, its back numbers and the stamp box.

    GET  /worlds/{wid}/crier/editions?limit=          cover lines, newest first
    GET  /worlds/{wid}/crier/editions/{day}           one edition, as this reader sees it
    POST /worlds/{wid}/crier/editions/{day}/open      store a back-dated edition, start the optional polish
    POST /worlds/{wid}/crier/editions/{day}/stamp     {item, stamp}

GETs are pure reads: an edition for a day that closed before this code existed
is built in memory and not stored. Opening the paper (POST .../open) stores
it. The older `GET /crier` and `POST /crier/read` live elsewhere and still work.
The exact JSON is in the overhaul's CRIER_API.md.
"""
from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query
from pydantic import BaseModel, Field

from ..deps import DB, CurrentPlayer, WorldDep
from ..services import crier as crier_svc

router = APIRouter(tags=["crier"])


class StampIn(BaseModel):
    item: str = Field(max_length=200)
    stamp: str = Field(max_length=200)


@router.get("/worlds/{world_id}/crier/editions")
async def list_editions(db: DB, world: WorldDep, player: CurrentPlayer,
                        limit: int = Query(12, ge=1, le=40)):
    rows = await crier_svc.summaries(db, world, limit)
    return {"latest": rows[0]["day"] if rows else None, "editions": rows,
            "stamps": [dict(s) for s in crier_svc.STAMPS]}


@router.get("/worlds/{world_id}/crier/editions/{day}")
async def get_edition(day: int, db: DB, world: WorldDep, player: CurrentPlayer):
    out = await crier_svc.view(db, world, day, player)
    if out is None:
        raise HTTPException(404, "no edition for that day")
    return out


@router.post("/worlds/{world_id}/crier/editions/{day}/open")
async def open_edition(day: int, tasks: BackgroundTasks, db: DB, world: WorldDep,
                       player: CurrentPlayer):
    """The reader has opened this edition: make sure it is stored and, when a
    model is configured, polish its lead headline after the response goes out."""
    data = await crier_svc.open_edition(db, world, day)
    if data is None:
        raise HTTPException(404, "no edition for that day")
    if crier_svc.polish_wanted(data) and (world.id, day) not in crier_svc._POLISHING:
        tasks.add_task(crier_svc.polish_in_background, world.id, day)
    return await crier_svc.view(db, world, day, player, data=data)


@router.post("/worlds/{world_id}/crier/editions/{day}/stamp")
async def stamp(day: int, body: StampIn, db: DB, world: WorldDep, player: CurrentPlayer):
    return await crier_svc.set_stamp(db, world, player, day, body.item, body.stamp)
