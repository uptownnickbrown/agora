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


# Floors are calibrated to a seven-week term (balance v3; sim/income.py and
# S/design/BALANCE.md). A strong student earns about 60 renown a day (most
# errands, a starred rush, a called forecast, the odd trophy), an engaged one
# about 35, a casual one about 15:
#   rank         floor   strong (60/day)   engaged (35/day)   casual (15/day)
#   Hawker          80   day 2             day 3              day 6
#   Shopkeeper     250   day 5             day 8              week 3
#   Trader         600   week 2            week 3             week 6
#   Merchant      1200   week 3            week 5             -
#   Magnate       2400   week 6            -                  -
# The v2 ladder (100 / 300 / 700 / 1500 / 3000) put Magnate past the end of
# term for everyone but a perfect player. Past Magnate, prestige stars.
RANKS: tuple[Rank, ...] = (
    Rank("peddler", "Peddler", 0, 2,
         "A pack, a patch of cobbles and two spots to dress your shop."),
    Rank("hawker", "Hawker", 80, 3,
         "A third dressing spot, and the Fine Front and the showpieces go on sale."),
    Rank("shopkeeper", "Shopkeeper", 250, 4,
         "A fourth dressing spot, and the Grand Front goes on sale."),
    Rank("trader", "Trader", 600, 5,
         "A fifth dressing spot and a second rush each day."),
    Rank("merchant", "Merchant", 1200, 6,
         "A sixth dressing spot. The Row measures itself against your window."),
    Rank("magnate", "Magnate", 2400, 8,
         "Eight dressing spots. The town sets its clocks by your shutters."),
)

# What things are worth. Three errands a day pay 10 + 15 + 20.
PRESTIGE_STEP = 600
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
        # None until the top rank; then stars, a title and the next star's distance
        "prestige": prestige_view(renown),
    }


def rank_brief(renown: int) -> dict:
    """The rank tag used on leaderboard rows (`stars` is 0 below the top rank)."""
    rank = rank_of(max(0, int(renown or 0)))
    return {"id": rank.id, "name": rank.name, "stars": prestige_stars(renown)}


# -- prestige: renown keeps meaning something after the top rank ----------------------
# Past Magnate every PRESTIGE_STEP renown is a prestige star: a title the
# boards show, a bell token like any rank-up, and the first star hangs the
# Trophy Shelf (an earned kit piece, never sold). Stars have no ceiling, so
# the strongest player in a class always has a next thing to reach for.
PRESTIGE_TITLES = ("Magnate of the Row", "Magnate of the Square",
                   "Magnate of the Harbour", "Magnate of All Agora")
PRESTIGE_PIECE = {1: "trophy_shelf"}        # star number -> earned kit piece


def prestige_stars(renown: int) -> int:
    over = max(0, int(renown or 0)) - RANKS[-1].floor
    return over // PRESTIGE_STEP if over >= 0 else 0


def prestige_title(stars: int) -> str | None:
    if stars <= 0:
        return None
    return PRESTIGE_TITLES[min(stars, len(PRESTIGE_TITLES)) - 1]


def prestige_view(renown: int) -> dict | None:
    """The prestige block of the rank view: None below the top rank, else how
    many stars are held and how far the next one is."""
    renown = max(0, int(renown or 0))
    top = RANKS[-1].floor
    if renown < top:
        return None
    stars = prestige_stars(renown)
    into = (renown - top) % PRESTIGE_STEP
    return {"stars": stars, "title": prestige_title(stars), "step": PRESTIGE_STEP,
            "next_at": top + (stars + 1) * PRESTIGE_STEP,
            "to_next": PRESTIGE_STEP - into,
            "progress": round(into / PRESTIGE_STEP, 4),
            "next_title": prestige_title(stars + 1),
            "next_prize": PRESTIGE_PIECE.get(stars + 1)}


def ladder() -> list[dict]:
    return [{"id": r.id, "name": r.name, "floor": r.floor, "slots": r.slots,
             "perk": r.perk} for r in RANKS]


def achievement_renown(achievement_id: str) -> int:
    return TROPHY_RENOWN if achievement_id.startswith("trophy:") else ACHIEVEMENT_RENOWN


async def award(db: AsyncSession, world: World, player: Player, amount: int,
                reason: str, *, scores: bool = True) -> dict:
    """Grant renown and log it. Returns what changed so a caller can stage the
    moment: {"amount", "reason", "renown", "rank", "rank_up"} where rank_up is
    None or {"from": {...}, "to": {...}}.

    `scores=False` is renown that was BOUGHT, not played for (the Patrons'
    Wall): it lifts rank and prestige like any other, but the event carries
    `amount: 0` and the figure under `unscored`, because the event's `amount`
    is what the Market Wars count. Standing can be bought; the Wars cannot.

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
    if not scores:
        payload = {"amount": 0, "unscored": amount, "reason": reason, "total": after}
    if rank_up:
        payload["rank_up"] = new.id
    stars_before, stars = prestige_stars(before), prestige_stars(after)
    prestige_up = None
    if stars > stars_before:
        prestige_up = {"stars": stars, "title": prestige_title(stars), "prize": None}
        payload["prestige"] = stars
    await emit(db, world, "renown", payload, actor=player.id)
    if rank_up or prestige_up:
        await _mark_the_step(db, world, player, new, rank_up, prestige_up,
                             range(stars_before + 1, stars + 1))
    return {"amount": amount, "reason": reason, "renown": after,
            "rank": rank_view(after), "rank_up": rank_up, "prestige_up": prestige_up}


async def _mark_the_step(db: AsyncSession, world: World, player: Player, rank: Rank,
                         rank_up: dict | None, prestige_up: dict | None, new_stars) -> None:
    """What a rank-up or a prestige star hands over besides the title: a bell
    token (an extra rush; the rush slice owns tokens and their caps) and, for
    a star with a prize, its earned kit piece. Imported late: both modules
    import this one. Never lets a missing seam stop the renown grant."""
    try:
        from . import rush as rush_svc

        grant = getattr(rush_svc, "grant_bell_token", None)
        if grant is not None:
            # a savepoint, so a failed grant cannot poison the caller's transaction
            async with db.begin_nested():
                if rank_up:
                    await grant(db, world, player, "rank_up", key=f"rank:{rank.id}")
                for n in new_stars:
                    await grant(db, world, player, "rank_up", key=f"prestige:{n}")
    except Exception:  # noqa: BLE001 - a token is a bonus, never a blocker
        pass
    if prestige_up:
        from . import shopkit

        for n in new_stars:
            piece = PRESTIGE_PIECE.get(n)
            if piece:
                got = await shopkit.grant_piece(db, world, player, piece, f"prestige:{n}")
                if got:
                    prestige_up["prize"] = got
