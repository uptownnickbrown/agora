/* Workshop & Fields: the shapes of GET /catalog, /market/board and /meal
   (design/ECON.md section 4). Only what this place reads is typed. */

export interface CatGood {
  id: string; name: string; tier: string; unlock_week: number; unlocked: boolean;
  anchor: number; gatherable: boolean; license_required: boolean; meal: boolean;
}
export interface CatRecipe {
  output: string; inputs: Record<string, number>; effort: number; out_qty: number;
  unlock_week: number; unlocked: boolean; license_required: boolean;
}
export interface CatTier { tier: number; build_cost: number; output_per_day: number; upkeep: number; output_by_workers: number[] }
export interface CatFacility {
  id: string; name: string; output: string; unlock_week: number; unlocked: boolean; max_tier: number;
  smog_per_unit: number; license_required: boolean; inputs: Record<string, number>; tiers: CatTier[];
}
export interface Catalog {
  week: number; day: number;
  goods: CatGood[]; recipes: CatRecipe[]; facilities: CatFacility[];
  balance: Record<string, number>;
  aptitude_goods: string[];
}
export interface BoardGood {
  id: string; name: string; tier: string; going: number; last_close: number | null; change_pct: number;
  /** best_buy is what the Market pays now; best_sell is what stalls sell at now */
  spark: number[]; best_buy: number | null; best_sell: number | null; held: number; tags: string[]; volume_today: number;
}
export interface Board { day: number; week: number; goods: BoardGood[] }
export interface MealStatus {
  meals_today: number; meals_left: number; meals_per_day: number; effort_per_meal: number;
  effort: number; effort_cap: number; goods: string[]; held: Record<string, number>;
}
/** The rent block of GET /shop/front. `tonight` is THE figure for tonight's
    rent (fixed part plus the landlord's share of today's takings so far), the
    same one the Shop's landlord card and the dawn bill read. `starts` is set
    only before the shop has ever stocked a shelf (no rent is charged till then). */
export interface RentTonight { fixed: number; share_pct: number; takings: number; share: number; due: number; so_far?: boolean; line?: string }
export interface ShopRent { per_day: number; front?: string; starts?: string | null; fixed?: number; share_pct?: number; tonight?: RentTonight | null }
export interface GatherResult { gathered: number; good_id: string; effort_left: number; rolls: number[]; bumpers: number }
export interface MealResult { good_id: string; effort_gained: number; effort: number; meals_today: number; meals_left: number }

/** As much of GET /markets/{good}/lane as this place reads: the visible book,
    so a pile can be valued by walking the buyers and not at the going price. */
export interface LaneRowLite { owner: { name: string; mine?: boolean }; price: number; qty: number }
export interface LaneLite {
  good_id: string; going: number;
  buyers?: LaneRowLite[]; stalls?: LaneRowLite[];
  curve: { asks: [number, number][]; bids: [number, number][] };
  my_orders?: { side: "buy" | "sell"; price: number; remaining: number }[];
  rules?: { tax?: number };
}

/** A tab of the place. */
export type Tab = "fields" | "bench" | "works" | "kitchen";
