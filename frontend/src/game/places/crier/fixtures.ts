/* The paper on fixtures: eight real editions (captured from a seeded class,
   see editions.data.ts) laid out as consecutive days, a few stamps already on
   them, and an in-memory server so the Lab can press stamps, flip pages and
   open the paper with no backend. */
import { normEdition, normPrize } from "./api";
import { RAW_EDITIONS } from "./editions.data";
import { composeOpening, type OpeningReads } from "./opening";
import type { Cover, CoverList, CrierApi, Edition, StampId, StampResult, Tally, TavernCount } from "./types";
import { STAMP_IDS } from "./types";

export const FIXTURE_LATEST = 24;
/** raw capture -> the fixture day it plays (latest first) */
const ORDER = ["24", "23", "22", "19", "18", "16", "14", "10"];

const weekOf = (day: number) => Math.min(7, Math.floor(day / 7) + 1);
const tally = (counts: Partial<Record<StampId, number>>, mine: StampId | null = null): Tally => {
  const full = { cheer: 0, laugh: 0, gasp: 0, clip: 0, ...counts };
  return { counts: full, total: STAMP_IDS.reduce((n, id) => n + full[id], 0), mine };
};

function build(): Record<number, Edition> {
  const out: Record<number, Edition> = {};
  ORDER.forEach((key, i) => {
    const day = FIXTURE_LATEST - i;
    const raw = JSON.parse(JSON.stringify(RAW_EDITIONS[key]));
    raw.day = day; raw.no = day; raw.week = weekOf(day);
    raw.dateline = `Market Day ${day}, Week ${raw.week}`;
    raw.nav = { prev: i < ORDER.length - 1 ? day - 1 : null, next: i > 0 ? day + 1 : null, latest: FIXTURE_LATEST };
    // through the same door as a live edition, so the Lab reads exactly what the game does
    out[day] = normEdition(raw);
  });
  const latest = out[FIXTURE_LATEST];
  (latest as any).teaser = { kind: "festival", title: "The Lantern Festival opens tomorrow", detail: "Revelers will want bread and wool. Stock up before they do.", art: "events/festival", in_days: 1 };
  (out[FIXTURE_LATEST - 1] as any).teaser = { kind: "none", title: "Nothing scheduled for tomorrow", detail: "But the market has been known to surprise people. Check the board before the doors open.", art: null, in_days: 1 };
  latest.stamps.by_item = {
    lead: tally({ cheer: 7, laugh: 3, gasp: 1 }),
    i1: tally({ laugh: 4, gasp: 2 }),
    i2: tally({ cheer: 2, clip: 1 }),
    i4: tally({ gasp: 5 }),
  };
  out[FIXTURE_LATEST - 2].stamps.by_item = { lead: tally({ cheer: 11, laugh: 6, clip: 2 }), i1: tally({ cheer: 3 }) };
  return out;
}

/** A pretend quiet day: the same page with a quiet-day lead (no scripted painting, no mover). */
export function quietEdition(base: Edition): Edition {
  const e: Edition = JSON.parse(JSON.stringify(base));
  e.lead = {
    kind: "quiet", headline: "All calm on the cobbles", scripted: false, polished: false, art: null, good: "bread",
    lede: "22 deals struck, 90 goods moved and not a single scandal. The prices below are ones you could set a clock by.",
    body: ["Bread was the busiest good, with 14 changing hands and a close at 152 coppers.", "The day's prices are in the table below, for those who like their quiet in numbers."],
  };
  e.items = e.items.filter((i) => i.kind !== "mover").slice(0, 3);
  e.prices = e.prices.map((p) => ({ ...p, delta: 0, dir: "flat" as const, pct: 0, prev: p.close, trail: p.trail.map(() => p.close) }));
  return e;
}

/** A pretend late-game paper: the Market Wars, the lighthouse fund, the best window and the Auction Ring all in one edition,
    and a lead the model wrote in Title Case (it should come back in sentence case). */
export function finaleEdition(base: Edition): Edition {
  const e: Edition = JSON.parse(JSON.stringify(base));
  const who = (id: string, name: string, shop: string, portrait: string, house: string | null) => ({
    player_id: id, name, shop_name: shop, shop, portrait, rank: { id: "trader", name: "Trader" },
    house: house ? { id: `h-${house}`, key: house, name: `House ${house[0].toUpperCase()}${house.slice(1)}`, short: house[0].toUpperCase() + house.slice(1), color: "#D9A93F" } : null,
  });
  e.lead = { ...e.lead, polished: true, kind: "beat", art: "events/market_wars", good: null, scripted: false,
    headline: "Market Wars Day Two: House Lantern Edges Ahead As Maya Takes The Best Rush",
    lede: "Eleven points separate the houses, and every one of them was earned at a stall, a rush bell or the harbour.",
    body: ["The race is public and so is every score. Houses take points for renown earned, rush stars, forecasts called right and a tidy harbour."] };
  e.items = [
    { id: "i1", kind: "wars", headline: "Maya carried House Lantern", text: "34 points in a single day of the Market Wars, more than any other merchant in town. House Lantern leads after day 2 of 4.", who: who("p-me", "Maya", "The Merry Shuttle", "avatars/a07", "lantern"), good: null, art: null },
    { id: "i2", kind: "project", headline: "7 merchants put coppers in the lighthouse fund", text: "The fund stands at 1,420 of 2,400. The day's largest gift, 300, came from Jayden. The light would shine on givers and non-givers alike.", who: who("p-jay", "Jayden", "Jayden's Vape Emporium", "avatars/a03", "lantern"), good: null, art: null },
    { id: "i3", kind: "window", headline: "The best window on the Row: The Brass Button", text: "4 merchants left a stamp on it today. The paint is said to be still wet, and the street is pleased about it.", who: who("p-zoe", "Zoe M.", "The Brass Button", "avatars/a09", "anchor"), good: null, art: null },
    { id: "i4", kind: "ring", headline: "Old Tam's grain cart went for 41", text: "Lena F. grabbed 4 sacks at 41 with two rivals still hovering at 43. The Market would have charged 49.", who: who("p-lena", "Lena F.", "Lena's", "avatars/a05", "anchor"), good: "grain", art: null },
    ...e.items.filter((i) => i.kind === "mover").slice(0, 1).map((i) => ({ ...i, id: "i5" })),
  ];
  // through the same door as a live edition: a polished lead comes back in sentence case
  return normEdition(e);
}

/** The lead playtesters found saying one thing three times: a scripted quiet spell with no words of its own, the server's
    "Meanwhile..." line under it, the same move in the Market story, and the type slips they listed (1988, "Tools soars",
    "1 garments", a double full stop). The Lab sets a slump on tools and garments in force from this day (CrierLab). */
export function beatEdition(base: Edition): Edition {
  const e: any = JSON.parse(JSON.stringify(base));
  const wool = e.prices.find((p: any) => p.good === "wool") ?? e.prices[0];
  wool.close = 12; wool.prev = 8; wool.delta = 4; wool.dir = "up"; wool.pct = 50;
  for (const [g, c, d] of [["tools", 284, -96], ["garments", 184, -62]] as const) {
    const row = e.prices.find((p: any) => p.good === g);
    if (row) { row.close = c; row.prev = c - d; row.delta = d; row.dir = "down"; row.pct = Math.round((d / (c - d)) * 1000) / 10; }
  }
  e.lead = { kind: "beat", headline: "A quiet spell falls over the market", lede: "The Crier has it on good authority, and the authority was standing right there.",
    body: ["Meanwhile wool closed at 12 coppers, up 4 coppers on the day."], art: null, good: null, scripted: true, polished: false };
  e.items = [
    { id: "i1", kind: "mover", headline: "Tools soars to 358!", text: "Up 74 coppers on yesterday. Sellers noticed first, buyers second..", who: null, good: "tools", art: null },
    { id: "i2", kind: "mover", headline: "Wool edges up to 12 coppers", text: "Up 4 coppers on yesterday. Sellers noticed first, buyers second.", who: null, good: "wool", art: null },
    { id: "i3", kind: "rush", headline: "Lena's shop had the queue out the door", text: "14 sold, 1988 coppers banked, and the awning is reported to be smug.",
      who: { player_id: "p-lena", name: "Lena F.", shop_name: "Lena's", shop: "Lena's", portrait: "avatars/a05", rank: null, house: null }, good: null, art: null },
    { id: "i4", kind: "sellout", headline: "Nothing left on the garments shelf at The Brass Button", text: "1 garments went home with a happy customer. A levy of 23 coppers on every garments sold did not slow anyone down.",
      who: { player_id: "p-zoe", name: "Zoe M.", shop_name: "The Brass Button", shop: "The Brass Button", portrait: "avatars/a09", rank: null, house: null }, good: null, art: null },
    { id: "i5", kind: "houses", headline: "Lantern holds the front of the table", text: "Ahead of Anchor by 5596 coppers. Everyone behind has a plan, and some of them are even good ones.", who: null, good: null, art: null },
  ];
  return normEdition(e);
}

/** Stage 5's new stories: a First Patron, the Ring's weekly prize cart and a Caravan grand order, with the day's price of record. */
export function stage5Edition(base: Edition): Edition {
  const e: any = JSON.parse(JSON.stringify(base));
  for (const p of e.prices) p.day_price = Math.max(1, Math.round(p.close * (p.delta > 0 ? 0.96 : 1.03)));
  const who = (id: string, name: string, shop: string, portrait: string) => ({ player_id: id, name, shop_name: shop, shop, portrait, rank: null, house: null });
  e.items = [
    { id: "s1", kind: "patron", headline: "The Velvet Bolt is the town's First Patron", text: "Priya endowed the market clock's upkeep for 9,000 coppers, and the brass plaque went up before lunch. Lena held the title for three days.", who: who("p-priya", "Priya S.", "The Velvet Bolt", "avatars/a08"), good: null, art: null },
    { id: "s2", kind: "prize_cart", headline: "A prize cart at the Ring this week", text: "Madam Gavel will ring one Fine awning, and only once. Rivals are already circling.", who: null, good: null, art: null },
    { id: "s3", kind: "grand_order", headline: "A grand order: 20 garments by tomorrow's close", text: "A caravan from the coast wants 20 garments and will pay 4,200 coppers for the lot. One merchant can fill it.", who: null, good: "garments", art: null, cta: { label: "See the order", go: "caravan" } },
    ...e.items.slice(0, 2),
  ];
  return normEdition(e);
}

/** A story about you (the Lab's fixture player) in the day's paper: it leads the front page's column. */
export function yoursEdition(base: Edition): Edition {
  const e: any = JSON.parse(JSON.stringify(base));
  const rush = e.items.find((i: any) => i.kind === "rush") ?? e.items[0];
  if (rush) {
    rush.who = { ...(rush.who ?? {}), player_id: "fixture-player", name: "Maya Okafor", shop_name: "The Merry Shuttle", shop: "The Merry Shuttle", portrait: "avatars/a07" };
    rush.headline = "The Merry Shuttle had the queue out the door";
    rush.text = "15 sold, 3076 coppers banked, and the awning is reported to be smug.";
  }
  return normEdition(e);
}

/** A pretend first morning: the press has nothing to print yet. */
export const EMPTY_LIST: CoverList = { latest: null, covers: [], kinds: [] };

/* The town on its first morning, as the live reads would describe it (shapes
   from /state, /crier, /leaderboards, /shops, /market/board and /docks). */
const H = {
  lantern: { id: "h-lantern", key: "lantern", name: "House Lantern", short: "Lantern", color: "#D9A93F" },
  anchor: { id: "h-anchor", key: "anchor", name: "House Anchor", short: "Anchor", color: "#4F7FA8" },
  quill: { id: "h-quill", key: "quill", name: "House Quill", short: "Quill", color: "#B8475B" },
  bellows: { id: "h-bellows", key: "bellows", name: "House Bellows", short: "Bellows", color: "#C4623E" },
};
const FOLK: [string, string, string, string, keyof typeof H, number][] = [
  ["p-me", "Maya", "The Merry Shuttle", "avatars/a07", "lantern", 268],
  ["p-jay", "Jayden", "Jayden's Vape Emporium", "avatars/a03", "lantern", 801],
  ["p-lena", "Lena F.", "Lena's", "avatars/a05", "anchor", 262],
  ["p-eth", "Ethan K.", "Wool & Whistle", "avatars/a02", "quill", 259],
  ["p-zoe", "Zoe M.", "The Brass Button", "avatars/a09", "anchor", 255],
  ["p-diego", "Diego R.", "Plum & Pennies", "avatars/a11", "bellows", 251],
  ["p-amara", "Amara O.", "The Quiet Anvil", "avatars/a12", "quill", 248],
  ["p-jordan", "Jordan P.", "Jordan's", "avatars/a04", "bellows", 244],
  ["p-priya", "Priya S.", "The Velvet Bolt", "avatars/a08", "lantern", 240],
];
export const OPENING_READS: OpeningReads = {
  state: {
    world: { day: 0, week: 1, secs_to_close: 36400 },
    player: { id: "p-me", merchant: "Maya", shop_name: "The Merry Shuttle", portrait: "avatars/a07", house: H.lantern, profile_set: { shop_name: true, portrait: true } },
  },
  posts: [{ day: 0, kind: "news", title: "The Agora opens its gates!", body: "Merchants of every stripe arrive this week. The caravans have kept the stalls stocked through the quiet season, and the townsfolk have kept buying: their ledger prices are chalked below. Trade well, neighbors, and mind the pigeons. One of them grades." }],
  boards: { wealth: [...FOLK].sort((a, b) => b[5] - a[5]).map(([id, name, shop, portrait, h, worth], i) => ({ player_id: id, merchant: name, shop_name: shop, portrait, house: H[h], you: id === "p-me", net_worth: worth, pos: i + 1 })) },
  shops: FOLK.map(([id, name, shop, portrait, h]) => ({
    player_id: id, name, shop_name: shop, portrait, house: H[h], me: id === "p-me",
    shelves: id === "p-jay" ? [{ good_id: "grain", name: "Grain", price: 10, qty: 21 }] : id === "p-me" ? [{ good_id: "wool", name: "Wool", price: 9, qty: 6 }] : [],
  })),
  board: {
    goods: [
      { id: "fish", name: "Fish", tier: "raw", going: 44, last_close: 44, change_pct: 0, spark: [44, 44, 44], volume_today: 3 },
      { id: "grain", name: "Grain", tier: "raw", going: 4, last_close: 8, change_pct: -50, spark: [8, 8, 8], volume_today: 65 },
      { id: "herbs", name: "Herbs", tier: "raw", going: 22, last_close: 22, change_pct: 0, spark: [22, 22, 22], volume_today: 0 },
      { id: "ore", name: "Ore", tier: "raw", going: 27, last_close: 27, change_pct: 0, spark: [27, 27, 27], volume_today: 0 },
      { id: "wood", name: "Wood", tier: "raw", going: 6, last_close: 6, change_pct: 0, spark: [6, 6, 6], volume_today: 4 },
      { id: "wool", name: "Wool", tier: "raw", going: 9, last_close: 8, change_pct: 12.5, spark: [8, 8, 8], volume_today: 11 },
      { id: "flour", name: "Flour", tier: "intermediate", going: 62, last_close: 62, change_pct: 0, spark: [62, 62, 62], volume_today: 0 },
      { id: "cloth", name: "Cloth", tier: "intermediate", going: 70, last_close: 70, change_pct: 0, spark: [70, 70, 70], volume_today: 0 },
      { id: "bread", name: "Bread", tier: "final", going: 150, last_close: 150, change_pct: 0, spark: [150, 150, 150], volume_today: 0 },
      { id: "garments", name: "Garments", tier: "final", going: 148, last_close: 148, change_pct: 0, spark: [148, 148, 148], volume_today: 0 },
    ],
  },
  docks: {
    harbour: { stock: 299, capacity: 480, share: 0.623, band: "steady" },
    hauls: [{ qty: 1, weight: 170, water: "shallows", species: ["copper_minnow"], mine: false, player: { player_id: "p-jay", merchant: "Jayden", shop_name: "Jayden's Vape Emporium", portrait: "avatars/a03" } }],
  },
};

function cover(e: Edition, stamps: number): Cover {
  return { day: e.day, no: e.no, week: e.week, dateline: e.dateline, headline: e.lead.headline, lede: e.lead.lede, kind: e.lead.kind, art: e.lead.art, good: e.lead.good, items: e.items.length, stamps };
}

let world: Record<number, Edition> | null = null;
let blank = false;
let extra = false;
const fresh = () => (world ??= build());

export function resetMockCrier(opts: { empty?: boolean; opening?: boolean; quiet?: boolean; finale?: boolean; slow?: number; polish?: boolean;
  beat?: boolean; stage5?: boolean; yours?: boolean; tavern?: TavernCount["mine"] | null; prize?: "soon" | "open" | null } = {}) {
  world = build();
  tavernMine = opts.tavern ?? null;
  prizeStatus = opts.prize ?? null;
  if (opts.beat) world[FIXTURE_LATEST] = beatEdition(world[FIXTURE_LATEST]);
  if (opts.stage5) world[FIXTURE_LATEST] = stage5Edition(world[FIXTURE_LATEST]);
  if (opts.yours) world[FIXTURE_LATEST] = yoursEdition(world[FIXTURE_LATEST]);
  blank = !!opts.empty || !!opts.opening;
  extra = !!opts.opening;
  polishing = !!opts.polish;
  opened = false;
  if (opts.quiet) world[FIXTURE_LATEST] = quietEdition(world[FIXTURE_LATEST]);
  if (opts.finale) world[FIXTURE_LATEST] = finaleEdition(world[FIXTURE_LATEST]);
  slowMs = opts.slow ?? 0;
}

let slowMs = 0;
let tavernMine: TavernCount["mine"] | null = null;
let prizeStatus: "soon" | "open" | null = null;
let polishing = false;
let opened = false;
const wait = (ms = slowMs) => new Promise<void>((r) => setTimeout(r, ms));
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

/** The in-memory paper. Stamps behave like the server's: one per item, a different stamp swaps, the same one lifts. */
export function mockCrier(): CrierApi {
  const w = fresh();
  const read = (day: number): Edition => {
    const e = w[day];
    if (!e) throw new Error("no edition for that day");
    return clone(e);
  };
  return {
    list: async (limit) => {
      await wait();
      if (blank) return EMPTY_LIST;
      const days = Object.keys(w).map(Number).sort((a, b) => b - a).slice(0, limit);
      return { latest: days[0] ?? null, covers: days.map((d) => cover(w[d], Object.values(w[d].stamps.by_item).reduce((n, t) => n + t.total, 0))), kinds: w[days[0]]?.stamps.kinds ?? [] };
    },
    get: async (day) => {
      await wait();
      const e = read(day);
      // the optional rewrite lands after the paper has been opened
      if (polishing && opened && day === FIXTURE_LATEST) {
        e.lead = { ...e.lead, polished: true, headline: "Bread climbs past 270, and nobody is blinking", lede: "Up from 154 yesterday, and the whole square suddenly has opinions about loaves." };
        e.polished = true;
      }
      return e;
    },
    open: async (day) => { await wait(); if (day === FIXTURE_LATEST) opened = true; return read(day); },
    stamp: async (day, item, stamp): Promise<StampResult> => {
      await wait(120);
      const e = w[day];
      if (!e) throw new Error("There is no edition for that day.");
      const t = e.stamps.by_item[item] ?? tally({});
      const was = t.mine;
      if (was) t.counts[was] = Math.max(0, t.counts[was] - 1);
      const removed = was === stamp;
      t.mine = removed ? null : stamp;
      if (!removed) t.counts[stamp] += 1;
      t.total = STAMP_IDS.reduce((n, id) => n + t.counts[id], 0);
      e.stamps.by_item[item] = t;
      return { day, item, stamp: removed ? null : stamp, removed, ...clone(t) };
    },
    opening: async () => { await wait(); return extra ? composeOpening(OPENING_READS) : null; },
    shopNames: async () => ({}),
    prize: async () => (prizeStatus ? normPrize({
      week: 4, status: prizeStatus, opens_day: FIXTURE_LATEST + (prizeStatus === "soon" ? 2 : 0), closes_day: FIXTURE_LATEST + 4, kind: "piece",
      piece: { id: "olive_tree", name: "Olive Tree", grade: 1, grade_name: "Fine" }, worth: 3000, open_price: 3600,
      line: "This week's prize cart: a Fine Olive Tree. The price falls until somebody takes it.",
    }) : null),
    tavern: async () => (tavernMine ? { solved: tavernMine === "solved" ? 4 : 3, finished: 5, of: 12, mine: tavernMine, day: FIXTURE_LATEST + 1 } : null),
  };
}

/* The finale's live reads, as GET /tournament and GET /project send them, laid over the fixture days
   (the finale edition is day 24, the second day of a four-day Wars). */
export const FIXTURE_WARS = {
  status: "active", title: "The Market Wars", day: 2, of: 4, first_day: 23, last_day: 26, starts: null,
  race: [
    { house: H.lantern, pos: 1, score: 212, days: [104, 108, 0, 0], you: true },
    { house: H.anchor, pos: 2, score: 201, days: [93, 108, 0, 0], you: false },
    { house: H.quill, pos: 3, score: 160, days: [86, 74, 0, 0], you: false },
    { house: H.bellows, pos: 4, score: 98, days: [50, 48, 0, 0], you: false },
  ],
  me: { points: 57, today: { points: 34 } },
};
const PROJECT_BASE = {
  exists: true, key: "lighthouse", name: "The Lighthouse", target: 4800, raised: 4780, pct: 99, remaining: 20,
  announced_day: 15, deadline_day: FIXTURE_LATEST, light_day: FIXTURE_LATEST + 3, effects: [], merchants: 12, fair_share: 400, givers: [],
  history: [{ day: 15, coins: 1180, raised: 1180 }, { day: 18, coins: 2400, raised: 3580 }, { day: 22, coins: 800, raised: 4380 }, { day: 24, coins: 400, raised: 4780 }],
};
/** the fund closed on the newest fixture day, twenty short */
export const FIXTURE_PROJECT_MISS = { ...PROJECT_BASE, state: "failed", days_left: 0, me: { given: 400, refunded: 400, can_give: false, min: 0, max: 0 } };
/** the fund closes tonight, twenty short, and you can still give */
export const FIXTURE_PROJECT_STOP = { ...PROJECT_BASE, state: "open", days_left: 0, deadline_day: FIXTURE_LATEST + 1, me: { given: 0, can_give: true, min: 1, max: 500 } };
