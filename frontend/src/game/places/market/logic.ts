/* Market Square: pure helpers. Everything the lane previews before the server
   speaks is worked out here from the lane payload, so it can be tested on
   fixtures and so the Lab's pretend market can share the same arithmetic. */
import type { Face, Lane, LaneRow, Side } from "./types";

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/* ───────── words ───────── */

const UNITS: Record<string, [string, string]> = {
  grain: ["sack", "sacks"], wood: ["bundle", "bundles"], wool: ["fleece", "fleeces"], fish: ["fish", "fish"],
  ore: ["lump", "lumps"], herbs: ["bunch", "bunches"], flour: ["sack", "sacks"], lumber: ["plank", "planks"],
  cloth: ["bolt", "bolts"], medicine: ["vial", "vials"], iron: ["bar", "bars"], bread: ["loaf", "loaves"],
  garments: ["garment", "garments"], tapestries: ["tapestry", "tapestries"], tools: ["tool kit", "tool kits"],
  glowdye: ["jar", "jars"],
};
/** "loaf" / "loaves" */
export const unit = (good: string, n: number) => (UNITS[good] ?? ["unit", "units"])[n === 1 ? 0 : 1];
/** "3 loaves" */
export const count = (good: string, n: number) => `${n} ${unit(good, n)}`;
export const ord = (n: number) => {
  const t = n % 100, o = n % 10;
  return `${n}${t >= 11 && t <= 13 ? "th" : o === 1 ? "st" : o === 2 ? "nd" : o === 3 ? "rd" : "th"}`;
};
export const first = (name: string) => name.split(" ")[0];
/** Names as they fit under a stall. */
export const shortName = (name: string) => name.replace("Grandmother", "Granny");
const TITLES = /^(Old|Big|Little|Mother|Father|Brother|Sister|Master|Mistress|Professor|Granny|Grandmother|Dusty|Captain|Widow|Uncle|Aunt|Mrs?\.?|Lord|Lady)$/;
/** What you would call them across a counter: "Tam" for Old Tam, "Priya" for Priya N. */
export const nick = (name: string) => {
  const w = name.split(" ").filter(Boolean);
  return w.length > 1 && TITLES.test(w[0]) ? w.slice(1).join(" ") : w[0] ?? name;
};
export const fmt = (n: number) => Math.round(n).toLocaleString();
export function ago(secs: number): string {
  if (secs < 50) return "just now";
  if (secs < 3300) return `${Math.max(1, Math.round(secs / 60))} min ago`;
  return `${Math.max(1, Math.round(secs / 3600))} hr ago`;
}

export const TAGS: Record<string, { label: string; tone: "gold" | "sage" | "terra" | "forest" | "rose"; line: string }> = {
  festival: { label: "Festival", tone: "gold", line: "Festival crowds are in town and paying more." },
  lull: { label: "Quiet spell", tone: "forest", line: "A quiet spell. Fewer folk are buying." },
  drought: { label: "Drought", tone: "terra", line: "The drought has made this scarce and dear." },
  bumper: { label: "Bumper crop", tone: "sage", line: "A bumper crop. There is plenty about, and it is cheap." },
  ceiling: { label: "Price cap", tone: "rose", line: "The Crown has capped this price." },
  floor: { label: "Price floor", tone: "rose", line: "The Crown has set a lowest price." },
  tax: { label: "Taxed", tone: "rose", line: "The Crown takes a cut of every sale." },
  subsidy: { label: "Subsidy", tone: "sage", line: "The Crown pays makers a bonus for every one they gather or craft." },
};

/* A spell that has just ended is news too, and it pushes the other way. */
export const OVER: Record<string, { label: string; tone: "gold" | "sage" | "terra" | "forest" | "rose"; dir: "up" | "down" | null; title: string; art: string; line: string }> = {
  drought: { label: "Drought over", tone: "sage", dir: "down", title: "The rains are back", art: "/assets/town/rain_sm.webp",
    line: "The drought is over. More is coming in again, so sellers are cutting prices to find buyers." },
  festival: { label: "Festival over", tone: "forest", dir: "down", title: "The festival crowds have gone home", art: "/assets/town/day_sm.webp",
    line: "The festival is over. With fewer buyers about, sellers are coming down." },
  lull: { label: "Buyers are back", tone: "gold", dir: "up", title: "The quiet spell is over", art: "/assets/town/day_sm.webp",
    line: "The quiet spell is over. The buyers are back, and paying more." },
  bumper: { label: "Glut over", tone: "terra", dir: "up", title: "The bumper crop is used up", art: "/assets/town/day_sm.webp",
    line: "The bumper crop is used up. There is less about, so it costs more again." },
  ceiling: { label: "Cap lifted", tone: "sage", dir: "up", title: "The Crown lifts its price cap", art: "/assets/events/decree.png",
    line: "The Crown has lifted its price cap, so stalls are free to ask more." },
  floor: { label: "Floor lifted", tone: "sage", dir: "down", title: "The Crown lifts its price floor", art: "/assets/events/decree.png",
    line: "The Crown has lifted its price floor, so stalls are free to ask less." },
  tax: { label: "Tax lifted", tone: "sage", dir: null, title: "The Crown lifts its tax", art: "/assets/events/decree.png",
    line: "The Crown tax is gone. Sellers keep every copper again." },
  subsidy: { label: "Bonus ended", tone: "rose", dir: null, title: "The Crown bonus has ended", art: "/assets/events/decree.png",
    line: "The Crown bonus has ended. Makers earn only what the buyer pays." },
};
for (const [k, o] of Object.entries(OVER)) TAGS[`over:${k}`] = { label: o.label, tone: o.tone, line: o.line };

/* What is made from what (backend/app/template.py). The market only needs it
   to say why flour and bread move when it is grain the weather touched. */
export const MADE_FROM: Record<string, string[]> = {
  flour: ["grain"], lumber: ["wood"], cloth: ["wool"], bread: ["flour"], garments: ["cloth"], medicine: ["herbs"],
  tapestries: ["cloth"], iron: ["ore"], tools: ["iron", "lumber"], glowdye: ["herbs", "ore"],
};
/** Everything made from `good`, at any remove, nearest first: grain gives flour, then bread. */
export function downstreamOf(good: string): string[] {
  const out: string[] = [];
  let front = [good];
  while (front.length) {
    const next = Object.keys(MADE_FROM).filter((g) => MADE_FROM[g].some((s) => front.includes(s)) && !out.includes(g) && g !== good);
    out.push(...next);
    front = next;
  }
  return out;
}
/** "grain", "grain and flour", "grain, flour and bread" */
export const listOf = (words: string[]) => (words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

export const TIERS: { id: string; title: string }[] = [
  { id: "raw", title: "From the land" },
  { id: "processed", title: "From the workshop" },
  { id: "finished", title: "Finished wares" },
];


/* ───────── reading a lane ───────── */

export const rowKey = (side: Side, r: LaneRow) => `${side}:${r.owner.id ?? r.owner.name}:${r.price}`;
/** One person, however many piles they have out. */
export const ownerKey = (o: Face) => `${o.kind}:${o.id ?? o.name}`;

/** Levels of one side with the viewer's own orders taken out (the engine
    never matches you with yourself). */
function levelsWithoutMine(lane: Lane, which: "asks" | "bids"): [number, number][] {
  const mineSide: Side = which === "asks" ? "sell" : "buy";
  const mine = new Map<number, number>();
  for (const o of lane.my_orders) if (o.side === mineSide) mine.set(o.price, (mine.get(o.price) ?? 0) + o.remaining);
  return lane.curve[which]
    .map(([p, q]) => [p, q - (mine.get(p) ?? 0)] as [number, number])
    .filter(([, q]) => q > 0);
}

/** The people you would deal with, best first: the named rows, then the rest
    of the book as anonymous levels so a big order still previews honestly. */
export function counterparts(lane: Lane, side: Side): LaneRow[] {
  const sell = side === "sell";
  const rows = (sell ? lane.buyers : lane.stalls).filter((r) => !r.owner.mine);
  const levels = levelsWithoutMine(lane, sell ? "bids" : "asks");
  if (!rows.length) {
    return levels.map(([price, qty]) => ({ owner: anon(sell), price, qty }));
  }
  const last = rows[rows.length - 1].price;
  const beyond = levels.filter(([p]) => (sell ? p < last : p > last));
  return rows.concat(beyond.map(([price, qty]) => ({ owner: anon(sell), price, qty })));
}
const anon = (sell: boolean): Face => ({
  name: sell ? "someone further down the queue" : "a stall further up the lane",
  kind: sell ? "townsfolk" : "caravan", portrait: null,
});

/** Where a new stall (or wanted sign) at `price` would stand among the others. */
export function queueSpot(lane: Lane, side: Side, price: number): { pos: number; ahead: number } {
  const sell = side === "sell";
  const rows = (sell ? lane.stalls : lane.buyers).filter((r) => !r.owner.mine);
  // a townsperson with three piles at three prices is one place in the line, not three
  const pos = new Set(rows.filter((r) => (sell ? r.price <= price : r.price >= price)).map((r) => ownerKey(r.owner))).size + 1;
  const ahead = levelsWithoutMine(lane, sell ? "asks" : "bids")
    .filter(([p]) => (sell ? p <= price : p >= price))
    .reduce((n, [, q]) => n + q, 0);
  return { pos, ahead };
}

/** An honest guess at whether a waiting stall or sign deals before tonight's
    close: how far the price sits from where deals happen now (the keen crowd
    walks about a fifth of the way toward you in a day), and how much of
    today's remaining trade is queued ahead of you. */
export function chanceToday(lane: Lane, side: Side, price: number, ahead: number, secsToClose?: number | null): number {
  const sell = side === "sell";
  const ref = (sell ? lane.best_buy : lane.best_sell) ?? lane.going;
  const d = Math.max(0, sell ? (price - ref) / ref : (ref - price) / ref);
  const left = clamp((secsToClose ?? 43200) / 86400, 0.03, 1);
  const elapsed = Math.max(0.15, 1 - left);
  const past = lane.history.slice(-5).map((h) => h.volume);
  const usual = past.length ? past.reduce((a, b) => a + b, 0) / past.length : 0;
  const perDay = Math.max(lane.today.volume / elapsed, usual, 2);
  const flow = Math.max(1, perDay * left);
  const reach = Math.pow(1 - clamp(d / 0.3, 0, 1), 1.4);
  const queue = Math.exp(-ahead / flow);
  return clamp(0.96 * reach * queue, 0.02, 0.96);
}
export function chanceWord(p: number): { word: string; tone: "forest" | "gold" | "terra" | "rose" } {
  if (p >= 0.85) return { word: "Almost sure", tone: "forest" };
  if (p >= 0.6) return { word: "Good odds", tone: "forest" };
  if (p >= 0.35) return { word: "Coin flip", tone: "gold" };
  if (p >= 0.12) return { word: "A long shot", tone: "terra" };
  return { word: "Not today", tone: "rose" };
}

/* ───────── the plan: what this price and quantity would do ───────── */

export interface PlanFill { row: LaneRow; qty: number }
export interface Plan {
  side: Side; qty: number; price: number;
  /** who deals at once, in order, at THEIR price */
  fills: PlanFill[];
  filled: number;
  /** coppers that change hands at once (always positive) */
  gross: number;
  /** what the purse does right now: + for a sale (net of tax), - for a purchase and for coppers set aside */
  purse: number;
  /** the part that waits */
  rest: { qty: number; price: number; pos: number; ahead: number; chance: number } | null;
  kind: "now" | "rest" | "mixed";
  /** why the button will not go, in a friendly sentence */
  block: string | null;
}

export function makePlan(lane: Lane, side: Side, qty: number, price: number, coins: number, secsToClose?: number | null): Plan {
  const sell = side === "sell";
  const fills: PlanFill[] = [];
  let rem = qty, gross = 0;
  for (const row of counterparts(lane, side)) {
    if (rem <= 0) break;
    if (sell ? row.price < price : row.price > price) break;
    const q = Math.min(rem, row.qty);
    fills.push({ row, qty: q });
    gross += q * row.price;
    rem -= q;
  }
  const filled = qty - rem;
  let rest: Plan["rest"] = null;
  if (rem > 0) {
    const spot = queueSpot(lane, side, price);
    // a big pile has to wait for more than one buyer: count most of it as queue
    rest = { qty: rem, price, ...spot, chance: chanceToday(lane, side, price, spot.ahead + (rem - 1) * 0.6, secsToClose) };
  }
  const { tax, subsidy } = lane.rules;
  const purse = sell ? gross - filled * (tax || 0) + filled * (subsidy || 0) : -(gross + (rest ? rest.qty * price : 0));
  let block: string | null = null;
  const name = lane.name.toLowerCase();
  if (sell && lane.held < qty) {
    block = lane.held === 0 ? `Your pack has no ${name} to sell.` : `You only have ${count(lane.good_id, lane.held)} in your pack.`;
  } else if (!sell && -purse > coins) {
    block = `That takes ${fmt(-purse)} coppers and your purse holds ${fmt(coins)}.`;
  } else {
    // nobody deals with themselves: the server refuses a price that crosses your own sign or stall
    const own = lane.my_orders.filter((o) => o.side !== side).map((o) => o.price);
    if (own.length) {
      const edge = sell ? Math.max(...own) : Math.min(...own);
      if (sell ? price <= edge : price >= edge) {
        block = sell
          ? `Your own sign offers ${edge} for ${name}, so selling at ${price} would be selling to yourself. Take the sign down first, or ask more than ${edge}.`
          : `Your own stall sells ${name} at ${edge}, so offering ${price} would be buying from yourself. Pack the stall up first, or offer less than ${edge}.`;
      }
    }
  }
  return { side, qty, price, fills, filled, gross, purse, rest, kind: rest ? (filled ? "mixed" : "rest") : "now", block };
}

/** The orders that buy exactly what the button quotes. The town sets a buy
    aside at its top price (qty x the most you will pay) before it walks the
    stalls, so one order can need more than the walked cost on the button
    (2 flour at 123 and 130 is 253 to pay, but 260 to set aside). When the
    purse sits between the two, buy stall by stall at each stall's own price:
    every hold is then exactly what that step costs, and the button stays true.
    null when one order is fine. */
export function buySteps(plan: Plan, coins: number): { qty: number; price: number }[] | null {
  if (plan.side !== "buy" || plan.block || plan.qty * plan.price <= coins) return null;
  const steps: { qty: number; price: number }[] = [];
  const add = (qty: number, price: number) => {
    const last = steps[steps.length - 1];
    if (last && last.price === price) last.qty += qty; else steps.push({ qty, price });
  };
  for (const f of plan.fills) add(f.qty, f.row.price);
  if (plan.rest) add(plan.rest.qty, plan.rest.price);
  return steps.length > 1 ? steps : null;
}

/** The price at which the whole quantity deals at once (the simplest path). */
export function bestInstant(lane: Lane, side: Side, qty: number): number {
  const rows = counterparts(lane, side);
  if (!rows.length) return lane.going;
  let rem = qty;
  for (const row of rows) {
    rem -= row.qty;
    if (rem <= 0) return row.price;
  }
  // The lane cannot take that many at once. Do not chase the scrap dealer (or
  // the dearest caravan) by default: deal with everyone within reach of the
  // best price and let the rest wait there.
  const best = rows[0].price;
  let p = best;
  for (const row of rows) {
    if (side === "sell" ? row.price < best * 0.6 : row.price > best * 1.4) break;
    p = row.price;
  }
  return p;
}

/** A sensible first pile to sell: what the keenest few buyers will take at a
    fair price (within a seventh of the best offer; on cheap goods, within one
    copper of it), never more than the pack holds. A pile that would come out
    smaller than a handful is rounded up to five when five still fetch a
    decent price. With nobody asking, a handful. */
export function fairQty(lane: Lane): number {
  const held = lane.held;
  if (held <= 1) return 1;
  const rows = counterparts(lane, "sell");
  if (!rows.length) return Math.min(5, held);
  const best = rows[0].price;
  const least = Math.min(best * 0.86, best - 1) - 0.5;
  let n = 0;
  for (const r of rows.slice(0, 4)) {
    if (r.price < least) break;
    n += r.qty;
  }
  if (n < 5 && held >= 5) {
    // would the fifth one still go for most of the best price?
    let seen = 0;
    for (const r of rows) {
      seen += r.qty;
      if (seen >= 5) { if (r.price >= best * 0.7 - 0.5) n = 5; break; }
    }
  }
  return clamp(n, 1, held);
}

/** The ruler's reach for this lane: far enough down to walk the whole queue,
    far enough up to dream, and never past a Crown decree. */
export function rulerSpan(lane: Lane): { lo: number; hi: number; px: number; label: number } {
  const g = Math.max(1, lane.going);
  const lo = lane.rules.floor ?? Math.max(1, Math.floor(g * 0.12));
  const hi = lane.rules.ceiling ?? Math.ceil(g * 2.5) + 3;
  const px = g < 30 ? 24 : g < 80 ? 14 : g < 180 ? 9 : 7;
  const label = [1, 2, 5, 10, 20, 50].find((s) => s * px >= 44) ?? 50;
  return { lo, hi: Math.max(hi, lo + 1), px, label };
}

/* ───────── friendly refusals ───────── */

export function friendly(detail: string, lane: Lane): string {
  const d = (detail || "").trim();
  const name = lane.name.toLowerCase();
  if (/licen[cs]e/i.test(d)) return `Selling ${name} takes a Crown licence. They go under the hammer at the Auction Ring.`;
  if (/yourself/i.test(d)) return cap(d);
  if (/not (yet )?traded/i.test(d)) return `${lane.name} is not traded in town yet.`;
  if (/world has ended/i.test(d)) return "The semester is over and the market has closed for good.";
  if (/(insufficient|not enough|afford).*(coin|copper)|coins?\b.*short/i.test(d)) {
    // "not enough coins (have 103, need 104)": say the two numbers, so the refusal explains itself
    const m = d.match(/have\s+(\d+)\D+need\s+(\d+)/i);
    return m
      ? `That order sets aside ${fmt(Number(m[2]))} coppers and your purse holds ${fmt(Number(m[1]))}. Try one fewer, or a lower top price.`
      : "Your purse cannot cover that. Try fewer, or a lower price.";
  }
  if (/(insufficient|not enough|only have|don't have)/i.test(d)) return `Your pack does not hold that many ${unit(lane.good_id, 2)}.`;
  if (!d) return "The market clerk shook his head. Try again in a moment.";
  return cap(d.replace(/\border book\b/gi, "lane").replace(/\b(bid|ask)s?\b/gi, "price")) + (/[.!?]$/.test(d) ? "" : ".");
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function suppressedLine(lane: Lane, side: Side, price: number): string {
  const { ceiling, floor } = lane.rules;
  const name = lane.name.toLowerCase();
  if (side === "sell" && ceiling != null && price > ceiling) return `The Crown has capped ${name} at ${ceiling}. No stall may ask more, so nothing was put out.`;
  if (side === "buy" && floor != null && price < floor) return `The Crown will not let ${name} go for less than ${floor}, so your sign was not hung.`;
  return `A Crown decree on ${name} stopped that. Check the signs in the lane and try another price.`;
}

/* ───────── what people say when a deal lands ───────── */

function pick<T>(list: T[], seed: string): T {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return list[h % list.length];
}
/** A counterparty's one-liner. `edge` is how the price compares with the going
    price from THEIR point of view: positive means they did well. */
export function quip(who: Face, side: Side, price: number, going: number, good: string): string {
  const edge = (side === "sell" ? going - price : price - going) / Math.max(1, going);
  const seed = `${who.name}${price}${good}`;
  if (side === "sell") {
    // they bought from me
    if (edge > 0.12) return pick(["A steal! Bless you.", "At that price? I'll take it and run.", "Cheaper than I dared hope."], seed);
    if (edge < -0.02) return pick(["Dear, but I need it.", "You drive a hard bargain.", "Hmph. Fine. Wrap it up."], seed);
    return pick(["A fair price. Thank you!", "Lovely. Just what I came for.", "Pleasure doing business.", "Much obliged, merchant."], seed);
  }
  // they sold to me
  if (edge > 0.08) return pick(["Sold! Come again soon.", "A fine price for me. Thank you!", "You know quality when you see it."], seed);
  if (edge < -0.05) return pick(["That barely covers my costs.", "You caught me cheap today.", "Take it. I needed the room."], seed);
  return pick(["Yours. Mind how you carry it.", "Done. A pleasure.", "There you are, fresh today."], seed);
}

/* ───────── See the curves ───────── */

export interface CurveStep { price: number; qty: number; x0: number; x1: number; y: number; key?: string }
export interface CurveGeo {
  lo: number; hi: number; X0: number; X1: number; Y0: number; Y1: number;
  /** x where today's deals end and the waiting begins */
  xc: number; yc: number; cross: number;
  y: (p: number) => number;
  supply: CurveStep[]; demand: CurveStep[];
  supplyPath: string; demandPath: string;
  /** today's prints, oldest first, as a stepped trace leading to the crossing */
  dealsPath: string; dealsArea: string; dealt: number;
  grid: number[];
}

/** Lay the book out as the classic staircase. Deals done today run in from
    the left as a trace of the prices they happened at; the people still
    waiting fan out to the right of the crossing: stalls climbing, buyers
    stepping down. */
export function curveGeo(lane: Lane, box: { X0: number; X1: number; Y0: number; Y1: number }, maxLevels = 7): CurveGeo {
  const asks = levelsWithoutMineKeep(lane, "asks").slice(0, maxLevels);
  const bids = levelsWithoutMineKeep(lane, "bids").slice(0, maxLevels);
  const cross = lane.going;
  const prints = lane.recent.slice(0, 10).reverse();
  const ps = [cross, ...asks.map((a) => a[0]), ...bids.map((b) => b[0]), ...prints.map((r) => r.price)];
  let lo = Math.min(...ps), hi = Math.max(...ps);
  const pad = Math.max(1, Math.round((hi - lo) * 0.12));
  lo = Math.max(0, lo - pad); hi += pad;
  const { X0, X1, Y0, Y1 } = box;
  const y = (p: number) => Y1 - ((clamp(p, lo, hi) - lo) / Math.max(1, hi - lo)) * (Y1 - Y0);
  const sum = (a: [number, number][]) => a.reduce((n, l) => n + l[1], 0);
  // cap very deep far levels so the near steps stay readable
  const cap = (levels: [number, number][]) => {
    const near = Math.max(3, ...levels.slice(0, 3).map((l) => l[1]));
    return levels.map(([p, q]) => [p, Math.min(q, near * 2)] as [number, number]);
  };
  const A = cap(asks), B = cap(bids);
  const depth = Math.max(sum(A), sum(B), 5);
  const dealt = prints.reduce((n, r) => n + r.qty, 0);
  const histW = prints.length ? clamp((X1 - X0) * 0.3, 60, 220) : 0;
  const xc = X0 + histW;
  const u = (X1 - xc) / depth;
  const yc = y(cross);
  const steps = (levels: [number, number][], side: Side): CurveStep[] => {
    let x = xc;
    return levels.map(([price, qty]) => {
      const s = { price, qty, x0: x, x1: x + qty * u, y: y(price), key: undefined as string | undefined };
      x = s.x1;
      return s;
    }).map((s) => ({ ...s, key: `${side}:${s.price}` }));
  };
  const supply = steps(A, "sell"), demand = steps(B, "buy");
  const path = (st: CurveStep[]) => st.reduce((d, s) => `${d}V${s.y.toFixed(1)}H${s.x1.toFixed(1)}`, `M${xc.toFixed(1)} ${yc.toFixed(1)}`);
  let dealsPath = "", dealsArea = "";
  if (prints.length) {
    const w = histW / prints.length;
    dealsPath = prints.reduce((d, r, i) => `${d}${i ? "V" : `M${X0} `}${y(r.price).toFixed(1)}H${(X0 + (i + 1) * w).toFixed(1)}`, "") + `V${yc.toFixed(1)}`;
    dealsArea = `${dealsPath}V${Y1}H${X0}Z`;
  }
  const range = hi - lo;
  const stp = [1, 2, 5, 10, 20, 50, 100].find((s) => range / s <= 6) ?? 100;
  const grid: number[] = [];
  for (let p = Math.ceil(lo / stp) * stp; p <= hi; p += stp) grid.push(p);
  return { lo, hi, X0, X1, Y0, Y1, xc, yc, cross, y, supply, demand, supplyPath: path(supply), demandPath: path(demand), dealsPath, dealsArea, dealt, grid };
}
/** For the picture the viewer's own orders stay in (their stall is part of the curve). */
function levelsWithoutMineKeep(lane: Lane, which: "asks" | "bids"): [number, number][] {
  return lane.curve[which].filter(([, q]) => q > 0);
}
