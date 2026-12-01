/* TODAY'S LETTER: the daily check as a sealed letter on Pip's desk. Break the
   wax and it unfolds into the question. One a day; after that the ledger has
   practice on any skill. It never opens itself. */
import React, { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { Btn, cx, Eyebrow } from "../../../ui";
import { useGame } from "../../store";
import { CheckCard, TutorCheck, useDeal } from "../../pip/CheckCard";
import { usePipData } from "../../pip/data";
import { pipReact } from "../../pip/mood";
import { PipFace } from "../../pip/parts";

/** The painted letter: tied and sealed, shaken when the wax cracks, then swapped for the open sheet. */
function Envelope({ name, stage, hint, onBreak, ready }: { name: string; stage: "sealed" | "cracking" | "opening" | "open"; hint: string; onBreak?: () => void; ready?: boolean }) {
  return (
    <div className={cx("a2-env", `is-${stage}`)}>
      <div className="a2-env__art">
        <img className="a2-env__open" src="/assets/ui/letter_open.png" alt="" draggable={false} />
        {stage === "open" && <span className="a2-env__note">Answered</span>}
        {stage !== "open" && (
          <button type="button" className="a2-env__sealed" disabled={!onBreak || !ready || stage !== "sealed"} onClick={onBreak} aria-label="Break the seal">
            <img src="/assets/ui/letter_sealed.png" alt="" draggable={false} />
          </button>
        )}
      </div>
      <span className="a2-env__to">For {name}</span>
      <span className="a2-env__hint">{hint}</span>
    </div>
  );
}

export function Letter({ lo, loName, onDone, onLedger }: {
  /** practice on one skill instead of today's letter */
  lo?: string | null; loName?: string | null;
  onDone?: () => void; onLedger?: () => void;
}) {
  const player = useGame((s) => s.state?.player);
  const available = useGame((s) => !!s.state?.check_available);
  const [waiting] = useState(available);                              // as it stood when you sat down
  const [stage, setStage] = useState<"sealed" | "cracking" | "opening" | "read">("sealed");
  const [extra, setExtra] = useState(false);
  const { deal, question, error, reload, driver, round } = useDeal(null, !lo && waiting);
  const sealAt = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const still = reducedMotion();
  const first = (player?.merchant ?? "you").split(" ")[0];
  const after = () => { void usePipData.getState().loadSkills(true); void useGame.getState().refreshSignals(true); };

  if (lo) {
    return (
      <div className="a2-letter">
        <div className="a2-letter__paper">
          <Eyebrow>Practice</Eyebrow>
          {loName && <h3 className="a2-letter__title">{loName}</h3>}
          <TutorCheck lo={lo} onResult={after} onDone={onLedger} doneLabel="Back to the ledger" />
        </div>
      </div>
    );
  }

  const q = question;
  const answered = !waiting || (deal && !q);
  if (answered && !extra) {
    return (
      <div className="a2-letter">
        <div className="a2-letter__stage">
          <Envelope name={first} stage="open" hint="One letter a day" />
        </div>
        <div className="a2-letter__done">
          <h3 className="a2-h">Today's letter is answered</h3>
          <p>{deal && !q && deal.done ? deal.message : "A fresh one arrives with the dawn. Until then the ledger has practice on any skill you like, and it all counts."}</p>
          <div className="a2-letter__donebtns">
            {onLedger && <Btn variant="gold" block onClick={onLedger}>Practise from the ledger</Btn>}
            <Btn block onClick={() => setExtra(true)}>One more from the pile</Btn>
          </div>
        </div>
      </div>
    );
  }
  if (extra) {
    return (
      <div className="a2-letter">
        <div className="a2-letter__paper">
          <Eyebrow>From the pile</Eyebrow>
          <TutorCheck onResult={after} onDone={onDone} doneLabel="Back to the desk" />
        </div>
      </div>
    );
  }

  function breakSeal() {
    if (stage !== "sealed" || !q) return;
    sfx.play("open"); haptic("heavy");
    if (sealAt.current && !still) { const at = sealAt.current.querySelector(".a2-env__sealed") ?? sealAt.current; fx.burst({ at, kind: "spark", n: 14, dist: 70 }); fx.ring({ at }); }
    pipReact("pointing", "Go on, then. It will not bite.", 3200);
    if (still) { setStage("read"); return; }
    setStage("cracking");
    window.setTimeout(() => { if (live.current) { setStage("opening"); sfx.play("page"); } }, 420);
    window.setTimeout(() => { if (live.current) { setStage("read"); sfx.play("whoosh"); } }, 1150);
  }

  if (stage !== "read") {
    const hint = q?.skills[0] ? `One question on ${q.skills[0].toLowerCase()}` : "One question, picked from your own week";
    return (
      <div className="a2-letter">
        <div className="a2-letter__stage" ref={sealAt}>
          <Envelope name={first} stage={stage} hint={hint} onBreak={breakSeal} ready={!!q} />
        </div>
        {error
          ? <div className="a2-letter__done"><p>{error}</p><Btn onClick={reload}>Try again</Btn></div>
          : (
            <div className="a2-letter__cta">
              <Btn variant="gold" size="lg" block shine={!!q && stage === "sealed"} busy={!q} disabled={!q || stage !== "sealed"} sound={false} onClick={breakSeal}>Break the seal</Btn>
              <p>One letter a day. Your first right answer today earns a little effort back.</p>
            </div>
          )}
      </div>
    );
  }

  return (
    <div className="a2-letter">
      <motion.div className="a2-letter__paper" initial={still ? false : { opacity: 0, y: 40, scale: 0.94, rotate: -1.5 }} animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 240, damping: 24 }}>
        <div className="a2-letter__head"><PipFace size={30} /><span>Dear {first},</span></div>
        {q && driver && (
          <CheckCard key={`${q.id}:${round}`} question={q} driver={driver} onResult={after}
                     onNext={() => { setExtra(true); }} nextLabel="One more from the pile" onDone={onDone} doneLabel="Back to the desk" />
        )}
      </motion.div>
    </div>
  );
}
