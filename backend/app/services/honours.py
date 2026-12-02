"""The Honours: every achievement the game can give, with what the student has
earned and a hint for the rest.

`GET /honours` lists the whole case, so a merchant can see what is out there
(and what is in reach) instead of meeting an honour only when it lands.
A pure read. The honours themselves are awarded where the play happens
(`fun._award`, the close's sweep); this module only describes them, plus the
two honours nothing used to award (`sweep_extra`, run by the close).

Hints say what to DO, never the answer to a puzzle or a hidden number, and a
trophy's hint stays vague on purpose: it is a rumour from the Docks.
"""
from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import (
    DbTrade,
    FishingCatch,
    License,
    Player,
    PlayerAchievement,
    PlayerCosmetic,
    Streak,
    World,
)
from . import fun as fun_svc
from . import renown as renown_svc

# What to do to earn each honour. A new honour with no entry here still lists,
# with the generic line below.
HINTS: dict[str, str] = {
    "first_trade": "Sell or buy something, in the Market or with a classmate.",
    "traveling_merchant": "Finish a run with the Traveling Merchant.",
    "silver_tongue": "Haggle with the caravan visitor and settle within a whisker of the "
                     "most she would have paid.",
    "master_angler": "Land fifty fish over the term.",
    "harbour_steward": "Let ten fish go back into the harbour.",
    "puzzle_week": "Solve the Tavern ledger seven days in a row.",
    "arbitrage_artist": "Buy a good low and sell the same good at least a fifth higher in "
                        "one day.",
    "survived_drought": "Be holding bread when a price ceiling is on it.",
    "cloth_baron": "Sell forty cloth over the term.",
    "monopolist": "Hold a Crown licence to make a good.",
    # The finale: the lighthouse fund (weeks 5 and 6) and the Market Wars (week 7).
    "lighthouse_patron": "Give your fair share or more to the lighthouse fund, and see it lit.",
    # The Patrons' Wall (services/patron.py).
    "patron": "Endow a street lamp on the Patrons' Wall in the Guild Hall.",
    "first_patron": "Hold the title of First Patron: endow more than any shop in town.",
    "lighthouse_founder": "Be the largest giver to the lighthouse fund when the lamp is lit.",
    "market_wars_champion": "Be in the house that tops the Market Wars at the final bell.",
    "wars_best_rush": "Take the most in a single Shop Rush during the Market Wars.",
    "wars_best_forecaster": "Call the most Call It questions right during the Market Wars.",
    "wars_best_steward": "Let the most fish go back into the harbour during the Market Wars.",
}
GENERIC_HINT = "Keep playing: Pip will point it out when you are close."
TROPHY_HINT = "Whispered about at the Docks. Some fish are worth a second cast."

CLOTH_BARON_UNITS = 40


async def _progress(db: AsyncSession, player: Player, achievement_id: str) -> dict | None:
    """{"have", "need"} for the honours that count something. Cheap reads."""
    from . import docks as docks_svc

    if achievement_id == "master_angler":
        have = await db.scalar(select(func.coalesce(func.sum(FishingCatch.fish_qty), 0)).where(
            FishingCatch.player_id == player.id))
        return {"have": int(have or 0), "need": 50}
    if achievement_id == "harbour_steward":
        have = await docks_svc._released_total(db, player)
        return {"have": int(have or 0), "need": docks_svc.STEWARD_ACHIEVEMENT_AT}
    if achievement_id == "puzzle_week":
        s = await db.scalar(select(Streak).where(Streak.player_id == player.id,
                                                 Streak.kind == "puzzle"))
        return {"have": int(s.best if s else 0), "need": 7}
    if achievement_id == "cloth_baron":
        have = await db.scalar(select(func.coalesce(func.sum(DbTrade.qty), 0)).where(
            DbTrade.seller_player_id == player.id, DbTrade.good_id == "cloth"))
        return {"have": int(have or 0), "need": CLOTH_BARON_UNITS}
    return None


async def view(db: AsyncSession, world: World, player: Player) -> dict:
    """GET /honours. Earned ones carry the day; the rest carry a hint (and, for
    the counting ones, how far along the student is)."""
    rows = (await db.scalars(select(PlayerAchievement).where(
        PlayerAchievement.player_id == player.id))).all()
    earned = {r.achievement_id: r for r in rows}
    owned = {c.cosmetic_id for c in (await db.scalars(select(PlayerCosmetic).where(
        PlayerCosmetic.player_id == player.id))).all()}
    items: list[dict] = []
    for aid, name in fun_svc.ACHIEVEMENTS.items():
        got = earned.get(aid)
        cosmetic = fun_svc.COSMETICS["earned"].get(aid)
        item = {"id": aid, "name": name, "kind": "honour", "earned": got is not None,
                "day": got.world_day if got else None,
                "renown": renown_svc.achievement_renown(aid),
                "hint": None if got else HINTS.get(aid, GENERIC_HINT),
                "reward": ({"id": cosmetic["id"], "name": cosmetic["name"],
                            "owned": cosmetic["id"] in owned} if cosmetic else None)}
        if got is None:
            prog = await _progress(db, player, aid)
            if prog:
                item["progress"] = prog
        items.append(item)
    for _, tname in fun_svc.TROPHIES:
        aid = f"trophy:{tname}"
        got = earned.get(aid)
        items.append({"id": aid, "name": tname, "kind": "trophy", "earned": got is not None,
                      "day": got.world_day if got else None,
                      "renown": renown_svc.achievement_renown(aid),
                      "hint": None if got else TROPHY_HINT, "reward": None,
                      "art": f"fish/{fun_svc.TROPHY_ART[tname]}" if tname in fun_svc.TROPHY_ART
                      else None})
    # An honour awarded by something this module has not heard of still shows.
    known = {i["id"] for i in items}
    for aid, got in sorted(earned.items()):
        if aid not in known:
            items.append({"id": aid, "name": fun_svc.achievement_name(aid),
                          "kind": "trophy" if aid.startswith("trophy:") else "honour",
                          "earned": True, "day": got.world_day,
                          "renown": renown_svc.achievement_renown(aid), "hint": None,
                          "reward": None})
    return {"items": items, "earned": sum(1 for i in items if i["earned"]), "of": len(items)}


# -- the two honours nothing awarded ---------------------------------------------------

async def sweep_extra(db: AsyncSession, world: World, p: Player) -> list[str]:
    """Honours the close awards for one merchant besides its own checks:
    Cloth Baron (forty cloth sold) and By Royal Appointment (a held licence).
    Returns the ids to award (`fun.award` is idempotent)."""
    out: list[str] = []
    cloth = await db.scalar(select(func.coalesce(func.sum(DbTrade.qty), 0)).where(
        DbTrade.world_id == world.id, DbTrade.seller_player_id == p.id,
        DbTrade.good_id == "cloth"))
    if int(cloth or 0) >= CLOTH_BARON_UNITS:
        out.append("cloth_baron")
    held = await db.scalar(select(func.count()).select_from(License).where(
        License.world_id == world.id, License.player_id == p.id, ~License.revoked))
    if held:
        out.append("monopolist")
    return out
