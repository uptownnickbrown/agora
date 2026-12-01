/* One verdict on a price tag, for every screen that has an opinion about it:
   the tag sheet, the look-over before the bell and the shelf rows on the shop
   home. One set of thresholds, one sentence per case, so two screens can
   never disagree about the same tag. The server still decides every sale. */
import { bestFor, GoodDots, wouldPay } from "./memory";
import type { Front, HistoryDay, Rival, Shelf } from "./types";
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

/** How a tag sits against the Market alone. */
function marketVerdict(good: string, price: number, going: number): Verdict | null {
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

  // 2. far over the Market
  if (market && market.tone === "warn") return market;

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
