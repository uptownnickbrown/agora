/* Workshop & Fields: every number the screens show, as pure functions over
   the catalog, the board and /state. No React in here. */
import type { GameState } from "../../types";
import type { Catalog, CatFacility, CatRecipe, LaneLite } from "./types";

/** The Market's two live numbers for a good, from GET /market/board (the
    server's one quotes helper): `pays` is what the Market pays a seller now
    (the keenest standing buyer), `asks` is what stalls sell at now (the
    cheapest stall). Null when nobody stands on that side. Nothing in the
    Workshop values a good at any third price: what you make or hold is worth
    what the Market pays; what you must buy costs what stalls sell at. */
export interface Px {
  pays(good: string): number | null;
  asks(good: string): number | null;
}
/** What a unit you would have to buy costs: stalls sell at, else (nobody selling) null. */
export const buyAt = (px: Px, g: string) => px.asks(g);
/** What a unit you hold or make fetches: what the Market pays, else 0 (nobody buying now). */
export const sellAt = (px: Px, g: string) => px.pays(g) ?? 0;

export const bal = (c: Catalog | null, key: string, fallback: number) => (c?.balance?.[key] ?? fallback);

/** The wage bill for one hired hand, per night. */
export const wage = (c: Catalog | null) => bal(c, "worker_wage_per_day", 12);

/* ───────── gathering ───────── */

/** What the server says about one good's yield today (GET /state goods[].yield,
    from services/yields.py): the exact multiplier `gather` will use, a sentence
    that names the weather and when it lifts, and what 1, 5 and 10 effort bring. */
export interface YieldTruth {
  per_effort: number; weather: number; aptitude?: boolean;
  note: string | null; until_day: number | null;
  for_effort: Record<string, { plain: number; rolled_at_least: number; rolled_at_most: number; rolled_typical: number }>;
}
export function yieldTruth(state: GameState, good: string): YieldTruth | null {
  const y = (state.goods.find((g) => g.id === good) as unknown as { yield?: Partial<YieldTruth> | null } | undefined)?.yield;
  if (!y || typeof y.per_effort !== "number" || typeof y.weather !== "number") return null;
  return {
    per_effort: y.per_effort, weather: y.weather, aptitude: y.aptitude, note: typeof y.note === "string" ? y.note : null,
    until_day: typeof y.until_day === "number" ? y.until_day : null, for_effort: y.for_effort && typeof y.for_effort === "object" ? y.for_effort : {},
  };
}

/** Today's weather for one gatherable good, as the server applies it to
    every swing: 0.45 in a drought, above 1 in a bumper season, 1 on an
    ordinary day. Read from the server's own yield figure, else from the rule
    it is made from (world.market_rules.yields[good].mult). */
export function yieldMult(state: GameState, good: string): number {
  const t = yieldTruth(state, good);
  if (t) return Math.max(0, t.weather);
  const y = ((state.world as unknown as { market_rules?: { yields?: Record<string, { mult?: number } | null> } }).market_rules?.yields || {})[good];
  const m = y && typeof y.mult === "number" ? y.mult : 1;
  return Number.isFinite(m) ? Math.max(0, m) : 1;
}

export interface Yield {
  /** units an effort brings in without the weather: 3 at your specialty, else 1 */
  skill: number;
  /** today's weather multiplier */
  weather: number;
  /** what one effort brings in on average today (skill x weather) */
  per: number;
  /** what every effort is sure to bring (the whole part); the rest is the roll */
  sure: number;
  specialty: boolean;
}

/** What an effort brings in today, the way the server rolls it. */
export function yieldOf(state: GameState, c: Catalog | null, good: string): Yield {
  const specialty = isSpecialty(state, good);
  const skill = specialty ? bal(c, "aptitude_multiplier", 3) : bal(c, "gather_yield_per_effort", 1);
  const weather = yieldMult(state, good);
  const truth = yieldTruth(state, good);
  const per = truth ? truth.per_effort : skill * weather;
  return { skill, weather, per, sure: Math.floor(per + 1e-9), specialty };
}

/** Before a swing: what N effort will bring in, in the server's own numbers.
    `plain` is what an unrolled gather returns; `typical` allows for the odd bumper. */
export function forEffort(state: GameState, c: Catalog | null, good: string, effort: number): { plain: number; typical: number; low: number; high: number } {
  const t = yieldTruth(state, good)?.for_effort?.[String(effort)];
  if (t) return { plain: t.plain, typical: t.rolled_typical, low: t.rolled_at_least, high: t.rolled_at_most };
  const per = yieldOf(state, c, good).per;
  const whole = Math.floor(per + 1e-9);
  const mult = bal(c, "gather_bumper_mult", 2);
  return { plain: Math.round(effort * per), typical: Math.round(effort * per * (1 + (bal(c, "gather_bumper_chance_bp", 1000) / 10000) * (mult - 1))), low: effort * whole, high: effort * (whole + (per - whole > 1e-9 ? 1 : 0)) * mult };
}

/** The goods whose bad weather ended in the last two days (state.world.ended_conditions). */
export function endedSpells(state: GameState): { kind: string; goods: string[]; ended_day: number }[] {
  const raw = (state.world as unknown as { ended_conditions?: { kind?: string; goods?: string[]; ended_day?: number }[] }).ended_conditions;
  return Array.isArray(raw) ? raw.filter((e) => e && typeof e.kind === "string").map((e) => ({ kind: String(e.kind), goods: Array.isArray(e.goods) ? e.goods : [], ended_day: Number(e.ended_day) || 0 })) : [];
}

/** Units one effort brings in today, on average (weather included). */
export function yieldPerEffort(state: GameState, c: Catalog | null, good: string): number {
  return yieldOf(state, c, good).per;
}

/** "1.4", "3", "0.5": a yield or a marginal add, without a trailing ".0". */
export const dec1 = (n: number) => {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};

export function isSpecialty(state: GameState, good: string): boolean {
  return !!(state.goods.find((g) => g.id === good)?.aptitude || state.player.aptitude === good);
}

/** Goods the player can gather this week. */
export function gatherables(state: GameState) {
  return state.goods.filter((g) => g.gatherable && !g.license_required);
}

/* ───────── crafting ───────── */

/** One ingredient of a recipe, costed honestly: the units already in your
    pack at what the Market would pay you for them (you give that up to use
    them), the rest at what stalls sell at (you would have to buy them). */
export interface InCost {
  good: string; need: number;
  /** of `need`, units from your pack */
  held: number;
  /** of `need`, units you would buy */
  buy: number;
  pays: number | null; asks: number | null;
  cost: number;
}

export interface Margin {
  ins: InCost[];
  /** what the ingredients cost you (pack at Market pays, the rest at stalls sell at) */
  inWorth: number;
  /** what the Market pays for one of the output now (null: no buyer stands there) */
  outEach: number | null;
  /** what stalls sell the output at now (for the "over your counter" line) */
  outAsks: number | null;
  /** outQty x outEach */
  outWorth: number;
  /** outWorth - inWorth */
  gain: number;
  /** gain per effort spent */
  perEffort: number;
  effort: number;
  outQty: number;
  /** every price the sum needs stands in the Market now (else no gain is claimed) */
  known: boolean;
}

export function recipeMargin(r: CatRecipe, runs: number, px: Px, inventory: Record<string, number> = {}): Margin {
  let known = true;
  const ins: InCost[] = Object.entries(r.inputs).map(([g, n]) => {
    const need = n * runs;
    const held = Math.min(need, Math.max(0, inventory[g] || 0));
    const buy = need - held;
    const pays = px.pays(g), asks = px.asks(g);
    if (buy > 0 && asks == null) known = false;
    return { good: g, need, held, buy, pays, asks, cost: held * (pays ?? 0) + buy * (asks ?? 0) };
  });
  const inWorth = ins.reduce((s, x) => s + x.cost, 0);
  const outQty = r.out_qty * runs;
  const outEach = px.pays(r.output);
  if (outEach == null) known = false;
  const outWorth = outQty * (outEach ?? 0);
  const effort = r.effort * runs;
  const gain = outWorth - inWorth;
  return { ins, inWorth, outEach, outAsks: px.asks(r.output), outWorth, gain, perEffort: effort > 0 ? gain / effort : 0, effort, outQty, known };
}

/** How many runs the pack and the effort allow right now (0 if none). */
export function maxRuns(r: CatRecipe, inventory: Record<string, number>, effort: number): number {
  const byGoods = Math.min(...Object.entries(r.inputs).map(([g, n]) => Math.floor((inventory[g] || 0) / n)));
  const byEffort = r.effort > 0 ? Math.floor(effort / r.effort) : 99;
  return Math.max(0, Math.min(byGoods, byEffort, 100));
}

/** What the pack lacks for N runs: [{good, need, have, short}]. */
export function shortfall(r: CatRecipe, runs: number, inventory: Record<string, number>) {
  return Object.entries(r.inputs)
    .map(([good, n]) => ({ good, need: n * runs, have: inventory[good] || 0, short: Math.max(0, n * runs - (inventory[good] || 0)) }))
    .filter((x) => x.short > 0);
}

/* ───────── works ───────── */

/** Is the world's smog thick enough to slow the works, and by how much. */
export function smogEfficiency(c: Catalog | null, smog: number | null | undefined): number {
  const threshold = bal(c, "smog_efficiency_threshold", 200);
  if (!smog || smog <= threshold) return 1;
  const over = Math.min(1, (smog - threshold) / threshold);
  return 1 - over * (1 - bal(c, "smog_efficiency_floor", 0.5));
}

/** The weather in the fields: a works with no inputs (a field or a dig)
    feels the same yield rule as your own gathering. */
export function weatherMult(state: GameState, fac: CatFacility): number {
  return Object.keys(fac.inputs).length === 0 ? yieldMult(state, fac.output) : 1;
}

export function outputAt(fac: CatFacility, tier: number, workers: number, mult = 1): number {
  const t = fac.tiers[Math.min(Math.max(tier, 1), fac.tiers.length) - 1];
  if (!t) return 0;
  const w = Math.min(Math.max(workers, 0), t.output_by_workers.length - 1);
  return Math.round((t.output_by_workers[w] ?? t.output_per_day) * mult);
}

/** What the k-th hired hand adds, before rounding to whole goods. The server
    pays out whole units (base + round(base x 0.25 x hands^0.6)), so the whole
    numbers wobble (+3, +1, +2); the curve underneath only ever falls, and
    that is what the grid shows. */
export function handAdds(fac: CatFacility, tier: number, k: number, mult = 1, c: Catalog | null = null): number {
  const t = fac.tiers[Math.min(Math.max(tier, 1), fac.tiers.length) - 1];
  if (!t || k < 1 || k > t.output_by_workers.length - 1) return 0;
  const e = bal(c, "worker_output_exponent", 0.6);
  return t.output_per_day * 0.25 * (Math.pow(k, e) - Math.pow(k - 1, e)) * mult;
}

export type IdleWhy =
  | { kind: "no_inputs"; good: string }
  | { kind: "no_coins"; need: number; have: number };

export interface Night {
  planned: number;
  /** what tonight would really make if nothing changes */
  makes: number;
  upkeep: number;
  wages: number;
  idle: IdleWhy | null;
  /** ran below its best for want of this */
  shortOf: string | null;
  /** coppers a night the works adds (output at what the Market pays, inputs at what stalls sell at, less upkeep and wages) */
  net: number;
  outWorth: number;
}

/** What this works would do at tonight's close, from the pack and purse as they stand. */
export function nightFor(fac: CatFacility, tier: number, workers: number, state: GameState, c: Catalog | null, px: Px): Night {
  const mult = smogEfficiency(c, state.world.smog) * weatherMult(state, fac);
  const planned = outputAt(fac, tier, workers, mult);
  let makes = planned;
  let shortOf: string | null = null;
  for (const [g, need] of Object.entries(fac.inputs)) {
    const can = Math.floor((state.inventory[g] || 0) / need);
    if (can < makes) { makes = can; shortOf = g; }
  }
  const t = fac.tiers[Math.min(tier, fac.tiers.length) - 1];
  const upkeep = t?.upkeep ?? 0;
  const wages = workers * wage(c);
  let idle: IdleWhy | null = null;
  if (makes <= 0) idle = { kind: "no_inputs", good: shortOf || Object.keys(fac.inputs)[0] || fac.output };
  else if (state.player.coins < upkeep + wages) idle = { kind: "no_coins", need: upkeep + wages, have: state.player.coins };
  // at full plan: the output at what the Market pays, the inputs at what stalls sell at
  const inCost = Object.entries(fac.inputs).reduce((s, [g, n]) => s + n * planned * (buyAt(px, g) ?? 0), 0);
  const outWorth = planned * sellAt(px, fac.output);
  return { planned, makes: idle ? 0 : makes, upkeep, wages, idle, shortOf: makes < planned ? shortOf : null,
           net: outWorth - inCost - upkeep - wages, outWorth };
}

/** Nights to earn back a spend at a given extra profit per night; null if it never does. */
export function payback(cost: number, perNight: number): number | null {
  if (perNight <= 0) return null;
  return Math.max(1, Math.ceil(cost / perNight));
}

/* ───────── walking the lane: what a pile really fetches ───────── */

export interface Walk {
  qty: number;
  /** how many of them somebody would take (or sell you) right now */
  filled: number;
  /** coppers for the filled part, net of any tax on a sale */
  total: number;
  /** the first and the last price touched */
  top: number; last: number;
  /** the staircase: [price, units] in the order you would meet them */
  steps: [number, number][];
  /** the first few faces, for "Brioche pays 8, Osk 7" */
  names: { name: string; price: number }[];
}

function levels(lane: LaneLite, which: "bids" | "asks"): [number, number][] {
  const side = which === "bids" ? "buy" : "sell";
  const mine = new Map<number, number>();
  for (const o of lane.my_orders || []) if (o.side === side) mine.set(o.price, (mine.get(o.price) ?? 0) + o.remaining);
  return (lane.curve?.[which] || []).map(([p, q]) => [p, q - (mine.get(p) ?? 0)] as [number, number]).filter(([, q]) => q > 0);
}

function walk(lane: LaneLite, which: "bids" | "asks", qty: number): Walk {
  const steps: [number, number][] = [];
  let rem = Math.max(0, Math.floor(qty)), gross = 0;
  for (const [p, q] of levels(lane, which)) {
    if (rem <= 0) break;
    const take = Math.min(rem, q);
    steps.push([p, take]); gross += take * p; rem -= take;
  }
  const filled = Math.max(0, Math.floor(qty)) - rem;
  const tax = which === "bids" ? (lane.rules?.tax || 0) : 0;
  const rows = (which === "bids" ? lane.buyers : lane.stalls) || [];
  const names = rows.filter((r) => !r.owner.mine && steps.some(([p]) => p === r.price)).slice(0, 2).map((r) => ({ name: nickName(r.owner.name), price: r.price }));
  return { qty: Math.floor(qty), filled, total: gross - filled * tax, top: steps[0]?.[0] ?? 0, last: steps[steps.length - 1]?.[0] ?? 0, steps, names };
}

/** Sell `qty` to today's buyers, keenest first: each one pays their own price. */
export const walkSell = (lane: LaneLite, qty: number) => walk(lane, "bids", qty);
/** Buy `qty` from today's stalls, cheapest first. */
export const walkBuy = (lane: LaneLite, qty: number) => walk(lane, "asks", qty);

const TITLE = /^(Old|Big|Little|Mother|Father|Brother|Sister|Master|Mistress|Mrs\.|Mr\.|Granny|Grandmother|Captain|Widow|Uncle|Aunt)$/;
/** "Brioche" for Mother Brioche, "Osk" for Big Osk. */
export function nickName(name: string): string {
  const w = name.split(" ").filter(Boolean);
  return w.length > 1 && TITLE.test(w[0]) ? w.slice(1).join(" ") : w[0] ?? name;
}

/* ───────── a works, fed honestly ───────── */

export interface Feed {
  good: string;
  /** units a night the works eats at full plan */
  need: number;
  /** units a night your own works already bring in */
  own: number;
  /** units in the pack now */
  pack: number;
  /** nights the pack alone covers */
  nights: number;
  /** units a night you would still have to find once the pack is gone */
  short: number;
  /** you can bring it in from the fields yourself */
  gatherable: boolean;
  /** effort a day in the fields to cover `short`, when gatherable */
  effort: number;
}

export interface Honest {
  planned: number;
  /** what the night's output fetches if you sell all of it to today's buyers */
  sells: number;
  /** what the inputs cost: your own at what they would have sold for, the rest at the stalls */
  feedCost: number;
  upkeep: number; wages: number;
  /** coppers a night it really adds; negative when it loses */
  net: number;
  feeds: Feed[];
  /** every lane it needed was at hand (else `net` leans on the two live Market numbers) */
  sure: boolean;
}

/** What your other works bring in a night of one good (what they would make if fed). */
export function ownSupply(state: GameState, c: Catalog | null, good: string, skipId?: string): number {
  let n = 0;
  for (const f of state.facilities || []) {
    if (f.output !== good || f.id === skipId) continue;
    const def = c?.facilities.find((d) => d.id === f.kind);
    n += def ? outputAt(def, f.tier, f.workers, smogEfficiency(c, state.world.smog) * weatherMult(state, def)) : f.output_per_day;
  }
  return n;
}

/** A night of this works at today's buyers and stalls, not at one
    price: selling eight sacks walks down eight buyers, and grain you feed it
    is grain you did not sell. This is the number a build is judged on. */
export function honestNight(fac: CatFacility, tier: number, workers: number, state: GameState, c: Catalog | null,
                            px: Px, lane: (good: string) => LaneLite | null, skipId?: string,
                            spare?: Record<string, number>): Honest {
  const mult = smogEfficiency(c, state.world.smog) * weatherMult(state, fac);
  const planned = outputAt(fac, tier, workers, mult);
  const t = fac.tiers[Math.min(tier, fac.tiers.length) - 1];
  const upkeep = t?.upkeep ?? 0, wages = workers * wage(c);
  let sure = true;
  const out = lane(fac.output);
  let sells: number;
  // what your other works already make of it goes to the same buyers first,
  // so a second farm sells further down the lane than the first did
  const base = ownSupply(state, c, fac.output, skipId);
  if (out) sells = walkSell(out, base + planned).total - walkSell(out, base).total;
  else { sells = planned * sellAt(px, fac.output); sure = false; }
  const feeds: Feed[] = [];
  let feedCost = 0;
  for (const [g, per] of Object.entries(fac.inputs)) {
    const need = per * planned;
    // a new works gets only what your chain has left over tonight (`spare`); an
    // existing one is valued on what your other works make of it
    const own = Math.min(need, spare ? (spare[g] || 0) : ownSupply(state, c, g, skipId));
    const pack = state.inventory[g] || 0;
    const short = Math.max(0, need - own);
    const gatherable = gatherables(state).some((x) => x.id === g);
    const y = gatherable ? yieldPerEffort(state, c, g) : 0;
    feeds.push({ good: g, need, own, pack, nights: need > 0 ? Math.floor(pack / need) : 0, short, gatherable, effort: y > 0 ? Math.ceil(short / y) : 0 });
    const l = lane(g);
    if (l) {
      // what you bring in yourself (your works, your own hands) costs what it
      // would have sold for; anything else comes from the stalls at their price
      const mine = gatherable && y > 0 ? need : own;
      if (mine > 0) feedCost += walkSell(l, mine).total;
      if (need > mine) { const b = walkBuy(l, need - mine); feedCost += b.total + (need - mine - b.filled) * (b.last || (buyAt(px, g) ?? 0)); }
    } else {
      const mine = gatherable && y > 0 ? need : own;
      feedCost += mine * sellAt(px, g) + (need - mine) * (buyAt(px, g) ?? 0); sure = false;
    }
  }
  return { planned, sells, feedCost, upkeep, wages, net: sells - feedCost - upkeep - wages, feeds, sure };
}

/* ───────── the best use of effort ───────── */

export interface Option {
  kind: "gather" | "craft";
  good: string;
  name: string;
  perEffort: number;
  /** a plain phrase: "3 wool an effort" */
  how: string;
  /** the pack already holds what a craft needs */
  ready?: boolean;
}

const nameOf = (state: GameState, c: Catalog | null, id: string) =>
  state.goods.find((g) => g.id === id)?.name || c?.goods.find((g) => g.id === id)?.name || id;

/** Coppers per effort for everything open to you, best first, valued the
    one way: what you bring in or make at what the Market pays now, what a
    craft eats at what your pack gives up (Market pays) or what stalls sell
    at for the rest. A good nobody is buying right now is left out. */
export function bestUse(state: GameState, c: Catalog | null, px: Px, licences: string[] = state.licenses || []): Option[] {
  const out: Option[] = [];
  for (const g of gatherables(state)) {
    const pays = px.pays(g.id);
    if (pays == null) continue;
    const y = yieldPerEffort(state, c, g.id);
    out.push({ kind: "gather", good: g.id, name: g.name, perEffort: y * pays, how: `${dec1(y)} ${g.name.toLowerCase()} an effort` });
  }
  for (const r of c?.recipes || []) {
    if (!r.unlocked || (r.license_required && !licences.includes(r.output))) continue;
    const m = recipeMargin(r, 1, px, state.inventory);
    if (!m.known) continue;
    out.push({
      kind: "craft", good: r.output, name: nameOf(state, c, r.output), perEffort: m.perEffort,
      how: `${r.inputs ? Object.entries(r.inputs).map(([g, n]) => `${n} ${g}`).join(" and ") : ""} into ${r.out_qty} ${nameOf(state, c, r.output).toLowerCase()}`,
      ready: Object.entries(r.inputs).every(([g, n]) => (state.inventory[g] || 0) >= n),
    });
  }
  return out.filter((o) => o.perEffort > 0).sort((a, b) => b.perEffort - a.perEffort);
}

export const plural = (n: number, one: string, many?: string) => (n === 1 ? one : many ?? `${one}s`);
export const cap1 = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** What one more unit of a works' output fetches, after the buyers its
    night's run already uses up (what the Market pays now if the lane is not at hand). */
export function marginalPrice(l: LaneLite | null, already: number, pays: number): number {
  if (!l) return pays;
  return walkSell(l, already + 1).total - walkSell(l, already).total;
}

/* ───────── tonight's close, in chain order ───────── */

/** How far down a chain a good sits: 0 for what comes out of the ground,
    1 for what is made from that (flour, cloth, iron), 2 for what is made
    from those, and so on. */
export function chainDepth(c: Catalog | null, good: string, seen: Set<string> = new Set()): number {
  if (seen.has(good)) return 0;
  const d = c?.facilities.find((f) => f.output === good && Object.keys(f.inputs).length > 0);
  if (!d) return 0;
  const next = new Set(seen); next.add(good);
  return 1 + Math.max(0, ...Object.keys(d.inputs).map((g) => chainDepth(c, g, next)));
}

/** What one input of a works comes from tonight. */
export interface ChainFeed {
  good: string;
  /** units it eats tonight */
  used: number;
  /** of those, units your other works make tonight before it runs */
  tonight: number;
  /** the names of the works that make them */
  from: string[];
}

export interface ChainNight extends Night {
  /** what each input comes from tonight */
  fed: ChainFeed[];
  /** units of `shortOf` it would still need for a full night (0 when it runs flat out) */
  lack: number;
}

export interface Chain {
  /** by facility id */
  nights: Record<string, ChainNight>;
  /** units your works make tonight that none of your works eat */
  spare: Record<string, number>;
  /** everything your works make tonight, before any of it is eaten, and by whom */
  made: Record<string, { qty: number; from: string[] }>;
  /** works that run tonight, and what they charge between them */
  running: number; upkeep: number; wages: number;
}

/** Tonight's close for all your works at once, the way the close runs them:
    what comes out of the ground first, then what is made from it, so a
    mine's ore reaches the smelter the same night and a pasture's wool feeds
    the loom, whose cloth feeds the tailor. Inputs come from the pack plus
    whatever ran before; coppers come off the purse works by works. */
export function chainTonight(state: GameState, c: Catalog | null, px: Px): Chain {
  const inv: Record<string, number> = { ...(state.inventory || {}) };
  const made: Record<string, number> = {};
  const gross: Record<string, { qty: number; from: string[] }> = {};
  const makers: Record<string, string[]> = {};
  let coins = state.player.coins;
  const smogTax = Number((state.world.market_rules as { smog_tax_per_unit?: number } | null)?.smog_tax_per_unit) || 0;
  const owned = (state.facilities || []).map((f, i) => ({ f, i, def: c?.facilities.find((d) => d.id === f.kind) }))
    .filter((x): x is { f: typeof x.f; i: number; def: CatFacility } => !!x.def);
  owned.sort((a, b) => chainDepth(c, a.def.output) - chainDepth(c, b.def.output) || a.i - b.i);
  const nights: Record<string, ChainNight> = {};
  let running = 0, upkeepSum = 0, wageSum = 0;
  for (const { f, def } of owned) {
    const mult = smogEfficiency(c, state.world.smog) * weatherMult(state, def);
    const planned = outputAt(def, f.tier, f.workers, mult);
    let makes = planned;
    let shortOf: string | null = null;
    for (const [g, need] of Object.entries(def.inputs)) {
      const can = Math.floor((inv[g] || 0) / need);
      if (can < makes) { makes = can; shortOf = g; }
    }
    const t = def.tiers[Math.min(f.tier, def.tiers.length) - 1];
    const upkeep = t?.upkeep ?? 0;
    const wages = f.workers * wage(c);
    let idle: IdleWhy | null = null;
    if (makes <= 0) idle = { kind: "no_inputs", good: shortOf || Object.keys(def.inputs)[0] || def.output };
    else if (coins < upkeep + wages) idle = { kind: "no_coins", need: upkeep + wages, have: coins };
    const lack = shortOf ? Math.max(0, (def.inputs[shortOf] ?? 1) * planned - (inv[shortOf] || 0)) : 0;
    const fed: ChainFeed[] = [];
    for (const [g, need] of Object.entries(def.inputs)) {
      const used = idle ? 0 : need * makes;
      const tonight = Math.min(used, made[g] || 0);
      fed.push({ good: g, used, tonight, from: makers[g] || [] });
      if (!idle) { inv[g] = (inv[g] || 0) - used; made[g] = (made[g] || 0) - tonight; }
    }
    if (!idle) {
      coins -= upkeep + wages;
      const emissions = Math.round(def.smog_per_unit * makes * (f.scrubber ? bal(c, "scrubber_emission_mult", 0.25) : 1));
      if (smogTax && emissions) coins -= Math.min(Math.max(0, coins), smogTax * emissions);
      inv[def.output] = (inv[def.output] || 0) + makes;
      made[def.output] = (made[def.output] || 0) + makes;
      (makers[def.output] = makers[def.output] || []).includes(f.name) || makers[def.output].push(f.name);
      gross[def.output] = { qty: (gross[def.output]?.qty ?? 0) + makes, from: makers[def.output] };
      running += 1; upkeepSum += upkeep; wageSum += wages;
    }
    const inCost = Object.entries(def.inputs).reduce((s, [g, n]) => s + n * planned * (buyAt(px, g) ?? 0), 0);
    const outWorth = planned * sellAt(px, def.output);
    nights[f.id] = {
      planned, makes: idle ? 0 : makes, upkeep, wages, idle, shortOf: makes < planned ? shortOf : null,
      net: outWorth - inCost - upkeep - wages, outWorth, fed, lack: makes < planned ? lack : 0,
    };
  }
  const spare: Record<string, number> = {};
  for (const [g, n] of Object.entries(made)) if (n > 0) spare[g] = n;
  return { nights, spare, made: gross, running, upkeep: upkeepSum, wages: wageSum };
}

/* ───────── the final bell ───────── */

/** Closes left in the term, tonight's included: the server's own count when
    it sends one (state.world.term.nights_left), else seven-day weeks to the
    end of week seven. */
export function nightsLeft(state: GameState, c: Catalog | null): number {
  const term = (state.world as unknown as { term?: { nights_left?: number } | null }).term;
  if (term && typeof term.nights_left === "number") return Math.max(0, term.nights_left);
  const per = Math.max(1, bal(c, "days_per_week", 7));
  const weeks = bal(c, "term_weeks", 7);
  const week = Math.max(1, Math.min(weeks, state.world.week || 1));
  return Math.max(1, (weeks - week) * per + (per - ((state.world.day || 0) % per)));
}

export interface BellView {
  /** nights to earn back the spend (null: never, at today's prices) */
  pb: number | null;
  /** it earns its cost back before the final bell */
  inTime: boolean;
  /** coppers it brings in before the bell (net a night times the nights left) */
  byBell: number;
  /** what that leaves over the cost (negative: still short of it at the bell) */
  over: number;
}

/** A spend set against the nights left. */
export function bellView(cost: number, perNight: number, nights: number): BellView {
  const pb = payback(cost, perNight);
  const byBell = Math.max(0, Math.round(perNight * nights));
  return { pb, inTime: pb != null && pb <= nights, byBell, over: byBell - cost };
}
