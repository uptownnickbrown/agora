"""The game definition, served: goods, recipes, works and the balance constants
the UI needs, so the frontend never hardcodes a mirror of template.py again.

Mounted by api/market.py (this slice does not own main.py's router list).
"""
from __future__ import annotations

from fastapi import APIRouter

from .. import template as T
from ..deps import CurrentUser, WorldDep
from ..services.production import facility_output
from ..services.worlds import APTITUDE_GOODS

router = APIRouter(tags=["catalog"])

# Week gates that live in services/production.py rather than in a definition.
UPGRADE_UNLOCK_WEEK = 4
HIRE_UNLOCK_WEEK = 4
SCRUBBER_UNLOCK_WEEK = 6
MAX_WORKERS = 12

_BALANCE_KEYS = (
    "starting_coins", "effort_per_day", "effort_cap", "gather_yield_per_effort",
    "aptitude_multiplier", "order_max_ttl_days", "worker_wage_per_day",
    "scrubber_cost", "scrubber_emission_mult", "smog_efficiency_threshold",
    "smog_efficiency_floor", "fishing_effort_cost", "fresh_start_coins",
    "starting_endowment_qty", "meal_effort", "meals_per_day",
    "gather_bumper_chance_bp", "gather_bumper_mult", "pulse_min_seconds",
)


class _Works:
    """A stand-in facility row for computing output tables."""

    def __init__(self, tier: int, workers: int):
        self.tier, self.workers = tier, workers


def build_catalog(week: int) -> dict:
    goods = [
        {"id": g.id, "name": g.name, "tier": g.tier, "unlock_week": g.unlock_week,
         "unlocked": g.unlock_week <= week, "anchor": g.anchor,
         "gatherable": g.gatherable, "license_required": g.license_required,
         "meal": g.id in T.MEAL_GOODS}
        for g in T.GOODS.values()
    ]
    recipes = [
        {"output": r.output, "inputs": dict(r.inputs), "effort": r.effort,
         "out_qty": r.out_qty, "unlock_week": r.unlock_week,
         "unlocked": r.unlock_week <= week,
         "license_required": T.GOODS[r.output].license_required}
        for r in T.RECIPES.values()
    ]
    facilities = []
    for f in T.FACILITIES.values():
        recipe = T.RECIPES.get(f.output)
        facilities.append({
            "id": f.id, "name": f.name, "output": f.output,
            "unlock_week": f.unlock_week, "unlocked": f.unlock_week <= week,
            "max_tier": f.max_tier, "smog_per_unit": f.smog_per_unit,
            "license_required": T.GOODS[f.output].license_required,
            # what one unit of output consumes at the close (empty for fields)
            "inputs": dict(recipe.inputs) if recipe else {},
            "tiers": [
                {"tier": t + 1, "build_cost": f.build_cost[t],
                 "output_per_day": f.output_per_day[t], "upkeep": f.upkeep[t],
                 # daily output with 0..MAX_WORKERS hired hands (diminishing returns)
                 "output_by_workers": [facility_output(_Works(t + 1, w), f, 0)
                                       for w in range(MAX_WORKERS + 1)]}
                for t in range(f.max_tier)
            ],
        })
    balance = {k: T.BALANCE[k] for k in _BALANCE_KEYS}
    balance.update(
        meal_goods=list(T.MEAL_GOODS), max_workers=MAX_WORKERS,
        upgrade_unlock_week=UPGRADE_UNLOCK_WEEK, hire_unlock_week=HIRE_UNLOCK_WEEK,
        scrubber_unlock_week=SCRUBBER_UNLOCK_WEEK, days_per_week=T.DAYS_PER_WEEK,
    )
    return {
        "template": T.TEMPLATE_VERSION, "week": week,
        "goods": goods, "recipes": recipes, "facilities": facilities,
        "balance": balance, "aptitude_goods": list(APTITUDE_GOODS),
        "faces": {p.id: {"name": p.name, "kind": p.kind, "portrait": p.portrait}
                  for p in T.FOLK.values()},
    }


@router.get("/worlds/{world_id}/catalog")
async def catalog(world: WorldDep, user: CurrentUser):
    """Pure read. `unlocked` flags are for this world's current week."""
    return {**build_catalog(world.current_week), "day": world.world_day}
