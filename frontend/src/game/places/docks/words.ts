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

export const WATER_TAG: Record<Water, string> = { shallows: "Small and steady", deep: "Big hauls, and legends" };

/** The odds in words for the water picker: "7 in 10 casts land". */
export function oddsWords(hitPct: number): string {
  if (hitPct <= 4) return "Nothing is biting";
  const n = Math.max(1, Math.min(10, Math.round(hitPct / 10)));
  return n >= 10 ? "Nearly every cast lands" : `${n} in 10 casts land`;
}

/** Said under a miss, so an empty line reads as the odds and not as a fault. */
export function oddsAfterMiss(hitPct: number, water: Water): string {
  const n = Math.max(1, Math.min(9, Math.round(hitPct / 10)));
  const where = water === "deep" ? "out in the Deep" : "in the Shallows";
  if (hitPct <= 4) return `Nothing is biting ${where} right now.`;
  const rest = 10 - n;
  return `About ${n} in 10 casts land ${where}. ${rest === 1 ? "This was the tenth." : `This was one of the other ${NUM[rest] ?? rest}.`}`;
}
const NUM: Record<number, string> = { 2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine" };

/** What the strike and the reel really decide. Said plainly on the water. */
export const HONEST_LINE = "The harbour picks the fish. Clean timing earns the Textbook stamp.";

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
