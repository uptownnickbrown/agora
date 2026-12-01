/* Workshop & Fields fixtures: the catalog, a board of going prices and four
   merchants (a first-day newcomer, a mid-course one, a tycoon with a busy
   town of works, and one who is skint and spent). The Lab and the offline
   mock read these; nothing here touches the API. */
import { fixtureState } from "../../fixtures";
import type { GameState } from "../../types";
import { CATALOG_RAW } from "./catalogData";
import type { Board, BoardGood, Catalog, MealStatus } from "./types";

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

export function fixtureBoard(week: number, held: Record<string, number> = {}): Board {
  const goods: BoardGood[] = fixtureCatalog(week).goods.filter((g) => g.unlocked).map((g) => {
    const [going, close] = PRICES[g.id] || [g.anchor, g.anchor];
    return {
      id: g.id, name: g.name, tier: g.tier, going, last_close: close,
      change_pct: Math.round(((going - close) / close) * 1000) / 10,
      spark: [close * 0.95, close * 1.02, close, close * 1.04, close].map(Math.round),
      best_buy: Math.max(1, going - 1), best_sell: going + 1, held: held[g.id] || 0, tags: [], volume_today: 6,
    };
  });
  return { day: week * 7 - 3, week, goods };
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

export type WorkshopScenario = "fresh" | "mid" | "tycoon" | "spent";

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

export function scenarioState(k: WorkshopScenario): GameState {
  const s = SCENARIOS[k].state();
  return { ...s, effort_cap: 40 };
}
