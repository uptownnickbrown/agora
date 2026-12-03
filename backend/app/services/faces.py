"""Named faces: who is on the other side of a deal.

Every order in the lane and every fill has an owner a student can read: a
classmate (name + portrait) or a townsperson / caravan seller with a stable,
deterministic persona. The town's orders belong to two NPC players, so the
persona is a pure function of (good, side, price): the same stall at the same
price is the same face on every poll, and neighbouring rungs differ.

Leaf module (template + models only) so both services/market.py and
services/townsfolk.py can import it.
"""
from __future__ import annotations

import math

from .. import template as T
from ..models import Player


def persona_for(good_id: str, side: str, price: int) -> T.Persona:
    """The townsperson (side == "buy") or caravan seller (side == "sell")
    standing behind the town's order for `good_id` at `price`."""
    good = T.GOODS[good_id]
    if side == "buy":
        scrap = max(1, round(good.anchor * T.FLOW_LADDER["buy_lo"]))
        if price <= scrap:
            return T.FOLK[T.PEDLAR]     # the rag-and-bone man takes anything
        pool = T.GOOD_BUYERS[good_id]
    else:
        pool = T.GOOD_SELLERS[good_id]
    # Position on the geometric ladder relative to the anchor, so the faces
    # cycle rung by rung; cheap goods (a copper a rung) cycle by copper.
    by_rung = round(math.log(max(1, price) / good.anchor) / math.log(1 + T.FLOW_LADDER["step"]))
    by_copper = price - good.anchor
    k = by_copper if abs(by_copper) < abs(by_rung) or good.anchor < 20 else by_rung
    return T.FOLK[pool[k % len(pool)]]


def portrait_of(player: Player) -> str:
    """A classmate's portrait slot. services/profile owns the rule (chosen
    portrait, else a seeded default); fall back to a stable avatar if that
    module is unavailable."""
    try:
        from .profile import portrait_of as _portrait_of

        return _portrait_of(player)
    except Exception:  # noqa: BLE001 - never let a face break a trade
        import zlib

        n = zlib.crc32(f"{player.merchant_name}|{player.aptitude_good or ''}".encode()) % 16
        return getattr(player, "portrait", None) or f"avatars/a{n + 1:02d}"


def face(player: Player, good_id: str, side: str, price: int,
         viewer_id=None) -> dict:
    """{"id","name","kind","portrait","mine"} for the owner of an order that
    `player` placed on `side` of `good_id` at `price`."""
    if player.is_npc:
        p = persona_for(good_id, side, price)
        return {"id": p.id, "name": p.name, "kind": p.kind, "portrait": p.portrait,
                "mine": False}
    return {"id": str(player.id), "name": player.merchant_name, "kind": "player",
            "portrait": portrait_of(player),
            "mine": viewer_id is not None and player.id == viewer_id}


def counterparty(player: Player, good_id: str, side: str, price: int) -> dict:
    """The short form a fill carries: {"name","kind","portrait"}."""
    f = face(player, good_id, side, price)
    return {"name": f["name"], "kind": f["kind"], "portrait": f["portrait"]}
