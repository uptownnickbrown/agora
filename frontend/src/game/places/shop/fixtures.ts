/* Canned server payloads for the Lab, in the exact shapes of
   design/SHOP_API.md. They go through the same normalisers as live data
   (shop/api.ts), so a screen that renders these renders the real thing.
   Playable states come from shop/mock.ts instead. */
import { normFront, normReveal } from "./api";

const folk: [name: string, portrait: string, type: string][] = [
  ["Mrs. Plumley", "folk/tourist", "flush"], ["Master Aldous", "folk/merchant", "flush"], ["Big Osk", "folk/docker", "regular"],
  ["Wren", "folk/apprentice", "regular"], ["Finch", "folk/minstrel", "regular"], ["Dusty Col", "folk/miner", "regular"],
  ["Professor Inkwell", "folk/scholar", "regular"], ["Marta", "folk/farmer", "shopper"], ["Mother Brioche", "folk/baker", "shopper"],
  ["Bess Brine", "folk/fishwife", "shopper"], ["Nan Sorrel", "folk/herbalist", "thrifty"], ["Old Fennick", "folk/thrifty", "thrifty"],
  ["Father Quill", "folk/monk", "thrifty"], ["Little Pim", "folk/child", "thrifty"],
];
const breadBudgets = [236, 228, 221, 214, 206, 198, 190, 184, 176, 172, 148, 131, 118, 104];

/** A late-game rush: 150 on bread all the way through, when 172 was the sweet spot. The sums are exact: ten buyers took
    eleven loaves at 150 (1,650); the same eleven at 172 is 1,892. Garments had three customers, too few to claim a sweet spot. */
export const fixtureRevealRaw = {
  session_id: "fixture-rush", revenue: 2750, units: 15, walked: 5, stars: 3, best_streak: 7, tips: 34,
  renown: { gained: 21, total: 1541, rank: { id: "merchant", name: "Merchant" }, rank_up: null },
  reason: "bell",
  customers: [
    ...breadBudgets.map((budget, i) => ({
      i, name: folk[i][0], portrait: folk[i][1], type: folk[i][2], good_id: "bread", qty: i === 1 ? 2 : 1, budget,
      outcome: budget >= 150 ? "bought" : "walked", paid: budget >= 150 ? 150 * (i === 1 ? 2 : 1) : null,
    })),
    { i: 14, name: "Mirela", portrait: "npc/caravan_mirela", type: "caravan", good_id: "garments", qty: 3, budget: 292, outcome: "bought", paid: 825 },
    { i: 15, name: "Master Thrum", portrait: "folk/weaver", type: "regular", good_id: "garments", qty: 1, budget: 268, outcome: "walked", paid: null },
    { i: 16, name: "Lord Pettibone", portrait: "folk/nobleman", type: "flush", good_id: "garments", qty: 1, budget: 340, outcome: "bought", paid: 275 },
  ],
  curves: {
    bread: { budgets: breadBudgets, your_tag: 150, sweet_spot: { price: 172, revenue: 1892 }, sweet: { price: 172, revenue: 1892 }, your_revenue: 1650, market_pays: 141, market_asks: 158, stock_start: 20,
      // numbers round: the facts about THIS crowd, from the same dots (11 loaves at 172 = 1,892, over the 1,650 taken at 150)
      steady: { price: 172, revenue: 1892, beats_you: true }, tomorrow_line: "Tomorrow's tag will take this crowd into account." },
    // three customers is too few to claim a sweet spot (the server's rule: five or more who wanted the good, four or more units out)
    garments: { budgets: [340, 292, 268], your_tag: 275, sweet_spot: { price: 268, revenue: 1340 }, sweet: null, sweet_reason: "too_few", your_revenue: 1100, market_pays: 248, market_asks: 266, stock_start: 6 },
  },
  question: {
    id: "rq:revenue_test:fixture", lo_id: "ch5-total-revenue", shape: "revenue_test",
    prompt: "At 150, ten people bought eleven loaves and you took 1,650. All ten would have paid 172. What would a tag of 172 have taken?",
    choices: ["Less: a dearer tag always means less in the till.", "About the same, since price and buyers cancel out.", "More: the same 11 loaves at 172 is 1,892.", "Nobody can say without opening again."],
    context: { good_id: "bread", tag: 150, sweet: 172 },
  },
  answered: null,
};
export const fixtureReveal = () => normReveal(fixtureRevealRaw);

/** A lived-in shop payload, as GET /shop/front sends it. */
export const fixtureFrontRaw = {
  owner: { name: "Maya Okafor", shop_name: "The Woolly Ledger", portrait: "avatars/a07", rank: { id: "merchant", name: "Merchant" }, renown: 1541 },
  front: "front_grand", equipped: ["awning_gold", "sign_gilt", "cat", "lantern", "window_box", "bunting"], slots: { open: 8, used: 6 },
  perks: { walk_ins: 3, patience: 3, duration: 10, tip_pct: 0, streak_start: 2, overnight_pct: 0, charm: 0, flush: 1, stretch_pct: 3, regulars: 0, caravan: 0, forecast: false },
  shelves: [
    { good_id: "bread", name: "Bread", price: 155, qty: 18, sold_total: 240, going: 150, market_pays: 141, market_asks: 158, rivals: [{ name: "Santos Fine Loaves", portrait: "avatars/a04", price: 140 }], yesterday: { sold: 6, walked: 3, price: 160 } },
    { good_id: "garments", name: "Garments", price: 275, qty: 9, sold_total: 88, going: 262, market_pays: 248, market_asks: 266, rivals: [], yesterday: { sold: 2, walked: 0, price: 270 } },
  ],
  stockable: [{ good_id: "bread", name: "Bread", held: 8, going: 150, market_pays: 141, market_asks: 158 }, { good_id: "cloth", name: "Cloth", held: 10, going: 118, market_pays: 110, market_asks: 125 }],
  rush: { available: true, reason: null, used_today: 0, limit: 2, open_session_id: null, last: null },
  history: { bread: [{ day: 21, price: 150, sold: 9, walked: 3 }, { day: 22, price: 165, sold: 6, walked: 6 }, { day: 23, price: 160, sold: 6, walked: 3 }] },
  forecast: [],
};
export const fixtureFront = () => normFront(fixtureFrontRaw);
