/* Market Square: the shapes of the economy endpoints (S/design/ECON.md §4). */

export type Side = "sell" | "buy";
export type FaceKind = "player" | "townsfolk" | "caravan";

export interface Face {
  id?: string;
  name: string;
  kind: FaceKind;
  /** an asset slot: avatars/a05, folk/monk, npc/caravan_vex */
  portrait?: string | null;
  mine?: boolean;
}

export interface BoardGood {
  id: string; name: string; tier: string;
  going: number; last_close: number | null; change_pct: number;
  spark: number[];
  best_buy: number | null; best_sell: number | null;
  held: number; my_stalls: number; tags: string[]; volume_today: number;
  /** Stage 5 "one price of record": the units-weighted average of a day's deals, the
      figure forecasts are judged on. Absent on older servers; null before any deal. */
  day_price?: number | null;
  day_price_yesterday?: number | null;
  /** with the day price: yesterday's raw last trade (`last_close` is then the day price) */
  last_print?: number | null;
}
export interface BoardNews { kind: string; title: string; day: number }
export interface Board { day: number; week: number; goods: BoardGood[]; news: BoardNews[] }

export interface LaneRow { owner: Face; price: number; qty: number }
export interface MyOrder { id: string; side: Side; price: number; remaining: number; expires_day: number }
export interface LaneRules { ceiling: number | null; floor: number | null; tax: number; subsidy: number }
export interface Lane {
  good_id: string; name: string; tier: string;
  going: number; last_close: number | null; change_pct: number;
  best_buy: number | null; best_sell: number | null;
  stalls: LaneRow[]; buyers: LaneRow[];
  curve: { asks: [number, number][]; bids: [number, number][] };
  my_orders: MyOrder[];
  held: number;
  today: { volume: number; high: number | null; low: number | null; last: number | null };
  rules: LaneRules;
  /** Under a binding Crown cap (when the server sends it): units wanted at the cap right now,
      units of buyers who gave up today, and units offered at or under it. The lane counts
      the buyers it can see when this is absent. */
  shortage?: { waiting?: number | null; gave_up?: number | null; offered?: number | null } | null;
  /** coppers the Crown pays per unit a maker gathers or crafts (paid at production, never on a sale) */
  subsidy_per_made?: number;
  tags: string[];
  recent: { price: number; qty: number; secs_ago: number }[];
  /** On a Stage 5 server `close` is that day's DAY PRICE and `print` its raw last trade. */
  history: { day: number; close: number | null; volume: number; print?: number | null }[];
  /** as on the board, when the server sends it (the Market copies it in from the board otherwise) */
  day_price?: number | null;
  day_price_yesterday?: number | null;
  last_print?: number | null;
}

export interface Fill { price: number; qty: number; with: Face }
export interface OrderResult {
  order_id: string | null;
  status: "filled" | "open" | "unfilled" | "suppressed";
  fills: Fill[];
  filled_qty: number;
  coins_delta: number;
}
export interface OrderBody { good_id: string; side: Side; qty: number; price: number | null; ttl_days?: number }

export interface CatalogGood {
  id: string; name: string; tier: string; unlock_week: number; unlocked: boolean;
  anchor?: number; license_required?: boolean; meal?: boolean;
}

/** One line of the "just now" tape. */
export interface Deal { id: string; good: string; price: number; qty: number; at: number; fresh?: boolean }

/** Who the viewer is, as far as the market cares. */
export interface Me { name: string; portrait?: string | null; coins: number; secsToClose?: number | null; licenses?: string[] }
