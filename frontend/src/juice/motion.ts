/* One place to ask "should this move?". CSS honours the media query on its
   own (styles/base.css); JS-driven juice checks here. */

const query = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(prefers-reduced-motion: reduce)")
  : null;

/** True when the player has asked the system for less motion. */
export function reducedMotion(): boolean {
  return !!query?.matches;
}

/** Multiply durations by this in tests or the Lab (`?slow=3`) to study a beat. */
export let timeScale = 1;
export function setTimeScale(k: number) { timeScale = k > 0 ? k : 1; }

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
