/* A tiny stand-in server for the Lab: the same replies the real routes give,
   applied to the store's fixture state, so every button in the Workshop can
   be pressed with no backend. Never imported by the live path except through
   data.ts, which only calls it while the store says it is offline. */
import { useGame } from "../../store";
import type { GameState } from "../../types";
import type { Catalog, GatherResult, MealResult, MealStatus } from "./types";

let eaten = 0;
export const resetMock = (n = 0) => { eaten = n; };

const read = () => useGame.getState().state as GameState;
const write = (s: GameState) => useGame.setState({ state: s });
const fail = (m: string): never => { throw new Error(m); };

function pay(s: GameState, coins: number) {
  if (s.player.coins < coins) fail("You do not have enough coppers for that.");
  s.player.coins -= coins;
}

export const mock = {
  gather(cat: Catalog, good: string, effort: number): GatherResult {
    const s = structuredClone(read());
    if (effort > s.player.effort) fail("You do not have that much effort.");
    // the same roll the server makes: the whole part is sure, the fraction is a
    // chance of one more, and one swing in twelve is a bumper (doubled)
    const apt = s.goods.find((g) => g.id === good)?.aptitude;
    const y = ((s.world as unknown as { market_rules?: { yields?: Record<string, { mult?: number }> } }).market_rules?.yields || {})[good];
    const per = (apt ? cat.balance.aptitude_multiplier : cat.balance.gather_yield_per_effort) * (y?.mult ?? 1);
    const whole = Math.floor(per), frac = per - whole;
    const rolls: number[] = []; let bumpers = 0;
    for (let i = 0; i < effort; i++) {
      let units = whole + (frac && Math.random() < frac ? 1 : 0);
      if (Math.random() < (cat.balance.gather_bumper_chance_bp ?? 800) / 10000) { units *= cat.balance.gather_bumper_mult ?? 2; bumpers += 1; }
      rolls.push(units);
    }
    const total = rolls.reduce((a, b) => a + b, 0);
    s.player.effort -= effort;
    s.inventory[good] = (s.inventory[good] || 0) + total;
    write(s);
    return { gathered: total, good_id: good, effort_left: s.player.effort, rolls, bumpers };
  },

  craft(cat: Catalog, output: string, runs: number) {
    const s = structuredClone(read());
    const r = cat.recipes.find((x) => x.output === output);
    if (!r) fail(`No recipe for ${output}.`);
    if (r!.effort * runs > s.player.effort) fail("You do not have enough effort for that.");
    for (const [g, n] of Object.entries(r!.inputs)) if ((s.inventory[g] || 0) < n * runs) fail(`You need ${n * runs} ${g}.`);
    for (const [g, n] of Object.entries(r!.inputs)) s.inventory[g] -= n * runs;
    s.player.effort -= r!.effort * runs;
    s.inventory[output] = (s.inventory[output] || 0) + r!.out_qty * runs;
    write(s);
    return { crafted: r!.out_qty * runs, good_id: output, effort_left: s.player.effort };
  },

  mealStatus(): MealStatus {
    const s = read();
    return {
      meals_today: eaten, meals_left: Math.max(0, 2 - eaten), meals_per_day: 2, effort_per_meal: 5,
      effort: s.player.effort, effort_cap: s.effort_cap, goods: ["bread", "fish"],
      held: { bread: s.inventory.bread || 0, fish: s.inventory.fish || 0 },
    };
  },

  eat(good: string): MealResult {
    const s = structuredClone(read());
    if (eaten >= 2) fail("You have had your 2 meals today; the next sitting is tomorrow.");
    if (s.player.effort >= s.effort_cap) fail("You are already full of beans; spend some effort first.");
    if ((s.inventory[good] || 0) < 1) fail(`You have no ${good} to eat.`);
    s.inventory[good] -= 1;
    const before = s.player.effort;
    s.player.effort = Math.min(s.effort_cap, before + 5);
    eaten += 1;
    write(s);
    return { good_id: good, effort_gained: s.player.effort - before, effort: s.player.effort, meals_today: eaten, meals_left: 2 - eaten };
  },

  build(cat: Catalog, kind: string) {
    const s = structuredClone(read());
    const f = cat.facilities.find((x) => x.id === kind);
    if (!f) fail("Unknown works.");
    pay(s, f!.tiers[0].build_cost);
    const id = `mock-${Date.now()}`;
    s.facilities.push({ id, kind, tier: 1, workers: 0, scrubber: false, name: f!.name, output: f!.output, output_per_day: f!.tiers[0].output_per_day, upkeep: f!.tiers[0].upkeep });
    write(s);
    return { facility_id: id, kind, tier: 1 };
  },

  upgrade(cat: Catalog, id: string) {
    const s = structuredClone(read());
    const fac = s.facilities.find((x) => x.id === id);
    if (!fac) fail("Works not found.");
    const f = cat.facilities.find((x) => x.id === fac!.kind)!;
    if (fac!.tier >= f.max_tier) fail("Already at the top tier.");
    pay(s, f.tiers[fac!.tier].build_cost);
    fac!.tier += 1;
    fac!.output_per_day = f.tiers[fac!.tier - 1].output_per_day;
    fac!.upkeep = f.tiers[fac!.tier - 1].upkeep;
    write(s);
    return { facility_id: id, tier: fac!.tier };
  },

  hire(cat: Catalog, id: string, workers: number) {
    const s = structuredClone(read());
    const fac = s.facilities.find((x) => x.id === id);
    if (!fac) fail("Works not found.");
    fac!.workers = workers;
    write(s);
    return { facility_id: id, workers };
  },

  scrubber(cat: Catalog, id: string) {
    const s = structuredClone(read());
    const fac = s.facilities.find((x) => x.id === id);
    if (!fac) fail("Works not found.");
    pay(s, cat.balance.scrubber_cost);
    fac!.scrubber = true;
    write(s);
    return { facility_id: id, scrubber: true };
  },
};
