/* Pip's tour for demo visitors, in the v2 shell. The steps (and the
   instructor's tour) live in src/tour.tsx; this renders the student steps as
   a card docked above the nav, and drives the real navigation as Pip talks.
   The card sits in the stage's own layer: it never covers the nav or HUD. */
import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { sfx } from "../../juice";
import { TOURS } from "../../tour";
import { Art, Btn, cx, Icon, IconBtn } from "../../ui";
import { useGame } from "../store";
import "./tour.css";

export function GameTour({ onDone }: { onDone: () => void }) {
  const steps = TOURS.student;
  const [i, setI] = useState(0);
  const [folded, setFolded] = useState(false);
  const go = useGame((s) => s.go);
  const step = steps[i];

  useEffect(() => {
    if (step?.go) go(step.go, { replace: true });
    setFolded(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i]);

  if (!step) return null;
  const last = i === steps.length - 1;
  return (
    <motion.div className={cx("a2-tour", folded && "is-folded")} role="dialog" aria-label="Pip's tour"
                initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
                transition={{ type: "spring", stiffness: 380, damping: 30 }}>
      <Art className="a2-tour__pip" src="/assets/pip/pip_talking.png" alt="Professor Pip" />
      <div className="a2-tour__body">
        <div className="a2-tour__head">
          <b>{step.title}</b>
          <span>{i + 1} of {steps.length}</span>
          <IconBtn className="dismiss" label={folded ? "Show Pip's tour" : "Tuck the tour away"} size="sm"
                   icon={folded ? <Icon.up /> : <Icon.down />} onClick={() => setFolded((f) => !f)} />
          <IconBtn label="End the tour" size="sm" icon={<Icon.close />} onClick={onDone} />
        </div>
        {!folded && (
          <>
            <p>{step.text}</p>
            <div className="a2-tour__foot">
              {i > 0 && <Btn size="sm" onClick={() => setI(i - 1)}>Back</Btn>}
              <Btn size="sm" variant="gold" onClick={() => { if (last) { sfx.play("success"); onDone(); } else setI(i + 1); }}>
                {last ? "Set me loose" : "Next"}
              </Btn>
              <span className="a2-tour__dots">
                {steps.map((_, d) => <i key={d} className={d === i ? "is-on" : d < i ? "is-done" : undefined} />)}
              </span>
            </div>
          </>
        )}
      </div>
    </motion.div>
  );
}
