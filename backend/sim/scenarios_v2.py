"""The phase-0 scenarios on the PRODUCTION liquidity mechanism: townsfolk and
caravan flow ladders (app/engine/flow.py), the same planner the server runs.

Same student bots (engine.agents.Producer), same shock scripts, same days as
sim/scenarios.py. Only the NPC side differs: LinearSchedule/NPCTrader (which
v1 production collapsed into 6 chunks a day) becomes FlowCurve/FlowLadder:
constant-elasticity, long-tailed, refilled as time passes, persistent across
the close, with a thin stream of imported finished goods so every book always
has an ask as well as a bid.

Curves are calibrated through the same operating points as the originals:
  raw supply   uniform 18..36, 112/day  ->  Qs(27)=56,  elasticity 2.0
  town demand  uniform 50..110, 88/day  ->  Qd(80)=44,  elasticity 1.5
"""
from __future__ import annotations

from app.engine.agents import Producer
from app.engine.flow import FlowCurve, FlowLadder
from app.engine.orderbook import BUY, SELL
from app.engine.world import SimWorld

from .scenarios import (CEILING_DAY, DROUGHT_DAY, FESTIVAL_END, FESTIVAL_START,
                        Scenario)

RAW_REF, FIN_REF = 27, 80


def raw_supply(q_ref: float = 56) -> FlowCurve:
    return FlowCurve(SELL, ref=RAW_REF, q_ref=q_ref, elasticity=2.0, lo=0.6, hi=3.0)


def town_demand(q_ref: float = 44, elasticity: float = 1.5) -> FlowCurve:
    return FlowCurve(BUY, ref=FIN_REF, q_ref=q_ref, elasticity=elasticity, lo=0.2, hi=2.5)


def imports(q_ref: float = 4) -> FlowCurve:
    """Imported finished goods: dear (from 1.2x the reference) and thin."""
    return FlowCurve(SELL, ref=FIN_REF * 1.4, q_ref=q_ref, elasticity=3.0,
                     lo=1.2 / 1.4, hi=2.2)


def convergence_v2(seed: int = 7) -> Scenario:
    """NPC-only market: demand and supply ladders cross at ref = 72."""
    world = SimWorld(goods=["grain"], seed=seed)
    world.agents.append(FlowLadder("caravans", {
        "grain": FlowCurve(SELL, ref=72, q_ref=120, elasticity=2.0, lo=0.5, hi=2.5)}))
    world.agents.append(FlowLadder("townsfolk", {
        "grain": FlowCurve(BUY, ref=72, q_ref=120, elasticity=1.0, lo=0.2, hi=2.5)}))
    return Scenario("convergence_v2", world, total_days=15, notes={"p_star": 72})


def festival_rush_v2(seed: int = 7, n_students: int = 30, demand_elasticity: float = 1.5,
                     with_imports: bool = True) -> Scenario:
    world = SimWorld(goods=["grain", "wool", "bread", "garments"], seed=seed)
    sell = {"grain": raw_supply(), "wool": raw_supply()}
    caravans = FlowLadder("caravans", sell)
    town = FlowLadder("townsfolk", {
        "bread": town_demand(elasticity=demand_elasticity),
        "garments": town_demand(elasticity=demand_elasticity),
    })
    world.agents.extend([caravans, town])
    if with_imports:
        world.agents.append(FlowLadder("importers", {"bread": imports(), "garments": imports()}))
    for i in range(n_students):
        world.agents.append(Producer(
            agent_id=f"student_{i:02d}", craftable=("bread", "garments"),
            input_good={"bread": "grain", "garments": "wool"},
            unit_costs={"bread": 8, "garments": 8}, capacity=5, retool_days=2,
            current_good="bread" if i % 2 == 0 else "garments"))
    g = town.curves["garments"]

    def begins(w: SimWorld) -> None:
        w.announce("lantern_festival")
        g.price_mult, g.qty_mult = 1.7, 1.7

    def ends(w: SimWorld) -> None:
        g.price_mult, g.qty_mult = 1.0, 1.0

    world.schedule(FESTIVAL_START, begins)
    world.schedule(FESTIVAL_END + 1, ends)
    return Scenario("festival_rush_v2", world, total_days=17,
                    notes={"festival": (FESTIVAL_START, FESTIVAL_END), "watch": "garments"})


def bread_ceiling_v2(seed: int = 7, n_students: int = 16, demand_elasticity: float = 1.5,
                     with_imports: bool = True) -> Scenario:
    world = SimWorld(goods=["grain", "bread"], seed=seed)
    farms = FlowLadder("caravans", {"grain": raw_supply()})
    town = FlowLadder("townsfolk", {"bread": town_demand(elasticity=demand_elasticity)})
    world.agents.extend([farms, town])
    if with_imports:
        world.agents.append(FlowLadder("importers", {"bread": imports()}))
    for i in range(n_students):
        world.agents.append(Producer(
            agent_id=f"baker_{i:02d}", craftable=("bread",), input_good={"bread": "grain"},
            unit_costs={"bread": 8}, capacity=5))
    grain = farms.curves["grain"]
    notes: dict[str, object] = {"drought_day": DROUGHT_DAY, "ceiling_day": CEILING_DAY}

    def drought(w: SimWorld) -> None:
        w.announce("drought")
        grain.qty_mult, grain.price_mult = 0.45, 1.6

    def decree(w: SimWorld) -> None:
        pre = [s.close for s in w.stats_for("bread")[: DROUGHT_DAY - 1] if s.close]
        ceiling = round(sum(pre[-3:]) / len(pre[-3:]))
        w.announce("bread_decree")
        w.impose_price_ceiling("bread", ceiling)
        notes["ceiling_price"] = ceiling

    world.schedule(DROUGHT_DAY, drought)
    world.schedule(CEILING_DAY, decree)
    return Scenario("bread_ceiling_v2", world, total_days=20, notes=notes)


ALL_V2 = {s.__name__: s for s in (convergence_v2, festival_rush_v2, bread_ceiling_v2)}
