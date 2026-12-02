/* The Auction Ring's carts, as the screens read them (RING_API.md). Every
   field has a fallback in data.ts, so an older or partial server still draws. */

export type CartKind = "buy" | "sell";

export interface Who { name: string; kind: string; portrait: string | null; id?: string }

export interface Clock {
  /** -1 a falling price (a cart to buy from), +1 a climbing offer (a caller buying) */
  dir: -1 | 1;
  open: number;
  /** the far end of the painted dial; the host stops somewhere before it */
  end: number;
  step: number;
  stepMs: number;
  dialSteps: number;
  k: number | null;
  nextStepInMs: number | null;
  lastCallMs: number;
  lastCallLeftMs: number | null;
  elapsedMs: number;
  behind: number;
  /** how long the dial takes from the opening price to the host's limit (Stage 5: 15 to 25 seconds) */
  totalMs: number | null;
}

export interface Taker {
  step: number; tMs: number; price: number; qty: number; who: Who; mine: boolean;
  market: number | null; saved: number | null;
}

export interface Rival { key: string; who: Who; wants: number; tell: 0 | 1 | 2; say: string | null }

export type Verdict = "steel" | "judged" | "early" | "snatched" | "nobody" | "rival" | "over_market" | "under_market" | "at_market";

/** What a cart is worth to this ringer (Stage 5): sized to a share of their own rush. */
export interface Stake { value: number; avgRush: number | null; sharePct: number | null; line: string }

export interface Reveal {
  reason: string;
  verdict: Verdict;
  limit: number | null;
  stars: number;
  renown: number;
  rankUp: unknown;
  lastPrice: number | null;
  ref: { kind: string; price: number; who: Who | null } | null;
  margin: number | null;
  couldHave: number | null;
  nextRival: { who: Who; price: number } | null;
  unsold: number;
  saved: number | null;
  /** the server's own sentence for the verdict (a deal that did not beat the Market, a prize taken) */
  verdictLine: string | null;
  /** how many rivals were bidding (0: "no rival bidders"); null on a server that does not say */
  rivals: number | null;
  /** what the timing alone would have earned, apart from the stars */
  nerve: number | null;
  /** true: the stars are for beating a rival to the units; false: for beating the Market alone */
  beatRival: boolean | null;
}

export interface Cart {
  id: string;
  kind: CartKind;
  day: number;
  bell: number;
  good: string;
  goodName: string;
  host: Who;
  status: "open" | "done";
  phase: "run" | "last" | "settling" | "done";
  units: number;
  left: number;
  going: number;
  /** the price on the server's clock when this view was made; null once it is over */
  price: number | null;
  clock: Clock;
  takers: Taker[];
  mine: { qty: number; coins: number };
  rivals: Rival[];
  hostTell: "near_limit" | "last_call" | null;
  can: { maxQty: number; whyNot: "coins" | "stock" | null } | null;
  market: { best: number | null; units: number; total: number } | null;
  reveal: Reveal | null;
  stake: Stake | null;
  /** a rare-goods cart (Merchants and Magnates) */
  rare: boolean;
  /** how many rivals stand at this cart, townsfolk included (null: the server does not count them) */
  rivalsTotal: number | null;
  /** performance.now() when this view reached the device (the anchor for every animation) */
  at: number;
}

export interface Offer { good: string; name: string; going: number; held: number; why: string }

export interface Around {
  who: Who; kind: CartKind; good: string; goodName: string; host: Who; day: number;
  units: number; took: number; price: number | null; stars: number; verdict: Verdict;
}

export interface Bells { perDay: number; used: number; left: number; more: { rank: string; atRenown: number; bells: number } | null }

/** The weekly prize cart (GET /ring `prize`, STAGE5_API section 5). */
export interface PrizePiece { id: string; name: string; grade: number; gradeName: string; icon: string | null; layer: string | null; perk: string }
export interface PrizeRival { name: string; portrait: string | null; say: string | null; heat: 0 | 1 | 2; price: number | null }
export interface PrizeRun {
  id: string; status: "open" | "won" | "lost" | "gone";
  piece: PrizePiece | null; worth: number | null;
  openPrice: number; priceNow: number; step: number; stepMs: number;
  /** ms since the cart started, on the server's clock, when this view was made */
  elapsedMs: number; leftMs: number | null;
  rivals: PrizeRival[]; rivalsTotal: number; canAfford: boolean;
  /** performance.now() when this view reached the device */
  at: number;
}
export interface PrizeReveal { worth: number | null; saved: number | null; floor: number | null; rivals: PrizeRival[]; verdict: string | null; verdictLine: string | null }
export interface PrizeResult { won: boolean; reason: string | null; paid: number | null; takenBy: { name: string; price: number | null } | null; piece: PrizePiece | null; reveal: PrizeReveal | null; stars: number; renown: number }
export interface Prize {
  week: number; status: "soon" | "open" | "won" | "lost" | "gone";
  opensDay: number | null; closesDay: number | null;
  kind: "piece" | "trophy"; piece: PrizePiece | null;
  worth: number | null; openPrice: number | null; line: string;
  /** The least a purse needs to have any chance: a rival always takes the prize before its price falls under this. */
  reach: number | null;
  /** Where the keenest rival usually moves (the server's dealt band), for the lobby's warning. */
  rivalsFrom: number | null; rivalsTo: number | null;
  mine: PrizeRun | null;
}

export interface RingFront {
  prize: Prize | null;
  day: number;
  open: boolean;
  bells: Bells;
  maxUnits: number;
  cart: Cart | null;
  recent: Cart[];
  around: Around[];
  offers: Record<CartKind, Offer[]>;
  barred: Record<CartKind, string[]>;
}

export interface Deal {
  ok: boolean;
  reason: "stale_price" | "gone" | "over" | string | null;
  price: number | null;
  asked: number | null;
  qty: number;
  coinsDelta: number;
  saved: number | null;
  cart: Cart | null;
}
