/* The Caravan conversation, as the server sends it (S/design/CARAVAN_API.md),
   read defensively: every field has a fallback, and a payload from a server
   that only knows the old three-guess haggle normalises to null so the place
   can fall back to the classic screen. */

export type Side = "npc_buys" | "npc_sells";
export type Mood = "opening" | "insulted" | "firm" | "conceding" | "tempted" | "delighted" | "walking" | "waved_off";
export type StanceId = "hold" | "sweeten" | "middle";
export type ParleyEvent = "opened" | "countered" | "deal" | "they_walked" | "you_walked";
export type Verdict = "silver_tongue" | "fair" | "soft" | "below_market";
export type PersonaId = "mirela" | "tam" | "sable" | "vex" | "alms";

export interface TalkRow {
  n: number;
  /** what the player asked on this exchange (null on the opening and on accept / walk rows) */
  ask: number | null;
  stance: string | null;
  action: "accept" | "walk" | null;
  mood: Mood;
  line: string;
  /** the visitor's standing offer after this row */
  offer: number | null;
  moved: number | null;
  patience: number | null;
  final: boolean;
}

export interface Stance { id: StanceId; label: string; ask: number }

export interface Memory { kind: "hard" | "soft" | "fair" | "you_walked" | "they_walked"; daysAgo: number; good: string; line: string }

export interface RevealData {
  outcome: "deal" | "they_walked" | "you_walked";
  reservation: number; going: number; opening: number; lastOffer: number; qty: number;
  price: number | null; total: number | null;
  surplus: { total: number; yours: number; theirs: number; sharePct: number | null; belowMarket: boolean; lost: number };
  verdict: Verdict | null;
  declined: { price: number; vsMarket: number } | null;
  /** after a deal: coppers a unit the visitor would still have moved (Stage 5) */
  roomLeft: number | null;
}

/** The weekly grand order (STAGE5_API section 6): a big lot, real money, a deadline. */
export interface GrandOrder {
  id: string; status: "offered" | "accepted" | "filled" | "missed" | "declined"; week: number;
  visitor: { id: string; name: string; portrait: string | null };
  good: string; goodName: string; qty: number; unit: number; total: number;
  /** live `market_pays` when the server sends it (marketLive), else what the Market paid when the order was made */
  marketUnit: number | null; marketLive: boolean; premiumPct: number | null;
  offeredDay: number | null; deadlineDay: number | null; daysLeft: number | null; closes: string;
  held: number; canDeliver: boolean; line: string;
}
export function normOrder(g: any): GrandOrder | null {
  if (!g || typeof g !== "object" || !g.status || !(g.good_id || g.good)) return null;
  const st = oneOf(g.status, ["offered", "accepted", "filled", "missed", "declined"] as const, "offered");
  const qty = Math.max(1, num(g.qty, 1)), unit = num(g.unit);
  return {
    id: str(g.id), status: st, week: num(g.week),
    visitor: { id: str(g.visitor?.id), name: str(g.visitor?.name, "A caravan master"), portrait: g.visitor?.portrait ? str(g.visitor.portrait) : null },
    good: str(g.good_id ?? g.good), goodName: str(g.name ?? g.good_name, str(g.good_id ?? g.good)), qty, unit, total: num(g.total, qty * unit),
    marketUnit: g.market_pays != null ? num(g.market_pays) : numOr(g.market_unit), marketLive: g.market_pays != null,
    premiumPct: g.market_pays != null ? (num(g.market_pays) > 0 ? Math.round(((unit - num(g.market_pays)) * 100) / num(g.market_pays)) : null) : numOr(g.premium_pct),
    offeredDay: numOr(g.offered_day), deadlineDay: numOr(g.deadline_day), daysLeft: numOr(g.days_left), closes: str(g.closes),
    held: num(g.held), canDeliver: !!g.can_deliver, line: str(g.line),
  };
}

export interface Parley {
  id: string; slot: number; day: number;
  visitor: string; portrait: string;
  persona: { id: string; name: string; full: string; blurb: string };
  side: Side; good: string; goodName: string; qty: number;
  state: "open" | "accepted" | "walked" | "declined";
  /** The live Market number on YOUR side of this deal (prices.quotes): what the Market pays when you sell to the
      traveller, what stalls sell at when you buy from them. null when nobody stands there (`noQuote`) or unknown. */
  going: number | null; opening: number; theirOffer: number; yourAsk: number | null; suggestedAsk: number;
  /** true when the server says nobody stands on that side of the Market right now */
  noQuote: boolean;
  patience: number; patienceMax: number;
  exchanges: number; exchangesLeft: number; maxExchanges: number; final: boolean;
  mood: Mood; line: string;
  stances: Stance[];
  memory: Memory | null;
  condition: { lean: "dear" | "cheap" | null; note: string; kinds: string[] } | null;
  youHold: number | null; purse: number | null; canCover: boolean; mostYouCanPay: number | null;
  talk: TalkRow[];
  reveal: RevealData | null;
  visitors: { seen: number; limit: number; more: boolean };
  event: ParleyEvent | null;
  /** what this lot is worth to the merchant (Stage 5: a share of their own rush) */
  stake: { value: number; sharePct: number | null; avgRush: number | null } | null;
  /** not seated yet: the GET only previewed who is waiting */
  waiting: boolean;
}

const num = (v: unknown, d = 0): number => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && isFinite(+v) ? +v : d);
const numOr = (v: unknown): number | null => (v == null || !isFinite(Number(v)) ? null : Number(v));
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : v == null ? d : String(v));
const arr = <T = any>(v: unknown): T[] => (Array.isArray(v) ? v : []);
const oneOf = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);

const MOODS = ["opening", "insulted", "firm", "conceding", "tempted", "delighted", "walking", "waved_off"] as const;
const EVENTS = ["opened", "countered", "deal", "they_walked", "you_walked"] as const;

/** Does this payload speak the conversation? (The old server sends offers and offers_left and nothing else.) */
export const isParley = (d: any): boolean => !!d && typeof d === "object" && typeof d.their_offer === "number" && Array.isArray(d.talk);

/* The Market's number for a haggle, always the live one on the student's side (trust round): `market_pays` when the
   traveller buys from you, `market_asks` when they sell to you. An older server sends only `market_ref` / `going`. */
function sideQuote(d: any, side: Side): { going: number | null; noQuote: boolean } {
  const key = side === "npc_buys" ? "market_pays" : "market_asks";
  if (d && typeof d === "object" && key in d) return d[key] == null ? { going: null, noQuote: true } : { going: num(d[key]), noQuote: false };
  const v = d?.market_ref ?? d?.going;
  return { going: v == null ? null : num(v), noQuote: false };
}

function normReveal(r: any, qty: number, side: Side): RevealData | null {
  if (!r || typeof r !== "object" || r.reservation == null) return null;
  const s = r.surplus ?? {};
  return {
    outcome: oneOf(r.outcome, ["deal", "they_walked", "you_walked"] as const, r.price != null ? "deal" : "you_walked"),
    reservation: num(r.reservation), going: sideQuote(r, side).going ?? num(r.going), opening: num(r.opening), lastOffer: num(r.last_offer), qty: num(r.qty, qty),
    price: numOr(r.price), total: numOr(r.total),
    surplus: {
      total: Math.max(0, num(s.total)), yours: num(s.yours), theirs: Math.max(0, num(s.theirs)),
      sharePct: numOr(s.your_share_pct), belowMarket: !!s.below_market, lost: Math.max(0, num(s.lost)),
    },
    verdict: r.verdict == null ? null : oneOf(r.verdict, ["silver_tongue", "fair", "soft", "below_market"] as const, "fair"),
    declined: r.offer_declined && typeof r.offer_declined === "object" ? { price: num(r.offer_declined.price), vsMarket: num(r.offer_declined.vs_market) } : null,
    roomLeft: numOr(r.room_left),
  };
}

export function normParley(d: any): Parley | null {
  if (!isParley(d)) return null;
  const qty = Math.max(1, num(d.qty, 1));
  const portrait = str(d.portrait ?? d.persona?.id, "tam");
  const visitor = str(d.visitor ?? d.persona?.full, "A traveller");
  const talk = arr(d.talk).map((t, i): TalkRow => ({
    n: num(t?.n, i), ask: numOr(t?.ask), stance: t?.stance == null ? null : str(t.stance),
    action: t?.action === "accept" || t?.action === "walk" ? t.action : null,
    mood: oneOf(t?.mood, MOODS, "firm"), line: str(t?.line), offer: numOr(t?.offer), moved: numOr(t?.moved),
    patience: numOr(t?.patience), final: !!t?.final,
  }));
  const state = oneOf(d.state, ["open", "accepted", "walked", "declined"] as const, "open");
  const exchanges = num(d.exchanges, talk.filter((t) => t.ask != null).length);
  const maxExchanges = Math.max(1, num(d.max_exchanges, 5));
  const patienceMax = Math.max(1, num(d.patience_max, Math.max(1, num(d.patience, 3))));
  const mem = d.memory && typeof d.memory === "object" && d.memory.line ? d.memory : null;
  const cond = d.condition && typeof d.condition === "object" && d.condition.note ? d.condition : null;
  const side: Side = d.side === "npc_sells" ? "npc_sells" : "npc_buys";
  const theirOffer = num(d.their_offer);
  return {
    id: str(d.id, `${num(d.day)}-${num(d.slot)}`), slot: num(d.slot), day: num(d.day),
    visitor, portrait,
    persona: {
      id: str(d.persona?.id, portrait), name: str(d.persona?.name, visitor.split(/\s+(?:the|of)\s+/)[0] || visitor),
      full: str(d.persona?.full, visitor), blurb: str(d.persona?.blurb),
    },
    side, good: str(d.good), goodName: str(d.good_name, str(d.good).replace(/_/g, " ")), qty,
    state,
    ...sideQuote(d, side), opening: num(d.opening, theirOffer), theirOffer,
    yourAsk: numOr(d.your_ask), suggestedAsk: num(d.suggested_ask, Math.max(1, Math.round(theirOffer * (side === "npc_buys" ? 1.3 : 0.8)))),
    patience: Math.max(0, num(d.patience, patienceMax)), patienceMax,
    exchanges, exchangesLeft: Math.max(0, num(d.exchanges_left, maxExchanges - exchanges)), maxExchanges,
    final: !!d.final,
    mood: oneOf(d.mood, MOODS, "opening"), line: str(d.line, talk[talk.length - 1]?.line ?? ""),
    stances: arr(d.stances).filter((s) => s && ["hold", "sweeten", "middle"].includes(s.id) && num(s.ask) > 0)
      .map((s): Stance => ({ id: s.id, label: str(s.label), ask: num(s.ask) })),
    memory: mem ? { kind: oneOf(mem.kind, ["hard", "soft", "fair", "you_walked", "they_walked"] as const, "fair"), daysAgo: Math.max(1, num(mem.days_ago, 1)), good: str(mem.good), line: str(mem.line) } : null,
    condition: cond ? { lean: cond.lean === "dear" || cond.lean === "cheap" ? cond.lean : null, note: str(cond.note), kinds: arr(cond.kinds).map((k) => str(k)).filter(Boolean) } : null,
    youHold: numOr(d.you_hold), purse: numOr(d.purse), canCover: d.can_cover !== false, mostYouCanPay: numOr(d.most_you_can_pay),
    talk,
    reveal: state === "open" ? null : normReveal(d.reveal, qty, side),
    visitors: { seen: num(d.visitors?.seen, 1), limit: num(d.visitors?.limit, 1), more: !!d.visitors?.more },
    event: d.event == null ? null : oneOf(d.event, EVENTS, "countered"),
    stake: d.stake && typeof d.stake === "object" && num(d.stake.value) > 0 ? { value: num(d.stake.value), sharePct: numOr(d.stake.share_pct), avgRush: numOr(d.stake.avg_rush) } : null,
    waiting: !!d.waiting,
  };
}
