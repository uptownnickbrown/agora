/* The shop's wire types (design/SHOP_SPEC.md, design/SHOP_API.md). Everything
   the screens read goes through shop/api.ts, which fills gaps, so a field the
   server has not shipped yet never crashes a view. */

export type FrontId = "front_base" | "front_fine" | "front_grand";

export interface Perks {
  /** extra customers per rush */
  walk_ins: number;
  /** extra seconds each customer waits */
  patience: number;
  /** extra seconds the rush runs */
  duration: number;
  tip_pct: number;
  streak_start: number;
  overnight_pct: number;
  charm: number;
}

export interface Rival { name: string; portrait?: string | null; price: number }

export interface Shelf {
  good_id: string;
  price: number;
  qty: number;
  sold_total?: number;
  /** the Market's going price */
  going: number;
  rivals: Rival[];
  yesterday?: { sold: number; walked: number; price: number } | null;
}

export interface Stockable { good_id: string; held: number; going: number }

export interface HistoryDay { day: number; price: number; sold: number; walked: number }

export interface RushSummary {
  session_id?: string | null; revenue: number; units: number; walked?: number; stars: number; best_streak?: number; renown?: number;
  /** false while Pip's question is still waiting */
  answered?: boolean;
}

export interface Front {
  owner: { name: string; shop_name: string; portrait?: string | null; rank?: string | null };
  front: FrontId;
  equipped: string[];
  slots: { open: number; used: number };
  perks: Perks;
  shelves: Shelf[];
  stockable: Stockable[];
  rush: { available: boolean; reason?: string | null; used_today: number; limit: number; open_session_id: string | null; last: RushSummary | null };
  history: Record<string, HistoryDay[]>;
  /** only with the weather vane: which way tomorrow leans, per good */
  forecast: { good_id: string; mood: "up" | "down" | "flat" }[];
}

/* ───────── the rush ───────── */

export type CustomerType = "regular" | "thrifty" | "flush" | "shopper" | "caravan";
export type OpeningKind = "buy" | "offer" | "rival" | "walk";
export type RushAction = "ring" | "take" | "halfway" | "firm" | "match" | "next";
export type Mood = "steal" | "happy" | "grumble" | "walk";

export interface Opening {
  kind: OpeningKind;
  line: string;
  offer?: number | null;
  /** the midpoint the server would settle "meet halfway" at, when it says so */
  halfway?: number | null;
  rival?: { name: string; price: number; portrait?: string | null } | null;
  mood?: Mood | null;
}

export interface Customer {
  i: number;
  name: string;
  portrait?: string | null;
  type: CustomerType;
  type_label: string;
  good_id: string;
  qty: number;
  patience_s: number;
  /** the tag this customer was shown (their opening was decided against it) */
  tag: number;
  opening: Opening;
}

export interface RushShelf { good_id: string; price: number; qty: number }

export interface RushStart {
  session_id: string;
  duration_s: number;
  /** seconds left on the server's clock (a resumed session) */
  remaining_s?: number | null;
  customers_total: number;
  shelves: RushShelf[];
  perks: Perks;
  customer: Customer | null;
  streak?: number;
  stars?: number;
  revenue?: number;
  resumed?: boolean;
}

export interface ActResult {
  sold: boolean;
  qty: number;
  price: number;
  coins: number;
  mood: Mood;
  line: string;
  tip: number;
}

export interface ActResponse {
  /** null when the bell had already rung: the session closed with nothing settled */
  result: ActResult | null;
  streak: number;
  stars: number;
  /** a star was earned by this sale */
  star?: boolean;
  shelves: RushShelf[];
  customer: Customer | null;
  done: boolean;
  reason?: "bell" | "sold_out" | "no_more" | null;
  remaining_s?: number | null;
}

export interface RevealCustomer {
  name: string;
  portrait?: string | null;
  type: CustomerType;
  good_id: string;
  qty: number;
  budget: number;
  outcome: "bought" | "walked" | "bare";
  paid: number | null;
}

export interface Curve {
  budgets: number[];
  your_tag: number;
  sweet_spot: { price: number; revenue: number };
  your_revenue: number;
}

export interface Question {
  id: string;
  lo_id?: string | null;
  prompt: string;
  choices: string[];
  context?: string | null;
}

export interface Reveal {
  revenue: number;
  units: number;
  walked: number;
  stars: number;
  best_streak: number;
  renown: number;
  tips: number;
  customers: RevealCustomer[];
  curves: Record<string, Curve>;
  question: Question | null;
  /** set once Pip's question has been answered, so a reload does not ask again */
  answered?: { choice: number; correct: boolean } | null;
}

export interface Answer { correct: boolean; explanation: string; mastery?: number | { before?: number; after?: number; score?: number; attempts?: number } | null; correct_index?: number | null }

/* ───────── the kit ───────── */

export interface Perk { kind: string; value: number }

export interface Piece {
  id: string;
  name: string;
  /** which spot on the shopfront it takes (one piece per slot) */
  slot: string;
  /** an asset slot such as "shopkit/cat" (the painting hung on the front, also the thumbnail) */
  asset: string;
  /** false for keepsakes the owner wears: owned and equipped, but not painted on the front */
  onFront: boolean;
  /** the server's own placement, for a piece kit.json does not know */
  place?: { x: number; y: number; w: number; anchor?: string; z?: number } | null;
  perk_text?: string | null;
  price?: number | null;
  earned_by?: string | null;
  perk?: Perk | null;
  blurb?: string | null;
  owned: boolean;
  equipped: boolean;
  affordable: boolean;
  /** a sentence saying why it cannot be had yet, or null */
  locked: string | null;
}

export interface FrontTier { id: FrontId; name?: string; price: number; rank?: string | null; owned: boolean; current?: boolean; locked?: string | null; perk_text?: string | null }

export interface Kit {
  pieces: Piece[];
  slots: { open: number; used: number };
  front: FrontId;
  fronts: FrontTier[];
  perks?: Perks;
}

/* ───────── shop row ───────── */

export interface RowShop {
  player_id: string;
  name: string;
  shop_name: string;
  portrait?: string | null;
  rank?: string | null;
  house?: string | null;
  front: FrontId;
  equipped: string[];
  shelves: { good_id: string; price: number; qty: number }[];
  open: boolean;
  you?: boolean;
}

export interface ShopApi {
  /** true when this is the in-memory stand-in (the Lab) */
  mock: boolean;
  front(): Promise<Front>;
  setShelf(good_id: string, price: number, qty: number): Promise<void>;
  rushStart(): Promise<RushStart>;
  rushAct(body: { session_id: string; i: number; action: RushAction; tag?: { good_id: string; price: number } }): Promise<ActResponse>;
  /** where a session stands: still open (pick it up) or finished (its reveal) */
  rushGet(session_id: string): Promise<{ open: RushStart } | { reveal: Reveal }>;
  rushFinish(session_id: string): Promise<Reveal>;
  rushAnswer(session_id: string, choice: number): Promise<Answer>;
  kit(): Promise<Kit>;
  kitBuy(id: string): Promise<{ auto_equipped: boolean }>;
  kitEquip(id: string, on: boolean): Promise<void>;
  setFront(id: FrontId): Promise<void>;
  shops(): Promise<RowShop[]>;
  buyFrom(player_id: string, good_id: string, qty: number): Promise<{ coins?: number; qty?: number; price?: number }>;
}
