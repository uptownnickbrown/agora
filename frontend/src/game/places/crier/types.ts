/* The Crier's shapes, as CRIER_API.md describes them. Everything the screen
   reads has passed through api.ts, so a field the server forgot is a default
   here and never a crash there. */

export type StampId = "cheer" | "laugh" | "gasp" | "clip";
export const STAMP_IDS: StampId[] = ["cheer", "laugh", "gasp", "clip"];

export type StampKind = { id: StampId; label: string; hint: string };

export type Tally = { counts: Record<StampId, number>; total: number; mine: StampId | null };

export type House = { id: string; key: string; name: string; short: string; color: string };

export type Who = {
  player_id: string;
  name: string;
  shop_name: string;
  shop: string;
  portrait: string | null;
  rank: { id: string; name: string } | null;
  house: House | null;
};

export type LeadKind = "beat" | "mover" | "quiet";

export type Lead = {
  kind: LeadKind;
  headline: string;
  lede: string;
  body: string[];
  /** an event painting slot ("events/festival") or null */
  art: string | null;
  good: string | null;
  scripted: boolean;
  polished: boolean;
};

export type ItemKind =
  | "rush" | "sellout" | "rank" | "undercut" | "fishery" | "houses" | "mover" | "works" | "busy" | "plain"
  /* stage 4: the Market Wars, the lighthouse fund, the best window on the Row, the Auction Ring's carts */
  | "wars" | "project" | "window" | "ring"
  /* stage 5: a patron's plaque or a new First Patron, the Ring's weekly prize cart, a Caravan grand order */
  | "patron" | "prize" | "order"
  /* opening day only (composed here, see opening.ts) */
  | "arrival" | "purse";

/** A button under a story that takes the reader to the place it is about. */
export type Cta = { label: string; go: string };

export type Item = {
  id: string;
  kind: ItemKind;
  headline: string;
  text: string;
  who: Who | null;
  good: string | null;
  art: string | null;
  cta?: Cta | null;
};

export type PriceRow = {
  good: string;
  name: string;
  tier: string;
  close: number;
  prev: number | null;
  delta: number;
  pct: number;
  dir: "up" | "down" | "flat";
  volume: number;
  trail: number[];
  /** stage 5: the day's price of record (what forecasts are judged on); null when the server does not send it */
  day_price: number | null;
};

export type MerchantRow = {
  player_id: string;
  name: string;
  shop_name: string;
  shop: string;
  portrait: string | null;
  rank: { id: string; name: string } | null;
  house: House | null;
  pos: number;
  prev_pos: number | null;
  move: number;
  net_worth: number;
  you: boolean;
};

export type HouseRow = House & { pos: number; prev_pos: number | null; net_worth: number };

export type Teaser = { kind: string; title: string; detail: string; art: string | null; in_days: number };

export type HarbourBand = "teeming" | "steady" | "thinning" | "scarce" | "bare";

export type Fishery = { stock: number; capacity: number; pct: number; delta_pct: number; band: HarbourBand };

/** One merchant in the opening-day roll of who arrived. */
export type Arrival = { player_id: string; name: string; shop_name: string; portrait: string | null; house: House | null; you: boolean };

export type Edition = {
  day: number;
  week: number;
  no: number;
  dateline: string;
  masthead: { title: string; motto: string; price_line: string };
  lead: Lead;
  items: Item[];
  prices: PriceRow[];
  fishery: Fishery | null;
  standings: { merchants: MerchantRow[]; of: number; houses: HouseRow[]; you: { pos: number; of: number; net_worth: number } | null };
  teaser: Teaser | null;
  stamps: { kinds: StampKind[]; by_item: Record<string, Tally> };
  nav: { prev: number | null; next: number | null; latest: number };
  polished: boolean;
  /** "opening": the day-0 extra, composed on this device from live town reads. It cannot be stamped. */
  special?: "opening";
  arrivals?: Arrival[];
  /* set on the client from the live finale reads (finale.ts) */
  /** the Wars race in points, for an edition printed during the Wars */
  wars?: WarsDay | null;
  /** "What this means for you" under Wars news, for where the Wars stand now */
  warsMeans?: string | null;
  /** the fund closed this day, and only just short */
  nearMiss?: NearMiss | null;
  /** "What this means for you" under a scripted beat that is still in force (front.ts tidyLead) */
  eventMeans?: string | null;
};

/** This week's prize cart at the Ring (GET /ring -> prize, STAGE5_API section 5), as the paper announces it. */
export type PrizeNotice = { status: "soon" | "open"; line: string; name: string; worth: number; openPrice: number; opensDay: number | null; closesDay: number | null };

/** The Tavern board's class count, from GET /puzzle (the board is the same for everyone today). */
export type TavernCount = { solved: number; finished: number; of: number; mine: "solved" | "missed" | "open"; day: number | null };

export type Cover = {
  day: number;
  no: number;
  week: number;
  dateline: string;
  headline: string;
  lede: string;
  kind: LeadKind;
  art: string | null;
  good: string | null;
  items: number;
  stamps: number;
};

export type CoverList = { latest: number | null; covers: Cover[]; kinds: StampKind[] };

export type StampResult = { day: number; item: string; stamp: StampId | null; removed: boolean } & Tally;

export type CrierApi = {
  list: (limit: number) => Promise<CoverList>;
  get: (day: number) => Promise<Edition>;
  /** the reader opened it: stored if back-dated, polish may start */
  open: (day: number) => Promise<Edition>;
  stamp: (day: number, item: string, stamp: StampId) => Promise<StampResult>;
  /** before the first close: an opening-day extra built from live reads (null when there is nothing to build it from) */
  opening: () => Promise<Edition | null>;
  /** what every shop is called right now, by player id (stored editions can be out of date) */
  shopNames: () => Promise<Record<string, string>>;
  /** the Tavern board's class count today (GET /puzzle), or null */
  tavern: () => Promise<TavernCount | null>;
  /** this week's prize cart while it is announced or open (GET /ring -> prize), or null */
  prize: () => Promise<PrizeNotice | null>;
};

/** The Market Wars as of one edition's close, re-told in points (the server's houses table is in coppers, which the Wars do not count). */
export type WarsDay = {
  /** day index within the Wars (1..of) */
  index: number; of: number;
  /** this edition closed the last day */
  final: boolean;
  rows: { house: House; points: number; you: boolean }[];
};

/** The lighthouse fund closing just short, with the numbers the gauge needs. */
export type NearMiss = { raised: number; target: number; remaining: number };

/** Live news from the finale reads that the paper may run above the fold. */
export type StopPress = { name: string; raised: number; target: number; remaining: number; daysLeft: number; given: number; canGive: boolean };
