/* One opinion about a price tag, for every screen that has one: the tag sheet,
   the look-over before the bell, the shelf rows on the shop home, the counter
   and the practice door on the reveal.

   THE TRUST RULE: this side computes no tag of its own. There is ONE
   recommendation per shelf and it is the server's (`shelves[].suggest`,
   `stockable[].suggest`, or `rec`): a tag, a one-line `basis` and a
   `confidence`. Every screen shows that tag and that line. When the server
   says "too_few" (under five customers, or under four units out) no sweet
   spot is claimed and the only numbers are the two live Market ones: "the
   Market pays N" (its best buyer, what you can sell for now) and "stalls sell
   at N" (its cheapest stall, what a shopper can buy for now). Never
   yesterday's close, never a midpoint called "the Market price".
   The server still decides every sale. */
import type { GoodDots } from "./memory";
import type { Front, HistoryDay, MarketNow, Pays, Rival, Shelf, Suggest } from "./types";
import { count, fmt, goodName, seatsFor, stepFor, unit } from "./words";

export type Tone = "good" | "warn" | "note";
export interface Fix { label: string; price?: number; qty?: number }
export interface Verdict {
  tone: Tone;
  /** the sentence, the same wherever it is shown */
  line: string;
  /** a few words for a shelf row */
  short: string;
  fix?: Fix;
  /** a second, smaller line: something true that is not a reason to move the tag (a cheaper classmate, the Market's numbers) */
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

/* What the town says a walk-in will pay (GET /shop/pays): used only when the shop screen has no recommendation for a good. */
const SENSIBLE = new Map<string, { suggest: number; pct: number }>();
/** Remember the town's sensible tags (the shop home calls this whenever it reads them). */
export function noteSensible(pays: Pays | null) {
  SENSIBLE.clear();
  for (const g of pays?.goods ?? []) if (g.suggest > 0) SENSIBLE.set(g.good_id, { suggest: g.suggest, pct: g.can_pay_pct || 60 });
}
export const sensibleFor = (good: string) => SENSIBLE.get(good) ?? null;
/* The town's ONE recommendation per shelf, and the two live Market numbers beside it, as GET /shop/front last sent them. */
const SUGGEST = new Map<string, Suggest>();
const MARKET = new Map<string, { pays: number | null; asks: number | null }>();
export function noteSuggest(front: Pick<Front, "shelves" | "stockable"> | null) {
  SUGGEST.clear(); MARKET.clear();
  for (const s of [...(front?.stockable ?? []), ...(front?.shelves ?? [])]) {
    if (s.suggest && (s.suggest.tag > 0 || s.suggest.confidence === "too_few")) SUGGEST.set(s.good_id, s.suggest);
    noteMarket(s.good_id, s);
  }
}
/** Keep the live Market numbers for a good (from any payload that carries them). */
export function noteMarket(good: string, m: MarketNow | null | undefined) {
  if (!m || (m.market_pays == null && m.market_asks == null)) return;
  MARKET.set(good, { pays: m.market_pays ?? null, asks: m.market_asks ?? null });
}
export const suggestFor = (good: string) => SUGGEST.get(good) ?? null;
/** The two live Market numbers for a good, or null when no payload has carried them (then the Market is not quoted at all). */
export const marketFor = (good: string) => MARKET.get(good) ?? null;
/** "the Market pays 218, stalls sell at 290": the two live numbers in the town's words; "" when neither is known. */
export function marketWords(good: string, m: { pays: number | null; asks: number | null } | null = marketFor(good)): string {
  if (!m) return "";
  const bits = [m.pays != null ? `the Market pays ${fmt(m.pays)}` : "no buyer stands in the Market right now", m.asks != null ? `stalls sell at ${fmt(m.asks)}` : "no stall is selling"];
  return m.pays == null && m.asks == null ? "" : bits.join(", ");
}
const inTen = (pct: number) => Math.max(1, Math.min(9, Math.round(pct / 10)));
const cap1 = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** The last crowd for a good, as the reveal drew it (kept for the dry run, which replays the same faces). */
export function crowdToday(d: GoodDots | null | undefined, _going: number, today?: number): [number, number][] | null {
  if (!d || d.crowd.length < 5 || (today != null && today - d.day > 2)) return null;
  return [...d.crowd].sort((a, b) => b[0] - a[0]);
}

export interface Rec {
  price: number;
  /** where it came from: the town's recommendation, or (too few customers to tell) a live Market number */
  basis: "crowd" | "town" | "market";
  /** the server's one-line reason, shown as sent */
  line?: string | null;
  confidence?: Suggest["confidence"];
  crowd?: [number, number][];
  bold?: number | null;
}

/** THE recommended tag for a shelf: the server's, as sent. Nothing is worked out here. */
export function recommend(f: Pick<TagFacts, "good" | "going" | "qty" | "dots" | "today">): Rec | null {
  const town = SUGGEST.get(f.good), m = MARKET.get(f.good);
  if (town && town.confidence !== "too_few" && town.tag > 0) return { price: town.tag, basis: "town", line: town.basis || town.line || null, confidence: town.confidence ?? null };
  const live = m?.asks ?? m?.pays ?? null;
  if (town && town.confidence === "too_few") {
    const p = town.tag > 0 ? town.tag : live;
    return p ? { price: p, basis: "market", line: town.basis || town.line || null, confidence: "too_few" } : null;
  }
  const s = SENSIBLE.get(f.good);
  if (s) return { price: s.suggest, basis: "town" };
  return live ? { price: live, basis: "market" } : null;
}

/** Tags this close to the recommendation are the same advice: one step either way, or 6%. */
const near = (price: number, rec: number) => Math.abs(price - rec) <= Math.max(stepFor(rec), rec * 0.06);

/** The verdict on one tag: how it sits against the server's one recommendation and the two live Market numbers. */
export function tagVerdict(f: TagFacts): Verdict {
  const { good, price, rivals } = f;
  const name = goodName(good).toLowerCase(), stock = f.qty && f.qty > 0 ? f.qty : 0;
  const rec = recommend(f), m = marketFor(good), mw = marketWords(good, m);
  const cheapest = rivals[0];
  // a cheaper classmate is worth knowing about and is never, by itself, a reason to cut the tag: only the shoppers-around ask
  const rivalAside = cheapest && cheapest.price < price ? `${cheapest.name} sells ${name} at ${fmt(cheapest.price)}. Anyone shopping around will ask you to match it; most walk-ins will not have looked.` : null;
  const marketAside = mw ? `Right now ${mw}.` : null;
  const moreOut: Fix | undefined = f.qty != null && f.held != null && f.qty > 0 && f.qty <= 3 && f.held > 0 ? { label: `Put all ${f.qty + f.held} out`, qty: f.qty + f.held } : undefined;
  if (!rec) return { tone: "good", line: `Tagged and ready, priced per ${unit(good)}.${marketAside ? ` ${marketAside}` : ""}`, short: "sold by the tag", aside: rivalAside };
  const fix: Fix = { label: `Try ${fmt(rec.price)}`, price: rec.price };
  const out = stock > 0 ? `${count(good, stock)} out` : "";

  // under what the Market's own buyers pay: the lane would take these off you for more
  if (m?.pays != null && price < m.pays) {
    const to = Math.max(rec.price, m.pays);
    // Pip's tag is fixed for the day; when the Market has since climbed past it, the button names the Market's number as the Market's, never as a new tag from Pip
    const past = rec.basis === "town" && m.pays > rec.price;
    return { tone: "warn", short: `Under the ${fmt(m.pays)} the Market pays`, fix: { label: past ? `Match the Market: ${fmt(to)}` : `Try ${fmt(to)}`, price: to }, aside: rivalAside,
      line: `The Market pays ${fmt(m.pays)} for ${name} right now, more than this tag.${past ? ` It has climbed past Pip's ${fmt(rec.price)} since the morning.` : ""} Walk-ins will pay at least that, and the lane would too.` };
  }

  if (rec.basis === "town") {
    const sens = SENSIBLE.get(good);
    const why = rec.line || (sens ? `About ${inTen(sens.pct)} in 10 walk-ins can pay ${fmt(rec.price)}.` : `${fmt(rec.price)} is the tag Pip would put on it.`);
    const sug = SUGGEST.get(good), step = stepFor(rec.price);
    const lead = rec.confidence === "lead" || rec.confidence === "rough";
    if (near(price, rec.price)) {
      // "right where Pip would put it" only when it IS Pip's tag; a step off says by how much, with his tag one tap away
      const off = price - rec.price;
      return { tone: "good", short: off === 0 ? (lead ? "on Pip's tag, from one crowd" : "right where Pip would put it") : `${fmt(Math.abs(off))} ${off < 0 ? "under" : "over"} Pip's ${fmt(rec.price)}`, fix: off === 0 ? moreOut : fix,
        aside: f.grand ? "Opening day brings the fat purses: a dearer tag can sell today. Tomorrow's crowd will not be this kind." : rivalAside ?? marketAside,
        line: cap1(why) };
    }
    // the town worked its tag out for `sug.qty` units: with far fewer out, a dearer tag can sell to the keenest few (no new number is claimed)
    const fewer = !!sug && stock > 0 && sug.qty > stock && (stock <= 2 || stock <= sug.qty * 0.6);
    if (price > rec.price && fewer && price / rec.price <= 1.7) {
      return { tone: "good", short: `over Pip's ${fmt(rec.price)}, with only ${stock} to sell`, aside: rivalAside,
        line: `Pip's ${fmt(rec.price)} is the tag for a shelf of ${sug!.qty}. With only ${out} you need just ${stock === 1 ? "your keenest customer" : `your ${stock} keenest customers`}, so a dearer tag can still sell.` };
    }
    // Opening day: the first crowd is a kind one. Never call a tag too dear here that the till will praise ten minutes later.
    if (f.grand && price > rec.price && price / rec.price <= 1.8) {
      return { tone: "good", short: "dear for an everyday crowd, fair game on opening day", aside: rivalAside,
        line: `Dearer than Pip's everyday tag of ${fmt(rec.price)}. Opening day brings the fat purses, so it may well sell. Tomorrow's crowd will not be this kind.` };
    }
    if (price > rec.price) {
      if (price <= rec.price + step || price / rec.price < 1.16) {
        return { tone: "good", short: `a touch over Pip's ${fmt(rec.price)}`, aside: rivalAside,
          line: `A touch over Pip's ${fmt(rec.price)}. Fewer will buy, and each pays more. ${cap1(why)}` };
      }
      const far = m?.asks != null && price > m.asks * 1.6;
      return { tone: far ? "warn" : "note", short: far ? `Far over what stalls sell at (${fmt(m!.asks!)})` : `Well over Pip's ${fmt(rec.price)}`, fix, aside: rivalAside ?? marketAside,
        line: far ? `Stalls sell ${name} at ${fmt(m!.asks!)}, and ${fmt(price)} is far over that. Hardly anyone will pay it. ${cap1(why)}` : `Well over Pip's ${fmt(rec.price)}. ${cap1(why)}` };
    }
    return { tone: "note", short: `Room to ask more: Pip says ${fmt(rec.price)}`, fix, aside: marketAside,
      line: `Under Pip's ${fmt(rec.price)}, so there is room to ask more. ${cap1(why)}` };
  }

  // too few customers to tell: the live Market numbers are all there is to go on
  const few = rec.line || `Too few customers to tell yet${mw ? `. Right now ${mw}` : ""}.`;
  const asks = m?.asks ?? null;
  if (asks != null && price > asks * 1.6) {
    return { tone: "warn", short: `Far over what stalls sell at (${fmt(asks)})`, fix, aside: rivalAside,
      line: `Stalls sell ${name} at ${fmt(asks)}, and ${fmt(price)} is far over that. Most folks will walk. ${cap1(few)}` };
  }
  if (near(price, rec.price)) {
    const off = price - rec.price;
    return { tone: "good", short: off !== 0 ? `${fmt(Math.abs(off))} ${off < 0 ? "under" : "over"} ${asks != null && rec.price === asks ? "what stalls sell at" : "Pip's tag"} (${fmt(rec.price)})` : asks != null && price === asks ? `what stalls sell at (${fmt(asks)})` : "on Pip's tag", aside: rivalAside, fix: off < 0 ? fix : moreOut, line: cap1(few) };
  }
  // over the stalls but inside the band: walk-ins pay more than the Market for having it here and now, so this is never "too dear",
  // and with too few customers to tell there is no tag to send the player DOWN to (never toward the stall price)
  if (asks != null && price > asks) {
    const bit = price <= asks * 1.15;
    return { tone: "good", short: `${bit ? "a little " : ""}over the ${fmt(asks)} stalls sell at`, aside: rivalAside, fix: moreOut,
      line: `${bit ? "A little over" : "Over"} the ${fmt(asks)} stalls sell at. Walk-ins pay something for having it here and now, so it can sell.${stock > 0 && stock <= 3 ? ` With only ${out} you need just ${stock === 1 ? "your keenest customer" : `your ${stock} keenest`}.` : ""} The next rush draws the dots that tell.` };
  }
  if (price < rec.price) {
    return { tone: "note", short: `Under Pip's ${fmt(rec.price)}`, fix, aside: rivalAside, line: `Under ${fmt(rec.price)}, so there is room to ask more. ${cap1(few)}` };
  }
  return { tone: "good", short: asks != null ? `at or under the ${fmt(asks)} stalls sell at` : "too few customers to tell", aside: rivalAside, fix: moreOut,
    line: asks != null ? `No dearer than a stall, so it should sell. ${cap1(few)}` : cap1(few) };
}

/** The verdict on a shelf as it stands. */
export function shelfVerdict(front: Front, s: Shelf, dots?: GoodDots | null, today?: number): Verdict {
  const held = front.stockable.find((p) => p.good_id === s.good_id)?.held ?? 0;
  const out = Math.max(1, front.shelves.filter((x) => x.qty > 0).length);
  const wanting = Math.round(seatsFor(front.perks, front.stage5) / out);
  return tagVerdict({ good: s.good_id, price: s.price, going: s.going, rivals: s.rivals, qty: s.qty, held, history: front.history[s.good_id] ?? [], dots, today, wanting, grand: !!front.rush.grand_opening });
}
