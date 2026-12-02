/* The shop's client. One object per world; every read is normalised here so a
   screen never touches a field the server might not have sent. In the Lab
   (store.offline) the same interface is answered by shop/mock.ts. */
import { api, ApiError } from "../../../api";
import { game } from "../../store";
import { PLACEMENTS, registerPieces } from "./kit";
import type { MockOptions } from "./mock";
import type {
  ActResponse, Answer, BellTokens, Cheers, Consignment, Curve, Customer, Front, FrontId, Kit, Opening, Patron, Pays, Perks, Piece, Regular, Rent, Reveal, RowShop, RushShelf,
  RushStart, Shelf, ShopApi, Slots, Standing, Suggest, Tell,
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

const standing = (v: unknown): Standing => (v === "fond" || v === "warm" || v === "wary" ? v : typeof v === "number" ? (v >= 2 ? "fond" : v === 1 ? "warm" : v < 0 ? "wary" : "new") : "new");
const pushHow = (v: unknown) => (v === "landed" || v === "missed" || v === "walked" ? v : null);
const upsellHow = (v: unknown) => (v === "took" || v === "declined" ? v : null);

export function normTokens(t: any): BellTokens | null {
  if (!t || typeof t !== "object") return null;
  const held = num(t.held ?? t.tokens), per = num(t.per_day, 2), used = num(t.used_today);
  return { held, cap: num(t.cap, 3), per_day: per, used_today: used, can_use: t.can_use != null ? !!t.can_use : held > 0 && used < per, waiting: arr(t.waiting).map(String) };
}

export function normRegular(r: any): Regular {
  return {
    persona: r?.persona ?? null, name: str(r?.name, "A regular"), portrait: r?.portrait ?? null, visits: num(r?.visits), units: num(r?.units),
    standing: standing(r?.standing), last_day: r?.last_day != null ? num(r.last_day) : null, last_good: r?.last_good ?? null, note: r?.note ? str(r.note) : null,
    change: r?.change === "new" || r?.change === "up" || r?.change === "down" ? r.change : null,
  };
}

const frontId = (v: unknown): FrontId => (v === "front_fine" || v === "front_grand" ? v : "front_base");

/* The one tag recommendation, in either server shape: `suggest {tag, basis, confidence, line...}` or `rec {suggest, basis, confidence}`.
   "too_few" is kept even with no tag: it is the server saying no sweet spot can be claimed. */
const CONF = ["steady", "lead", "too_few", "good", "rough"] as const;
const normSuggest = (s: any, rec?: any): Suggest | null => {
  const r = rec && typeof rec === "object" ? rec : null;
  const o = s && typeof s === "object" ? s : r ? { tag: r.suggest, line: r.basis, basis: r.basis, confidence: r.confidence } : null;
  if (!o) return typeof s === "number" && s > 0 ? { tag: s, can_pay_pct: 60, qty: 0, line: "" } : null;
  const confidence = CONF.includes(o.confidence ?? r?.confidence) ? (o.confidence ?? r?.confidence) : null;
  const tag = num(o.tag ?? r?.suggest);
  if (tag <= 0 && confidence !== "too_few") return null;
  const basis = o.basis ?? r?.basis;
  return { tag, can_pay_pct: num(o.can_pay_pct, 60), qty: num(o.qty), line: str(o.line ?? basis), basis: basis ? str(basis) : null, confidence, why: o.why ? str(o.why) : null, crowd: o.crowd != null ? num(o.crowd) : null };
};
/** The two live Market numbers (null when nobody stands there, or an older server that does not send them). */
const mkt = (s: any): { market_pays: number | null; market_asks: number | null } => {
  const one = (k: string) => { const v = s?.[k] ?? s?.rec?.[k]; return v != null && num(v) > 0 ? num(v) : null; };
  return { market_pays: one("market_pays"), market_asks: one("market_asks") };
};
const normGrades = (g: any): Record<string, number> => (g && typeof g === "object" ? Object.fromEntries(Object.entries(g).map(([k, v]) => [k, Math.max(0, Math.min(2, num(v)))]).filter(([, v]) => (v as number) > 0)) : {});
export const normPatron = (p: any): Patron | null => (p && typeof p === "object" && num(p.total) > 0
  ? { total: num(p.total), plaques: num(p.plaques, 1), first_patron: !!p.first_patron, best: p.best && typeof p.best === "object" ? { tier: str(p.best.tier), fixture: str(p.best.fixture) } : null } : null);
function normSlots(s: any, used: number): Slots {
  const n = s?.next_spot;
  return {
    open: num(s?.open, 2), used: num(s?.used, used), rank: s?.rank != null ? num(s.rank) : null, front: s?.front != null ? num(s.front) : null, bought: num(s?.bought), max: num(s?.max, 10),
    next_spot: n && typeof n === "object" && num(n.price) > 0 ? { n: num(n.n, 1), price: num(n.price), affordable: !!n.affordable, short: num(n.short) } : null,
  };
}
function normRent(r: any): Rent | null {
  if (!r || typeof r !== "object" || !(num(r.per_day) > 0 || num(r.fixed) > 0)) return null;
  const fixed = num(r.fixed, num(r.per_day));
  return {
    per_day: num(r.per_day, fixed), starts: r.starts ? str(r.starts) : null, fixed, share_pct: num(r.share_pct), text: r.text ? str(r.text) : null,
    last: r.last && typeof r.last === "object" ? { day: num(r.last.day), coins: num(r.last.coins), fixed: num(r.last.fixed), share: num(r.last.share), takings: num(r.last.takings) } : null,
    // the server's one running bill for tonight: every "rent tonight" on every screen prints this, never a sum of its own
    tonight: r.tonight && typeof r.tonight === "object" && r.tonight.due != null ? { fixed: num(r.tonight.fixed, fixed), share_pct: num(r.tonight.share_pct, num(r.share_pct)), takings: num(r.tonight.takings), share: num(r.tonight.share), due: num(r.tonight.due), so_far: r.tonight.so_far !== false, line: r.tonight.line ? str(r.tonight.line) : null } : null,
    compare: arr(r.compare).map((c) => ({
      front: frontId(c?.front), name: str(c?.name), fixed: num(c?.fixed), share_pct: num(c?.share_pct), owned: !!c?.owned, current: !!c?.current,
      days: arr(c?.days).map((d) => ({ day: num(d?.day), takings: num(d?.takings), rent: num(d?.rent) })), total: num(c?.total),
    })),
    can_move: !!r.can_move,
  };
}
export function normConsignment(c: any): Consignment | null {
  if (!c || typeof c !== "object" || !c.good_id || num(c.qty) <= 0) return null;
  return {
    supplier: { name: str(c.supplier?.name, "A supplier"), portrait: c.supplier?.portrait ?? null }, good_id: str(c.good_id), qty: num(c.qty), wholesale: num(c.wholesale),
    suggest_tag: num(c.suggest_tag), owed_if_all_sell: num(c.owed_if_all_sell, num(c.qty) * num(c.wholesale)), line: str(c.line), tag: c.tag != null ? num(c.tag) : null,
  };
}

/** a day-book row's tag (when the server sends one; `price` is the average a unit sold for) and whether a rush crowd came that day */
const histExtra = (d: any): { tag?: number; rush?: boolean } => ({ ...(d?.tag != null ? { tag: num(d.tag) } : {}), ...(typeof d?.rush === "boolean" ? { rush: d.rush } : {}) });
function normShelf(s: any): Shelf {
  const y = s?.yesterday;
  return {
    good_id: str(s?.good_id ?? s?.good), price: num(s?.price), qty: num(s?.qty ?? s?.stock_qty), sold_total: num(s?.sold_total),
    going: num(s?.going ?? s?.going_price), suggest: normSuggest(s?.suggest, s?.rec), ...mkt(s),
    rivals: arr(s?.rivals).map((r) => ({ name: str(r?.name ?? r?.merchant, "A classmate"), portrait: r?.portrait ?? null, price: num(r?.price) })).filter((r) => r.price > 0),
    yesterday: y && (num(y.sold) || num(y.walked)) ? { sold: num(y.sold), walked: num(y.walked ?? y.turned_away), price: num(y.price, num(s?.price)), ...(y.tag != null ? { tag: num(y.tag) } : {}) } : null,
  };
}

export function normFront(raw: any): Front {
  const o = raw ?? {}, owner = o.owner ?? {}, rush = o.rush ?? {};
  const history: Front["history"] = {};
  const h = o.history ?? {};
  if (Array.isArray(h)) {
    for (const row of h) (history[str(row?.good_id ?? row?.good)] ??= []).push({ day: num(row?.day), price: num(row?.price), sold: num(row?.sold), walked: num(row?.walked), ...histExtra(row) });
  } else {
    for (const g of Object.keys(h)) history[g] = arr(h[g]).map((d) => ({ day: num(d?.day), price: num(d?.price), sold: num(d?.sold), walked: num(d?.walked), ...histExtra(d) }));
  }
  const last = rush.last;
  return {
    owner: { name: str(owner.name, "You"), shop_name: str(owner.shop_name, "Your shop"), portrait: owner.portrait ?? null, rank: rankName(owner.rank), patron: normPatron(owner.patron) },
    front: frontId(o.front), equipped: arr<string>(o.equipped).map(String), grades: normGrades(o.grades),
    stage5: o.rent?.fixed != null || o.slots?.max != null || o.grades != null,
    slots: normSlots(o.slots, arr(o.equipped).length),
    perks: normPerks(o.perks),
    shelves: arr(o.shelves).map(normShelf).filter((s) => s.good_id),
    stockable: arr(o.stockable).map((s) => ({ good_id: str(s?.good_id ?? s?.good), held: num(s?.held ?? s?.qty), going: num(s?.going), suggest: normSuggest(s?.suggest, s?.rec), ...mkt(s) })).filter((s) => s.good_id),
    rush: {
      available: rush.available !== false, reason: rush.reason ? str(rush.reason) : null, used_today: num(rush.used_today), limit: num(rush.limit, 1),
      open_session_id: rush.open_session_id != null ? String(rush.open_session_id) : null,
      last: last ? {
        session_id: last.session_id != null ? String(last.session_id) : null, revenue: num(last.revenue), units: num(last.units), walked: num(last.walked),
        stars: num(last.stars), best_streak: num(last.best_streak), renown: num(last.renown?.gained ?? last.renown), answered: last.answered !== false,
        grand_opening: !!last.grand_opening, edge_pct: last.edge_pct != null ? num(last.edge_pct) : null,
      } : null,
      free_left: rush.free_left != null ? num(rush.free_left) : null, needs_token: !!rush.needs_token, tokens: normTokens(rush.tokens),
      grand_opening: !!rush.grand_opening, encore: !!rush.encore, regulars: arr(rush.regulars).map(normRegular),
      open_remaining_s: rush.open_remaining_s != null ? num(rush.open_remaining_s) : null,
      consignment: normConsignment(rush.consignment),
      // the oldest post-rush question still waiting (server); absent on an older server, so the till falls back to this device's book
      ...("question_waiting" in rush ? { question_waiting: rush.question_waiting?.session_id ? { session_id: String(rush.question_waiting.session_id), day: rush.question_waiting.day != null ? num(rush.question_waiting.day) : null } : null } : {}),
    },
    rent: normRent(o.rent),
    history,
    forecast: arr(o.forecast).map((f) => ({ good_id: str(f?.good_id), mood: f?.mood === "up" || f?.mood === "down" ? f.mood : "flat" as const })).filter((f) => f.good_id),
  };
}

function normOpening(o: any): Opening {
  const kind = o?.kind === "offer" || o?.kind === "rival" || o?.kind === "walk" ? o.kind : "buy";
  const rival = o?.rival ? { name: str(o.rival.name, "another shop"), price: num(o.rival.price), portrait: o.rival.portrait ?? null } : null;
  const push = kind === "buy" && o?.push && num(o.push.nudge) > 0 ? { nudge: num(o.push.nudge), bold: num(o.push.bold, num(o.push.nudge)), max: num(o.push.max, num(o.push.bold, num(o.push.nudge))) } : null;
  const upsell = kind === "buy" && o?.upsell && num(o.upsell.price) > 0 ? { qty: Math.max(2, num(o.upsell.qty, 2)), price: num(o.upsell.price), total: num(o.upsell.total, num(o.upsell.price) * Math.max(2, num(o.upsell.qty, 2))) } : null;
  return {
    kind, line: str(o?.line), mood: o?.mood ?? null, rival,
    offer: o?.offer != null ? num(o.offer) : kind === "rival" && rival ? rival.price : null,
    halfway: o?.halfway != null ? num(o.halfway) : null, push, upsell,
    noticed: typeof o?.noticed === "string" && o.noticed ? o.noticed : null,
    lower: kind === "walk" && o?.lower && num(o.lower.suggest) > 0 ? { suggest: num(o.lower.suggest), min: num(o.lower.min, 1) } : null,
  };
}

const normTells = (v: unknown): Tell[] => arr(v).map((t): Tell => ({ id: str(t?.id), about: t?.about === "temper" || t?.about === "memory" ? t.about : "purse", text: str(t?.text) })).filter((t) => t.text);

export function normCustomer(c: any): Customer | null {
  if (!c) return null;
  const type = (c.type in TYPE_LABEL ? c.type : "regular") as Customer["type"];
  return {
    i: num(c.i), name: str(c.name, "A customer"), portrait: c.portrait ?? null, type, type_label: str(c.type_label, TYPE_LABEL[type]),
    good_id: str(c.good_id ?? c.good), qty: Math.max(1, num(c.qty, 1)), patience_s: Math.max(3, num(c.patience_s, 8)), tag: num(c.tag), opening: normOpening(c.opening),
    tells: normTells(c.tells), returning: !!c.returning, coach: c.coach ? str(c.coach) : null, coach_action: c.coach_action ? str(c.coach_action) : null, actions: Array.isArray(c.actions) ? c.actions.map(String) : null, hold_clock: !!c.hold_clock, closing: !!c.closing,
    regular: c.regular && typeof c.regular === "object" ? { visits: num(c.regular.visits), standing: standing(c.regular.standing), note: c.regular.note ? str(c.regular.note) : null } : null,
  };
}

/** Seconds left on the server's clock, whatever it calls them. */
const left = (r: any): number | null => (r?.time_left_s != null ? num(r.time_left_s) : r?.remaining_s != null ? num(r.remaining_s) : null);

const normRushShelves = (v: unknown): RushShelf[] => arr(v).map((s) => ({ good_id: str(s?.good_id ?? s?.good), price: num(s?.price), qty: num(s?.qty), ...mkt(s) }));

export function normStart(r: any): RushStart {
  return {
    session_id: String(r?.session_id ?? r?.id ?? ""), duration_s: num(r?.duration_s, 60), remaining_s: left(r),
    customers_total: num(r?.customers_total, 10), shelves: normRushShelves(r?.shelves), perks: normPerks(r?.perks), customer: normCustomer(r?.customer),
    streak: num(r?.streak), stars: num(r?.stars), revenue: num(r?.revenue), resumed: !!r?.resumed,
    grand_opening: !!r?.grand_opening, token_spent: !!r?.token_spent, coach: r?.coach ? str(r.coach) : null,
    consignment: normConsignment(r?.consignment), closing_customers: num(r?.closing_customers),
  };
}

export function normAct(r: any): ActResponse {
  const x = r?.result;
  const sold = !!x?.sold;
  return {
    result: x ? {
      sold, qty: num(x.qty, sold ? 1 : 0), price: num(x.price), coins: num(x.coins, num(x.price) * num(x.qty, 1)),
      mood: x.mood === "steal" || x.mood === "happy" || x.mood === "grumble" ? x.mood : sold ? "happy" : "walk", line: str(x.line), tip: num(x.tip),
      push: pushHow(x.push), asked: x.asked != null ? num(x.asked) : null, extra: num(x.extra), upsell: upsellHow(x.upsell), streak_broken: !!x.streak_broken,
      timed_out: !!x.timed_out, callback: x.callback === "took" || x.callback === true ? "took" : x.callback === "refused" ? "refused" : null, levy: x.levy && typeof x.levy === "object" && num(x.levy.coins) > 0 ? { per_unit: num(x.levy.per_unit), coins: num(x.levy.coins) } : null,
    } : null,
    streak: num(r?.streak), stars: num(r?.stars), star: typeof (x?.star ?? r?.star) === "boolean" ? !!(x?.star ?? r?.star) : undefined,
    shelves: normRushShelves(r?.shelves), customer: normCustomer(r?.customer), done: !!r?.done || !r?.customer,
    reason: r?.reason ?? null, remaining_s: left(r), relowered: !!r?.relowered,
  };
}

export function normReveal(r: any): Reveal {
  const curves: Record<string, Curve> = {};
  for (const g of Object.keys(r?.curves ?? {})) {
    const c = r.curves[g] ?? {};
    curves[g] = {
      budgets: arr(c.budgets).map((b) => num(b)).sort((a, b) => b - a), your_tag: num(c.your_tag),
      sweet_spot: { price: num(c.sweet_spot?.price), revenue: num(c.sweet_spot?.revenue) }, your_revenue: num(c.your_revenue),
      beat_single_tag: !!c.beat_single_tag, your_units: c.your_units != null ? num(c.your_units) : undefined,
      market_unit: c.market_unit != null && num(c.market_unit) > 0 ? num(c.market_unit) : null, going: c.going != null ? num(c.going) : null,
      suggest_next: c.suggest_next && typeof c.suggest_next === "object" ? normSuggest(c.suggest_next) : c.suggest_next != null && num(c.suggest_next) > 0 ? num(c.suggest_next) : null,
      ...("sweet" in c ? { sweet: c.sweet && typeof c.sweet === "object" ? { price: num(c.sweet.price), revenue: num(c.sweet.revenue) } : c.sweet != null && num(c.sweet) > 0 ? num(c.sweet) : null } : {}),
      ...("sweet_reason" in c ? { sweet_reason: c.sweet_reason ? str(c.sweet_reason) : null } : {}),
      shelf_qty: c.shelf_qty != null ? num(c.shelf_qty) : c.stock_start != null ? num(c.stock_start) : c.stocked != null ? num(c.stocked) : null, ...mkt(c),
    };
  }
  const q = r?.question;
  return {
    revenue: num(r?.revenue), units: num(r?.units), walked: num(r?.walked), stars: num(r?.stars), best_streak: num(r?.best_streak),
    renown: num(r?.renown?.gained ?? r?.renown), tips: num(r?.tips),
    // `paid` arrives as the total for that customer; the chart wants it per unit
    customers: arr(r?.customers).map((c) => {
      const qty = Math.max(1, num(c?.qty, 1)), bought = c?.outcome === "bought";
      // an upsell sells two to someone who came for one: the server says how many really went
      const sold = Math.max(1, num(c?.sold_qty, qty));
      return {
        name: str(c?.name, "A customer"), portrait: c?.portrait ?? null, type: c?.type ?? "regular", good_id: str(c?.good_id ?? c?.good), qty,
        budget: num(c?.budget), outcome: bought || c?.outcome === "bare" ? c.outcome : "walked",
        paid: bought && c?.paid != null ? (c?.unit != null && num(c.unit) > 0 ? num(c.unit) : Math.round(num(c.paid) / sold)) : null,
        room: bought && c?.room != null ? num(c.room) : null, ask: c?.ask != null ? num(c.ask) : null, push: pushHow(c?.push), upsell: upsellHow(c?.upsell),
        returning: !!c?.returning, touchy: !!c?.touchy, tells: arr(c?.tells).map((t) => str(typeof t === "object" && t ? t.text : t)).filter(Boolean),
      };
    }),
    curves,
    question: q && arr(q.choices).length ? { id: String(q.id ?? ""), lo_id: q.lo_id ?? null, prompt: str(q.prompt), choices: arr(q.choices).map((c) => str(typeof c === "object" && c ? c.text ?? c.label : c)), context: typeof q.context === "string" ? q.context : null, shape: q.shape ? str(q.shape) : null, same_qty: q.context && typeof q.context === "object" && q.context.units_a != null && q.context.units_a === q.context.units_b } : null,
    answered: r?.answered && typeof r.answered === "object" ? {
      choice: num(r.answered.choice, -1), correct: !!r.answered.correct, correct_index: r.answered.correct_index != null ? num(r.answered.correct_index) : null,
      explanation: r.answered.explanation ? str(r.answered.explanation) : null, why_wrong: r.answered.why_wrong ? str(r.answered.why_wrong) : null,
    } : null,
    pushes: r?.pushes && typeof r.pushes === "object" ? { tried: num(r.pushes.tried), landed: num(r.pushes.landed), missed: num(r.pushes.missed), walked: num(r.pushes.walked), extra: num(r.pushes.extra) } : null,
    upsells: r?.upsells && typeof r.upsells === "object" ? { offered: num(r.upsells.offered), tried: num(r.upsells.tried), took: num(r.upsells.took) } : null,
    surplus_left: r?.surplus_left != null ? num(r.surplus_left) : null,
    market: r?.market && typeof r.market === "object" && num(r.market.would_pay) > 0
      ? { would_pay: num(r.market.would_pay), took: num(r.market.took), units: num(r.market.units), edge: r.market.edge != null ? num(r.market.edge) : null, edge_pct: r.market.edge_pct != null ? num(r.market.edge_pct) : null } : null,
    regulars: arr(r?.regulars).map(normRegular),
    grand_opening: !!r?.grand_opening, encore: !!r?.encore,
    bell_token: r?.bell_token && typeof r.bell_token === "object" && (num(r.bell_token.granted) > 0 || r.bell_token.converted) ? {
      granted: num(r.bell_token.granted), tokens: num(r.bell_token.tokens), cap: num(r.bell_token.cap, 3), reason: r.bell_token.reason ?? null,
      converted: r.bell_token.converted && typeof r.bell_token.converted === "object" ? { kind: str(r.bell_token.converted.kind), amount: num(r.bell_token.converted.amount), line: str(r.bell_token.converted.line) } : null,
    } : null,
    consignment: r?.consignment && typeof r.consignment === "object" && r.consignment.good_id ? {
      supplier: { name: str(r.consignment.supplier?.name, "The supplier"), portrait: r.consignment.supplier?.portrait ?? null }, good_id: str(r.consignment.good_id), qty: num(r.consignment.qty), sold: num(r.consignment.sold),
      returned: num(r.consignment.returned), wholesale: num(r.consignment.wholesale), owed: num(r.consignment.owed), paid: num(r.consignment.paid, num(r.consignment.owed)), kept: num(r.consignment.kept), line: str(r.consignment.line),
    } : null,
    levy: r?.levy && typeof r.levy === "object" && num(r.levy.coins) > 0 ? { coins: num(r.levy.coins), per_unit: Object.fromEntries(Object.entries(r.levy.per_unit ?? {}).map(([g, v]) => [g, num(v)])) } : null,
    void: !!r?.void,
    unmet: num(r?.unmet),
  };
}

export function normPays(r: any): Pays | null {
  if (!r || typeof r !== "object" || !Array.isArray(r.goods)) return null;
  const y = r.yours;
  return {
    goods: arr(r.goods).map((g) => ({
      good_id: str(g?.good_id), going: num(g?.going), tag: g?.tag != null ? num(g.tag) : null, on_shelf: num(g?.on_shelf), held: num(g?.held),
      suggest: num(g?.suggest && typeof g.suggest === "object" ? (g.suggest.confidence === "too_few" ? 0 : g.suggest.tag) : g?.suggest), can_pay_pct: num(g?.can_pay_pct ?? (g?.suggest && typeof g.suggest === "object" ? g.suggest.can_pay_pct : 0)), tag_can_pay_pct: g?.tag_can_pay_pct != null ? num(g.tag_can_pay_pct) : null,
      market_one: num(g?.market?.one ?? g?.market_one), edge_pct: g?.edge_pct != null ? num(g.edge_pct) : null, line: str(g?.line),
    })).filter((g) => g.good_id && g.suggest > 0),
    yours: y && typeof y === "object" && num(y.market_would_pay) > 0
      ? { rushes: num(y.rushes), units: num(y.units), took: num(y.took), market_would_pay: num(y.market_would_pay), edge_pct: y.edge_pct != null ? num(y.edge_pct) : null, line: str(y.line) } : null,
    note: r.premium_note ? str(r.premium_note) : null,
  };
}

export function normCheers(r: any): Cheers | null {
  if (!r || typeof r !== "object" || !Array.isArray(r.stamps)) return null;
  const shops: Cheers["shops"] = {};
  for (const k of Object.keys(r.shops ?? {})) shops[k] = { today: num(r.shops[k]?.today), week: num(r.shops[k]?.week) };
  const gave = r.mine?.gave;
  return {
    day: num(r.day), stamps: arr(r.stamps).map((s) => ({ id: str(s?.id), label: str(s?.label, str(s?.id)) })).filter((s) => s.id), shops,
    mine: { left_today: num(r.mine?.left_today), gave: gave && typeof gave === "object" ? { to: str(gave.to), stamp: str(gave.stamp) } : null },
  };
}

function normPiece(p: any): Piece {
  const perk = p?.perk && typeof p.perk === "object" ? { kind: str(p.perk.kind), value: num(p.perk.value) } : null;
  // `layer` names the kit.json painting when there is one; keepsakes and the older cosmetics are painted from their `icon`
  const layer = str(p?.layer);
  const asset = layer && PLACEMENTS[layer] && !p?.place ? `shopkit/${layer}` : str(p?.asset ?? p?.icon) || (layer ? `shopkit/${layer}` : "");
  return {
    id: str(p?.id), name: str(p?.name, str(p?.id)), slot: str(p?.slot, str(p?.id)), asset,
    onFront: p?.where == null || p.where === "front", where: p?.where === "owner" || p?.where === "counter" || p?.where === "lane" ? p.where : "front",
    rank: rankName(p?.rank), earn_hint: p?.earn_hint ? str(p.earn_hint) : null,
    place: p?.place ?? null, perk_text: p?.perk_text ?? null,
    price: p?.price != null ? num(p.price) : null, earned_by: p?.earned_by ?? null, perk, blurb: p?.blurb ?? null,
    owned: !!p?.owned, equipped: !!p?.equipped, affordable: !!p?.affordable, locked: p?.locked ? str(p.locked) : null,
    grade: Math.max(0, Math.min(2, num(p?.grade))), grade_name: p?.grade_name ? str(p.grade_name) : null, max_grade: p?.max_grade != null ? num(p.max_grade) : 0,
    base_perk: p?.base_perk && typeof p.base_perk === "object" ? { kind: str(p.base_perk.kind), value: num(p.base_perk.value) } : null,
    next_grade: p?.next_grade && typeof p.next_grade === "object" && num(p.next_grade.price) > 0 ? {
      grade: num(p.next_grade.grade), name: str(p.next_grade.name, num(p.next_grade.grade) >= 2 ? "Gilded" : "Fine"), price: num(p.next_grade.price), affordable: !!p.next_grade.affordable, short: num(p.next_grade.short),
      perk: p.next_grade.perk && typeof p.next_grade.perk === "object" ? { kind: str(p.next_grade.perk.kind), value: num(p.next_grade.perk.value) } : null, perk_text: p.next_grade.perk_text ?? null,
    } : null,
    grades: arr(p?.grades).map((g) => ({ grade: num(g?.grade), name: str(g?.name), price: num(g?.price), perk_text: g?.perk_text ?? null })),
  };
}

export function normKit(k: any): Kit {
  const pieces = arr(k?.pieces).map(normPiece).filter((p) => p.id);
  registerPieces(pieces);
  return {
    pieces,
    slots: normSlots(k?.slots, 0), front: frontId(k?.front),
    kit_value: k?.kit_value && typeof k.kit_value === "object" ? { spent: num(k.kit_value.spent), full_gilded: num(k.kit_value.full_gilded) } : null,
    fronts: arr(k?.fronts).map((f) => ({ id: frontId(f?.id), name: f?.name, price: num(f?.price), rank: rankName(f?.rank), owned: !!f?.owned, current: f?.current ?? f?.id === k?.front, locked: f?.locked ? str(f.locked) : null, perk_text: f?.perk_text ?? f?.blurb ?? null, rent: f?.rent != null ? num(f.rent) : null, blurb: f?.blurb ?? null, rent_share_pct: f?.rent_share_pct != null ? num(f.rent_share_pct) : null, rent_text: f?.rent_text ? str(f.rent_text) : null })),
    perks: k?.perks ? normPerks(k.perks) : undefined,
    rent: k?.rent != null ? num(k.rent) : null,
    perk_caps: k?.perk_caps && typeof k.perk_caps === "object" ? Object.fromEntries(Object.entries(k.perk_caps).map(([a, b]) => [a, num(b)])) : null,
    perk_now: k?.perks && typeof k.perks === "object" ? Object.fromEntries(Object.entries(k.perks).filter(([, b]) => typeof b === "number").map(([a, b]) => [a, b as number])) : null,
  };
}

function normShops(v: any): RowShop[] {
  return arr(v?.shops ?? v).map((s) => ({
    player_id: String(s?.player_id ?? s?.id ?? ""), name: str(s?.name ?? s?.merchant, "A classmate"), shop_name: str(s?.shop_name, `${str(s?.name, "A")}'s shop`),
    portrait: s?.portrait ?? null, rank: rankName(s?.rank), house: typeof s?.house === "string" ? s.house : s?.house?.name ?? null,
    houseKey: s?.house && typeof s.house === "object" && s.house.key ? str(s.house.key) : null, houseShort: s?.house && typeof s.house === "object" ? str(s.house.short ?? s.house.name) || null : null,
    houseColor: s?.house && typeof s.house === "object" && s.house.color ? str(s.house.color) : null,
    front: frontId(s?.front), equipped: arr<string>(s?.equipped).map(String), grades: normGrades(s?.grades), patron: normPatron(s?.patron), shelves: normRushShelves(s?.shelves), open: s?.open !== false, you: !!(s?.me ?? s?.you),
    limits: s?.limits && typeof s.limits === "object" ? {
      left_today: num(s.limits.left_today), per_day: num(s.limits.per_day, 8),
      bands: Object.fromEntries(Object.entries(s.limits.bands ?? {}).filter(([, b]) => Array.isArray(b) && b.length >= 2).map(([g, b]) => [g, [num((b as any)[0]), num((b as any)[1])] as [number, number]])),
    } : null,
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
  // before the town has said which world this is (a first paint, a hot reload) nothing is asked of the server
  if (!wid) {
    const wait = () => Promise.reject(new Error("The town is still waking up. Try again in a moment."));
    return new Proxy({ mock: false } as ShopApi, { get: (t, k) => (k === "mock" ? false : k === "pays" || k === "cheers" ? () => Promise.resolve(null) : wait) });
  }
  const base = `/worlds/${wid}`;
  /* Whether this town speaks the stage 4 shop (bell tokens, rent, /shop/pays, cheers). The shop payload itself says so, which
     saves an older server two requests it could only answer with a 404 every time the shop opens. */
  let speaks: Promise<boolean> | null = null;
  const readFront = () => {
    const raw = api.get(`${base}/shop/front`);
    speaks = raw.then((r) => r?.rush?.tokens !== undefined || r?.rent !== undefined, () => false);
    return raw;
  };
  const stage4 = () => speaks ?? (readFront().catch(() => null), speaks!);
  return {
    mock: false,
    front: async () => normFront(await readFront()),
    setShelf: async (good_id, price, qty) => { await api.post(`${base}/shop`, { good_id, price, qty, stock_qty: qty }); },
    rushStart: async (opts) => normStart(await api.post(`${base}/shop/rush`, opts?.use_token ? { use_token: true, ...(opts.consign ? { consign: true } : {}) } : {})),
    rushAct: async (body) => normAct(await api.post(`${base}/shop/rush/act`, body)),
    rushGet: async (session_id) => {
      const r = await api.get(`${base}/shop/rush/${session_id}`);
      return r?.done || r?.reveal ? { reveal: normReveal(r.reveal ?? r) } : { open: normStart(r) };
    },
    rushFinish: async (session_id) => normReveal(await api.post(`${base}/shop/rush/finish`, { session_id })),
    rushAnswer: async (session_id, choice): Promise<Answer> => {
      const r = await api.post(`${base}/shop/rush/answer`, { session_id, choice });
      return { correct: !!r?.correct, explanation: str(r?.explanation), mastery: r?.mastery ?? null, correct_index: r?.correct_index ?? null, why_wrong: r?.why_wrong ? str(r.why_wrong) : null };
    },
    kit: async () => normKit(await api.get(`${base}/shop/kit`)),
    kitBuy: async (id) => { const r = await api.post(`${base}/shop/kit/buy`, { id }); return { auto_equipped: r?.auto_equipped !== false }; },
    kitEquip: async (id, on) => { await api.post(`${base}/shop/kit/equip`, { id, on }); },
    setFront: async (id) => { await api.post(`${base}/shop/front`, { id }); },
    // moving between fronts already owned has a route of its own; an older town moves with the buying route
    frontMove: async (id) => { const r = await api.maybe("POST", `${base}/shop/front/move`, { id }); if (r == null) await api.post(`${base}/shop/front`, { id }); },
    kitGrade: async (id) => { const r = await api.post(`${base}/shop/kit/grade`, { id }); return { grade: num(r?.grade, 1), grade_name: str(r?.grade_name, num(r?.grade) >= 2 ? "Gilded" : "Fine"), paid: num(r?.paid) }; },
    kitSpot: async () => { const r = await api.post(`${base}/shop/kit/spot`, {}); return { paid: num(r?.paid) }; },
    shops: async () => normShops(await api.get(`${base}/shops`)),
    buyFrom: async (player_id, good_id, qty) => (await api.post(`${base}/shops/${player_id}/buy`, { good_id, qty })) ?? {},
    pays: async () => ((await stage4()) ? normPays(await api.maybe("GET", `${base}/shop/pays`)) : null),
    cheers: async () => ((await stage4()) ? normCheers(await api.maybe("GET", `${base}/shops/cheers`)) : null),
    cheer: async (player_id, stamp) => {
      const r = await api.post(`${base}/shops/${player_id}/cheer`, { stamp });
      return { today: num(r?.shop?.today, 1), left_today: num(r?.left_today) };
    },
  };
}

/** The in-memory stand-in, fetched only when a screen runs offline (the Lab), so it never rides in the live shop chunk. */
function lazyMock(opts: MockOptions): ShopApi {
  let real: Promise<any> | null = null;
  const load = () => (real ??= import("./mock").then((m) => m.createMockShop(opts)));
  const call = (k: string) => (...a: any[]) => load().then((m) => m[k](...a));
  const names = ["front", "setShelf", "rushStart", "rushAct", "rushGet", "rushFinish", "rushAnswer", "kit", "kitBuy", "kitEquip", "setFront", "frontMove", "kitGrade", "kitSpot", "shops", "buyFrom", "pays", "cheers", "cheer", "cannedReveal"];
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
