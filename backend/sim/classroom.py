"""A class of plausible students living weeks 1-2, before and after economy v2.

  v1        services/npc.py as v1's nightly close ran it: each schedule's whole
            day posted once at the open in at most 6 chunks, one NPC on both
            sides, v1 anchors and recipes (raw goods anchored at 30, nothing to
            craft in week 1, two flour to the loaf).
  v1+tick   the same, re-posted on every tick: what v1 production really did,
            because its 5-minute fast tick stacked the full day each time.
  v2        townsfolk + caravan flow ladders (engine/flow.py) built from
            template.FLOW_*, v2 anchors and recipes.
  v2+meals  v2 plus player demand: a loaf or a fish restores 5 effort, twice a
            day. This is what ships.

The students behave identically in every regime (same seeds, same sessions,
same "sell now, then leave a hopeful stall" habit), so the differences are the
market design and the balance, not the bots.

    python -m sim.classroom              # the before/after table (ECON.md quotes it)
    python -m sim.classroom v2+meals     # one regime
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass, field

from app import template as T
from app.engine.agents import Agent, OrderSpec
from app.engine.flow import ChunkSchedule, ChunkyDailyNPC, FlowCurve, FlowLadder
from app.engine.orderbook import BUY, SELL
from app.engine.world import SimWorld

TICKS_PER_DAY = 48          # 30-minute ticks
NPC_IDS = {"countryside", "townsfolk", "caravans"}
SPECIALTIES = ["grain", "wool", "wood"]
CHAIN = {"grain": ("flour", "bread"), "wool": ("cloth", "garments"), "wood": ("lumber", None)}

# ---- v1, frozen here so the "before" column survives the retune -----------------
V1_ANCHOR = {"grain": 30, "wood": 25, "wool": 30, "fish": 35, "flour": 70, "lumber": 60,
             "cloth": 70, "bread": 150, "garments": 160}
V1_FLOWS = {"grain": (1.2, 0.3), "wood": (1.0, 0.3), "wool": (1.2, 0.3), "fish": (0.0, 0.8),
            "flour": (0.2, 0.4), "lumber": (0.2, 0.4), "cloth": (0.2, 0.4),
            "bread": (0.0, 1.0), "garments": (0.0, 1.0)}
V1_SUPPLY_BAND, V1_DEMAND_BAND = (0.6, 1.1), (0.8, 1.5)
V1_DEMAND_OVERRIDE = {"bread": (0.8, 1.8)}
V1_WEEK1 = ["grain", "wood", "wool", "fish"]
V1_WEEK2 = ["flour", "lumber", "cloth", "bread", "garments"]
V1_FINISH_INPUTS = 2        # two flour to the loaf, two cloth to the garment


@dataclass(frozen=True)
class Rules:
    """What differs between the regimes besides the NPCs."""
    anchor: dict
    week1: list
    week2: list
    finish_inputs: int       # processed units per finished unit
    craft_week1: bool        # may first-step goods be hand-crafted in week 1?


def rules_for(regime: str) -> Rules:
    if regime.startswith("v1"):
        return Rules(V1_ANCHOR, V1_WEEK1, V1_WEEK2, V1_FINISH_INPUTS, craft_week1=False)
    goods = ["grain", "wood", "wool", "fish", "flour", "lumber", "cloth", "bread", "garments"]
    return Rules({g: T.GOODS[g].anchor for g in goods},
                 [g for g in goods if T.GOODS[g].unlock_week <= 1],
                 [g for g in goods if T.GOODS[g].unlock_week == 2],
                 T.RECIPES["bread"].inputs["flour"],
                 craft_week1=T.RECIPES["flour"].unlock_week <= 1)


def flow_curves(n: int, goods: list[str], shifts: dict | None = None) -> tuple[dict, dict]:
    """The production ladders for a class of n: exactly what
    services/townsfolk.py builds (same template numbers, same FlowCurve)."""
    buy, sell = {}, {}
    lad = T.FLOW_LADDER
    for g in goods:
        a = T.GOODS[g].anchor
        spec = T.flow_spec(g)
        common = dict(step=lad["step"], patience_days=lad["patience_days"],
                      touch_patience_days=lad["touch_patience_days"],
                      creep_per_day=lad["creep_per_day"])
        buy[g] = FlowCurve(BUY, ref=a, q_ref=spec.demand_q * n,
                           elasticity=spec.demand_elasticity, lo=lad["buy_lo"],
                           hi=lad["buy_hi"], floor_flow=spec.pedlar_q * n, **common)
        sell[g] = FlowCurve(SELL, ref=a * spec.supply_ref, q_ref=spec.supply_q * n,
                            elasticity=spec.supply_elasticity,
                            lo=spec.supply_floor / spec.supply_ref,
                            hi=lad["sell_hi"] / spec.supply_ref, **common)
    return buy, sell


def v1_schedules(n: int, goods: list[str]) -> list[tuple[str, ChunkSchedule]]:
    out = []
    n = max(8, n)
    for g in goods:
        a = V1_ANCHOR[g]
        supply_f, demand_f = V1_FLOWS[g]
        if supply_f > 0:
            lo, hi = V1_SUPPLY_BAND
            out.append((g, ChunkSchedule(SELL, round(a * lo), round(a * hi),
                                         max(2, round(n * supply_f)))))
        if demand_f > 0:
            lo, hi = V1_DEMAND_OVERRIDE.get(g, V1_DEMAND_BAND)
            out.append((g, ChunkSchedule(BUY, round(a * lo), round(a * hi),
                                         max(2, round(n * demand_f)))))
    return out


# ---- students -------------------------------------------------------------------

@dataclass
class Student(Agent):
    agent_id: str
    specialty: str
    engagement: str            # keen | regular | casual
    maker: bool
    rng: random.Random
    rules: Rules
    meals: bool = False
    coins: int = 200
    effort: int = 20
    inv: dict = field(default_factory=dict)
    escrow: dict = field(default_factory=dict)
    floor_mult: float = 0.4    # will not "sell now" a raw good below this multiple of anchor
    effort_value: float = 12.0
    sessions_today: list = field(default_factory=list)
    _day: int = -1
    meals_today: int = 0
    # telemetry
    first_session_tick: int | None = None
    first_sale_tick: int | None = None
    sold_first_session: bool = False
    _in_first_session: bool = False
    revenue: int = 0
    spent: int = 0
    effort_spent: int = 0
    effort_by: dict = field(default_factory=dict)     # activity -> effort
    revenue_by: dict = field(default_factory=dict)    # good -> coppers
    taps: int = 0
    taps_filled: int = 0
    tap_units: int = 0
    tap_units_filled: int = 0
    day_revenue: dict = field(default_factory=dict)
    _ioc: bool = False
    _yield: float = 3.0
    _now: int = 0

    def have(self, g: str) -> int:
        return self.inv.get(g, 0)

    def add(self, g: str, q: int) -> None:
        self.inv[g] = self.inv.get(g, 0) + q

    # -- callbacks ---------------------------------------------------------
    def on_trade(self, good: str, side: str, qty: int, price: int) -> None:
        if side == BUY:
            self.add(good, qty)
            self.coins -= price * qty
            self.spent += price * qty
        else:
            if self._ioc:
                self.add(good, -qty)
            else:
                self.escrow[good] = self.escrow.get(good, 0) - qty
            self.coins += price * qty
            self.revenue += price * qty
            self.revenue_by[good] = self.revenue_by.get(good, 0) + price * qty
            self.day_revenue[self._day] = self.day_revenue.get(self._day, 0) + price * qty
            if self.first_sale_tick is None:
                self.first_sale_tick = self._now
                self.sold_first_session = self._in_first_session

    def on_day_close(self, world: SimWorld) -> None:
        for g, q in self.escrow.items():   # the close cleared resting orders
            if q:
                self.add(g, q)
        self.escrow = {}
        self.effort = min(T.BALANCE["effort_cap"], self.effort + T.BALANCE["effort_per_day"])
        self.meals_today = 0

    # -- the session ----------------------------------------------------------
    def act(self, world: SimWorld) -> list[OrderSpec]:
        self._now = world.tick
        if world.day != self._day:
            self._day = world.day
            k = {"keen": self.rng.choice([2, 3]),
                 "regular": 1 if self.rng.random() < 0.85 else 0,
                 "casual": 1 if self.rng.random() < 0.4 else 0}[self.engagement]
            start = (world.day - 1) * world.ticks_per_day
            self.sessions_today = sorted(start + self.rng.randint(1, world.ticks_per_day)
                                         for _ in range(k))
        if world.tick not in self.sessions_today:
            return []
        if self.first_session_tick is None:
            self.first_session_tick = world.tick
            self._in_first_session = True
        week = (world.day - 1) // 7 + 1
        if self.meals:
            self._eat(world)
        self._yield = T.BALANCE["aptitude_multiplier"] * getattr(
            world, "yield_mult", {}).get(self.specialty, 1.0)
        self._produce(week)
        self._sell(world, week)
        self._in_first_session = False
        return []

    def _produce(self, week: int) -> None:
        apt = self._yield
        mid, fin = CHAIN[self.specialty]
        can_craft = week >= 2 or self.rules.craft_week1
        if self.maker and can_craft and self.effort >= 2:
            if fin and week >= 2:
                # raw -> mid -> finished, all the way up
                per = 2 * self.rules.finish_inputs          # raw per finished unit
                craft = 2 * self.rules.finish_inputs + 2    # craft effort per finished unit
                k = int(self.effort // (craft + per / apt))
                need = max(0, per * k - self.have(self.specialty))
                self._gather(math.ceil(need / apt), force=True)
                k = min(k, self.have(self.specialty) // per, self.effort // craft)
                if k > 0:
                    self.add(self.specialty, -per * k)
                    self.add(fin, k)
                    self._spend(craft * k, fin)
            else:
                # the first step only: 2 raw -> 1 processed, 2 effort
                k = int(self.effort // (2 + 2 / apt))
                need = max(0, 2 * k - self.have(self.specialty))
                self._gather(math.ceil(need / apt), force=True)
                k = min(k, self.have(self.specialty) // 2, self.effort // 2)
                if k > 0:
                    self.add(self.specialty, -2 * k)
                    self.add(mid, k)
                    self._spend(2 * k, mid)
        # anglers-at-heart cast twice; everyone gathers with what is left
        if self.engagement == "keen" and self.effort >= 6 and self.rng.random() < 0.5:
            for _ in range(2):
                self._spend(3, "fish")
                self.add("fish", self.rng.choice([0, 1, 1, 2, 2, 3]))
        self._gather(self.effort)

    def _gather(self, effort: int, force: bool = False) -> None:
        effort = max(0, min(effort, self.effort))
        # Nobody keeps harvesting a heap that will not sell: stop at 60 on hand.
        stock = self.have(self.specialty) + self.escrow.get(self.specialty, 0)
        if not force:
            effort = min(effort, max(0, math.ceil((60 - stock) / self._yield)))
        if effort:
            self.add(self.specialty, round(effort * self._yield))
            self._spend(effort, self.specialty)

    def _spend(self, e: int, what: str) -> None:
        self.effort -= e
        self.effort_spent += e
        self.effort_by[what] = self.effort_by.get(what, 0) + e

    def _sell(self, world: SimWorld, week: int) -> None:
        max_taps = {"keen": 6, "regular": 4, "casual": 2}[self.engagement]
        for g in list(self.inv):
            keep = 2 if (self.meals and g == "fish") else 0   # tomorrow's breakfast
            qty = self.have(g) - keep
            if qty <= 0 or g not in world.books:
                continue
            anchor = self.rules.anchor[g]
            fm = self.floor_mult if T.GOODS[g].tier == "raw" else 0.6
            floor = max(1, round(anchor * fm))
            # "Sell now": tap, tap, tap, 5 units a tap, while someone is paying.
            for _ in range(max_taps):
                chunk = min(5, self.have(g) - keep)
                if chunk <= 0:
                    break
                self._ioc = True
                trades = world.submit_ioc(self, OrderSpec(g, SELL, chunk, floor))
                self._ioc = False
                filled = sum(t.qty for t in trades)
                self.taps += 1
                self.tap_units += chunk
                self.tap_units_filled += filled
                if filled:
                    self.taps_filled += 1
                if filled < chunk:
                    break
            # ...then leave a hopeful stall for some of the rest.
            rest = min(self.have(g) - keep, 30)
            if rest > 0:
                ref = world._day_stats[g].close or world.last_close(g) or anchor
                price = max(2, round(ref * self.rng.uniform(0.95, 1.10)))
                self.add(g, -rest)
                self.escrow[g] = self.escrow.get(g, 0) + rest
                world.submit_spec(self, OrderSpec(g, SELL, rest, price,
                                                  ttl_ticks=world.ticks_per_day * 2))

    # -- player demand ---------------------------------------------------------
    def _buy_now(self, world: SimWorld, g: str, qty: int, limit: int) -> int:
        qty = min(qty, self.coins // max(1, limit))
        if qty <= 0 or g not in world.books:
            return 0
        trades = world.submit_ioc(self, OrderSpec(g, BUY, qty, limit))
        return sum(t.qty for t in trades)

    def _eat(self, world: SimWorld) -> None:
        """A meal is worth its effort: pay up to what five effort earns you."""
        gain = T.BALANCE["meal_effort"]
        cap = T.BALANCE["effort_cap"]
        worth = round(gain * self.effort_value)
        while self.meals_today < T.BALANCE["meals_per_day"] and self.effort + gain <= cap:
            food = next((f for f in ("fish", "bread") if self.have(f) > 0), None)
            if food is None:
                for f in ("fish", "bread"):
                    if f in world.books and world.day >= (8 if f == "bread" else 1):
                        if self._buy_now(world, f, 1, worth):
                            food = f
                            break
            if food is None:
                return
            self.add(food, -1)
            self.effort = min(cap, self.effort + gain)
            self.meals_today += 1


# ---- world assembly ---------------------------------------------------------------

MAKER_SHARE = 0.5


def build(regime: str, n: int, seed: int, days: int = 14, script: bool = False
          ) -> tuple[SimWorld, list[Student]]:
    rules = rules_for(regime)
    world = SimWorld(goods=rules.week1 + rules.week2, seed=seed, ticks_per_day=TICKS_PER_DAY)
    if regime.startswith("v1"):
        npc = ChunkyDailyNPC("countryside", v1_schedules(n, rules.week1),
                             repost_every_tick=regime.endswith("tick"))
        world.agents.append(npc)

        def unlock(w: SimWorld) -> None:
            npc.schedules = v1_schedules(n, rules.week1 + rules.week2)
    else:
        buy, sell = flow_curves(n, rules.week1)
        town, caravans = FlowLadder("townsfolk", buy), FlowLadder("caravans", sell)
        world.agents.extend([town, caravans])

        def unlock(w: SimWorld) -> None:
            b2, s2 = flow_curves(n, rules.week2)
            town.curves.update(b2)
            caravans.curves.update(s2)
    world.schedule(8, unlock)
    world.yield_mult = {}
    world.script_notes = {}
    if script:
        FEST, DROUGHT, DECREE, REPEAL = 13, 17, 19, 22     # the days the beats take effect

        def shift(good, side, pm, qm):
            if regime.startswith("v1"):
                for g, sc in npc.schedules:
                    if g == good and sc.side == side:
                        sc.price_mult, sc.qty_mult = pm, qm
            else:
                lad = town if side == BUY else caravans
                lad.curves[good].price_mult, lad.curves[good].qty_mult = pm, qm

        def fest_on(w):
            for g in ("garments", "bread"):
                shift(g, BUY, 1.7, 1.8)

        def fest_off(w):
            for g in ("garments", "bread"):
                shift(g, BUY, 1.0, 1.0)

        def drought(w):
            w.script_notes["pre_shock_bread"] = w.last_close("bread")
            shift("grain", SELL, 1.6, 0.45)
            if not regime.startswith("v1"):
                # v2: a drought is a drought for everyone: student yields, and
                # the imported flour and bread made of the same grain.
                w.yield_mult["grain"] = T.DROUGHT_GATHER_MULT
                shift("flour", SELL, 1.3, 0.45)
                shift("bread", SELL, 1.3, 0.45)

        def decree(w):
            if regime.startswith("v1"):
                price = w.last_close("bread") or 50      # what v1's _price_ceiling did
            else:
                price = w.script_notes["pre_shock_bread"]  # the true pre-drought close
            w.impose_price_ceiling("bread", price)
            w.script_notes["ceiling"] = price

        world.schedule(FEST, fest_on)
        world.schedule(FEST + 2, fest_off)
        world.schedule(DROUGHT, drought)
        world.schedule(DECREE, decree)
        world.schedule(REPEAL, lambda w: w.repeal_price_ceiling("bread"))

    students = []
    v1 = regime.startswith("v1")
    for i in range(n):
        rng = random.Random(f"{seed}:{i}")
        eng = ["keen", "regular", "regular", "casual"][i % 4]
        # A raw good is not worth the walk below a few coppers: the same
        # absolute reservation in both regimes (3.6-10.5 coppers on v1's 30).
        floor_abs = rng.uniform(0.12, 0.35) * 30
        s = Student(agent_id=f"s{i:02d}", specialty=SPECIALTIES[i % 3],
                    engagement=eng, maker=((i * 7 + 3) % 10 < MAKER_SHARE * 10), rng=rng,
                    rules=rules, meals=regime.endswith("meals"),
                    floor_mult=(floor_abs / 30) if v1 else min(0.9, floor_abs / 3 / 8),
                    effort_value=rng.uniform(12, 22))
        s.add(s.specialty, T.BALANCE["starting_endowment_qty"])
        students.append(s)
    world.agents.extend(students)
    return world, students


def run(regime: str, n: int, seed: int, days: int = 14, script: bool = False) -> dict:
    world, students = build(regime, n, seed, days, script)
    rules = students[0].rules
    two_sided = {g: 0 for g in world.goods}
    samples = {g: 0 for g in world.goods}
    crossed = 0
    for d in range(days):
        world.day += 1
        for day, effect in [e for e in world._events if e[0] == world.day]:
            effect(world)
        world._events = [e for e in world._events if e[0] != world.day]
        live = rules.week1 if world.day < 8 else rules.week1 + rules.week2
        for _ in range(world.ticks_per_day):
            world.step()
            for g in live:
                samples[g] += 1
                b = world.books[g]
                bid, ask = b.best_bid(), b.best_ask()
                if bid is not None and ask is not None:
                    two_sided[g] += 1
                    if bid >= ask:
                        crossed += 1
        world._close_day()

    tpd = world.ticks_per_day
    stu = {s.agent_id for s in students}
    kinds = {"student->NPC": 0, "NPC->student": 0, "student-student": 0, "NPC-NPC": 0}
    prints = {k: 0 for k in kinds}
    by_week = {1: dict(kinds), 2: dict(kinds)}
    for tick, g, price, qty, b, s in world.tape:
        k = ("student-student" if b in stu and s in stu else "student->NPC" if s in stu
             else "NPC->student" if b in stu else "NPC-NPC")
        kinds[k] += qty
        prints[k] += 1
        by_week[min(2, (tick - 1) // tpd // 7 + 1)][k] += qty
    stu_units = sum(v for k, v in kinds.items() if k != "NPC-NPC")
    stu_prints = sum(v for k, v in prints.items() if k != "NPC-NPC")
    firsts = [s for s in students if s.first_session_tick is not None]
    waits = [(s.first_sale_tick - s.first_session_tick) / tpd * 24
             for s in firsts if s.first_sale_tick is not None]
    closes = {g: world.closes(g) for g in world.goods}

    def per_effort(pred) -> float:
        """Coppers earned per effort by the students matching `pred`, counting
        what they still hold at the last close (work done but not yet sold)."""
        ss = [s for s in students if pred(s)]
        eff = sum(s.effort_spent for s in ss)
        held = sum((s.have(g) + s.escrow.get(g, 0)) * (world.last_close(g) or 0)
                   for s in ss for g in world.goods)
        return (sum(s.revenue for s in ss) + held) / eff if eff else float("nan")

    coins = sorted(s.coins for s in students)
    return {
        "regime": regime, "n": n, "days": days,
        "units_per_student_day": stu_units / n / days,
        "wk1_units_per_student_day": sum(v for k, v in by_week[1].items() if k != "NPC-NPC") / n / 7,
        "wk2_units_per_student_day": sum(v for k, v in by_week[2].items() if k != "NPC-NPC") / n / 7,
        "prints_per_student_day": stu_prints / n / days,
        "all_prints_per_hour": sum(prints.values()) / days / 24,
        "share": {k: (v / stu_units if stu_units else 0) for k, v in kinds.items() if k != "NPC-NPC"},
        "npc_npc_units_per_day": kinds["NPC-NPC"] / days,
        "two_sided": sum(two_sided.values()) / max(1, sum(samples.values())),
        "crossed_ticks": crossed,
        "tap_fill_units": sum(s.tap_units_filled for s in students) / max(1, sum(s.tap_units for s in students)),
        "tap_any_fill": sum(s.taps_filled for s in students) / max(1, sum(s.taps for s in students)),
        "sold_in_first_session": sum(1 for s in firsts if s.sold_first_session) / max(1, len(firsts)),
        "never_sold": sum(1 for s in students if s.first_sale_tick is None),
        "median_wait_h": sorted(waits)[len(waits) // 2] if waits else None,
        "day1_revenue": sum(s.day_revenue.get(1, 0) for s in students) / n,
        "coins_end": sum(s.coins for s in students) / n,
        "coins_median": coins[len(coins) // 2],
        "coins_min_max": (coins[0], coins[-1]),
        "market_revenue_per_student_day": sum(s.revenue for s in students) / n / days,
        "wk1_revenue_per_student_day": sum(v for s in students for d, v in s.day_revenue.items() if d <= 7) / n / 7,
        "wk2_revenue_per_student_day": sum(v for s in students for d, v in s.day_revenue.items() if d > 7) / n / 7,
        "spent_per_student_day": sum(s.spent for s in students) / n / days,
        "revenue_per_effort": sum(s.revenue for s in students) / max(1, sum(s.effort_spent for s in students)),
        "per_effort_makers": per_effort(lambda s: s.maker),
        "per_effort_gatherers": per_effort(lambda s: not s.maker),
        "effort_spent_per_student_day": sum(s.effort_spent for s in students) / n / days,
        "unsold_raw_per_student": sum(s.have(g) + s.escrow.get(g, 0) for s in students
                                      for g in SPECIALTIES) / n,
        "closes": closes,
        "world": world,
        "students": students,
        "student_ids": stu,
    }


LINES = [
    ("units traded / student / day (students' trades)", "units_per_student_day", None, "{:.1f}"),
    ("   week 1 only", "wk1_units_per_student_day", None, "{:.1f}"),
    ("   week 2 only", "wk2_units_per_student_day", None, "{:.1f}"),
    ("fills / student / day", "prints_per_student_day", None, "{:.1f}"),
    ("tape prints / hour, whole market (incl. town-town)", "all_prints_per_hour", None, "{:.1f}"),
    ("share student->town", "share", "student->NPC", "{:.0%}"),
    ("share town->student", "share", "NPC->student", "{:.0%}"),
    ("share student-student", "share", "student-student", "{:.0%}"),
    ("book two-sided (share of good-ticks)", "two_sided", None, "{:.0%}"),
    ("good-ticks the book rested CROSSED", "crossed_ticks", None, "{:.0f}"),
    ("'sell now' units that filled", "tap_fill_units", None, "{:.0%}"),
    ("'sell now' taps with any fill", "tap_any_fill", None, "{:.0%}"),
    ("students who sold in their FIRST session", "sold_in_first_session", None, "{:.0%}"),
    ("students who never sold in 14 days", "never_sold", None, "{:.1f}"),
    ("median hours first session -> first sale", "median_wait_h", None, "{:.1f}"),
    ("day-1 market revenue / student (coppers)", "day1_revenue", None, "{:.0f}"),
    ("market revenue / student / day", "market_revenue_per_student_day", None, "{:.0f}"),
    ("   week 1 only", "wk1_revenue_per_student_day", None, "{:.0f}"),
    ("   week 2 only", "wk2_revenue_per_student_day", None, "{:.0f}"),
    ("spent on the exchange / student / day", "spent_per_student_day", None, "{:.0f}"),
    ("coins / student at day 14, mean (start 200)", "coins_end", None, "{:.0f}"),
    ("coins / student at day 14, median", "coins_median", None, "{:.0f}"),
    ("coppers per effort, students who climb the chain", "per_effort_makers", None, "{:.1f}"),
    ("coppers per effort, students who only gather", "per_effort_gatherers", None, "{:.1f}"),
    ("effort put to use / student / day", "effort_spent_per_student_day", None, "{:.1f}"),
    ("unsold raw units / student at day 14", "unsold_raw_per_student", None, "{:.0f}"),
]


def main(argv: list[str]) -> None:
    import statistics

    seeds = [7, 13, 42, 101, 202]
    regimes = ["v1", "v1+tick", "v2", "v2+meals"]
    if argv:
        regimes = argv[0].split(",")
    for n in (12, 30):
        print(f"\n===== class of {n}, 14 days (week 1 + week 2), mean of {len(seeds)} seeds =====")
        rows = {reg: [run(reg, n, sd) for sd in seeds] for reg in regimes}

        def m(reg, key, sub=None):
            vals = [(r[key][sub] if sub else r[key]) for r in rows[reg]]
            vals = [v for v in vals if v is not None and v == v]
            return statistics.mean(vals) if vals else float("nan")

        print(f"{'':<52}" + "".join(f"{r:>12}" for r in regimes))
        for label, key, sub, fmt in LINES:
            print(f"{label:<52}" + "".join(f"{fmt.format(m(r, key, sub)):>12}" for r in regimes))
        for reg in regimes:
            r = rows[reg][0]
            print(f"  [{reg}] seed {seeds[0]} daily closes:")
            for g in ("grain", "wool", "fish", "flour", "bread", "garments"):
                print(f"     {g:<9}", " ".join("-" if c is None else str(c) for c in r["closes"][g]))


if __name__ == "__main__":
    import sys

    main(sys.argv[1:])
