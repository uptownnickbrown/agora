/* Workshop & Fields: every number the screens show, as pure functions over
   the catalog, the board and /state. No React in here. */
import type { GameState } from "../../types";
import type { Catalog, CatFacility, CatRecipe } from "./types";

export type Going = (good: string) => number;

export const bal = (c: Catalog | null, key: string, fallback: number) => (c?.balance?.[key] ?? fallback);

/** The wage bill for one hired hand, per night. */
export const wage = (c: Catalog | null) => bal(c, "worker_wage_per_day", 12);

/* ───────── gathering ───────── */

/** Units one effort brings in at your specialty (3) or without (1). */
export function yieldPerEffort(state: GameState, c: Catalog | null, good: string): number {
  const apt = state.goods.find((g) => g.id === good)?.aptitude || state.player.aptitude === good;
  return apt ? bal(c, "aptitude_multiplier", 3) : bal(c, "gather_yield_per_effort", 1);
}

export function isSpecialty(state: GameState, good: string): boolean {
  return !!(state.goods.find((g) => g.id === good)?.aptitude || state.player.aptitude === good);
}

/** Goods the player can gather this week. */
export function gatherables(state: GameState) {
  return state.goods.filter((g) => g.gatherable && !g.license_required);
}

/* ───────── crafting ───────── */

export interface Margin {
  /** what the ingredients are worth at going prices */
  inWorth: number;
  /** what the finished goods are worth */
  outWorth: number;
  /** outWorth - inWorth */
  gain: number;
  /** gain per effort spent */
  perEffort: number;
  effort: number;
  outQty: number;
}

export function recipeMargin(r: CatRecipe, runs: number, going: Going): Margin {
  const inWorth = Object.entries(r.inputs).reduce((s, [g, n]) => s + n * runs * going(g), 0);
  const outQty = r.out_qty * runs;
  const outWorth = outQty * going(r.output);
  const effort = r.effort * runs;
  const gain = outWorth - inWorth;
  return { inWorth, outWorth, gain, perEffort: effort > 0 ? gain / effort : 0, effort, outQty };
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

/** The weather in the fields: a drought thins what fields and digs bring in. */
export function weatherMult(state: GameState, fac: CatFacility): number {
  const dry = (state.world.conditions || []).some((x) => x.kind === "drought");
  return dry && Object.keys(fac.inputs).length === 0 ? 0.45 : 1;
}

export function outputAt(fac: CatFacility, tier: number, workers: number, mult = 1): number {
  const t = fac.tiers[Math.min(Math.max(tier, 1), fac.tiers.length) - 1];
  if (!t) return 0;
  const w = Math.min(Math.max(workers, 0), t.output_by_workers.length - 1);
  return Math.round((t.output_by_workers[w] ?? t.output_per_day) * mult);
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
  /** coppers a night the works adds at going prices (output minus inputs, upkeep and wages) */
  net: number;
  outWorth: number;
}

/** What this works would do at tonight's close, from the pack and purse as they stand. */
export function nightFor(fac: CatFacility, tier: number, workers: number, state: GameState, c: Catalog | null, going: Going): Night {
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
  // value at going prices if it ran at full plan (the honest "what is this works worth")
  const inCost = Object.entries(fac.inputs).reduce((s, [g, n]) => s + n * planned * going(g), 0);
  const outWorth = planned * going(fac.output);
  return { planned, makes: idle ? 0 : makes, upkeep, wages, idle, shortOf: makes < planned ? shortOf : null,
           net: outWorth - inCost - upkeep - wages, outWorth };
}

/** Nights to earn back a spend at a given extra profit per night; null if it never does. */
export function payback(cost: number, perNight: number): number | null {
  if (perNight <= 0) return null;
  return Math.max(1, Math.ceil(cost / perNight));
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

/** Coppers per effort for everything open to you, best first. */
export function bestUse(state: GameState, c: Catalog | null, going: Going, licences: string[] = state.licenses || []): Option[] {
  const out: Option[] = [];
  for (const g of gatherables(state)) {
    const y = yieldPerEffort(state, c, g.id);
    out.push({ kind: "gather", good: g.id, name: g.name, perEffort: y * going(g.id), how: `${y} ${g.name.toLowerCase()} an effort` });
  }
  for (const r of c?.recipes || []) {
    if (!r.unlocked || (r.license_required && !licences.includes(r.output))) continue;
    const m = recipeMargin(r, 1, going);
    out.push({
      kind: "craft", good: r.output, name: nameOf(state, c, r.output), perEffort: m.perEffort,
      how: `${r.inputs ? Object.entries(r.inputs).map(([g, n]) => `${n} ${g}`).join(" and ") : ""} into ${r.out_qty} ${nameOf(state, c, r.output).toLowerCase()}`,
      ready: Object.entries(r.inputs).every(([g, n]) => (state.inventory[g] || 0) >= n),
    });
  }
  return out.filter((o) => o.perEffort > 0 && going(o.good) > 0).sort((a, b) => b.perEffort - a.perEffort);
}

export const plural = (n: number, one: string, many?: string) => (n === 1 ? one : many ?? `${one}s`);
export const cap1 = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
