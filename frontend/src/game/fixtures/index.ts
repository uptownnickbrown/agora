/* Fixtures: a believable mid-course merchant, with no server.

   The Lab (/?lab) renders everything from these, and stage-2 builders can
   import them to build a screen before its endpoint exists:

     import { fixtureState, fixtureSignals, fixtureDawn, fixtureMoments } from "../fixtures";
     const state = fixtureState({ player: { coins: 12 } });

   The dawn fixture is written in the SERVER's shape (services/dawn.report)
   and pushed through model.normalizeDawn, so the Lab also proves the adapter. */
import { normalizeDawn, RANKS } from "../model";
import type { TownVariant } from "../places";
import type { CrateResult, DawnReport, Errand, FeedItem, GameState, Moment, Signals, Standing } from "../types";

export const FIXTURE_WID = "00000000-0000-4000-8000-000000000000";

const GOODS: GameState["goods"] = [
  { id: "grain", name: "Grain", tier: "raw", gatherable: true, license_required: false, aptitude: false },
  { id: "wool", name: "Wool", tier: "raw", gatherable: true, license_required: false, aptitude: true },
  { id: "wood", name: "Wood", tier: "raw", gatherable: true, license_required: false, aptitude: false },
  { id: "fish", name: "Fish", tier: "raw", gatherable: true, license_required: false, aptitude: false },
  { id: "flour", name: "Flour", tier: "intermediate", gatherable: false, license_required: false, aptitude: false },
  { id: "cloth", name: "Cloth", tier: "intermediate", gatherable: false, license_required: false, aptitude: false },
  { id: "bread", name: "Bread", tier: "final", gatherable: false, license_required: false, aptitude: false },
  { id: "garments", name: "Garments", tier: "final", gatherable: false, license_required: false, aptitude: false },
];

type Deep<T> = { [K in keyof T]?: T[K] extends object | null | undefined ? Deep<NonNullable<T[K]>> | null : T[K] };

function merge<T>(base: T, over: any): T {
  if (over == null || typeof over !== "object" || Array.isArray(over)) return over === undefined ? base : over;
  const out: any = Array.isArray(base) ? [...(base as any)] : { ...(base as any) };
  for (const k of Object.keys(over)) {
    const b = (base as any)?.[k];
    out[k] = b && typeof b === "object" && !Array.isArray(b) && over[k] && typeof over[k] === "object" && !Array.isArray(over[k])
      ? merge(b, over[k]) : over[k];
  }
  return out;
}

const BASE_STATE: GameState = {
  world: {
    id: FIXTURE_WID, week: 4, day: 24, state: "running", market_rules: {}, fishing_rules: {}, smog: null,
    variant: null, dev: false, secs_to_close: 4 * 3600 + 12 * 60,
    headline: {
      title: "The Lantern Festival opens tomorrow",
      body: "Visitors are already on the north road. Bakers and tailors, look lively: they arrive hungry and leave well dressed.",
      kind: "festival", art: "events/festival", day: 24,
    },
    conditions: [],
  },
  player: {
    id: "fixture-player", merchant: "Maya Okafor", coins: 1284, effort: 26, aptitude: "wool",
    renown: 412, rank: { id: "shopkeeper", name: "Shopkeeper", index: 2, next: "Trader", next_at: 700, progress: 0.28 },
    house: { id: "heron", name: "House Heron", short: "Heron", color: "#5E8CA3" },
    portrait: "avatars/a07", shop_name: "The Woolly Ledger", net_worth: 3140,
    standing: { pos: 4, of: 28, ahead: { merchant: "Diego Santos", gap: 112 }, behind: { merchant: "Priya Raman", gap: 64 } },
  },
  goods: GOODS,
  inventory: { wool: 14, cloth: 6, garments: 3, bread: 2, grain: 5 },
  facilities: [
    { id: "f1", kind: "loom", tier: 1, workers: 1, scrubber: false, name: "Loom", output: "cloth", output_per_day: 6, upkeep: 18 },
  ],
  open_orders: [
    { id: "o1", good_id: "garments", side: "sell", qty: 4, remaining: 3, price: 248, expires_day: 26 },
    { id: "o2", good_id: "cloth", side: "sell", qty: 6, remaining: 6, price: 96, expires_day: 26 },
  ],
  achievements: [
    { id: "first_sale", name: "First Sale", trophy: false },
    { id: "silver_tongue", name: "Silver Tongue", trophy: false },
  ],
  cosmetics: ["awning_striped", "cat"],
  loan: null,
  nudge: "Garments closed up 9 yesterday. Is your tag still the right one?",
  licenses: [],
  check_available: true,
  daily_bonus: null,
  effort_cap: 40,
  effort_per_day: 20,
  streaks: { login: 6, puzzle: 3, login_best: 9, puzzle_best: 5 },
  errands: { done: 1, of: 3, claimable: false, claimed: false, collectable: 1 },
  badges: {
    crier_unread: 2, puzzle_open: true, check_ready: true, haggle_open: false, open_stalls: 2, open_bids: 0,
    shop_empty: false, effort_brimming: true, loan: false, errands_collectable: 1, chest_ready: false, dawn_pending: false,
  },
  dawn: { day: 23, pending: false },
  cosmetics_equipped: ["awning_striped", "cat"],
  feed: [],
};

/** A full v2 /state for a mid-course merchant. Pass a deep partial to bend it. */
export function fixtureState(over?: Deep<GameState>): GameState {
  return merge({ ...BASE_STATE, feed: fixtureFeed }, over);
}

/** The same merchant as the frozen v1 API would describe her (no v2 fields). */
export function fixtureStateV1(): GameState {
  const s = fixtureState();
  const { variant, dev, secs_to_close, headline, conditions, ...world } = s.world;
  const { renown, rank, house, portrait, shop_name, net_worth, standing, ...player } = s.player;
  return { ...s, world, player, streaks: undefined, errands: undefined, badges: undefined, dawn: undefined, cosmetics_equipped: undefined, feed: undefined };
}

export const fixtureErrands: Errand[] = [
  { id: "sell3", title: "Sell 3 garments", detail: "At your shop or in the Market", done: true, progress: 3, goal: 3, reward: "+15 renown", place: "shop", collected: false },
  { id: "threads", title: "Solve today's Common Threads", done: false, reward: "+10 renown", place: "tavern" },
  { id: "call", title: "Call tomorrow's bread price", detail: "Pip is taking forecasts", done: false, reward: "+10 renown", place: "roost" },
];

export const fixtureFeed: FeedItem[] = [
  { id: 1, kind: "trade", who: "Diego Santos", portrait: "avatars/a03", text: "Diego bought 4 of your garments at 248", place: "market", good: "garments" },
  { id: 2, kind: "shop", who: "Priya Raman", portrait: "avatars/a11", text: "Priya dropped her bread tag to 138", place: "shop", good: "bread" },
  { id: 3, kind: "rank", who: "Jonah Whitfield", portrait: "avatars/a05", text: "Jonah made Trader", place: "guild" },
  { id: 4, kind: "fishing", who: "Old Tam", text: "Old Tam says the shoals are thinning past the point", place: "docks", good: "fish" },
  { id: 5, kind: "house", who: "House Heron", text: "House Heron took the lead in the Market Wars", place: "guild" },
  { id: 6, kind: "crier", text: "Grain up 3 on talk of a dry spell", place: "crier", good: "grain" },
];

export const fixtureStandings: Standing[] = [
  { merchant: "Aisha Bello", net_worth: 4120, pos: 1, portrait: "avatars/a02", shop_name: "Bello & Daughters" },
  { merchant: "Jonah Whitfield", net_worth: 3688, pos: 2, portrait: "avatars/a05" },
  { merchant: "Diego Santos", net_worth: 3252, pos: 3, portrait: "avatars/a03", shop_name: "Santos Fine Loaves" },
  { merchant: "Maya Okafor", net_worth: 3140, pos: 4, you: true, portrait: "avatars/a07", shop_name: "The Woolly Ledger" },
  { merchant: "Priya Raman", net_worth: 3076, pos: 5, portrait: "avatars/a11" },
  { merchant: "Tomas Lindqvist", net_worth: 2710, pos: 6, portrait: "avatars/a09" },
];

export const fixtureSignals: Signals = {
  loadedAt: Date.now(),
  crier: {
    latestDay: 24,
    posts: [
      { day: 24, kind: "festival", title: "The Lantern Festival opens tomorrow", body: "Visitors are already on the north road." },
      { day: 23, kind: "market_report", title: "Day 23 Market Close: garments climb, grain steadies", body: "Garments closed at 251." },
    ],
  },
  shop: { listings: 3, stocked: 3, soldYesterday: 5 },
  boards: { wealth: fixtureStandings },
  errands: { items: fixtureErrands, allDone: false, chest: { claimable: false, claimed: false } },
};

/** GET /worlds/{wid}/dawn exactly as services/dawn.report sends it. */
export const fixtureDawnRaw = {
  day: 23, week: 4, today: 24, latest: true, seen: false,
  till: {
    sales: [
      { good: "garments", qty: 2, price: 252, coins: 504 },
      { good: "cloth", qty: 3, price: 98, coins: 294 },
      { good: "bread", qty: 2, price: 141, coins: 282 },
    ],
    total: 1080, units: 7, walked: 3,
  },
  works: {
    produced: [{ facility: "loom", name: "Loom", good: "cloth", qty: 6, upkeep: 18 }],
    upkeep: 18,
    idle: [{ facility: "bakery", name: "Bakery", reason: "no_inputs", needs: "flour", detail: "Your Bakery sat idle with nothing to work on." }],
  },
  stalls: {
    sold: [
      { good: "garments", qty: 4, price: 248, to: "Diego Santos", coins: 992 },
      { good: "cloth", qty: 2, price: 96, to: "Widow Marsh", coins: 192 },
    ],
    more: 0, returned: [{ good: "cloth", qty: 4 }], refunded: 0, total: 1184, units: 6,
  },
  purchases: { bought: [{ good: "flour", qty: 6, price: 31, from: "Old Tam", coins: 186 }], more: 0, total: 186, units: 6 },
  movers: [
    { good: "garments", name: "Garments", close: 251, prev: 242, change: 9, change_pct: 3.7, held: 3, value_change: 27, traded: 41 },
    { good: "bread", name: "Bread", close: 139, prev: 147, change: -8, change_pct: -5.4, held: 2, value_change: -16, traded: 96 },
    { good: "grain", name: "Grain", close: 11, prev: 8, change: 3, change_pct: 37.5, held: 5, value_change: 15, traded: 210 },
  ],
  worth: { now: 3140, prev: 2874, delta: 266 },
  standing: { pos: 4, prev_pos: 6, of: 28, passed: ["Priya Raman", "Tomas Lindqvist"], passed_by: [] },
  house: { name: "House Heron", color: "#5E8CA3", pos: 1, prev_pos: 2, of: 4, net_worth: 20410, delta: 1320 },
  headline: {
    title: "The Lantern Festival opens tomorrow", kind: "festival", day: 23, art: "events/festival",
    body: "Visitors are already on the north road. Bakers and tailors, look lively: they arrive hungry and leave well dressed.",
  },
  achievements: [{ id: "silver_tongue", name: "Silver Tongue", trophy: false, renown: 20 }],
  renown: { earned: 45, total: 412, rank: { id: "shopkeeper", name: "Shopkeeper", index: 2 }, rank_up: null },
  streak: { count: 6, coins: 23 },
  forecast: {
    prompt: "Where does bread close today?", kicker: "Call it", unit: "coppers", good_name: "Bread",
    mine: { pick: "lo", pick_label: "Lower, under 140", confidence: 2, reason: "supply", reason_text: "New bakers mean more bread on the shelves." },
    outcome: { option: "lo", label: "Lower", actual: 139, base: 152, void: false },
    correct: true, reward: { coins: 20, renown: 12 },
    class_split: { n: 11, options: [
      { id: "hi", label: "Higher", n: 2, pct: 18, mine: false },
      { id: "same", label: "About the same", n: 3, pct: 27, mine: false },
      { id: "lo", label: "Lower", n: 6, pct: 55, mine: true },
    ] },
    explanation: "More bakers means more bread chasing the same hungry customers, so the price slides. You read it right.",
  },
  teaser: { title: "The Lantern Festival opens tomorrow", detail: "Bread and garments will be wanted", kind: "festival", in_days: 1 },
  errands: {
    day: 24, done: 0, of: 3,
    items: [
      { id: "sell3", kind: "sell", title: "Sell 3 garments", go: "shop", renown: 15, done: false },
      { id: "threads", kind: "puzzle", title: "Solve today's Common Threads", go: "tavern", renown: 10, done: false },
      { id: "call", kind: "forecast", title: "Call tomorrow's bread price", go: "roost", renown: 10, done: false },
    ],
  },
  effort: { now: 40, cap: 40, per_day: 20 },
};

/** The dawn report as the Dawn sequence consumes it. */
export const fixtureDawn: DawnReport = normalizeDawn(fixtureDawnRaw, 24)!;

/** A quiet first morning: nothing sold, nothing built. The sequence shrinks to what is true. */
export const fixtureDawnQuiet: DawnReport = normalizeDawn({
  day: 0, week: 1, today: 1, latest: true, seen: false,
  till: { sales: [], total: 0, units: 0, walked: null },
  works: { produced: [], upkeep: 0, idle: [] },
  stalls: { sold: [], more: 0, returned: [{ good: "wool", qty: 6 }], refunded: 0, total: 0, units: 0 },
  purchases: { bought: [], more: 0, total: 0, units: 0 },
  movers: [],
  worth: { now: 412, prev: 400, delta: 12 },
  standing: { pos: 17, prev_pos: 17, of: 28, passed: [], passed_by: [] },
  renown: { earned: 0, total: 0, rank: { id: "peddler", name: "Peddler", index: 0 } },
  errands: { day: 1, done: 0, of: 3, items: [
    { id: "a", title: "Sell something at the Market", go: "market", renown: 10, done: false },
    { id: "b", title: "Put a price tag on your shelf", go: "shop", renown: 10, done: false },
    { id: "c", title: "Say hello to Pip", go: "roost", renown: 5, done: false },
  ] },
  effort: { now: 40, cap: 40, per_day: 20 },
}, 1)!;

export const fixtureCrates: CrateResult = {
  crate: 1,
  reward: { kind: "coins", amount: 60, label: "60 coppers", picked: true, gained: 60 },
  crates: [
    { kind: "effort", amount: 8, label: "8 effort" },
    { kind: "coins", amount: 60, label: "60 coppers", picked: true, gained: 60 },
    { kind: "renown", amount: 25, label: "25 renown" },
  ],
  bonus_renown: 10, renown_gained: 10,
};

/** One event card per painting in /assets/events, with the repaint it brings. */
export const fixtureEvents: { art: string; title: string; body: string; means: string; variant: TownVariant | null }[] = [
  { art: "festival", variant: "festival", title: "The Lantern Festival opens",
    body: "Lanterns are up along Shop Row and the north road is thick with visitors.",
    means: "Visitors pour in hungry and free with their coppers. Food and finery sell fast while it lasts, then glut when they leave." },
  { art: "drought", variant: "drought", title: "The wells run low",
    body: "No rain for nine days. The fields behind the Workshop are cracked and pale.",
    means: "Grain is scarce, so everything made from it costs more to make. Sell dear, or stock up before the price climbs again." },
  { art: "decree", variant: null, title: "The Crown caps the price of bread",
    body: "By royal decree, no loaf may sell above 120 coppers until further notice.",
    means: "Expect queues and bare shelves at that price, and think about what you could sell instead." },
  { art: "auction", variant: null, title: "Three glowdye licences go under the hammer",
    body: "Sealed offers are due at the Auction Ring before the close.",
    means: "Work out what a licence would earn you before you name a number." },
  { art: "gray_skies", variant: "smog", title: "Gray skies over the workshops",
    body: "The dye works have been running day and night, and the washing is coming in gray.",
    means: "Dirty works cost everyone a little, and cleaning yours up costs you." },
  { art: "fishery_collapse", variant: "rain", title: "The nets come up empty",
    body: "The boats are back early. The shoals off the point are all but gone.",
    means: "Every cast now takes from what is left for the whole class." },
  { art: "market_wars", variant: "tournament", title: "The Market Wars begin",
    body: "Four Houses, one week, and a banner over the Guild Hall for the winners.",
    means: "Every trade you make this week counts for your House." },
  { art: "merchant", variant: null, title: "A caravan is leaving for the coast",
    body: "Mirela has two spare mules and an eye for a bargain.",
    means: "Buy low at one stop, sell high at the next, and mind your cargo space." },
  { art: "charter", variant: null, title: "The Guild grants new charters",
    body: "A compact between merchants is binding once it is sealed in wax.",
    means: "Read the terms before you sign anything." },
];

/** Every moment the director can stage, keyed for the Lab and the dev drawer. */
export const fixtureMoments: Record<string, Moment> = {
  dawn: { kind: "dawn", report: fixtureDawn, mode: "cards" },
  dawnPage: { kind: "dawn", report: fixtureDawn, mode: "page" },
  dawnQuiet: { kind: "dawn", report: fixtureDawnQuiet },
  chest: { kind: "chest", streak: 6, coins: 23, best: 9 },
  chestFirst: { kind: "chest", streak: 1, coins: 0 },
  crates: { kind: "crates", result: fixtureCrates, teaser: { title: "The Lantern Festival opens tomorrow", detail: "Bread and garments will be wanted." } },
  cratesShake: { kind: "crates", result: fixtureCrates, at: "shake" },
  cratesOpen: { kind: "crates", result: fixtureCrates, at: "open" },
  cratesReveal: { kind: "crates", result: fixtureCrates, at: "reveal" },
  cratesStamp: { kind: "crates", result: fixtureCrates, at: "stamp", teaser: { title: "The Lantern Festival opens tomorrow", detail: "Bread and garments will be wanted." } },
  achievement: { kind: "achievement", name: "Silver Tongue", blurb: "Talked a caravan trader down by a fifth." },
  trophy: { kind: "achievement", name: "Festival Champion", trophy: true, blurb: "Sold the most on festival day." },
  rankup: { kind: "rankup", from: "Shopkeeper", to: "Trader", index: 3, perks: [RANKS[3].perk] },
  welcome: {
    kind: "card", eyebrow: "Welcome to the Agora", art: "/assets/events/merchant.png",
    title: "Maya Okafor, wool specialist",
    body: "Your wagon rolls in loaded with wool. It is your specialty: you gather it three times as fast as anyone else. Sell some, set up shop, and see what the town will pay.",
    cta: "Into town",
  },
  ...Object.fromEntries(fixtureEvents.map((e) => [`event:${e.art}`, { kind: "event", ...e } as Moment])),
};

/** HUD states worth looking at side by side. */
export const fixtureHudStates: { label: string; state: GameState }[] = [
  { label: "Mid-course (v2 server)", state: fixtureState() },
  { label: "Day one, v1 server", state: merge(fixtureStateV1(), { player: { coins: 200, effort: 20, merchant: "Sam Carter" }, world: { week: 1, day: 0 }, nudge: null, check_available: false }) },
  { label: "Rich, effort brimming, long streak", state: fixtureState({ player: { coins: 248_913, effort: 40, renown: 3400, rank: { id: "magnate", name: "Magnate", index: 5, next: null, next_at: null, progress: 1 }, portrait: "avatars/a02", shop_name: "Bello & Daughters", merchant: "Aisha Bello" }, streaks: { login: 31 } }) },
  { label: "Broke, spent, streak cold, dev server", state: fixtureState({ player: { coins: 3, effort: 0, renown: 40, rank: { id: "peddler", name: "Peddler", index: 0, next: "Hawker", next_at: 100, progress: 0.4 }, portrait: null, shop_name: null, merchant: "Tomas Lindqvist" }, streaks: { login: 1 }, world: { dev: true }, nudge: null, check_available: false }) },
];
