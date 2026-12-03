/* Haptics: a thin, safe wrapper over navigator.vibrate. iOS Safari has no
   vibration API, so treat this as a progressive nicety and never rely on it.
   Muting sound also quiets haptics: one switch for "be still".

     haptic();            // light tap
     haptic("success");   // two quick ticks
     haptic([12, 40, 12]) // a custom pattern in ms */
import { sfx } from "./sfx";

const PATTERNS = {
  tap: 8,
  press: 14,
  tick: 5,
  success: [10, 40, 16],
  heavy: 28,
  error: [18, 50, 18, 50, 18],
  coin: 6,
} as const;

export type HapticName = keyof typeof PATTERNS;

export function haptic(kind: HapticName | number | number[] = "tap") {
  if (sfx.muted) return;
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  // Browsers refuse (and log) a vibration before the first tap on the page.
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (ua && !ua.hasBeenActive) return;
  const pattern = typeof kind === "string" ? PATTERNS[kind] : kind;
  try { navigator.vibrate(pattern as number | number[]); } catch { /* not allowed here */ }
}
