"""The Docks, read side and the let-go verb.

`fun.cast_line` rolls and stores the catch; this module owns what the harbour
looks like (the gauge, the day's hauls, a player's collection, trophies and
Steward tally) and `release`, which puts a kept fish back into the water.

Nothing here writes on a GET. Every number on the gauge is derived from the
real stock, the daily closing log (`world.config["fish_log"]`, written by
`fun.fishery_regen`) and the catch rows.
"""
from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import FishingCatch, Inventory, Player, PlayerAchievement, World
from . import fun as fun_svc
from . import profile as profile_svc
from .common import GameError, adjust_goods, emit

# (let-go fish needed, name). The tally is a Guild standing, never a grade.
STEWARD_TIERS = [
    (1, "Tide Watcher"),
    (5, "Pier Friend"),
    (15, "Harbour Warden"),
    (40, "Keeper of the Deep"),
]
STEWARD_ACHIEVEMENT_AT = 10


def steward_view(released: int) -> dict:
    tier = None
    for floor, name in STEWARD_TIERS:
        if released >= floor:
            tier = {"name": name, "floor": floor}
    nxt = next(((f, n) for f, n in STEWARD_TIERS if released < f), None)
    return {"released": released, "tier": tier,
            "next": {"name": nxt[1], "at": nxt[0], "to_go": nxt[0] - released} if nxt else None}


async def _released_total(db: AsyncSession, player: Player) -> int:
    return int(await db.scalar(select(func.coalesce(func.sum(FishingCatch.released_qty), 0))
                               .where(FishingCatch.player_id == player.id)) or 0)


async def _held_fish(db: AsyncSession, world: World, player: Player) -> int:
    return int(await db.scalar(select(Inventory.qty).where(
        Inventory.world_id == world.id, Inventory.player_id == player.id,
        Inventory.good_id == "fish")) or 0)


def harbour_view(world: World) -> dict:
    cap = max(1, fun_svc.fish_capacity(world))
    share = world.fish_stock / cap
    log = (world.config or {}).get("fish_log") or {}
    points = []
    for day in sorted(log, key=int)[-7:]:
        row = log[day]
        points.append({"day": int(day), "share": round(row["after"] / cap, 3),
                       "low": round(row["before"] / cap, 3)})
    last_after = (log.get(max(log, key=int)) or {}).get("after") if log else None
    points.append({"day": world.world_day, "share": round(share, 3),
                   "low": round(share, 3), "live": True})
    ref = points[max(0, len(points) - 4)]["share"]
    delta = share - ref
    direction = "rising" if delta > 0.03 else "falling" if delta < -0.03 else "steady"
    since_dawn = world.fish_stock - last_after if last_after is not None else 0
    return {
        "stock": world.fish_stock, "capacity": cap, "share": round(share, 3),
        "band": fun_svc.harbour_band(share), "direction": direction,
        "since_dawn": since_dawn, "trend": points,
        "shadows": fun_svc.shadow_count(world),
        "hint": fun_svc._stock_hint(share),
    }


def water_views(world: World, effort: int) -> list[dict]:
    ratio = fun_svc.stock_share(world)
    out = []
    for water, meta in fun_svc.WATERS.items():
        hit = fun_svc.hit_chance(water, ratio)
        if water == "deep":
            scale = min(1.0, ratio * 1.4)
            extra = 0.75 * scale + 0.55 * scale + 0.30 * scale
            most, trophy = 4, (10000 - fun_svc.TROPHIES[-1][0]) / 10000
        else:
            extra = ratio * 0.5 + ratio * 0.2
            most, trophy = 3, (10000 - fun_svc.SHALLOW_TROPHY_FLOOR) / 10000
        out.append({
            **meta, "cost": T.BALANCE["fishing_effort_cost"],
            "hit_pct": round(hit * 100), "expected_fish": round(hit * (1 + extra), 2),
            "most": most, "trophy_pct": round(hit * trophy * 100, 1),
            "species": [s["id"] for s in fun_svc.SPECIES if s["odds"][water] > 0],
        })
    return out


async def _names(db: AsyncSession, world: World, ids: set) -> dict:
    if not ids:
        return {}
    teams = await profile_svc.teams_by_id(db, world)
    players = (await db.scalars(select(Player).where(Player.id.in_(ids)))).all()
    return {p.id: profile_svc.identity_view(p, teams) for p in players}


async def _hauls(db: AsyncSession, world: World, me: Player, day: int, limit: int = 5) -> list:
    rows = (await db.scalars(
        select(FishingCatch).where(
            FishingCatch.world_id == world.id, FishingCatch.world_day == day,
            FishingCatch.fish_qty > 0)
        .order_by(FishingCatch.fish_qty.desc(), FishingCatch.weight.desc())
        .limit(limit))).all()
    who = await _names(db, world, {r.player_id for r in rows})
    out = []
    for r in rows:
        ident = who.get(r.player_id) or {}
        out.append({
            "day": day, "qty": r.fish_qty, "weight": r.weight, "water": r.water,
            "trophy": r.trophy, "released": r.released_qty,
            "species": [f.get("species_id") for f in (r.fish or [])],
            "mine": r.player_id == me.id,
            "player": {"player_id": ident.get("player_id"), "merchant": ident.get("merchant"),
                       "shop_name": ident.get("shop_name"), "portrait": ident.get("portrait")},
        })
    return out


async def _class_today(db: AsyncSession, world: World) -> dict:
    row = (await db.execute(
        select(func.count(), func.count(func.distinct(FishingCatch.player_id)),
               func.coalesce(func.sum(FishingCatch.fish_qty), 0),
               func.coalesce(func.sum(FishingCatch.released_qty), 0))
        .where(FishingCatch.world_id == world.id,
               FishingCatch.world_day == world.world_day))).one()
    casts, anglers, caught, released = (int(x) for x in row)
    return {"casts": casts, "anglers": anglers, "caught": caught, "released": released,
            "kept": caught - released}


async def _stewards(db: AsyncSession, world: World, me: Player, limit: int = 5) -> list:
    rows = (await db.execute(
        select(FishingCatch.player_id, func.sum(FishingCatch.released_qty).label("n"))
        .where(FishingCatch.world_id == world.id)
        .group_by(FishingCatch.player_id)
        .having(func.sum(FishingCatch.released_qty) > 0)
        .order_by(func.sum(FishingCatch.released_qty).desc()).limit(limit))).all()
    who = await _names(db, world, {r[0] for r in rows})
    out = []
    for pid, n in rows:
        ident = who.get(pid) or {}
        out.append({"released": int(n), "tier": steward_view(int(n))["tier"],
                    "mine": pid == me.id,
                    "player": {"player_id": ident.get("player_id"),
                               "merchant": ident.get("merchant"),
                               "shop_name": ident.get("shop_name"),
                               "portrait": ident.get("portrait")}})
    return out


def _collection(rows: list[FishingCatch]) -> tuple[list[dict], list[dict]]:
    seen: dict[str, dict] = {}
    trophies: list[dict] = []
    for r in sorted(rows, key=lambda r: (r.world_day, str(r.id))):
        for f in (r.fish or []):
            sid = f.get("species_id")
            if not sid:
                continue
            e = seen.setdefault(sid, {"count": 0, "best": 0, "first_day": r.world_day})
            e["count"] += 1
            e["best"] = max(e["best"], f.get("weight", 0))
            if f.get("trophy"):
                trophies.append({"name": f["trophy"], "art": f["art"], "species_id": sid,
                                 "weight": f["weight"], "day": r.world_day,
                                 "water": r.water, "released": bool(f.get("released"))})
    log = []
    for s in fun_svc.SPECIES:
        e = seen.get(s["id"])
        log.append({
            "species_id": s["id"], "name": s["name"], "art": f"fish/{s['id']}",
            "note": s["note"], "discovered": bool(e),
            "count": e["count"] if e else 0, "best_weight": e["best"] if e else 0,
            "first_day": e["first_day"] if e else None,
            "waters": [w for w in fun_svc.WATERS if s["odds"][w] > 0],
        })
    return log, trophies


async def docks_state(db: AsyncSession, world: World, player: Player) -> dict:
    rules = world.fishing_rules or {}
    quota = rules.get("quota")
    mine_rows = (await db.scalars(select(FishingCatch).where(
        FishingCatch.world_id == world.id, FishingCatch.player_id == player.id))).all()
    today = [r for r in mine_rows if r.world_day == world.world_day]
    kept = sum(r.fish_qty - r.released_qty for r in today)
    log, trophies = _collection(list(mine_rows))
    released = sum(r.released_qty for r in mine_rows)
    cost = T.BALANCE["fishing_effort_cost"]
    held = await _held_fish(db, world, player)
    best = max([f.get("weight", 0) for r in mine_rows for f in (r.fish or [])] or [0])
    return {
        "day": world.world_day, "week": world.current_week,
        "closed": bool(rules.get("closed")),
        "quota": None if quota is None else {
            "per_player_per_day": quota, "kept_today": kept, "left": max(0, quota - kept)},
        "harbour": harbour_view(world),
        "waters": water_views(world, player.effort),
        "effort": {"have": player.effort, "cost": cost, "casts": player.effort // cost},
        "class_today": await _class_today(db, world),
        "hauls": await _hauls(db, world, player, world.world_day),
        "hauls_yesterday": (await _hauls(db, world, player, world.world_day - 1, 3)
                            if world.world_day > 0 else []),
        "stewards": await _stewards(db, world, player),
        "mine": {
            "casts_today": len(today), "kept_today": kept,
            "caught_today": sum(r.fish_qty for r in today),
            "released_today": sum(r.released_qty for r in today),
            "fish_in_pack": held, "lifetime_fish": sum(r.fish_qty for r in mine_rows),
            "lifetime_casts": len(mine_rows), "best_weight": best,
            "steward": steward_view(released),
            "trophies": trophies, "collection": log,
            "species_found": sum(1 for e in log if e["discovered"]),
            "species_total": len(log),
        },
        "meal": {"effort_per_meal": T.BALANCE["meal_effort"], "meals_per_day": T.BALANCE["meals_per_day"]},
    }


async def release(db: AsyncSession, world: World, player: Player, catch_id: str,
                  indices: list[int] | None = None) -> dict:
    try:
        cid = uuid.UUID(str(catch_id))
    except ValueError:
        raise GameError("that catch could not be found")
    catch = await db.get(FishingCatch, cid)
    if catch is None or catch.player_id != player.id or catch.world_id != world.id:
        raise GameError("that catch could not be found")
    if catch.world_day != world.world_day:
        raise GameError("that fish has long since swum off")
    fish = [dict(f) for f in (catch.fish or [])]
    if indices is None:
        pick = [i for i, f in enumerate(fish) if not f.get("released")]
    else:
        pick = sorted(set(indices))
        if any(i < 0 or i >= len(fish) for i in pick):
            raise GameError("that fish is not in this haul")
        pick = [i for i in pick if not fish[i].get("released")]
    if not pick:
        raise GameError("those fish are already back in the water")
    if await _held_fish(db, world, player) < len(pick):
        raise GameError("you have already eaten or sold that fish")
    await adjust_goods(db, world.id, player, "fish", -len(pick))
    # the shared stock: locked and re-read before it is added to (see cast_line)
    from . import locking

    await locking.lock_world_row(db, world)
    for i in pick:
        fish[i]["released"] = True
    catch.fish = fish
    catch.released_qty = int(catch.released_qty or 0) + len(pick)
    world.fish_stock = min(fun_svc.fish_capacity(world), world.fish_stock + len(pick))
    await emit(db, world, "fishing_release",
               {"qty": len(pick), "species": [fish[i]["species_id"] for i in pick],
                "trophy": [fish[i]["trophy"] for i in pick if fish[i].get("trophy")]},
               actor=player.id)
    total = await _released_total(db, player)
    achievement = None
    if total >= STEWARD_ACHIEVEMENT_AT:
        had = await db.scalar(select(func.count()).select_from(PlayerAchievement).where(
            PlayerAchievement.player_id == player.id,
            PlayerAchievement.achievement_id == "harbour_steward"))
        await fun_svc._award(db, world, player, "harbour_steward")
        if not had:
            achievement = {"id": "harbour_steward", "name": fun_svc.achievement_name("harbour_steward")}
    return {
        "released": len(pick), "indices": pick, "fish": fish, "catch_id": str(catch.id),
        "steward": steward_view(total), "achievement": achievement,
        "harbour": harbour_view(world), "fish_in_pack": await _held_fish(db, world, player),
    }
