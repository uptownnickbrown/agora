/* The shop's client. One object per world; every read is normalised here so a
   screen never touches a field the server might not have sent. In the Lab
   (store.offline) the same interface is answered by shop/mock.ts. */
import { api, ApiError } from "../../../api";
import { game } from "../../store";
import { PLACEMENTS, registerPieces } from "./kit";
import type { MockOptions } from "./mock";
import type {
  ActResponse, Answer, Curve, Customer, Front, FrontId, Kit, Opening, Perks, Piece, Reveal, RowShop, RushShelf,
  RushStart, Shelf, ShopApi,
} from "./types";
import { TYPE_LABEL } from "./words";

const num = (v: unknown, d = 0): number => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && isFinite(+v) ? +v : d);
const arr = <T = any>(v: unknown): T[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : v == null ? d : String(v));
const rankName = (r: any): string | null => (r == null ? null : typeof r === "string" ? r : str(r.name ?? r.id, "") || null);

export const BASE_PERKS: Perks = { walk_ins: 0, patience: 0, duration: 0, tip_pct: 0, streak_start: 0, overnight_pct: 0, charm: 0 };

export function normPerks(p: any): Perks {
  const o = p ?? {};
  const dur = num(o.duration ?? o.duration_s);
  return {
    walk_ins: num(o.walk_ins) + num(o.flush) + num(o.regulars) + num(o.caravan), patience: num(o.patience),
    duration: dur >= 45 ? dur - 60 : dur,
    tip_pct: num(o.tip_pct), streak_start: num(o.streak_start), overnight_pct: num(o.overnight_pct), charm: num(o.charm) + num(o.stretch_pct),
  };
}

const frontId = (v: unknown): FrontId => (v === "front_fine" || v === "front_grand" ? v : "front_base");

function normShelf(s: any): Shelf {
  const y = s?.yesterday;
  return {
    good_id: str(s?.good_id ?? s?.good), price: num(s?.price), qty: num(s?.qty ?? s?.stock_qty), sold_total: num(s?.sold_total),
    going: num(s?.going ?? s?.going_price),
    rivals: arr(s?.rivals).map((r) => ({ name: str(r?.name ?? r?.merchant, "A classmate"), portrait: r?.portrait ?? null, price: num(r?.price) })).filter((r) => r.price > 0),
    yesterday: y && (num(y.sold) || num(y.walked)) ? { sold: num(y.sold), walked: num(y.walked ?? y.turned_away), price: num(y.price, num(s?.price)) } : null,
  };
}

export function normFront(raw: any): Front {
  const o = raw ?? {}, owner = o.owner ?? {}, rush = o.rush ?? {};
  const history: Front["history"] = {};
  const h = o.history ?? {};
  if (Array.isArray(h)) {
    for (const row of h) (history[str(row?.good_id ?? row?.good)] ??= []).push({ day: num(row?.day), price: num(row?.price), sold: num(row?.sold), walked: num(row?.walked) });
  } else {
    for (const g of Object.keys(h)) history[g] = arr(h[g]).map((d) => ({ day: num(d?.day), price: num(d?.price), sold: num(d?.sold), walked: num(d?.walked) }));
  }
  const last = rush.last;
  return {
    owner: { name: str(owner.name, "You"), shop_name: str(owner.shop_name, "Your shop"), portrait: owner.portrait ?? null, rank: rankName(owner.rank) },
    front: frontId(o.front), equipped: arr<string>(o.equipped).map(String),
    slots: { open: num(o.slots?.open, 2), used: num(o.slots?.used, arr(o.equipped).length) },
    perks: normPerks(o.perks),
    shelves: arr(o.shelves).map(normShelf).filter((s) => s.good_id),
    stockable: arr(o.stockable).map((s) => ({ good_id: str(s?.good_id ?? s?.good), held: num(s?.held ?? s?.qty), going: num(s?.going) })).filter((s) => s.good_id),
    rush: {
      available: rush.available !== false, reason: rush.reason ? str(rush.reason) : null, used_today: num(rush.used_today), limit: num(rush.limit, 1),
      open_session_id: rush.open_session_id != null ? String(rush.open_session_id) : null,
      last: last ? {
        session_id: last.session_id != null ? String(last.session_id) : null, revenue: num(last.revenue), units: num(last.units), walked: num(last.walked),
        stars: num(last.stars), best_streak: num(last.best_streak), renown: num(last.renown?.gained ?? last.renown), answered: last.answered !== false,
      } : null,
    },
    history,
    forecast: arr(o.forecast).map((f) => ({ good_id: str(f?.good_id), mood: f?.mood === "up" || f?.mood === "down" ? f.mood : "flat" as const })).filter((f) => f.good_id),
  };
}

function normOpening(o: any): Opening {
  const kind = o?.kind === "offer" || o?.kind === "rival" || o?.kind === "walk" ? o.kind : "buy";
  const rival = o?.rival ? { name: str(o.rival.name, "another shop"), price: num(o.rival.price), portrait: o.rival.portrait ?? null } : null;
  return {
    kind, line: str(o?.line), mood: o?.mood ?? null, rival,
    offer: o?.offer != null ? num(o.offer) : kind === "rival" && rival ? rival.price : null,
    halfway: o?.halfway != null ? num(o.halfway) : null,
  };
}

export function normCustomer(c: any): Customer | null {
  if (!c) return null;
  const type = (c.type in TYPE_LABEL ? c.type : "regular") as Customer["type"];
  return {
    i: num(c.i), name: str(c.name, "A customer"), portrait: c.portrait ?? null, type, type_label: str(c.type_label, TYPE_LABEL[type]),
    good_id: str(c.good_id ?? c.good), qty: Math.max(1, num(c.qty, 1)), patience_s: Math.max(3, num(c.patience_s, 8)), tag: num(c.tag), opening: normOpening(c.opening),
  };
}

/** Seconds left on the server's clock, whatever it calls them. */
const left = (r: any): number | null => (r?.time_left_s != null ? num(r.time_left_s) : r?.remaining_s != null ? num(r.remaining_s) : null);

const normRushShelves = (v: unknown): RushShelf[] => arr(v).map((s) => ({ good_id: str(s?.good_id ?? s?.good), price: num(s?.price), qty: num(s?.qty) }));

export function normStart(r: any): RushStart {
  return {
    session_id: String(r?.session_id ?? r?.id ?? ""), duration_s: num(r?.duration_s, 60), remaining_s: left(r),
    customers_total: num(r?.customers_total, 10), shelves: normRushShelves(r?.shelves), perks: normPerks(r?.perks), customer: normCustomer(r?.customer),
    streak: num(r?.streak), stars: num(r?.stars), revenue: num(r?.revenue), resumed: !!r?.resumed,
  };
}

export function normAct(r: any): ActResponse {
  const x = r?.result;
  const sold = !!x?.sold;
  return {
    result: x ? {
      sold, qty: num(x.qty, sold ? 1 : 0), price: num(x.price), coins: num(x.coins, num(x.price) * num(x.qty, 1)),
      mood: x.mood === "steal" || x.mood === "happy" || x.mood === "grumble" ? x.mood : sold ? "happy" : "walk", line: str(x.line), tip: num(x.tip),
    } : null,
    streak: num(r?.streak), stars: num(r?.stars), star: typeof (x?.star ?? r?.star) === "boolean" ? !!(x?.star ?? r?.star) : undefined,
    shelves: normRushShelves(r?.shelves), customer: normCustomer(r?.customer), done: !!r?.done || !r?.customer,
    reason: r?.reason ?? null, remaining_s: left(r),
  };
}

export function normReveal(r: any): Reveal {
  const curves: Record<string, Curve> = {};
  for (const g of Object.keys(r?.curves ?? {})) {
    const c = r.curves[g] ?? {};
    curves[g] = {
      budgets: arr(c.budgets).map((b) => num(b)).sort((a, b) => b - a), your_tag: num(c.your_tag),
      sweet_spot: { price: num(c.sweet_spot?.price), revenue: num(c.sweet_spot?.revenue) }, your_revenue: num(c.your_revenue),
    };
  }
  const q = r?.question;
  return {
    revenue: num(r?.revenue), units: num(r?.units), walked: num(r?.walked), stars: num(r?.stars), best_streak: num(r?.best_streak),
    renown: num(r?.renown?.gained ?? r?.renown), tips: num(r?.tips),
    // `paid` arrives as the total for that customer; the chart wants it per unit
    customers: arr(r?.customers).map((c) => {
      const qty = Math.max(1, num(c?.qty, 1)), bought = c?.outcome === "bought";
      return {
        name: str(c?.name, "A customer"), portrait: c?.portrait ?? null, type: c?.type ?? "regular", good_id: str(c?.good_id ?? c?.good), qty,
        budget: num(c?.budget), outcome: bought || c?.outcome === "bare" ? c.outcome : "walked",
        paid: bought && c?.paid != null ? Math.round(num(c.paid) / qty) : null,
      };
    }),
    curves,
    question: q && arr(q.choices).length ? { id: String(q.id ?? ""), lo_id: q.lo_id ?? null, prompt: str(q.prompt), choices: arr(q.choices).map((c) => str(typeof c === "object" && c ? c.text ?? c.label : c)), context: typeof q.context === "string" ? q.context : null } : null,
    answered: r?.answered && typeof r.answered === "object" ? { choice: num(r.answered.choice, -1), correct: !!r.answered.correct } : null,
  };
}

function normPiece(p: any): Piece {
  const perk = p?.perk && typeof p.perk === "object" ? { kind: str(p.perk.kind), value: num(p.perk.value) } : null;
  // `layer` names the kit.json painting when there is one; keepsakes and the older cosmetics are painted from their `icon`
  const layer = str(p?.layer);
  const asset = layer && PLACEMENTS[layer] && !p?.place ? `shopkit/${layer}` : str(p?.asset ?? p?.icon) || (layer ? `shopkit/${layer}` : "");
  return {
    id: str(p?.id), name: str(p?.name, str(p?.id)), slot: str(p?.slot, str(p?.id)), asset,
    onFront: p?.where !== "owner", place: p?.place ?? null, perk_text: p?.perk_text ?? null,
    price: p?.price != null ? num(p.price) : null, earned_by: p?.earned_by ?? null, perk, blurb: p?.blurb ?? null,
    owned: !!p?.owned, equipped: !!p?.equipped, affordable: !!p?.affordable, locked: p?.locked ? str(p.locked) : null,
  };
}

export function normKit(k: any): Kit {
  const pieces = arr(k?.pieces).map(normPiece).filter((p) => p.id);
  registerPieces(pieces);
  return {
    pieces,
    slots: { open: num(k?.slots?.open, 2), used: num(k?.slots?.used) }, front: frontId(k?.front),
    fronts: arr(k?.fronts).map((f) => ({ id: frontId(f?.id), name: f?.name, price: num(f?.price), rank: rankName(f?.rank), owned: !!f?.owned, current: f?.current ?? f?.id === k?.front, locked: f?.locked ? str(f.locked) : null, perk_text: f?.blurb ?? f?.perk_text ?? null })),
    perks: k?.perks ? normPerks(k.perks) : undefined,
  };
}

function normShops(v: any): RowShop[] {
  return arr(v?.shops ?? v).map((s) => ({
    player_id: String(s?.player_id ?? s?.id ?? ""), name: str(s?.name ?? s?.merchant, "A classmate"), shop_name: str(s?.shop_name, `${str(s?.name, "A")}'s shop`),
    portrait: s?.portrait ?? null, rank: rankName(s?.rank), house: typeof s?.house === "string" ? s.house : s?.house?.name ?? null,
    front: frontId(s?.front), equipped: arr<string>(s?.equipped).map(String), shelves: normRushShelves(s?.shelves), open: s?.open !== false, you: !!(s?.me ?? s?.you),
  }));
}

/** A friendly sentence out of whatever went wrong. */
export function errorLine(e: unknown, fallback = "That did not go through. Try again."): string {
  if (e instanceof ApiError) return e.status >= 500 ? "The town clerk dropped the ledger. Try again in a moment." : e.message || fallback;
  if (e instanceof TypeError) return "The line to town dropped. Check your connection.";
  const m = (e as any)?.message;
  return typeof m === "string" && m && m.length < 140 ? m : fallback;
}

/** True when the request never reached the server (or the server fell over), so a retry is worth it. */
export const isDropped = (e: unknown) => e instanceof TypeError || (e instanceof ApiError && e.status >= 500);
/** True when the server says the rush has moved on without us (stale customer, closed session). */
export const isStale = (e: unknown) => {
  const s = (e as any)?.status;
  return s === 409 || s === 410 || s === 400 || s === 404;
};

function liveShop(wid: string): ShopApi {
  const base = `/worlds/${wid}`;
  return {
    mock: false,
    front: async () => normFront(await api.get(`${base}/shop/front`)),
    setShelf: async (good_id, price, qty) => { await api.post(`${base}/shop`, { good_id, price, qty, stock_qty: qty }); },
    rushStart: async () => normStart(await api.post(`${base}/shop/rush`, {})),
    rushAct: async (body) => normAct(await api.post(`${base}/shop/rush/act`, body)),
    rushGet: async (session_id) => {
      const r = await api.get(`${base}/shop/rush/${session_id}`);
      return r?.done || r?.reveal ? { reveal: normReveal(r.reveal ?? r) } : { open: normStart(r) };
    },
    rushFinish: async (session_id) => normReveal(await api.post(`${base}/shop/rush/finish`, { session_id })),
    rushAnswer: async (session_id, choice): Promise<Answer> => {
      const r = await api.post(`${base}/shop/rush/answer`, { session_id, choice });
      return { correct: !!r?.correct, explanation: str(r?.explanation), mastery: r?.mastery ?? null, correct_index: r?.correct_index ?? null };
    },
    kit: async () => normKit(await api.get(`${base}/shop/kit`)),
    kitBuy: async (id) => { const r = await api.post(`${base}/shop/kit/buy`, { id }); return { auto_equipped: r?.auto_equipped !== false }; },
    kitEquip: async (id, on) => { await api.post(`${base}/shop/kit/equip`, { id, on }); },
    setFront: async (id) => { await api.post(`${base}/shop/front`, { id }); },
    shops: async () => normShops(await api.get(`${base}/shops`)),
    buyFrom: async (player_id, good_id, qty) => (await api.post(`${base}/shops/${player_id}/buy`, { good_id, qty })) ?? {},
  };
}

/** The in-memory stand-in, fetched only when a screen runs offline (the Lab), so it never rides in the live shop chunk. */
function lazyMock(opts: MockOptions): ShopApi {
  let real: Promise<any> | null = null;
  const load = () => (real ??= import("./mock").then((m) => m.createMockShop(opts)));
  const call = (k: string) => (...a: any[]) => load().then((m) => m[k](...a));
  const names = ["front", "setShelf", "rushStart", "rushAct", "rushGet", "rushFinish", "rushAnswer", "kit", "kitBuy", "kitEquip", "setFront", "shops", "buyFrom", "cannedReveal"];
  return Object.assign({ mock: true }, Object.fromEntries(names.map((k) => [k, call(k)]))) as unknown as ShopApi;
}

let cached: { key: string; api: ShopApi } | null = null;
let mockOptions: MockOptions = {};

/** The Lab sets which fixture life the mock should start in (and resets it). */
export function useMockShop(opts: MockOptions) { mockOptions = opts; cached = null; }

/** The shop client for the current world: the live one, or the mock when the store is offline. */
export function shopApi(): ShopApi {
  const s = game();
  const key = s.offline ? "mock" : `live:${s.wid}`;
  if (!cached || cached.key !== key) cached = { key, api: s.offline ? lazyMock(mockOptions) : liveShop(s.wid ?? "") };
  return cached.api;
}
