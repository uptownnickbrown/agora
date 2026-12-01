"""What an hour in the fields will really bring in, said before the player commits.

`production.gather` multiplies the base yield by the merchant's aptitude and by
the day's weather (`market_rules["yields"]`, set by the instructor's drought).
The client used to quote a fixed "3 per effort", which is a lie on a drought
day. These read-only helpers give the true figure per good, with the weather
named, so the gather screen can show it before any effort is spent. Pure reads:
nothing here writes, and the numbers are the ones `gather` will use.
"""
from __future__ import annotations

from .. import template as T
from ..models import Player, World
from .production import gather_yield_mult

PREVIEW_EFFORTS = (1, 5, 10)


def _until(world: World, good_id: str) -> int | None:
    y = ((world.market_rules or {}).get("yields") or {}).get(good_id)
    try:
        return int(y["until"]) if y and y.get("until") is not None else None
    except (KeyError, TypeError, ValueError):
        return None


def per_effort(world: World, player: Player, good_id: str) -> float:
    """Units one point of effort gathers today for this merchant: base yield x
    aptitude x the day's weather. Exactly what `production.gather` uses."""
    apt = T.BALANCE["aptitude_multiplier"] if player.aptitude_good == good_id else 1
    return T.BALANCE["gather_yield_per_effort"] * apt * gather_yield_mult(world, good_id)


def good_yield(world: World, player: Player, good_id: str) -> dict:
    """The truth about one good's yield today."""
    weather = float(gather_yield_mult(world, good_id))
    per = per_effort(world, player, good_id)
    name = T.GOODS[good_id].name.lower()
    note = None
    if weather < 1:
        pct = round(100 * weather)
        until = _until(world, good_id)
        note = (f"The drought has {name} coming in at {pct}% of the usual."
                if weather > 0 else f"The drought has stopped {name} growing altogether.")
        if until is not None:
            note += f" It lasts through day {until - 1}." if until - 1 > world.world_day \
                else " It lifts at tonight's close."
    elif weather > 1:
        note = f"A bumper season: {name} is coming in at {round(100 * weather)}% of the usual."
    whole = int(per)
    chance = T.BALANCE["gather_bumper_chance_bp"] / 10_000
    mult = T.BALANCE["gather_bumper_mult"]
    return {
        "good_id": good_id, "name": T.GOODS[good_id].name,
        "per_effort": round(per, 2),           # what one effort brings in on average
        "weather": round(weather, 2),          # 1.0 on an ordinary day
        "aptitude": player.aptitude_good == good_id,
        "note": note,
        "until_day": _until(world, good_id) if weather != 1 else None,
        "for_effort": {str(n): {
            "plain": round(n * per),                       # the plain gather, to the unit
            "rolled_at_least": n * whole,                  # the swung scythe: never fewer
            "rolled_at_most": n * (whole + (1 if per - whole else 0)) * mult,
            "rolled_typical": round(n * per * (1 + chance * (mult - 1)))}
            for n in PREVIEW_EFFORTS},
    }


def preview(world: World, player: Player) -> dict:
    """GET /gather/preview: every gatherable good open this week."""
    goods = [good_yield(world, player, g.id) for g in T.GOODS.values()
             if g.gatherable and g.unlock_week <= world.current_week]
    return {"day": world.world_day, "effort": int(player.effort or 0), "goods": goods,
            "weather": [g["note"] for g in goods if g["note"]]}
