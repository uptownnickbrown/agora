/* The Ring's words: what one unit of a good is called, what a cart is called,
   and what the reveal says. Every number in here came from the server. */
import type { Cart, Reveal, Who } from "./types";

const UNIT: Record<string, [string, string]> = {
  grain: ["sack", "sacks"], flour: ["bag", "bags"], bread: ["loaf", "loaves"], fish: ["fish", "fish"], wool: ["bale", "bales"],
  wood: ["bundle", "bundles"], lumber: ["plank", "planks"], cloth: ["bolt", "bolts"], herbs: ["bunch", "bunches"], garments: ["garment", "garments"],
  tapestries: ["tapestry", "tapestries"], glowdye: ["vial", "vials"], medicine: ["bottle", "bottles"], ore: ["lump", "lumps"], iron: ["bar", "bars"], tools: ["tool", "tools"],
};
/** "sack" / "sacks" for grain; "one" / "units" for anything unknown. */
export const unit = (good: string, n = 1): string => { const u = UNIT[good]; return u ? u[n === 1 ? 0 : 1] : n === 1 ? "one" : "units"; };
/** "a sack", "a fish", "an …" */
export const aUnit = (good: string): string => { const u = unit(good, 1); return u === "one" ? "one" : `${/^[aeiou]/.test(u) ? "an" : "a"} ${u}`; };
export const count = (good: string, n: number): string => `${n} ${unit(good, n)}`;
export const lower = (s: string) => s.toLowerCase();
export const poss = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);
/* A short name for a row or a verdict. A long name is cut to one word, and never to a bare title:
   "Sir Percival Fopp" is "Sir Percival" (or "Fopp"), not "Sir". */
const TITLES = /^(sir|lady|lord|dame|old|young|little|big|mr\.?|mrs\.?|miss|ms\.?|dr\.?|doctor|master|mistress|auntie|aunt|uncle|grandmother|grandfather|granny|brother|sister|father|mother|captain|widow|the)$/i;
export const first = (name: string) => {
  const n = name.replace(/\s+[A-Z]\.$/, "");
  if (n.length <= 16) return n;
  const words = n.split(/\s+/);
  let w = words[0];
  if (TITLES.test(w) && words.length > 1) {
    const two = `${w} ${words[1]}`;
    w = two.length <= 16 ? two : words[words.length - 1];
  }
  return w.length <= 16 ? w : `${n.slice(0, 13)}…`;
};

export function cartTitle(c: Pick<Cart, "kind" | "host" | "goodName" | "good" | "units">): string {
  return c.kind === "buy" ? `${poss(c.host.name)} ${lower(c.goodName)} cart` : `${c.host.name} wants ${count(c.good, c.units)}`;
}
export function cartPitch(c: Pick<Cart, "kind" | "good" | "units">): string {
  return c.kind === "buy" ? `${cap(count(c.good, c.units))}. The price drops until someone grabs.` : "The offer climbs until someone says yes.";
}
/** "Old Tam" -> "Tam", "Grandmother Vex" -> "Vex": what the Ring calls its regulars. */
export const nick = (name: string) => name.trim().split(/\s+/).pop() || name;
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface VerdictWords { head: string; text: string; sum: string; bad: boolean }

/** The reveal in words. `me` is how the ringer's own row is named in takers. */
export function verdictWords(c: Cart): VerdictWords {
  const r: Reveal = c.reveal ?? { reason: "left", verdict: "nobody", limit: null, stars: 0, renown: 0, rankUp: null, lastPrice: null, ref: null, margin: null, couldHave: null, nextRival: null, unsold: c.left, saved: null, verdictLine: null, rivals: null, nerve: null, beatRival: null };
  const buy = c.kind === "buy", H = c.host.name, g = c.good;
  const n = c.mine.qty, p = r.lastPrice ?? (n ? Math.round(c.mine.coins / n) : null);
  const refWho: Who | null = r.ref?.who ?? null;
  const rival = r.ref && r.ref.kind !== "limit" ? first(refWho?.name ?? "a rival") : null;
  const sum = n === 0 ? (buy ? "empty-handed" : "no sale") : n === 1 ? `${buy ? "paid" : "got"} ${p}` : `${count(g, n)} for ${c.mine.coins.toLocaleString()}`;

  if (n > 0 && p != null) {
    const lead = buy ? `You paid ${p}.` : `You got ${p}.`;
    // The Market did as well or better: no stars, and the server says why.
    if (r.verdict === "over_market" || r.verdict === "under_market" || r.verdict === "at_market") {
      const head = r.verdict === "at_market" ? "No better than the Market" : buy ? "Dearer than the Market" : "The Market paid more";
      return { head, text: r.verdictLine ? `${lead} ${r.verdictLine}` : lead, sum, bad: true };
    }
    // Stars for beating the Market with nobody else in it are praised as that, never as nerve against a rival.
    const alone = r.stars > 0 && (r.beatRival === false || (r.beatRival == null && r.rivals === 0));
    if (alone) {
      const by = r.saved != null && r.saved > 0 ? ` That is ${r.saved.toLocaleString()} better than ${buy ? "buying from the stalls" : "selling at the Market"} for the lot.` : "";
      const more = r.limit != null && r.limit !== p ? (buy ? ` ${H} would have gone down to ${r.limit}.` : ` ${H} would have climbed to ${r.limit}.`) : "";
      return { head: buy ? "Under the Market" : "Over the Market", text: `${lead}${by} No rival was close this time.${more}`, sum, bad: false };
    }
    const head = buy ? ["Jumped early", "Jumped early", "Nicely judged", "Nerves of steel"][r.stars] : ["Sold in a hurry", "Sold in a hurry", "Nicely judged", "Nerves of steel"][r.stars];
    let text: string;
    if (r.stars >= 3) {
      text = rival && r.ref ? (buy ? `${lead} ${rival} was reaching for it at ${r.ref.price}.` : `${lead} ${rival} was about to sell at ${r.ref.price}.`)
        : buy ? `${lead} That is a whisker above ${poss(H)} lowest.` : `${lead} That is right up at ${poss(H)} limit.`;
    } else if (r.stars === 2) {
      text = rival && r.ref ? (buy ? `${lead} ${rival} would have jumped at ${r.ref.price}.` : `${lead} ${rival} would have sold at ${r.ref.price}.`)
        : r.limit != null ? (buy ? `${lead} ${H} would have gone down to ${r.limit}.` : `${lead} ${H} would have climbed to ${r.limit}.`) : lead;
    } else {
      const could = r.couldHave ?? r.ref?.price ?? r.limit;
      text = could == null ? lead
        : rival ? (buy ? `${lead} You could have waited until ${could}, just ahead of ${rival}.` : `${lead} You could have held out for ${could}, just ahead of ${rival}.`)
        : buy ? `${lead} Nobody else was close, so it would have dropped to ${could}.` : `${lead} Nobody else was close, so the offer would have climbed to ${could}.`;
    }
    return { head, text, sum, bad: false };
  }

  if (r.verdict === "snatched" || (r.reason === "sold_out" && n === 0)) {
    const last = [...c.takers].reverse().find((t) => !t.mine);
    const who = last ? first(last.who.name) : "The others";
    const beat = r.couldHave;
    const text = last
      ? `${who} ${buy ? `took the last ${unit(g)}` : `filled the last order`} at ${last.price}.${beat != null ? ` ${buy ? "Grabbing" : "Selling"} at ${beat} would have beaten that.` : ""}${r.limit != null && r.limit !== last.price ? ` ${H} would have gone ${buy ? "down" : "up"} to ${r.limit} if nobody had moved.` : ""}`
      : `Every ${unit(g)} went before you moved.`;
    return { head: buy ? "Snatched!" : "Undercut!", text, sum, bad: true };
  }

  // Others dealt but the ringer did not, and the cart still had units left: it was not "nobody".
  const others = c.takers.filter((t) => !t.mine);
  if (others.length) {
    const qty = others.reduce((a, t) => a + t.qty, 0);
    const names = [...new Set(others.map((t) => first(t.who.name)))];
    const lo = Math.min(...others.map((t) => t.price)), hi = Math.max(...others.map((t) => t.price));
    const at = lo === hi ? `at ${lo}` : buy ? `between ${hi} and ${lo}` : `between ${lo} and ${hi}`;
    const text = `${names.length === 1 ? names[0] : "Others"} ${buy ? "bought" : "sold"} ${count(g, qty)} ${at}, and ${H} ${buy ? `rolled on with ${count(g, r.unsold || c.left)} unsold` : "moved on"}.${r.limit != null ? ` ${cap(poss(H))} ${buy ? "lowest" : "highest"} was ${r.limit}.` : ""}`;
    return { head: "You held back", text, sum, bad: true };
  }

  const text = buy
    ? `${H} rolled on with ${count(g, r.unsold || c.left)} unsold.${r.limit != null ? ` ${cap(poss(H))} lowest was ${r.limit}.` : ""}`
    : `${H} moved on${r.limit != null ? ` after climbing to ${r.limit}` : ""}, still wanting ${count(g, r.unsold || c.left)}.`;
  return { head: buy ? "Nobody bit" : "Held out too long", text, sum, bad: true };
}

/** One line for a small card: what happened to this cart. */
export function outcomeLine(c: Cart): string {
  const buy = c.kind === "buy", n = c.mine.qty, r = c.reveal;
  if (n > 0) {
    const each = r?.lastPrice ?? Math.round(c.mine.coins / n);
    return `You ${buy ? "took" : "sold"} ${n} at ${each}${r?.limit != null ? `. ${cap(poss(first(c.host.name)))} ${buy ? "lowest" : "limit"} was ${r.limit}` : ""}`;
  }
  if (r?.verdict === "snatched") return buy ? "The others took every one" : "Other sellers filled it first";
  return buy ? `Rolled on with ${c.left} unsold` : `Moved on wanting ${c.left} more`;
}

/** What the host mutters as the clock runs. */
export function hostLine(c: Cart): { text: string; warn: boolean } {
  const buy = c.kind === "buy", H = nick(c.host.name);
  if (c.phase === "settling") return { text: buy ? `${H} is packing up the cart.` : `${H} is turning to go.`, warn: true };
  if (c.phase === "last" || c.hostTell === "last_call") return { text: buy ? `That is ${poss(H)} lowest. Last call!` : `That is ${poss(H)} limit. Last call!`, warn: true };
  if (c.hostTell === "near_limit") return { text: buy ? `${H} is wincing. Not much lower to go.` : `${H} counts the coins twice. Not much higher.`, warn: true };
  return { text: cartPitch(c), warn: false };
}

/** A lot's size against the ringer's own average rush, from the real ratio (numbers round):
    "about a third of one of your rushes", "about one of your rushes", "more than one of your rushes". */
export function rushShare(value: number, avgRush: number | null | undefined): string | null {
  if (!avgRush || avgRush <= 0 || value <= 0) return null;
  const pct = (value / avgRush) * 100;
  if (pct < 15) return "a small slice of one of your rushes";
  if (pct < 22) return "about a fifth of one of your rushes";
  if (pct < 29) return "about a quarter of one of your rushes";
  if (pct < 40) return "about a third of one of your rushes";
  if (pct < 62) return "about half of one of your rushes";
  if (pct < 85) return "most of one of your rushes";
  if (pct <= 120) return "about one of your rushes";
  if (pct < 175) return "more than one of your rushes";
  return `about ${Math.round(pct / 100)} of your rushes`;
}

export const WHY: Record<string, string> = { need: "you use it", food: "good eating", pack: "in your pack" };

/* ───────── one reference price, named ───────── */
export interface RefPrice { price: number; kind: "stall" | "buyer" | "usual"; short: string; long: string;
  /** for a lot of several units: what the Market would have charged (or paid) for the same units, and how many */
  total?: number; qty?: number }
/** The one price a cart is measured against, and what it is called. While the cart runs that is the Market
    right now (the cheapest stall's ask for a buy cart, the best Market buyer for a sell call); after it, what the
    Market would have done at the moment you dealt. With no Market to compare, the usual price the bell rang at. */
/* The live Market number each cart was measured against while it ran (by cart id), so the verdict keeps naming the
   same "stalls sell at 79" the dial showed, and never swaps in a third, "usual" price (numbers round). */
const SEEN = new Map<string, number>();
export function refOf(c: Cart, done: boolean): RefPrice | null {
  const buy = c.kind === "buy";
  const mine = [...c.takers].reverse().find((t) => t.mine && t.market != null);
  if (c.market?.best != null) SEEN.set(c.id, c.market.best);
  const live = c.market?.best ?? (done ? SEEN.get(c.id) ?? null : null);
  // A taker row's `market` is the Market's figure for the SAME units: for a lot of several it is a total, so the
  // price to draw is that total a unit, and the comparison is named for the stalls (or buyers) together.
  if (done && mine && mine.qty > 1 && mine.market != null) {
    const each = Math.round(mine.market / mine.qty);
    return buy ? { price: each, kind: "stall", short: `stalls sell at ${each}`, long: "what stalls sell at", total: mine.market, qty: mine.qty }
      : { price: each, kind: "buyer", short: `Market pays ${each}`, long: "what the Market pays", total: mine.market, qty: mine.qty };
  }
  const p = done ? (mine?.market ?? live) : live;
  if (p != null) return buy
    ? { price: p, kind: "stall", short: `stalls sell at ${p}`, long: "what stalls sell at" }
    : { price: p, kind: "buyer", short: `Market pays ${p}`, long: "what the Market pays" };
  // No live Market number to name: say nothing rather than a third price.
  return null;
}
/** "4 under what stalls sell at", "Same as what the Market pays". `d` is in the ringer's favour. */
export function versusLine(buy: boolean, d: number, ref: RefPrice): string {
  if (d === 0) return `Same as ${ref.long}`;
  return buy ? `${Math.abs(d)} ${d > 0 ? "under" : "over"} ${ref.long}` : `${Math.abs(d)} ${d > 0 ? "over" : "under"} ${ref.long}`;
}

/** What a good is for, in one line, so a grab at the Ring has a reason. */
const USE: Record<string, string> = {
  grain: "Two sacks mill into a bag of flour at the Workshop.",
  flour: "Bakes into bread at the Workshop.",
  bread: "Sells over your counter in the rush, or eat a loaf for 5 effort.",
  fish: "Sells over your counter in the rush, or eat one for 5 effort.",
  wool: "Two bales spin into a bolt of cloth at the Workshop.",
  wood: "Two bundles saw into a plank of lumber at the Workshop.",
  lumber: "With a bar of iron it makes tools at the Workshop.",
  cloth: "Sews into garments, or two bolts weave a tapestry.",
  herbs: "Two bunches brew into medicine at the Workshop.",
  ore: "Two lumps smelt into a bar of iron at the Workshop.",
  iron: "With a plank of lumber it makes tools at the Workshop.",
  garments: "Sells over your counter in the rush, or on a Market stall.",
  tapestries: "Sells over your counter in the rush, or on a Market stall.",
  medicine: "Sells over your counter in the rush, or on a Market stall.",
  tools: "Sells over your counter in the rush, or on a Market stall.",
  glowdye: "Sells over your counter in the rush, or on a Market stall.",
};
export const useOf = (good: string): string | null => USE[good] ?? null;
