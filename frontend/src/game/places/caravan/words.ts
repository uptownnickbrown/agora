import type { Visit } from "./../guild/types";
import { goodName } from "../guild/words";

const BUY: Record<string, string> = {
  mirela: "Long road, thirsty camels. I will take {n} {g} off you, if the price is fair.",
  tam: "Back again, am I? I need {n} {g}. Name a fair price, and mind how you say it.",
  alms: "The abbey is short of {g}. I will take {n}, and I will pay what is honest.",
  sable: "Spice for the road, {g} for the table. I want {n}. What do you ask, per piece?",
  vex: "Hmph. {n} {g}. I know what it is worth, so do not waste my afternoon.",
};
const SELL: Record<string, string> = {
  mirela: "I carry {n} {g} I would rather not haul any further. What will you give me, per piece?",
  tam: "Got {n} {g} going cheap, for a friend. How cheap is your friend feeling?",
  alms: "The abbey can spare {n} {g}. What would you offer, per piece?",
  sable: "{n} {g}, fresh off the wagon. Make me an offer, per piece.",
  vex: "{n} {g}. I have turned down better offers than yours, and I have not heard yours yet.",
};
const OK = ["Done. A pleasure to deal with you.", "Hah! You drive a fair bargain. Done.", "Agreed. My camels will gossip about this."];
const WALK = ["I have heard enough. Good day.", "We are done here. The road is calling.", "That is the last of my patience. Farewell."];
const WAVED = ["Your loss. Another wagon comes tomorrow.", "As you wish. The road is long, and my purse is full.", "Hm. Remember my face."];

const pick = (a: string[], k: number) => a[Math.abs(k) % a.length];
export function openingLine(v: Visit): string {
  const t = (v.side === "npc_buys" ? BUY : SELL)[v.portrait] ?? (v.side === "npc_buys" ? BUY.mirela : SELL.mirela);
  return t.replace("{n}", String(v.qty)).replace("{g}", goodName(v.good));
}
export const okLine = (k: number) => pick(OK, k);
export const walkLine = (k: number) => pick(WALK, k);
export const wavedLine = (k: number) => pick(WAVED, k);
export const closeEnough = (left: number, whole: number) => left <= 0 ? 0 : left / Math.max(1, whole);

/** One line on how the bargain went, in the Caravan's voice. */
export function verdict(side: Visit["side"], left: number, whole: number): string {
  const r = whole > 0 ? left / whole : 0;
  if (left <= 0) return "Not a copper left behind. The visitor quietly asks if you are hiring.";
  if (r <= 0.05) return "Silver tongue. You took very nearly everything on offer.";
  if (r <= 0.2) return side === "npc_buys" ? "A good deal, with a little left behind." : "A good deal, though you could have paid a little less.";
  return side === "npc_buys" ? "They would gladly have paid more. Next time, test the ceiling." : "You paid well over their floor. Next time, start lower.";
}

/* ───────── reading their answers ─────────
   services/fun.haggle_offer answers a refused offer with "close" (within 15%
   of their hidden limit) or "far". That is real information, and the rope
   draws it: each "no" narrows where the limit can be. The sums below use the
   server's own test, so "Play safe" is never a promise the server breaks. */
export const CLOSE_WITHIN = 0.15;
const isClose = (price: number, limit: number) => Math.abs(price - limit) / Math.max(1, limit) <= CLOSE_WITHIN;

export type Band = { lo: number | null; hi: number | null };
/** Where their limit can still be, given every refused offer and what they said about it. */
export function bandOf(side: Visit["side"], offers: number[], heard: { price: number; hint: "close" | "far" }[]): Band {
  let lo: number | null = null, hi: number | null = null;
  const up = (n: number) => { lo = lo == null ? n : Math.max(lo, n); };
  const down = (n: number) => { hi = hi == null ? n : Math.min(hi, n); };
  for (const p of offers) {
    const hint = heard.find((h) => h.price === p)?.hint;
    if (side === "npc_buys") {
      // refused because you asked more than their ceiling: the ceiling is under p
      down(p - 1);
      let near = p;                                   // the lowest ceiling that would still have been "close"
      while (near - 1 >= 1 && isClose(p, near - 1)) near--;
      if (hint === "close" && near <= p - 1) up(near);
      if (hint === "far") down(near - 1);
    } else {
      // refused because you offered less than their floor: the floor is over p
      up(p + 1);
      let near = p;                                   // the highest floor that would still have been "close"
      while (isClose(p, near + 1)) near++;
      if (hint === "close" && near >= p + 1) down(near);
      if (hint === "far") up(near + 1);
    }
  }
  if (lo != null && hi != null && lo > hi) return side === "npc_buys" ? { lo: null, hi } : { lo, hi: null };
  if (hi != null && hi < 1) hi = 1;
  return { lo, hi };
}

/** What the last answer means, in one plain line under the rope. */
export function bandLine(side: Visit["side"], b: Band, name: string): string {
  if (side === "npc_buys") {
    if (b.lo != null && b.hi != null) return b.lo === b.hi ? `${name} will pay ${b.lo} and not a copper more. Ask ${b.lo} and it is done.`
      : `${name}'s limit is somewhere from ${b.lo} to ${b.hi}. Ask ${b.lo} and it is a sure thing. Ask more and you are gambling.`;
    if (b.hi != null) return `${name} will not pay ${b.hi + 1}. The limit is ${b.hi} or under, and you do not know how far under.`;
    return "";
  }
  if (b.lo != null && b.hi != null) return b.lo === b.hi ? `${name} will take ${b.hi} and not a copper less. Offer ${b.hi} and it is done.`
    : `${name}'s floor is somewhere from ${b.lo} to ${b.hi}. Offer ${b.hi} and it is a sure thing. Offer less and you are gambling.`;
  if (b.lo != null) return `${name} will not sell for ${b.lo - 1}. The floor is ${b.lo} or over, and you do not know how far over.`;
  return "";
}

/** The one way the Caravan names the Market (trust round): when you SELL to a traveller, "the Market pays N" (the best
    standing bid); when you BUY from one, "stalls sell at N" (the cheapest stall). Both live, from prices.quotes. */
export const marketSays = (youSell: boolean, n: number) => (youSell ? `the Market pays ${n.toLocaleString()}` : `stalls sell at ${n.toLocaleString()}`);
export const marketFlag = (youSell: boolean, n: number) => (youSell ? `Market pays ${n.toLocaleString()}` : `Stalls sell at ${n.toLocaleString()}`);
/** Nobody stands on that side of the Market right now. */
export const noMarket = (youSell: boolean) => (youSell ? "No buyer stands in the Market right now" : "No stall is selling it right now");
/** What a deal is better than: the other way to do the same thing. */
export const theOtherWay = (youSell: boolean) => (youSell ? "selling at the Market" : "buying from the stalls");

/** The visitor points at the going price, once, after a first offer that was nowhere near. */
export function pointLine(side: Visit["side"], going: number, price: number): string | null {
  if (side === "npc_buys") return price > going ? `The Market pays ${going}. I pay better than that, but not ${price}.` : null;
  return price < going ? `Stalls sell at ${going}. I sell under that, but not for ${price}.` : null;
}

const LAST: Record<string, string> = {
  mirela: "One more number, merchant. Then the camels and I are leaving.",
  tam: "Last go, friend. Make it a good one.",
  alms: "One more offer. Patience is a virtue, and mine is nearly spent.",
  sable: "Last word. The road will not wait for me.",
  vex: "One more. I have outlasted quicker hagglers than you.",
};
export const lastWord = (portrait: string) => LAST[portrait] ?? "One more offer, and then I walk.";

/** "Sable the Spice Runner" -> "Sable", "Brother Alms of the Abbey" -> "Brother Alms". */
export const shortName = (visitor: string) => visitor.split(/\s+(?:the|of)\s+/)[0] || visitor;
