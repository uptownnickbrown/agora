/* A pretend world for the four parlour places: leaderboards, errands, loans,
   compacts, licence auctions, the daily haggle, the trade route and Common
   Threads, all in memory, so every button works with no backend (the Lab,
   Playwright). It speaks the same JSON as the real routes. */
import { ApiError } from "../../../api";
import { fixtureState } from "../../fixtures";
import { useGame } from "../../store";
import type { Source } from "./source";

export interface MockOpts {
  /** the merchant's standing: renown picks the rank */
  renown?: number;
  coins?: number;
  loan?: number;
  /** none | partial | ready (all three done, chest waiting) | claimed */
  errands?: "none" | "partial" | "ready" | "claimed";
  /** none | open | bid (already sealed) | results */
  auction?: "none" | "open" | "bid" | "results";
  compacts?: boolean;
  /** buys | sells | done | walked | none */
  visit?: "buys" | "sells" | "done" | "walked" | "none";
  route?: "fresh" | "done";
  /** fresh | mid | solved | lost */
  puzzle?: "fresh" | "mid" | "solved" | "lost";
  /** the class result block on the puzzle */
  classResult?: boolean;
  /** viewer sits low on the boards (outside the top twenty) */
  low?: boolean;
  /** a slow network, in ms */
  lag?: number;
  /** a classmate (and you) carry the longest names the game allows */
  long?: boolean;
  /** the world day (default 24) */
  day?: number;
}

const HOUSES = [
  { id: "h-lantern", key: "lantern", name: "House Lantern", short: "Lantern", color: "#D9A93F" },
  { id: "h-anchor", key: "anchor", name: "House Anchor", short: "Anchor", color: "#4F7F9B" },
  { id: "h-quill", key: "quill", name: "House Quill", short: "Quill", color: "#B5485D" },
  { id: "h-ledger", key: "ledger", name: "House Ledger", short: "Ledger", color: "#8A6A48" },
  { id: "h-compass", key: "compass", name: "House Compass", short: "Compass", color: "#7A9460" },
  { id: "h-bellows", key: "bellows", name: "House Bellows", short: "Bellows", color: "#C4633E" },
];
const FOLK: [string, string, string, number, number][] = [
  ["Aisha Bello", "Bello & Daughters", "a02", 4120, 4210], ["Jonah Whitfield", "Whitfield Wool", "a05", 3688, 980],
  ["Diego Santos", "Santos Fine Loaves", "a03", 3252, 842], ["Maya Okafor", "The Woolly Ledger", "a07", 3140, 640],
  ["Priya Raman", "Copper & Crumb", "a11", 3076, 702], ["Tomas Lindqvist", "The Mended Kettle", "a09", 2710, 455],
  ["Lena Fischer", "Wool & Whistle", "a06", 2480, 520], ["Sam Kowalski", "Sparrow & Sons", "a14", 2210, 388],
  ["Zoe Whitaker", "Hearth & Barrel", "a04", 1980, 330], ["Omar Haddad", "The Salty Penny", "a01", 1640, 295],
  ["Ines Duarte", "Ines Imports", "a12", 1320, 210], ["Kofi Mensah", "Kofi's Corner", "a08", 880, 120],
];
const RANKS = [["peddler", "Peddler", 0], ["hawker", "Hawker", 100], ["shopkeeper", "Shopkeeper", 300], ["trader", "Trader", 700], ["merchant", "Merchant", 1500], ["magnate", "Magnate", 3000]] as const;
const PERKS = [
  "A pack, a patch of cobbles and two spots to dress your shop.", "A third dressing spot. People start to know your voice.",
  "A fourth dressing spot and the Fine Front goes on sale.", "A fifth dressing spot. The caravans ask for you by name.",
  "A sixth dressing spot and the Grand Front goes on sale.", "Eight dressing spots. The town sets its clocks by your shutters.",
];
const rankFor = (renown: number) => { let i = 0; RANKS.forEach((r, k) => { if (renown >= r[2]) i = k; }); return i; };
const rankView = (renown: number) => {
  const i = rankFor(renown), next = RANKS[i + 1];
  return { id: RANKS[i][0], name: RANKS[i][1], index: i, floor: RANKS[i][2], next_at: next ? next[2] : null, next: next ? next[1] : null,
           to_next: next ? next[2] - renown : 0, progress: next ? (renown - RANKS[i][2]) / (next[2] - RANKS[i][2]) : 1, slots: [2, 3, 4, 5, 6, 8][i] };
};

const GROUPS = [
  { name: "Things you give up", tier: 0, terms: ["Cost", "Trade-off", "Sacrifice", "Forgone"] },
  { name: "Ways to pay", tier: 1, terms: ["Coppers", "Barter", "Credit", "IOU"] },
  { name: "Cloth and wool", tier: 2, terms: ["Tapestries", "Garments", "Wool", "Cloth"] },
  { name: "Market ideas", tier: 3, terms: ["Equilibrium", "Surplus", "Elastic", "Margin"] },
];
const BOARD_ORDER = ["Equilibrium", "Cloth", "Coppers", "Cost", "Wool", "Trade-off", "Credit", "Surplus", "Barter", "Sacrifice", "Garments", "Margin", "Tapestries", "IOU", "Forgone", "Elastic"];

export function makeMock(o: MockOpts = {}): Source {
  const g = () => useGame.getState();
  const week = () => g().state?.world.week ?? 4;
  const day = () => g().state?.world.day ?? 24;
  const patchPlayer = (p: Record<string, unknown>) => {
    const s = g().state; if (s) useGame.setState({ state: { ...s, player: { ...s.player, ...p } } as any });
  };
  const bad = (m: string, code = 400) => { throw new ApiError(code, m); };

  let renown = o.renown ?? 640;
  let loan = o.loan ?? 0;
  const me = "Maya Okafor";

  /* errands */
  const mk = (id: string, kind: string, slot: string, title: string, detail: string, target: number, progress: number, go: string, ren: number) =>
    ({ id, kind, slot, title, detail, target, progress: Math.min(progress, target), done: progress >= target, go, renown: ren, collected: false });
  const em = o.errands ?? "partial";
  let errands = [
    mk("d-sell", "sell", "easy", "Sell 3 garments", "At your shop or in the Market.", 3, em === "none" ? 0 : 3, "market", 10),
    mk("d-buy", "buy", "trade", "Buy 3 of anything at the Market", "Something you need, or something you can turn into more.", 3, em === "ready" || em === "claimed" ? 3 : em === "partial" ? 1 : 0, "market", 15),
    mk("d-gather", "gather", "work", "Bring in 18 grain", "Your specialty comes in 3 to an effort. The Fields are waiting.", 18, em === "ready" || em === "claimed" ? 18 : em === "partial" ? 6 : 0, "workshop", 20),
  ];
  if (em === "claimed") errands = errands.map((e) => ({ ...e, collected: true }));
  let chestClaimed = em === "claimed";

  /* auctions */
  let myBid: number | null = o.auction === "bid" ? 140 : null;
  const auctions = () => (o.auction === "open" || o.auction === "bid"
    ? [{ auction_id: "glowdye-1", good: "cloth", licenses: 3, closes_day: day() + 2, my_bid: myBid }] : []);
  const results = () => (o.auction === "results" ? [{
    auction_id: "glowdye-0", good: "cloth", licenses: 3, day: day() - 1,
    bids: [["Aisha Bello", "avatars/a02", 310], ["Maya Okafor", "avatars/a07", 260], ["Jonah Whitfield", "avatars/a05", 240], ["Diego Santos", "avatars/a03", 180], ["Priya Raman", "avatars/a11", 120]]
      .map(([merchant, portrait, amount], i) => ({ merchant, portrait, amount, won: i < 3, you: merchant === me })),
  }] : []);

  /* compacts */
  let compacts = o.compacts ? [
    { id: "c1", name: "The Honest Loaf Accord", kind: "price_accord", terms: { good: "bread", price: 150 }, members: ["Diego Santos", "Priya Raman", "Aisha Bello"], created_day: day() - 2, dissolved_day: null },
    { id: "c2", name: "Wool Walkers", kind: "price_accord", terms: { good: "wool", price: 40 }, members: ["Jonah Whitfield", me], created_day: day() - 3, dissolved_day: null },
    { id: "c3", name: "Old Fish Pact", kind: "price_accord", terms: { good: "fish", price: 60 }, members: ["Kofi Mensah"], created_day: day() - 5, dissolved_day: day() - 1 },
  ] : [];

  /* the haggle */
  const v = o.visit ?? "buys";
  let visit: any = {
    visitor: "Sable the Spice Runner", portrait: "sable", side: v === "sells" ? "npc_sells" : "npc_buys", good: v === "sells" ? "wool" : "grain", qty: 4,
    offers: [] as number[], state: "open", accepted_price: null, reservation: v === "sells" ? 18 : 22,
  };
  if (v === "done") { visit = { ...visit, offers: [14, 20], state: "accepted", accepted_price: 20 }; }
  if (v === "walked") { visit = { ...visit, offers: [10, 12, 15], state: "walked" }; }
  const visitView = () => ({
    ...visit, offers_left: 3 - visit.offers.length,
    reservation: visit.state === "open" ? null : visit.reservation,
  });

  /* route */
  const ports = ["Saltharbor", "Milltown", "The Crossroads"], goods = ["grain", "wool", "wood", "cloth"];
  const prices: Record<string, Record<string, number>> = {
    Saltharbor: { grain: 9, wool: 22, wood: 14, cloth: 40 }, Milltown: { grain: 6, wool: 30, wood: 11, cloth: 52 }, "The Crossroads": { grain: 12, wool: 19, wood: 21, cloth: 68 },
  };
  let route: any = { completed: o.route === "done", profit: o.route === "done" ? 188 : null, best_profit: o.route === "done" ? 236 : null, pct_of_best: o.route === "done" ? 80 : null };

  /* common threads */
  let guesses: string[][] = [];
  let finished = false, solved = false;
  const tierOf = (t: string) => GROUPS.find((x) => x.terms.includes(t))!.tier;
  const matchGroup = (ts: string[]) => GROUPS.find((x) => ts.every((t) => x.terms.includes(t)));
  const preset = o.puzzle ?? "fresh";
  if (preset === "mid") guesses = [GROUPS[1].terms, ["Cost", "Trade-off", "Cloth", "Wool"], GROUPS[0].terms];
  if (preset === "solved") { guesses = GROUPS.map((x) => x.terms); finished = solved = true; }
  if (preset === "lost") { guesses = [["Cost", "Wool", "Credit", "IOU"], ["Cost", "Wool", "Cloth", "IOU"], ["Surplus", "Wool", "Cloth", "IOU"], ["Barter", "Wool", "Cloth", "IOU"]]; finished = true; }
  const found = () => guesses.map(matchGroup).filter(Boolean) as typeof GROUPS;
  const puzzleView = () => {
    const f = found();
    const mistakes = guesses.length - f.length;
    return {
      day: day(), terms: BOARD_ORDER, found: f, guesses, guess_tiers: guesses.map((gs) => gs.map(tierOf)), mistakes_left: 4 - mistakes, max_mistakes: 4,
      solved, finished, reveal: finished ? GROUPS : null, streak: solved ? 4 : 3, streak_best: 6, reward_effort: 2, flawless_bonus: 1,
      ...(o.classResult ? { class: { solved: 7, finished: 9, of: 12 } } : {}),
    };
  };

  const boards = () => {
    const rows = FOLK.map(([m0, s0, a, worth, ren], i) => {
      const you = m0 === me;
      const merchant = o.long && i === 1 ? "Bartholomew Featherstonehaugh" : m0;
      const shop = o.long && (i === 1 || i === 4) ? "Bartholomew Featherstonehaug" : s0;
      return { player_id: "p" + i, merchant, shop_name: you ? (g().state?.player.shop_name ?? shop) : shop, portrait: `avatars/${a}`, you,
               house: HOUSES[i % 6], worth: you ? (g().state?.player.net_worth ?? worth) : worth, ren: you ? renown : ren };
    });
    const withRank = (r: any) => ({ ...r, rank: { id: RANKS[rankFor(r.ren)][0], name: RANKS[rankFor(r.ren)][1] } });
    const numbered = (list: any[]) => list.map((r, i) => ({ ...r, pos: i + 1 }));
    const wealth = numbered([...rows].sort((a, b) => b.worth - a.worth)).map((r) => ({ ...withRank(r), net_worth: r.worth }));
    const ren = numbered([...rows].sort((a, b) => b.ren - a.ren)).map((r) => ({ ...withRank(r), renown: r.ren }));
    const streaks = numbered(rows.slice(0, 8).map((r, i) => ({ ...r, streak: 9 - i, best: 10 - (i >> 1), alive: i < 6 }))).map(withRank);
    const catches = numbered(rows.slice(2, 9).map((r, i) => ({ ...r, weight: 1860 - i * 190 }))).map(withRank);
    const houses = HOUSES.map((h, i) => {
      const ms = rows.filter((_, k) => k % 6 === i);
      return { house: h.name, id: h.id, key: h.key, color: h.color, net_worth: ms.reduce((s, r) => s + r.worth, 0), members: ms.length, renown: ms.reduce((s, r) => s + r.ren, 0), you: ms.some((r) => r.you) };
    }).sort((a, b) => b.net_worth - a.net_worth).map((h, i) => ({ ...h, pos: i + 1 }));
    return { wealth: o.low ? wealth.slice(0, 20).concat(Array.from({ length: 0 })) : wealth, renown: ren, puzzle_streaks: streaks, biggest_catch: catches, houses };
  };

  const done = <T,>(x: T): Promise<T> => new Promise((r) => setTimeout(() => r(JSON.parse(JSON.stringify(x))), o.lag ?? 120));

  const errandsView = () => {
    const doneN = errands.filter((e) => e.done).length;
    return {
      day: day(), items: errands, done: doneN, of: 3, all_done: doneN === 3, collectable: errands.filter((e) => e.done && !e.collected).length,
      renown_available: errands.reduce((s, e) => s + (e.collected ? 0 : e.renown), 0),
      chest: { claimable: doneN === 3 && !chestClaimed, claimed: chestClaimed, crates: 3, bonus_renown: 5, picked: null, reward: chestClaimed ? { kind: "coins", amount: 50, label: "50 coppers", gained: 50 } : null, reveal: null },
    };
  };

  async function route_(method: string, path: string, body: any): Promise<any> {
    const key = `${method} ${path.split("?")[0]}`;
    switch (key) {
      case "GET /leaderboards": return boards();
      case "GET /ranks": return { renown, rank: rankView(renown), ladder: RANKS.map((r, i) => ({ id: r[0], name: r[1], floor: r[2], slots: [2, 3, 4, 5, 6, 8][i], perk: PERKS[i] })) };
      case "GET /errands": return errandsView();
      case "POST /errands/collect": {
        const got = errands.filter((e) => e.done && !e.collected);
        const gain = got.reduce((s, e) => s + e.renown, 0);
        errands = errands.map((e) => (e.done ? { ...e, collected: true } : e));
        const before = rankFor(renown); renown += gain;
        patchPlayer({ renown });
        return { collected: got.map((e) => ({ id: e.id, kind: e.kind, title: e.title, renown: e.renown })), renown_gained: gain, renown, rank: rankView(renown),
                 rank_up: rankFor(renown) > before ? { from: { name: RANKS[before][1] }, to: { name: RANKS[rankFor(renown)][1] } } : null, errands: errandsView() };
      }
      case "POST /fresh-start": {
        const coins = g().state?.player.coins ?? 0;
        if (coins >= 30) bad("the Guild only lends to the truly broke (under 30 coppers)");
        if (loan > 0) bad("you already carry a Guild loan");
        loan = 120; patchPlayer({ coins: coins + 120 });
        const s = g().state; if (s) useGame.setState({ state: { ...s, loan: { outstanding: loan } } as any });
        return { granted: 120, message: "The Guild believes in second acts." };
      }
      case "GET /compacts": return compacts;
      case "POST /compacts": {
        if (week() < 7) bad("compacts open in week 7");
        compacts = [...compacts, { id: "c" + (compacts.length + 1), name: body.name, kind: body.kind, terms: body.terms, members: [me], created_day: day(), dissolved_day: null }];
        return { compact_id: "c" + compacts.length };
      }
      case "GET /license-auctions": return auctions();
      case "GET /license-auctions/results": return results();
      case "POST /license-bids": {
        if (week() < 5) bad("license auctions open in week 5");
        if (body.amount > (g().state?.player.coins ?? 0)) bad("you cannot bid more than you hold");
        myBid = body.amount; o.auction = "bid"; return { bid: body.amount, auction: body.auction_id, note: "Sealed." };
      }
      case "GET /haggle": return visit.state === "none" ? bad("no visitor", 404) : visitView();
      case "POST /haggle/offer": {
        if (visit.state !== "open") bad("no open deal — the caravan returns tomorrow");
        const price = body.price; visit.offers = [...visit.offers, price];
        const buys = visit.side === "npc_buys";
        const ok = buys ? price <= visit.reservation : price >= visit.reservation;
        if (ok) {
          visit.state = "accepted"; visit.accepted_price = price;
          const total = price * visit.qty;
          patchPlayer({ coins: (g().state?.player.coins ?? 0) + (buys ? total : -total) });
          return { result: "accepted", price, qty: visit.qty, total: buys ? total : -total, reservation: visit.reservation, left_on_table: Math.abs(visit.reservation - price) * visit.qty, offers_left: 3 - visit.offers.length };
        }
        const gap = Math.abs(price - visit.reservation) / visit.reservation;
        const walked = visit.offers.length >= 3; if (walked) visit.state = "walked";
        return { result: walked ? "walked" : "rejected", flavor: gap <= 0.15 ? "\"Mm. Closer. But my purse still says no.\"" : "\"My dear, that is not a price. That is a dare.\"",
                 hint: gap <= 0.15 ? "close" : "far", offers_left: 3 - visit.offers.length, reservation: walked ? visit.reservation : null };
      }
      case "POST /haggle/walk": visit.state = "declined"; return { result: "declined", reservation: visit.reservation };
      case "GET /merchant": return { ports, goods, prices, capacity: 10, bankroll: 100, ...route };
      case "POST /merchant/submit": {
        let coins = 100;
        body.legs.forEach((leg: any, i: number) => {
          const qty = Object.values<number>(leg.buy).reduce((s, q) => s + q, 0);
          if (qty > 10) bad("cargo hold fits 10 crates");
          let cost = 0, rev = 0;
          for (const [gd, q] of Object.entries<number>(leg.buy)) { cost += prices[leg.port][gd] * q; rev += prices[ports[i + 1]][gd] * q; }
          if (cost > coins) bad(`not enough coin at ${leg.port} (have ${coins}, need ${cost})`);
          coins = coins - cost + rev;
        });
        const profit = coins - 100;
        route = { completed: true, profit, best_profit: 236, pct_of_best: Math.round((100 * profit) / 236) };
        const reward = Math.max(20, Math.min(150, profit));
        patchPlayer({ coins: (g().state?.player.coins ?? 0) + reward });
        return { profit, reward, best_profit: 236, pct_of_best: route.pct_of_best };
      }
      case "GET /market/board": return { goods: [{ id: "grain", going: 14 }, { id: "wool", going: 20 }, { id: "wood", going: 12 }, { id: "cloth", going: 52 }] };
      case "GET /puzzle": return puzzleView();
      case "POST /puzzle/guess": {
        const ts: string[] = body.terms;
        if (finished) bad("today's ledger is closed — come back tomorrow");
        if (guesses.some((x) => x.length === 4 && x.every((t) => ts.includes(t)))) return { result: "already_guessed", mistakes_left: puzzleView().mistakes_left, solved: false, finished: false, effort_gained: 0 };
        guesses = [...guesses, ts];
        const grp = matchGroup(ts) ?? null;
        let effort = 0;
        const v2 = puzzleView();
        if (grp && found().length === 4) { solved = finished = true; effort = v2.mistakes_left === 4 ? 3 : 2; }
        const one = !grp && GROUPS.some((x) => x.terms.filter((t) => ts.includes(t)).length === 3);
        if (!grp && v2.mistakes_left <= 0) finished = true;
        const v3 = puzzleView();
        return { result: grp ? "correct" : one ? "one_away" : "wrong", group: grp, mistakes_left: v3.mistakes_left, solved, finished, reveal: finished ? GROUPS : null, effort_gained: effort };
      }
    }
    return bad("not found in the mock: " + key, 404);
  }

  return {
    get: (p) => route_("GET", p, null).then((r) => done(r)),
    post: (p, b) => route_("POST", p, b).then((r) => done(r)),
    maybe: async (m, p, b) => { try { return await (m === "GET" ? route_("GET", p, b) : route_("POST", p, b)).then((r) => done(r)); } catch (e) { if (e instanceof ApiError && e.status === 404) return null; throw e; } },
  };
}

/** A merchant of the fixture class, standing as the options say. */
export function mockState(o: MockOpts = {}, week = 4) {
  const renown = o.renown ?? 640;
  const r = rankFor(renown);
  return fixtureState({
    world: { week, day: o.day ?? 24 },
    player: { coins: o.coins ?? 640, renown, shop_name: o.long ? "Bartholomew Featherstonehaug" : "The Woolly Ledger", portrait: "avatars/a07", net_worth: 3140,
              rank: { id: RANKS[r][0], name: RANKS[r][1], index: r } as any,
              house: { id: "h-ledger", key: "ledger", name: "House Ledger", short: "Ledger", color: "#8A6A48" },
              standing: { pos: 4, of: 12, ahead: { merchant: "Diego Santos", gap: 112 }, behind: { merchant: "Priya Raman", gap: 64 } } },
    loan: o.loan ? { outstanding: o.loan } : null,
  } as any);
}
