/* Workshop & Fields fixtures: the catalog, a board of going prices and four
   merchants (a first-day newcomer, a mid-course one, a tycoon with a busy
   town of works, and one who is skint and spent). The Lab and the offline
   mock read these; nothing here touches the API. */
import { fixtureState } from "../../fixtures";
import type { GameState } from "../../types";
import { CATALOG_RAW } from "./catalogData";
import type { Board, BoardGood, Catalog, LaneLite, MealStatus } from "./types";

export function fixtureCatalog(week: number, day = week * 7 - 3): Catalog {
  const c = CATALOG_RAW;
  return {
    week, day,
    goods: c.goods.map((g: any) => ({ ...g, unlocked: g.unlock_week <= week })),
    recipes: c.recipes.map((r: any) => ({ ...r, unlocked: r.unlock_week <= week })),
    facilities: c.facilities.map((f: any) => ({ ...f, unlocked: f.unlock_week <= week })),
    balance: c.balance,
    aptitude_goods: c.aptitude_goods,
  };
}

const PRICES: Record<string, [number, number]> = {
  grain: [7, 6], wood: [6, 6], wool: [8, 7], fish: [52, 49], herbs: [25, 23], ore: [27, 28],
  flour: [98, 91], lumber: [70, 71], cloth: [82, 78], medicine: [142, 150], iron: [118, 112],
  bread: [209, 158], garments: [164, 160], tapestries: [273, 255], tools: [290, 281], glowdye: [430, 410],
};

/** Lab-only knobs riding on a fixture world: a leased front (rent with a share)
    and a thin Market (nobody buying some goods, no stall selling others). */
export interface LabKnobs { lab_front?: "front_fine" | "front_grand"; lab_thin?: { no_buyer?: string[]; no_stall?: string[] } }
export const labKnobs = (s: GameState | null | undefined): LabKnobs => ((s?.world ?? {}) as unknown as LabKnobs);

export function fixtureBoard(week: number, held: Record<string, number> = {}, thin: LabKnobs["lab_thin"] = undefined): Board {
  const goods: BoardGood[] = fixtureCatalog(week).goods.filter((g) => g.unlocked).map((g) => {
    const [going, close] = PRICES[g.id] || [g.anchor, g.anchor];
    return {
      id: g.id, name: g.name, tier: g.tier, going, last_close: close,
      change_pct: Math.round(((going - close) / close) * 1000) / 10,
      spark: [close * 0.95, close * 1.02, close, close * 1.04, close].map(Math.round),
      // the same two live numbers as the fixture lane's top rungs: the keenest buyer and the cheapest stall
      best_buy: thin?.no_buyer?.includes(g.id) ? null : going,
      best_sell: thin?.no_stall?.includes(g.id) ? null : Math.max(going + 1, Math.round(going * 1.06)), held: held[g.id] || 0, tags: [], volume_today: 6,
    };
  });
  return { day: week * 7 - 3, week, goods };
}

/** A pretend book for the Lab, shaped like the town's: buyers step down 6% a
    rung from just under the going price and get deeper as they get cheaper,
    stalls step up from just over it. */
export function fixtureLane(good: string, week: number, thin: LabKnobs["lab_thin"] = undefined): LaneLite {
  const [going] = PRICES[good] || [fixtureCatalog(week).goods.find((g) => g.id === good)?.anchor ?? 10, 0];
  const cheap = going < 40;
  const folk = ["Mother Brioche", "Big Osk", "Father Quill", "Marta", "Bess Brine", "Little Pim"];
  const bids: [number, number][] = [], asks: [number, number][] = [];
  let p = going, k = 0;
  while (p >= 1 && bids.length < 14) {
    bids.push([p, cheap ? [8, 6, 9, 14, 21, 27, 55, 129][Math.min(k, 7)] : 1 + Math.floor(k / 4)]);
    const next = Math.min(p - 1, Math.round(p * 0.94)); p = next; k += 1;
  }
  p = Math.max(going + 1, Math.round(going * 1.06)); k = 0;
  while (asks.length < 12) { asks.push([p, cheap ? 3 + k : 1 + Math.floor(k / 3)]); p = Math.max(p + 1, Math.round(p * 1.06)); k += 1; }
  if (thin?.no_buyer?.includes(good)) bids.length = 0;
  if (thin?.no_stall?.includes(good)) asks.length = 0;
  return {
    good_id: good, going,
    buyers: bids.map(([price, qty], i) => ({ owner: { name: folk[i % folk.length] }, price, qty })),
    stalls: asks.map(([price, qty], i) => ({ owner: { name: i % 2 ? "Old Tam" : "Grandmother Vex" }, price, qty })),
    curve: { asks, bids }, my_orders: [], rules: { tax: 0 },
  };
}

export function fixtureMeal(state: GameState, eaten = 0): MealStatus {
  return {
    meals_today: eaten, meals_left: Math.max(0, 2 - eaten), meals_per_day: 2, effort_per_meal: 5,
    effort: state.player.effort, effort_cap: state.effort_cap, goods: ["bread", "fish"],
    held: { bread: state.inventory.bread || 0, fish: state.inventory.fish || 0 },
  };
}

function goodsFor(week: number, aptitude: string): GameState["goods"] {
  return fixtureCatalog(week).goods.filter((g) => g.unlocked).map((g) => ({
    id: g.id, name: g.name, tier: g.tier, gatherable: g.gatherable, license_required: g.license_required, aptitude: g.id === aptitude,
  }));
}

/** fixtureState deep-merges objects, so a pack is set after the merge. */
function mk(over: Parameters<typeof fixtureState>[0], inventory: Record<string, number>): GameState {
  const s = fixtureState(over);
  s.inventory = inventory;
  return s;
}

export type WorkshopScenario = "fresh" | "mid" | "tycoon" | "spent" | "drought" | "rains" | "bumper" | "leased" | "thin";

export const SCENARIOS: Record<WorkshopScenario, { label: string; week: number; state: () => GameState }> = {
  fresh: {
    label: "First morning (week 1)", week: 1,
    state: () => mk({
      world: { week: 1, day: 1, smog: null, conditions: [] },
      player: { coins: 200, effort: 20, aptitude: "grain", renown: 0 },
      goods: goodsFor(1, "grain"),
      facilities: [], open_orders: [], licenses: [],
    }, { grain: 30, wood: 30, wool: 30 }),
  },
  mid: {
    label: "Mid-course (week 4)", week: 4,
    state: () => mk({
      world: { week: 4, day: 24, smog: null, conditions: [] },
      player: { coins: 1284, effort: 26, aptitude: "wool" },
      goods: goodsFor(4, "wool"),
      facilities: [
        { id: "f1", kind: "loom", tier: 1, workers: 1, scrubber: false, name: "Loom", output: "cloth", output_per_day: 4, upkeep: 60 },
        { id: "f2", kind: "pasture", tier: 1, workers: 0, scrubber: false, name: "Pasture", output: "wool", output_per_day: 12, upkeep: 12 },
      ],
      licenses: [],
    }, { wool: 14, cloth: 6, garments: 3, bread: 2, fish: 1, grain: 5, flour: 1, herbs: 4, ore: 1 }),
  },
  tycoon: {
    label: "Tycoon (week 6)", week: 6,
    state: () => mk({
      world: { week: 6, day: 38, smog: 260, conditions: [] },
      player: { coins: 18240, effort: 38, aptitude: "wool", renown: 2200 },
      goods: goodsFor(6, "wool"),
      facilities: [
        { id: "t1", kind: "pasture", tier: 3, workers: 6, scrubber: false, name: "Pasture", output: "wool", output_per_day: 54, upkeep: 80 },
        { id: "t2", kind: "loom", tier: 2, workers: 8, scrubber: true, name: "Loom", output: "cloth", output_per_day: 10, upkeep: 150 },
        { id: "t3", kind: "tailor", tier: 2, workers: 3, scrubber: false, name: "Tailor Shop", output: "garments", output_per_day: 10, upkeep: 250 },
        { id: "t4", kind: "mill", tier: 1, workers: 0, scrubber: false, name: "Mill", output: "flour", output_per_day: 4, upkeep: 60 },
        { id: "t5", kind: "bakery", tier: 1, workers: 2, scrubber: false, name: "Bakery", output: "bread", output_per_day: 4, upkeep: 100 },
        { id: "t6", kind: "herb_garden", tier: 2, workers: 2, scrubber: false, name: "Herb Garden", output: "herbs", output_per_day: 10, upkeep: 36 },
      ],
      licenses: ["glowdye"],
    }, { wool: 80, cloth: 22, garments: 14, bread: 6, fish: 3, grain: 6, flour: 0, herbs: 12, ore: 9, iron: 3, lumber: 8, wood: 10, medicine: 5, tapestries: 2, tools: 1 }),
  },
  drought: {
    label: "A grain farmer in a drought (week 4)", week: 4,
    state: () => {
      const s = mk({
        world: { week: 4, day: 25, smog: null, conditions: [{ kind: "drought", title: "Drought! The fields crack and the grain withers.", goods: ["grain"], since_day: 24, until_day: 28, art: "events/drought" }] },
        player: { coins: 2200, effort: 22, aptitude: "grain" },
        goods: goodsFor(4, "grain"),
        facilities: [
          { id: "d1", kind: "farm", tier: 1, workers: 5, scrubber: false, name: "Farm Plot", output: "grain", output_per_day: 12, upkeep: 12 },
          { id: "d2", kind: "mill", tier: 1, workers: 0, scrubber: false, name: "Mill", output: "flour", output_per_day: 4, upkeep: 60 },
        ],
        licenses: [],
      }, { grain: 9, bread: 1, wood: 12 });
      (s.world as unknown as { market_rules: unknown }).market_rules = { yields: { grain: { mult: 0.45, until: 28 } } };
      return s;
    },
  },
  rains: {
    label: "The morning the drought broke (week 4)", week: 4,
    state: () => mk({
      world: { week: 4, day: 26, smog: null, conditions: [] },
      player: { coins: 1900, effort: 30, aptitude: "grain" },
      goods: goodsFor(4, "grain"),
      facilities: [], licenses: [],
    }, { grain: 4, wood: 12 }),
  },
  bumper: {
    label: "A bumper season for wool (week 3)", week: 3,
    state: () => {
      const s = mk({
        world: { week: 3, day: 17, smog: null, conditions: [] },
        player: { coins: 700, effort: 24, aptitude: "wool" },
        goods: goodsFor(3, "wool"),
        facilities: [], licenses: [],
      }, { wool: 6, grain: 2 });
      (s.world as unknown as { market_rules: unknown }).market_rules = { yields: { wool: { mult: 1.5, until: 20 } } };
      return s;
    },
  },
  leased: {
    label: "A Fine Front, trading today (week 4)", week: 4,
    state: () => {
      const s = SCENARIOS.mid.state();
      (s.world as unknown as LabKnobs).lab_front = "front_fine";
      return s;
    },
  },
  thin: {
    label: "A thin Market: nobody buying garments, no stall selling cloth (week 4)", week: 4,
    state: () => {
      const s = SCENARIOS.mid.state();
      s.inventory = { ...s.inventory, cloth: 0 };
      (s.world as unknown as LabKnobs).lab_thin = { no_buyer: ["garments", "ore"], no_stall: ["cloth"] };
      return s;
    },
  },
  spent: {
    label: "Spent and skint (week 4)", week: 4,
    state: () => mk({
      world: { week: 4, day: 25, smog: null, conditions: [] },
      player: { coins: 24, effort: 0, aptitude: "grain" },
      goods: goodsFor(4, "grain"),
      facilities: [{ id: "s1", kind: "mill", tier: 1, workers: 0, scrubber: false, name: "Mill", output: "flour", output_per_day: 4, upkeep: 60 }],
      licenses: [],
    }, { grain: 2 }),
  },
};

/** What the server's `state.goods[].yield` says (services/yields.py good_yield), worked out here for the fixtures. */
function withYields(s: GameState): GameState {
  const rules = ((s.world as unknown as { market_rules?: { yields?: Record<string, { mult?: number; until?: number } | null> } }).market_rules?.yields) || {};
  const day = s.world.day;
  s.goods = s.goods.map((g) => {
    if (!g.gatherable) return g;
    const r = rules[g.id];
    const weather = r && typeof r.mult === "number" ? r.mult : 1;
    const per = (g.aptitude ? 3 : 1) * weather;
    const whole = Math.floor(per + 1e-9);
    const name = g.name.toLowerCase();
    const until = r?.until ?? null;
    const note = weather < 1
      ? `The drought has ${name} coming in at ${Math.round(weather * 100)}% of the usual.${until != null ? (until - 1 > day ? ` It lasts through day ${until - 1}.` : " It lifts at tonight's close.") : ""}`
      : weather > 1 ? `A bumper season: ${name} is coming in at ${Math.round(weather * 100)}% of the usual.` : null;
    const for_effort: Record<string, { plain: number; rolled_at_least: number; rolled_at_most: number; rolled_typical: number }> = {};
    for (const n of [1, 5, 10]) for_effort[String(n)] = { plain: Math.round(n * per), rolled_at_least: n * whole, rolled_at_most: n * (whole + (per - whole > 1e-9 ? 1 : 0)) * 2, rolled_typical: Math.round(n * per * 1.1) };
    return { ...g, yield: { good_id: g.id, name: g.name, per_effort: Math.round(per * 100) / 100, weather, aptitude: g.aptitude, note, until_day: weather !== 1 ? until : null, for_effort } } as typeof g;
  });
  return s;
}

export function scenarioState(k: WorkshopScenario): GameState {
  const s = withYields(SCENARIOS[k].state());
  if (k === "rains") (s.world as unknown as { ended_conditions: unknown }).ended_conditions = [{ kind: "drought", title: "The drought has broken.", goods: ["grain"], ended_day: 24 }];
  return { ...s, effort_cap: 40 };
}

/** GET /shop/front's rent block, for the Lab. */
export function fixtureRent(state: GameState) {
  const tier = labKnobs(state).lab_front ?? (state.cosmetics?.includes("front_grand") ? "front_grand" : state.cosmetics?.includes("front_fine") ? "front_fine" : "front_base");
  const fixed = { front_base: 10, front_fine: 35, front_grand: 80 }[tier];
  const share_pct = { front_base: 0, front_fine: 4, front_grand: 8 }[tier];
  // a shop that has traded today: the landlord's share of what it has taken so far
  const takings = (state.player.coins || 0) > 400 ? 2412 : 0;
  const share = Math.floor((takings * share_pct) / 100);
  const due = fixed + share;
  return {
    per_day: fixed, fixed, share_pct, front: tier, starts: takings > 0 ? null : "when the shop first has goods on a shelf",
    tonight: { fixed, share_pct, takings, share, due, so_far: share_pct > 0,
               line: share_pct ? `Rent tonight: ${fixed} + ${share_pct}% of today's ${takings.toLocaleString()} = ${due} so far` : `Rent tonight: ${fixed}` },
  };
}
