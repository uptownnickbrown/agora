/* The stamp box: four rubber stamps under a story. Press one and the page is
   inked right there (the mark lands on the story with a thud); press it again
   and it lifts. Counts are everyone's, the ink is yours. */
import React, { useRef } from "react";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { cx } from "../../../ui";
import { normTally } from "./api";
import type { StampId, StampKind, Tally } from "./types";
import { STAMP_IDS } from "./types";
import { STAMP_MARK, STAMP_TONE } from "./words";

const base = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

/** Four little pictures, drawn here: a horn, a laugh, a gasp, a bookmark. */
export const Glyph: Record<StampId, (p: { size?: number }) => React.ReactElement> = {
  cheer: ({ size = 24 }) => (
    <svg {...base} width={size} height={size}><path d="M4 10v4h3l7 4V6L7 10H4z" /><path d="M17 9.5c1.3.9 1.3 4.1 0 5" /><path d="M19.5 7c2.6 2.2 2.6 7.8 0 10" /></svg>
  ),
  laugh: ({ size = 24 }) => (
    <svg {...base} width={size} height={size}><circle cx="12" cy="12" r="9" /><path d="M8 9.8c.5-.9 1.6-.9 2.1 0M13.9 9.8c.5-.9 1.6-.9 2.1 0" /><path d="M7.8 13.4h8.4c0 3.1-1.9 4.6-4.2 4.6s-4.2-1.5-4.2-4.6z" /></svg>
  ),
  gasp: ({ size = 24 }) => (
    <svg {...base} width={size} height={size}><circle cx="12" cy="12" r="9" /><path d="M7.6 8.4l2.3-1.2M16.4 8.4l-2.3-1.2" /><circle cx="9.3" cy="11" r=".6" fill="currentColor" /><circle cx="14.7" cy="11" r=".6" fill="currentColor" /><ellipse cx="12" cy="16" rx="1.9" ry="2.5" /></svg>
  ),
  clip: ({ size = 24 }) => (
    <svg {...base} width={size} height={size}><path d="M7 4h10v16l-5-4-5 4z" /><path d="M10 8.5h4" /></svg>
  ),
};

/** The ink left on a story you have stamped. */
export function InkMark({ stamp }: { stamp: StampId | null }) {
  const still = reducedMotion();
  return (
    <AnimatePresence>
      {stamp && (
        <motion.span key={stamp} className="a2-cr-ink" style={{ "--tone": STAMP_TONE[stamp] } as React.CSSProperties} aria-hidden
                     initial={still ? false : { scale: 2.1, opacity: 0, rotate: -3 }} animate={{ scale: 1, opacity: 0.9, rotate: -9 }}
                     exit={{ scale: 0.9, opacity: 0 }} transition={{ type: "spring", stiffness: 520, damping: 22, mass: 0.7 }}>
          <b>{STAMP_MARK[stamp]}</b>
        </motion.span>
      )}
    </AnimatePresence>
  );
}

export function Stamps({ item, tally, kinds, onStamp, labels, busy }: {
  item: string;
  tally?: Tally;
  kinds: StampKind[];
  onStamp: (item: string, stamp: StampId, at: Element) => void;
  /** spell each stamp out (the lead); stories carry the pictures alone */
  labels?: boolean;
  busy?: boolean;
}) {
  const t = tally ?? normTally(null);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  return (
    <div className={cx("a2-cr-stamps", labels && "is-labelled")} role="group" aria-label="Stamp this story">
      {STAMP_IDS.map((id) => {
        const kind = kinds.find((k) => k.id === id);
        const on = t.mine === id;
        const n = t.counts[id];
        const G = Glyph[id];
        return (
          <button key={id} type="button" ref={(el) => { refs.current[id] = el; }} disabled={busy}
                  className={cx("a2-cr-stamp", on && "is-on", n > 0 && "has-count")} style={{ "--tone": STAMP_TONE[id] } as React.CSSProperties}
                  aria-pressed={on} aria-label={`${kind?.label ?? id}${n ? `, ${n}` : ""}`} title={kind?.hint}
                  onClick={(e) => onStamp(item, id, e.currentTarget)}>
            <span className="a2-cr-stamp__glyph"><G size={20} /></span>
            {labels && <span className="a2-cr-stamp__label">{kind?.label ?? STAMP_MARK[id]}</span>}
            {n > 0 && <span key={n} className="a2-cr-stamp__n a2-num">{n}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** The thud, the buzz and the ink spatter for a stamp that has landed. */
export function stampFeel(at: Element, stamp: StampId, lifting: boolean) {
  if (lifting) { sfx.play("tick"); haptic("tap"); return; }
  sfx.play("stamp");
  haptic("heavy");
  fx.burst({ at, kind: "dot", n: 7, dist: 38 });
  if (stamp === "laugh") sfx.play("pop");
}
