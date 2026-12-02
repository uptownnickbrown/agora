/* TODAY'S LETTER: the daily question as a letter from someone in town. The
   baker, the fishwife or the Guildmaster writes with a problem (pip/letters.ts
   picks who, from what the question is about), opens with your own numbers and
   signs off in their own voice. Break the wax, write back, and they answer
   once Pip has marked it. One a day; the week's post fills a row of faces.
   After that the pile has a question on your thinnest seal. It never opens
   itself. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { Btn, cx, Eyebrow } from "../../../ui";
import { useGame } from "../../store";
import { CheckCard, TutorCheck, tutorDriver, useDeal } from "../../pip/CheckCard";
import { usePipData } from "../../pip/data";
import { LetterDraft, markPosted, openerFor, ownPrompt, postRun, postWeek, readLetter, saveLetter, Sender, senderArt, senderById, senderFor, weakestSkill } from "../../pip/letters";
import { pipReact } from "../../pip/mood";
import { WaxSeal } from "../../pip/parts";

/** A townsperson's face in a round frame, cropped from their painted figure. */
function FolkFace({ sender, size = 48, className }: { sender: Sender; size?: number; className?: string }) {
  return <span className={cx("a2-folkface", className)} style={{ width: size, height: size }} aria-hidden="true"><img src={senderArt(sender)} alt="" draggable={false} /></span>;
}

/** The last seven days of post: a face for each letter answered, a gap for each one missed. */
function PostStrip({ fresh }: { fresh?: boolean }) {
  const pid = useGame((s) => s.state?.player.id);
  const day = useGame((s) => s.state?.world.day ?? 1);
  const answered = useGame((s) => !s.state?.check_available);
  const skills = usePipData((s) => s.skills);
  const week = useMemo(() => postWeek(pid, day, skills, answered || !!fresh), [pid, day, skills, answered, fresh]);
  const run = postRun(week);
  const todayIn = !!week.find((d) => d.today)?.posted;
  const past = week.filter((d) => !d.ahead);
  return (
    <div className="a2-post">
      <div className="a2-post__head">
        <span className="a2-post__cap">This week's post</span>
        <span className="a2-post__run">{run >= 2 ? `${run} days running` : todayIn ? "Today's is in" : run === 1 ? "Keep the row going" : "Start a row today"}</span>
      </div>
      <div className="a2-post__row" role="img" aria-label={`${past.filter((d) => d.posted).length} of the last ${past.length} letters answered`}>
        {week.map((d) => {
          const who = senderById(d.posted?.sender);
          return (
            <span key={d.day} className={cx("a2-post__slot", d.posted && "is-in", d.today && "is-today", d.ahead && "is-ahead", d.today && fresh && "is-fresh")}>
              <span className="a2-post__face">
                {d.posted ? (who ? <FolkFace sender={who} size={36} /> : <WaxSeal tone="wax" size={32} />) : null}
              </span>
              <small>{d.today ? "Today" : d.day}</small>
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** The painted letter: tied and sealed, shaken when the wax cracks, then swapped for the open sheet. */
function Envelope({ name, stage, hint, onBreak, ready, sender }: { name: string; stage: "sealed" | "cracking" | "opening" | "open"; hint: string; onBreak?: () => void; ready?: boolean; sender?: Sender | null }) {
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
        {sender && stage !== "open" && <FolkFace sender={sender} size={64} className="a2-env__from" />}
      </div>
      <span className="a2-env__to">{sender && stage !== "open" ? <>From {sender.name}, for {name}</> : <>For {name}</>}</span>
      <span className="a2-env__hint">{hint}</span>
    </div>
  );
}

export function Letter({ lo, loName, onDone, onLedger }: {
  /** practice on one skill instead of today's letter */
  lo?: string | null; loName?: string | null;
  onDone?: () => void; onLedger?: () => void;
}) {
  const state = useGame((s) => s.state);
  const player = state?.player;
  const day = state?.world.day ?? 1;
  const nowWeek = state?.world.week ?? 1;
  const available = !!state?.check_available;
  const skills = usePipData((s) => s.skills);
  const [waiting] = useState(available);                              // as it stood when you sat down
  // the letter as it was left on this device: a pick not handed in, or an answer already marked (with its second go)
  const [kept] = useState<LetterDraft | null>(() => (lo ? null : readLetter(player?.id, day)));
  const reopened = !waiting && !!kept?.snap.res;                      // answered earlier today: the server has moved on, the desk has not
  const [stage, setStage] = useState<"sealed" | "cracking" | "opening" | "read">(reopened ? "read" : "sealed");
  const [extra, setExtra] = useState(false);
  const [marked, setMarked] = useState(reopened && kept?.snap.phase === "marked");
  const dealt = useDeal(null, !lo && waiting);
  const { deal, error, reload, round } = dealt;
  const question = reopened ? kept!.question : dealt.question;
  const driver = useMemo(() => (reopened ? tutorDriver(kept!.question) : dealt.driver), [reopened, kept, dealt.driver]);
  // a pick made before a reload is still on the letter when it is opened again
  const resume = kept && question && kept.question.id === question.id ? kept.snap : null;
  useEffect(() => { if (!reopened && resume && stage === "sealed") setStage("read"); }, [reopened, resume]);   // eslint-disable-line react-hooks/exhaustive-deps
  const sealAt = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { void usePipData.getState().loadSkills(); }, []);
  const still = reducedMotion();
  const first = (player?.merchant ?? "you").split(" ")[0];
  const after = () => { void usePipData.getState().loadSkills(true); void useGame.getState().refreshSignals(true); };
  const q = question;
  const sender = useMemo(() => (q ? senderFor(q) : null), [q]);
  // frozen when the letter is opened, so the till in the greeting does not tick while you read
  const opener = useMemo(() => (sender && q ? openerFor(sender, useGame.getState().state, q) : ""), [sender]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the writer asks about their own bakery or smithy, not one the student does not have
  const shown = useMemo(() => (q && sender ? { ...q, prompt: ownPrompt(sender, q.prompt).prompt } : q), [q, sender]);
  // the pile: a question on the seal that most needs one (kept steady while you work through it)
  const weakRef = useRef<ReturnType<typeof weakestSkill>>(null);
  const weak = extra && weakRef.current ? weakRef.current : (weakRef.current = weakestSkill(skills, nowWeek));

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

  if (extra && weak) {
    return (
      <div className="a2-letter">
        <div className="a2-letter__paper">
          <Eyebrow>From the pile</Eyebrow>
          <h3 className="a2-letter__title">{weak.short}</h3>
          <p className="a2-letter__why">{weak.band === "unseen" ? "A seal you have not pressed yet. First answers count the most." : `Your thinnest seal${weak.week === nowWeek ? " this week" : ""}${weak.pct != null ? `, at ${weak.pct}%` : ""}. Every answer here counts on the ledger.`}</p>
          <TutorCheck lo={weak.lo_id} onResult={after} onDone={onDone ?? onLedger} doneLabel={onDone ? "Back to the desk" : "Open the ledger"} />
        </div>
      </div>
    );
  }

  const answered = !reopened && (!waiting || (deal && !q));
  if (answered) {
    const todays = senderById(postWeek(player?.id, day, null, true).find((d) => d.today)?.posted?.sender);
    return (
      <div className="a2-letter">
        <div className="a2-letter__stage">
          <Envelope name={first} stage="open" hint={todays ? `${todays.name} has your reply` : "One letter a day"} />
        </div>
        <div className="a2-letter__done">
          <h3 className="a2-h">Today's letter is answered</h3>
          <p>{deal && !q && deal.done && waiting ? deal.message : "A fresh one arrives with the dawn, from whoever in town is most confused."}</p>
          <PostStrip />
          <div className="a2-letter__donebtns">
            {weak && <Btn variant="gold" block onClick={() => setExtra(true)}>One more from the pile: {weak.short}</Btn>}
            {onLedger && <Btn variant={weak ? "paper" : "gold"} block onClick={onLedger}>Pick a seal from the ledger</Btn>}
          </div>
        </div>
      </div>
    );
  }

  function breakSeal() {
    if (stage !== "sealed" || !q) return;
    sfx.play("open"); haptic("heavy");
    if (sealAt.current && !still) { const at = sealAt.current.querySelector(".a2-env__sealed") ?? sealAt.current; fx.burst({ at, kind: "spark", n: 14, dist: 70 }); fx.ring({ at }); }
    pipReact("pointing", sender ? `${sender.name} writes in a hurry. Read it twice.` : "Go on, then. It will not bite.", 3600);
    if (still) { setStage("read"); return; }
    setStage("cracking");
    window.setTimeout(() => { if (live.current) { setStage("opening"); sfx.play("page"); } }, 420);
    window.setTimeout(() => { if (live.current) { setStage("read"); sfx.play("whoosh"); } }, 1150);
  }

  if (stage !== "read") {
    const hint = q?.skills[0] ? `A question on ${q.skills[0].toLowerCase()}` : "A question from someone in town";
    return (
      <div className="a2-letter">
        <div className="a2-letter__stage" ref={sealAt}>
          <Envelope name={first} stage={stage} hint={hint} onBreak={breakSeal} ready={!!q} sender={sender} />
        </div>
        {error
          ? <div className="a2-letter__done"><p>{error}</p><Btn onClick={reload}>Try again</Btn></div>
          : (
            <div className="a2-letter__cta">
              <Btn variant="gold" size="lg" block shine={!!q && stage === "sealed"} busy={!q} disabled={!q || stage !== "sealed"} sound={false} onClick={breakSeal}
                   icon={q ? <WaxSeal tone="wax" size={30} /> : undefined}>Break the seal</Btn>
              <PostStrip />
              <p>One letter a day. A right answer earns a little effort back.</p>
            </div>
          )}
      </div>
    );
  }

  return (
    <div className="a2-letter">
      <motion.div className="a2-letter__paper a2-letter__paper--post" initial={still ? false : { opacity: 0, y: 40, scale: 0.94, rotate: -1.5 }} animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 240, damping: 24 }}>
        {q && shown && driver && sender && (
          <CheckCard key={`${q.id}:${round}`} question={shown} driver={driver}
                     intro={(
                       <div className="a2-letter__from">
                         <FolkFace sender={sender} size={56} />
                         <div className="a2-grow">
                           <span className="a2-letter__dear">Dear {first},</span>
                           <p className="a2-letter__opener">{opener}</p>
                         </div>
                       </div>
                     )}
                     signoff={<p className="a2-letter__sign">{sender.sign},<b>{sender.name}, {sender.role}</b></p>}
                     reply={(r, good) => (
                       <div className="a2-pipmsg a2-pipmsg--folk">
                         <FolkFace sender={sender} size={32} />
                         <p><b>{sender.name}:</b> {good ? sender.right : sender.wrong}</p>
                       </div>
                     )}
                     gainLine={(n) => `+${n} effort, with ${sender.name}'s thanks.`}
                     tail={marked ? <PostStrip fresh={!reopened} /> : null}
                     resume={resume}
                     onSnapshot={(snap) => {
                       saveLetter(player?.id, { day, question: q, snap });
                       if (snap.phase === "marked") setMarked(true);
                     }}
                     onResult={(r, n) => {
                       if (n === 0 || r.correct) markPosted(player?.id, day, { sender: sender.id, ok: r.correct });
                       setMarked(true); after();
                     }}
                     onNext={weak ? () => setExtra(true) : undefined} nextLabel={weak ? `One more from the pile: ${weak.short}` : undefined}
                     onDone={onDone ?? onLedger} doneLabel={onDone ? "Back to the desk" : "Open the ledger"} />
        )}
      </motion.div>
    </div>
  );
}
