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
}

export interface Taker {
  step: number; tMs: number; price: number; qty: number; who: Who; mine: boolean;
  market: number | null; saved: number | null;
}

export interface Rival { key: string; who: Who; wants: number; tell: 0 | 1 | 2; say: string | null }

export type Verdict = "steel" | "judged" | "early" | "snatched" | "nobody";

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
  /** performance.now() when this view reached the device (the anchor for every animation) */
  at: number;
}

export interface Offer { good: string; name: string; going: number; held: number; why: string }

export interface Around {
  who: Who; kind: CartKind; good: string; goodName: string; host: Who; day: number;
  units: number; took: number; price: number | null; stars: number; verdict: Verdict;
}

export interface Bells { perDay: number; used: number; left: number; more: { rank: string; atRenown: number; bells: number } | null }

export interface RingFront {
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
