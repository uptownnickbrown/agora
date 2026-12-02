/* What this device remembers from finished rushes: the dots each shelf drew
   (so the tag sheet can talk about your own crowd, not only the Market) and
   the townsfolk met so far (the Regulars book). The server shows a rush's
   budgets once, on the reveal; this keeps the last look at them. It is a
   convenience, never a ledger: nothing here decides a sale. */
import { useSyncExternalStore } from "react";
import { game } from "../../store";
import type { Reveal } from "./types";

export interface GoodDots {
  day: number;
  /** the tag the shelf wore when the rush ended */
  tag: number;
  /** every customer who wanted this good: what they would pay a unit, and how many they wanted */
  crowd: [budget: number, qty: number][];
  /** what the Market was paying when that crowd came by, so the purses can be moved with the Market since */
  going?: number | null;
}

export interface FolkNote {
  name: string;
  portrait?: string | null;
  type: string;
  visits: number;
  bought: number;
  lastDay: number;
  /** per good: the least and most this face has been ready to pay, and how often they came for it */
  goods: Record<string, { lo: number; hi: number; n: number }>;
  /** the last time they were at the counter: what for, and whether they left with it */
  last?: { good: string; bought: boolean; two?: boolean } | null;
}

/** Pip's question after a rush, as it was marked: kept so the till book can show it again. */
export interface KeptAnswer { choice: number; correct: boolean; explanation: string; correct_index: number | null }

/** What the shop looked like, and how it went, the last time the bell rang: so the street can notice what changed. */
export interface LastRush {
  kit: string[]; front: string; soldOut: boolean; rushes: number;
  /** the grade each piece wore, and the plaques on the Patrons' Wall, at that bell */
  grades?: Record<string, number>; plaques?: number;
  /** seconds still on the clock when the street ran out of customers (0 when the bell ended it) */
  idle?: number;
}

interface Memory {
  dots: Record<string, GoodDots>; folk: Record<string, FolkNote>; seen: string[]; answers: Record<string, KeptAnswer>;
  last?: LastRush | null;
  /** the shapes of Pip's last few rush questions, newest last (so the same shape is not put twice in a week of rushes) */
  asked?: { sid: string; shape: string; day: number }[];
  /** rushes whose question this device chose not to put (a repeat, or one that does not hold up) */
  skipped?: string[];
}

const blank = (): Memory => ({ dots: {}, folk: {}, seen: [], answers: {}, last: null, asked: [], skipped: [] });
let cache: { key: string; mem: Memory } | null = null;
const listeners = new Set<() => void>();

function keyNow(): string {
  const s = game();
  return `a2_shopmem_${s.offline ? "lab" : s.state?.player.id ?? "anon"}`;
}

function read(): Memory {
  const key = keyNow();
  if (cache?.key === key) return cache.mem;
  let mem = blank();
  try {
    const raw = localStorage.getItem(key);
    if (raw) { const o = JSON.parse(raw); if (o && typeof o === "object") mem = { dots: o.dots ?? {}, folk: o.folk ?? {}, seen: Array.isArray(o.seen) ? o.seen : [], answers: o.answers && typeof o.answers === "object" ? o.answers : {}, last: o.last ?? null, asked: Array.isArray(o.asked) ? o.asked : [], skipped: Array.isArray(o.skipped) ? o.skipped : [] }; }
  } catch { /* a private window: remember for this visit only */ }
  cache = { key, mem };
  return mem;
}

function write(mem: Memory) {
  cache = { key: keyNow(), mem };
  try { localStorage.setItem(cache.key, JSON.stringify(mem)); } catch { /* fine */ }
  listeners.forEach((fn) => fn());
}

/** Fold one finished rush into the memory (once per session). */
export function remember(sessionId: string, r: Reveal, day: number) {
  if (!sessionId || !r.customers.length) return;
  const old = read();
  if (old.seen.includes(sessionId)) return;
  const mem: Memory = { ...old, dots: { ...old.dots }, folk: { ...old.folk }, seen: [...old.seen.slice(-30), sessionId], answers: old.answers };
  for (const g of Object.keys(r.curves)) {
    const crowd = r.customers.filter((c) => c.good_id === g && c.budget > 0).map((c): [number, number] => [c.budget, Math.max(1, c.qty)]);
    if (crowd.length) mem.dots[g] = { day, tag: r.curves[g].your_tag, crowd: crowd.sort((a, b) => b[0] - a[0]), going: r.curves[g].going ?? null };
  }
  for (const c of r.customers) {
    if (!c.name || c.budget <= 0) continue;
    const was = mem.folk[c.name];
    const goods = { ...(was?.goods ?? {}) };
    const g = goods[c.good_id];
    goods[c.good_id] = g ? { lo: Math.min(g.lo, c.budget), hi: Math.max(g.hi, c.budget), n: g.n + 1 } : { lo: c.budget, hi: c.budget, n: 1 };
    mem.folk[c.name] = {
      name: c.name, portrait: c.portrait ?? was?.portrait ?? null, type: c.type, visits: (was?.visits ?? 0) + 1,
      bought: (was?.bought ?? 0) + (c.outcome === "bought" ? 1 : 0), lastDay: day, goods,
      last: c.outcome === "bare" ? was?.last ?? null : { good: c.good_id, bought: c.outcome === "bought", two: c.upsell === "took" },
    };
  }
  write(mem);
}

/** Keep how Pip marked a rush question (the last dozen). */
export function rememberAnswer(sessionId: string, a: KeptAnswer) {
  if (!sessionId) return;
  const old = read();
  const keys = Object.keys(old.answers).slice(-11);
  write({ ...old, answers: { ...Object.fromEntries(keys.map((k) => [k, old.answers[k]])), [sessionId]: a } });
}
export const answerFor = (sessionId: string): KeptAnswer | null => read().answers[sessionId] ?? null;

/** What the shop was wearing when the bell last rang (null before the first rush on this device). */
export const lastRush = (): LastRush | null => read().last ?? null;
/** Note the shop as it stands at an opening bell, and (at the closing one) whether every shelf went bare. */
export function noteRush(patch: Partial<LastRush>) {
  const old = read();
  write({ ...old, last: { kit: [], front: "front_base", soldOut: false, rushes: 0, ...(old.last ?? {}), ...patch } });
}

/** Pip's question for a rush is being put: remember its shape. */
export function noteAsked(sid: string, shape: string, day: number) {
  const old = read();
  if (!sid || (old.asked ?? []).some((a) => a.sid === sid)) return;
  write({ ...old, asked: [...(old.asked ?? []).slice(-7), { sid, shape, day }] });
}
/** The shapes put in the last `n` rushes before this one, and how many were put today. */
export function askedLately(sid: string, n = 5): { shapes: string[]; today: (day: number) => number } {
  const rows = (read().asked ?? []).filter((a) => a.sid !== sid);
  return { shapes: rows.slice(-n).map((a) => a.shape), today: (day) => rows.filter((a) => a.day === day).length };
}
export function noteSkipped(sid: string) {
  const old = read();
  if (!sid || (old.skipped ?? []).includes(sid)) return;
  write({ ...old, skipped: [...(old.skipped ?? []).slice(-11), sid] });
}
export const wasSkipped = (sid: string | null | undefined) => !!sid && (read().skipped ?? []).includes(sid);
/** Pip's question for this rush was put to the player before (so coming back to it puts it again, whatever came since). */
export const wasAsked = (sid: string | null | undefined) => !!sid && (read().asked ?? []).some((a) => a.sid === sid);
/** The oldest question put today or yesterday on another rush and not yet answered on this device: a deferred one. */
export function deferredQuestion(except: string | null | undefined, today: number | null | undefined): string | null {
  const m = read();
  return (m.asked ?? []).find((a) => a.sid !== except && !m.answers[a.sid] && (today == null || a.day >= today - 1))?.sid ?? null;
}

export const dotsFor = (good: string): GoodDots | null => read().dots[good] ?? null;
export const hasSeen = (sessionId: string) => read().seen.includes(sessionId);

/** The memory, live: a component re-renders when a rush is folded in. */
export function useShopMemory(): Memory {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, read, read);
}

/** The steady tag that would have taken the most from a crowd, with `stock` units to sell. */
export function bestFor(crowd: [number, number][], stock: number): { price: number; revenue: number; units: number; buyers: number } {
  let best = { price: 0, revenue: 0, units: 0, buyers: 0 };
  for (const [p] of crowd) {
    const keen = crowd.filter(([b]) => b >= p);
    const units = Math.min(stock > 0 ? stock : Infinity, keen.reduce((n, [, q]) => n + q, 0));
    if (p * units > best.revenue) best = { price: p, revenue: p * units, units, buyers: keen.length };
  }
  return best;
}

/** The best steady tag for one good, worked from the very dots the reveal draws (budget and quantity per face), so the sentence
    under the chart can never disagree with the chart. `shelf` caps the units: the shelf's size when the server sends it, else
    the units sold when somebody found it bare, else no cap. Gross takings at the counter, like "You took". */
export function dotsBest(people: { budget: number; qty: number; outcome: string; paid?: number | null }[], shelf?: number | null): { price: number; revenue: number; units: number } | null {
  const crowd: [number, number][] = people.filter((p) => p.budget > 0).map((p) => [p.budget, Math.max(1, p.qty)]);
  if (!crowd.length) return null;
  const sold = people.filter((p) => p.outcome === "bought").reduce((n, p) => n + Math.max(1, p.qty), 0);
  const cap = shelf != null && shelf > 0 ? shelf : people.some((p) => p.outcome === "bare") ? sold : 0;
  const b = bestFor(crowd, cap);
  return b.revenue > 0 ? { price: b.price, revenue: b.revenue, units: b.units } : null;
}

/** How many of a crowd would have paid `price`. */
export const wouldPay = (crowd: [number, number][], price: number) => crowd.filter(([b]) => b >= price).length;

/** Everyone who walks the street, so the Regulars book can show who is still a stranger. */
export const TOWNSFOLK: { name: string; portrait: string; type: string }[] = [
  { name: "Big Osk", portrait: "folk/docker", type: "regular" }, { name: "Wren", portrait: "folk/apprentice", type: "regular" },
  { name: "Mother Brioche", portrait: "folk/baker", type: "regular" }, { name: "Dusty Col", portrait: "folk/miner", type: "regular" },
  { name: "Finch", portrait: "folk/minstrel", type: "regular" }, { name: "Old Fennick", portrait: "folk/thrifty", type: "thrifty" },
  { name: "Little Pim", portrait: "folk/child", type: "thrifty" }, { name: "Nan Sorrel", portrait: "folk/herbalist", type: "thrifty" },
  { name: "Father Quill", portrait: "folk/monk", type: "thrifty" }, { name: "Mrs. Plumley", portrait: "folk/tourist", type: "flush" },
  { name: "Master Aldous", portrait: "folk/merchant", type: "flush" }, { name: "Lord Pettibone", portrait: "folk/nobleman", type: "flush" },
  { name: "Professor Inkwell", portrait: "folk/scholar", type: "flush" }, { name: "Marta", portrait: "folk/farmer", type: "shopper" },
  { name: "Bess Brine", portrait: "folk/fishwife", type: "shopper" }, { name: "Master Thrum", portrait: "folk/weaver", type: "shopper" },
  { name: "Auntie Clover", portrait: "folk/beekeeper", type: "shopper" }, { name: "Old Wick", portrait: "folk/lamplighter", type: "regular" },
  { name: "Meera Swift", portrait: "folk/mother", type: "thrifty" }, { name: "Lin Ochre", portrait: "folk/painter", type: "shopper" },
  { name: "Kit Tolley", portrait: "folk/stable_lad", type: "regular" }, { name: "Ferris Nip", portrait: "folk/ratcatcher", type: "thrifty" },
  { name: "Master Tock", portrait: "folk/clockmaker", type: "flush" }, { name: "Sir Percival Fopp", portrait: "folk/dandy", type: "flush" },
  { name: "Old Tam", portrait: "npc/caravan_tam", type: "caravan" }, { name: "Mirela", portrait: "npc/caravan_mirela", type: "caravan" },
  { name: "Sable", portrait: "npc/caravan_sable", type: "caravan" }, { name: "Brother Alms", portrait: "npc/caravan_alms", type: "caravan" },
  { name: "Grandmother Vex", portrait: "npc/caravan_vex", type: "caravan" },
];
