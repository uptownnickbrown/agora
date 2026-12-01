"""Renown and rank: the merchant's standing in town.

Renown is game-only experience. It climbs a six-step rank ladder and unlocks
shop dressing slots. It is NEVER a grade input: grades come from mastery and
participation only (pedagogy/grades.py never reads Player.renown).

Every grant goes through `award`, which writes one "renown" event so the dawn
report and the rank-up moment can be rebuilt from the log.
"""
from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from ..models import Player, World
from .common import emit


@dataclass(frozen=True)
class Rank:
    id: str
    name: str
    floor: int     # renown needed to hold this rank
    slots: int     # shop dressing slots the rank opens (the shop adds its front's)
    perk: str      # one plain line for the Guild Hall ladder


RANKS: tuple[Rank, ...] = (
    Rank("peddler", "Peddler", 0, 2,
         "A pack, a patch of cobbles and two spots to dress your shop."),
    Rank("hawker", "Hawker", 100, 3,
         "A third dressing spot. People start to know your voice."),
    Rank("shopkeeper", "Shopkeeper", 300, 4,
         "A fourth dressing spot and the Fine Front goes on sale."),
    Rank("trader", "Trader", 700, 5,
         "A fifth dressing spot and a second rush each day."),
    Rank("merchant", "Merchant", 1500, 6,
         "A sixth dressing spot and the Grand Front goes on sale."),
    Rank("magnate", "Magnate", 3000, 8,
         "Eight dressing spots. The town sets its clocks by your shutters."),
)

# What things are worth. Three errands a day pay 10 + 15 + 20, so a steady
# student reaches Shopkeeper in the first week and Merchant around week five;
# Magnate takes the full term plus trophies.
ERRAND_RENOWN = {"easy": 10, "trade": 15, "work": 20}
ACHIEVEMENT_RENOWN = 30
TROPHY_RENOWN = 40
MAX_GRANT = 100_000


def rank_of(renown: int) -> Rank:
    """The highest rank whose floor is at or below `renown`."""
    current = RANKS[0]
    for rank in RANKS:
        if renown >= rank.floor:
            current = rank
    return current


def next_rank(renown: int) -> Rank | None:
    for rank in RANKS:
        if rank.floor > renown:
            return rank
    return None


def rank_view(renown: int) -> dict:
    """The rank block the shell renders: where you are and how far to go."""
    renown = max(0, int(renown or 0))
    rank = rank_of(renown)
    nxt = next_rank(renown)
    if nxt is None:
        progress = 1.0
    else:
        span = nxt.floor - rank.floor
        progress = round((renown - rank.floor) / span, 4) if span > 0 else 1.0
    return {
        "id": rank.id,
        "name": rank.name,
        "index": RANKS.index(rank),
        "floor": rank.floor,
        "next_at": nxt.floor if nxt else None,
        "next": nxt.name if nxt else None,
        "to_next": (nxt.floor - renown) if nxt else 0,
        "progress": max(0.0, min(1.0, progress)),
        "slots": rank.slots,
    }


def rank_brief(renown: int) -> dict:
    """The two-field rank tag used on leaderboard rows."""
    rank = rank_of(max(0, int(renown or 0)))
    return {"id": rank.id, "name": rank.name}


def ladder() -> list[dict]:
    return [{"id": r.id, "name": r.name, "floor": r.floor, "slots": r.slots,
             "perk": r.perk} for r in RANKS]


def achievement_renown(achievement_id: str) -> int:
    return TROPHY_RENOWN if achievement_id.startswith("trophy:") else ACHIEVEMENT_RENOWN


async def award(db: AsyncSession, world: World, player: Player, amount: int,
                reason: str) -> dict:
    """Grant renown and log it. Returns what changed so a caller can stage the
    moment: {"amount", "reason", "renown", "rank", "rank_up"} where rank_up is
    None or {"from": {...}, "to": {...}}.

    NPCs hold no renown; a zero or negative amount is a no-op (renown never
    goes down: a rank, once earned, is kept)."""
    before = int(player.renown or 0)
    amount = max(0, min(int(amount), MAX_GRANT))
    if player.is_npc or amount == 0:
        return {"amount": 0, "reason": reason, "renown": before,
                "rank": rank_view(before), "rank_up": None}
    after = before + amount
    player.renown = after
    old, new = rank_of(before), rank_of(after)
    rank_up = None
    if new.id != old.id:
        rank_up = {"from": {"id": old.id, "name": old.name},
                   "to": {"id": new.id, "name": new.name, "slots": new.slots,
                          "perk": new.perk}}
    payload = {"amount": amount, "reason": reason, "total": after}
    if rank_up:
        payload["rank_up"] = new.id
    await emit(db, world, "renown", payload, actor=player.id)
    return {"amount": amount, "reason": reason, "renown": after,
            "rank": rank_view(after), "rank_up": rank_up}
