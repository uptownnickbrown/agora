/* Reads, normalised. A screen never touches a field the server might not have sent. */
import { source, num, arr, str } from "./source";
import type {
  Auction, AuctionResult, Boards, Compact, Errand, Errands, HouseInfo, HouseRow, Ranks, Route, Row, Threads, Visit,
} from "./types";

const houseOf = (h: any): HouseInfo | null =>
  h && typeof h === "object" && h.name
    ? { id: str(h.id), key: str(h.key), name: str(h.name), short: str(h.short, str(h.name).replace(/^House\s+/, "")), color: str(h.color, "#8A6A48") }
    : null;

const row = (r: any, value: number, extra?: number): Row => ({
  id: str(r?.player_id ?? r?.merchant), merchant: str(r?.merchant, "A merchant"), shop: str(r?.shop_name), portrait: r?.portrait ?? null,
  rank: r?.rank?.id ? { id: str(r.rank.id), name: str(r.rank.name) } : null, house: houseOf(r?.house),
  you: !!r?.you, pos: num(r?.pos), value, extra, alive: r?.alive,
  stars: r?.rank?.stars == null ? undefined : num(r.rank.stars),
  built: r?.business ?? r?.built ?? r?.net_worth_parts?.business ?? undefined,
});

export function normBoards(raw: any): Boards {
  const b = raw ?? {};
  return {
    worth: arr(b.wealth).map((r) => { const x = row(r, num(r.net_worth)); return { ...x, built: x.built == null ? undefined : num(x.built) }; }),
    renown: arr(b.renown).map((r) => row(r, num(r.renown))),
    streaks: arr(b.puzzle_streaks).map((r) => row(r, num(r.streak), num(r.best))),
    catch: arr(b.biggest_catch).map((r) => row(r, num(r.weight))),
    houses: arr(b.houses).map((h): HouseRow => ({
      id: str(h.id), key: str(h.key), name: str(h.house ?? h.name), short: str(h.short, str(h.house ?? h.name).replace(/^House\s+/, "")),
      color: str(h.color, "#8A6A48"), worth: num(h.net_worth), renown: num(h.renown), members: num(h.members), you: !!h.you, pos: num(h.pos),
    })),
  };
}

export function normRanks(raw: any): Ranks {
  const r = raw?.rank ?? {};
  return {
    renown: num(raw?.renown),
    rank: {
      id: str(r.id, "peddler"), name: str(r.name, "Peddler"), index: num(r.index), floor: num(r.floor),
      nextAt: r.next_at == null ? null : num(r.next_at), next: typeof r.next === "string" ? r.next : null,
      toNext: num(r.to_next), progress: Math.max(0, Math.min(1, num(r.progress))), slots: num(r.slots, 1),
      prestige: r.prestige && typeof r.prestige === "object" ? {
        stars: num(r.prestige.stars), title: r.prestige.title ? str(r.prestige.title) : null, step: num(r.prestige.step, 600),
        nextAt: num(r.prestige.next_at), toNext: num(r.prestige.to_next), progress: Math.max(0, Math.min(1, num(r.prestige.progress))),
        nextTitle: r.prestige.next_title ? str(r.prestige.next_title) : null, nextPrize: r.prestige.next_prize ? str(r.prestige.next_prize) : null,
      } : null,
    },
    ladder: arr(raw?.ladder).map((x) => ({ id: str(x.id), name: str(x.name), floor: num(x.floor), slots: num(x.slots), perk: str(x.perk) })),
  };
}

export function normErrands(raw: any): Errands {
  const items = arr(raw?.items).map((e): Errand => ({
    id: str(e.id), kind: str(e.kind), slot: str(e.slot), title: str(e.title, "An errand"), detail: str(e.detail),
    target: Math.max(1, num(e.target, 1)), progress: num(e.progress), done: !!e.done, collected: !!e.collected,
    go: e.go ? str(e.go) : null, renown: num(e.renown),
  }));
  const c = raw?.chest ?? {};
  return {
    items, done: num(raw?.done, items.filter((e) => e.done).length), of: num(raw?.of, items.length), allDone: !!raw?.all_done,
    collectable: num(raw?.collectable), renownAvailable: num(raw?.renown_available),
    chest: {
      claimable: !!c.claimable, claimed: !!c.claimed, crates: num(c.crates, 3), bonusRenown: num(c.bonus_renown, 5),
      reward: c.reward && typeof c.reward === "object" ? c.reward : null,
    },
  };
}

export const normCompacts = (raw: any): Compact[] => arr(raw).map((c) => ({
  id: str(c.id), name: str(c.name, "A compact"), kind: str(c.kind), terms: c.terms && typeof c.terms === "object" ? c.terms : {},
  members: arr<string>(c.members).map(String), createdDay: num(c.created_day), dissolvedDay: c.dissolved_day == null ? null : num(c.dissolved_day),
}));

export const normAuctions = (raw: any): Auction[] => arr(raw).map((a) => ({
  id: str(a.auction_id ?? a.id), good: str(a.good), licences: num(a.licenses ?? a.licences, 1), closesDay: num(a.closes_day), myBid: a.my_bid == null ? null : num(a.my_bid),
}));

export const normResults = (raw: any): AuctionResult[] => arr(raw).map((a) => ({
  id: str(a.auction_id ?? a.id), good: str(a.good), licences: num(a.licenses ?? a.licences, 1), day: num(a.day ?? a.closed_day),
  bids: arr(a.bids).map((b) => ({ merchant: str(b.merchant, "A merchant"), portrait: b.portrait ?? null, amount: num(b.amount), won: !!b.won, you: !!b.you })),
}));

export const normVisit = (d: any): Visit => ({
  visitor: str(d?.visitor, "A traveller"), portrait: str(d?.portrait, "tam"), side: d?.side === "npc_sells" ? "npc_sells" : "npc_buys",
  good: str(d?.good), qty: num(d?.qty, 1), offers: arr(d?.offers).map((o) => num(o)),
  offersLeft: num(d?.offers_left), state: ["accepted", "walked", "declined"].includes(d?.state) ? d.state : "open",
  acceptedPrice: d?.accepted_price == null ? null : num(d.accepted_price), reservation: d?.reservation == null ? null : num(d.reservation),
});

export const normRoute = (d: any): Route => ({
  ports: arr<string>(d?.ports).map(String), goods: arr<string>(d?.goods).map(String), prices: d?.prices ?? {},
  capacity: num(d?.capacity, 10), bankroll: num(d?.bankroll, 100), completed: !!d?.completed,
  profit: d?.profit == null ? null : num(d.profit), best: d?.best_profit == null ? null : num(d.best_profit), pct: d?.pct_of_best == null ? null : num(d.pct_of_best),
});

export function normThreads(d: any): Threads {
  const g = (x: any) => ({ name: str(x?.name), tier: num(x?.tier), terms: arr<string>(x?.terms).map(String) });
  const c = d?.class;
  return {
    day: num(d?.day), terms: arr<string>(d?.terms).map(String), found: arr(d?.found).map(g),
    tiers: arr(d?.guess_tiers).map((t) => arr(t).map((n) => num(n))), mistakesLeft: num(d?.mistakes_left), maxMistakes: num(d?.max_mistakes, 4),
    solved: !!d?.solved, finished: !!d?.finished, reveal: Array.isArray(d?.reveal) ? d.reveal.map(g) : null,
    streak: num(d?.streak), best: num(d?.streak_best), rewardEffort: num(d?.reward_effort, 2), flawlessBonus: num(d?.flawless_bonus, 1),
    classResult: c && typeof c === "object" ? { solved: num(c.solved), finished: num(c.finished), of: num(c.of) } : null,
  };
}

/* ───────── fetchers ───────── */
export const getBoards = async () => normBoards(await source().get("/leaderboards"));
export const getRanks = async () => { const r = await source().maybe("GET", "/ranks"); return r ? normRanks(r) : null; };
export const getErrands = async () => { const r = await source().maybe("GET", "/errands"); return r ? normErrands(r) : null; };
export const getCompacts = async () => normCompacts(await source().get("/compacts"));
export const getAuctions = async () => normAuctions(await source().get("/license-auctions").catch(() => []));
export const getResults = async () => { const r = await source().maybe("GET", "/license-auctions/results").catch(() => null); return r ? normResults(r) : []; };
export const getVisit = async () => normVisit(await source().get("/haggle"));
export const getRoute = async () => normRoute(await source().get("/merchant"));
export const getThreads = async () => normThreads(await source().get("/puzzle"));

/** The two live Market numbers for every good on the board (numbers round): what the Market pays and what stalls sell
    at. A good the board does not list, or a side nobody stands on, is null: say nothing rather than a third price. */
export type LiveQuote = { pays?: number | null; asks?: number | null };
export async function liveBoard(): Promise<Record<string, LiveQuote>> {
  try {
    const b = await source().maybe("GET", "/market/board");
    const out: Record<string, LiveQuote> = {};
    for (const g of arr(b?.goods ?? b)) {
      const id = g?.good_id ?? g?.id ?? g?.good;
      if (!id || typeof g !== "object") continue;
      // null: the board says nobody stands on that side; undefined: this board does not say (keep the screen's own number)
      const side = (a: string, b2: string) => (a in g ? g[a] : b2 in g ? g[b2] : undefined);
      const n = (v: unknown) => (v === undefined ? undefined : v == null ? null : num(v, 0) || null);
      out[String(id)] = { pays: n(side("market_pays", "best_buy")), asks: n(side("market_asks", "best_sell")) };
    }
    return out;
  } catch { return {}; }
}

/** The Market's going price for a good (reference for the haggle), or null. */
/** The live Market number on one side: what the Market pays (youSell) or what stalls sell at. Older boards send `going`. */
export async function goingPrice(good: string, youSell?: boolean): Promise<number | null> {
  try {
    const b = await source().maybe("GET", "/market/board");
    const goods = arr(b?.goods ?? b);
    const g = goods.find((x: any) => (x.good_id ?? x.id ?? x.good) === good);
    const key = youSell == null ? null : youSell ? "market_pays" : "market_asks";
    if (g && key && key in g) return g[key] == null ? null : num(g[key], 0) || null;
    const p = g ? num(g.going ?? g.last_close ?? g.price, 0) : 0;
    return p > 0 ? p : null;
  } catch { return null; }
}
