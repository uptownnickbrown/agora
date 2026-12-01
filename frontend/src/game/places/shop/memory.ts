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
}

/** Pip's question after a rush, as it was marked: kept so the till book can show it again. */
export interface KeptAnswer { choice: number; correct: boolean; explanation: string; correct_index: number | null }

interface Memory { dots: Record<string, GoodDots>; folk: Record<string, FolkNote>; seen: string[]; answers: Record<string, KeptAnswer> }

const blank = (): Memory => ({ dots: {}, folk: {}, seen: [], answers: {} });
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
    if (raw) { const o = JSON.parse(raw); if (o && typeof o === "object") mem = { dots: o.dots ?? {}, folk: o.folk ?? {}, seen: Array.isArray(o.seen) ? o.seen : [], answers: o.answers && typeof o.answers === "object" ? o.answers : {} }; }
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
  const mem: Memory = { dots: { ...old.dots }, folk: { ...old.folk }, seen: [...old.seen.slice(-30), sessionId], answers: old.answers };
  for (const g of Object.keys(r.curves)) {
    const crowd = r.customers.filter((c) => c.good_id === g && c.budget > 0).map((c): [number, number] => [c.budget, Math.max(1, c.qty)]);
    if (crowd.length) mem.dots[g] = { day, tag: r.curves[g].your_tag, crowd: crowd.sort((a, b) => b[0] - a[0]) };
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
  { name: "Old Tam", portrait: "npc/caravan_tam", type: "caravan" }, { name: "Mirela", portrait: "npc/caravan_mirela", type: "caravan" },
  { name: "Sable", portrait: "npc/caravan_sable", type: "caravan" }, { name: "Brother Alms", portrait: "npc/caravan_alms", type: "caravan" },
  { name: "Grandmother Vex", portrait: "npc/caravan_vex", type: "caravan" },
];
