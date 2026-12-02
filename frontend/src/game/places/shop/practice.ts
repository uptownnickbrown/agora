/* A practice rush: the crowd from a finished rush walks past again, against
   whatever tags the player wants to try. It runs entirely on this device,
   from budgets the reveal has already shown, so nothing is hidden and nothing
   is paid: no coppers, no stock, no renown, no marks. It follows the server's
   own rules for who buys, who haggles and who walks (services/rush.py), so
   what a tag does here is what it would have done for real. */
import { bestFor } from "./memory";
import { HAGGLE_TELLS, PURSE_TELLS, pushPrices, roomOf, TEMPER_TELLS, upsellPrice } from "./tells";
import type { ActResponse, Customer, CustomerType, Opening, Perks, Reveal, RevealCustomer, Rival, RushAction, RushShelf, RushStart, ShopApi, Tell } from "./types";
import { goodName, TYPE_LABEL, unit } from "./words";
import { marketFor } from "./verdict";

export type RushDriver = Pick<ShopApi, "rushStart" | "rushAct" | "rushFinish">;

export interface PracticeSetup {
  /** the real rush being replayed */
  reveal: Reveal;
  /** the tags to open with, and how much of each good is on the practice shelf */
  shelves: RushShelf[];
  rivals: Record<string, Rival[]>;
  going: Record<string, number>;
  perks: Perks;
  /** bump for a different shuffle of the same faces */
  round?: number;
}

/* The server's own numbers (services/rushfolk.py). */
const HAGGLE_P: Record<CustomerType, number> = { regular: 0.3, thrifty: 0.8, flush: 0.15, shopper: 0, caravan: 0.9 };
const HAGGLE_REACH: Record<CustomerType, number> = { regular: 1.3, thrifty: 1.35, flush: 1.2, shopper: 1, caravan: 1.45 };
const LOWBALL: Record<CustomerType, [number, number]> = { regular: [0.84, 0.94], thrifty: [0.78, 0.9], flush: [0.88, 0.96], shopper: [0.85, 0.95], caravan: [0.76, 0.86] };
const STRETCH: Record<CustomerType, [number, number]> = { regular: [0.02, 0.06], thrifty: [0, 0.03], flush: [0.03, 0.08], shopper: [0.02, 0.05], caravan: [0.01, 0.03] };
const PATIENCE: Record<CustomerType, [number, number]> = { regular: [9, 14], thrifty: [12, 18], flush: [8, 11], shopper: [10, 14], caravan: [14, 20] };
const STEAL_BELOW = 0.75;
const TOUCHY_P: Record<CustomerType, number> = { regular: 0.2, thrifty: 0.55, flush: 0.1, shopper: 0.6, caravan: 0.35 };
const SECOND_UNIT: Record<CustomerType, [number, number]> = { regular: [0.5, 0.95], thrifty: [0.35, 0.8], flush: [0.7, 1], shopper: [0.45, 0.9], caravan: [0.8, 1] };
const UPSELL_P: Record<CustomerType, number> = { regular: 0.4, thrifty: 0.3, flush: 0.45, shopper: 0.3, caravan: 0 };

function rng(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h | 0; };

/* What was on each shelf when a real bell rang, kept on this device per rush, so its dry run opens on the very same shelf
   (and never on one restocked since: two extra loaves would be credited to the new tag). */
const BELL_KEY = "a2_bellstock";
const sigOf = (r: Reveal) => String(hash(r.customers.map((c) => `${c.name}${c.budget}${c.outcome}${c.paid ?? ""}`).join("|")));
function bellBook(): Record<string, Record<string, number>> {
  try { return JSON.parse(localStorage.getItem(BELL_KEY) || "{}") || {}; } catch { return {}; }
}
/** A real rush has closed: remember the shelves it opened on. */
export function noteBellStock(reveal: Reveal, shelves: RushShelf[]) {
  try {
    const book = bellBook(), keys = Object.keys(book);
    for (const k of keys.slice(0, Math.max(0, keys.length - 7))) delete book[k];
    book[sigOf(reveal)] = Object.fromEntries(shelves.map((s) => [s.good_id, s.qty]));
    localStorage.setItem(BELL_KEY, JSON.stringify(book));
  } catch { /* a convenience: the dry run falls back to what the reveal shows */ }
}
/** The units each good had on the shelf when that rush's bell rang, as near as this device can tell. */
function shelfAtBell(reveal: Reveal, good: string, fallback: number): number {
  const mine = reveal.customers.filter((c) => c.good_id === good);
  const sold = mine.filter((c) => c.outcome === "bought").reduce((n, c) => n + Math.max(1, c.qty), 0);
  const kept = bellBook()[sigOf(reveal)]?.[good];
  if (kept != null) return Math.max(1, kept, sold);
  // someone found the shelf bare: it held exactly what it sold
  if (mine.some((c) => c.outcome === "bare")) return Math.max(1, sold);
  return Math.max(1, fallback);
}

const LINES = {
  buy: {
    regular: ["Back again! {qty} {good}, same as before.", "Just the {good}, thanks. {tag}, is it?"],
    thrifty: ["Hm. {tag} for {good}? ...Fine. I counted twice.", "My purse says yes. Barely."],
    flush: ["Splendid! I will take {qty} of your {good}.", "Money is for spending. Ring me up."],
    shopper: ["I looked around, and yours is the one. {good}, please.", "Good tag. I did ask three other shops, you know."],
    caravan: ["The caravan needs {qty} {good}. That tag will do.", "A fair tag. We shall remember it."],
  },
  steal: {
    regular: ["Is that really the tag? I will take it before you notice!"], thrifty: ["Is that a typo? I am buying it before it gets fixed."],
    flush: ["That cheap? I might have paid twice that. Delightful."], shopper: ["Cheapest in town by a mile. I will take it and run."],
    caravan: ["At that tag I would have paid double. Do not change it."],
  },
  offer: {
    regular: ["{tag}? That is a bit rich for me. How about {offer}?", "Come now, {offer} and we are both home for supper."],
    thrifty: ["{tag}?! I will give you {offer} and a polite nod.", "My whole purse says {offer}. It is a small purse."],
    flush: ["Slightly steep, but I like you. {offer}?"], shopper: ["Others have it for less. {offer}?"],
    caravan: ["For {qty} {good}? Surely we get a trader's price. {offer} each."],
  },
  rival: { shopper: ["{rival} has {good} for {rival_price}. Can you do that?", "{rival} says {rival_price}. Your move, shopkeeper."] },
  walk: {
    regular: ["Oh. That is more than I planned. Maybe another day.", "I will think on it. (I will not think on it.)"],
    thrifty: ["{tag}?! I would sooner eat the sign. Good day.", "Ha! No. Goodbye."],
    flush: ["I do not mind paying, I mind paying too much. Good day."], shopper: ["Not when it is cheaper elsewhere. Good day."],
    caravan: ["The caravan does not pay that. We will find another stall."],
  },
  happy: {
    regular: ["Lovely. See you tomorrow!", "A pleasure doing business."], thrifty: ["I suppose that was fair. Do not tell anyone."],
    flush: ["Marvellous. Keep the shine on that counter.", "Worth every copper."], shopper: ["You win this round. I will be back."],
    caravan: ["Done. The wagons will say good things."],
  },
  stole: {
    regular: ["Ha! You might want to look at that tag again."], thrifty: ["Oh, I am framing this receipt."],
    flush: ["I would have paid more. You know that, yes?"], shopper: ["Cheapest in town and it is not close."], caravan: ["We will be back for more at that price."],
  },
  grumble: {
    regular: ["Fine, fine. You drive a hard bargain."], thrifty: ["Daylight robbery. Here."], flush: ["Very well. I admire the nerve."],
    shopper: ["All right. But I am telling {rival}."], caravan: ["Agreed. The drivers will sulk."],
  },
  pushLanded: {
    regular: ["{ask}? Oh, go on then.", "A touch more than the tag says. Fine, it is worth it."], thrifty: ["{ask}... I will allow it. Once."],
    flush: ["{ask}? Of course. I was not counting."], shopper: ["Cheeky. But yes, {ask}."], caravan: ["{ask} each. You know your worth. Done."],
  },
  pushMissed: {
    regular: ["{ask}? The tag says {tag}, and {tag} is what you get."], thrifty: ["{ask}?! I can read, you know. {tag}. Not a copper more."],
    flush: ["Ha. No. The tag will do nicely."], shopper: ["Nice try. {tag}."], caravan: ["We read tags for a living. {tag} each."],
  },
  pushWalked: {
    regular: ["{ask}? When the tag says {tag}? Good day to you."], thrifty: ["{ask}?! The cheek. I am leaving, and I am telling the neighbours."],
    flush: ["I dislike being sized up. Good day."], shopper: ["That settles it. Off to {rival}."], caravan: ["The caravan does not get squeezed. We ride on."],
  },
  pair: {
    regular: ["Two at {each}? You have talked me into it."], thrifty: ["Two for less each? Now THAT is my kind of sum."], flush: ["Two? Make it two. I shall give one away."],
    shopper: ["Two at {each} beats anyone in town. Both, please."], caravan: ["More at a better price. That is how the caravan likes it."],
  },
  justOne: {
    regular: ["Just the one, thanks. One is plenty."], thrifty: ["Two? I can barely justify one. Just the one."], flush: ["Tempting, but no. The one."],
    shopper: ["One will do. I only came for the one."], caravan: ["We have what we came for."],
  },
  gone: {
    regular: ["Oh well. Another day."], thrifty: ["I will take my coppers and my dignity."], flush: ["A pity. Good day."],
    shopper: ["Good day. {rival} will be hearing from me."], caravan: ["Then we roll on."],
  },
} as const;

type LineKey = keyof typeof LINES;

interface Dealt {
  c: RevealCustomer; i: number; haggle: boolean; lowball: number; stretch: number; stick: number; patience: number;
  rival: { name: string; price: number; portrait?: string | null } | null;
  outcome?: "bought" | "walked" | "bare"; paid?: number; cur?: { tag: number; kind: Opening["kind"]; offer: number | null; mood: "steal" | null; rival: Dealt["rival"]; push: Opening["push"]; upsell: Opening["upsell"] };
  /** walks out over a failed push */
  touchy: boolean;
  /** what a second unit is worth to them, as a share of the first */
  second: number;
  upsell: boolean;
  ask?: number | null; push?: "landed" | "missed" | "walked" | null; ups?: "took" | "declined" | null; soldQty?: number;
}

/** A rush start and a driver for it: hand both to <Rush practice />. */
export function practiceRush(setup: PracticeSetup): { start: RushStart; driver: RushDriver } {
  const { reveal, perks } = setup;
  const shelves: RushShelf[] = setup.shelves.map((s) => ({ ...s, qty: shelfAtBell(setup.reveal, s.good_id, s.qty) }));
  const startStock: Record<string, number> = Object.fromEntries(shelves.map((s) => [s.good_id, s.qty]));
  const id = `practice-${Date.now().toString(36)}`;
  const duration = 60 + (perks.duration || 0);
  const started = Date.now();
  const r0 = rng(hash(`${reveal.customers.map((c) => c.name + c.budget).join("|")}#${setup.round ?? 0}`));

  // the same faces, in a new order; someone friendly comes first
  const pool = reveal.customers.filter((c) => c.budget > 0 && shelves.some((s) => s.good_id === c.good_id && s.qty > 0));
  const order = pool.map((c) => ({ c, k: r0() })).sort((a, b) => a.k - b.k).map((x) => x.c);
  const tagOf = (g: string) => shelves.find((s) => s.good_id === g)?.price ?? 0;
  const friendly = order.findIndex((c) => c.type !== "shopper" && c.type !== "caravan" && c.budget >= tagOf(c.good_id));
  if (friendly > 0) order.unshift(...order.splice(friendly, 1));

  const dealt: Dealt[] = order.map((c, i) => {
    const r = rng(hash(`${c.name}:${c.good_id}:${c.budget}`));
    const pick = ([lo, hi]: [number, number]) => lo + r() * (hi - lo);
    // a shopper quotes the cheapest stall, live, or no Market price at all (never a close or the shoppers' reference)
    const mkt = marketFor(c.good_id)?.asks ?? 0, near = (setup.rivals[c.good_id] ?? [])[0];
    const rival = c.type !== "shopper" ? null : near && (!mkt || near.price < mkt) ? { name: near.name, price: near.price, portrait: near.portrait } : mkt > 0 ? { name: "the Market stalls", price: Math.round(mkt) } : null;
    return {
      c, i, haggle: r() < HAGGLE_P[c.type] && c.name !== "Lord Pettibone", lowball: pick(LOWBALL[c.type]), stretch: pick(STRETCH[c.type]) + (perks.charm || 0) / 100,
      stick: r() * 0.06, patience: Math.round(pick(PATIENCE[c.type])) + (perks.patience || 0), rival,
      touchy: c.touchy ?? r() < TOUCHY_P[c.type], second: pick(SECOND_UNIT[c.type]), upsell: c.qty === 1 && r() < UPSELL_P[c.type],
    };
  });

  const st = { at: 0, streak: 0, best: 0, stars: 0, revenue: 0, units: 0, walked: 0, tips: 0, open: true };
  const remaining = () => Math.max(0, duration - (Date.now() - started) / 1000);
  const say = (key: LineKey, d: Dealt, extra: Record<string, string | number> = {}) => {
    const table = LINES[key] as Record<string, readonly string[]>;
    const list = table[d.c.type] ?? table.regular ?? table.shopper ?? [""];
    const vars: Record<string, string | number> = { good: goodName(d.c.good_id).toLowerCase(), qty: d.c.qty, tag: d.cur?.tag ?? 0, offer: d.cur?.offer ?? "", rival: d.rival?.name ?? "the Market stalls", rival_price: d.rival?.price ?? "", ...extra };
    return list[Math.abs(hash(d.c.name + key + d.i)) % list.length].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
  };

  const capOf = (d: Dealt) => (d.c.type === "shopper" && d.rival ? Math.min(d.c.budget, Math.floor(d.rival.price * (1 + d.stick))) : d.c.budget);

  /** the opening, decided against the tag on the counter (rush.opening_for) */
  function open(d: Dealt): Opening {
    const tag = tagOf(d.c.good_id), budget = d.c.budget, cap = capOf(d);
    let kind: Opening["kind"] = "walk", offer: number | null = null, mood: "steal" | null = null, rival: Dealt["rival"] = null;
    if (tag <= cap) { kind = "buy"; mood = tag <= STEAL_BELOW * cap ? "steal" : null; }
    else if (d.c.type === "shopper" && d.rival) { if (d.rival.price < tag && d.rival.price <= budget) { kind = "rival"; rival = d.rival; } }
    else if (d.haggle && tag <= budget * HAGGLE_REACH[d.c.type]) { kind = "offer"; offer = Math.max(1, Math.min(tag - 1, Math.round(budget * d.lowball))); }
    const shelfQty = shelves.find((x) => x.good_id === d.c.good_id)?.qty ?? 0, each = upsellPrice(tag);
    const push = kind === "buy" ? pushPrices(tag) : null;
    const upsell = kind === "buy" && d.upsell && d.c.qty === 1 && shelfQty >= 2 && each != null ? { qty: 2, price: each, total: 2 * each } : null;
    d.cur = { tag, kind, offer, mood, rival, push, upsell };
    const line = say(kind === "buy" ? (mood ? "steal" : "buy") : kind, d);
    const o: Opening = { kind, line, mood, rival: rival ?? null, offer: kind === "rival" && rival ? rival.price : offer, halfway: null, push, upsell };
    if (kind === "offer" && offer != null) o.halfway = Math.ceil((tag + offer) / 2);
    if (kind === "rival" && rival) o.halfway = Math.ceil((tag + rival.price) / 2);
    return o;
  }

  /** What they show. The reveal has already printed every purse, so in a dry run the cues are simply true. */
  function tellsOf(d: Dealt): Tell[] {
    const cur = d.cur!, pickOf = <T,>(list: T[], salt: string) => list[Math.abs(hash(d.c.name + salt + d.i)) % list.length];
    if (cur.kind === "buy") {
      const [id, text] = pickOf(PURSE_TELLS[d.c.name === "Little Pim" ? "tight" : roomOf(cur.tag, capOf(d))], "p");
      const [tid, ttext] = pickOf(TEMPER_TELLS[d.touchy ? "touchy" : "easy"], "t");
      return [{ id, about: "purse", text }, { id: tid, about: "temper", text: ttext }];
    }
    if (cur.kind === "offer" || cur.kind === "rival") {
      const cap = cur.kind === "rival" ? capOf(d) : d.c.budget, low = cur.kind === "rival" ? cur.rival?.price ?? cur.tag : cur.offer ?? cur.tag;
      const bucket = cur.tag <= cap * (1 + d.stretch) ? "firm" : Math.ceil((cur.tag + low) / 2) <= cap ? "middle" : "floor";
      const [id, text] = pickOf(HAGGLE_TELLS[bucket], "h");
      return [{ id, about: "purse", text }];
    }
    return [];
  }

  /** skip anyone whose shelf is bare, then show the next face */
  function view(): Customer | null {
    while (st.at < dealt.length) {
      const d = dealt[st.at], shelf = shelves.find((s) => s.good_id === d.c.good_id);
      if (!shelf || shelf.qty <= 0) { d.outcome = "bare"; st.at += 1; continue; }
      const opening = d.cur ? null : open(d);
      const cur = d.cur!;
      return {
        i: d.i, name: d.c.name, portrait: d.c.portrait, type: d.c.type, type_label: TYPE_LABEL[d.c.type] ?? "Regular", good_id: d.c.good_id,
        qty: Math.max(1, Math.min(d.c.qty, shelf.qty)), patience_s: d.patience, tag: cur.tag,
        opening: opening ?? { kind: cur.kind, line: "", mood: cur.mood, rival: cur.rival, offer: cur.kind === "rival" && cur.rival ? cur.rival.price : cur.offer, halfway: null, push: cur.push, upsell: cur.upsell },
        tells: tellsOf(d), returning: !!d.c.returning, regular: null, coach: null,
      };
    }
    return null;
  }

  const startView = (resumed: boolean): RushStart => ({
    session_id: id, duration_s: duration, remaining_s: remaining(), customers_total: dealt.length, shelves: shelves.map((s) => ({ ...s })), perks,
    customer: view(), streak: st.streak, stars: st.stars, revenue: st.revenue, resumed,
  });

  function act(action: RushAction, tag?: { good_id: string; price: number }, price?: number): ActResponse {
    const d = dealt[st.at], cur = d.cur!, budget = d.c.budget, cap = capOf(d);
    const shelf = shelves.find((s) => s.good_id === d.c.good_id)!;
    let unitPrice = 0, mood: "steal" | "happy" | "grumble" | "walk" = "walk";
    let push: "landed" | "missed" | "walked" | null = null, ups: "took" | "declined" | null = null, ask: number | null = null, want = d.c.qty;
    if (action !== "next") {
      if (cur.kind === "buy" && action === "push") {
        // rush._resolve: a named price lands only inside what they would pay here; a miss pays the tag, and the touchy walk
        ask = price ?? cur.push?.nudge ?? cur.tag + 1;
        if (ask <= cap && d.c.name !== "Little Pim") { push = "landed"; unitPrice = ask; mood = "happy"; }
        else if (d.touchy) push = "walked";
        else { push = "missed"; unitPrice = cur.tag; mood = "grumble"; }
      } else if (cur.kind === "buy" && action === "upsell" && cur.upsell) {
        // the second unit costs them (2 x each - tag) more than one at the tag: they take the pair only if it is worth that
        if (cap * d.second >= 2 * cur.upsell.price - cur.tag && shelf.qty >= 2) { ups = "took"; unitPrice = cur.upsell.price; want = 2; } else { ups = "declined"; unitPrice = cur.tag; }
        mood = "happy";
      } else if (cur.kind === "buy") { unitPrice = cur.tag; mood = cur.mood === "steal" ? "steal" : "happy"; }
      else if (cur.kind === "offer" && cur.offer != null) {
        const mid = Math.ceil((cur.tag + cur.offer) / 2);
        if (action === "take") unitPrice = cur.offer;
        else if (action === "halfway") unitPrice = mid <= budget ? mid : 0;
        else unitPrice = cur.tag <= budget * (1 + d.stretch) ? cur.tag : 0;
        if (unitPrice) mood = "grumble";
      } else if (cur.kind === "rival" && cur.rival) {
        const mid = Math.ceil((cur.tag + cur.rival.price) / 2);
        if (action === "match") unitPrice = cur.rival.price;
        else if (action === "halfway") unitPrice = mid <= cap ? mid : 0;
        else unitPrice = cur.tag <= cap * (1 + d.stretch) ? cur.tag : 0;
        if (unitPrice) mood = "grumble";
      }
    }
    const qty = unitPrice ? Math.min(want, shelf.qty) : 0;
    let coins = 0, tip = 0, star = false, line: string;
    const before = st.streak, words = { ask: ask ?? "", each: unitPrice };
    if (qty > 0) {
      coins = unitPrice * qty;
      if ((mood === "happy" || mood === "steal") && !push && perks.tip_pct > 0) tip = Math.max(1, Math.round((coins * perks.tip_pct) / 100));
      shelf.qty -= qty;
      st.revenue += coins; st.tips += tip; st.units += qty;
      if (push === "missed") st.streak = 0;
      else {
        st.streak += 1; st.best = Math.max(st.best, st.streak);
        const from = perks.streak_start || 3;
        if (st.streak >= from && (st.streak - from) % 2 === 0) { st.stars += 1; star = true; }
      }
      d.outcome = "bought"; d.paid = coins; d.soldQty = qty;
      line = say(push === "landed" ? "pushLanded" : push === "missed" ? "pushMissed" : ups === "took" ? "pair" : ups === "declined" ? "justOne" : mood === "steal" ? "stole" : mood === "grumble" ? "grumble" : "happy", d, words);
    } else {
      mood = "walk"; st.streak = 0; st.walked += 1; d.outcome = "walked"; d.paid = 0;
      line = say(push === "walked" ? "pushWalked" : "gone", d, words);
    }
    d.ask = ask; d.push = push; d.ups = ups;
    if (tag) { const s = shelves.find((x) => x.good_id === tag.good_id); if (s && tag.price > 0) s.price = tag.price; }
    st.at += 1;
    const next = view();
    const soldOut = shelves.every((s) => s.qty <= 0);
    const done = soldOut || !next;
    if (done) st.open = false;
    return {
      result: {
        sold: qty > 0, qty, price: qty > 0 ? unitPrice : 0, coins, mood, line, tip, push, asked: ask,
        extra: push === "landed" ? (unitPrice - cur.tag) * qty : 0, upsell: ups, streak_broken: (push === "missed" || push === "walked") && before > 0,
      }, streak: st.streak, stars: st.stars, star,
      shelves: shelves.map((s) => ({ ...s })), customer: done ? null : next, done, reason: done ? (soldOut ? "sold_out" : "no_more") : null, remaining_s: remaining(),
    };
  }

  function result(): Reveal {
    st.open = false;
    const met = dealt.filter((d) => d.outcome);
    const customers: RevealCustomer[] = met.map((d) => {
      const paid = d.outcome === "bought" ? Math.round((d.paid ?? 0) / Math.max(1, d.soldQty ?? Math.min(d.c.qty, startStock[d.c.good_id] ?? d.c.qty))) : null;
      return { ...d.c, outcome: d.outcome!, paid, room: paid != null ? capOf(d) - paid : null, ask: d.ask ?? null, push: d.push ?? null, upsell: d.ups ?? null, touchy: d.touchy };
    });
    const pushed = met.filter((d) => d.push);
    const curves: Reveal["curves"] = {};
    for (const g of new Set(met.map((d) => d.c.good_id))) {
      const mine = met.filter((d) => d.c.good_id === g);
      const crowd = mine.map((d): [number, number] => [d.c.budget, d.c.qty]);
      const best = bestFor(crowd, startStock[g] ?? 0);
      curves[g] = {
        budgets: crowd.map(([b]) => b).sort((a, b) => b - a), your_tag: tagOf(g), sweet_spot: { price: best.price, revenue: best.revenue },
        your_revenue: mine.reduce((n, d) => n + (d.outcome === "bought" ? d.paid ?? 0 : 0), 0),
      };
    }
    return {
      revenue: st.revenue, units: st.units, walked: st.walked, stars: st.stars, best_streak: st.best, renown: 0, tips: st.tips, customers, curves, question: null, answered: null,
      pushes: { tried: pushed.length, landed: pushed.filter((d) => d.push === "landed").length, missed: pushed.filter((d) => d.push === "missed").length, walked: pushed.filter((d) => d.push === "walked").length,
                extra: pushed.filter((d) => d.push === "landed").reduce((n, d) => n + (d.paid ?? 0) - (d.cur?.tag ?? 0) * (d.soldQty ?? 1), 0) },
      upsells: { offered: met.filter((d) => d.cur?.upsell).length, tried: met.filter((d) => d.ups).length, took: met.filter((d) => d.ups === "took").length },
      surplus_left: customers.reduce((n, c) => n + (c.room != null ? Math.max(0, c.room) : 0), 0),
    };
  }

  const driver: RushDriver = {
    rushStart: async () => startView(true),
    rushAct: async ({ i, action, tag, price }) => {
      await new Promise((r) => setTimeout(r, 90));
      if (!st.open) return { result: null, streak: st.streak, stars: st.stars, shelves: shelves.map((s) => ({ ...s })), customer: null, done: true, reason: "bell", remaining_s: 0 };
      if (i !== dealt[st.at]?.i) throw Object.assign(new Error("That customer has already moved on."), { status: 400 });
      if (remaining() <= -8) { st.open = false; return { result: null, streak: st.streak, stars: st.stars, shelves: shelves.map((s) => ({ ...s })), customer: null, done: true, reason: "bell", remaining_s: 0 }; }
      return act(action, tag, price);
    },
    rushFinish: async () => result(),
  };
  return { start: startView(false), driver };
}

/** "a sheaf", for the practice sheet's labels. */
export const perUnit = (good: string) => `a ${unit(good)}`;
