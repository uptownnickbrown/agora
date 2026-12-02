"""What a player still has to want: everything for sale to them that they do
not own, with its price. Section A of stage 5 is judged on this list: from day
8 to day 49 a skilled player must always have at least two things they want
and cannot yet afford, and at least one within two days' reach.

Read from the same views the shop screens show, so the sim cannot count
something the player could not actually buy.
"""
from __future__ import annotations

from sqlalchemy import select

from app import template as T
from app.models import Facility
from app.services import shopkit


async def wants(db, world, player) -> list[dict]:
    """[{"what", "kind", "price"}], cheapest first: every GOAL the screens show
    this player, priced at what it costs to reach from where they stand today.
    A piece counts when it would fill an empty slot kind or is dearer than the
    piece the player owns in that slot (a recolour of something owned is not a
    want). A grade is a goal as soon as its piece is buyable: "a Gilded
    Peacock" costs the peacock, its Fine grade and its Gilded grade to a
    player who owns none of them, and that sum is what they cannot yet afford.
    The Patrons' Wall is the same: each fixture still ahead, at the cost of
    every fixture up to it."""
    out: list[dict] = []
    kit = await shopkit.kit_view(db, player)
    best_owned: dict[str, int] = {}
    for p in kit["pieces"]:
        if p["owned"]:
            best_owned[p["slot"]] = max(best_owned.get(p["slot"], 0), int(p["price"] or 0))
    for p in kit["pieces"]:
        if p["price"] is None or (p["locked"] and not p["owned"]):
            continue
        if not p["owned"] and int(p["price"]) <= best_owned.get(p["slot"], -1):
            continue
        cost = 0
        first = True          # `next`: buyable today in one tap, nothing else first
        if not p["owned"]:
            cost = int(p["price"])
            out.append({"what": p["id"], "kind": "kit", "price": cost, "next": True})
            first = False
        for g in p.get("grades") or []:
            if g["grade"] <= int(p.get("grade") or 0):
                continue
            cost += int(g["price"])
            out.append({"what": f"{p['id']}:{g['name'].lower()}", "kind": "grade",
                        "price": cost, "next": first})
            first = False
    for f in kit["fronts"]:
        if not f["owned"] and not f["locked"]:
            out.append({"what": f["id"], "kind": "front", "price": int(f["price"]),
                        "next": True})
            break
    spot = (kit.get("slots") or {}).get("next_spot")
    if spot:
        out.append({"what": f"spot_{spot['n']}", "kind": "spot", "price": int(spot["price"]),
                    "next": True})
    try:
        from app.services import patron
    except ImportError:
        patron = None
    if patron is not None:
        view = await patron.view(db, world, player)
        cost = 0
        for t in view["tiers"]:
            if t["state"] == "owned":
                continue
            cost += int(t["price"])
            out.append({"what": f"patron:{t['id']}", "kind": "patron", "price": cost,
                        "next": t["state"] == "next"})
        if view["stone"]["open"]:
            out.append({"what": "patron:stone", "kind": "patron",
                        "price": int(view["stone"]["step"]), "next": True})
    week = world.current_week
    built = {f.kind: f for f in (await db.scalars(select(Facility).where(
        Facility.world_id == world.id, Facility.player_id == player.id))).all()}
    for kind, fac in built.items():
        fdef = T.FACILITIES[kind]
        if fac.tier < fdef.max_tier:
            out.append({"what": f"{kind}:{fac.tier + 1}", "kind": "works",
                        "price": int(fdef.build_cost[fac.tier]), "next": True})
    for kind, fdef in T.FACILITIES.items():
        if kind in built or fdef.unlock_week > week:
            continue
        if T.GOODS[fdef.output].license_required:
            continue
        out.append({"what": kind, "kind": "works", "price": int(fdef.build_cost[0]),
                    "next": True})
    return sorted(out, key=lambda w: w["price"])
