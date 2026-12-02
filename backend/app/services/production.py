"""Effort economy: gathering, hand-crafting, facilities, hiring, scrubbers.

Facilities embody fixed vs variable cost (Week 4): build cost is the fixed
cost, inputs+upkeep+wages the variable; worker output has diminishing marginal
returns baked into the curve (spec §6 wk4).
"""
from __future__ import annotations

import random

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import EconEvent, Facility, Player, World
from .common import GameError, adjust_coins, adjust_goods, emit, get_inventory, spend_effort
from .worlds import seed_root

# Event kinds other modules key on (errands, the dawn report).
MEAL_EVENT_KIND = "meal"
IDLE_EVENT_KIND = "facility_idle"


class GatherResult(int):
    """The units gathered. Still an int (every caller that did arithmetic on
    the old return value keeps working) that also carries the per-effort
    breakdown: `rolls[i]` is what the i-th unit of effort brought in, and
    `bumpers` how many of them were bumper crops."""

    rolls: list[int]
    bumpers: int
    subsidy: int = 0      # coppers the Crown paid for these units (0 without a subsidy)

    def __new__(cls, qty: int, rolls: list[int], bumpers: int = 0):
        obj = int.__new__(cls, qty)
        obj.rolls = rolls
        obj.bumpers = bumpers
        return obj


def pay_production_subsidy(world: World, player: Player, good_id: str, qty: int) -> int:
    """The Crown's per-unit subsidy, paid ONCE, to whoever makes the unit:
    here (gathering, hand-crafting, a facility's daily run) and nowhere else.
    Paying it on sales let two students pass the same goods back and forth,
    or one student round-trip with the town, and collect it every time; a
    unit can only be made once, and making costs effort, inputs or upkeep.
    Returns the coppers paid (0 when the good carries no subsidy)."""
    if qty <= 0 or player.is_npc:
        return 0
    per_unit = ((world.market_rules or {}).get("subsidies") or {}).get(good_id, 0) or 0
    try:
        per_unit = max(0, int(per_unit))
    except (TypeError, ValueError):
        return 0
    paid = per_unit * qty
    if paid:
        adjust_coins(player, paid)
    return paid


def gather_yield_mult(world: World, good_id: str) -> float:
    """Today's weather for one gatherable good (a drought is a supply shock
    for everyone, the class included). 1.0 on an ordinary day."""
    y = ((world.market_rules or {}).get("yields") or {}).get(good_id)
    try:
        return max(0.0, float(y["mult"])) if y else 1.0
    except (KeyError, TypeError, ValueError):
        return 1.0


async def gathers_today(db: AsyncSession, world: World, player: Player) -> int:
    """How many times this merchant has gathered today (the roll's counter)."""
    return await db.scalar(
        select(func.count()).select_from(EconEvent).where(
            EconEvent.world_id == world.id, EconEvent.world_day == world.world_day,
            EconEvent.actor_player_id == player.id,
            EconEvent.kind == "gathered")) or 0


def _gather_seed(world: World, player: Player, good_id: str, n_today: int) -> str:
    """The seed for one rolled gather. Rooted in the world's server-side secret
    (worlds.seed_root), so the rolls cannot be worked out from /state, and
    keyed on a per-merchant, per-day COUNTER of gathers, never on effort or
    stock: a student can put those back (eat a meal, move goods onto a shelf)
    and would replay or search for a bumper roll. The counter only moves
    forward, and the acting player's row is locked for the whole request."""
    return (f"gather:{seed_root(world)}:{player.merchant_name}:{good_id}:"
            f"{world.world_day}:{n_today}")


async def gather(db: AsyncSession, world: World, player: Player, good_id: str,
                 effort: int, roll: bool = False) -> GatherResult:
    """Spend effort gathering. Plain (`roll=False`): exactly yield x aptitude
    per effort, as always. Rolled: each unit of effort is its own seeded draw
    with a small bumper-crop chance, returned as `.rolls` so the client can
    perform every swing of the scythe. The outcome is decided here; expected
    yield is about 8% above the plain path."""
    good = T.GOODS.get(good_id)
    if good is None or not good.gatherable:
        raise GameError(f"{good_id} cannot be gathered")
    if good.unlock_week > world.current_week:
        raise GameError(f"{good_id} is not yet available")
    if effort <= 0:
        raise GameError("effort must be positive")
    spend_effort(player, effort)
    mult = T.BALANCE["aptitude_multiplier"] if player.aptitude_good == good_id else 1
    per_effort = T.BALANCE["gather_yield_per_effort"] * mult * gather_yield_mult(world, good_id)
    bumpers = 0
    if roll:
        rng = random.Random(_gather_seed(world, player, good_id,
                                         await gathers_today(db, world, player)))
        chance = T.BALANCE["gather_bumper_chance_bp"] / 10_000
        whole, frac = int(per_effort), per_effort - int(per_effort)
        rolls = []
        for _ in range(effort):
            units = whole + (1 if frac and rng.random() < frac else 0)
            if rng.random() < chance:
                units *= T.BALANCE["gather_bumper_mult"]
                bumpers += 1
            rolls.append(units)
        qty = sum(rolls)
    else:
        qty = round(effort * per_effort)
        base, extra = divmod(qty, effort)
        rolls = [base + (1 if i < extra else 0) for i in range(effort)]
    await adjust_goods(db, world.id, player, good_id, qty)
    subsidy = pay_production_subsidy(world, player, good_id, qty)
    player.last_active_day = world.world_day
    payload = {"good": good_id, "qty": qty, "effort": effort}
    if bumpers:
        payload["bumpers"] = bumpers
    if subsidy:
        payload["subsidy"] = subsidy
    await emit(db, world, "gathered", payload, actor=player.id)
    result = GatherResult(qty, rolls, bumpers)
    result.subsidy = subsidy
    return result


# -- meals ------------------------------------------------------------------------

async def meals_today(db: AsyncSession, world: World, player: Player) -> int:
    return await db.scalar(
        select(func.count()).select_from(EconEvent).where(
            EconEvent.world_id == world.id, EconEvent.world_day == world.world_day,
            EconEvent.actor_player_id == player.id,
            EconEvent.kind == MEAL_EVENT_KIND)) or 0


async def meal_status(db: AsyncSession, world: World, player: Player) -> dict:
    eaten = await meals_today(db, world, player)
    per_day = T.BALANCE["meals_per_day"]
    # A plain read: `get_inventory` would insert a zero row, and a GET never writes.
    from ..models import Inventory

    have = dict((await db.execute(
        select(Inventory.good_id, Inventory.qty).where(
            Inventory.world_id == world.id, Inventory.player_id == player.id,
            Inventory.good_id.in_(T.MEAL_GOODS)))).all())
    held = {g: int(have.get(g) or 0) for g in T.MEAL_GOODS}
    return {"meals_today": eaten, "meals_left": max(0, per_day - eaten),
            "meals_per_day": per_day, "effort_per_meal": T.BALANCE["meal_effort"],
            "effort": player.effort, "effort_cap": T.BALANCE["effort_cap"],
            "goods": list(T.MEAL_GOODS), "held": held}


async def eat_meal(db: AsyncSession, world: World, player: Player, good_id: str) -> dict:
    """Eat one loaf or one fish: +5 effort (clamped to the cap), twice a world
    day. Food is the one thing every merchant needs every day, which is what
    makes bread and fish substitutes and a bread shortage personal."""
    if good_id not in T.MEAL_GOODS:
        raise GameError("only bread or fish makes a meal")
    cap, gain, per_day = (T.BALANCE["effort_cap"], T.BALANCE["meal_effort"],
                          T.BALANCE["meals_per_day"])
    eaten = await meals_today(db, world, player)
    if eaten >= per_day:
        raise GameError(f"you have had your {per_day} meals today; "
                        f"the next sitting is tomorrow")
    if player.effort >= cap:
        raise GameError("you are already full of beans; spend some effort first")
    await adjust_goods(db, world.id, player, good_id, -1)
    before = player.effort
    player.effort = min(cap, before + gain)
    player.last_active_day = world.world_day
    gained = player.effort - before
    await emit(db, world, MEAL_EVENT_KIND, {"good": good_id, "effort": gained},
               actor=player.id)
    return {"good_id": good_id, "effort_gained": gained, "effort": player.effort,
            "meals_today": eaten + 1, "meals_left": per_day - eaten - 1}


async def craft(db: AsyncSession, world: World, player: Player, output: str, runs: int = 1) -> int:
    recipe = T.RECIPES.get(output)
    if recipe is None:
        raise GameError(f"no recipe for {output}")
    if recipe.unlock_week > world.current_week:
        raise GameError(f"{output} crafting unlocks in week {recipe.unlock_week}")
    if T.GOODS[output].license_required:
        from .licenses import player_has_license

        if not await player_has_license(db, world, player.id, output):
            raise GameError(f"crafting {output} requires a Crown license")
    if runs <= 0 or runs > 100:
        raise GameError("runs out of range")
    spend_effort(player, recipe.effort * runs)
    for good_id, need in recipe.inputs.items():
        await adjust_goods(db, world.id, player, good_id, -need * runs)
    out_qty = recipe.out_qty * runs
    await adjust_goods(db, world.id, player, output, out_qty)
    subsidy = pay_production_subsidy(world, player, output, out_qty)
    player.last_active_day = world.world_day
    payload = {"good": output, "qty": out_qty}
    if subsidy:
        payload["subsidy"] = subsidy
    await emit(db, world, "crafted", payload, actor=player.id)
    return out_qty


async def build_facility(db: AsyncSession, world: World, player: Player, kind: str) -> Facility:
    fdef = T.FACILITIES.get(kind)
    if fdef is None:
        raise GameError(f"unknown facility {kind}")
    if fdef.unlock_week > world.current_week:
        raise GameError(f"{fdef.name} unlocks in week {fdef.unlock_week}")
    if T.GOODS[fdef.output].license_required:
        from .licenses import player_has_license

        if not await player_has_license(db, world, player.id, fdef.output):
            raise GameError(f"building a {fdef.name} requires a Crown license")
    cost = fdef.build_cost[0]
    adjust_coins(player, -cost)
    fac = Facility(world_id=world.id, player_id=player.id, kind=kind, tier=1)
    db.add(fac)
    await db.flush()
    await emit(db, world, "facility_built", {"kind": kind, "cost": cost}, actor=player.id)
    return fac


async def upgrade_facility(db: AsyncSession, world: World, player: Player, facility_id) -> Facility:
    fac = await db.get(Facility, facility_id)
    if fac is None or fac.player_id != player.id or fac.world_id != world.id:
        raise GameError("facility not found")
    fdef = T.FACILITIES[fac.kind]
    if fac.tier >= fdef.max_tier:
        raise GameError("already at max tier")
    if fac.tier + 1 >= 2 and world.current_week < 4:
        raise GameError("higher tiers unlock in week 4")
    cost = fdef.build_cost[fac.tier]  # next tier's cost
    adjust_coins(player, -cost)
    fac.tier += 1
    await emit(db, world, "facility_upgraded", {"kind": fac.kind, "tier": fac.tier,
                                                "cost": cost}, actor=player.id)
    return fac


async def hire_workers(db: AsyncSession, world: World, player: Player, facility_id, workers: int) -> Facility:
    if world.current_week < 4:
        raise GameError("hiring unlocks in week 4")
    fac = await db.get(Facility, facility_id)
    if fac is None or fac.player_id != player.id or fac.world_id != world.id:
        raise GameError("facility not found")
    if workers < 0 or workers > 12:
        raise GameError("0-12 workers")
    fac.workers = workers
    await emit(db, world, "workers_set", {"kind": fac.kind, "workers": workers}, actor=player.id)
    return fac


async def buy_scrubber(db: AsyncSession, world: World, player: Player, facility_id) -> Facility:
    if world.current_week < 6:
        raise GameError("scrubbers arrive in week 6")
    fac = await db.get(Facility, facility_id)
    if fac is None or fac.player_id != player.id or fac.world_id != world.id:
        raise GameError("facility not found")
    if fac.scrubber:
        raise GameError("already fitted")
    adjust_coins(player, -T.BALANCE["scrubber_cost"])
    fac.scrubber = True
    await emit(db, world, "scrubber_fitted", {"kind": fac.kind}, actor=player.id)
    return fac


def facility_output(fac: Facility, fdef: T.FacilityDef, smog: int) -> int:
    """Daily output: tier base + diminishing worker bonus, degraded by smog."""
    base = fdef.output_per_day[fac.tier - 1]
    if fac.workers > 0:
        base += round(base * 0.5 * (fac.workers ** T.BALANCE["worker_output_exponent"]) / 2)
    threshold = T.BALANCE["smog_efficiency_threshold"]
    if smog > threshold:
        over = min(1.0, (smog - threshold) / threshold)
        eff = 1.0 - over * (1.0 - T.BALANCE["smog_efficiency_floor"])
        base = round(base * eff)
    return base


def chain_depth(good_id: str, _seen: tuple = ()) -> int:
    """0 for a good no recipe makes, else one more than its deepest input."""
    recipe = T.RECIPES.get(good_id)
    if recipe is None or good_id in _seen:
        return 0
    return 1 + max((chain_depth(g, _seen + (good_id,)) for g in recipe.inputs), default=0)


def _built_key(fac: Facility) -> tuple:
    made = getattr(fac, "created_at", None)
    return (made.isoformat() if made is not None else "", str(fac.id))


# -- the end of term (stage 5) --------------------------------------------------------------
# Testers found that from day 39 almost nothing pays back before the bell, so a
# builder had nothing worth building in the last fortnight. Two things answer
# that: every works now says what it returns in the nights that are left, and
# at the final bell each works pays its owner a scrap value, so a late works
# is a smaller bet and never a dead loss.

TERM_LAST_DAY = T.DAYS_PER_WEEK * 7 - 1          # world_day of the term's last close
SCRAP_PCT = 30                                    # of what the works' tiers cost


def nights_left(world: World) -> int:
    """Closes left in the term, tonight's included (0 once the term is over)."""
    return max(0, TERM_LAST_DAY - int(world.world_day) + 1)


def net_a_night(kind: str, tier: int) -> int:
    """What a works of this tier clears a night at ANCHOR prices, crew aside:
    its output, less the inputs it eats, less upkeep. The figure the build
    costs were set against (BALANCE.md 3.4)."""
    fdef = T.FACILITIES[kind]
    t = max(1, min(int(tier), fdef.max_tier)) - 1
    units = int(fdef.output_per_day[t])
    recipe = T.RECIPES.get(fdef.output)
    inputs = sum(T.GOODS[g].anchor * n for g, n in recipe.inputs.items()) if recipe else 0
    return units * (T.GOODS[fdef.output].anchor - inputs) - int(fdef.upkeep[t])


def scrap_value(kind: str, tier: int, scrubber: bool = False) -> int:
    from .stats import works_cost     # late: stats imports half the town

    return works_cost(kind, tier, scrubber) * SCRAP_PCT // 100


def works_term(world: World, kind: str, tier: int) -> dict:
    """What buying THIS tier today returns before the term ends, at anchor
    prices: {"nights_left", "cost", "net_a_night", "returns", "scrap",
    "pays_back", "line"}. `returns` counts the nights left after tonight's
    build (a works runs from the close of the day it is built) plus the scrap
    this tier adds at the final bell."""
    fdef = T.FACILITIES[kind]
    t = max(1, min(int(tier), fdef.max_tier))
    cost = int(fdef.build_cost[t - 1])
    nights = nights_left(world)
    gain = net_a_night(kind, t) - (net_a_night(kind, t - 1) if t > 1 else 0)
    scrap = cost * SCRAP_PCT // 100
    returns = max(0, gain) * nights + scrap
    word = "night" if nights == 1 else "nights"
    line = (f"{nights} {word} left: about {returns:,} back on {cost:,}, "
            f"{scrap:,} of it scrap at the final bell.")
    return {"nights_left": nights, "cost": cost, "net_a_night": gain, "returns": returns,
            "scrap": scrap, "pays_back": returns >= cost, "line": line}


def term_view(world: World) -> dict:
    """`world.term` for /state: the nights left and, for every works and
    tier, what building it today returns before the bell."""
    week = int(world.current_week or 1)
    works = {kind: [works_term(world, kind, t + 1) for t in range(fdef.max_tier)]
             for kind, fdef in T.FACILITIES.items() if fdef.unlock_week <= week}
    return {"last_day": TERM_LAST_DAY, "nights_left": nights_left(world),
            "scrap_pct": SCRAP_PCT, "works": works}


async def scrap_works(db: AsyncSession, world: World) -> dict:
    """The final bell: every merchant's works pay their scrap value, once, at
    the close of the term's last day. Through the ledger helper, one
    `works_scrapped` event per works. Call with the human rows held (the
    close does)."""
    if int(world.world_day) != TERM_LAST_DAY:
        return {"paid": 0, "works": 0}
    paid = n = 0
    rows = list((await db.scalars(select(Facility).where(Facility.world_id == world.id))).all())
    rows.sort(key=lambda f: (str(f.player_id), _built_key(f)))
    for fac in rows:
        player = await db.get(Player, fac.player_id)
        if player is None or player.is_npc:
            continue
        coins = scrap_value(fac.kind, fac.tier, bool(fac.scrubber))
        if coins <= 0:
            continue
        adjust_coins(player, coins)
        paid += coins
        n += 1
        await emit(db, world, "works_scrapped",
                   {"kind": fac.kind, "facility": str(fac.id), "tier": int(fac.tier),
                    "coins": coins, "pct": SCRAP_PCT}, actor=player.id)
    return {"paid": paid, "works": n}


async def run_daily_production(db: AsyncSession, world: World) -> dict:
    """Daily close: every active facility produces; upkeep + wages charged;
    smog emitted. Owners are read under the close's locks (close.enter_close
    locked and re-read every human player), so upkeep, wages and the smog
    levy come off committed balances. A facility idles for the day (no upkeep, no wages, nothing
    consumed) when its inputs are missing or its owner cannot cover the
    running cost: the shut-down decision of spec §6 wk4. Either way an event
    says why, so the dawn report can."""
    facilities = list((
        await db.scalars(
            select(Facility).where(Facility.world_id == world.id, Facility.active)
        )
    ).all())
    # Stage 5: in CHAIN ORDER, by construction. Raw works first, then what is
    # made from them, ties in build order, so a mine's ore reaches the smelter
    # the same night whatever order the database returns the rows in (on
    # Postgres an UPDATE moves a row, so the unordered select could flip from
    # one night to the next). The Workshop forecasts exactly this order.
    facilities.sort(key=lambda f: (chain_depth(T.FACILITIES[f.kind].output),
                                   str(f.player_id), _built_key(f)))
    total_emissions = 0
    produced: dict[str, int] = {}
    idle = 0
    for fac in facilities:
        fdef = T.FACILITIES[fac.kind]
        player = await db.get(Player, fac.player_id)
        planned = facility_output(fac, fdef, world.smog)
        recipe = T.RECIPES.get(fdef.output)
        if recipe is None:
            # fields and digs feel the weather too
            planned = round(planned * gather_yield_mult(world, fdef.output))
        out_qty = planned
        missing = None
        if recipe is not None:
            for good_id, need in recipe.inputs.items():
                inv = await get_inventory(db, world.id, player.id, good_id)
                if inv.qty // need < out_qty:
                    out_qty = inv.qty // need   # produce what the inputs allow
                    missing = good_id
        if out_qty <= 0:
            idle += 1
            await emit(db, world, IDLE_EVENT_KIND,
                       {"kind": fac.kind, "facility": str(fac.id), "reason": "no_inputs",
                        "missing": missing, "planned": planned}, actor=player.id)
            continue  # shut down for the day: no upkeep, no wages, no output
        upkeep = fdef.upkeep[fac.tier - 1]
        wages = fac.workers * T.BALANCE["worker_wage_per_day"]
        cost = upkeep + wages
        if player.coins < cost and not player.is_npc:
            # Checked BEFORE the inputs are touched (v1 consumed them first
            # and then idled: the goods simply vanished).
            idle += 1
            await emit(db, world, IDLE_EVENT_KIND,
                       {"kind": fac.kind, "facility": str(fac.id), "reason": "no_coins",
                        "need": cost, "have": player.coins, "planned": planned},
                       actor=player.id)
            continue
        if recipe is not None:
            for good_id, need in recipe.inputs.items():
                await adjust_goods(db, world.id, player, good_id, -need * out_qty)
        adjust_coins(player, -cost)
        await adjust_goods(db, world.id, player, fdef.output, out_qty)
        subsidy = pay_production_subsidy(world, player, fdef.output, out_qty)
        produced[fdef.output] = produced.get(fdef.output, 0) + out_qty
        emissions = fdef.smog_per_unit * out_qty
        if fac.scrubber:
            emissions = round(emissions * T.BALANCE["scrubber_emission_mult"])
        total_emissions += emissions
        smog_tax = (world.market_rules or {}).get("smog_tax_per_unit", 0)
        smog_paid = 0
        if smog_tax and emissions:
            smog_paid = min(player.coins, smog_tax * emissions)
            adjust_coins(player, -smog_paid)
        payload = {"kind": fac.kind, "facility": str(fac.id), "good": fdef.output,
                   "qty": out_qty, "upkeep": upkeep, "wages": wages,
                   "emissions": emissions, "planned": planned}
        if smog_paid:
            payload["smog_tax"] = smog_paid
        if subsidy:
            payload["subsidy"] = subsidy
        if out_qty < planned and missing:
            payload["short_of"] = missing     # ran below capacity for want of this
        await emit(db, world, "production", payload, actor=player.id)
    if world.current_week >= 6:
        world.smog = max(0, world.smog + total_emissions - T.BALANCE["smog_decay_per_day"])
    return {"produced": produced, "emissions": total_emissions, "idle": idle}


async def regen_effort(db: AsyncSession, world: World) -> None:
    players = (
        await db.scalars(select(Player).where(Player.world_id == world.id, ~Player.is_npc))
    ).all()
    for p in players:
        p.effort = min(T.BALANCE["effort_cap"], p.effort + T.BALANCE["effort_per_day"])
