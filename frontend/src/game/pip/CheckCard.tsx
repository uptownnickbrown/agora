/* CheckCard: one question from Pip, end to end. The question, big answers to
   tap (or a few lines to write), a beat while he reads it, a stamp for the
   mark, his note, how the class answered, and the skill's seal ticking up.
   Written answers carry on as a conversation (the refine loop).

   It is one shared component. The Roost feeds it the daily letter and
   practice; the Shop can feed it the question after a rush:

     <CheckCard question={{ id: sid, kind: "mcq", prompt, choices, choice_ids: choices.map((_, i) => i), ... }}
                driver={{ submit: ({ choice }) => shop.rushAnswer(sid, choice!).then(toCheckResult) }} />

   `question` and `driver` are all it needs; `checkQuestion()` below builds a
   question from loose parts. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../juice";
import { Btn, cx, Icon, Loading, Tag } from "../../ui";
import { game } from "../store";
import { bandOf, pipApi } from "./api";
import { usePipData } from "./data";
import { LINES, pickLine, pipReact } from "./mood";
import { BAND_WORD, Diagram, Md, PipFace, Stamp, StampTone, TypingDots, WaxSeal } from "./parts";
import type { Band, CheckDeal, CheckDriver, CheckMastery, CheckQuestion, CheckResult } from "./types";

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** Build a question from loose parts (for callers that are not the tutor). */
export function checkQuestion(p: { id: string; prompt: string; choices?: string[]; choice_ids?: number[]; context?: string | null; skills?: string[]; diagram?: CheckQuestion["diagram"] }): CheckQuestion {
  const choices = p.choices ?? [];
  return {
    id: p.id, kind: choices.length ? "mcq" : "free", prompt: p.prompt, choices, choice_ids: p.choice_ids ?? choices.map((_, i) => i),
    diagram: p.diagram ?? null, context: p.context ?? null, skills: p.skills ?? [], lo_ids: [], generated: false,
  };
}

/** Build a result from loose parts (for callers that are not the tutor). */
export function checkResult(p: { correct: boolean; feedback: string } & Partial<CheckResult>): CheckResult {
  return { score: null, correct_id: null, effort_gained: 0, renown_gained: 0, rounds_left: 0, split: [], mastery: null, counted: true, not_counted: null, ...p };
}

function markOf(q: CheckQuestion, r: CheckResult): { tone: StampTone; title: string; sub: string | null } {
  if (q.kind === "mcq") return r.correct ? { tone: "good", title: "Correct", sub: null } : { tone: "miss", title: "Not quite", sub: null };
  const s = r.score ?? (r.correct ? 100 : 0), sub = r.score != null ? `${r.score} of 100` : null;
  if (s >= 85) return { tone: "good", title: "Spot on", sub };
  if (r.correct) return { tone: "good", title: "Good", sub };
  if (s >= 40) return { tone: "near", title: "Nearly", sub };
  return { tone: "miss", title: "Not yet", sub };
}

/** The skill's seal after an answer: the ring fills from where it was to where it is now. */
export function MasteryTick({ m, short }: { m: CheckMastery; short?: string | null }) {
  const after = m.after ?? 0;
  const [pct, setPct] = useState(m.before ?? after);
  const band: Band = m.band ?? bandOf(after, 1);
  const rose = !!m.band_before && m.band_before !== band && ["unseen", "bronze", "silver", "gold"].indexOf(band) > ["unseen", "bronze", "silver", "gold"].indexOf(m.band_before);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = window.setTimeout(() => {
      setPct(after);
      if (rose) { sfx.play("star"); haptic("success"); if (ref.current) fx.burst({ at: ref.current.querySelector("svg") ?? ref.current, kind: "spark", n: 12, dist: 54 }); }
      else if (m.before != null && after > m.before) sfx.play("chime");
    }, 500);
    return () => window.clearTimeout(t);
  }, [after]);                                                         // eslint-disable-line react-hooks/exhaustive-deps
  const name = m.short ?? short ?? "This skill";
  const delta = m.before != null ? after - m.before : 0;
  return (
    <div className={cx("a2-check__tick", rose && "is-rose")} ref={ref}>
      <WaxSeal tone={band} size={54} pct={pct} />
      <div className="a2-grow">
        <b>{name}</b>
        <span>
          {rose ? <>The seal turns <em>{BAND_WORD[band].toLowerCase()}</em>.</> : delta > 0 ? "The seal fills a little more." : delta < 0 ? "The seal slips a touch. One good answer wins it back." : "Steady on the ledger."}
        </span>
      </div>
      <span className="a2-check__tickpct a2-num"><RollNumber value={pct} />%</span>
    </div>
  );
}

export interface CheckCardProps {
  question: CheckQuestion;
  driver: CheckDriver;
  onResult?: (r: CheckResult, round: number) => void;
  /** offer another question once this one is marked */
  onNext?: () => void;
  nextLabel?: string;
  onDone?: () => void;
  doneLabel?: string;
  /** tighter type and no skill chips: for a sheet or another screen's reveal */
  compact?: boolean;
  className?: string;
}

export function CheckCard({ question: q, driver, onResult, onNext, nextLabel = "Another question", onDone, doneLabel = "Done", compact, className }: CheckCardProps) {
  const [pick, setPick] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<"ask" | "marking" | "marked">("ask");
  const [res, setRes] = useState<CheckResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [thread, setThread] = useState<{ me: string; out: CheckResult }[]>([]);
  const [follow, setFollow] = useState("");
  const [refining, setRefining] = useState(false);
  const stampRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const last = thread.length ? thread[thread.length - 1].out : res;
  const mark = last ? markOf(q, last) : null;
  const canRefine = q.kind === "free" && !!driver.refine && !!res && (thread.length === 0 ? (res.score ?? 0) < 100 : last!.rounds_left > 0);

  function perform(out: CheckResult, round: number) {
    const m = markOf(q, out);
    sfx.play("stamp"); haptic("heavy");
    window.setTimeout(() => {
      if (!live.current) return;
      const at = stampRef.current;
      if (m.tone === "good") {
        sfx.play("success"); haptic("success");
        if (at && !reducedMotion()) fx.burst({ at, kind: "confetti", n: 16, dist: 90 });
        pipReact("celebrating", pickLine(LINES.right, q.id + round), 4600);
      } else if (m.tone === "near") {
        pipReact("pointing", pickLine(LINES.nearly, q.id + round));
      } else {
        sfx.play("sad");
        pipReact("concerned", pickLine(LINES.wrong, q.id + round), 4600);
      }
      if (out.effort_gained > 0 && at) { fx.floatText({ at, text: `+${out.effort_gained} effort`, tone: "gain" }); fx.bump("effort"); }
      if (out.renown_gained > 0 && at) fx.floatText({ at, text: `+${out.renown_gained} renown`, tone: "star" });
    }, 380);
  }

  async function submit() {
    if (phase !== "ask" || (q.kind === "mcq" ? pick == null : !text.trim())) return;
    setErr(null); setPhase("marking");
    pipReact("thinking", "Let me have a look at that.", 0);
    const t0 = performance.now();
    try {
      const out = await driver.submit(q.kind === "mcq" ? { choice: q.choice_ids[pick!] } : { text: text.trim() });
      await sleep(Math.max(0, 700 - (performance.now() - t0)));       // a beat of suspense, even when the server is quick
      if (!live.current) return;
      setRes(out); setPhase("marked");
      perform(out, 0);
      onResult?.(out, 0);
    } catch (e: any) {
      if (!live.current) return;
      setErr(e?.message || "That did not go through."); setPhase("ask");
      pipReact("concerned", "My quill slipped. Try that once more.");
    }
  }

  async function refine() {
    const me = follow.trim();
    if (!me || refining || !driver.refine) return;
    setRefining(true); setErr(null);
    pipReact("thinking", null, 0);
    try {
      const out = await driver.refine(me);
      if (!live.current) return;
      setThread((t) => [...t, { me, out }]);
      setFollow("");
      perform(out, thread.length + 1);
      onResult?.(out, thread.length + 1);
    } catch (e: any) {
      if (live.current) { setErr(e?.message || "That did not go through."); pipReact("concerned", "My quill slipped. Try that once more."); }
    }
    if (live.current) setRefining(false);
  }

  useEffect(() => {
    if (thread.length || refining) endRef.current?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [thread.length, refining]);

  const rightId = res ? (res.correct && pick != null ? q.choice_ids[pick] : res.correct_id) : null;
  const splitOf = (id: number) => res?.split.find((s) => s.id === id)?.pct ?? null;
  const marked = phase === "marked" && !!res;
  const still = reducedMotion();

  return (
    <div className={cx("a2-check", compact && "a2-check--compact", marked && "is-marked", className)}>
      <div className={cx("a2-check__headrow", !marked && (compact || !(q.skills.length > 0 || q.generated)) && "is-bare")}>
        {!compact && (q.skills.length > 0 || q.generated) && (
          <div className="a2-check__chips">
            {q.skills.slice(0, 2).map((s) => <Tag key={s} tone="forest">{s}</Tag>)}
            {q.generated && <Tag tone="gold">Freshly penned for you</Tag>}
          </div>
        )}
        <div className="a2-check__stampslot" ref={stampRef}>
          {marked && mark && <Stamp key={`${thread.length}`} tone={mark.tone} title={mark.title} sub={mark.sub} />}
        </div>
      </div>
      {q.context && <p className="a2-check__context">{q.context}</p>}
      <p className="a2-check__prompt">{q.prompt}</p>
      {q.diagram && <div className="a2-check__diagram"><Diagram spec={q.diagram} /></div>}

      {q.kind === "mcq" ? (
        <div className="a2-check__opts" role="radiogroup" aria-label="Your answer">
          {q.choices.map((c, i) => {
            const id = q.choice_ids[i];
            const right = marked && rightId === id, wrong = marked && pick === i && !res!.correct;
            const pct = marked ? splitOf(id) : null;
            return (
              <button key={i} type="button" role="radio" aria-checked={pick === i} disabled={phase !== "ask"}
                      className={cx("a2-check__opt", pick === i && "is-on", right && "is-right", wrong && "is-wrong", marked && !right && !wrong && "is-dim")}
                      onPointerDown={() => { if (phase === "ask") { sfx.play("pop"); haptic("tap"); } }}
                      onClick={() => { setPick(i); if (pick == null) pipReact("thinking", null, 2200); }}>
                <span className="a2-check__letter">{right ? <Icon.check /> : wrong ? <Icon.close /> : String.fromCharCode(65 + i)}</span>
                <span className="a2-check__opttext">
                  {c}
                  {pct != null && (
                    <span className="a2-check__share">
                      <i><motion.b initial={still ? false : { width: "0%" }} animate={{ width: `${Math.max(2, pct)}%` }} transition={{ duration: 0.7, delay: 0.5 + i * 0.08, ease: [0.22, 1, 0.36, 1] }} /></i>
                      <em className="a2-num">{pct}% of the class{pick === i ? ", you included" : ""}</em>
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      ) : !marked ? (
        <label className="a2-check__write">
          <span className="a2-check__writehint">In your own words. One or two sentences is plenty.</span>
          <textarea className="a2-check__area" rows={compact ? 3 : 4} value={text} disabled={phase !== "ask"} maxLength={900}
                    placeholder="Because..." onChange={(e) => setText(e.target.value)} />
        </label>
      ) : null}

      {phase === "marking" && (
        <div className="a2-check__reading"><PipFace pose="thinking" size={34} /><span>Pip reads it over his monocle</span><TypingDots /></div>
      )}
      {err && <p className="a2-check__err" role="alert">{err}</p>}

      {!marked && (
        <Btn variant="gold" size="lg" block className="a2-check__go" busy={phase === "marking"} shine={phase === "ask" && (q.kind === "mcq" ? pick != null : text.trim().length > 12)}
             disabled={phase !== "ask" || (q.kind === "mcq" ? pick == null : !text.trim())} onClick={submit}>
          {q.kind === "mcq" ? (pick == null ? "Tap your answer" : `Hand in ${String.fromCharCode(65 + pick)}`) : "Hand it to Pip"}
        </Btn>
      )}

      <AnimatePresence initial={false}>
        {marked && (
          <motion.div className="a2-check__after" initial={still ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.42 }}>
            <div className="a2-check__talk">
              {q.kind === "free" && <div className="a2-pipmsg a2-pipmsg--me"><p>{text.trim()}</p></div>}
              <div className="a2-pipmsg a2-pipmsg--pip">
                <PipFace size={32} pose={res!.correct ? "celebrating" : "talking"} />
                <p><Md text={res!.feedback || (res!.correct ? "Right you are." : "Not this time.")} /></p>
              </div>
              {thread.map((t, i) => {
                const m = markOf(q, t.out);
                return (
                  <React.Fragment key={i}>
                    <div className="a2-pipmsg a2-pipmsg--me"><p>{t.me}</p></div>
                    <div className="a2-pipmsg a2-pipmsg--pip">
                      <PipFace size={32} pose={t.out.correct ? "celebrating" : "talking"} />
                      <p><span className={cx("a2-check__chip", `a2-check__chip--${m.tone}`)}>{m.title}{m.sub ? `, ${m.sub}` : ""}</span> <Md text={t.out.feedback} /></p>
                    </div>
                  </React.Fragment>
                );
              })}
              {refining && <div className="a2-pipmsg a2-pipmsg--pip"><PipFace size={32} pose="thinking" /><p><TypingDots /></p></div>}
              <div ref={endRef} />
            </div>

            {canRefine && (
              <form className="a2-check__refine" onSubmit={(e) => { e.preventDefault(); void refine(); }}>
                <span className="a2-check__refinehint">
                  Sharpen your answer or ask him why. A better answer raises your mark.
                  {thread.length > 0 && <b> {last!.rounds_left} {last!.rounds_left === 1 ? "round" : "rounds"} left.</b>}
                </span>
                <div className="a2-pipcomposer">
                  <input className="a2-pipcomposer__input" value={follow} maxLength={600} placeholder="Add to your answer..." aria-label="Add to your answer"
                         onChange={(e) => setFollow(e.target.value)} />
                  <button type="submit" className="a2-pipcomposer__send" disabled={!follow.trim() || refining} aria-label="Send to Pip"><Icon.up /></button>
                </div>
              </form>
            )}

            {last!.effort_gained > 0 && <p className="a2-check__gain">+{last!.effort_gained} effort for today's first right answer.</p>}
            {last!.mastery && (last!.mastery.after != null || last!.mastery.band) && <MasteryTick key={thread.length} m={last!.mastery} short={q.skills[0]} />}
            {!last!.counted && <p className="a2-check__note">{last!.not_counted === "cooldown" ? "This one is resting after a miss, so the ledger stays where it was. It counts again in a couple of days." : "You have had this one already today, so the ledger stays where it was. It still sharpens you."}</p>}

            {(onNext || onDone) && (
              <div className="a2-check__foot">
                {onNext && <Btn variant={onDone ? "paper" : "gold"} block onClick={onNext}>{nextLabel}</Btn>}
                {onDone && <Btn variant="gold" block onClick={onDone}>{doneLabel}</Btn>}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** When the server's answer carries no mastery, read the seal before and after from the ledger itself. */
async function withTick(q: CheckQuestion, call: Promise<CheckResult>): Promise<CheckResult> {
  const lo = q.lo_ids[0];
  const was = usePipData.getState().skills?.find((s) => s.lo_id === lo) ?? null;
  const r = await call;
  if (r.mastery || !lo) return r;
  try {
    await usePipData.getState().loadSkills(true);
    const now = usePipData.getState().skills?.find((s) => s.lo_id === lo);
    if (now && now.pct != null) r.mastery = { before: was ? was.pct ?? 0 : null, after: now.pct, band: now.band, band_before: was?.band ?? null, short: now.short };
  } catch { /* the mark stands without the seal */ }
  return r;
}

/** Deal a question from the tutor (today's, or practice on one skill) and get a driver for it. */
export function useDeal(lo?: string | null, enabled = true) {
  const [deal, setDeal] = useState<CheckDeal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let on = true;
    setDeal(null); setError(null);
    pipApi().deal(lo).then((d) => { if (on) setDeal(d); }).catch((e) => { if (on) setError(e?.message || "Pip could not find his question cards."); });
    return () => { on = false; };
  }, [lo, n, enabled]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  const skills = usePipData((s) => s.skills);
  // name the skill in plain words when the server sends only its id
  const q = React.useMemo(() => {
    const raw = deal?.question ?? null;
    if (!raw || raw.skills.length || !skills) return raw;
    const names = raw.lo_ids.map((id) => skills.find((s) => s.lo_id === id)?.short).filter(Boolean) as string[];
    return names.length ? { ...raw, skills: names } : raw;
  }, [deal, skills]);
  useEffect(() => { if (enabled) void usePipData.getState().loadSkills(); }, [enabled]);
  const driver = React.useMemo<CheckDriver | null>(() => (q ? {
    submit: async (a) => { const r = await withTick(q, pipApi().answer(q, a)); void game().refresh(); return r; },
    refine: q.kind === "free" ? async (t) => { const r = await withTick(q, pipApi().refine(q, t)); void game().refresh(); return r; } : undefined,
  } : null), [q]);
  return { deal, question: q, error, reload, driver, round: n };
}

/** A tutor question, loaded and wired: practice on one skill, or today's when `lo` is empty. */
export function TutorCheck({ lo, onResult, onDone, doneLabel, compact }: {
  lo?: string | null; onResult?: (r: CheckResult) => void; onDone?: () => void; doneLabel?: string; compact?: boolean;
}) {
  const { deal, question, error, reload, driver, round } = useDeal(lo);
  if (error) return <div className="a2-check__empty"><p>{error}</p><Btn onClick={reload}>Try again</Btn></div>;
  if (!deal) return <Loading label="Pip shuffles his question cards" />;
  if (!question || !driver) {
    return <div className="a2-check__empty"><PipFace size={56} pose="wink" /><p>{deal.done ? deal.message : "Nothing to ask just now."}</p>{onDone && <Btn onClick={onDone}>{doneLabel ?? "Done"}</Btn>}</div>;
  }
  return <CheckCard key={`${question.id}:${round}`} question={question} driver={driver} compact={compact} onResult={(r) => onResult?.(r)}
                    onNext={reload} onDone={onDone} doneLabel={doneLabel} />;
}
