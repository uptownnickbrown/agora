/* Market Square: where the screens get their data. The live source talks to
   the economy endpoints; the Lab swaps in a pretend market with the same
   shape (setMarketSource), so every state can be played without a server. */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../../../api";
import { game, onWorldEvent } from "../../store";
import type { WorldEvent } from "../../types";
import type { Board, CatalogGood, Deal, Lane, OrderBody, OrderResult, Side } from "./types";

export interface MarketSource {
  board(): Promise<Board>;
  lane(good: string): Promise<Lane>;
  order(body: OrderBody): Promise<OrderResult>;
  cancel(orderId: string): Promise<void>;
  pulse(): Promise<{ ticked: boolean; next_in: number }>;
  catalog(): Promise<CatalogGood[] | null>;
  /** live trade messages: {type: "trade", good_id, price, qty, town?} */
  subscribe(fn: (e: WorldEvent) => void): () => void;
  /** Shop Row (GET /shops): classmates' shelf tags, for the gap between the Row and the lane. Optional: the Lab has none. */
  row?(): Promise<RowLite[] | null>;
}

let override: MarketSource | null = null;
/** The Lab (or a test) hands the market a pretend source. Pass null to undo. */
export function setMarketSource(src: MarketSource | null) { override = src; }

const liveCache = new Map<string, MarketSource>();
function live(wid: string): MarketSource {
  let src = liveCache.get(wid);
  if (!src) {
    const w = `/worlds/${wid}`;
    src = {
      board: () => api.get(`${w}/market/board`),
      lane: (good) => api.get(`${w}/markets/${good}/lane`),
      order: (body) => api.post(`${w}/orders`, body),
      cancel: async (id) => { await api.del(`${w}/orders/${id}`); },
      pulse: async () => (await api.maybe("POST", `${w}/market/pulse`)) ?? { ticked: false, next_in: 60 },
      catalog: async () => {
        const c = await api.maybe("GET", `${w}/catalog`);
        return c && Array.isArray(c.goods) ? c.goods : null;
      },
      subscribe: onWorldEvent,
      row: async () => { const r = await api.maybe("GET", `${w}/shops`); return r ? normRow(r) : null; },
    };
    liveCache.set(wid, src);
  }
  return src;
}

export function sourceFor(wid: string | null, offline: boolean): MarketSource | null {
  if (override) return override;
  if (offline || !wid) return null;
  return live(wid);
}

/* ───────── Shop Row, as the lane needs it ───────── */

/** One classmate's shop as the lane needs it (GET /shops, trimmed). */
export interface RowLite {
  player_id: string; name: string; shop_name: string; portrait?: string | null; me?: boolean;
  shelves: { good_id: string; price: number; qty: number }[];
  limits?: { left_today?: number; bands?: Record<string, [number, number]> } | null;
}

export function normRow(v: unknown): RowLite[] {
  const arr = Array.isArray(v) ? v : Array.isArray((v as any)?.shops) ? (v as any).shops : [];
  return arr.map((s: any) => ({
    player_id: String(s?.player_id ?? ""), name: String(s?.name ?? "A classmate"), shop_name: String(s?.shop_name ?? `${s?.name ?? "A"}'s shop`),
    portrait: s?.portrait ?? null, me: !!(s?.me ?? s?.you),
    shelves: (Array.isArray(s?.shelves) ? s.shelves : []).map((x: any) => ({ good_id: String(x?.good_id), price: Number(x?.price) || 0, qty: Number(x?.qty) || 0 })),
    limits: s?.limits && typeof s.limits === "object" ? { left_today: typeof s.limits.left_today === "number" ? s.limits.left_today : undefined, bands: s.limits.bands ?? {} } : null,
  }));
}

/* ───────── deep links: openLane("bread", "sell") from any screen ───────── */

/** Where a lane opens. `price`, `qty` and `from` come from the Auction Ring's
    "leave my price": the lane opens on that side with the price already set
    and a line about the sign (or stall) that will wait there. */
export interface MarketIntent { good: string | null; side?: Side; curves?: boolean; price?: number; qty?: number; from?: "ring" }
export type LaneExtra = Pick<MarketIntent, "price" | "qty" | "from">;

const posInt = (v: unknown): number | undefined => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : undefined; };
const extraOf = (p: Record<string, string | undefined> | null | undefined): LaneExtra => {
  const out: LaneExtra = {};
  const price = posInt(p?.price), qty = posInt(p?.qty);
  if (price) out.price = price;
  if (qty) out.qty = qty;
  if (p?.from === "ring") out.from = "ring";
  return out;
};
const extraParams = (x?: LaneExtra): Record<string, string> => {
  const out: Record<string, string> = {};
  if (x?.price) out.price = String(Math.round(x.price));
  if (x?.qty) out.qty = String(Math.round(x.qty));
  if (x?.from) out.from = x.from;
  return out;
};

/** The lane named in the address bar's `?good=bread&side=sell&price=14&from=ring` (the store keeps it across reloads). */
export function intentFromParams(p: Record<string, string> | null | undefined): MarketIntent | null {
  const good = p?.good;
  if (!good) return null;
  return { good, side: p.side === "buy" || p.side === "sell" ? p.side : undefined, curves: p.view === "curves" || undefined, ...extraOf(p) };
}
/** The store primes a lane with only a good and a side; the standing price rides in the address, so put them together. */
export function withParams(i: MarketIntent | null, p: Record<string, string> | null | undefined): MarketIntent | null {
  if (!i || !i.good || i.price || p?.good !== i.good) return i;
  return { ...i, ...extraOf(p) };
}
let pending: MarketIntent | null = null;
const intentListeners = new Set<() => void>();

/** Send the player to a good's lane (or to the board with `null`). */
export function openLane(good: string | null, side?: Side, extra?: LaneExtra) {
  pending = { good, side, ...extra };
  intentListeners.forEach((fn) => fn());
  game().go("market", good ? { params: { good, ...(side ? { side } : {}), ...extraParams(extra) } } : undefined);
}
/** Set where the Market opens next, without navigating (the Lab uses this). */
export function primeLane(good: string | null, side?: Side, curves?: boolean, extra?: LaneExtra) { pending = { good, side, curves, ...extra }; }
/** Where the Market should open. Reading it is pure (React may render twice);
    `takeIntent` clears it once the screen has it. */
export function peekIntent(): MarketIntent | null { return pending; }
export function takeIntent(): MarketIntent | null {
  const i = pending;
  pending = null;
  return i;
}
export function onIntent(fn: () => void): () => void {
  intentListeners.add(fn);
  return () => { intentListeners.delete(fn); };
}
/** Keep the lane in the address bar so a reload (or a pasted link) lands on it. */
export function writeLaneUrl(good: string | null, side?: Side, extra?: LaneExtra) {
  const g = game();
  if (g.place !== "market") return;
  const want: Record<string, string> = good ? { good, ...(side ? { side } : {}), ...extraParams(extra) } : {};
  const have = g.params ?? {};
  if (Object.keys(want).length === Object.keys(have).length && Object.entries(want).every(([k, v]) => have[k] === v)) return;
  g.setParams(want);
}

/* ───────── hooks ───────── */

const sayError = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong.");

/** The board, kept fresh while the market is open. */
export function useBoard(src: MarketSource | null, active: boolean) {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!src) return;
    try { setBoard(await src.board()); setError(null); } catch (e) { setError(sayError(e)); }
  }, [src]);
  useEffect(() => {
    load();
    if (!active) return;
    const t = window.setInterval(() => { if (!document.hidden) load(); }, 20000);
    return () => window.clearInterval(t);
  }, [load, active]);
  return { board, error, reload: load };
}

/** One good's lane, polled so stalls sell and buyers arrive while you watch. */
export function useLane(src: MarketSource | null, good: string | null) {
  const [lane, setLane] = useState<Lane | null>(null);
  const [error, setError] = useState<string | null>(null);
  const want = useRef(good);
  want.current = good;
  const load = useCallback(async (): Promise<Lane | null> => {
    if (!src || !good) return null;
    try {
      const l = await src.lane(good);
      if (want.current === good) { setLane(l); setError(null); }
      return l;
    } catch (e) {
      if (want.current === good) setError(sayError(e));
      return null;
    }
  }, [src, good]);
  useEffect(() => {
    setLane((l) => (l && l.good_id === good ? l : null));
    setError(null);
    if (!good) return;
    load();
    const t = window.setInterval(() => { if (!document.hidden) load(); }, 7000);
    return () => window.clearInterval(t);
  }, [load, good]);
  return { lane, error, reload: load };
}

/** Nudge the world's clock while a market screen is open (the server ticks at
    most once a minute, whoever asks), and tell the caller when it moved. */
export function usePulse(src: MarketSource | null, onTick: () => void) {
  const cb = useRef(onTick);
  cb.current = onTick;
  useEffect(() => {
    if (!src) return;
    let timer = 0, live = true;
    const beat = async () => {
      let wait = 60;
      try {
        if (!document.hidden) {
          const out = await src.pulse();
          if (!live) return;
          if (out.ticked) cb.current();
          wait = Math.max(5, Math.min(90, (out.next_in ?? 60) + 1));
        }
      } catch { /* the pulse is a courtesy: a miss just waits for the next beat */ }
      if (live) timer = window.setTimeout(beat, wait * 1000);
    };
    timer = window.setTimeout(beat, 600);
    return () => { live = false; window.clearTimeout(timer); };
  }, [src]);
}

let dealSeq = 0;
/** The "just now" tape: seeded from the lanes, then fed by live trades. A
    deal is added once: `seen` remembers the newest moment known per good. */
export function useDeals(src: MarketSource | null, onTrade: (good: string) => void) {
  const [deals, setDeals] = useState<Deal[]>([]);
  const seen = useRef(new Map<string, number>());
  const cb = useRef(onTrade);
  cb.current = onTrade;
  const add = useCallback((items: Deal[]) => {
    if (items.length) setDeals((cur) => items.concat(cur).sort((a, b) => b.at - a.at).slice(0, 40));
  }, []);
  const seed = useCallback((good: string, recent: { price: number; qty: number; secs_ago: number }[]) => {
    const now = Date.now();
    const last = seen.current.get(good);
    const items = recent.slice(0, 10)
      .map((r) => ({ id: `d${++dealSeq}`, good, price: r.price, qty: r.qty, at: now - r.secs_ago * 1000, fresh: last != null }))
      .filter((d) => last == null || d.at > last + 1500);
    if (items.length || last == null) seen.current.set(good, Math.max(last ?? 0, ...items.map((d) => d.at), now - 86400000));
    add(items);
  }, [add]);
  const push = useCallback((good: string, price: number, qty: number) => {
    const now = Date.now();
    seen.current.set(good, now);
    add([{ id: `d${++dealSeq}`, good, price, qty, at: now, fresh: true }]);
  }, [add]);
  useEffect(() => {
    if (!src) return;
    return src.subscribe((e) => {
      if (e.type !== "trade" || !e.good_id) return;
      push(String(e.good_id), Number(e.price) || 0, Number(e.qty) || 1);
      cb.current(String(e.good_id));
    });
  }, [src, push]);
  return { deals, seed, push };
}
