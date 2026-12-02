/* One opinion about a price tag, for every screen that has one: the tag sheet,
   the look-over before the bell, the shelf rows on the shop home and the
   practice door on the reveal. There is ONE recommended tag per shelf
   (`recommend`), worked out for the units actually on the shelf, and every
   sentence is a verdict on how the tag in hand sits against it. So two
   screens can never disagree, a shelf never shows two chips, and tapping the
   chip always lands on a tag the same function calls good.

   Where the recommendation comes from, best source first:
   1. the player's own last crowd (the dots the reveal drew), moved by however
      far the Market has moved since, and read with caution: tomorrow's street
      is a new draw, so only about six in ten of the purses that could pay are
      counted on. With few units out that naturally aims higher (three loaves
      only need three buyers); with a full shelf it aims at the crowd.
   2. the town's own "most walk-ins can pay this" tag (GET /shop/pays);
   3. the Market's going price.
   The server still decides every sale. */
import type { GoodDots } from "./memory";
import type { Front, HistoryDay, Pays, Rival, Shelf } from "./types";
import { count, fmt, goodName, seatsFor, snap, stepFor, unit } from "./words";

export type Tone = "good" | "warn" | "note";
export interface Fix { label: string; price?: number; qty?: number }
export interface Verdict {
  tone: Tone;
  /** the sentence, the same wherever it is shown */
  line: string;
  /** a few words for a shelf row */
  short: string;
  fix?: Fix;
  /** a second, smaller line: something true that is not a reason to move the tag (a cheaper classmate, the bolder price) */
  aside?: string | null;
}

export interface TagFacts {
  good: string; price: number; going: number; rivals: Rival[];
  qty?: number; held?: number; history?: HistoryDay[]; dots?: GoodDots | null; today?: number;
  /** about how many walk-ins will want this good in one rush (the street, shared between the shelves that are out) */
  wanting?: number;
  /** the next rush is the shop's first ever: the opening-day crowd is a kind one, and Pip stands at the counter */
  grand?: boolean;
}

/* What the town says a walk-in will pay (GET /shop/pays): the tag about six walk-ins in ten can meet. */
const SENSIBLE = new Map<string, { suggest: number; pct: number; market: number }>();
/** Remember the town's sensible tags (the shop home calls this whenever it reads them). */
export function noteSensible(pays: Pays | null) {
  SENSIBLE.clear();
  for (const g of pays?.goods ?? []) if (g.suggest > 0) SENSIBLE.set(g.good_id, { suggest: g.suggest, pct: g.can_pay_pct || 60, market: g.market_one });
}
export const sensibleFor = (good: string) => SENSIBLE.get(good) ?? null;
/* The town's ONE recommended tag per shelf (GET /shop/front `shelves[].suggest`), worked out by the town for the units on
   that shelf. When the town sends it, it is the recommendation everywhere: the tag sheet, the look-over and the rush. */
const SUGGEST = new Map<string, { tag: number; pct: number; qty: number; line: string }>();
export function noteSuggest(front: Pick<Front, "shelves" | "stockable"> | null) {
  SUGGEST.clear();
  for (const s of [...(front?.stockable ?? []), ...(front?.shelves ?? [])]) if (s.suggest && s.suggest.tag > 0) SUGGEST.set(s.good_id, { tag: s.suggest.tag, pct: s.suggest.can_pay_pct || 60, qty: s.suggest.qty, line: s.suggest.line });
}
export const suggestFor = (good: string) => SUGGEST.get(good) ?? null;
const inTen = (pct: number) => Math.max(1, Math.min(9, Math.round(pct / 10)));

/** How much of a crowd that could pay is counted on to turn up again: a new day is a new draw. */
const SHOW_UP = 0.6;
/** A crowd is worth reading from five faces up, and for two days. */
const fresh = (d: GoodDots | null | undefined, today?: number): d is GoodDots => !!d && d.crowd.length >= 5 && (today == null || today - d.day <= 2);

/** The last crowd for a good as it would stand on today's street: every purse moved by however far the Market has moved since. */
export function crowdToday(d: GoodDots | null | undefined, going: number, today?: number): [number, number][] | null {
  if (!fresh(d, today)) return null;
  const f = d.going && d.going > 0 && going > 0 ? Math.max(0.6, Math.min(1.6, going / d.going)) : 1;
  return d.crowd.map(([b, q]): [number, number] => [Math.max(1, Math.round(b * f)), q]).sort((a, b) => b[0] - a[0]);
}
const unitsAt = (crowd: [number, number][], p: number) => crowd.reduce((n, [b, q]) => n + (b >= p ? q : 0), 0);
const facesAt = (crowd: [number, number][], p: number) => crowd.filter(([b]) => b >= p).length;

export interface Rec {
  price: number;
  /** where it came from */
  basis: "crowd" | "town" | "market";
  /** crowd only: the last crowd on today's street */
  crowd?: [number, number][];
  /** crowd only: the dearer tag that sells out only if the richest few all come back (null when it is no dearer) */
  bold?: number | null;
}

/** THE recommended tag for a shelf holding `qty` units (0: not known yet). The same answer whatever tag is on it now. */
export function recommend(f: Pick<TagFacts, "good" | "going" | "qty" | "dots" | "today">): Rec | null {
  const { good, going } = f, stock = f.qty && f.qty > 0 ? f.qty : 0;
  const floor = going > 0 ? snap(going, stepFor(going)) : 0;
  const town = SUGGEST.get(good);
  if (town) return { price: town.tag, basis: "town" };
  const crowd = crowdToday(f.dots, going, f.today);
  if (crowd) {
    let best = { p: 0, rev: 0 };
    for (const [p] of crowd) {
      const sell = Math.min(stock || Infinity, unitsAt(crowd, p) * SHOW_UP);
      // a tie goes to the lower tag: the same money from more sales
      if (p * sell > best.rev * 1.001) best = { p, rev: p * sell };
    }
    if (best.p > 0) {
      const step = stepFor(best.p);
      const price = Math.max(floor, snap(best.p, step));
      // the tag exactly `stock` units of that crowd could pay: everything has to go right for it
      let bold: number | null = null;
      if (stock > 0) {
        let n = 0;
        for (const [b, q] of crowd) { n += q; if (n >= stock) { bold = snap(b, stepFor(b)); break; } }
        if (bold != null && bold < price * 1.08) bold = null;
      }
      return { price, basis: "crowd", crowd, bold };
    }
  }
  const s = SENSIBLE.get(good);
  if (s) return { price: Math.max(floor, snap(s.suggest, stepFor(s.suggest))), basis: "town" };
  return floor > 0 ? { price: floor, basis: "market" } : null;
}

/** Tags this close to the recommendation are the same advice: one step either way, or 6%. */
const near = (price: number, rec: number) => Math.abs(price - rec) <= Math.max(stepFor(rec), rec * 0.06);

/** The verdict on one tag. */
export function tagVerdict(f: TagFacts): Verdict {
  const { good, price, going, rivals } = f;
  const name = goodName(good).toLowerCase(), stock = f.qty && f.qty > 0 ? f.qty : 0;
  const rec = recommend(f);
  const cheapest = rivals[0];
  // a cheaper classmate is worth knowing about and is never, by itself, a reason to cut the tag: only the shoppers-around ask
  const rivalAside = cheapest && cheapest.price < price ? `${cheapest.name} sells ${name} at ${fmt(cheapest.price)}. Anyone shopping around will ask you to match it; most walk-ins will not have looked.` : null;
  const moreOut: Fix | undefined = f.qty != null && f.held != null && f.qty > 0 && f.qty <= 3 && f.held > 0 ? { label: `Put all ${f.qty + f.held} out`, qty: f.qty + f.held } : undefined;
  if (!rec) return { tone: "good", line: `Tagged and ready, priced per ${unit(good)}.`, short: "sold by the tag", aside: rivalAside };
  const fix: Fix = { label: `Try ${fmt(rec.price)}`, price: rec.price };
  const out = stock > 0 ? `${count(good, stock)} out` : "";

  if (rec.basis === "crowd" && rec.crowd) {
    const c = rec.crowd, n = c.length, k = facesAt(c, price), kRec = facesAt(c, rec.price);
    const boldLine = rec.bold ? `${fmt(rec.bold)} only sells out if the richest ${stock === 1 ? "one comes" : `${stock} all come`} back.` : null;
    if (near(price, rec.price)) {
      const sells = stock > 0 && unitsAt(c, price) * SHOW_UP >= stock;
      return {
        tone: "good", short: `${k} of your last ${n} could pay this`,
        line: `${k} of the ${n} who wanted ${name} at your last rush could pay ${fmt(price)}.${sells ? ` With ${out}, that should sell through.` : ""}`,
        aside: boldLine ?? rivalAside, fix: moreOut,
      };
    }
    if (price > rec.price) {
      return {
        tone: k === 0 ? "warn" : "note", short: k === 0 ? `None of your last ${n} could pay this` : `Only ${k} of your last ${n} could pay this`,
        line: k === 0 ? `Nobody who wanted ${name} at your last rush could pay ${fmt(price)}. ${kRec} of the ${n} could pay ${fmt(rec.price)}.`
          : `${k} of your last ${n} could pay ${fmt(price)}${stock > 0 ? `, and you have ${out}` : ""}: it sells only if ${k === 1 ? "that one comes" : "they all come"} back. ${fmt(rec.price)} is the safer tag: ${kRec} could pay it.`,
        fix, aside: rivalAside,
      };
    }
    return {
      tone: "note", short: `Could ask ${fmt(rec.price)}: ${kRec} of your last ${n} could pay it`,
      line: `${kRec} of the ${n} who wanted ${name} at your last rush could pay ${fmt(rec.price)}${stock > 0 ? `, and you have ${out}` : ""}. There is room to ask more.`,
      fix, aside: boldLine,
    };
  }

  if (rec.basis === "town") {
    const sug = SUGGEST.get(good);
    const s = sug ? { suggest: sug.tag, pct: sug.pct, market: SENSIBLE.get(good)?.market ?? 0 } : SENSIBLE.get(good)!, n = inTen(s.pct), step = stepFor(rec.price);
    // a short shelf beside a busy door: the few there are will go to whoever pays most, so there is room to ask more
    const wanting = f.wanting ?? 0, scarce = !sug && stock > 0 && wanting >= 4 && stock <= wanting * 0.6;
    /* The town worked its tag out for `sug.qty` units. With far fewer out than that, its tag is a floor and never a ceiling:
       a tag the sheet calls too dear for six loaves must not be called too dear for one (and then too cheap a screen later). */
    const fewer = !!sug && stock > 0 && sug.qty > stock && (stock <= 2 || stock <= sug.qty * 0.6);
    if (fewer) {
      const few = `With only ${out} you need just ${stock === 1 ? "your keenest customer" : `your ${stock} keenest customers`}`;
      if (price <= rec.price * 1.06) {
        const up = snap(rec.price * 1.25, stepFor(rec.price * 1.25));
        return { tone: "note", short: `Only ${stock} out: room to ask more`, fix: { label: `Try ${fmt(up)}`, price: up },
          line: `${fmt(rec.price)} is the tag for a shelf of ${sug!.qty}. ${few}, so there is room to ask more.` };
      }
      if (price / rec.price <= 1.7) {
        return { tone: "good", short: `over the ${fmt(rec.price)} most can pay, with only ${stock} to sell`, aside: rivalAside,
          line: `Over the ${fmt(rec.price)} most walk-ins can pay, and with so few out that is the idea. ${few}.` };
      }
    }
    // Opening day: the first crowd is a kind one, and the reveal will show purses well over the everyday tag. Never call a
    // tag too dear here that the till will call the sweet spot ten minutes later.
    if (f.grand && price > rec.price && price / rec.price <= 1.8 && !near(price, rec.price)) {
      return { tone: "good", short: "dear for an everyday crowd, fair game on opening day", aside: rivalAside,
        line: `Dearer than an everyday crowd pays (about ${fmt(rec.price)}). Opening day brings the fat purses, though, so it may well sell. Tomorrow's crowd will not be this kind.` };
    }
    if (scarce && price <= rec.price * 1.06) {
      const up = snap(rec.price * 1.25, stepFor(rec.price * 1.25));
      return { tone: "note", short: `Only ${stock} for about ${wanting} wanting: room to ask more`, fix: { label: `Try ${fmt(up)}`, price: up },
        line: `Only ${out} for about ${wanting} who will want ${name}. With so few to sell you only need the keenest, so there is room to ask more than the ${fmt(rec.price)} most can pay.` };
    }
    if (near(price, rec.price)) {
      return { tone: "good", short: `about ${n} in 10 walk-ins can pay this`, aside: f.grand ? "Opening day brings the fat purses: a dearer tag can sell today. Tomorrow's crowd will not be this kind." : rivalAside, fix: moreOut,
        line: `About ${n} in 10 walk-ins can pay this${s.market > 0 && price > s.market ? `, and it beats the ${fmt(s.market)} the Market's buyers pay right now` : ""}. Some will pay a good deal more: watch their hands, and ask.` };
    }
    if (price > rec.price) {
      // a few units only need a few buyers: with a nearly bare shelf a dearer tag can still sell through
      if (stock > 0 && stock <= 4 && price / rec.price < 1.32 && price > rec.price + step) {
        return { tone: "good", short: `over the ${fmt(rec.price)} most can pay, with only ${stock} to sell`, aside: rivalAside,
          line: `Over what most walk-ins can pay (about ${fmt(rec.price)}). With only ${out} you need just ${stock === 1 ? "one buyer" : `${stock} buyers`}, so a dearer tag can still sell through.` };
      }
      // one more step (or up to a seventh) over is a trade, not a mistake
      if (price <= rec.price + step || price / rec.price < 1.16) {
        return { tone: "good", short: `a touch over the ${fmt(rec.price)} most can pay`, aside: rivalAside,
          line: `A touch over what most walk-ins can pay (about ${fmt(rec.price)}). Fewer will buy, and each pays more.` };
      }
      const far = going > 0 && price / going >= 1.75;
      return { tone: far ? "warn" : "note", short: `${far ? "Far" : "Well"} over what walk-ins pay (about ${fmt(rec.price)})`, fix, aside: rivalAside,
        line: `${far ? "Far" : "Well"} over what most walk-ins can pay. About ${n} in 10 can pay ${fmt(rec.price)}; ${far ? "hardly anyone" : "fewer than that"} can pay ${fmt(price)}.` };
    }
    return { tone: "note", short: `Room to ask more: about ${fmt(rec.price)}`, fix,
      line: going > 0 && price <= going ? `No more than the going price around town. Walk-ins pay for having it here and now: about ${n} in 10 can pay ${fmt(rec.price)}.`
        : `Under what most walk-ins can pay. About ${n} in 10 can pay ${fmt(rec.price)}, so there is room to ask more.` };
  }

  // the Market's going price is all there is to go on
  const g = rec.price, r = price / g;
  if (r >= 1.75) return { tone: "warn", short: `${r >= 2.15 ? "More than double" : "Nearly double"} the going price of ${fmt(g)}`, fix: { label: `Try ${fmt(g)}`, price: g }, aside: rivalAside,
    line: `Your ${name} tag is ${r >= 2.15 ? "more than double" : "nearly double"} the going price. Most folks will walk.` };
  if (r >= 1.3) return { tone: "note", short: `Well over the going price of ${fmt(g)}`, fix: { label: `Try ${fmt(snap(g * 1.15, stepFor(g)))}`, price: snap(g * 1.15, stepFor(g)) }, aside: rivalAside,
    line: `Well over the going price of ${fmt(g)}. Only the keenest will pay it.` };
  if (r <= 0.86) return { tone: "note", short: `Well under the going price of ${fmt(g)}`, fix: { label: `Try ${fmt(g)}`, price: g },
    line: `Well under the going price of ${fmt(g)}. They will love you, and you will feel it in the till.` };
  return { tone: "good", short: price === g ? "right on the going price" : `going for about ${fmt(g)}`, aside: rivalAside, fix: moreOut,
    line: price > g ? `A little over the going price of ${fmt(g)}. Fewer will pay, each pays more.` : price < g ? `A little under the going price of ${fmt(g)}. More will pay, each pays less.` : `Right on the going price of ${fmt(g)}. A safe place to start.` };
}

/** The verdict on a shelf as it stands. */
export function shelfVerdict(front: Front, s: Shelf, dots?: GoodDots | null, today?: number): Verdict {
  const held = front.stockable.find((p) => p.good_id === s.good_id)?.held ?? 0;
  const out = Math.max(1, front.shelves.filter((x) => x.qty > 0).length);
  const wanting = Math.round(seatsFor(front.perks, front.stage5) / out);
  return tagVerdict({ good: s.good_id, price: s.price, going: s.going, rivals: s.rivals, qty: s.qty, held, history: front.history[s.good_id] ?? [], dots, today, wanting, grand: !!front.rush.grand_opening });
}
