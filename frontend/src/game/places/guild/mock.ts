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
  /** the Market Wars: none (no route) | soon (week 6, rules posted) | active | met (objective met) | last (day 4) | over | won */
  wars?: "none" | "soon" | "active" | "met" | "last" | "over" | "won" | "tie";
  /** the town project: none (no route) | unborn (no project yet) | open | near | funded | lit | failed | broke (purse empty)
      | match (the last day: the Guild doubles every gift) | matched (funded on the last day, partly by the Guild) */
  project?: "none" | "unborn" | "open" | "near" | "funded" | "lit" | "failed" | "broke" | "match" | "matched";
  /** the Patrons' Wall: none (no route) | empty (bare brick) | some (you have a lamp; a classmate holds the title)
      | first (you hold the title) | stone (your statue stands) */
  patrons?: "none" | "empty" | "some" | "first" | "stone" | "lost";
  /** the honours case: none (no route) | few | many */
  honours?: "none" | "few" | "many";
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
const RANKS = [["peddler", "Peddler", 0], ["hawker", "Hawker", 80], ["shopkeeper", "Shopkeeper", 250], ["trader", "Trader", 600], ["merchant", "Merchant", 1200], ["magnate", "Magnate", 2400]] as const;
const PERKS = [
  "A pack, a patch of cobbles and two spots to dress your shop.", "A third dressing spot, and the Fine Front and the showpieces go on sale.",
  "A fourth dressing spot, and the Grand Front goes on sale.", "A fifth dressing spot and a second rush each day.",
  "A sixth dressing spot. The Row measures itself against your window.", "Eight dressing spots. The town sets its clocks by your shutters.",
];
const PRESTIGE_TITLES = ["Magnate of the Row", "Magnate of the Square", "Magnate of the Harbour", "Magnate of All Agora"];
const prestigeOf = (renown: number) => {
  if (renown < 2400) return null;
  const stars = Math.floor((renown - 2400) / 600), into = (renown - 2400) % 600;
  return { stars, title: stars ? PRESTIGE_TITLES[Math.min(stars, 4) - 1] : null, step: 600, next_at: 2400 + (stars + 1) * 600, to_next: 600 - into,
           progress: into / 600, next_title: PRESTIGE_TITLES[Math.min(stars + 1, 4) - 1], next_prize: stars === 0 ? "trophy_shelf" : null };
};
const rankFor = (renown: number) => { let i = 0; RANKS.forEach((r, k) => { if (renown >= r[2]) i = k; }); return i; };
const rankView = (renown: number) => {
  const i = rankFor(renown), next = RANKS[i + 1];
  return { id: RANKS[i][0], name: RANKS[i][1], index: i, floor: RANKS[i][2], next_at: next ? next[2] : null, next: next ? next[1] : null,
           to_next: next ? next[2] - renown : 0, progress: next ? (renown - RANKS[i][2]) / (next[2] - RANKS[i][2]) : 1, slots: [2, 3, 4, 5, 6, 8][i], prestige: prestigeOf(renown) };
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

  /* the Patrons' Wall (STAGE5_API section 4) */
  const TIERS: [string, string, number, string][] = [
    ["lamp", "Street Lamp", 1200, "A lamp on Shop Row with your shop's name on the post."], ["bench", "Bench", 2500, "Somewhere for the town to sit, with a brass plate on the back."],
    ["well", "Well", 5000, "Sweet water in the square, and your name on the winch."], ["clock", "Market Clock", 9000, "A year of winding and oil for the clock the whole Market trades by."],
    ["statue", "Statue", 15000, "A likeness in the square. Pigeons included."],
  ];
  const PM = o.patrons ?? "some";
  const myShop = () => g().state?.player.shop_name || "The Woolly Ledger";
  let myTiers = PM === "some" ? 1 : PM === "lost" ? 2 : PM === "first" ? 3 : PM === "stone" ? 5 : 0;
  let myStone = PM === "stone" ? 3000 : 0;
  let endowDay: Record<string, number> = { lamp: day() - 6, bench: day() - 3, well: day() - 1, clock: day() - 1, statue: day() - 1 };
  const othersP: [number, number][] = PM === "empty" ? [] : [[0, 3], [2, 2], [1, 1], [4, 1]];   // folk index, tiers endowed
  let firstSince = PM === "first" || PM === "stone" ? day() - 1 : day() - 4;
  let firstId = PM === "first" || PM === "stone" ? "me" : PM === "empty" ? null : "p0";
  const sumTiers = (n: number) => TIERS.slice(0, n).reduce((a, t) => a + t[2], 0);
  function patronsView() {
    const mine = sumTiers(myTiers) + myStone;
    const mk = (who: { id: string; name: string; shop: string; portrait: string; house: any; me: boolean }, n: number, stoneC: number, d0: number) =>
      TIERS.slice(0, n).map(([tier, tier_name, price], k) => ({ id: `${who.id}-${tier}`, tier, tier_name, fixture: `${who.shop} ${tier_name}`, shop_name: who.shop, name: who.name, portrait: who.portrait, player_id: who.id,
        coins: price + (tier === "statue" ? stoneC : 0), day: who.me ? endowDay[tier] ?? day() : d0 + k * 2, me: who.me }));
    const people = [
      ...othersP.map(([i, n]) => ({ id: "p" + i, name: FOLK[i][0], shop: FOLK[i][1], portrait: `avatars/${FOLK[i][2]}`, house: HOUSES[i % 6], me: false, n, stone: 0, total: sumTiers(n) })),
      ...(myTiers ? [{ id: "me", name: me, shop: myShop(), portrait: "avatars/a07", house: HOUSES[3], me: true, n: myTiers, stone: myStone, total: mine }] : []),
    ].sort((a, b) => b.total - a.total || (a.id === firstId ? -1 : 1));
    const top = people[0] ?? null;
    if (top && top.id !== firstId && (!firstId || top.total > (people.find((x) => x.id === firstId)?.total ?? 0))) { firstId = top.id; firstSince = day(); }
    const holder = people.find((x) => x.id === firstId) ?? null;
    const wall = people.flatMap((x) => mk(x, x.n, x.stone, day() - 9)).sort((a, b) => b.day - a.day);
    const nextT = TIERS[myTiers];
    const coins = g().state?.player.coins ?? 0;
    return {
      tiers: TIERS.map(([id, name, price, blurb], k) => ({ id, name, price, renown: price / 100, icon: `ui/icon_patron_${id}`, blurb, state: k < myTiers ? "owned" : k === myTiers ? "next" : "later" })),
      stone: { step: 1000, renown_per_step: 10, open: myTiers >= TIERS.length, max_coins: 50000 },
      me: {
        total: mine, rank: myTiers ? people.findIndex((x) => x.me) + 1 : null, of: people.length, first_patron: firstId === "me",
        plaques: mk({ id: "me", name: me, shop: myShop(), portrait: "avatars/a07", house: HOUSES[3], me: true }, myTiers, myStone, 0),
        best: myTiers ? { tier: TIERS[myTiers - 1][0], fixture: `${myShop()} ${TIERS[myTiers - 1][1]}` } : null,
        next: nextT ? { tier: nextT[0], name: nextT[1], price: nextT[2], renown: nextT[2] / 100, affordable: coins >= nextT[2], short: Math.max(0, nextT[2] - coins), fixture: `${myShop()} ${nextT[1]}` }
          : { tier: "stone", name: "Add to your stone", price: 1000, renown: 10, affordable: coins >= 1000, short: Math.max(0, 1000 - coins), step: 1000, fixture: `${myShop()} Statue` },
        to_first: firstId === "me" || !holder ? null : holder.total - mine + 1,
      },
      first_patron: holder ? { player_id: holder.id, name: holder.name, shop_name: holder.shop, portrait: holder.portrait, total: holder.total, since_day: firstSince } : null,
      wall,
      ranking: people.map((x, k) => ({ rank: k + 1, player_id: x.id, name: x.name, shop_name: x.shop, portrait: x.portrait, house: x.house, total: x.total, plaques: x.n,
        best: { tier: TIERS[x.n - 1][0], fixture: `${x.shop} ${TIERS[x.n - 1][1]}` }, first_patron: x.id === firstId, me: x.me })),
      pip: "A plaque buys no customers and no Wars points. It buys standing: your name on the town, for good.",
    };
  }
  function patronsEndow(body: any) {
    const coins = g().state?.player.coins ?? 0;
    const was = firstId;
    let paid = 0, tier = "stone", tierName = "Statue";
    if (body?.tier) {
      const t = TIERS[myTiers];
      if (!t || t[0] !== body.tier) bad(myTiers >= TIERS.length ? "You have endowed every fixture. Add to your stone instead." : `The ${String(body.tier)} comes after the ${t[1].toLowerCase()}. One fixture at a time.`);
      if (coins < t[2]) bad(`A ${t[1].toLowerCase()} costs ${t[2].toLocaleString()} coppers and you hold ${coins.toLocaleString()}.`);
      paid = t[2]; tier = t[0]; tierName = t[1]; myTiers += 1; endowDay[tier] = day();
    } else {
      const c = Number(body?.coins) || 0;
      if (myTiers < TIERS.length) bad("Your stone comes after the statue.");
      if (c < 1000 || c % 1000) bad("Your stone grows in steps of 1,000 coppers.");
      if (coins < c) bad("You do not hold that many coppers.");
      paid = c; myStone += c; endowDay.statue = day();
    }
    patchPlayer({ coins: coins - paid });
    renown += paid / 100; patchPlayer({ renown });
    const view = patronsView();
    const movedToMe = was !== "me" && view.me.first_patron;
    return {
      endowed: { id: `me-${tier === "stone" ? "statue" : tier}`, tier: tier === "stone" ? "statue" : tier, tier_name: tierName, fixture: `${myShop()} ${tierName}`, coins: paid, day: day() },
      paid, coins: coins - paid, renown_gained: paid / 100, renown, rank: rankView(renown), rank_up: null,
      title: movedToMe ? { moved: true, to: { name: me, shop_name: myShop() }, from: view.ranking[1] ? { name: view.ranking[1].name, shop_name: view.ranking[1].shop_name } : null, line: `${myShop()} is First Patron of Agora.` } : null,
      patrons: view,
    };
  }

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
    const withRank = (r: any) => ({ ...r, rank: { id: RANKS[rankFor(r.ren)][0], name: RANKS[rankFor(r.ren)][1], stars: prestigeOf(r.ren)?.stars ?? 0 } });
    const numbered = (list: any[]) => list.map((r, i) => ({ ...r, pos: i + 1 }));
    const wealth = numbered([...rows].sort((a, b) => b.worth - a.worth)).map((r) => ({ ...withRank(r), net_worth: r.worth, business: Math.round(r.worth * 0.42 / 10) * 10 }));
    const ren = numbered([...rows].sort((a, b) => b.ren - a.ren)).map((r) => ({ ...withRank(r), renown: r.ren }));
    const streaks = numbered(rows.slice(0, 8).map((r, i) => ({ ...r, streak: 9 - i, best: 10 - (i >> 1), alive: i < 6 }))).map(withRank);
    const catches = numbered(rows.slice(2, 9).map((r, i) => ({ ...r, weight: 1860 - i * 190 }))).map(withRank);
    const houses = HOUSES.map((h, i) => {
      const ms = rows.filter((_, k) => k % 6 === i);
      return { house: h.name, id: h.id, key: h.key, color: h.color, net_worth: ms.reduce((s, r) => s + r.worth, 0), members: ms.length, renown: ms.reduce((s, r) => s + r.ren, 0), you: ms.some((r) => r.you) };
    }).sort((a, b) => b.net_worth - a.net_worth).map((h, i) => ({ ...h, pos: i + 1 }));
    return { wealth: o.low ? wealth.slice(0, 20).concat(Array.from({ length: 0 })) : wealth, renown: ren, puzzle_streaks: streaks, biggest_catch: catches, houses };
  };

  /* the finale */
  const finale = makeFinale(o, () => day(), () => g().state?.player.coins ?? 0, (c) => patchPlayer({ coins: c }), me, bad);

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
      case "GET /tournament": return o.wars === "none" ? bad("not found", 404) : finale.tournament();
      case "GET /project": return o.project === "none" ? bad("not found", 404) : finale.project();
      case "POST /project/contribute": return finale.contribute(body?.coins);
      case "GET /patrons": return (o.patrons ?? "some") === "none" ? bad("not found", 404) : patronsView();
      case "POST /patrons/endow": return patronsEndow(body);
      case "GET /honours": return o.honours === "none" ? bad("not found", 404) : finale.honours();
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

/* ───────── the finale: Market Wars, the lighthouse and the honours case ───────── */
function makeFinale(o: MockOpts, day: () => number, purse: () => number, setPurse: (c: number) => void, me: string, bad: (m: string, code?: number) => never) {
  const face = (i: number) => {
    const [m, shop, a, , ren] = FOLK[i];
    const merchant = o.long && i === 1 ? "Bartholomew Featherstonehaugh" : m;
    return { player_id: "p" + i, merchant, shop_name: shop, portrait: `avatars/${a}`, rank: { id: RANKS[rankFor(ren)][0], name: RANKS[rankFor(ren)][1], stars: 0 }, house: HOUSES[i % 6], you: m === me };
  };
  const W = o.wars ?? "active";
  const first = 43, of = 4;
  const today = W === "last" || W === "over" || W === "won" || W === "tie" ? first + 3 : W === "soon" ? first - 3 : first + 1;
  const OBJ = [
    { key: "stars", title: "Ring the Bells", source: "stars", unit: "stars", where: "shop", blurb: "Open the shutters. Every rush star earned on the Row today counts for your house." },
    { key: "errands", title: "The Town's Business", source: "errands", unit: "errands", where: "guild", blurb: "The Guild has errands for everyone. Tick them off together." },
    { key: "calls", title: "Weather Eyes", source: "placed", unit: "forecasts", where: "roost", blurb: "Call tomorrow at Pip's Roost. Every forecast placed counts, right or wrong." },
    { key: "steward", title: "Mind the Harbour", source: "steward", unit: "fish", where: "docks", blurb: "Put fish back at the Docks. The house that looks after the water earns the day's bonus." },
  ];
  const scores = W === "won" ? [612, 744, 655, 820, 540, 588] : W === "tie" ? [612, 744, 655, 744, 540, 588] : [612, 744, 655, 701, 540, 588]; // lantern anchor quill ledger compass bellows
  const sources = [
    { key: "renown", label: "Renown earned", unit: "renown", points: 1, cap: 120, where: "guild" },
    { key: "stars", label: "Rush stars", unit: "stars", points: 6, cap: 15, where: "shop" },
    { key: "errands", label: "Errands done", unit: "errands", points: 10, cap: 3, where: "guild" },
    { key: "calls", label: "Forecasts called right", unit: "calls", points: 25, cap: 1, where: "roost" },
    { key: "steward", label: "Fish put back", unit: "fish", points: 5, cap: 5, where: "docks" },
  ];
  const myUnits: Record<string, number> = { renown: 45, stars: W === "met" ? 9 : 6, errands: 2, calls: 0, steward: 5 };
  const rules = {
    sources, bonus_per_member: 40,
    lines: [
      "Everything you do on the four days scores for your house: renown, rush stars, errands, forecasts called right and fish put back at the Docks.",
      "Each day has a house objective. Reach it together and the house earns a bonus.",
      "Smaller houses score at a handicap, so every house races on level ground.",
      "Coppers do not score. A rich house cannot buy the Wars.",
    ],
    prizes: { house: { cosmetic: "banner_wars", name: "Market Wars Banner", title: "Champion of the Market Wars", achievement: "market_wars_champion" },
              honours: [{ key: "best_rush", label: "Best rush", title: "Bell of the Wars" }, { key: "best_forecaster", label: "Best forecaster", title: "Oracle of the Wars" }, { key: "best_steward", label: "Best steward", title: "Keeper of the Harbour" }] },
  };
  const honours = [
    { key: "best_rush", label: "Best rush", title: "Bell of the Wars", unit: "stars", value: 15, ...face(2) },
    { key: "best_forecaster", label: "Best forecaster", title: "Oracle of the Wars", unit: "calls right", value: 3, ...face(1) },
    { key: "best_steward", label: "Best steward", title: "Keeper of the Harbour", unit: "fish put back", value: 14, ...face(3) },
  ];
  function tournament() {
    if (W === "soon") return { status: "idle", title: "The Market Wars", today: today, day: null, of: null, first_day: null, last_day: null, starts: { day: first, in_days: first - today }, schedule: [], objective: null, race: [], handicap: null, me: null, house: [], honours: [], final: null, rules, titles: [] };
    const board = HOUSES.map((h, i) => ({ h, score: scores[i], i })).sort((a, b) => b.score - a.score);
    const lead = board[0].score;
    const over = W === "over" || W === "won" || W === "tie";
    const idx = today - first + 1;
    const obj = OBJ[(idx - 1) % 4];
    const met = W === "met";
    const target = 10, progress = met ? 10 : 7;
    const myPts = (k: string) => (myUnits[k] ?? 0) * (sources.find((s) => s.key === k)!.points);
    const todayPts = sources.reduce((s, x) => s + myPts(x.key), 0);
    return {
      status: over ? "over" : "active", title: "The Market Wars", today, day: over ? of : idx, of, first_day: first, last_day: first + 3, starts: null,
      schedule: [0, 1, 2, 3].map((k) => ({ day: first + k, index: k + 1, state: over || first + k < today ? "done" : first + k === today ? "today" : "ahead", objective: OBJ[k] })),
      objective: over ? null : { ...obj, target, progress, met, bonus: 80, day: today, index: idx },
      race: board.map((b, k) => ({ house: HOUSES[b.i], pos: board.findIndex((x) => x.score === b.score) + 1, score: b.score, members: 2, days: [Math.round(b.score * 0.3), Math.round(b.score * 0.38), Math.round(b.score * 0.32)].slice(0, Math.min(idx, 3)), objectives_met: (b.i % 3), behind: lead - b.score, you: b.i === 3 })),
      handicap: { largest: 2, note: "A day's points are multiplied by the largest house's size and divided by your own." },
      me: { house: HOUSES[3], counts: true, points: 318 + (met ? 18 : 0), today: { day: today, points: todayPts, sources: sources.map((x) => ({ ...x, units: myUnits[x.key], points: myPts(x.key) })) },
            days: [{ day: first, points: 140 }, { day: first + 1, points: 178 }], house_rank: 1, house_of: 2 },
      house: [{ ...face(3), points: 318, today: todayPts }, { ...face(9), points: 205, today: 40 }],
      honours: over ? [] : honours.slice(0, W === "met" ? 3 : 2),
      final: over ? { day: first + 3, champion: { ...HOUSES[board[0].i], score: board[0].score },
                      champions: board.filter((b) => b.score === lead).map((b) => ({ ...HOUSES[b.i], score: b.score })), won: W === "won" || W === "tie", banner: "banner_wars", title: "Champion of the Market Wars",
                      standings: board.map((b, k) => ({ house: HOUSES[b.i], pos: k + 1, score: b.score })), honours } : null,
      rules, titles: W === "won" ? [{ id: "market_wars_champion", title: "Champion of the Market Wars" }] : [],
    };
  }

  const P = o.project ?? "open";
  const target = 2400;
  let raised = { unborn: 0, open: 980, near: 2210, funded: 2400, lit: 2400, failed: 1730, broke: 980, none: 0, match: 1920, matched: 2400 }[P];
  let state = P === "funded" || P === "matched" ? "funded" : P === "lit" ? "lit" : P === "failed" ? "failed" : "open";
  let mine = P === "lit" ? 200 : P === "failed" ? 120 : P === "matched" ? 120 : 0;
  let filledByMe = false;
  // The Guild's last-day match (project.py): copper for copper, up to a quarter of the target.
  const matchOn = P === "match" || P === "matched";
  const matchCap = target / 4;
  let matched = P === "matched" ? 240 : P === "match" ? 60 : 0;
  const needed = (remaining: number) => {
    if (!(matchOn && state === "open")) return remaining;
    const left = matchCap - matched;
    let g = Math.ceil(remaining / 2);
    if (remaining - g > left) g = remaining - left;
    return Math.min(g, remaining);
  };
  const others: [number, number, number][] = [[0, 520, 37], [2, 300, 37], [4, 160, 38], [1, 110, 39], [6, 60, 40], [8, 30, 40]]; // folk index, coins, first day
  const scale = (raised - mine - matched) / others.reduce((s, x) => s + x[1], 0);
  function project() {
    if (P === "unborn") return { exists: false, state: "none", key: null, name: null, today: day() };
    const givers = others.map(([i, c, d]) => ({ ...face(i), coins: Math.max(10, Math.round((c * scale) / 10) * 10), since_day: d, you: false }));
    if (mine) givers.push({ ...face(3), coins: mine, since_day: day(), you: true });
    givers.sort((a, b) => b.coins - a.coins);
    const remaining = Math.max(0, target - raised);
    const canGive = state === "open" && remaining > 0;
    const coins = P === "broke" ? 4 : purse();
    const lastDay = matchOn ? 47 : null;
    const today_ = matchOn ? 47 : day();
    const active = matchOn && state === "open" && matched < matchCap;
    return {
      match: { on: matchOn || state === "open", active, pct: 100, from_day: 47, to_day: 47, matched, cap: matchCap, cap_left: Math.max(0, matchCap - matched),
               line: state === "open" ? `${active ? "Today" : "On the last day"} the Guild matches every gift, copper for copper, up to ${matchCap} coppers in all.` : null },
      gift_to_finish: canGive ? needed(remaining) : 0,
      filled_by: state === "funded" || state === "lit" ? (filledByMe ? { merchant: "You", you: true } : { merchant: face(2).merchant, you: false }) : null,
      ...(lastDay ? { today: today_ } : {}),
      exists: true, key: "lighthouse", name: "The Lighthouse", state,
      blurb: "A lamp on the point would bring more ships into harbour and light the lanes after dusk.", refund_rule: "If the fund falls short at the deadline, every copper goes home.",
      target, raised, pct: Math.min(100, Math.floor((100 * raised) / target)), remaining, today: today_, announced_day: 37, deadline_day: 47,
      days_left: state === "open" ? Math.max(0, 47 - today_ + 1) : 0, light_day: 50, funded_day: state === "funded" || state === "lit" ? 44 : null, lit_day: state === "lit" ? 50 : null,
      effects: [{ key: "harbour", value: 25, text: "The harbour holds 25% more fish." }, { key: "effort", value: 3, text: "Every merchant wakes with 3 more effort each dawn." }, { key: "walk_ins", value: 2, text: "2 more walk-ins in every shop's rush." }],
      merchants: 12, fair_share: 200, givers, givers_count: givers.length, silent: 12 - givers.length, others: 0,
      history: [{ day: 37, coins: 300, raised: 300 }, { day: 38, coins: 160, raised: 460 }, { day: 39, coins: 410, raised: 870 }, { day: 40, coins: 110, raised: 980 }, ...(P === "near" ? [{ day: 41, coins: 1230, raised: 2210 }] : []),
                ...(matchOn ? [{ day: 43, coins: 520, raised: 1500 }, { day: 45, coins: 300, raised: 1800 }, { day: 47, coins: raised - 1800 - matched, matched, raised }] : [])],
      me: { given: mine, gifts: mine ? 1 : 0, refunded: P === "failed" ? mine : 0, can_give: canGive, min: canGive ? Math.min(10, remaining) : 0, max: canGive ? Math.min(coins, needed(remaining)) : 0, fair_share_met: mine >= 200 },
    };
  }
  function contribute(coins: number) {
    if (state !== "open") bad("The fund is full. The lighthouse is being built.");
    if (!Number.isInteger(coins) || coins < 10) bad("the smallest gift is 10 coppers");
    if (coins > purse()) bad("you do not have that many coppers");
    const taken = Math.min(coins, needed(target - raised));
    const firstGift = mine === 0;
    const add = matchOn ? Math.max(0, Math.min(taken, matchCap - matched, target - raised - taken)) : 0;
    raised += taken + add; matched += add; mine += taken; setPurse(purse() - taken);
    const funded = raised >= target;
    if (funded) { state = "funded"; filledByMe = true; }
    return { taken, asked: coins, matched: add, funded, coins: purse(), renown: firstGift ? { gained: 5, total: 645, rank: null, rank_up: null } : null, project: project() };
  }

  const H = o.honours ?? "few";
  const hon = [
    ["first_trade", "Open for Business", "Sell or buy something, in the Market or with a classmate.", 4, null],
    ["silver_tongue", "Silver Tongue", "Haggle with the caravan visitor and settle within a whisker of the most she would have paid.", 11, null],
    ["traveling_merchant", "Saw the World", "Finish a run with the Traveling Merchant.", 6, { id: "hat_wayfarer", name: "Wayfarer's Hat" }],
    ["master_angler", "Master Angler", "Land fifty fish over the term.", null, { id: "rod_gilded", name: "Gilded Rod" }],
    ["harbour_steward", "Friend of the Harbour", "Let ten fish go back into the harbour.", 19, null],
    ["puzzle_week", "Ledger Sage", "Solve the Tavern ledger seven days in a row.", null, { id: "quill_sage", name: "Sage's Quill" }],
    ["arbitrage_artist", "Arbitrage Artist", "Buy a good low and sell the same good at least a fifth higher in one day.", null, null],
    ["survived_drought", "Survived the Drought", "Be holding bread when a price ceiling is on it.", 16, null],
    ["cloth_baron", "Cloth Baron", "Sell forty cloth over the term.", null, null],
    ["monopolist", "By Royal Appointment", "Hold a Crown licence to make a good.", null, { id: "cloak_royal", name: "Royal Charter Cloak" }],
    ["lighthouse_patron", "Patron of the Lighthouse", "Give a fair share to the lighthouse fund, and see it lit.", null, null],
    ["market_wars_champion", "Champion of the Market Wars", "Win the Market Wars with your house in week 7.", null, null],
  ] as const;
  const progress: Record<string, { have: number; need: number }> = { master_angler: { have: 31, need: 50 }, puzzle_week: { have: 4, need: 7 }, cloth_baron: { have: 12, need: 40 }, harbour_steward: { have: 10, need: 10 } };
  function honours_() {
    const many = H === "many";
    const items: any[] = hon.map(([id, name, hint, d, reward], k) => {
      const earned = d != null && (many || k < 3) ;
      return { id, name, kind: "honour", earned, day: earned ? d : null, renown: 30, hint: earned ? null : hint,
               reward: reward ? { ...reward, owned: earned } : null, ...(!earned && progress[id] ? { progress: progress[id] } : {}) };
    });
    const trophies = [["The Gilded Leviathan", "moonlit_pike", many ? 21 : null], ["Old Whiskerjaw", "dowager_flounder", many ? 14 : null], ["The Smug Trout", "reedgill", 9]] as const;
    for (const [name, art, d] of trophies) items.push({ id: `trophy:${name}`, name, kind: "trophy", earned: d != null, day: d, renown: 40, hint: d != null ? null : "Whispered about at the Docks. Some fish are worth a second cast.", reward: null, art: `fish/${art}` });
    return { items, earned: items.filter((i) => i.earned).length, of: items.length };
  }
  return { tournament, project, contribute, honours: honours_ };
}
