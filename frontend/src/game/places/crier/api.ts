/* The Crier's client. Every read is normalised here so the screen never
   touches a field the server might not have sent. In the Lab (store.offline)
   the same interface is answered from fixtures.ts, so stamps can be pressed
   with no server at all. */
import { api } from "../../../api";
import { game } from "../../store";
import { mockCrier } from "./fixtures";
import { composeOpening } from "./opening";
import type {
  Cover, CoverList, CrierApi, Edition, Fishery, HarbourBand, House, HouseRow, Item, ItemKind, Lead, LeadKind, MerchantRow, PriceRow,
  PrizeNotice, StampId, StampKind, StampResult, Tally, TavernCount, Teaser, Who,
} from "./types";
import { STAMP_IDS } from "./types";
import { bandOf, DEFAULT_KINDS, sentenceCase, tidy } from "./words";

const num = (v: unknown, d = 0): number => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && isFinite(+v) ? +v : d);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : v == null ? d : String(v));
const arr = <T = any>(v: unknown): T[] => (Array.isArray(v) ? v : []);

const ITEM_KINDS: ItemKind[] = ["rush", "sellout", "rank", "undercut", "fishery", "houses", "mover", "works", "busy", "plain", "arrival", "purse", "wars", "project", "window", "ring", "patron", "prize", "order"];
/** other names the server (or a story's template) may give the same section */
const KIND_ALIAS: Record<string, ItemKind> = {
  tournament: "wars", wars: "wars", lighthouse: "project", fund: "project", cart: "ring", carts: "ring", ring: "ring", cheer: "window", cheers: "window",
  patrons: "patron", endow: "patron", endowment: "patron", first_patron: "patron", plaque: "patron",
  prize_cart: "prize", ring_prize: "prize", grand_order: "order", caravan_order: "order", caravan: "order",
};
const itemKind = (k: unknown): ItemKind => (typeof k === "string" ? (ITEM_KINDS.includes(k as ItemKind) ? (k as ItemKind) : KIND_ALIAS[k] ?? "plain") : "plain");
const LEAD_KINDS: LeadKind[] = ["beat", "mover", "quiet"];

const normHouse = (h: any): House | null => (h && h.name ? { id: str(h.id), key: str(h.key), name: str(h.name), short: str(h.short, str(h.name)), color: str(h.color, "#8A6A48") } : null);
const normRank = (r: any) => (r && (r.name || r.id) ? { id: str(r.id), name: str(r.name, str(r.id)) } : null);

function normWho(w: any): Who | null {
  if (!w || !w.name) return null;
  return { player_id: str(w.player_id), name: str(w.name), shop_name: str(w.shop_name), shop: str(w.shop, str(w.shop_name, `${w.name}'s shop`)), portrait: w.portrait ?? null, rank: normRank(w.rank), house: normHouse(w.house) };
}

function normLead(l: any): Lead {
  return {
    kind: LEAD_KINDS.includes(l?.kind) ? l.kind : "quiet",
    headline: harbourWords(str(l?.headline, "The square keeps its own counsel")), lede: harbourWords(str(l?.lede)), body: arr<string>(l?.body).map(String).filter(Boolean).map(harbourWords),
    art: l?.art ? str(l.art) : null, good: l?.good ? str(l.good) : null, scripted: !!l?.scripted, polished: !!l?.polished,
  };
}

/* The Docks call the water "the harbour"; editions printed before that say
   "the pond" or "the fishery". One name everywhere: set the Docks' word. */
export const harbourWords = (t: string): string => tidy(t
  .replace(/\b(P|p)ond\b/g, (_m, c) => (c === "P" ? "Harbour" : "harbour"))
  .replace(/\b(F|f)ishery\b/g, (_m, c) => (c === "F" ? "Harbour" : "harbour")));

const normItem = (it: any, i: number): Item => ({
  id: str(it?.id, `i${i + 1}`), kind: itemKind(it?.kind), headline: harbourWords(str(it?.headline)), text: harbourWords(str(it?.text)),
  who: normWho(it?.who), good: it?.good ? str(it.good) : null, art: it?.art ? str(it.art) : null,
  cta: it?.cta && typeof it.cta.go === "string" && it.cta.go ? { label: str(it.cta.label, "Take a look"), go: str(it.cta.go) } : null,
});

const normPrice = (p: any): PriceRow => {
  const delta = num(p?.delta);
  return {
    good: str(p?.good), name: str(p?.name, str(p?.good)), tier: str(p?.tier), close: num(p?.close), prev: p?.prev == null ? null : num(p.prev), delta,
    pct: num(p?.pct), dir: p?.dir === "up" || p?.dir === "down" ? p.dir : delta > 0 ? "up" : delta < 0 ? "down" : "flat", volume: num(p?.volume),
    trail: arr(p?.trail).map((n) => num(n)),
    day_price: typeof p?.day_price === "number" && isFinite(p.day_price) ? p.day_price : null,
  };
};

const normMerchant = (m: any): MerchantRow => ({
  player_id: str(m?.player_id), name: str(m?.name), shop_name: str(m?.shop_name), shop: str(m?.shop, str(m?.shop_name)), portrait: m?.portrait ?? null, rank: normRank(m?.rank),
  house: normHouse(m?.house), pos: num(m?.pos), prev_pos: m?.prev_pos == null ? null : num(m.prev_pos), move: num(m?.move), net_worth: num(m?.net_worth), you: !!m?.you,
});

const normHouseRow = (h: any): HouseRow => ({ ...(normHouse(h) ?? { id: "", key: "", name: "House", short: "House", color: "#8A6A48" }), pos: num(h?.pos), prev_pos: h?.prev_pos == null ? null : num(h.prev_pos), net_worth: num(h?.net_worth) });

const BANDS: HarbourBand[] = ["teeming", "steady", "thinning", "scarce", "bare"];
/** The band is the Docks' own word for the harbour; older editions do not carry it, so it is read off the same thresholds. */
function normFishery(f: any): Fishery | null {
  if (!f || typeof f.pct !== "number") return null;
  const stock = num(f.stock), capacity = num(f.capacity);
  const share = capacity > 0 ? stock / capacity : num(f.pct) / 100;
  return { stock, capacity, pct: num(f.pct), delta_pct: num(f.delta_pct), band: BANDS.includes(f.band) ? f.band : bandOf(share) };
}
const normTeaser = (t: any): Teaser | null => (t && t.title ? { kind: str(t.kind, "none"), title: tidy(str(t.title)), detail: tidy(str(t.detail)), art: t.art ? str(t.art) : null, in_days: num(t.in_days, 1) } : null);

export const emptyTally = (): Tally => ({ counts: { cheer: 0, laugh: 0, gasp: 0, clip: 0 }, total: 0, mine: null });

export function normTally(t: any): Tally {
  const counts = emptyTally().counts;
  for (const id of STAMP_IDS) counts[id] = num(t?.counts?.[id]);
  return { counts, total: num(t?.total, STAMP_IDS.reduce((n, id) => n + counts[id], 0)), mine: STAMP_IDS.includes(t?.mine) ? t.mine : null };
}

export const normKinds = (k: unknown): StampKind[] => {
  const rows = arr(k).filter((s: any) => STAMP_IDS.includes(s?.id)).map((s: any) => ({ id: s.id as StampId, label: str(s.label), hint: str(s.hint) }));
  return rows.length === 4 ? rows : (DEFAULT_KINDS as unknown as StampKind[]);
};

/** A polished lead is the model's own words: bring its headline back to sentence case, keeping every name in the paper. */
function calmLead(lead: Lead, raw: any): Lead {
  if (!lead.polished) return lead;
  const names: string[] = [];
  for (const it of arr(raw?.items)) names.push(str(it?.who?.name), str(it?.who?.shop), str(it?.who?.shop_name));
  for (const m of arr(raw?.standings?.merchants)) names.push(str(m?.name), str(m?.shop), str(m?.shop_name));
  for (const h of arr(raw?.standings?.houses)) names.push(str(h?.name), str(h?.short));
  return { ...lead, headline: sentenceCase(lead.headline, names.filter(Boolean)) };
}

export function normEdition(raw: any): Edition {
  const o = raw ?? {};
  const by: Record<string, Tally> = {};
  for (const k of Object.keys(o.stamps?.by_item ?? {})) by[k] = normTally(o.stamps.by_item[k]);
  const day = num(o.day);
  return {
    day, week: num(o.week, 1), no: num(o.no, day), dateline: str(o.dateline, `Market Day ${day}`),
    masthead: { title: str(o.masthead?.title, "The Agora Crier"), motto: str(o.masthead?.motto), price_line: str(o.masthead?.price_line) },
    lead: calmLead(normLead(o.lead), o), items: arr(o.items).map(normItem), prices: arr(o.prices).map(normPrice), fishery: normFishery(o.fishery),
    standings: {
      merchants: arr(o.standings?.merchants).map(normMerchant), of: num(o.standings?.of), houses: arr(o.standings?.houses).map(normHouseRow),
      you: o.standings?.you ? { pos: num(o.standings.you.pos), of: num(o.standings.you.of), net_worth: num(o.standings.you.net_worth) } : null,
    },
    teaser: normTeaser(o.teaser), stamps: { kinds: normKinds(o.stamps?.kinds), by_item: by },
    nav: { prev: o.nav?.prev ?? null, next: o.nav?.next ?? null, latest: num(o.nav?.latest, day) }, polished: !!o.polished,
  };
}

export const normCover = (c: any): Cover => ({
  day: num(c?.day), no: num(c?.no, num(c?.day)), week: num(c?.week, 1), dateline: str(c?.dateline, `Market Day ${num(c?.day)}`), headline: harbourWords(str(c?.headline)), lede: harbourWords(str(c?.lede)),
  kind: LEAD_KINDS.includes(c?.kind) ? c.kind : "quiet", art: c?.art ? str(c.art) : null, good: c?.good ? str(c.good) : null, items: num(c?.items), stamps: num(c?.stamps),
});

function normResult(r: any): StampResult {
  return { day: num(r?.day), item: str(r?.item), stamp: STAMP_IDS.includes(r?.stamp) ? r.stamp : null, removed: !!r?.removed, ...normTally(r) };
}

/** GET /puzzle -> the class count on today's board, or null when the read has none. */
export function normTavern(r: any): TavernCount | null {
  const c = r?.class;
  if (!c || typeof c !== "object" || !(num(c.of) > 0)) return null;
  const mine = r?.solved ? "solved" : r?.finished ? "missed" : "open";
  return { solved: num(c.solved), finished: Math.max(num(c.finished), num(c.solved)), of: num(c.of), mine, day: r?.day == null ? null : num(r.day) };
}

/** GET /ring -> prize: only a cart still to come or still open is news. */
export function normPrize(p: any): PrizeNotice | null {
  if (!p || (p.status !== "soon" && p.status !== "open")) return null;
  const piece = p.piece && typeof p.piece === "object" ? p.piece : null;
  const name = piece?.name ? `${piece.grade_name ? `${str(piece.grade_name)} ` : ""}${str(piece.name)}` : p.kind === "trophy" ? "the Auctioneer's Gavel" : "something rare";
  return {
    status: p.status, name, line: tidy(str(p.line, `This week's prize cart: ${name}.`)), worth: num(p.worth), openPrice: num(p.open_price),
    opensDay: p.opens_day == null ? null : num(p.opens_day), closesDay: p.closes_day == null ? null : num(p.closes_day),
  };
}

function realApi(): CrierApi {
  const base = () => `/worlds/${game().wid}/crier`;
  return {
    list: async (limit) => {
      const r = await api.get(`${base()}/editions?limit=${limit}`);
      const covers: CoverList = { latest: r?.latest ?? null, covers: arr(r?.editions).map(normCover), kinds: normKinds(r?.stamps) };
      return covers;
    },
    get: async (day) => normEdition(await api.get(`${base()}/editions/${day}`)),
    open: async (day) => normEdition(await api.post(`${base()}/editions/${day}/open`)),
    stamp: async (day, item, stamp) => normResult(await api.post(`${base()}/editions/${day}/stamp`, { item, stamp })),
    opening: async () => {
      const w = `/worlds/${game().wid}`;
      const quiet = (path: string) => api.maybe("GET", `${w}${path}`).catch(() => null);
      const [posts, boards, shops, board, docks] = await Promise.all([quiet("/crier"), quiet("/leaderboards"), quiet("/shops"), quiet("/market/board"), quiet("/docks")]);
      return composeOpening({ state: game().state, posts, boards, shops, board, docks });
    },
    tavern: async () => normTavern(await api.maybe("GET", `/worlds/${game().wid}/puzzle`).catch(() => null)),
    prize: async () => normPrize((await api.maybe("GET", `/worlds/${game().wid}/ring`).catch(() => null))?.prize),
    shopNames: async () => {
      const rows = await api.maybe("GET", `/worlds/${game().wid}/shops`).catch(() => null);
      const out: Record<string, string> = {};
      for (const s of arr(rows)) if (s?.player_id && s?.shop_name) out[str(s.player_id)] = str(s.shop_name);
      return out;
    },
  };
}

/* ───────── one name for every shop ─────────
   An edition is stored the night it is printed, so a shop that was renamed
   since (or had no name yet: "Maya's shop") reads differently in the paper
   than on Shop Row. The Row is right: take what each shop is called today
   and set it into the table and the stories. */
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function withShopNames(e: Edition, names: Record<string, string>): Edition {
  if (e.special || !Object.keys(names).length) return e;
  const swaps: [RegExp, string][] = [];
  const seen = new Set<string>();
  const note = (id: string, was: string) => {
    const now = names[id];
    if (!now || !was || was === now || seen.has(was)) return;
    seen.add(was);
    // "Lena's shop" for a shop still called "Lena's" already reads right in a sentence.
    if (was === `${now} shop`) return;
    swaps.push([new RegExp(esc(was), "g"), now]);
  };
  for (const m of e.standings.merchants) note(m.player_id, m.shop);
  for (const it of e.items) if (it.who) note(it.who.player_id, it.who.shop);
  const fix = (t: string) => swaps.reduce((s, [re, now]) => s.replace(re, now), t);
  return {
    ...e,
    lead: swaps.length ? { ...e.lead, headline: fix(e.lead.headline), lede: fix(e.lead.lede), body: e.lead.body.map(fix) } : e.lead,
    items: e.items.map((it) => ({
      ...it, headline: fix(it.headline), text: fix(it.text),
      who: it.who && names[it.who.player_id] ? { ...it.who, shop: names[it.who.player_id], shop_name: names[it.who.player_id] } : it.who,
    })),
    standings: { ...e.standings, merchants: e.standings.merchants.map((m) => (names[m.player_id] ? { ...m, shop: names[m.player_id], shop_name: names[m.player_id] } : m)) },
  };
}

/** One client for the world you are in, or the in-memory paper in the Lab. */
export const crierApi = (): CrierApi => (game().offline ? mockCrier() : realApi());

/** A line a student can read when something goes wrong. */
export const errorLine = (e: unknown): string => (e instanceof Error && e.message ? e.message : "The press jammed. Try again in a moment.");
