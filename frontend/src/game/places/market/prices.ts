/* Market Square: naming prices, and telling the truth about a tag.

   One good can show several honest figures: what it is going for now, the
   cheapest stall, the keenest buyer, last night's close and a day's average
   (the "day price" Pip judges forecasts on). Every screen in the Market calls
   each one by the same name, from here.

   A weather or Crown tag says which way the town is PUSHING a price. When the
   price moves the other way that day (bread tagged Drought while it falls a
   quarter), a bare "Drought" chip teaches the wrong thing. `contraryTag` spots
   it and `contraryWhy` says what is really moving the price, from numbers the
   player can see. Pure: no React, no storage. */
import { listOf, MADE_FROM, OVER, TAGS } from "./logic";

export type Dir = "up" | "down";

/** The name every Market screen uses for each figure. The two live numbers
    carry the town's words, the same on every screen and in every mouth:
    "the Market pays N" (the best standing buyer: what you can sell for now)
    and "stalls sell at N" (the cheapest stall: what a shopper can buy for now). */
export const PRICE_NAMES = {
  going: "going",
  stall: "stalls sell at",
  buyer: "Market pays",
  close: "yesterday's close",
  day: "yesterday's day price",
} as const;

/** "the Market pays 218, stalls sell at 290", with the honest words when nobody stands there. */
export function liveLine(pays: number | null | undefined, asks: number | null | undefined, fmt: (n: number) => string = String): string {
  return [pays != null ? `the Market pays ${fmt(pays)}` : "no buyer stands in the Market right now",
    asks != null ? `stalls sell at ${fmt(asks)}` : "no stall is selling"].join(", ");
}

/** A Crown cap with buyers queued at it and nothing for sale there: the
    shortage, visible on the day. `waiting` is the units wanted at the cap
    (the server's own count when it sends one), `offered` what the stalls hold
    at or under it. Null when no cap binds. */
export interface CapQueue { cap: number; waiting: number; offered: number; people: number; gaveUp: number | null }
export function capQueue(lane: {
  rules: { ceiling: number | null };
  stalls: { price: number; qty: number }[]; buyers: { price: number; qty: number }[];
  shortage?: { waiting?: number | null; gave_up?: number | null; offered?: number | null } | null;
}): CapQueue | null {
  const cap = lane.rules.ceiling;
  if (cap == null) return null;
  const at = lane.buyers.filter((r) => r.price >= cap);
  const seen = at.reduce((n, r) => n + r.qty, 0);
  const sv = lane.shortage;
  const waiting = typeof sv?.waiting === "number" ? Math.max(sv.waiting, seen) : seen;
  const offered = typeof sv?.offered === "number" ? sv.offered : lane.stalls.filter((r) => r.price <= cap).reduce((n, r) => n + r.qty, 0);
  // one stray loaf at the cap is no story: a queue is two or more wanted than offered
  if (waiting - offered < 2) return null;
  return { cap, waiting, offered, people: at.length, gaveUp: typeof sv?.gave_up === "number" && sv.gave_up > 0 ? Math.round(sv.gave_up) : null };
}

/** Which way a tag pushes the price. */
const PUSH: Record<string, Dir> = { festival: "up", drought: "up", floor: "up", lull: "down", bumper: "down", ceiling: "down" };
export function pushOf(tag: string): Dir | null {
  if (tag.startsWith("over:")) return OVER[tag.slice(5)]?.dir ?? null;
  return PUSH[tag] ?? null;
}

/** A move worth a word: three coppers or more AND 8% or more from yesterday's close. */
export function loudDir(going: number, lastClose: number | null | undefined): Dir | null {
  if (lastClose == null || lastClose <= 0) return null;
  const d = going - lastClose;
  if (Math.abs(d) < 3 || Math.abs(d) / lastClose < 0.08) return null;
  return d > 0 ? "up" : "down";
}

/** The first tag that pushes against today's move, if any. */
export function contraryTag(tags: string[], dir: Dir | null): string | null {
  if (!freeDir(tags, dir)) return null;
  return tags.find((t) => TAGS[t] && pushOf(t) != null && pushOf(t) !== dir) ?? null;
}

/** A Crown cap explains a fall, and a Crown floor a rise, whatever the weather
    says: then no tag is "defied" and the move is the decree's, so chips get no
    direction. (Bread under a drought, capped at 147 the morning after 264, is
    not "Drought, yet falling".) */
export function freeDir(tags: string[], dir: Dir | null): Dir | null {
  if (dir === "down" && tags.includes("ceiling")) return null;
  if (dir === "up" && tags.includes("floor")) return null;
  return dir;
}

/** A decree pinning the price today, with the last price the dealing set on
    its own: a cap with the going price at it, and a past day's price above it
    (or a floor, and a day below it). Null when the decree is not biting. */
export interface DecreeHold { kind: "ceiling" | "floor"; limit: number; free: number; daysAgo: number }
export function decreeHold(lane: {
  going: number; rules: { ceiling: number | null; floor: number | null };
  history: { day: number; close: number | null }[];
}): DecreeHold | null {
  const { ceiling, floor } = lane.rules;
  const h = lane.history.filter((x) => x.close != null);
  if (!h.length) return null;
  const today = h[h.length - 1].day + 1;
  const near = (lim: number) => Math.max(2, Math.round(lim * 0.04));
  // a copper over the cap is no story: the dealing must have been clearly the other side of it
  const gap = (lim: number) => Math.max(2, Math.round(lim * 0.05));
  if (ceiling != null && lane.going >= ceiling - near(ceiling)) {
    for (let i = h.length - 1; i >= 0; i--) if (h[i].close! >= ceiling + gap(ceiling)) return { kind: "ceiling", limit: ceiling, free: h[i].close!, daysAgo: today - h[i].day };
  }
  if (floor != null && lane.going <= floor + near(floor)) {
    for (let i = h.length - 1; i >= 0; i--) if (h[i].close! <= floor - gap(floor)) return { kind: "floor", limit: floor, free: h[i].close!, daysAgo: today - h[i].day };
  }
  return null;
}

/** "yesterday", "2 days ago" */
export const daysAgoWord = (n: number) => (n <= 1 ? "yesterday" : `${n} days ago`);

/** How a tag chip reads on a card or a lane: "Drought", or "Drought, yet falling". */
export function chipOf(tag: string, dir: Dir | null): { label: string; tone: (typeof TAGS)[string]["tone"]; contrary: boolean } {
  const t = TAGS[tag];
  const against = !!dir && pushOf(tag) != null && pushOf(tag) !== dir;
  return { label: against ? `${t.label}, yet ${dir === "down" ? "falling" : "rising"}` : t.label, tone: t.tone, contrary: against };
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

export interface ContraryFacts {
  id: string; name: string; tag: string; dir: Dir;
  going: number; lastClose: number;
  /** closing prices, oldest first, ending with yesterday's close */
  closes: number[];
  /** deals so far today */
  volToday: number;
  /** deals yesterday, when known (the lane's history has it, the board does not) */
  volYesterday?: number | null;
  /** `lastClose` is yesterday's day price (a Stage 5 server), not its last deal */
  lastIsDayPrice?: boolean;
  /** what else carries a tag, to name the input the weather is on: bread is baked from flour, flour is ground from grain */
  tagged?: { id: string; name: string; tags: string[] }[];
}

/** The sentence a tag would say if the price were obeying it. */
function pushLine(f: ContraryFacts): string {
  const name = f.name.toLowerCase();
  const k = f.tag.startsWith("over:") ? f.tag.slice(5) : f.tag;
  if (f.tag.startsWith("over:")) {
    const o = OVER[k];
    return `${o?.title ?? "The news has turned"}, and that pulls prices ${o?.dir === "up" ? "up" : "down"}.`;
  }
  if (k === "drought") {
    // name the input the drought is really on, when the chain shows one
    const seen = new Set<string>();
    let front = MADE_FROM[f.id] ?? [];
    const hit: string[] = [];
    while (front.length && !hit.length) {
      for (const id of front) {
        if (seen.has(id)) continue;
        seen.add(id);
        const g = f.tagged?.find((x) => x.id === id);
        if (g && g.tags.includes("drought")) hit.push(g.name.toLowerCase());
      }
      front = front.flatMap((id) => MADE_FROM[id] ?? []).filter((id) => !seen.has(id));
    }
    return hit.length
      ? `The drought still pushes ${name} up: ${listOf(hit)} ${hit.length > 1 ? "are" : "is"} scarce, and ${name} is made from ${hit.length > 1 ? "them" : "it"}.`
      : `The drought still pushes ${name} up: less of it is coming in.`;
  }
  if (k === "festival") return `The festival crowds still push ${name} up.`;
  if (k === "floor") return `The Crown's price floor still holds ${name} up.`;
  if (k === "lull") return `The quiet spell still holds ${name} down: fewer folk are buying.`;
  if (k === "bumper") return `The bumper crop still pushes ${name} down: there is plenty about.`;
  if (k === "ceiling") return `The Crown's price cap still holds ${name} down.`;
  return `${TAGS[f.tag]?.line ?? ""}`;
}

/** Why a good is moving against its own tag, in three plain sentences built
    from numbers on screen: what the tag pushes, that this move is the dealing
    itself, and the clearest sign of it (a thin day, a spike coming back, a
    crowd of sellers or buyers). */
export function contraryWhy(f: ContraryFacts, opts: { short?: boolean } = {}): string {
  const down = f.dir === "down";
  const fall = down ? "fall" : "rise";
  const word = f.tag.startsWith("over:") ? "the news" : f.tag === "ceiling" || f.tag === "floor" ? "the Crown" : "the weather";
  const push = pushLine(f);
  // the board's card has room for two sentences: the push and the dealing in one, then the evidence
  const parts = opts.short
    ? [`${push.split(":")[0].replace(/\.$/, "")}, so today's ${fall} is the dealing itself.`]
    : [push, `So today's ${fall} is the dealing itself, not ${word}.`];
  const before = f.closes.slice(0, -1).slice(-7);
  const y = f.lastIsDayPrice ? `Yesterday's day price of ${f.lastClose}` : `Yesterday's ${f.lastClose}`;
  const usual = median(before);
  if (f.volYesterday != null && f.volYesterday <= 3) {
    parts.push(`${y} came from only ${f.volYesterday === 1 ? "one deal" : `${f.volYesterday} deals`}, and today ${f.volToday} ${f.volToday === 1 ? "has" : "have"} gone nearer ${f.going}. When few deal, a handful of trades can swing the price a long way.`);
  } else if (usual != null && before.length >= 3 && (down ? f.lastClose > usual * 1.12 : f.lastClose < usual * 0.88)) {
    parts.push(down
      ? `${y} was well above its usual ${usual}, so some of this is the price coming back down.`
      : `${y} was well under its usual ${usual}, so some of this is the price coming back up.`);
  } else if (f.volToday >= 12) {
    parts.push(down
      ? `${f.volToday} dealt so far today. That much selling has filled the keenest buyers, so the rest pay less.`
      : `${f.volToday} dealt so far today. That much buying has emptied the cheapest stalls, so the rest ask more.`);
  } else {
    parts.push(`Only ${f.volToday} dealt so far, so a deal or two can move it. Watch whether it holds by the close.`);
  }
  return parts.join(" ");
}

/** Pip's "Why?" for the lane: the yesterday that matches the lane's last close. */
export function yesterdayOf(history: { day: number; close: number | null; volume: number }[], lastClose: number | null): { close: number; volume: number } | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (h.close == null) continue;
    return lastClose == null || h.close === lastClose ? { close: h.close, volume: h.volume } : null;
  }
  return null;
}
