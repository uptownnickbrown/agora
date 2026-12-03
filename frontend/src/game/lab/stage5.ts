/* Stage 5 fixtures for the Lab: the phone's morning in three beats, the lease on the till, a new week, the last day
   of the Wars, a fund that filled after the close, the Patrons' Wall, the Caravan's grand order, the week's prize
   cart, and the errand chest as a choice. Shapes are the server's own (design/STAGE5_API.md), pushed through the
   same adapters the live game uses. */
import { fixtureDawnRaw } from "../fixtures";
import { normalizeDawn } from "../model";
import type { DawnReport, Moment, PatronBrief } from "../types";
import { dawnRaw4 } from "./stage4";

const LEASE = { coins: 266, due: 266, front: "front_grand", front_name: "Grand Front", short: 0, fixed: 80, share_pct: 8, takings: 2329, share: 186, line: "Rent: 80 + 8% of 2,329 = 266" };

/** An ordinary week-four morning on a stage-5 server: the lease, the levy on shop sales, a plaque hung yesterday,
    a grand order waiting, the prize cart announced, and one price of record on the movers. */
export const dawnRaw5 = {
  ...fixtureDawnRaw, day: 25, week: 4, today: 26,
  till: {
    sales: [{ good: "garments", qty: 2, price: 252, coins: 504 }, { good: "bread", qty: 3, price: 141, coins: 423 }],
    total: 927, units: 5, walked: 3, turned_away: 0,
    rush: { total: 2329, units: 17, tips: 112 },
    // the landlord's share is on the whole day's takings, the counter and the shelves together: one takings figure
    rent: { ...LEASE, coins: 340, due: 340, takings: 3256, share: 260, line: "Rent: 80 + 8% of 3,256 = 340" }, levy: { coins: 46 },
  },
  movers: [
    { good: "garments", name: "Garments", close: 178, prev: 184, day_price: 169, day_price_yesterday: 184, held: 6, value_change: -90, traded: true },
    { good: "cloth", name: "Cloth", close: 66, prev: 84, day_price: 76, day_price_yesterday: 76, held: 0, value_change: 0, traded: true },
    { good: "bread", name: "Bread", close: 141, prev: 128, day_price: 139, day_price_yesterday: 127, held: 4, value_change: 48, traded: true },
  ],
  patrons: {
    news: [
      { kind: "endowed", tier: "bench", fixture: "The Rosy Loaf Bench", shop_name: "The Rosy Loaf", mine: true, line: "The Rosy Loaf endowed a bench." },
      { kind: "endowed", tier: "well", fixture: "The Golden Fleece Well", shop_name: "The Golden Fleece", mine: false, line: "The Golden Fleece endowed a well." },
    ],
    first_patron: { name: "Ada of the Loom", shop_name: "The Golden Fleece", total: 8700 },
  },
  caravan_order: {
    id: "go1", status: "offered", week: 4, visitor: { id: "caravan:mirela", name: "Mirela", portrait: "npc/caravan_mirela" },
    good_id: "garments", name: "Garments", qty: 20, unit: 221, total: 4420, market_unit: 172, premium_pct: 28,
    offered_day: 26, deadline_day: 27, days_left: 1, closes: "tomorrow's close", held: 6, can_deliver: false,
    line: "Mirela wants 20 garments by tomorrow's close, at 221 each: 4,420 coppers for the lot.",
  },
  prize: { week: 4, status: "open", opens_day: 24, closes_day: 28, kind: "piece", piece: { id: "olive_tree", name: "Olive Tree", grade: 1, grade_name: "Fine", icon: null, layer: "olive_tree" },
           worth: 3000, open_price: 3600, line: "This week's prize cart: a Fine Olive Tree. The price falls until somebody takes it.", mine: null },
  bell_tokens: { granted: [{ reason: "chest", granted: 0, converted: { kind: "effort", amount: 5, line: "Your rope is full, so the token became 5 effort." } }], held: 3, cap: 3 },
};

/** The title moved to the reader overnight. */
export const dawnRawFirstPatron = {
  ...dawnRaw5, caravan_order: null, prize: null, bell_tokens: null,
  patrons: {
    news: [
      { kind: "endowed", tier: "well", fixture: "The Rosy Loaf Well", shop_name: "The Rosy Loaf", mine: true, line: "The Rosy Loaf endowed a well." },
      { kind: "title", line: "The Rosy Loaf is First Patron of Agora.", mine: true },
    ],
    first_patron: { name: "Maya Okafor", shop_name: "The Rosy Loaf", total: 8700 },
  },
};

/** The morning after a consignment-crate rush: Brother Alms's wholesale share is its own line, the takings figure is
    net of it (the same base the landlord worked the share on), and worth rose while the purse fell. */
export const dawnRawConsign = {
  ...dawnRaw5, caravan_order: null, prize: null, bell_tokens: null, patrons: null, movers: [],
  // The server's own shape (dawn._till): the crate's wholesale rides on the rush as `supplier`, and `takings` is the one
  // figure the landlord bills on (the rush kept plus the overnight shelf). 5,143 + 120 tips - 1,712 + 650 - 198 = 4,003.
  till: {
    sales: [{ good: "bread", qty: 2, price: 325, coins: 650 }], total: 650, takings: 4081, units: 2, walked: 19, turned_away: 1,
    rush: { total: 5143, units: 22, tips: 120, supplier: 1712, supplier_name: "Brother Alms", kept: 3431 },
    rent: { ...LEASE, coins: 198, due: 198, front: "front_fine", front_name: "Fine Front", fixed: 35, share_pct: 4, takings: 4081, share: 163, line: "Rent: 35 + 4% of 4,081 = 198" },
    levy: null,
  },
  works: null,
  worth: { now: 19138, prev: 14641, delta: 4497 },
  // Two classmates passed in the night; the leader is named once, with the gap as the close left it.
  standing: { pos: 2, prev_pos: 4, of: 12, passed: ["Ethan L.", "Jordan P."], passed_by: [],
              ahead: { merchant: "Maya T.", shop_name: "Maya's", portrait: null, net_worth: 30910, gap: 11772 },
              behind: { merchant: "Ethan L.", shop_name: "Ethan's", portrait: null, net_worth: 18890, gap: 248 } },
};

/** The same night as the server's ledger (numbers round): every line once, printed as sent. */
export const dawnRawLedger = {
  ...dawnRawConsign,
  till: { ...dawnRawConsign.till,
    ledger: { net: 4003, lines: [
      { key: "rush", label: "Yesterday's rush at the counter", coins: 5143, note: "22 sold over the counter at the prices you asked." },
      { key: "tips", label: "Tips at the counter", coins: 120, note: "On top of the prices." },
      { key: "supplier", label: "Brother Alms's share of the crate", coins: -1712, note: "Wholesale for the candles that sold on consignment." },
      { key: "overnight", label: "The shelves sold while you slept", coins: 650 },
      { key: "rent", label: "Rent for the Fine Front", coins: -198, note: "35 + 4% of the 4,081 your shop took" },
    ] } },
};

/** The first morning of week five. */
export const dawnRawWeek = { ...fixtureDawnRaw, day: 27, week: 5, today: 28, patrons: null,
  till: { ...dawnRaw5.till, rent: { ...LEASE, coins: 165, due: 165, front: "front_fine", front_name: "Fine Front", fixed: 35, share_pct: 4, takings: 3256, share: 130, line: "Rent: 35 + 4% of 3,256 = 165" }, levy: null } };

/** The morning of the last day of the Wars: yesterday was day three of four. */
export const dawnRawFinalDay = {
  ...dawnRaw4, day: 45, today: 46, project: null, ring: null,
  tournament: { ...(dawnRaw4 as any).tournament, day: 45, index: 3, objective: { ...(dawnRaw4 as any).tournament.objective, title: "Mind the Harbour", where: "docks", met: false, bonus: 0 },
                next: { key: "stars", title: "Ring the Bells", blurb: "Open the shutters. Every rush star earned on the Row today counts for your house.", source: "stars", unit: "stars", where: "shop" } },
  effort: { now: 40, cap: 40, per_day: 20 },
};

/** Deadline day, read late: the close left the fund 470 short, and the class has filled it since. */
export const dawnRawFundFull = {
  ...fixtureDawnRaw, day: 39, week: 6, today: 40, patrons: null,
  project: { key: "lighthouse", name: "The Lighthouse", news: null, target: 4800, raised: 4330, pct: 90, deadline_day: 40, days_left: 1,
             day: { coins: 490, givers: 2, matched: 0, mine: 0 }, given: 0, refund: 0, lit: false, effort_bonus: 0, effects: [], patron: false, founder: false },
  edition: { day: 39, headline: "Last call for the lighthouse fund", lede: "The fund stands at 4330 of 4800 coppers, just 470 short, and closes at tomorrow's bell.", art: null, good: null, items: 5 },
  call: { prompt: "The lighthouse fund stands at 4330 of the 4800 it needs, with one day left. Will the class fill it by the bell?", kicker: "The fund", good: null, called: false },
  teaser: { title: "The lighthouse will be lit in 2 days", detail: "The fund is full" },
};

const made = (raw: any, today: number, patch?: (r: DawnReport) => void): DawnReport => { const r = normalizeDawn(raw, today)!; patch?.(r); return r; };

export const dawn5 = made(dawnRaw5, 26);
export const dawnFirstPatron = made(dawnRawFirstPatron, 26);
export const dawnWeek = made(dawnRawWeek, 28);
export const dawnConsign = made(dawnRawConsign, 26);
export const dawnLedger = made(dawnRawLedger, 26);
export const dawnFinalDay = made(dawnRawFinalDay, 46);
export const dawnFundFull = made(dawnRawFundFull, 40, (r) => { r.projectNow = { state: "funded", raised: 4800, target: 4800, sinceCoins: 470, sinceMatched: 235, lightDay: 42, inDays: 2 }; });

/** The same morning read on time: 470 short with a day to go, so the fund is the day's first move. */
export const dawnFundShort = made({ ...dawnRawFundFull, teaser: null }, 40);

/** `player.patron` for the profile and the town card. */
export const patronBrief: PatronBrief = { total: 3700, plaques: 2, first_patron: false, best: { tier: "bench", fixture: "The Rosy Loaf Bench" } };
export const patronFirst: PatronBrief = { total: 8700, plaques: 3, first_patron: true, best: { tier: "well", fixture: "The Rosy Loaf Well" } };

const OFFER5 = [
  { kind: "coins", label: "A purse of coppers", icon: "ui/icon_coin" },
  { kind: "stock", label: "A crate of bread", icon: "goods/bread", good: "bread" },
  { kind: "renown", label: "A good word in the Guild", icon: "ui/icon_renown" },
];

export const stage5Moments: Record<string, Moment> = {
  dawn5: { kind: "dawn", report: dawn5, mode: "page" },
  dawn5FirstPatron: { kind: "dawn", report: dawnFirstPatron, mode: "page" },
  dawn5Week: { kind: "dawn", report: dawnWeek, mode: "page" },
  dawn5Consign: { kind: "dawn", report: dawnConsign, mode: "page" },
  dawn5Ledger: { kind: "dawn", report: dawnLedger, mode: "page" },
  dawn5FinalDay: { kind: "dawn", report: dawnFinalDay, mode: "page" },
  dawn5FundFull: { kind: "dawn", report: dawnFundFull, mode: "page" },
  dawn5FundShort: { kind: "dawn", report: dawnFundShort, mode: "page" },
  crates5: { kind: "crates", offer: OFFER5,
             result: { crate: 1, reward: { kind: "stock", good: "bread", amount: 8, gained: 8, label: "8 bread", worth: 208, picked: true }, bonus_renown: 5, renown_gained: 5,
                       crates: [{ kind: "coins", amount: 580, label: "580 coppers" }, { kind: "stock", good: "bread", amount: 8, label: "8 bread", worth: 208 }, { kind: "renown", amount: 30, label: "30 renown" }] } },
  crates5Kit: { kind: "crates", offer: [{ kind: "kit", label: "Something for the shop", icon: null }, { kind: "fish", label: "A catch from the harbour", icon: "goods/fish", good: "fish" }, { kind: "effort", label: "A second wind", icon: null }],
                result: { crate: 0, reward: { kind: "kit", amount: 1, gained: 1, piece: { id: "doormat", name: "Wheat-Sheaf Doormat" }, label: "Wheat-Sheaf Doormat", picked: true }, bonus_renown: 5, renown_gained: 5,
                          crates: [{ kind: "kit", amount: 1, piece: { id: "doormat", name: "Wheat-Sheaf Doormat" }, label: "Wheat-Sheaf Doormat" }, { kind: "fish", good: "fish", amount: 3, label: "3 fish", worth: 171 }, { kind: "effort", amount: 10, label: "10 effort" }] } },
  eventPatron: { kind: "event", event: "patron", title: "The Rosy Loaf is First Patron of Agora", body: "A well in the square now carries the shop's name, and the title has changed hands.",
                 means: "A plaque buys no customers and no Wars points. It buys standing: a name on the town, for good. The title goes to whoever has endowed the most, and it can be taken back." },
  eventPrize: { kind: "event", event: "prize", title: "This week's prize cart: a Fine Olive Tree", art: "auction",
                means: "One cart, one piece, and the price falls until somebody takes it. Wait too long and a rival will. It costs none of your carts to try, and you get one go this week." },
};
