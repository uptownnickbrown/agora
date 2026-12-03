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

/** The town's one recommended tag for a shelf, for the units actually on it. */
export interface Suggest { tag: number; can_pay_pct: number; qty: number; line: string;
  /** the one-line reason for the tag (the server's words; screens show it as sent) */ basis?: string | null;
  /** how far the tag can be trusted: "too_few" means no sweet spot is claimed and `tag` is a live Market number */
  confidence?: "steady" | "lead" | "too_few" | "good" | "rough" | null; why?: string | null; crowd?: number | null }
/** The two live Market numbers for a good (prices.quotes): what its best buyer pays now, and its cheapest stall. null: nobody stands there. */
export interface MarketNow { market_pays?: number | null; market_asks?: number | null }
/** The recommendation in the backend builder's shape (`rec`), read the same as `suggest`. */
export interface ShelfRec extends MarketNow { suggest: number | null; basis: string; confidence: "good" | "rough" | "too_few" | "steady" | "lead" }

/* ───────── rent as a lease: a fixed part and a share of the day's takings ───────── */
export interface RentDay { day: number; takings: number; rent: number }
export interface RentCompare { front: FrontId; name: string; fixed: number; share_pct: number; owned: boolean; current: boolean; /** the last closed days, with what this front's rent would have been on each */ days: RentDay[]; total: number }
export interface Rent {
  /** the fixed part, a night */
  per_day: number; starts?: string | null; fixed: number; share_pct: number; text?: string | null;
  last?: { day: number; coins: number; fixed: number; share: number; takings: number } | null;
  /** the server's own running bill for tonight (rush and overnight takings so far, at the price paid) */
  tonight?: { fixed: number; share_pct: number; takings: number; share: number; due: number; /** false once nothing more today can change it */ so_far?: boolean; line?: string | null } | null;
  compare: RentCompare[];
  /** an owned front can be moved back into */
  can_move: boolean;
}
/** Dressing spots: what is open, and where they came from. */
export interface Slots { open: number; used: number; rank?: number | null; front?: number | null; bought?: number; max?: number; /** the next spot coppers can buy (null when there is none) */ next_spot?: { n: number; price: number; affordable: boolean; short: number } | null }
/** What a shop has endowed on the Patrons' Wall. */
export interface Patron { total: number; plaques: number; first_patron: boolean; best?: { tier: string; fixture: string } | null }
/** A supplier's crate, left on trust when a bell token is rung over bare shelves. */
export interface Consignment { supplier: { name: string; portrait?: string | null }; good_id: string; qty: number; wholesale: number; suggest_tag: number; owed_if_all_sell: number; line: string; tag?: number | null }
export interface ConsignmentSettled { supplier: { name: string; portrait?: string | null }; good_id: string; qty: number; sold: number; returned: number; wholesale: number; owed: number; paid: number; kept: number; line: string }

export interface Shelf extends MarketNow {
  suggest?: Suggest | null;
  rec?: ShelfRec | null;
  good_id: string;
  price: number;
  qty: number;
  sold_total?: number;
  /** the Market's going price */
  going: number;
  rivals: Rival[];
  /** `price` is the average sale (or the tag when none sold); `tag` the shelf tag, when sent */
  yesterday?: { sold: number; walked: number; price: number; tag?: number } | null;
}

export interface Stockable extends MarketNow { good_id: string; held: number; going: number; suggest?: Suggest | null; rec?: ShelfRec | null }

/** `price` is the average a unit sold for that day (pushes and callbacks included), or the tag when none sold; `tag` is the shelf tag, when sent */
export interface HistoryDay { day: number; price: number; sold: number; walked: number; tag?: number; rush?: boolean }

export interface RushSummary {
  session_id?: string | null; revenue: number; units: number; walked?: number; stars: number; best_streak?: number; renown?: number;
  /** what the shop kept of the takings (a consignment crate's supplier took the rest) */
  kept?: number | null;
  /** false while Pip's question is still waiting */
  answered?: boolean;
  /** this was the tutored first rush */
  grand_opening?: boolean;
  /** how far the counter beat the Market on the units sold, in whole percent (null when the Market had no buyers) */
  edge_pct?: number | null;
}

/** The bell rope: tokens that ring one rush beyond the day's free ones. */
export interface BellTokens { held: number; cap: number; per_day: number; used_today: number; can_use: boolean; /** tokens waiting at the shop door, by where they came from ("chest", "streak"): counted in `held` already */ waiting: string[] }

/** A townsperson the shop knows, from the server's book of regulars. */
export interface Regular {
  persona?: string | null; name: string; portrait?: string | null; visits: number; units?: number;
  standing: Standing; last_day?: number | null; last_good?: string | null;
  /** how they were treated last time, in a sentence */
  note?: string | null;
  /** on a reveal: how their feelings moved in this rush */
  change?: "new" | "up" | "down" | null;
}
export type Standing = "fond" | "warm" | "wary" | "new";

export interface RushStatus {
  available: boolean; reason?: string | null; used_today: number; limit: number; open_session_id: string | null; last: RushSummary | null;
  /** the oldest rush whose question Pip put and is still waiting on (null: none waiting; absent on an older server) */
  question_waiting?: { session_id: string; day?: number | null } | null;
  /** free rushes left today (null on a server that does not say) */
  free_left: number | null;
  /** the free rushes are spent and the next one rings a bell token */
  needs_token: boolean;
  tokens: BellTokens | null;
  /** the next rush is the merchant's first ever: tutored, and set up to go well */
  grand_opening: boolean;
  /** a free rush is still to come today after one already run */
  encore: boolean;
  /** seconds left on the open rush, when the server says */
  open_remaining_s?: number | null;
  regulars: Regular[];
  /** bare shelves and a token to ring: a supplier will leave a crate */
  consignment?: Consignment | null;
}

export interface Front {
  owner: { name: string; shop_name: string; portrait?: string | null; rank?: string | null; patron?: Patron | null };
  front: FrontId;
  equipped: string[];
  /** pieces above Plain: 1 Fine, 2 Gilded */
  grades: Record<string, number>;
  /** the town speaks stage 5 (rent shares, grades, spots for coins) */
  stage5: boolean;
  slots: Slots;
  perks: Perks;
  shelves: Shelf[];
  stockable: Stockable[];
  rush: RushStatus;
  /** the fixed cost of keeping this front open, charged at every close */
  rent: Rent | null;
  history: Record<string, HistoryDay[]>;
  /** only with the weather vane: which way tomorrow leans, per good */
  forecast: { good_id: string; mood: "up" | "down" | "flat" }[];
}

/* ───────── the rush ───────── */

export type CustomerType = "regular" | "thrifty" | "flush" | "shopper" | "caravan";
export type OpeningKind = "buy" | "offer" | "rival" | "walk";
export type RushAction = "ring" | "push" | "upsell" | "take" | "halfway" | "firm" | "match" | "next" | /** a too-dear customer, answered with a lower price (only when the server lists it) */ "lower";
export type Mood = "steal" | "happy" | "grumble" | "walk";

export interface Opening {
  kind: OpeningKind;
  line: string;
  offer?: number | null;
  /** the midpoint the server would settle "meet halfway" at, when it says so */
  halfway?: number | null;
  rival?: { name: string; price: number; portrait?: string | null } | null;
  mood?: Mood | null;
  /** buy only: the two prices a shopkeeper can name above the tag (from the tag alone, never from the purse) */
  push?: { nudge: number; bold: number; max: number } | null;
  /** buy only, sometimes: "two for a little less" */
  upsell?: { qty: number; price: number; total: number } | null;
  /** the town wrote this line about something it noticed (the shop's name, a new piece, a grade, a plaque): say it as sent */
  noticed?: string | null;
  /** walk only: the price this customer can be called back at */
  lower?: { suggest: number; min: number } | null;
}

/** A small visible cue: what the customer does with their purse, how they hold themselves, what they remember. */
export interface Tell { id: string; about: "purse" | "temper" | "memory"; text: string }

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
  /** what there is to read about them (empty on an older server) */
  tells: Tell[];
  /** someone the shop knows: how often they have been in, and how they feel about it */
  regular?: { visits: number; standing: Standing; note?: string | null } | null;
  returning?: boolean;
  /** Pip's line at your elbow (the grand opening only) */
  coach?: string | null;
  /** the move Pip's line is about, when the server names it */
  coach_action?: string | null;
  /** the legal actions, when the server lists them */
  actions?: string[] | null;
  /** the server is holding the rush clock until this customer is answered (a coached customer on the grand opening) */
  hold_clock?: boolean;
  /** one of the last faces through the door, brought by the extra seconds on the clock */
  closing?: boolean;
}

export interface RushShelf extends MarketNow { good_id: string; price: number; qty: number }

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
  /** the tutored first rush */
  grand_opening?: boolean;
  /** this rush rang a bell token */
  token_spent?: boolean;
  /** Pip's welcome (the grand opening) */
  coach?: string | null;
  /** this rush sells a supplier's crate */
  consignment?: Consignment | null;
  /** how many of the customers arrive at closing time (brought by seconds on the clock) */
  closing_customers?: number;
}

export interface ActResult {
  sold: boolean;
  qty: number;
  price: number;
  coins: number;
  mood: Mood;
  line: string;
  tip: number;
  /** how a push went: it landed, they paid the tag and grumbled, or they walked out over it */
  push?: "landed" | "missed" | "walked" | null;
  /** the price that was named */
  asked?: number | null;
  /** coppers over the tag a landed push earned */
  extra?: number;
  upsell?: "took" | "declined" | null;
  streak_broken?: boolean;
  /** kept waiting past their patience: they left before the answer came */
  timed_out?: boolean;
  /** a levy in force on this good, taken from the sale */
  levy?: { per_unit: number; coins: number } | null;
  /** a callback price: "took" settled on the spot at exactly that price, "refused" lost the customer (the tag never moves) */
  callback?: "took" | "refused" | null;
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
  /** a too-dear customer was called back at a lower tag: `customer` is the same face, deciding again (no result yet) */
  relowered?: boolean;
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
  /** coppers of room left above what they paid (bought only) */
  room?: number | null;
  /** a push: the price named and how it went */
  ask?: number | null;
  push?: "landed" | "missed" | "walked" | null;
  /** a push: the most an ask over the tag could have got (their purse times their give) */
  reach?: number | null;
  upsell?: "took" | "declined" | null;
  returning?: boolean;
  /** prickly about being pushed: gives less when asked for more */
  touchy?: boolean;
  /** the cues they showed at the counter */
  tells?: string[];
}

export interface Curve {
  budgets: number[];
  your_tag: number;
  sweet_spot: { price: number; revenue: number };
  your_revenue: number;
  /** reading customers one by one took more than the best single tag could */
  beat_single_tag?: boolean;
  your_units?: number;
  /** what the Market's buyers were paying a unit when the bell rang */
  market_unit?: number | null;
  going?: number | null;
  /** the town's recommended tag for this shelf next time (the same number the tag sheet shows) */
  suggest_next?: number | Suggest | null;
  /** the sweet spot the server will stand behind: null (with `sweet_reason`) when the crowd or the shelf was too small to claim one */
  sweet?: { price: number; revenue: number } | number | null;
  /** present (even null) when the server gates the sweet spot itself: then `sweet_spot.price` 0 means none is claimed */
  sweet_reason?: string | null;
  /** the shelf held this many when the bell rang */
  shelf_qty?: number | null;
  market_pays?: number | null; market_asks?: number | null;
}

export interface Question {
  id: string;
  lo_id?: string | null;
  prompt: string;
  choices: string[];
  context?: string | null;
  /** which kind of question it is ("revenue_test", "willingness_to_pay"...) */
  shape?: string | null;
  /** a "which tag earns more" whose two tags sell the same number: no trade-off to ask about */
  same_qty?: boolean;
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
  answered?: { choice: number; correct: boolean; correct_index?: number | null; explanation?: string | null; why_wrong?: string | null } | null;
  pushes?: { tried: number; landed: number; missed: number; walked: number; extra: number } | null;
  upsells?: { offered: number; tried: number; took: number } | null;
  /** coppers the buyers kept: what they would have paid, less what they did */
  surplus_left?: number | null;
  /** the same units sold to the Market's waiting buyers instead */
  market?: { would_pay: number; took: number; units: number; edge: number | null; edge_pct: number | null } | null;
  /** townsfolk whose feelings about the shop changed */
  regulars?: Regular[];
  grand_opening?: boolean;
  /** another free rush is waiting today */
  encore?: boolean;
  bell_token?: { granted: number; tokens: number; cap: number; reason?: string | null; /** the rope was full, so the token became something else */ converted?: { kind: string; amount: number; line: string } | null } | null;
  consignment?: ConsignmentSettled | null;
  levy?: { coins: number; per_unit: Record<string, number> } | null;
  /** a grand opening that ran out with nobody served: it does not count, and the next rush is still the grand opening */
  void?: boolean;
  /** customers still in the street when the bell rang */
  unmet?: number;
}

export interface Answer { correct: boolean; explanation: string; mastery?: number | { before?: number; after?: number; score?: number; attempts?: number } | null; correct_index?: number | null; /** a note on the option picked, when it was wrong */ why_wrong?: string | null }

/* ───────── does the shop pay ───────── */

export interface PaysGood {
  good_id: string; going: number; tag: number | null; on_shelf: number; held: number;
  /** the tag most walk-ins can pay */
  suggest: number; can_pay_pct: number; tag_can_pay_pct: number | null;
  /** what the Market's keenest buyer pays for one right now (0 when nobody is buying) */
  market_one: number;
  edge_pct: number | null;
  line: string;
}
export interface Pays {
  goods: PaysGood[];
  /** from the player's own recent rushes */
  yours: { rushes: number; units: number; took: number; market_would_pay: number; edge_pct: number | null; line: string } | null;
  note: string | null;
}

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
  /** where it is seen: on the shopfront, on the counter in the rush, at the owner's Market stall, or worn */
  where: "front" | "counter" | "lane" | "owner";
  /** the rank it asks for, if any */
  rank?: string | null;
  /** how an earned piece is won */
  earn_hint?: string | null;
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
  /** 0 Plain, 1 Fine, 2 Gilded: kept when the piece is swapped out */
  grade: number; grade_name?: string | null; max_grade: number;
  /** the plain piece's perk (`perk` is the piece at its grade) */
  base_perk?: Perk | null;
  /** the small second perk a graded bunting or weather vane carries */
  grade_perk?: Perk | null;
  next_grade?: { grade: number; name: string; price: number; affordable: boolean; short: number; perk?: Perk | null; perk_text?: string | null } | null;
  grades?: { grade: number; name: string; price: number; perk_text?: string | null }[];
}

export interface FrontTier { id: FrontId; name?: string; price: number; rank?: string | null; owned: boolean; current?: boolean; locked?: string | null; perk_text?: string | null; /** coppers a night */ rent?: number | null; blurb?: string | null; /** the share of the day's takings on top of `rent` */ rent_share_pct?: number | null; rent_text?: string | null }

export interface Kit {
  pieces: Piece[];
  slots: Slots;
  /** what the whole kit has cost so far, and what every piece gilded would */
  kit_value?: { spent: number; full_gilded: number } | null;
  front: FrontId;
  fronts: FrontTier[];
  perks?: Perks;
  /** tonight's rent for the front in use */
  rent?: number | null;
  /** the most of each perk a shop can use, and what this shop has of each (by the server's own perk names) */
  perk_caps?: Record<string, number> | null;
  perk_now?: Record<string, number> | null;
}

/* ───────── shop row ───────── */

export interface RowShop {
  player_id: string;
  name: string;
  shop_name: string;
  portrait?: string | null;
  rank?: string | null;
  house?: string | null;
  /** the house's key ("quill"), short name and colour, when the town sends them */
  houseKey?: string | null; houseShort?: string | null; houseColor?: string | null;
  front: FrontId;
  equipped: string[];
  grades?: Record<string, number>;
  patron?: Patron | null;
  shelves: { good_id: string; price: number; qty: number }[];
  open: boolean;
  you?: boolean;
  /** what the Guild will stamp between you and this shop today */
  limits?: { left_today: number; per_day: number; bands: Record<string, [number, number]> } | null;
}

/* ───────── cheers ───────── */

export interface Stamp { id: string; label: string }
export interface Cheers {
  day: number;
  stamps: Stamp[];
  /** public counts per shop owner id */
  shops: Record<string, { today: number; week: number }>;
  mine: { left_today: number; gave: { to: string; stamp: string } | null };
}

export interface ShopApi {
  /** true when this is the in-memory stand-in (the Lab) */
  mock: boolean;
  front(): Promise<Front>;
  setShelf(good_id: string, price: number, qty: number): Promise<void>;
  rushStart(opts?: { use_token?: boolean; /** take the supplier's crate (bare shelves, a token rung) */ consign?: boolean }): Promise<RushStart>;
  rushAct(body: { session_id: string; i: number; action: RushAction; tag?: { good_id: string; price: number }; /** a push: the price named */ price?: number }): Promise<ActResponse>;
  /** where a session stands: still open (pick it up) or finished (its reveal) */
  rushGet(session_id: string): Promise<{ open: RushStart } | { reveal: Reveal }>;
  rushFinish(session_id: string): Promise<Reveal>;
  rushAnswer(session_id: string, choice: number): Promise<Answer>;
  kit(): Promise<Kit>;
  kitBuy(id: string): Promise<{ auto_equipped: boolean }>;
  kitEquip(id: string, on: boolean): Promise<void>;
  setFront(id: FrontId): Promise<void>;
  /** move into a front already owned (down, or back up) */
  frontMove(id: FrontId): Promise<void>;
  /** raise an owned piece one grade */
  kitGrade(id: string): Promise<{ grade: number; grade_name: string; paid: number }>;
  /** buy the next dressing spot */
  kitSpot(): Promise<{ paid: number }>;
  shops(): Promise<RowShop[]>;
  buyFrom(player_id: string, good_id: string, qty: number): Promise<{ coins?: number; qty?: number; price?: number }>;
  /** the Market's instant price against what walk-ins pay (null on a server without it) */
  pays(): Promise<Pays | null>;
  /** stamps on the Row (null on a server without them) */
  cheers(): Promise<Cheers | null>;
  cheer(player_id: string, stamp: string): Promise<{ today: number; left_today: number }>;
}
