"""Cheers: a stamp for a classmate's shop window.

A dressed shop deserves an audience. Once a world day each merchant may leave
ONE stamp on ONE classmate's shop: "Lovely window", "Fair prices" or "Cheering
you on". Stamps are structured (no text), cost nothing and take nothing from
anyone; they carry counts only. The Crier prints "the best window on the Row"
for the day that closed, and the close pays that shop a little renown.

Storage is the event log (`shop_cheer`, actor = the giver): no table. The
giver's own row is the only one a POST writes. The one write to someone else's
row, the renown for the best window, happens at the close (`settle`), under
the close's exclusive gate, never from a request.

Guards against a second account propping up a main: one stamp a day per giver
whatever it is aimed at; a shop must have at least BEST_WINDOW_MIN different
merchants stamp it in a day to be "best window"; and the renown is small and
paid once per shop per day.
"""
from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import EconEvent, Player, World
from . import profile as profile_svc
from . import renown as renown_svc
from .common import GameError, emit

STAMPS = (
    {"id": "window", "label": "Lovely window"},
    {"id": "fair", "label": "Fair prices"},
    {"id": "cheer", "label": "Cheering you on"},
)
STAMP_IDS = {s["id"] for s in STAMPS}
KIND = "shop_cheer"
WEEK_DAYS = 7
BEST_WINDOW_MIN = 2          # different merchants who stamped it, for the Crier to name it
BEST_WINDOW_RENOWN = 4       # paid at the close to the best window of the day


async def _events(db: AsyncSession, world: World, first_day: int, last_day: int):
    return (await db.execute(
        select(EconEvent.world_day, EconEvent.actor_player_id, EconEvent.payload)
        .where(EconEvent.world_id == world.id, EconEvent.kind == KIND,
               EconEvent.world_day >= first_day, EconEvent.world_day <= last_day))).all()


async def day_counts(db: AsyncSession, world: World, day: int) -> dict[uuid.UUID, int]:
    """{shop owner id: how many merchants stamped it on `day`}."""
    out: dict[uuid.UUID, int] = {}
    seen: set = set()
    for _, giver, payload in await _events(db, world, day, day):
        try:
            to = uuid.UUID(str((payload or {}).get("to")))
        except ValueError:
            continue
        if (giver, to) in seen:
            continue
        seen.add((giver, to))
        out[to] = out.get(to, 0) + 1
    return out


async def best_window(db: AsyncSession, world: World, day: int) -> dict | None:
    """The shop with the most different stampers on `day` (at least
    BEST_WINDOW_MIN), ties broken by the merchant's name so it is the same on
    every read: {"player_id", "stamps"}. A pure read."""
    counts = {pid: n for pid, n in (await day_counts(db, world, day)).items()
              if n >= BEST_WINDOW_MIN}
    if not counts:
        return None
    people = {p.id: p for p in (await db.scalars(select(Player).where(
        Player.id.in_(counts), Player.is_npc.is_(False), Player.is_visitor.is_(False)))).all()}
    live = [pid for pid in counts if pid in people]
    if not live:
        return None
    top = min(live, key=lambda pid: (-counts[pid], people[pid].merchant_name, str(pid)))
    return {"player_id": top, "stamps": counts[top]}


async def view(db: AsyncSession, world: World, me: Player) -> dict:
    """GET /shops/cheers: public counts per shop (today and the last seven
    days), the stamp this merchant may still leave today, and the stamps on offer.
    Counts only: never who stamped what."""
    today = world.world_day
    rows = await _events(db, world, today - WEEK_DAYS + 1, today)
    shops: dict[str, dict] = {}
    mine = None
    seen: set = set()
    for day, giver, payload in rows:
        to = str((payload or {}).get("to") or "")
        key = (giver, day)
        if key in seen:
            continue
        seen.add(key)
        s = shops.setdefault(to, {"today": 0, "week": 0})
        s["week"] += 1
        if day == today:
            s["today"] += 1
        if giver == me.id and day == today:
            mine = {"to": to, "stamp": (payload or {}).get("stamp")}
    return {"day": today, "stamps": [dict(s) for s in STAMPS], "shops": shops,
            "mine": {"left_today": 0 if mine else 1, "gave": mine}}


async def leave(db: AsyncSession, world: World, giver: Player, to_id: str, stamp: str) -> dict:
    """POST /shops/{player_id}/cheer. One stamp a day, on a classmate's shop."""
    if stamp not in STAMP_IDS:
        raise GameError("Pick one of the stamps on the Guild's table.")
    try:
        to = uuid.UUID(str(to_id))
    except ValueError:
        raise GameError("There is no such shop.") from None
    if to == giver.id:
        raise GameError("A stamp for your own window? The Guild clerk is looking at you.")
    shop = await _owner(db, world, to)
    if shop is None:
        raise GameError("There is no such shop.")
    already = (await _events(db, world, world.world_day, world.world_day))
    if any(g == giver.id for _, g, _ in already):
        raise GameError("You have used today's stamp. The Guild gives out a fresh one at dawn.")
    await emit(db, world, KIND, {"to": str(to), "stamp": stamp}, actor=giver.id)
    giver.last_active_day = world.world_day
    counts = await day_counts(db, world, world.world_day)
    return {"stamped": {"to": str(to), "shop_name": profile_svc.shop_name_of(shop),
                        "stamp": stamp},
            "shop": {"today": counts.get(to, 0)}, "left_today": 0}


async def _owner(db: AsyncSession, world: World, pid: uuid.UUID) -> Player | None:
    p = await db.scalar(select(Player).where(Player.id == pid, Player.world_id == world.id))
    if p is None or p.is_npc or p.is_visitor:
        return None
    return p


async def settle(db: AsyncSession, world: World) -> dict | None:
    """Close hook (exclusive gate held): pay the day's best window a little
    renown, once. Never raises into the close."""
    try:
        win = await best_window(db, world, world.world_day)
        if win is None:
            return None
        owner = await _owner(db, world, win["player_id"])
        if owner is None:
            return None
        await renown_svc.award(db, world, owner, BEST_WINDOW_RENOWN, "best_window")
        await emit(db, world, "best_window",
                   {"stamps": win["stamps"], "renown": BEST_WINDOW_RENOWN}, actor=owner.id)
        return {"player_id": str(owner.id), "stamps": win["stamps"]}
    except Exception:  # noqa: BLE001 - a stamp must never stop the world's heartbeat
        import logging

        logging.getLogger(__name__).exception("cheers settle failed")
        return None
