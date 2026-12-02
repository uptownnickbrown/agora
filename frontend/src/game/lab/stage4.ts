/* Stage 4 fixtures for the Lab: the dawn with rent, a rush already banked, the Market Wars race, the lighthouse
   fund and yesterday's carts; the chest and crates with bell tokens; rank-ups that say what they open; and the hub's
   finale reads. Shapes are the server's own (services/dawn.report, tournament.view, project.view, ring.front),
   pushed through the same adapters the live game uses. */
import { fixtureCrates, fixtureDawnRaw, fixtureState } from "../fixtures";
import { normalizeDawn, RANKS, warsFrom, projectFrom } from "../model";
import { artForKind, meansFor } from "../moments/events";
import type { DawnReport, GameState, Moment, ProjectView, WarsView } from "../types";

const HOUSES = {
  heron: { id: "h1", key: "heron", name: "House Heron", short: "Heron", color: "#5E8CA3" },
  lantern: { id: "h2", key: "lantern", name: "House Lantern", short: "Lantern", color: "#D9A93F" },
  quill: { id: "h3", key: "quill", name: "House Quill", short: "Quill", color: "#C9B98F" },
  bellows: { id: "h4", key: "bellows", name: "House Bellows", short: "Bellows", color: "#C4633E" },
};

const TOURNAMENT_DAY = {
  day: 44, index: 2, of: 4, opening: false, final: false,
  objective: { key: "stars", title: "Ring the Bells", blurb: "Open the shutters. Every rush star earned on the Row today counts for your house.", source: "stars", unit: "stars", where: "shop", met: true, bonus: 280 },
  house: { ...HOUSES.heron, pos: 2, of: 4, day_score: 512, score: 941, behind: 64 },
  leader: { ...HOUSES.lantern, score: 1005 },
  race: [
    { house: HOUSES.lantern, pos: 1, score: 1005, day_score: 470, you: false },
    { house: HOUSES.heron, pos: 2, score: 941, day_score: 512, you: true },
    { house: HOUSES.bellows, pos: 3, score: 802, day_score: 390, you: false },
    { house: HOUSES.quill, pos: 4, score: 655, day_score: 301, you: false },
  ],
  me: { points: 96, counts: true, sources: [
    { key: "stars", label: "Rush stars", unit: "stars", units: 6, cap: 15, points: 36, where: "shop" },
    { key: "errands", label: "Errands done", unit: "errands", units: 3, cap: 3, points: 30, where: "guild" },
    { key: "renown", label: "Renown earned", unit: "renown", units: 30, cap: 120, points: 30, where: "guild" },
  ] },
  next: { key: "steward", title: "Mind the Harbour", blurb: "Put fish back at the Docks. The house that looks after the water earns the day's bonus.", source: "steward", unit: "fish", where: "docks" },
  champion: null, honours: [], won: false,
};

const TOURNAMENT_FINAL = {
  ...TOURNAMENT_DAY, day: 46, index: 4, final: true, next: null,
  objective: { ...TOURNAMENT_DAY.objective, title: "Make a Name", met: false },
  house: { ...HOUSES.heron, pos: 1, of: 4, day_score: 655, score: 2290, behind: 0 },
  race: [
    { house: HOUSES.heron, pos: 1, score: 2290, day_score: 655, you: true },
    { house: HOUSES.lantern, pos: 2, score: 2214, day_score: 520, you: false },
    { house: HOUSES.bellows, pos: 3, score: 1870, day_score: 488, you: false },
    { house: HOUSES.quill, pos: 4, score: 1502, day_score: 402, you: false },
  ],
  champion: { ...HOUSES.heron, score: 2290 }, won: true, banner: "banner_wars", title: "Champion of the Market Wars",
  honours: [
    { key: "best_rush", label: "Best rush", title: "Bell of the Wars", unit: "stars", value: 31, merchant: "Maya Okafor", portrait: "avatars/a07", you: true },
    { key: "best_forecaster", label: "Best forecaster", title: "Oracle of the Wars", unit: "calls right", value: 4, merchant: "Diego Santos", portrait: "avatars/a03" },
    { key: "best_steward", label: "Best steward", title: "Keeper of the Harbour", unit: "fish put back", value: 19, merchant: "Priya Raman", portrait: "avatars/a11" },
  ],
};

const PROJECT_DAY = {
  key: "lighthouse", name: "The Lighthouse", news: null, target: 5600, raised: 3610, pct: 64, deadline_day: 41, days_left: 3,
  day: { coins: 820, givers: 5, mine: 150 }, given: 300, refund: 0, lit: false, effort_bonus: 0, effects: [], patron: false, founder: false,
};

/** GET /dawn on the morning after a Market Wars day in week seven, everything on. */
export const dawnRaw4 = {
  ...fixtureDawnRaw, day: 44, week: 7, today: 45,
  till: {
    sales: [{ good: "garments", qty: 2, price: 252, coins: 504 }, { good: "bread", qty: 3, price: 141, coins: 423 }],
    total: 927, units: 5, walked: 2,
    rush: { total: 1240, units: 9, tips: 86 },
    rent: { coins: 35, due: 35, front: "front_fine", front_name: "Fine Front", short: 0 },
  },
  tournament: TOURNAMENT_DAY,
  project: PROJECT_DAY,
  ring: { carts: [
    { kind: "buy", good: "fish", good_name: "Fish", host: { name: "Old Tam", portrait: "npc/caravan_tam" }, units: 8, unsold: 3, verdict: "judged", stars: 2,
      mine_qty: 3, mine_coins: 141, rang: true,
      takers: [{ name: "Maya Okafor", kind: "player", price: 47, qty: 3, mine: true }, { name: "Bess Brine", kind: "townsfolk", price: 45, qty: 2, mine: false }] },
    { kind: "sell", good: "bread", good_name: "Bread", host: { name: "Mirela", portrait: "npc/caravan_mirela" }, units: 4, unsold: 0, verdict: "steel", stars: 3,
      mine_qty: 4, mine_coins: 620, rang: false, who: { name: "Diego Santos", kind: "player", portrait: "avatars/a03" },
      takers: [{ name: "Diego Santos", kind: "player", price: 155, qty: 4, mine: false }] },
  ] },
  bell_tokens: { granted: [{ reason: "streak", granted: 1 }], held: 2, cap: 3 },
};

/** The last morning of the Wars: the final tally, your house on top. */
export const dawnRawFinal = {
  ...dawnRaw4, day: 46, today: 47, tournament: TOURNAMENT_FINAL,
  project: { ...PROJECT_DAY, news: "lit", raised: 5600, pct: 100, days_left: 0, lit: true, effort_bonus: 3,
             day: { coins: 0, givers: 0, mine: 0 }, given: 450, patron: true,
             effects: [{ key: "harbour", value: 25, text: "The harbour holds 25% more fish." }, { key: "effort", value: 3, text: "Every merchant wakes with 3 more effort each dawn." }] },
  bell_tokens: null, ring: null,
};

/** The morning the Wars open, and the fund just announced. */
export const dawnRawOpening = {
  ...dawnRaw4, day: 42, today: 43,
  tournament: { day: 42, index: 0, of: 4, opening: true, final: false, objective: { key: "errands", title: "The Town's Business", blurb: "The Guild has errands for everyone. Tick them off together.", source: "errands", unit: "errands", where: "guild" },
                house: null, leader: null, race: [], me: null, champion: null, honours: [], won: false },
  project: { ...PROJECT_DAY, news: "announced", raised: 0, pct: 0, days_left: 7, day: { coins: 0, givers: 0, mine: 0 }, given: 0,
             effects: [{ key: "harbour", value: 25, text: "The harbour holds 25% more fish." }, { key: "effort", value: 3, text: "Every merchant wakes with 3 more effort each dawn." }, { key: "walk_ins", value: 2, text: "2 more walk-ins in every shop's rush." }] },
  ring: null,
};

export const dawn4: DawnReport = normalizeDawn(dawnRaw4, 45)!;
export const dawnFinal: DawnReport = normalizeDawn(dawnRawFinal, 47)!;
export const dawnOpening: DawnReport = normalizeDawn(dawnRawOpening, 43)!;

/** GET /tournament, mid-Wars. */
export const warsActive: WarsView = {
  status: "active", title: "The Market Wars", day: 3, of: 4, starts: null,
  objective: { key: "steward", title: "Mind the Harbour", blurb: "Put fish back at the Docks. The house that looks after the water earns the day's bonus.", unit: "fish", where: "docks", target: 3, progress: 1, met: false, bonus: 280 },
  race: TOURNAMENT_DAY.race.map((r) => ({ ...r, behind: 1005 - r.score })),
  me: { points: 214, today: { points: 12 } },
  rules: { lines: ["Everything you do on the four days scores for your house."] },
  final: null,
};
export const warsSoon: WarsView = { status: "idle", title: "The Market Wars", day: null, of: null, starts: { day: 43, in_days: 2 }, objective: null, race: [], me: null, final: null };
export const warsOver: WarsView = { ...warsActive, status: "over", day: 4, objective: null, race: TOURNAMENT_FINAL.race, final: { champion: { ...HOUSES.heron, score: 2290 }, won: true, title: "Champion of the Market Wars" } };

const GIVERS = [
  { merchant: "Priya Raman", portrait: "avatars/a11", coins: 900 },
  { merchant: "Diego Santos", portrait: "avatars/a03", coins: 650 },
  { merchant: "Maya Okafor", portrait: "avatars/a07", coins: 300, you: true },
  { merchant: "Tomas Lindqvist", portrait: "avatars/a05", coins: 260 },
  { merchant: "Aisha Bello", portrait: "avatars/a02", coins: 200 },
  { merchant: "Sam Carter", portrait: null, coins: 120 },
];

/** GET /project, the fund open at 64%. */
export const projectOpen: ProjectView = {
  exists: true, key: "lighthouse", name: "The Lighthouse", state: "open",
  blurb: "A lamp on the point would bring more ships into harbour and light the lanes after dusk. The Guild will build it if the town puts up the coppers. Anyone may give, nobody has to, and the light will shine on every shop alike.",
  refund_rule: "If the fund falls short at the deadline, every copper goes home.",
  target: 5600, raised: 3610, pct: 64, remaining: 1990, deadline_day: 41, days_left: 3, light_day: null,
  effects: [{ key: "harbour", value: 25, text: "The harbour holds 25% more fish." }, { key: "effort", value: 3, text: "Every merchant wakes with 3 more effort each dawn." }, { key: "walk_ins", value: 2, text: "2 more walk-ins in every shop's rush." }],
  merchants: 28, fair_share: 200, givers: GIVERS, givers_count: 14, silent: 14,
  me: { given: 300, can_give: true, min: 10, max: 1990, fair_share_met: true },
};
/** The Guild's match day: the last day of the fund, every gift doubled, 380 to go. */
export const projectMatch: ProjectView = { ...projectOpen, raised: 4420, pct: 92, target: 4800, remaining: 380, deadline_day: 40, days_left: 1,
  match: { on: true, active: true, pct: 100, from_day: 40, to_day: 40, matched: 0, cap: 1200, cap_left: 1200 } };
export const projectFunded: ProjectView = { ...projectOpen, state: "funded", raised: 5600, pct: 100, remaining: 0, light_day: 42, me: { ...projectOpen.me, can_give: false, min: 0, max: 0 } };
export const projectLit: ProjectView = { ...projectFunded, state: "lit" };
export const projectNew: ProjectView = { ...projectOpen, raised: 0, pct: 0, remaining: 5600, givers: [], givers_count: 0, silent: 28, days_left: 7, me: { given: 0, can_give: true, min: 10, max: 1284 } };

/** The merchant in week seven with the Ring open and bells left. */
export function state4(over?: Parameters<typeof fixtureState>[0]): GameState {
  return fixtureState({ world: { week: 7, day: 45, state: "tournament", variant: "tournament" }, badges: { ring: 2, ring_cart_open: false }, ...(over as any) });
}

/* ── round 2: the final bell and the lit lamp as their own scenes; marked crates; Crier Extras by kind ── */
const SIX = {
  lantern: { id: "s1", key: "lantern", name: "House Lantern", short: "Lantern", color: "#D9A93F" },
  ledger: { id: "s2", key: "ledger", name: "House Ledger", short: "Ledger", color: "#8A6A48" },
  bellows: { id: "s3", key: "bellows", name: "House Bellows", short: "Bellows", color: "#C4633E" },
  quill: { id: "s4", key: "quill", name: "House Quill", short: "Quill", color: "#B5485D" },
  compass: { id: "s5", key: "compass", name: "House Compass", short: "Compass", color: "#7A9460" },
  anchor: { id: "s6", key: "anchor", name: "House Anchor", short: "Anchor", color: "#4F7F9B" },
};
/** A last day with a comeback: Lantern wakes second, 31 behind Ledger, and takes it. */
const SIX_RACE = [
  { house: SIX.lantern, pos: 1, score: 773, day_score: 258, days: [127, 205, 183, 258] },
  { house: SIX.ledger, pos: 2, score: 675, day_score: 129, days: [146, 250, 150, 129] },
  { house: SIX.bellows, pos: 3, score: 498, day_score: 231, days: [73, 157, 37, 231] },
  { house: SIX.quill, pos: 4, score: 420, day_score: 129, days: [13, 113, 165, 129] },
  { house: SIX.compass, pos: 5, score: 340, day_score: 4, days: [4, 171, 161, 4] },
  { house: SIX.anchor, pos: 6, score: 249, day_score: 199, days: [30, 0, 20, 199] },
];
const SIX_HONOURS = [
  { key: "best_rush", label: "Best rush", title: "Bell of the Wars", unit: "stars", value: 7, merchant: "Diego R.", portrait: "avatars/a13" },
  { key: "best_forecaster", label: "Best forecaster", title: "Oracle of the Wars", unit: "calls right", value: 2, merchant: "Priya N.", portrait: "avatars/a05" },
  { key: "best_steward", label: "Best steward", title: "Keeper of the Harbour", unit: "fish put back", value: 3, merchant: "Maya O.", portrait: "avatars/a07", you: true },
];
function finalBell(mine: keyof typeof SIX, points: number, mates: { merchant: string; points: number; you?: boolean; portrait?: string }[]): Moment {
  const won = mine === "lantern";
  const race = SIX_RACE.map((r) => ({ ...r, you: r.house.key === mine }));
  const block = { day: 47, index: 4, of: 4, opening: false, final: true, objective: null, house: { ...SIX[mine], ...race.find((r) => r.you) }, leader: { ...SIX.lantern, score: 773 },
                  race, me: { points, sources: [] }, next: null, champion: { ...SIX.lantern, score: 773 }, champions: [{ ...SIX.lantern, score: 773 }], won, title: "Champion of the Market Wars", honours: SIX_HONOURS };
  const view = { status: "over", title: "The Market Wars", day: 4, of: 4, race: race.map((r) => ({ ...r, behind: 773 - r.score })), me: { points }, house: mates,
                 final: { champion: { ...SIX.lantern, score: 773 }, won, title: "Champion of the Market Wars" } } as unknown as WarsView;
  return { kind: "finalbell", wars: warsFrom(block), view, day: 47 };
}
const LIT_PROJECT = projectFrom({ key: "lighthouse", name: "The Lighthouse", news: "lit", target: 4800, raised: 4800, pct: 100, days_left: 0, day: { coins: 0, givers: 0, mine: 0 }, given: 0, refund: 0, lit: true, effort_bonus: 3,
  effects: [{ text: "The harbour holds 25% more fish." }, { text: "Every merchant wakes with 3 more effort each dawn." }, { text: "2 more walk-ins in every shop's rush." }] });
const LIT_GIVERS = [
  { name: "Grace C.", portrait: "avatars/a08", coins: 1770 }, { name: "Priya N.", portrait: "avatars/a05", coins: 1460 }, { name: "Amara O.", portrait: "avatars/a11", coins: 400 },
  { name: "Ethan L.", portrait: "avatars/a03", coins: 400 }, { name: "Maya O.", portrait: "avatars/a07", coins: 400 }, { name: "Jordan P.", portrait: "avatars/a09", coins: 370 },
];
const TAX_COND = { kind: "tax", goods: ["garments"], per_unit: 23, title: "A levy of 23 coppers on every garments sold" };
const BOOM_COND = { kind: "boom", goods: ["tools", "garments"], since_day: 26, until_day: 27, title: "A trade caravan arrives, hungry for wares!" };

export const stage4Moments: Record<string, Moment> = {
  finalBellWon: finalBell("lantern", 334, [{ merchant: "Maya O.", points: 334, you: true, portrait: "avatars/a07" }, { merchant: "Grace C.", points: 279, portrait: "avatars/a08" }]),
  finalBellLost: finalBell("quill", 123, [{ merchant: "Maya O.", points: 123, you: true, portrait: "avatars/a07" }, { merchant: "Sam K.", points: 57, portrait: "avatars/a01" }]),
  lampLit: { kind: "lighthouse", project: LIT_PROJECT, givers: LIT_GIVERS.map((g) => ({ ...g, you: g.name === "Maya O." })), silent: 6, merchants: 12 },
  lampLitFree: { kind: "lighthouse", project: LIT_PROJECT, givers: LIT_GIVERS.filter((g) => g.name !== "Maya O."), silent: 7, merchants: 12 },
  cratesMarked: { kind: "crates", offer: [{ kind: "coins" }, { kind: "effort" }, { kind: "renown" }],
                  result: { crate: 0, reward: { kind: "coins", amount: 420, label: "420 coppers", picked: true, gained: 420 }, bonus_renown: 5, renown_gained: 5,
                            crates: [{ kind: "coins", amount: 420, label: "420 coppers" }, { kind: "effort", amount: 8, label: "8 effort" }, { kind: "renown", amount: 25, label: "25 renown" }] } },
  cratesStock: { kind: "crates", offer: [{ kind: "stock", good: "bread" }, { kind: "coins" }, { kind: "bell_token" }],
                 result: { crate: 0, reward: { kind: "stock", good: "bread", amount: 3, label: "3 loaves of bread", picked: true, gained: 3 }, bonus_renown: 5, renown_gained: 5,
                           crates: [{ kind: "stock", good: "bread", amount: 3, label: "3 loaves of bread" }, { kind: "coins", amount: 380, label: "380 coppers" }, { kind: "bell_token", amount: 1, label: "a bell token" }] } },
  eventTax: { kind: "event", event: "tax", title: "A levy of 23 coppers on every sale of garments", body: "The Crown thanks you.", art: artForKind("tax"),
              means: meansFor("tax", TAX_COND, fixtureState({ inventory: { garments: 4 } } as any)) },
  eventBoom: { kind: "event", event: "boom", title: "A trade caravan arrives, hungry for wares!", art: artForKind("boom", "A trade caravan arrives"),
               means: meansFor("boom", BOOM_COND, fixtureState({ world: { day: 26 }, inventory: { tools: 3 } } as any)) },
  dawn4: { kind: "dawn", report: dawn4, mode: "cards" },
  dawn4Page: { kind: "dawn", report: dawn4, mode: "page" },
  dawnFinal: { kind: "dawn", report: dawnFinal, mode: "cards" },
  dawnFinalPage: { kind: "dawn", report: dawnFinal, mode: "page" },
  dawnOpening: { kind: "dawn", report: dawnOpening, mode: "page" },
  chestToken: { kind: "chest", streak: 7, coins: 80, week: 4, token: { granted: 1, tokens: 2, cap: 3, capped: false } },
  chestFull: { kind: "chest", streak: 14, coins: 80, week: 4, token: { granted: 0, tokens: 3, cap: 3, capped: true } },
  cratesToken: { kind: "crates", result: { ...fixtureCrates, bell_token: { granted: 1, tokens: 1, cap: 3, capped: false } } },
  cratesStillOpen: { kind: "crates", at: "stamp", result: fixtureCrates, open: [
    { id: "rush", text: "One rush left at your shop", place: "shop", icon: "/assets/ui/bell.png" },
    { id: "call", text: "Pip's call on grain is not sealed yet", place: "roost", params: { view: "call" }, icon: "/assets/ui/feather_2.png" },
    { id: "effort", text: "20 effort still to spend", place: "workshop", icon: "/assets/ui/effort_token.png" },
  ] },
  cratesTokenStamp: { kind: "crates", at: "stamp", result: { ...fixtureCrates, bell_token: { granted: 1, tokens: 1, cap: 3, capped: false } } },
  rankupTrader: { kind: "rankup", from: "Shopkeeper", to: "Trader", index: 3, perks: RANKS[3].opens, token: true },
  rankupHawker: { kind: "rankup", from: "Peddler", to: "Hawker", index: 1, perks: RANKS[1].opens, token: true },
  prestige: { kind: "rankup", from: "Magnate", to: "Magnate of the Row", index: 5, prestige: { stars: 1, title: "Magnate of the Row" }, token: true,
              perks: ["The Trophy Shelf for your shop, earned and never sold", "The next star in 600 renown"] },
};
