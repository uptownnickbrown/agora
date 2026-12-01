/* The Docks: shapes the screens use. api.ts turns whatever the server sent
   into these, so no screen touches a field that might be missing. */
export type Water = "shallows" | "deep";
export type Band = "teeming" | "steady" | "thinning" | "scarce" | "bare";
export type SizeClass = "minnow" | "keeper" | "prize";
export type Bite = "light" | "firm" | "heavy";

export interface FishRow {
  index: number;
  species: string;
  species_id: string;
  weight: number;          // 100 = one pound on the card
  size_class: SizeClass;
  art: string;             // "fish/ledger_carp"
  trophy: string | null;
  released: boolean;
  new_species: boolean;
}

export interface Harbour {
  stock: number;
  capacity: number;
  share: number;           // 0..1
  band: Band;
  direction: "rising" | "steady" | "falling";
  since_dawn: number;
  trend: { day: number; share: number; low: number; live?: boolean }[];
  shadows: number;         // 0..12
  hint: string;
}

export interface WaterInfo {
  id: Water;
  name: string;
  blurb: string;
  cost: number;
  hit_pct: number;
  expected_fish: number;
  most: number;
  trophy_pct: number;
  species: string[];
}

export interface Who { player_id: string | null; merchant: string; shop_name: string; portrait: string | null }
export interface Haul {
  day: number; qty: number; weight: number; water: Water; trophy: string | null; released: number;
  species: string[]; mine: boolean; player: Who;
}
export interface Steward { released: number; tier: { name: string; floor: number } | null; mine: boolean; player: Who }
export interface StewardView { released: number; tier: { name: string; floor: number } | null; next: { name: string; at: number; to_go: number } | null }

export interface LogEntry {
  species_id: string; name: string; art: string; note: string; discovered: boolean;
  count: number; best_weight: number; first_day: number | null; waters: Water[];
}
export interface Trophy { name: string; art: string; species_id: string; weight: number; day: number; water: Water; released: boolean }

export interface DocksState {
  day: number;
  week: number;
  closed: boolean;
  quota: { per_player_per_day: number; kept_today: number; left: number } | null;
  harbour: Harbour;
  waters: WaterInfo[];
  effort: { have: number; cost: number; casts: number };
  class_today: { casts: number; anglers: number; caught: number; released: number; kept: number };
  hauls: Haul[];
  hauls_yesterday: Haul[];
  stewards: Steward[];
  mine: {
    casts_today: number; kept_today: number; caught_today: number; released_today: number;
    fish_in_pack: number; lifetime_fish: number; lifetime_casts: number; best_weight: number;
    steward: StewardView; trophies: Trophy[]; collection: LogEntry[]; species_found: number; species_total: number;
  };
  meal: { effort_per_meal: number; meals_per_day: number };
}

export interface CastResult {
  catch_id: string;
  water: Water;
  qty: number;
  weight: number;
  fish: FishRow[];
  trophy: string | null;
  new_species: string[];
  bite_ms: number;
  nibbles: number;
  strike_ms: number;
  bite: Bite;
  personal_best: boolean;
  miss_flavor: string | null;
  stock_hint: string;
  harbour: { share: number; band: Band; shadows: number };
  effort: number;
  casts_today: number;
}

export interface ReleaseResult {
  released: number;
  indices: number[];
  fish: FishRow[];
  steward: StewardView;
  achievement: { id: string; name: string } | null;
  harbour: Harbour;
  fish_in_pack: number;
}

export interface MealResult { effort_gained: number; effort: number; meals_left: number }

export interface DocksApi {
  state(): Promise<DocksState>;
  cast(water: Water): Promise<CastResult>;
  release(catchId: string, indices?: number[]): Promise<ReleaseResult>;
  eat(): Promise<MealResult>;
}
