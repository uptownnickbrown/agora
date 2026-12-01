/* One verdict on a price tag, for every screen that has an opinion about it:
   the tag sheet, the look-over before the bell and the shelf rows on the shop
   home. One set of thresholds, one sentence per case, so two screens can
   never disagree about the same tag. The server still decides every sale. */
import { bestFor, GoodDots, wouldPay } from "./memory";
import type { Front, HistoryDay, Pays, Rival, Shelf } from "./types";
import { count, fmt, goodName, snap, stepFor, unit } from "./words";

export type Tone = "good" | "warn" | "note";
export interface Fix { label: string; price?: number; qty?: number }
export interface Verdict {
  tone: Tone;
  /** the sentence, the same wherever it is shown */
  line: string;
  /** a few words for a shelf row */
  short: string;
  fix?: Fix;
  /** the Market comparison, kept as a second line when the advice came from the player's own crowd */
  aside?: string | null;
}

export interface TagFacts {
  good: string; price: number; going: number; rivals: Rival[];
  qty?: number; held?: number; history?: HistoryDay[]; dots?: GoodDots | null; today?: number;
}

/* The thresholds, as a share of the going price. A walk-in's purse sits a little above the going price, penny-pinchers a little under:
   a tenth over starts to lose the bargain hunters, a fifth over loses most of the street. */
export const OVER_TOUCH = 1.095;
export const OVER_WELL = 1.18;
export const OVER_DOUBLE = 1.75;
export const UNDER_WELL = 0.86;

/* What the town says a walk-in will pay (GET /shop/pays): the tag about six walk-ins in ten can meet. When the town has said so,
   it is the yardstick, because walk-ins pay a clear premium over the Market and a tag at the going price leaves it on the counter.
   On a server that does not say, the Market's going price is the yardstick as before. */
const SENSIBLE = new Map<string, { suggest: number; pct: number; market: number }>();
/** Remember the town's sensible tags (the shop home calls this whenever it reads them). */
export function noteSensible(pays: Pays | null) {
  SENSIBLE.clear();
  for (const g of pays?.goods ?? []) if (g.suggest > 0) SENSIBLE.set(g.good_id, { suggest: g.suggest, pct: g.can_pay_pct || 60, market: g.market_one });
}
export const sensibleFor = (good: string) => SENSIBLE.get(good) ?? null;
const inTen = (pct: number) => Math.max(1, Math.min(9, Math.round(pct / 10)));

/** How a tag sits against what walk-ins pay. */
function walkInVerdict(good: string, price: number, going: number): Verdict | null {
  const s = SENSIBLE.get(good);
  if (!s) return null;
  const to = snap(s.suggest, stepFor(s.suggest)), r = price / s.suggest, name = goodName(good).toLowerCase(), n = inTen(s.pct);
  const fix: Fix = { label: `Try ${fmt(to)}`, price: to };
  if (going > 0 && price / going >= OVER_DOUBLE) return { tone: "warn", line: `Your ${name} tag is far over what walk-ins pay. About ${n} in 10 can pay ${fmt(to)}; hardly anyone can pay this.`, short: `Far over what walk-ins pay (about ${fmt(to)})`, fix };
  if (r >= 1.14) return { tone: "warn", line: `Well over what most walk-ins can pay. About ${n} in 10 can pay ${fmt(to)}; fewer than that will pay this.`, short: `Well over what walk-ins pay (about ${fmt(to)})`, fix };
  if (r > 1.045) return { tone: "good", line: `A touch over what most walk-ins can pay (about ${fmt(to)}). Fewer will buy, and each pays more.`, short: `a touch over the ${fmt(to)} most can pay` };
  if (r >= 0.955) return { tone: "good", line: `About ${n} in 10 walk-ins can pay this${s.market > 0 && price > s.market ? `, and it beats the ${fmt(s.market)} the Market pays` : ""}. A sensible tag.`, short: `about ${n} in 10 walk-ins can pay this` };
  if (going > 0 && price <= going) return { tone: "note", line: `No more than the Market pays. Walk-ins pay for having it here and now: about ${n} in 10 can pay ${fmt(to)}.`, short: `Walk-ins would pay about ${fmt(to)}`, fix };
  return { tone: "note", line: `Under what most walk-ins can pay. About ${n} in 10 can pay ${fmt(to)}, so there is room to ask more.`, short: `Room to ask more: about ${fmt(to)}`, fix };
}

/** How a tag sits against the Market alone. */
function marketVerdict(good: string, price: number, going: number): Verdict | null {
  const town = walkInVerdict(good, price, going);
  if (town) return town;
  if (!(going > 0)) return null;
  const g = snap(going, stepFor(going)), r = price / going, name = goodName(good).toLowerCase();
  const match: Fix = { label: "Match the going price", price: g };
  if (r >= OVER_DOUBLE) {
    const how = r >= 2.15 ? "more than double" : "nearly double";
    return { tone: "warn", line: `Your ${name} tag is ${how} what the Market pays. Most folks will walk.`, short: `${how.charAt(0).toUpperCase()}${how.slice(1)} the going price of ${fmt(g)}`, fix: match };
  }
  if (r >= OVER_WELL) return { tone: "warn", line: `Well over the going price of ${fmt(g)}. Only the keenest will pay it.`, short: `Well over the going price of ${fmt(g)}`, fix: match };
  if (r >= OVER_TOUCH) return { tone: "note", line: `A touch over the going price of ${fmt(g)}. Bargain hunters will balk.`, short: `A touch over the going price of ${fmt(g)}`, fix: { label: `Match ${fmt(g)}`, price: g } };
  if (r <= UNDER_WELL) return { tone: "note", line: `Well under the going price of ${fmt(g)}. They will love you, and you will feel it in the till.`, short: `Well under the going price of ${fmt(g)}`, fix: { label: `Raise to ${fmt(g)}`, price: g } };
  if (price > g) return { tone: "good", line: `A little over the going price of ${fmt(g)}. Fewer will pay, each pays more.`, short: `going for about ${fmt(g)}` };
  if (price < g) return { tone: "good", line: `A little under the going price of ${fmt(g)}. More will pay, each pays less.`, short: `going for about ${fmt(g)}` };
  return { tone: "good", line: `Right on the going price of ${fmt(g)}. A safe place to start.`, short: `right on the going price` };
}

/** The verdict on one tag. */
export function tagVerdict(f: TagFacts): Verdict {
  const { good, price, going, rivals } = f;
  const name = goodName(good).toLowerCase();
  const market = marketVerdict(good, price, going);
  const cheapest = rivals[0];

  // 1. your own crowd, when a recent rush drew it: what THEY would have paid beats what the Market pays
  const d = f.dots;
  if (d && d.crowd.length >= 4 && (f.today == null || f.today - d.day <= 2)) {
    const n = d.crowd.length, stock = f.qty && f.qty > 0 ? f.qty : 0;
    const best = bestFor(d.crowd, stock), k = wouldPay(d.crowd, price);
    const aside = market ? market.line : null;
    const out = stock > 0 ? `you have ${count(good, stock)} out` : "";
    if (best.price > 0 && price < best.price * 0.92 && best.revenue > price * Math.min(stock || Infinity, d.crowd.filter(([b]) => b >= price).reduce((s, [, q]) => s + q, 0)) * 1.05) {
      return {
        tone: "note", aside, short: `Could ask ${fmt(best.price)}: ${best.buyers} of your last ${n} would pay it`,
        line: `${n} wanted ${name} at your last rush${out ? ` and ${out}` : ""}. ${best.buyers} of them would have paid ${fmt(best.price)}: you can go higher.`,
        fix: { label: `Try ${fmt(best.price)}`, price: best.price },
      };
    }
    if (best.price > 0 && price > best.price * 1.08 && k < n / 2) {
      return {
        tone: k === 0 ? "warn" : "note", aside, short: k === 0 ? `None of your last ${n} would pay this` : `Only ${k} of your last ${n} would pay this`,
        line: k === 0 ? `Nobody at your last rush would have paid ${fmt(price)} for ${name}. The best steady tag was ${fmt(best.price)}.`
          : `Only ${k} of the ${n} who wanted ${name} at your last rush would have paid ${fmt(price)}. The best steady tag was ${fmt(best.price)}.`,
        fix: { label: `Try ${fmt(best.price)}`, price: best.price },
      };
    }
    if (k > 0 && !(market && market.tone === "warn" && k < n / 2)) {
      const close = best.price > 0 && Math.abs(price - best.price) <= best.price * 0.08;
      return { tone: "good", aside, short: `${k} of your last ${n} would pay this`, line: `${k} of the ${n} who wanted ${name} at your last rush would have paid ${fmt(price)}.${close ? " That is close to the best that crowd had in it." : ""}` };
    }
  }

  // 2. far over the Market, unless this shop's own recent days say its crowd pays it (the ruler shows "23 of 31 paid
  //    this much yesterday" right under the warning, so the warning must not contradict it)
  if (market && market.tone === "warn") {
    const proof = (f.history ?? []).filter((h) => h.price >= price && h.sold >= 5 && h.sold / (h.sold + h.walked) >= 0.6
      && (f.today == null || f.today - h.day <= 2)).sort((a, b) => b.day - a.day)[0];
    if (proof && !(going > 0 && price / going >= OVER_DOUBLE)) {
      return { tone: "good", aside: null, short: `${proof.sold} of ${proof.sold + proof.walked} paid ${fmt(proof.price)} lately`,
        line: `Over what most walk-ins in town pay, but your own crowd pays it: ${proof.sold} of ${proof.sold + proof.walked} paid ${fmt(proof.price)} ${f.today != null && f.today - proof.day === 1 ? "yesterday" : "lately"}.` };
    }
    return market;
  }

  // 3. a classmate is cheaper
  if (cheapest && cheapest.price < price) {
    return { tone: "note", line: `${cheapest.name} sells ${name} at ${fmt(cheapest.price)}. Anyone shopping around will say so.`, short: `${cheapest.name} sells at ${fmt(cheapest.price)}`, fix: { label: `Match ${fmt(cheapest.price)}`, price: cheapest.price } };
  }

  // 4. a day on record that did better at a higher tag
  const tried = (f.history ?? []).filter((h) => h.sold + h.walked > 0);
  const near = tried.filter((h) => Math.abs(h.price - price) <= stepFor(going || price)).sort((a, b) => b.day - a.day)[0];
  const higher = tried.filter((h) => h.price > price).sort((a, b) => b.sold * b.price - a.sold * a.price)[0];
  // (never a tag this same verdict would then call well over: two fixes must not send the player back and forth)
  const higherOk = higher && marketVerdict(good, higher.price, going)?.tone !== "warn";
  if (near && higher && higherOk && higher.sold * higher.price > near.sold * near.price * 1.05 && !(market && market.tone === "note" && price > going)) {
    return { tone: "note", line: `You took more on the day you asked ${fmt(higher.price)}: ${higher.sold} paid it.`, short: `You took more at ${fmt(higher.price)}`, fix: { label: `Try ${fmt(higher.price)}`, price: higher.price } };
  }

  // 5. a touch over, or well under
  if (market && market.tone === "note") return market;

  // 6. nearly bare with more in the pack
  if (f.qty != null && f.held != null && f.qty > 0 && f.qty <= 3 && f.held > 0) {
    return { tone: "note", line: `Only ${count(good, f.qty)} out. You are carrying ${f.held} more.`, short: `Only ${f.qty} out, ${f.held} more in your pack`, fix: { label: `Put all ${f.qty + f.held} out`, qty: f.qty + f.held } };
  }

  if (cheapest && price < cheapest.price && market) return { tone: "good", line: `Cheapest on the Row, and ${market.line.charAt(0).toLowerCase()}${market.line.slice(1)}`, short: "cheapest on the Row" };
  return market ?? { tone: "good", line: `Tagged and ready, priced per ${unit(good)}.`, short: "sold by the tag" };
}

/** The verdict on a shelf as it stands. */
export function shelfVerdict(front: Front, s: Shelf, dots?: GoodDots | null, today?: number): Verdict {
  const held = front.stockable.find((p) => p.good_id === s.good_id)?.held ?? 0;
  return tagVerdict({ good: s.good_id, price: s.price, going: s.going, rivals: s.rivals, qty: s.qty, held, history: front.history[s.good_id] ?? [], dots, today });
}
