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
  spark: number[]; best_buy: number | null; best_sell: number | null; held: number; tags: string[]; volume_today: number;
}
export interface Board { day: number; week: number; goods: BoardGood[] }
export interface MealStatus {
  meals_today: number; meals_left: number; meals_per_day: number; effort_per_meal: number;
  effort: number; effort_cap: number; goods: string[]; held: Record<string, number>;
}
export interface GatherResult { gathered: number; good_id: string; effort_left: number; rolls: number[]; bumpers: number }
export interface MealResult { good_id: string; effort_gained: number; effort: number; meals_today: number; meals_left: number }

/** A tab of the place. */
export type Tab = "fields" | "bench" | "works" | "kitchen";
