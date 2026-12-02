/* A pretend market for the Lab: the same shapes as the economy endpoints
   (ECON.md §4) with a small matching engine behind them, so every button on
   the Market Board and in a Bazaar Lane works with no server. The town keeps
   dealing by itself (`alive`) so the lane can be watched.

     const mock = makeMockMarket("late", { onPurse });
     setMarketSource(mock);                                              */
import type { WorldEvent } from "../../types";
import type { MarketSource } from "./data";
import type { Board, BoardGood, CatalogGood, Face, Lane, LaneRow, LaneRules, MyOrder, OrderBody, OrderResult, Side } from "./types";

export type MarketScenario = "fresh" | "mid" | "late" | "thin" | "rains" | "spike" | "capped" | "shortage";
export const MARKET_SCENARIOS: Record<MarketScenario, string> = {
  fresh: "Week 1, a wagon of wool and 200 coppers",
  mid: "Week 3, a drought, a stall of your own",
  late: "Week 6, Crown decrees on every lane",
  thin: "Week 2, lanes with nobody in them",
  rains: "Week 4, the morning the drought ended",
  spike: "Week 4, a drought, and bread falling anyway",
  capped: "Week 5, a drought, and the Crown caps bread the next morning",
  shortage: "Week 3, the lesson \"Shortage by nightfall\": bread capped at 159 the day it starts, buyers queued at the cap",
};

const FOLK: Face[] = ([
  ["folk:baker", "Mother Brioche"], ["folk:monk", "Father Quill"], ["folk:docker", "Big Osk"], ["folk:farmer", "Marta"],
  ["folk:apprentice", "Wren"], ["folk:child", "Little Pim"], ["folk:minstrel", "Finch"], ["folk:tourist", "Mrs. Plumley"],
  ["folk:merchant", "Master Aldous"], ["folk:fishwife", "Bess Brine"], ["folk:herbalist", "Nan Sorrel"], ["folk:miner", "Dusty Col"],
  ["folk:nobleman", "Lord Pettibone"], ["folk:scholar", "Professor Inkwell"], ["folk:weaver", "Master Thrum"],
] as const).map(([id, name]) => ({ id, name, kind: "townsfolk", portrait: id.replace(":", "/"), mine: false }));
const FENNICK: Face = { id: "folk:thrifty", name: "Old Fennick", kind: "townsfolk", portrait: "folk/thrifty", mine: false };
const CARAVAN: Face[] = ([
  ["caravan:tam", "Old Tam"], ["caravan:mirela", "Mirela"], ["caravan:sable", "Sable"], ["caravan:alms", "Brother Alms"], ["caravan:vex", "Grandmother Vex"],
] as const).map(([id, name]) => ({ id, name, kind: "caravan", portrait: `npc/caravan_${id.split(":")[1]}`, mine: false }));
const MATES: Face[] = [
  ["Lena F.", "a05"], ["Diego S.", "a03"], ["Priya R.", "a11"], ["Tomas W.", "a02"], ["Ines K.", "a09"], ["Jun P.", "a14"],
].map(([name, a], i) => ({ id: `mate-${i}`, name, kind: "player", portrait: `avatars/${a}`, mine: false }));

export const MOCK_GOODS: { id: string; name: string; tier: string; week: number; anchor: number; licence?: boolean }[] = [
  { id: "grain", name: "Grain", tier: "raw", week: 1, anchor: 8 }, { id: "wood", name: "Wood", tier: "raw", week: 1, anchor: 7 },
  { id: "wool", name: "Wool", tier: "raw", week: 1, anchor: 8 }, { id: "fish", name: "Fish", tier: "raw", week: 1, anchor: 45 },
  { id: "ore", name: "Ore", tier: "raw", week: 4, anchor: 24 }, { id: "herbs", name: "Herbs", tier: "raw", week: 3, anchor: 22 },
  { id: "flour", name: "Flour", tier: "processed", week: 1, anchor: 70 }, { id: "lumber", name: "Lumber", tier: "processed", week: 1, anchor: 60 },
  { id: "cloth", name: "Cloth", tier: "processed", week: 1, anchor: 70 }, { id: "medicine", name: "Medicine", tier: "processed", week: 3, anchor: 150 },
  { id: "iron", name: "Iron", tier: "processed", week: 4, anchor: 110 }, { id: "bread", name: "Bread", tier: "finished", week: 2, anchor: 150 },
  { id: "garments", name: "Garments", tier: "finished", week: 2, anchor: 160 }, { id: "tapestries", name: "Tapestries", tier: "finished", week: 3, anchor: 260 },
  { id: "tools", name: "Tools", tier: "finished", week: 4, anchor: 270 }, { id: "glowdye", name: "Glowdye", tier: "finished", week: 5, anchor: 400, licence: true },
];

interface Book {
  id: string; name: string; tier: string;
  stalls: LaneRow[]; buyers: LaneRow[]; mine: MyOrder[];
  last_close: number | null; last: number;
  history: { day: number; close: number | null; volume: number }[];
  prints: { price: number; qty: number; at: number }[];
  volume: number; high: number | null; low: number | null;
  rules: LaneRules; tags: string[];
  /** each history day's day price (the average of its deals), when this pretend server sends them */
  dayHist: number[] | null;
}

interface Setup {
  week: number; day: number; coins: number;
  held: Record<string, number>;
  /** today's price as a multiple of the anchor */
  drift?: Record<string, number>;
  tags?: Record<string, string[]>;
  rules?: Record<string, Partial<LaneRules>>;
  /** the Crown's per-unit bonus to makers (the lane's subsidy_per_made); it is paid at production, never on a sale */
  makerBonus?: Record<string, number>;
  mine?: { good: string; side: Side; price: number; qty: number }[];
  licensed?: boolean;
  news: { kind: string; title: string; day: number }[];
  empty?: Record<string, "stalls" | "buyers" | "new">;
  /** last night's close as a multiple of today's price: 0.84 means the good jumped overnight */
  overnight?: Record<string, number>;
  /** goods whose yesterday saw only a couple of deals (a thin close) */
  thinYesterday?: string[];
  /** an older server: no day price on the board */
  noDayPrice?: boolean;
  /** under a binding cap, the keenest N buyers stand AT the cap (the server queues them there) */
  queueAtCap?: Record<string, number>;
  /** the lane's `shortage` block, as a server that counts it sends it */
  shortage?: Record<string, { waiting?: number; gave_up?: number; offered?: number }>;
}

const SETUPS: Record<MarketScenario, Setup> = {
  fresh: {
    week: 1, day: 2, coins: 200, held: { wool: 30, grain: 4 },
    news: [{ kind: "news", title: "The spring market opens. Wagons welcome.", day: 1 }],
  },
  mid: {
    week: 3, day: 17, coins: 1284, held: { bread: 6, flour: 5, cloth: 2, wool: 14, garments: 1 },
    drift: { bread: 1.32, flour: 1.24, grain: 1.5, garments: 0.92, fish: 1.06 },
    tags: { grain: ["drought"], flour: ["drought"], bread: ["drought"], garments: ["lull"] },
    mine: [{ good: "bread", side: "sell", price: 214, qty: 2 }, { good: "wool", side: "buy", price: 6, qty: 10 }],
    overnight: { bread: 0.84, flour: 0.9, garments: 1.1 },
    news: [{ kind: "news", title: "Drought! The grain fields are cracking.", day: 16 }, { kind: "market_report", title: "Day 16 Market Close: Medicine tumbles to 142!", day: 16 }],
  },
  late: {
    week: 6, day: 38, coins: 6420, licensed: false,
    held: { bread: 9, tools: 4, medicine: 3, tapestries: 2, iron: 6, glowdye: 2, grain: 20, cloth: 5 },
    drift: { bread: 0.93, tools: 1.18, tapestries: 1.4, medicine: 0.9, grain: 0.8, iron: 1.1, glowdye: 1.25 },
    tags: { bread: ["ceiling"], tools: ["tax"], medicine: ["subsidy"], grain: ["floor", "bumper"], tapestries: ["festival"], garments: ["festival"] },
    rules: { bread: { ceiling: 140 }, tools: { tax: 12 }, grain: { floor: 6 } },
    makerBonus: { medicine: 15 },
    overnight: { tapestries: 0.82, garments: 0.9, iron: 1.12 },
    mine: [
      { good: "tools", side: "sell", price: 338, qty: 3 }, { good: "tapestries", side: "sell", price: 384, qty: 1 },
      { good: "iron", side: "buy", price: 104, qty: 4 }, { good: "tools", side: "sell", price: 352, qty: 1 },
    ],
    news: [{ kind: "news", title: "The Lantern Festival opens tonight.", day: 38 }, { kind: "news", title: "The Crown caps the price of bread at 140.", day: 37 }],
  },
  rains: {
    week: 4, day: 26, coins: 2140, held: { bread: 14, flour: 3, grain: 9, wool: 6 },
    drift: { flour: 1.05, bread: 1.14, garments: 1.3 },
    overnight: { grain: 1.5, flour: 1.8, bread: 1.56, garments: 0.8 },
    tags: { garments: ["festival"] },
    mine: [{ good: "bread", side: "sell", price: 290, qty: 3 }],
    news: [{ kind: "market_report", title: "Day 25 Market Close: Garments soar!", day: 25 }],
  },
  spike: {
    week: 4, day: 25, coins: 1840, held: { bread: 5, flour: 4, grain: 6, cloth: 3 },
    drift: { grain: 1.6, flour: 1.3, bread: 1.25, garments: 0.95 },
    tags: { grain: ["drought"], flour: ["drought"], bread: ["drought"], garments: ["lull"] },
    overnight: { bread: 1.36, grain: 0.8, flour: 0.97 },
    thinYesterday: ["bread"],
    news: [{ kind: "market_report", title: "Day 24 Market Close: Bread soars to 274!", day: 24 }, { kind: "news", title: "Drought! The fields crack and the grain withers.", day: 16 }],
  },
  capped: {
    week: 5, day: 33, coins: 2310, held: { bread: 7, flour: 4, grain: 8, cloth: 3 },
    drift: { grain: 1.6, flour: 1.4, bread: 0.98, garments: 0.95 },
    tags: { grain: ["drought"], flour: ["drought"], bread: ["drought", "ceiling"] },
    rules: { bread: { ceiling: 147 } },
    overnight: { bread: 1.8, grain: 0.95, flour: 0.97 },
    news: [{ kind: "news", title: "The Crown caps the price of bread at 147.", day: 33 }, { kind: "news", title: "Drought! The fields crack and the grain withers.", day: 29 }],
  },
  shortage: {
    week: 3, day: 18, coins: 960, held: { bread: 2, flour: 3, grain: 6, wool: 4 },
    drift: { grain: 1.5, flour: 1.35, bread: 1.12 },
    tags: { grain: ["drought"], flour: ["drought"], bread: ["drought", "ceiling"] },
    rules: { bread: { ceiling: 159 } },
    empty: { bread: "stalls" },
    queueAtCap: { bread: 6 },
    shortage: { bread: { gave_up: 3 } },
    overnight: { bread: 1.3 },
    news: [{ kind: "news", title: "The Crown caps the price of bread at 159.", day: 18 }, { kind: "news", title: "Drought! The fields crack and the grain withers.", day: 15 }],
  },
  thin: {
    week: 2, day: 9, coins: 340, held: { bread: 4, wool: 6, fish: 2 }, noDayPrice: true,
    empty: { bread: "stalls", garments: "buyers", fish: "new" },
    news: [{ kind: "news", title: "Bakers wanted: not a loaf on any stall.", day: 9 }],
  },
};

const GOODS = MOCK_GOODS;

function rng(seed: string) {
  let a = 2166136261;
  for (let i = 0; i < seed.length; i++) a = Math.imul(a ^ seed.charCodeAt(i), 16777619);
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type MarketBeat = "undercut" | "outbid" | "mysale" | "sellout" | "jump";
export const MARKET_BEATS: MarketBeat[] = ["mysale", "undercut", "outbid", "sellout", "jump"];

export interface MockMarket extends MarketSource {
  coins(): number;
  held(): Record<string, number>;
  /** let the town do one thing (a deal, an arrival) */
  step(): void;
  /** stage one beat in a lane, for the Lab: a rival undercuts (or outbids) me,
      a stall of mine makes a sale, the front stall sells out, the price jumps */
  nudge(kind: MarketBeat, good?: string): boolean;
  /** my open stalls and signs across every lane, in the shape of /state open_orders */
  orders(): { id: string; good_id: string; side: string; qty: number; remaining: number; price: number; expires_day: number }[];
  stop(): void;
  setup: Setup;
}

export function makeMockMarket(sc: MarketScenario, opts: {
  /** called whenever the pretend purse or pack changes */
  onPurse?: (coins: number, held: Record<string, number>, orders: ReturnType<MockMarket["orders"]>) => void;
  /** the town deals by itself every few seconds (default true) */
  alive?: boolean;
  /** a purse of exactly what buying `qty` of `good` from the cheapest stalls costs (the "tight purse" Lab state) */
  tight?: { good: string; qty: number };
} = {}): MockMarket {
  const setup = SETUPS[sc];
  let coins = setup.coins;
  const held: Record<string, number> = { ...setup.held };
  const subs = new Set<(e: WorldEvent) => void>();
  const rnd = rng(sc);
  let seq = 0;
  let watching: string | null = null;
  const books = new Map<string, Book>();

  for (const g of GOODS) {
    if (g.week > setup.week) continue;
    const r = rng(sc + g.id);
    const going = Math.max(2, Math.round(g.anchor * (setup.drift?.[g.id] ?? 0.94 + r() * 0.14)));
    const rules: LaneRules = { ceiling: null, floor: null, tax: 0, subsidy: 0, ...(setup.rules?.[g.id] ?? {}) };
    const empty = setup.empty?.[g.id];
    const cheap = going < 30;
    const down = (p: number, f: number) => Math.max(1, Math.min(p - 1, Math.round(p * f)));
    const up = (p: number, f: number) => Math.max(p + 1, Math.round(p * f));
    // buyers: townsfolk stepping down from just under the going price, Old Fennick last at scrap
    const buyers: LaneRow[] = [];
    let p = rules.ceiling != null ? Math.min(going, rules.ceiling) : down(going, 0.97);
    const order = FOLK.slice().sort(() => r() - 0.5);
    const nb = empty === "buyers" ? 0 : Math.max(cheap ? 4 : 7, (setup.queueAtCap?.[g.id] ?? 0) + 3);
    for (let i = 0; i < nb && p > 1; i++) {
      if (rules.floor != null && p < rules.floor) break;
      buyers.push({ owner: order[i], price: p, qty: r() < 0.25 ? 2 : 1 });
      const q = setup.queueAtCap?.[g.id] ?? 0;
      p = i + 1 < q ? p : down(p, rules.ceiling != null && i < 3 ? 0.99 : 0.9 + r() * 0.05);
    }
    const scrap = Math.max(1, Math.round(g.anchor * 0.3));
    if (rules.floor == null && (!buyers.length || scrap < buyers[buyers.length - 1].price)) buyers.push({ owner: FENNICK, price: scrap, qty: 5 });
    // stalls: a classmate or two near the going price, then caravans as the dear back-stop
    const stalls: LaneRow[] = [];
    if (empty !== "stalls") {
      let s = Math.max(going, (buyers[0]?.price ?? going) + 1);
      if (rules.floor != null) s = Math.max(s, rules.floor);
      const mates = MATES.slice().sort(() => r() - 0.5);
      const nm = g.week <= setup.week - 1 || setup.week === 1 ? 1 + Math.floor(r() * 2.4) : 1;
      for (let i = 0; i < nm; i++) {
        if (rules.ceiling != null && s > rules.ceiling) break;
        stalls.push({ owner: mates[i], price: s, qty: 1 + Math.floor(r() * 5) });
        s = up(s, 1.03 + r() * 0.05);
      }
      s = up(s, 1.06);
      const cv = CARAVAN.slice().sort(() => r() - 0.5);
      for (let i = 0; i < (cheap ? 3 : 5); i++) {
        if (rules.ceiling != null && s > rules.ceiling) break;
        stalls.push({ owner: cv[i], price: s, qty: 1 + Math.floor(r() * 2) });
        s = up(s, 1.06 + r() * 0.05);
      }
    }
    const fresh = empty === "new";
    const history: Book["history"] = [];
    if (!fresh) {
      let c = going / (setup.drift?.[g.id] ? 0.8 + 0.2 * setup.drift[g.id] : 1);
      const days = Math.min(13, Math.max(3, setup.day - (g.week - 1) * 7));
      const closes: number[] = [];
      const trend = Math.pow(setup.drift?.[g.id] ?? 1, 0.16);
      for (let i = 0; i < days; i++) { closes.unshift(Math.max(1, Math.round(c))); c *= (0.95 + r() * 0.1) / (i < 5 ? trend : 1); }
      closes.forEach((close, i) => history.push({ day: setup.day - days + i, close, volume: Math.floor(r() * 9) }));
    }
    if (history.length && setup.overnight?.[g.id]) history[history.length - 1].close = Math.max(1, Math.round(going * setup.overnight[g.id]));
    if (history.length && setup.thinYesterday?.includes(g.id)) history[history.length - 1].volume = 2;
    // a day's average sits between its open and its close: the mean of that close and the one before is near enough for a fixture
    const dayHist = setup.noDayPrice ? null : history.map((h, i) => (i && history[i - 1].close != null && h.close != null ? Math.round((history[i - 1].close! + h.close) / 2) : h.close ?? 0));
    const last_close = history.length ? history[history.length - 1].close : null;
    const prints: Book["prints"] = [];
    const now = Date.now();
    if (!fresh && !empty) {
      const n = 2 + Math.floor(r() * 5);
      for (let i = 0; i < n; i++) {
        const lo = buyers[0]?.price ?? going, hi = stalls[0]?.price ?? going;
        prints.push({ price: Math.round(lo + (hi - lo) * r()), qty: 1 + Math.floor(r() * 3), at: now - (i * 260 + 40 + r() * 200) * 1000 });
      }
    }
    const ps = prints.map((x) => x.price);
    books.set(g.id, {
      id: g.id, name: g.name, tier: g.tier, stalls, buyers, mine: [], last_close, last: prints[0]?.price ?? going,
      history, prints, volume: prints.reduce((n, x) => n + x.qty, 0), high: ps.length ? Math.max(...ps) : null, low: ps.length ? Math.min(...ps) : null,
      rules, tags: setup.tags?.[g.id] ?? [], dayHist,
    });
  }
  if (opts.tight) {
    const b = books.get(opts.tight.good);
    if (b) {
      let rem = opts.tight.qty, cost = 0;
      for (const r of b.stalls.slice().sort((x, y) => x.price - y.price)) { if (rem <= 0) break; const q = Math.min(rem, r.qty); cost += q * r.price; rem -= q; }
      if (rem === 0) coins = cost;
    }
  }
  for (const m of setup.mine ?? []) {
    const b = books.get(m.good);
    if (b) b.mine.push({ id: `mock-${++seq}`, side: m.side, price: m.price, remaining: m.qty, expires_day: setup.day + 2 });
  }

  const orders = () => Array.from(books.values()).flatMap((b) => b.mine.map((o) => ({
    id: o.id, good_id: b.id, side: o.side, qty: o.remaining, remaining: o.remaining, price: o.price, expires_day: o.expires_day,
  })));
  const purse = () => opts.onPurse?.(coins, { ...held }, orders());
  const emit = (good: string, price: number, qty: number, town: boolean) => {
    subs.forEach((fn) => fn({ type: "trade", good_id: good, price, qty, town } as unknown as WorldEvent));
  };
  const print = (b: Book, price: number, qty: number, town: boolean) => {
    b.prints.unshift({ price, qty, at: Date.now() });
    b.prints.length = Math.min(b.prints.length, 12);
    b.volume += qty; b.last = price;
    b.high = Math.max(b.high ?? price, price); b.low = Math.min(b.low ?? price, price);
    emit(b.id, price, qty, town);
  };
  const me: Face = { id: "fixture-player", name: "Maya Okafor", kind: "player", portrait: "avatars/a07", mine: true };
  const rowsOf = (b: Book, side: Side): LaneRow[] => {
    const own = b.mine.filter((o) => o.side === side).map((o) => ({ owner: me, price: o.price, qty: o.remaining }));
    const rows = (side === "sell" ? b.stalls : b.buyers).concat(own);
    return rows.sort((x, y) => (side === "sell" ? x.price - y.price : y.price - x.price) || (x.owner.mine ? 1 : 0) - (y.owner.mine ? 1 : 0));
  };
  const levels = (rows: LaneRow[]): [number, number][] => {
    const out: [number, number][] = [];
    for (const r of rows) {
      const lastL = out[out.length - 1];
      if (lastL && lastL[0] === r.price) lastL[1] += r.qty; else out.push([r.price, r.qty]);
    }
    return out;
  };
  const laneOf = (b: Book): Lane => {
    const stalls = rowsOf(b, "sell"), buyers = rowsOf(b, "buy");
    const best_sell = stalls[0]?.price ?? null, best_buy = buyers[0]?.price ?? null;
    // like the server's within_the_law: never quoted over a cap or under a floor
    const going = Math.max(b.rules.floor ?? 1, Math.min(b.rules.ceiling ?? Infinity, Math.max(best_buy ?? 1, Math.min(best_sell ?? Infinity, b.last))));
    const now = Date.now();
    // the Stage 5 server: a past day's `close` is its DAY PRICE, and the raw last trade rides along as `print`
    const dp = b.dayHist;
    const last_close = dp && dp.length ? dp[dp.length - 1] : b.last_close;
    return {
      good_id: b.id, name: b.name, tier: b.tier, going, last_close,
      change_pct: last_close ? Math.round(((going - last_close) / last_close) * 1000) / 10 : 0,
      best_buy, best_sell,
      stalls: stalls.slice(0, 14).map((r) => ({ ...r })), buyers: buyers.slice(0, 14).map((r) => ({ ...r })),
      curve: { asks: levels(stalls), bids: levels(buyers) },
      my_orders: b.mine.map((o) => ({ ...o })), held: held[b.id] ?? 0,
      today: { volume: b.volume, high: b.high, low: b.low, last: b.prints.length ? b.last : null },
      rules: { ...b.rules }, ...(setup.makerBonus?.[b.id] ? { subsidy_per_made: setup.makerBonus[b.id] } : {}), tags: b.tags.slice(),
      ...(setup.shortage?.[b.id] ? { shortage: { ...setup.shortage[b.id] } } : {}),
      recent: b.prints.map((x) => ({ price: x.price, qty: x.qty, secs_ago: Math.round((now - x.at) / 1000) })),
      history: dp ? b.history.map((h, i) => ({ day: h.day, close: dp[i], print: h.close, volume: h.volume })) : b.history.slice(),
      ...dayPrices(b),
    };
  };
  function dayPrices(b: Book): { day_price?: number | null; day_price_yesterday?: number | null; last_print?: number | null } {
    if (setup.noDayPrice) return {};
    const q = b.prints.reduce((n, x) => n + x.qty, 0);
    const dp = b.dayHist;
    return {
      day_price: q ? Math.round(b.prints.reduce((n, x) => n + x.price * x.qty, 0) / q) : null,
      day_price_yesterday: dp && dp.length ? dp[dp.length - 1] : null,
      last_print: b.last_close,
    };
  }
  const wait = (ms = 220) => new Promise<void>((r) => setTimeout(r, ms));
  const need = (good: string): Book => {
    const b = books.get(good);
    if (!b) throw new Error(`${good} is not traded yet`);
    return b;
  };

  /** One thing happens in town: somebody buys from the cheapest stall, or a new face joins a line. */
  const step = () => {
    const list = Array.from(books.values()).filter((b) => b.stalls.length + b.buyers.length + b.mine.length > 0);
    if (!list.length) return;
    // most of the action happens in the lane being watched
    const here = watching ? list.find((x) => x.id === watching) : undefined;
    const b = here && rnd() < 0.7 ? here : list[Math.floor(rnd() * list.length)];
    const stalls = rowsOf(b, "sell"), buyers = rowsOf(b, "buy");
    const roll = rnd();
    const top = stalls[0], keen = buyers[0];
    if (roll < 0.45 && top && (b.rules.ceiling == null || top.price <= b.rules.ceiling)) {
      // a townsperson walks up and pays the cheapest stall's price
      if (top.owner.mine) {
        const o = b.mine.find((x) => x.side === "sell" && x.price === top.price)!;
        o.remaining -= 1;
        if (o.remaining <= 0) b.mine = b.mine.filter((x) => x !== o);
        coins += top.price - b.rules.tax + b.rules.subsidy;
        purse();
      } else {
        const row = b.stalls.find((r) => r === top || (r.owner.id === top.owner.id && r.price === top.price))!;
        row.qty -= 1;
        if (row.qty <= 0) b.stalls = b.stalls.filter((r) => r !== row);
      }
      print(b, top.price, 1, !top.owner.mine);
    } else if (roll < 0.62 && keen && !keen.owner.mine && b.stalls.length) {
      // a caravan gives in and sells to the keenest buyer
      const row = b.buyers.find((r) => r.owner.id === keen.owner.id && r.price === keen.price)!;
      row.qty -= 1;
      if (row.qty <= 0) b.buyers = b.buyers.filter((r) => r !== row);
      print(b, keen.price, 1, true);
    } else if (roll < 0.82) {
      // a new buyer joins the queue, a touch keener than the last
      const used = new Set(b.buyers.map((r) => r.owner.id));
      const who = FOLK.filter((f) => !used.has(f.id))[Math.floor(rnd() * 6)];
      const bestSell = stalls.find((r) => !r.owner.mine)?.price ?? stalls[0]?.price ?? b.last + 2;
      const price = Math.min(bestSell - 1, (keen?.price ?? Math.round(b.last * 0.9)) + (rnd() < 0.5 ? 1 : 0), b.rules.ceiling ?? Infinity);
      const crossMine = b.mine.some((o) => o.side === "sell" && o.price <= price);
      if (who && price >= 1 && !crossMine && (b.rules.floor == null || price >= b.rules.floor) && !b.buyers.some((r) => r.price === price && r.owner.id === who.id)) {
        b.buyers.push({ owner: who, price, qty: 1 });
      }
    } else {
      // a classmate restocks, or a caravan sets out another crate
      const row = b.stalls[Math.floor(rnd() * Math.max(1, b.stalls.length))];
      if (row) row.qty += 1;
    }
    // keep the lines from running dry
    if (b.buyers.length < 3 && setup.empty?.[b.id] !== "buyers") {
      const used = new Set(b.buyers.map((r) => r.owner.id));
      const who = FOLK.find((f) => !used.has(f.id));
      const lastP = b.buyers.filter((r) => r.owner.id !== FENNICK.id).slice(-1)[0]?.price ?? Math.round(b.last * 0.9);
      if (who && lastP > 2) b.buyers.push({ owner: who, price: Math.max(1, Math.round(lastP * 0.93) - 1), qty: 1 });
    }
  };
  let timer = 0;
  if (opts.alive !== false && typeof window !== "undefined") timer = window.setInterval(() => { if (!document.hidden) step(); }, 4200);

  const nudge = (kind: MarketBeat, goodId?: string): boolean => {
    const b = books.get(goodId ?? watching ?? "");
    if (!b) return false;
    const mine = (s: Side) => b.mine.find((o) => o.side === s);
    if (kind === "undercut" || kind === "outbid") {
      const sell = kind === "undercut";
      const o = mine(sell ? "sell" : "buy");
      if (!o) return false;
      const taken = new Set((sell ? b.stalls : b.buyers).map((r) => r.owner.id));
      const who = (sell ? MATES : FOLK).find((f) => !taken.has(f.id));
      if (!who) return false;
      const price = sell ? Math.max(1, o.price - Math.max(1, Math.round(o.price * 0.02))) : o.price + Math.max(1, Math.round(o.price * 0.02));
      (sell ? b.stalls : b.buyers).push({ owner: who, price, qty: sell ? 2 : 1 });
      return true;
    }
    if (kind === "mysale") {
      const o = mine("sell");
      if (!o) return false;
      o.remaining -= 1;
      if (o.remaining <= 0) b.mine = b.mine.filter((x) => x !== o);
      coins += o.price - b.rules.tax + b.rules.subsidy;
      print(b, o.price, 1, true);
      purse();
      return true;
    }
    if (kind === "sellout") {
      const top = rowsOf(b, "sell").find((r) => !r.owner.mine);
      if (!top) return false;
      b.stalls = b.stalls.filter((r) => !(r.owner.id === top.owner.id && r.price === top.price));
      print(b, top.price, top.qty, true);
      return true;
    }
    // jump: a keen newcomer bids right up against the cheapest stall, and gets served
    const cheapest = rowsOf(b, "sell")[0];
    if (!cheapest) return false;
    print(b, cheapest.price, 1, true);
    return true;
  };

  return {
    setup,
    nudge,
    orders,
    coins: () => coins,
    held: () => ({ ...held }),
    step,
    stop: () => window.clearInterval(timer),
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    async pulse() { await wait(60); step(); return { ticked: true, next_in: 20 }; },
    async catalog(): Promise<CatalogGood[]> {
      return GOODS.map((g) => ({ id: g.id, name: g.name, tier: g.tier, unlock_week: g.week, unlocked: g.week <= setup.week, anchor: g.anchor, license_required: !!g.licence }));
    },
    async board(): Promise<Board> {
      await wait(120);
      watching = null;
      const goods: BoardGood[] = Array.from(books.values()).map((b) => {
        const l = laneOf(b);
        return {
          id: b.id, name: b.name, tier: b.tier, going: l.going, last_close: l.last_close, change_pct: l.change_pct,
          spark: l.history.map((h) => h.close).filter((c): c is number => c != null),
          best_buy: l.best_buy, best_sell: l.best_sell, held: l.held, my_stalls: b.mine.filter((o) => o.side === "sell").length,
          tags: l.tags, volume_today: b.volume, ...dayPrices(b),
        };
      });
      return { day: setup.day, week: setup.week, goods, news: setup.news };
    },
    async lane(good) { await wait(140); watching = good; return laneOf(need(good)); },
    async cancel(id) {
      await wait();
      for (const b of books.values()) {
        const o = b.mine.find((x) => x.id === id);
        if (!o) continue;
        b.mine = b.mine.filter((x) => x !== o);
        if (o.side === "sell") held[b.id] = (held[b.id] ?? 0) + o.remaining; else coins += o.price * o.remaining;
        purse();
        return;
      }
      throw new Error("that order is already gone");
    },
    async order(body: OrderBody): Promise<OrderResult> {
      await wait(280);
      const b = need(body.good_id);
      const sell = body.side === "sell";
      const g = GOODS.find((x) => x.id === b.id)!;
      const name = b.name.toLowerCase();
      const qty = Math.max(1, Math.floor(body.qty));
      const price = body.price;
      if (sell && g.licence && !setup.licensed) throw new Error(`you need a license to sell ${name}`);
      if (sell && (held[b.id] ?? 0) < qty) throw new Error(`not enough ${name}: you have ${held[b.id] ?? 0}`);
      const none: OrderResult = { order_id: null, status: "suppressed", fills: [], filled_qty: 0, coins_delta: 0 };
      if (price != null && sell && b.rules.ceiling != null && price > b.rules.ceiling) return none;
      if (price != null && !sell && b.rules.floor != null && price < b.rules.floor) return none;
      const own = b.mine.filter((o) => o.side !== body.side).map((o) => o.price);
      if (price != null && own.length) {
        const edge = sell ? Math.max(...own) : Math.min(...own);
        if (sell ? price <= edge : price >= edge) {
          throw new Error(sell
            ? `your own sign is offering ${edge} for ${name}: selling at ${price} would be selling to yourself. Take the sign down first, or ask more than ${edge}.`
            : `your own stall is selling ${name} at ${edge}: offering ${price} would be buying from yourself. Pack up the stall first, or offer less than ${edge}.`);
        }
      }
      const rows = sell ? b.buyers : b.stalls;
      rows.sort((x, y) => (sell ? y.price - x.price : x.price - y.price));
      // can the purse cover it? Like the town (services/market.py), a buy with a top price sets
      // aside qty x that price before it walks the stalls; with no top price, the walked cost
      if (!sell) {
        let cost = 0;
        if (price != null) cost = qty * price;
        else {
          let rem = qty;
          for (const r of rows) { if (rem <= 0) break; const q = Math.min(rem, r.qty); cost += q * r.price; rem -= q; }
        }
        if (cost > coins) throw new Error(`not enough coins (have ${coins}, need ${cost})`);
      }
      const fills: OrderResult["fills"] = [];
      let rem = qty, delta = 0;
      for (const r of rows.slice()) {
        if (rem <= 0 || (price != null && (sell ? r.price < price : r.price > price))) break;
        const q = Math.min(rem, r.qty);
        r.qty -= q; rem -= q;
        fills.push({ price: r.price, qty: q, with: { name: r.owner.name, kind: r.owner.kind, portrait: r.owner.portrait } });
        delta += sell ? q * (r.price - b.rules.tax + b.rules.subsidy) : -q * r.price;
        print(b, r.price, q, false);
      }
      if (sell) b.buyers = b.buyers.filter((r) => r.qty > 0); else b.stalls = b.stalls.filter((r) => r.qty > 0);
      const filled = qty - rem;
      held[b.id] = (held[b.id] ?? 0) + (sell ? -filled : filled);
      let order_id: string | null = null;
      if (rem > 0 && price != null) {
        order_id = `mock-${++seq}`;
        b.mine.push({ id: order_id, side: body.side, price, remaining: rem, expires_day: setup.day + 2 });
        if (sell) held[b.id] -= rem; else delta -= rem * price;
      }
      coins += delta;
      purse();
      return {
        order_id, fills, filled_qty: filled, coins_delta: delta,
        status: order_id ? "open" : filled > 0 || price != null ? (filled > 0 ? "filled" : "unfilled") : "unfilled",
      };
    },
  };
}
