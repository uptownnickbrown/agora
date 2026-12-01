/* Copy and small formatters for the Docks. Warm and plain; no jargon. */
import type { Band, Haul, Water } from "./types";

/** 100 weight is a pound on the card: 1630 reads "16.3 lb". */
export const lb = (w: number) => `${(w / 100).toFixed(1)} lb`;

export const SIZE_WORD = { minnow: "Tiddler", keeper: "Keeper", prize: "Prize" } as const;

export const BAND_NAME: Record<Band, string> = {
  teeming: "Teeming", steady: "Steady", thinning: "Thinning", scarce: "Scarce", bare: "Bare",
};

export const BAND_LINE: Record<Band, string> = {
  teeming: "The water boils with fish.",
  steady: "A decent day on the water.",
  thinning: "The casts come back light. Something is wrong out there.",
  scarce: "A few shy fish are left. Every one you let go counts.",
  bare: "The water is quiet. Too quiet.",
};

/** What the shallows and the deep say about themselves when the harbour is in this shape. */
export function oddsLine(hitPct: number, water: Water): string {
  const tens = Math.round(hitPct / 10);
  if (hitPct <= 4) return "Nothing is biting";
  const n = Math.max(1, tens);
  const base = `${n} cast${n === 1 ? "" : "s"} in 10 land a fish`;
  return water === "deep" ? `${base}, often in bunches` : base;
}

export const WATER_TAG: Record<Water, string> = { shallows: "Steady luck", deep: "Big risks, big hauls" };

export const WHERE_WORD: Record<Water, string> = { shallows: "the Shallows", deep: "the Deep" };

export const STRIKE_LINES = {
  clean: ["Clean strike!", "Hooked!", "Got you!"],
  ok: ["Hooked.", "On the line."],
  late: ["Slow hands, but it held.", "That was close."],
};

export const REEL_LINES = ["Reeling...", "Something is pulling back.", "Steady now..."];

export function haulWord(h: Haul): string {
  if (h.trophy) return h.trophy;
  return `${h.qty} fish`;
}

export const ago = (day: number, today: number) => (day === today ? "today" : day === today - 1 ? "yesterday" : `day ${day}`);

export function pick<T>(arr: readonly T[], n: number): T { return arr[Math.abs(n) % arr.length]; }

export function plural(n: number, one: string, many = `${one}s`) { return `${n} ${n === 1 ? one : many}`; }
