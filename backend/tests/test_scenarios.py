"""Phase-0 gate: the spec's promised economic phenomena must emerge in the
headless harness before any UI is built (spec §14 item 15, DECISIONS.md #15).

Each test runs across several seeds — a phenomenon that only appears under one
RNG seed is a coincidence, not an economy.
"""
import statistics

import pytest

from sim.scenarios import (
    CEILING_DAY,
    DROUGHT_DAY,
    FESTIVAL_END,
    FESTIVAL_START,
    bread_ceiling,
    convergence,
    festival_rush,
)

SEEDS = [7, 13, 42]


def closes_between(world, good, first_day, last_day):
    return [
        s.close
        for s in world.stats_for(good)
        if first_day <= s.day <= last_day and s.close is not None
    ]


@pytest.mark.parametrize("seed", SEEDS)
def test_cda_converges_to_competitive_equilibrium(seed):
    """Supply (costs 40..80) and demand (values 60..120) cross at p* = 72."""
    scenario = convergence(seed=seed)
    world = scenario.run()
    settled = closes_between(world, "grain", 5, 15)
    assert settled, "market never traded"
    assert abs(statistics.mean(settled) - 72) <= 10


@pytest.mark.parametrize("seed", SEEDS)
def test_festival_rush_spike_then_glut(seed):
    """Announced demand shock -> shortage & price spike -> supply response ->
    post-festival glut. The Week 2 story arc."""
    scenario = festival_rush(seed=seed)
    world = scenario.run()

    baseline = statistics.mean(closes_between(world, "garments", 4, FESTIVAL_START - 1))
    festival_window = closes_between(world, "garments", FESTIVAL_START, FESTIVAL_END + 1)
    peak = max(festival_window)
    post = closes_between(world, "garments", FESTIVAL_END + 2, 17)

    # Spike: festival prices clear meaningfully above the pre-festival market.
    assert peak >= baseline * 1.4, f"no festival spike: peak {peak} vs baseline {baseline:.0f}"

    # Shortage during the rush: demand goes unfilled at the peak.
    rush_unfilled = max(
        s.unfilled_demand
        for s in world.stats_for("garments")
        if FESTIVAL_START <= s.day <= FESTIVAL_END + 1
    )
    assert rush_unfilled > 0

    # Glut: after the festival the market trades again and prices come back down.
    assert post, "post-festival market never recovered"
    assert min(post) <= peak * 0.6, f"no glut: post min {min(post)} vs peak {peak}"
    post_volume = sum(
        s.volume for s in world.stats_for("garments") if s.day >= FESTIVAL_END + 3
    )
    assert post_volume > 0


@pytest.mark.parametrize("seed", SEEDS)
def test_bread_ceiling_empties_the_shelves(seed):
    """Drought -> price pressure -> ceiling at the old price -> legal trade dries
    up, demand goes unfilled, sellers visibly withdraw. The Week 3 story arc."""
    scenario = bread_ceiling(seed=seed)
    world = scenario.run()
    ceiling = scenario.notes["ceiling_price"]

    pre_stats = [s for s in world.stats_for("bread") if s.day < DROUGHT_DAY]
    post_stats = [s for s in world.stats_for("bread") if s.day > CEILING_DAY]

    # The law holds: nothing trades above the ceiling once imposed.
    assert all(s.high is None or s.high <= ceiling for s in post_stats)

    # Shelves empty: legal volume collapses...
    pre_volume = statistics.mean(s.volume for s in pre_stats[3:])
    post_volume = statistics.mean(s.volume for s in post_stats)
    assert post_volume < pre_volume * 0.3, (
        f"volume did not collapse: {post_volume:.0f} vs pre {pre_volume:.0f}"
    )

    # ...while unmet demand persists (people want bread at the legal price)...
    pre_unfilled = statistics.mean(s.unfilled_demand for s in pre_stats[3:])
    post_unfilled = statistics.mean(s.unfilled_demand for s in post_stats)
    assert post_unfilled > max(pre_unfilled * 3, 20), (
        f"no shortage signal: {post_unfilled:.0f} unfilled vs pre {pre_unfilled:.0f}"
    )

    # ...and sellers are visibly withdrawing (asks rejected by the price control).
    assert sum(s.suppressed_orders for s in post_stats) > 0


@pytest.mark.parametrize("seed", SEEDS)
def test_ceiling_repeal_restores_the_market(seed):
    """The Week 3 resolution beat: repealing the decree brings bread back."""
    scenario = bread_ceiling(seed=seed)
    world = scenario.world
    world.schedule(17, lambda w: w.repeal_price_ceiling("bread"))
    scenario.total_days = 26
    scenario.run()

    post_repeal = [s for s in world.stats_for("bread") if s.day >= 19]
    assert sum(s.volume for s in post_repeal) > 0, "market never recovered after repeal"


# -- ECONOMY V2: the same story beats on the PRODUCTION liquidity mechanism --------
# (townsfolk and caravan flow ladders, app/engine/flow.py: the planner the server
# runs). The v1 scenarios above keep proving the matching engine and the bots;
# these prove the phenomena survive the mechanism that actually ships.

from sim.scenarios_v2 import bread_ceiling_v2, convergence_v2, festival_rush_v2  # noqa: E402


@pytest.mark.parametrize("seed", SEEDS)
def test_v2_flow_ladders_find_the_equilibrium(seed):
    """Townsfolk demand and caravan supply cross at 72 with no student in the
    room: the two ladders trade with each other at the intersection."""
    world = convergence_v2(seed=seed).run()
    settled = closes_between(world, "grain", 5, 15)
    assert len(settled) == 11, "the town must trade every day on its own"
    assert abs(statistics.mean(settled) - 72) <= 8
    assert all(s.volume > 0 for s in world.stats_for("grain"))


@pytest.mark.parametrize("seed", SEEDS)
def test_v2_books_are_always_two_sided_and_never_crossed(seed):
    """Through the whole festival arc (shock on, shock off, students piling in
    and retooling), checked after every tick."""
    scenario = festival_rush_v2(seed=seed)
    world = scenario.world
    step, checked = world.step, []

    def step_and_check() -> None:
        step()
        for good in ("bread", "garments"):
            bid, ask = world.best_bid(good), world.best_ask(good)
            assert bid is not None and ask is not None, f"{good} book went one-sided"
            assert bid < ask, f"{good} rests crossed: {bid} >= {ask} (tick {world.tick})"
        checked.append(world.tick)

    world.step = step_and_check
    scenario.run()
    assert len(checked) == scenario.total_days * world.ticks_per_day


@pytest.mark.parametrize("seed", SEEDS)
def test_v2_festival_rush_spike_then_glut(seed):
    scenario = festival_rush_v2(seed=seed)
    world = scenario.run()
    baseline = statistics.mean(closes_between(world, "garments", 4, FESTIVAL_START - 1))
    peak = max(closes_between(world, "garments", FESTIVAL_START, FESTIVAL_END + 1))
    post = closes_between(world, "garments", FESTIVAL_END + 2, 17)
    assert peak >= baseline * 1.4, f"no festival spike: peak {peak} vs baseline {baseline:.0f}"
    assert post and min(post) <= peak * 0.6, f"no glut: post {post} vs peak {peak}"
    assert sum(s.volume for s in world.stats_for("garments")
               if s.day >= FESTIVAL_END + 3) > 0
    # With a free price the rush is a price spike, not a shortage: in v2 a
    # shortage is only ever recorded when the law pins the price.
    assert all(s.shortage == 0 for s in world.stats_for("garments"))


@pytest.mark.parametrize("seed", SEEDS)
def test_v2_bread_ceiling_empties_the_shelves_and_repeal_refills_them(seed):
    scenario = bread_ceiling_v2(seed=seed)
    world = scenario.world
    world.schedule(17, lambda w: w.repeal_price_ceiling("bread"))
    scenario.total_days = 26
    scenario.run()
    ceiling = scenario.notes["ceiling_price"]
    stats = world.stats_for("bread")
    pre = [s for s in stats if 4 <= s.day < DROUGHT_DAY]
    decree = [s for s in stats if CEILING_DAY < s.day < 17]
    after = [s for s in stats if s.day >= 19]

    assert all(s.high is None or s.high <= ceiling for s in decree), "the law holds"
    pre_volume = statistics.mean(s.volume for s in pre)
    assert statistics.mean(s.volume for s in decree) < pre_volume * 0.3, "shelves empty"
    assert all(s.shortage == 0 for s in pre), "no shortage while the price is free"
    assert statistics.mean(s.shortage for s in decree) > 20, \
        "townsfolk queue at the legal price and go home empty-handed"
    assert sum(s.suppressed_orders for s in decree) > 0, "sellers visibly withdraw"
    assert statistics.mean(s.volume for s in after) > pre_volume * 0.3, "bread is back"
    assert all(s.shortage == 0 for s in after)
    assert statistics.mean(s.close for s in after) > ceiling, \
        "and it costs what a drought loaf costs"
