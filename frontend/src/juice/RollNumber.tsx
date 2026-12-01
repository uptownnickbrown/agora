/* A number that counts to its new value instead of snapping: money you can
   watch arrive.

     <RollNumber value={state.player.coins} />
     <RollNumber value={profit} duration={900} format={(n) => `+${n}`} />

   `useRoll(value)` gives the same animated number to custom markup. */
import React, { useEffect, useRef, useState } from "react";
import { reducedMotion, timeScale } from "./motion";

const fmt = (n: number) => n.toLocaleString();

/** Returns a number that eases from its previous value to `value`. */
export function useRoll(value: number, duration = 600, from?: number): number {
  const [shown, setShown] = useState(from ?? value);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  useEffect(() => {
    const start = shownRef.current;
    if (start === value) return;
    if (reducedMotion() || duration <= 0) { setShown(value); return; }
    const t0 = performance.now();
    const dur = duration * timeScale;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(Math.round(start + (value - start) * eased));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return shown;
}

export function RollNumber({ value, duration = 600, from, format = fmt, className, hold }: {
  value: number;
  /** ms for the roll (default 600) */
  duration?: number;
  /** start the first roll from here instead of appearing at `value` (staged reveals) */
  from?: number;
  format?: (n: number) => string;
  className?: string;
  /** keep the box as wide as the widest value shown so far, so a number that gains a digit
      (999 to 1,000) never nudges what sits beside it (the HUD uses this) */
  hold?: boolean;
}) {
  const shown = useRoll(value, duration, from);
  const text = format(shown);
  const widest = useRef(0);
  widest.current = Math.max(widest.current, text.length, format(value).length);
  return (
    <span className={`a2-num ${className ?? ""}`}
          style={hold ? { display: "inline-block", minWidth: `${widest.current * 0.62}em`, textAlign: "right" } : undefined}>{text}</span>
  );
}
