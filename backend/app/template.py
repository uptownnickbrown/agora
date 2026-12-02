"""The "Agora Standard 7-Week" world template (spec §11).

All definition data lives here in code, versioned with the app. Worlds reference
these by string id. One canonical template in v1 — resist configuration sprawl.
"""
from __future__ import annotations

from dataclasses import dataclass

TEMPLATE_VERSION = "agora-standard-7wk/2"

DAYS_PER_WEEK = 7


@dataclass(frozen=True)
class Good:
    id: str
    name: str
    tier: str          # raw | processed | finished
    unlock_week: int
    anchor: int        # balance anchor price (coppers) for NPC schedules
    gatherable: bool = False
    license_required: bool = False


# ECONOMY V2 anchors. The anchor is the price a good TYPICALLY clears at with a
# class playing (the townsfolk demand curve is centred on it), so everything
# that prices off the anchor (haggling, net worth, shop references) agrees
# with the market. The ladder is built so every step up the chain pays more
# per effort than the step below it for a specialist (see docs in
# sim/classroom.py and ECON.md):
#   aptitude gathering   3 units/effort x 8      = 24 /effort
#   flour  (2 grain + 2 effort)       70 / 2.67   = 26 /effort
#   bread  (1 flour + 2 effort)      150 / 4.67   = 32 /effort
# v1 anchored raw goods at 30, which made gathering worth 90 an effort and
# hand-crafting worth 5: nobody rational ever climbed the chain.
GOODS: dict[str, Good] = {
    g.id: g
    for g in [
        Good("grain", "Grain", "raw", 1, 8, gatherable=True),
        Good("wood", "Wood", "raw", 1, 7, gatherable=True),
        Good("wool", "Wool", "raw", 1, 8, gatherable=True),
        Good("fish", "Fish", "raw", 1, 45),  # from the Docks, not gathering
        Good("ore", "Ore", "raw", 4, 24, gatherable=True),     # nobody has aptitude
        Good("herbs", "Herbs", "raw", 3, 22, gatherable=True),  # nobody has aptitude
        # First-step goods trade (and hand-craft) from week 1: "gather or
        # craft?" is the week-1 opportunity-cost question, and anyone may work
        # any raw good, so buying a classmate's specialty beats gathering it.
        Good("flour", "Flour", "processed", 1, 70),
        Good("lumber", "Lumber", "processed", 1, 60),
        Good("cloth", "Cloth", "processed", 1, 70),
        Good("medicine", "Medicine", "processed", 3, 150),
        Good("iron", "Iron", "processed", 4, 110),
        Good("bread", "Bread", "finished", 2, 150),
        Good("garments", "Garments", "finished", 2, 160),
        Good("tapestries", "Tapestries", "finished", 3, 260),
        Good("tools", "Tools", "finished", 4, 270),
        Good("glowdye", "Glowdye", "finished", 5, 400, license_required=True),
    ]
}


@dataclass(frozen=True)
class Recipe:
    output: str
    inputs: dict[str, int]
    effort: int          # hand-craft effort cost per run
    out_qty: int = 1
    unlock_week: int = 2


RECIPES: dict[str, Recipe] = {
    r.output: r
    for r in [
        # Week 1: the first step of each chain (hand-craft only).
        Recipe("flour", {"grain": 2}, effort=2, unlock_week=1),
        Recipe("lumber", {"wood": 2}, effort=2, unlock_week=1),
        Recipe("cloth", {"wool": 2}, effort=2, unlock_week=1),
        # Week 2: finishing. One processed good in, one finished good out, so
        # the value a finisher adds (about 80 coppers for 2 effort) is the
        # best pay in the chain rather than v1's 5 coppers an effort.
        Recipe("bread", {"flour": 1}, effort=2),
        Recipe("garments", {"cloth": 1}, effort=2),
        Recipe("medicine", {"herbs": 2}, effort=3, unlock_week=3),
        Recipe("tapestries", {"cloth": 2}, effort=3, unlock_week=3),
        Recipe("iron", {"ore": 2}, effort=2, unlock_week=4),
        Recipe("tools", {"iron": 1, "lumber": 1}, effort=3, unlock_week=4),
        Recipe("glowdye", {"herbs": 2, "ore": 1}, effort=4, unlock_week=5),
    ]
}


@dataclass(frozen=True)
class FacilityDef:
    id: str
    name: str
    output: str
    unlock_week: int
    # per tier (index 0 = tier 1): build/upgrade cost, daily output, daily upkeep
    build_cost: tuple[int, ...] = (400, 1000, 1900)
    output_per_day: tuple[int, ...] = (4, 10, 18)
    upkeep: tuple[int, ...] = (4, 14, 32)
    max_tier: int = 3
    smog_per_unit: int = 1  # emissions per output unit (Week 6)


# Cost classes (balance v3). A works automates the effort of its recipe: a
# tier-1 mill is 8 effort a day of milling you no longer do by hand. Upkeep is
# sized at roughly a third of the value a works adds at anchor prices, so a
# price slump can push a works below its running cost (the week-4 shut-down
# decision is real).
#
# BUILD COSTS are set from the measured income curve (sim/income.py: about 350
# coppers a day in week 1, 600-650 from week 2). Economy v2 priced a works at
# a day or two of its own profit, so everybody owned everything by week 3 and
# the purse had nowhere to go. Now each tier is a real decision with an honest
# payback AT ANCHOR PRICES (a flooded market pays back slower, which is the
# lesson): tier 1 in about 6 days, the step to tier 2 in about 10, the step to
# tier 3 in about 14, so tier 3 bought in week 5 only just earns its keep by
# the end of term.
#   class      build (tier 1 / 2 / 3)   net a day at anchor    payback (days)
#   field       450 / 1100 / 2100        84 / 204 / 352        5.4 /  9.2 / 14.2
#   dig         400 / 1000 / 1900        76 / 184 / 316        5.3 /  9.3 / 14.4
#   processor   900 / 2300 / 4400       156 / 390 / 702        5.8 /  9.8 / 14.1
#   finisher   1300 / 3300 / 6200       220 / 550 / 990        5.9 / 10.0 / 14.1
#   advanced   1800 / 4400 / 8400       300 / 740 / 1340       6.0 / 10.0 / 14.0
#   crown      3600 / 8000 / 14000      (glowdye: the licence sets the price)
# Output per day and upkeep are unchanged from economy v2.
#   class      output/day      upkeep/day
#   field      12 / 30 / 54    12 / 36 / 80     (aptitude raws)
#   dig         4 / 10 / 18    12 / 36 / 80     (herbs, ore)
#   processor   4 / 10 / 18    60 / 150 / 270
#   finisher    4 / 10 / 18   100 / 250 / 450
#   advanced    4 / 10 / 18   130 / 320 / 580
#   crown       4 / 10 / 18   300 / 750 / 1350  (licensed)
_FIELD = dict(build_cost=(450, 1100, 2100), output_per_day=(12, 30, 54), upkeep=(12, 36, 80))
_DIG = dict(build_cost=(400, 1000, 1900), upkeep=(12, 36, 80))
_PROCESSOR = dict(build_cost=(900, 2300, 4400), upkeep=(60, 150, 270))
_FINISHER = dict(build_cost=(1300, 3300, 6200), upkeep=(100, 250, 450))
_ADVANCED = dict(build_cost=(1800, 4400, 8400), upkeep=(130, 320, 580))
_CROWN = dict(build_cost=(3600, 8000, 14000), upkeep=(300, 750, 1350))

FACILITIES: dict[str, FacilityDef] = {
    f.id: f
    for f in [
        FacilityDef("farm", "Farm Plot", "grain", 2, smog_per_unit=0, **_FIELD),
        FacilityDef("pasture", "Pasture", "wool", 2, smog_per_unit=0, **_FIELD),
        FacilityDef("woodlot", "Woodlot", "wood", 2, smog_per_unit=0, **_FIELD),
        FacilityDef("herb_garden", "Herb Garden", "herbs", 3, smog_per_unit=0, **_DIG),
        FacilityDef("mine", "Mine", "ore", 4, smog_per_unit=2, **_DIG),
        FacilityDef("mill", "Mill", "flour", 2, **_PROCESSOR),
        FacilityDef("loom", "Loom", "cloth", 2, **_PROCESSOR),
        FacilityDef("smelter", "Smelter", "iron", 4, smog_per_unit=3, **_PROCESSOR),
        FacilityDef("bakery", "Bakery", "bread", 2, **_FINISHER),
        FacilityDef("tailor", "Tailor Shop", "garments", 2, **_FINISHER),
        FacilityDef("apothecary", "Apothecary", "medicine", 3, **_ADVANCED),
        FacilityDef("atelier", "Atelier", "tapestries", 3, **_ADVANCED),
        FacilityDef("smithy", "Smithy", "tools", 4, smog_per_unit=2, **_ADVANCED),
        FacilityDef("dyeworks", "Dyeworks", "glowdye", 5, smog_per_unit=2, **_CROWN),
    ]
}

# Facility production consumes recipe inputs for its output good (if a recipe
# exists); raw-good facilities consume nothing.

BALANCE = {
    "starting_coins": 200,
    "effort_per_day": 20,
    "effort_cap": 40,
    "gather_yield_per_effort": 1,
    "aptitude_multiplier": 3,
    "order_max_ttl_days": 2,
    "worker_wage_per_day": 12,
    "worker_output_exponent": 0.6,  # diminishing marginal returns (Week 4)
    "scrubber_cost": 600,               # about a day of income: the soot levy makes it pay
    "scrubber_emission_mult": 0.25,
    "smog_decay_per_day": 10,
    "smog_efficiency_threshold": 200,   # above this, facility output degrades
    "smog_efficiency_floor": 0.5,
    "fish_stock_per_student": 25,       # the commons scales with the class
    "fish_capacity_per_student": 40,
    "fish_regen_rate_bp": 800,          # 8%/day logistic regen
    "fish_capacity": 1500,              # fallback for unscaled worlds
    "fishing_effort_cost": 3,
    "fresh_start_coins": 120,
    "fresh_start_rate_bp": 20,
    "starting_endowment_qty": 30,       # of the aptitude good (deliberately lopsided)
    "merchant_reward_cap": 150,
    # -- economy v2 ------------------------------------------------------------
    "meal_effort": 5,                   # a loaf or a fish restores this much effort
    "meals_per_day": 2,
    "gather_bumper_chance_bp": 800,     # per unit of effort, when the roll is asked for
    "gather_bumper_mult": 2,            # a bumper effort yields double
    "pulse_min_seconds": 60,            # the world ticks at most this often
}

MEAL_GOODS = ("bread", "fish")

# -- BALANCE V3: money must matter ---------------------------------------------------
# Everything below is sized against the income curve sim/income.py measures on
# the real service layer (a class that stocks shops, runs the rush and sells
# overnight): a day of play earns about 350 coppers in week 1 and 600-650 from
# week 2 (a top student 800-900). S/design/BALANCE.md has the tables.

# The shop (agreed with rushdepth, NOTES 15:25). `premium` is the median RUSH
# walk-in's budget over the going price in the lane: at the old 1.12 the
# revenue-best tag took about 0.87x the going price a unit, so the Market paid
# more, instantly; at 1.40 a tag of 1.2x going sells about nine units in ten,
# a fifth more per unit than the lane, for the minute the rush takes. The
# overnight shoppers are the bargain hunters who are left: they and the Shop
# Row band keep the thin `overnight_premium`. Tips come from the kit only
# today (olive tree, peacock, gilded rod) and never pass `tip_pct_cap` (25
# until stage 5 raised every kit cap by a quarter so grades still count);
# `tip_pct_base` is what a kit-less tip would be if the rush ever pays one
# (it does not yet: the number is here so it is set against the curve).
RETAIL = {"premium": 1.40, "overnight_premium": 1.12, "tip_pct_base": 4, "tip_pct_cap": 31}

# Rent (stage 5: a lease share). Each front owes a FIXED part every night it
# is open, whether or not it sold a thing, plus a SHARE of that day's shop
# takings (rush sales and the overnight shoppers; never tips, never a sale to
# a classmate on Shop Row). Balance v3 charged the fixed part alone, and a
# player whose rush takes 3,000 never felt 80 a night: now the Grand Front
# costs a skilled player 300 to 450 a night and a quiet day costs the same 80,
# so which front to keep is a real fixed-against-variable decision. Rent
# starts the day a shop first has goods on a shelf; a shop that is shuttered
# (its keeper away for RENT_GRACE_DAYS) owes nothing; and rent never takes the
# purse below zero. Numbers: S/design/BALANCE.md section 10.
SHOP_RENT = {"front_base": 10, "front_fine": 35, "front_grand": 80}
SHOP_RENT_SHARE_PCT = {"front_base": 0, "front_fine": 4, "front_grand": 8}
RENT_GRACE_DAYS = 2

# Rewards scale with the week so a chest in week 6 is worth opening: income
# roughly doubles between week 1 and mid-course and prices climb with it.
REWARD_SCALE_PCT = {1: 100, 2: 150, 3: 175, 4: 200, 5: 200, 6: 200, 7: 250}
REWARDS = {
    # Errands chest: a coin crate, before the week scale. Week 1: 30-90
    # (a tenth to a quarter of a day); week 4: 60-180.
    "chest_coins": (30, 90),
    # Call It: coins for a right call by feathers staked, before the week scale.
    "forecast_right": {1: 15, 2: 30, 3: 50},
    # Coming back every day: base + step x streak, capped, then scaled.
    # A two-week streak in week 4 pays 80 a day, about an eighth of the day.
    "streak_base": 10, "streak_step": 5, "streak_cap": 40,
}


def reward_scale(week: int) -> float:
    """How much bigger a base reward is in `week` (1.0 in week 1)."""
    week = max(1, min(int(week or 1), max(REWARD_SCALE_PCT)))
    return REWARD_SCALE_PCT[week] / 100.0


def scaled(amount: int, week: int, step: int = 5) -> int:
    """A base reward at this week's scale, rounded to a tidy `step` (never
    below one step, so a reward is never zero)."""
    return max(step, int(round(amount * reward_scale(week) / step)) * step)

# A supply shock on a gatherable good is a drought for EVERYONE: the class's
# own gathering (and its fields) yield this multiple while it lasts, unless
# the beat says otherwise. v1 only shifted the caravans, and the class, who
# gather most of the grain, never felt it.
DROUGHT_GATHER_MULT = 0.45

# -- TOWNSFOLK FLOW (economy v2) ---------------------------------------------------
# The background economy is two constant-elasticity curves per good, expressed
# as a FLOW (units per world day, per student of expected roster):
#   townsfolk demand  Qd(p) = q * (p / anchor) ** -elasticity
#   caravan supply    Qs(p) = q * (p / (anchor * ref)) ** +elasticity, p >= anchor * floor
# engine/flow.py turns each into a long-tailed price ladder that refills as
# time passes; services/townsfolk.py persists it and posts it through the
# normal matching path. `pedlar` is extra demand at the scrap price (0.15 x
# anchor): the rag-and-bone man, so "sell now" never dead-ends.
#
# Sizing: q * anchor is the copper a class can earn from the town per student
# per day at the anchor price. Those pools are what bound coin growth (the
# classroom sim lands 3-6k coppers per student by day 14, see ECON.md).
@dataclass(frozen=True)
class FlowSpec:
    demand_q: float
    demand_elasticity: float
    supply_q: float
    supply_ref: float         # multiple of anchor where supply_q is offered
    supply_elasticity: float
    supply_floor: float       # caravans never sell below anchor * this
    pedlar_q: float = 0.0


# Shape: the townsfolk put a long-tailed FLOOR under every price (somebody
# always buys, lower and lower) and the caravans put an import-parity CAP a
# little above the anchor (somebody always sells, dearer and dearer), so a
# good a class neglects settles 15-25% over its anchor instead of running
# away, and a good a class floods slides down the demand curve.
FLOW_CLASSES: dict[str, FlowSpec] = {
    # Aptitude raws: the class is the main supplier, so demand is deep and
    # caravans are a dear back-stop.
    "raw": FlowSpec(5.0, 1.0, 1.5, 1.25, 2.0, 0.90, pedlar_q=10.0),
    # Herbs and ore: nobody has aptitude (1 unit an effort), smaller trade.
    "dug": FlowSpec(1.5, 1.0, 1.2, 1.15, 2.0, 0.90, pedlar_q=3.0),
    "fish": FlowSpec(2.0, 1.0, 1.6, 1.20, 3.0, 1.00, pedlar_q=2.0),
    "processed": FlowSpec(1.0, 1.2, 0.8, 1.10, 2.5, 0.95, pedlar_q=1.0),
    "finished": FlowSpec(1.5, 1.3, 1.2, 1.20, 3.0, 1.05, pedlar_q=0.5),
}
FLOW_CLASS_OF: dict[str, str] = {
    "grain": "raw", "wood": "raw", "wool": "raw",
    "herbs": "dug", "ore": "dug", "fish": "fish",
}
# Per-good demand elasticity: bread is a staple, medicine a necessity (the
# town's sick will pay almost anything), tapestries and glowdye luxuries.
FLOW_ELASTICITY: dict[str, float] = {
    "bread": 0.9, "medicine": 0.4, "tapestries": 2.5, "glowdye": 1.6,
}
# Per-good demand volume overrides (units per student per day at anchor).
FLOW_DEMAND_Q: dict[str, float] = {
    "medicine": 0.6, "iron": 0.5, "tapestries": 0.5, "tools": 0.6, "glowdye": 0.5,
}
FLOW_LADDER = {
    "buy_lo": 0.15,            # the scrap rung, as a multiple of anchor
    "buy_hi": 2.5,
    "sell_hi": 3.0,
    "step": 0.06,              # geometric rung spacing
    "patience_days": 1.0,      # a deep rung holds one day of its own flow
    "touch_patience_days": 0.5,   # the eager crowd at the going price gives up sooner
    "creep_per_day": 1.2,      # how fast an unserved crowd walks its price toward the other side
    "overnight_days": 0.30,    # flow credited at each open (the town had a night)
    "max_tick_days": 0.25,     # one tick never credits more flow than this
}


def flow_spec(good_id: str) -> FlowSpec:
    """The curve parameters for one good (class defaults + per-good overrides)."""
    good = GOODS[good_id]
    base = FLOW_CLASSES[FLOW_CLASS_OF.get(good_id, good.tier)]
    return FlowSpec(
        demand_q=FLOW_DEMAND_Q.get(good_id, base.demand_q),
        demand_elasticity=FLOW_ELASTICITY.get(good_id, base.demand_elasticity),
        supply_q=base.supply_q, supply_ref=base.supply_ref,
        supply_elasticity=base.supply_elasticity, supply_floor=base.supply_floor,
        pedlar_q=base.pedlar_q,
    )


# Legacy views of the same numbers (the admin balance page reads these names).
NPC_FLOWS = {g: (flow_spec(g).supply_q, flow_spec(g).demand_q) for g in GOODS}
NPC_BANDS = {
    "default_supply": (FLOW_CLASSES["raw"].supply_floor, FLOW_LADDER["sell_hi"]),
    "default_demand": (FLOW_LADDER["buy_lo"], FLOW_LADDER["buy_hi"]),
    "demand_overrides": {},
}

# -- NAMED FACES -----------------------------------------------------------------
# Every townsfolk buyer and caravan seller in the lane has a name and a
# portrait slot (frontend/public/assets/<slot>.webp for folk/*, .png for
# npc/*; the frontend falls back gracefully when a slot has no art). Names
# match the art manifest, so the Shop Rush customer and the lane buyer with
# the same sprite are the same person. Ids are stable: they are what fills,
# the dawn report and the lane all key on.
@dataclass(frozen=True)
class Persona:
    id: str
    name: str
    kind: str          # townsfolk | caravan
    portrait: str      # asset slot


FOLK: dict[str, Persona] = {
    p.id: p
    for p in [
        Persona("folk:docker", "Big Osk", "townsfolk", "folk/docker"),
        Persona("folk:thrifty", "Old Fennick", "townsfolk", "folk/thrifty"),
        Persona("folk:farmer", "Marta", "townsfolk", "folk/farmer"),
        Persona("folk:apprentice", "Wren", "townsfolk", "folk/apprentice"),
        Persona("folk:child", "Little Pim", "townsfolk", "folk/child"),
        Persona("folk:minstrel", "Finch", "townsfolk", "folk/minstrel"),
        Persona("folk:tourist", "Mrs. Plumley", "townsfolk", "folk/tourist"),
        Persona("folk:merchant", "Master Aldous", "townsfolk", "folk/merchant"),
        Persona("folk:baker", "Mother Brioche", "townsfolk", "folk/baker"),
        Persona("folk:fishwife", "Bess Brine", "townsfolk", "folk/fishwife"),
        Persona("folk:herbalist", "Nan Sorrel", "townsfolk", "folk/herbalist"),
        Persona("folk:miner", "Dusty Col", "townsfolk", "folk/miner"),
        Persona("folk:monk", "Father Quill", "townsfolk", "folk/monk"),
        Persona("folk:nobleman", "Lord Pettibone", "townsfolk", "folk/nobleman"),
        Persona("folk:scholar", "Professor Inkwell", "townsfolk", "folk/scholar"),
        Persona("folk:weaver", "Master Thrum", "townsfolk", "folk/weaver"),
        # Art pass 3 (stage 5): eight more faces for the Shop Rush. They shop
        # at counters, not in the lanes: rushfolk.RUSH_BUYERS says for what.
        Persona("folk:beekeeper", "Auntie Clover", "townsfolk", "folk/beekeeper"),
        Persona("folk:lamplighter", "Old Wick", "townsfolk", "folk/lamplighter"),
        Persona("folk:mother", "Meera Swift", "townsfolk", "folk/mother"),
        Persona("folk:painter", "Lin Ochre", "townsfolk", "folk/painter"),
        Persona("folk:stable_lad", "Kit Tolley", "townsfolk", "folk/stable_lad"),
        Persona("folk:ratcatcher", "Ferris Nip", "townsfolk", "folk/ratcatcher"),
        Persona("folk:clockmaker", "Master Tock", "townsfolk", "folk/clockmaker"),
        Persona("folk:dandy", "Sir Percival Fopp", "townsfolk", "folk/dandy"),
        Persona("caravan:tam", "Old Tam", "caravan", "npc/caravan_tam"),
        Persona("caravan:mirela", "Mirela", "caravan", "npc/caravan_mirela"),
        Persona("caravan:sable", "Sable", "caravan", "npc/caravan_sable"),
        Persona("caravan:alms", "Brother Alms", "caravan", "npc/caravan_alms"),
        Persona("caravan:vex", "Grandmother Vex", "caravan", "npc/caravan_vex"),
    ]
}
# The scrap buyer at the very back of every queue.
PEDLAR = "folk:thrifty"

# Who shops for what (keenest first is decided by price, not by this order;
# rungs of the ladder are dealt these faces round-robin so neighbours differ).
GOOD_BUYERS: dict[str, tuple[str, ...]] = {
    "grain": ("folk:baker", "folk:farmer", "folk:monk", "folk:docker"),
    "wood": ("folk:docker", "folk:miner", "folk:apprentice", "folk:merchant"),
    "wool": ("folk:weaver", "folk:farmer", "folk:merchant", "folk:tourist"),
    "fish": ("folk:fishwife", "folk:docker", "folk:monk", "folk:child"),
    "herbs": ("folk:herbalist", "folk:monk", "folk:scholar", "folk:baker"),
    "ore": ("folk:miner", "folk:merchant", "folk:docker", "folk:apprentice"),
    "flour": ("folk:baker", "folk:fishwife", "folk:monk", "folk:child"),
    "lumber": ("folk:docker", "folk:apprentice", "folk:miner", "folk:nobleman"),
    "cloth": ("folk:weaver", "folk:tourist", "folk:merchant", "folk:minstrel"),
    "medicine": ("folk:herbalist", "folk:monk", "folk:child", "folk:nobleman"),
    "iron": ("folk:miner", "folk:apprentice", "folk:merchant", "folk:docker"),
    "bread": ("folk:docker", "folk:child", "folk:apprentice", "folk:fishwife",
              "folk:monk"),
    "garments": ("folk:tourist", "folk:minstrel", "folk:nobleman", "folk:scholar",
                 "folk:merchant"),
    "tapestries": ("folk:nobleman", "folk:tourist", "folk:scholar", "folk:merchant"),
    "tools": ("folk:miner", "folk:farmer", "folk:docker", "folk:apprentice"),
    "glowdye": ("folk:nobleman", "folk:minstrel", "folk:weaver", "folk:scholar"),
}
GOOD_SELLERS: dict[str, tuple[str, ...]] = {
    "grain": ("caravan:tam", "caravan:alms", "caravan:mirela"),
    "wood": ("caravan:tam", "caravan:sable", "caravan:vex"),
    "wool": ("caravan:mirela", "caravan:tam", "caravan:vex"),
    "fish": ("caravan:sable", "caravan:vex", "caravan:tam"),
    "herbs": ("caravan:sable", "caravan:alms", "caravan:vex"),
    "ore": ("caravan:tam", "caravan:mirela", "caravan:sable"),
    "flour": ("caravan:alms", "caravan:tam", "caravan:mirela"),
    "lumber": ("caravan:tam", "caravan:vex", "caravan:sable"),
    "cloth": ("caravan:mirela", "caravan:vex", "caravan:sable"),
    "medicine": ("caravan:alms", "caravan:sable", "caravan:vex"),
    "iron": ("caravan:tam", "caravan:mirela", "caravan:sable"),
    "bread": ("caravan:alms", "caravan:vex", "caravan:tam"),
    "garments": ("caravan:mirela", "caravan:vex", "caravan:sable"),
    "tapestries": ("caravan:mirela", "caravan:sable", "caravan:vex"),
    "tools": ("caravan:tam", "caravan:mirela", "caravan:alms"),
    "glowdye": ("caravan:sable", "caravan:mirela", "caravan:vex"),
}

# The Auction Ring's weekly prize cart (stage 5): the kit piece it carries at
# Fine grade, by week (services/ring.py; a merchant who already has it at Fine
# is offered another). The last week's cart carries the Ringmaster's Bell, a
# keepsake nothing else sells. (id, the name the Crier prints.)
RING_PRIZES: dict[int, str] = {2: "lantern", 3: "cat", 4: "olive_tree", 5: "sign_gilt",
                               6: "fountain_small", 7: "bell_ring"}
RING_PRIZE_NAMES: dict[str, str] = {
    "lantern": "a Fine Brass Lantern", "cat": "Biscuit the Shop Cat, with a Fine collar",
    "olive_tree": "a Fine Olive Tree", "sign_gilt": "a Fine Gilt Shop Sign",
    "fountain_small": "a Fine Courtyard Fountain", "bell_ring": "the Ringmaster's Bell",
}

# The seven-week arc: scripted beats created at world launch (spec §6).
# day = world_day (1-indexed); week W spans days (W-1)*7+1 .. W*7.
def standard_script(n_students: int) -> list[dict]:
    def day(week: int, d: int) -> int:
        return (week - 1) * DAYS_PER_WEEK + d

    return [
        # Week 2 — Festival Rush
        {"world_day": day(2, 2), "kind": "announce",
         "params": {"title": "The Lantern Festival approaches!",
                    "body": "In four days the town floods with revelers. Garments and bread will be in furious demand — then the lanterns go out."}},
        {"world_day": day(2, 5), "kind": "demand_shock",
         "params": {"goods": ["garments", "bread"], "price_mult": 1.7, "qty_mult": 1.8,
                    "days": 3, "headline": "The Lantern Festival begins!"}},
        # Week 3 — Drought + Bread Decree
        {"world_day": day(3, 2), "kind": "supply_shock",
         "params": {"good": "grain", "price_mult": 1.6, "qty_mult": 0.45, "days": 10,
                    "gather_mult": DROUGHT_GATHER_MULT, "downstream": ["flour", "bread"],
                    "headline": "Drought! The fields crack and the grain withers."}},
        {"world_day": day(3, 4), "kind": "price_ceiling",
         "params": {"good": "bread", "anchor": "pre_shock",
                    "headline": "The Royal Granary decrees: bread shall not exceed its old price!"}},
        {"world_day": day(3, 7), "kind": "repeal_ceiling",
         "params": {"good": "bread", "headline": "The Bread Decree is repealed. The Crown is baffled by empty shelves."}},
        # Week 4 — Charter Choice demand swing
        {"world_day": day(4, 2), "kind": "announce",
         "params": {"title": "The Guild offers Charters",
                    "body": "Take a factory charter (great fixed cost, low marginal cost) or stay artisan. Choose your cost structure wisely."}},
        {"world_day": day(4, 3), "kind": "demand_shock",
         "params": {"goods": ["tools", "garments"], "price_mult": 0.7, "qty_mult": 0.6,
                    "days": 2, "headline": "A quiet spell falls over the market."}},
        {"world_day": day(4, 5), "kind": "demand_shock",
         "params": {"goods": ["tools", "garments"], "price_mult": 1.5, "qty_mult": 1.6,
                    "days": 2, "headline": "A trade caravan arrives, hungry for wares!"}},
        # Week 5 — Glowdye licensing
        {"world_day": day(5, 1), "kind": "license_auction_open",
         "params": {"good": "glowdye", "auction_id": "glowdye-1", "licenses": 4,
                    "close_day_offset": 2,
                    "headline": "The Crown auctions 4 exclusive Glowdye licenses! Sealed bids close in two days."}},
        {"world_day": day(5, 5), "kind": "license_auction_open",
         "params": {"good": "glowdye", "auction_id": "glowdye-2", "licenses": 3,
                    "close_day_offset": 2,
                    "headline": "The Second Charter: three more Glowdye licenses go to auction!"}},
        # Week 6 — Gray Skies + commons
        {"world_day": day(6, 1), "kind": "announce",
         "params": {"title": "Gray skies over the district",
                    "body": "The chimneys never stop. Watchers report the famous Agora light is... dimming. Scrubbers are available at the Guild Hall."}},
        {"world_day": day(6, 4), "kind": "smog_tax",
         "params": {"per_unit": 3,
                    "headline": "The Crown imposes a soot levy: 3 coppers per measure of smoke."}},
        {"world_day": day(6, 5), "kind": "fishing_quota",
         "params": {"per_player_per_day": 2,
                    "headline": "Emergency fishery quota: two fish per merchant per day, by royal order."}},
        # Week 7 — tournament
        {"world_day": day(7, 1), "kind": "tournament_start",
         "params": {"headline": "THE MARKET WARS BEGIN — four days, every system, team glory."}},
        {"world_day": day(7, 5), "kind": "tournament_end",
         "params": {"headline": "The Market Wars conclude! The Crier tallies the spoils."}},
        # Weeks 5-7 — the town project (services/project.py): a voluntary
        # public good. The fund opens the morning after the announcement; the
        # close of the deadline day decides it (an unfunded project refunds
        # every gift); a funded lighthouse is lit as week seven opens and its
        # effect lasts the rest of term. `per_head` (coppers per enrolled
        # merchant) sets the target; `harbour_pct`, `effort` and `walk_ins`
        # size the effect (defaults in services/project.DEFAULTS).
        # per_head 400 (balance v3; was 200, a third of a day): about two
        # thirds of an engaged student's week-5 day each, or a third of the
        # class giving two days apiece. The lamp is worth roughly 1,300
        # coppers to every merchant over the days left (three effort each
        # dawn, two walk-ins a rush), so it is worth building and worth
        # letting somebody else pay for: the free-rider problem, with real
        # money in it. Sized so a class that half pulls together funds it
        # near the deadline (an unfunded project refunds, and sinks nothing).
        {"world_day": day(5, 2), "kind": "project_announce",
         "params": {"key": "lighthouse", "per_head": 400,
                    "deadline_day": day(6, 5), "light_day": day(6, 7),
                    "headline": "The town means to build a lighthouse"}},
        {"world_day": day(6, 5), "kind": "project_deadline", "params": {}},
        {"world_day": day(6, 7), "kind": "project_light", "params": {}},
        # Stage 5: the Auction Ring's prize cart, announced on the last night
        # of each week so the town reads it on the first morning of the next.
        *[{"world_day": day(week - 1, 6), "kind": "announce",
           "params": {"title": "A prize cart rolls into the Auction Ring",
                      "body": (f"This week the Ring is selling {RING_PRIZE_NAMES[piece]}"
                               + (", a keepsake no shop in town stocks. "
                                  if piece == "bell_ring" else ". ")
                               + "The price starts high and falls until somebody takes it, "
                               "and the well-off of the town have their eye on it too. "
                               "Every merchant gets one go.")}}
          for week, piece in sorted(RING_PRIZES.items())],
    ]
