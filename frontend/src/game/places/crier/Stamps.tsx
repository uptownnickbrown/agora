/* The stamp box: four painted ink stamps under a story (a laurel, a leaping
   fish, a lantern, a coin). Press one and the page is inked right there: the
   impression drops onto the story, the paper jolts, there is a soft thud.
   Press it again and it lifts. Counts are everyone's, the ink is yours. */
import React from "react";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { cx } from "../../../ui";
import { normTally } from "./api";
import type { StampId, StampKind, Tally } from "./types";
import { STAMP_IDS } from "./types";
import { STAMP_ART, STAMP_MARK, STAMP_TONE } from "./words";

/** The ink left on a story you have stamped: the painted impression, pressed a little crooked. */
export function InkMark({ stamp }: { stamp: StampId | null }) {
  const still = reducedMotion();
  return (
    <AnimatePresence>
      {stamp && (
        <motion.span key={stamp} className="a2-cr-ink" data-stamp={stamp} style={{ "--tone": STAMP_TONE[stamp] } as React.CSSProperties} aria-hidden
                     initial={still ? false : { scale: 2.6, opacity: 0, rotate: 4, y: -26 }}
                     animate={still ? { scale: 1, opacity: 1, rotate: -9, y: 0 } : { scale: [2.6, 0.9, 1.04, 1], opacity: [0, 1, 1, 1], rotate: [4, -11, -8, -9], y: [-26, 0, 0, 0] }}
                     exit={{ scale: 1.25, opacity: 0, y: -10, transition: { duration: 0.16 } }}
                     transition={{ duration: 0.42, times: [0, 0.46, 0.74, 1], ease: ["easeIn", "easeOut", "easeOut"] }}>
          <img src={STAMP_ART[stamp]} alt="" draggable={false} />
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
  return (
    <div className={cx("a2-cr-stamps", labels && "is-labelled", t.mine && "has-mine")} role="group" aria-label="Stamp this story">
      {STAMP_IDS.map((id) => {
        const kind = kinds.find((k) => k.id === id);
        const on = t.mine === id;
        const n = t.counts[id];
        return (
          <button key={id} type="button" disabled={busy}
                  className={cx("a2-cr-stamp", on && "is-on", n > 0 && "has-count")} style={{ "--tone": STAMP_TONE[id] } as React.CSSProperties}
                  aria-pressed={on} aria-label={`${kind?.label ?? STAMP_MARK[id]}${n ? `, ${n}` : ""}`} title={kind?.hint}
                  onClick={(e) => onStamp(item, id, e.currentTarget)}>
            <span className="a2-cr-stamp__art"><img src={STAMP_ART[id]} alt="" draggable={false} /></span>
            {labels && <span className="a2-cr-stamp__label">{kind?.label ?? STAMP_MARK[id]}</span>}
            {n > 0 && <span key={n} className="a2-cr-stamp__n a2-num">{n}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** The thud, the buzz, the jolt of the paper and the ink spatter for a stamp that has landed. */
export function stampFeel(at: Element, stamp: StampId, lifting: boolean) {
  if (lifting) { sfx.play("page"); haptic("tap"); return; }
  const story = at.closest<HTMLElement>(".a2-cr-lead, .a2-cr-item");
  const land = () => {
    sfx.play("thud");
    haptic("heavy");
    // the spatter lands where the impression does, not under the finger
    const ink = story?.querySelector<HTMLElement>(".a2-cr-ink");
    fx.burst({ at: ink ?? at, kind: "dot", n: 8, dist: 44 });
    if (story && !reducedMotion()) {
      story.classList.remove("is-thud");
      void story.offsetWidth;
      story.classList.add("is-thud");
    }
  };
  if (reducedMotion()) { land(); return; }
  // the impression takes a beat to fall: the thud belongs to the landing
  window.setTimeout(land, 190);
  if (stamp === "laugh") window.setTimeout(() => sfx.play("pop"), 330);
}
