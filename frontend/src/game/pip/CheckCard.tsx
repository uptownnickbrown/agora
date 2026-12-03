/* CheckCard: one question from Pip, end to end. The question, big answers to
   tap (or a few lines to write), a beat while he reads it, a stamp for the
   mark, his note, how the class answered, and the skill's seal ticking up.
   Written answers carry on as a conversation (the refine loop).

   A wrong pick with a note on it (`why_wrong`) does not give the game away:
   the answer stays crossed out, Pip's note on that exact slip opens under it,
   and the student can have another go (never counted: the first answer is the
   one on the ledger) or ask to see the answer. Once it is all on the table, a
   wrong pick that the student thinks holds up can be argued: "make your case"
   goes through the refine loop (`driver.appeal`).

   It is one shared component. The Roost feeds it the daily letter and
   practice; the Shop feeds it the question after a rush:

     <CheckCard compact question={checkQuestion({ id, prompt, choices })}
                driver={{ submit: async ({ choice }) => checkResult({ correct, feedback, correct_id, why_wrong }) }} />

   `question` and `driver` are all it needs. Without `driver.retry` the card
   marks a second go itself from `correct_id`; without `driver.appeal` there is
   no appeal. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../juice";
import { Btn, cx, Icon, Loading, Tag } from "../../ui";
import { game } from "../store";
import { bandOf, pipApi, stripNote } from "./api";
import { usePipData } from "./data";
import { LINES, pickLine, pipReact } from "./mood";
import { BAND_WORD, Diagram, Md, PipFace, Stamp, StampTone, TypingDots, WaxSeal } from "./parts";
import type { AppealResult, Band, CheckDeal, CheckDriver, CheckMastery, CheckQuestion, CheckResult, CheckSnapshot } from "./types";

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
const LETTER = (i: number) => String.fromCharCode(65 + i);

/** Build a question from loose parts (for callers that are not the tutor). */
export function checkQuestion(p: { id: string; prompt: string; choices?: string[]; choice_ids?: number[]; context?: string | null; skills?: string[]; lo_ids?: string[]; diagram?: CheckQuestion["diagram"] }): CheckQuestion {
  const choices = p.choices ?? [];
  return {
    id: p.id, kind: choices.length ? "mcq" : "free", prompt: p.prompt, choices, choice_ids: p.choice_ids ?? choices.map((_, i) => i),
    diagram: p.diagram ?? null, context: p.context ?? null, skills: p.skills ?? [], lo_ids: (p.lo_ids ?? []).filter(Boolean), generated: false, contract: "pos",
  };
}

/** Build a result from loose parts (for callers that are not the tutor). Pass `why_wrong` when the server has a
    note on the option picked and the card leads with it. */
export function checkResult(p: { correct: boolean; feedback: string } & Partial<CheckResult>): CheckResult {
  const why = p.correct ? null : (p.why_wrong ?? null) || null;
  return {
    score: null, correct_id: null, effort_gained: 0, renown_gained: 0, rounds_left: 0, split: [], mastery: null, counted: true, not_counted: null,
    graded: true, appealable: false, ...p, why_wrong: why, explain: p.explain ?? stripNote(p.feedback, why),
  };
}

function markOf(q: CheckQuestion, r: CheckResult): { tone: StampTone; title: string; sub: string | null } {
  if (q.kind === "mcq") return r.correct ? { tone: "good", title: "Correct", sub: null } : { tone: "miss", title: "Not quite", sub: null };
  const s = r.score ?? (r.correct ? 100 : 0), sub = r.score != null ? `${r.score} of 100` : null;
  if (s >= 85) return { tone: "good", title: "Spot on", sub };
  if (r.correct) return { tone: "good", title: "Good", sub };
  if (s >= 40) return { tone: "near", title: "Nearly", sub };
  return { tone: "miss", title: "Not yet", sub };
}

/** "The answer: "X". The general idea..." -> the general idea. */
const generalOf = (explain: string) => explain.replace(/^(not quite\.\s*)?the answer:\s*["“][^"”]*["”]\.?\s*/i, "").trim();

/** The skill's seal after an answer: the ring fills from where it was to where it is now. */
export function MasteryTick({ m, short, lo, good, settled }: { m: CheckMastery; short?: string | null; /** the objective, to name it and count its answers from the ledger */ lo?: string | null; /** the answer just marked was a good one */ good?: boolean; /** shown again later: no roll, no chime */ settled?: boolean }) {
  const after = m.after ?? 0;
  // A good answer never shows the seal sliding back: a slip is only ever the price of a miss.
  const held = !!good && m.before != null && after <= m.before;
  const [pct, setPct] = useState(held || settled ? after : m.before ?? after);
  const band: Band = m.band ?? bandOf(after, 1);
  const rose = !!m.band_before && m.band_before !== band && ["unseen", "bronze", "silver", "gold"].indexOf(band) > ["unseen", "bronze", "silver", "gold"].indexOf(m.band_before);
  const ref = useRef<HTMLDivElement>(null);
  const skills = usePipData((s) => s.skills);
  const known = m.short ?? short ?? null;
  const sk = skills?.find((k) => (lo && k.lo_id === lo) || (known && k.short === known)) ?? null;
  const name = known ?? sk?.short ?? null;
  // a seal with one or two answers on it has no figure worth quoting yet: 80% after one answer reads as fake or finished
  const answers = sk ? sk.attempts : null;
  const early = answers != null ? answers < 3 : m.before == null;
  useEffect(() => {
    if (settled) return;
    const t = window.setTimeout(() => {
      setPct(after);
      if (rose) { sfx.play("star"); haptic("success"); if (ref.current) fx.burst({ at: ref.current.querySelector("svg") ?? ref.current, kind: "spark", n: 12, dist: 54 }); }
      else if (m.before != null && after > m.before) sfx.play("chime");
    }, 500);
    return () => window.clearTimeout(t);
  }, [after]);                                                         // eslint-disable-line react-hooks/exhaustive-deps
  const delta = m.before != null ? after - m.before : 0;
  const n = Math.max(1, Math.min(3, answers ?? 1));
  return (
    <div className={cx("a2-check__tick", rose && "is-rose", early && "is-early")} ref={ref}>
      <WaxSeal tone={early ? "wax" : band} size={54} pct={early ? (n / 3) * 100 : pct} />
      <div className="a2-grow">
        <b>{name ?? "Your Ledger of Seals"}</b>
        <span>
          {early ? (n <= 1 ? "A first mark on this seal. It shows a figure after three answers." : "Two answers in. One more and the seal shows its figure.")
            : rose ? <>The seal turns <em>{BAND_WORD[band].toLowerCase()}</em>.</>
            : delta > 0 ? "The seal fills a little more."
            : held ? (after >= 85 ? "Pressed deep, and it holds." : "A good answer. The seal holds firm.")
            : delta < 0 ? "The seal slips a touch. One good answer wins it back."
            : "Steady on the ledger."}
        </span>
      </div>
      {early
        ? <span className="a2-check__tickdots" role="img" aria-label={`${n} of 3 answers`}>{[0, 1, 2].map((i) => <i key={i} className={cx(i < n && "is-on")} />)}</span>
        : <span className="a2-check__tickpct a2-num"><RollNumber value={pct} />%</span>}
    </div>
  );
}

/** Pip's margin note on one wrong option: what tempts about it and the idea that fixes it. */
function WhyNot({ pos, note, still, quiet }: { pos: number; note: string; still: boolean; quiet?: boolean }) {
  return (
    <motion.div className={cx("a2-check__whynot", quiet && "is-quiet")} role="note" aria-label={`Pip on answer ${LETTER(pos)}`}
                initial={still ? false : { opacity: 0, height: 0, y: -6 }} animate={{ opacity: 1, height: "auto", y: 0 }}
                transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}>
      <div className="a2-check__whynotin">
        <PipFace size={34} pose="pointing" />
        <div className="a2-grow">
          <span className="a2-check__whyhead">Why not {LETTER(pos)}?</span>
          <p><Md text={note} /></p>
        </div>
      </div>
    </motion.div>
  );
}

/* ───────── "my answer holds up" ───────── */

const APPEAL_STARTERS = ["If you read it as ", "In my shop, ", "It depends on "];

function AppealBox({ pos, appeal, onSettled }: { pos: number; appeal: (text: string) => Promise<AppealResult>; onSettled?: (a: AppealResult) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [out, setOut] = useState<AppealResult | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const stampRef = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const ready = text.trim().length >= 12 && !APPEAL_STARTERS.some((s) => s.trim() === text.trim());

  async function send() {
    if (!ready || busy) return;
    setBusy(true); setErr(null);
    pipReact("thinking", "Let me weigh that properly.", 0);
    try {
      const a = await appeal(text.trim());
      if (!live.current) return;
      setOut(a);
      sfx.play("stamp"); haptic("heavy");
      window.setTimeout(() => {
        if (!live.current) return;
        if (a.upheld === true) {
          sfx.play("success"); haptic("success");
          if (stampRef.current && !reducedMotion()) fx.burst({ at: stampRef.current, kind: "confetti", n: 14, dist: 80 });
          pipReact("celebrating", pickLine(LINES.appealUp, text.length), 5200);
        } else if (a.upheld === false) pipReact("talking", pickLine(LINES.appealDown, text.length), 5200);
        else pipReact("ledger", "Filed for your instructor. I will look again when I am back at my desk.", 4600);
      }, 340);
      onSettled?.(a);
    } catch (e: any) {
      if (live.current) { setErr(e?.message || "That did not reach Pip. Try once more."); pipReact("concerned", null, 2600); }
    }
    if (live.current) setBusy(false);
  }

  if (out) {
    const tone: StampTone = out.upheld === true ? "good" : out.upheld === false ? "miss" : "near";
    return (
      <div className={cx("a2-check__appeal is-done", `is-${out.upheld === true ? "up" : out.upheld === false ? "down" : "filed"}`)}>
        <div className="a2-check__appealhead">
          <span>Your case for {LETTER(pos)}</span>
          <div ref={stampRef}><Stamp tone={tone} title={out.upheld === true ? "Fair point" : out.upheld === false ? "It stands" : "Filed"} /></div>
        </div>
        <div className="a2-pipmsg a2-pipmsg--me"><p>{text.trim()}</p></div>
        <div className="a2-pipmsg a2-pipmsg--pip">
          <PipFace size={32} pose={out.upheld === true ? "celebrating" : out.upheld === false ? "talking" : "ledger"} />
          <p><Md text={out.feedback || (out.upheld == null ? "I am away from my desk just now, so your case goes in the pile your instructor reads. Nothing on your ledger moves until someone has read it." : "Thank you. I have read it.")} /></p>
        </div>
        <p className="a2-check__note">
          {out.upheld === true ? (out.counted ? "Pip counts your reasoning on the ledger. The answer key stays as it is." : "Pip agrees. The ledger had already counted this one.")
            : out.upheld === false ? "Your first mark stands. Your instructor can see your case."
            : "Your instructor sees every case in the pile."}
          {out.appeals_left != null && out.appeals_left >= 0 && <> {out.appeals_left === 0 ? "That was your last appeal for today." : `${out.appeals_left} ${out.appeals_left === 1 ? "appeal" : "appeals"} left today.`}</>}
        </p>
      </div>
    );
  }

  if (!open) {
    return (
      <button type="button" className="a2-check__appealbtn" onClick={() => { setOpen(true); sfx.play("page"); window.requestAnimationFrame(() => areaRef.current?.focus()); }}>
        <span><b>Think {LETTER(pos)} holds up?</b><small>Make your case to Pip. If it is sound, it counts.</small></span>
        <Icon.chevron />
      </button>
    );
  }

  return (
    <form className="a2-check__appeal" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <div className="a2-check__appealhead"><span>Your case for {LETTER(pos)}</span></div>
      <p className="a2-check__appealhint">Say how you read the question and why your answer follows. Pip reads it properly, and your instructor sees every case.</p>
      <div className="a2-check__starters" role="group" aria-label="Ways to start your case">
        {APPEAL_STARTERS.map((st) => (
          <button key={st} type="button" className={cx("a2-check__starter", text.startsWith(st) && "is-on")} disabled={busy}
                  onPointerDown={() => { sfx.play("tick"); haptic("tick"); }}
                  onClick={() => {
                    const used = APPEAL_STARTERS.find((x) => text.startsWith(x));
                    setText(st + (used ? text.slice(used.length) : text).replace(/^\s+/, ""));
                    window.requestAnimationFrame(() => { const el = areaRef.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
                  }}>{st.trim()}…</button>
        ))}
      </div>
      <textarea ref={areaRef} className="a2-check__area" rows={3} value={text} maxLength={600} disabled={busy} aria-label={`Why ${LETTER(pos)} holds up`}
                placeholder="My answer holds up because..." onChange={(e) => setText(e.target.value)} />
      {busy && <div className="a2-check__reading"><PipFace pose="thinking" size={34} /><span>Pip weighs your case</span><TypingDots /></div>}
      {err && <p className="a2-check__err" role="alert">{err}</p>}
      <div className="a2-check__appealbtns">
        <Btn variant="ghost" onClick={() => { setOpen(false); setErr(null); }} disabled={busy}>Never mind</Btn>
        <Btn variant="forest" busy={busy} disabled={!ready} onClick={() => void send()}>Send my case</Btn>
      </div>
    </form>
  );
}

/* ───────── the card ───────── */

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
  /** set above the question (a letter's greeting and opening lines) */
  intro?: React.ReactNode;
  /** set under the question, before the answers (a letter's sign-off) */
  signoff?: React.ReactNode;
  /** what the asker says once it is marked, shown ahead of Pip's note */
  reply?: (r: CheckResult, good: boolean) => React.ReactNode;
  /** set after the mark and the seal, above the buttons */
  tail?: React.ReactNode;
  /** how to word the effort a first right answer earns */
  gainLine?: (effort: number) => string;
  /** put the card back as it was left: the pick not yet handed in, a wrong answer with Pip's note and the second go
      still open, or the whole thing marked. Read once, when the card mounts. */
  resume?: CheckSnapshot | null;
  /** told each time the card comes to rest somewhere worth remembering (never mid-mark) */
  onSnapshot?: (s: CheckSnapshot) => void;
}

/** Ways into a written answer: tap one and carry on from there. */
function startersFor(q: CheckQuestion): string[] {
  const p = q.prompt.toLowerCase();
  const out: string[] = [];
  if (/\bwhy\b|explain|how come/.test(p)) out.push("Because ");
  if (/price|dear|cheap|cost/.test(p)) out.push("The price ");
  if (/give up|instead|trade|speciali|advantage|choose|worth/.test(p)) out.push("What you give up is ");
  if (/buyer|customer|demand/.test(p)) out.push("Buyers would ");
  if (/seller|supply|maker|producer/.test(p)) out.push("Sellers would ");
  for (const s of ["Because ", "In my shop, ", "It depends on ", "The price "]) if (out.length < 4 && !out.includes(s)) out.push(s);
  return out.slice(0, 4);
}

type Phase = "ask" | "marking" | "missed" | "retry" | "remarking" | "marked";

export function CheckCard({ question: q, driver, onResult, onNext, nextLabel = "Another question", onDone, doneLabel = "Done", compact, className, intro, signoff, reply, tail, gainLine, resume, onSnapshot }: CheckCardProps) {
  const areaRef = useRef<HTMLTextAreaElement>(null);
  // a snapshot only makes sense against the question it was taken on: a pick past the end, or a mark with no result, is dropped
  const [from] = useState<CheckSnapshot | null>(() => {
    if (!resume) return null;
    const inRange = (n: number | null) => n == null || (Number.isInteger(n) && n >= 0 && n < Math.max(1, q.choices.length));
    if (!inRange(resume.pick) || !inRange(resume.firstPos) || (resume.phase !== "ask" && !resume.res)) return null;
    return resume;
  });
  const [pick, setPick] = useState<number | null>(from?.pick ?? null);
  const [text, setText] = useState(from?.text ?? "");
  const [phase, setPhase] = useState<Phase>(from?.phase ?? "ask");
  const [res, setRes] = useState<CheckResult | null>(from?.res ?? null);
  /** the second go after a wrong pick (never counted) */
  const [second, setSecond] = useState<CheckResult | null>(from?.second ?? null);
  /** positions tried and found wrong, with Pip's note on each when there is one */
  const [tried, setTried] = useState<{ pos: number; note: string | null }[]>(from?.tried ?? []);
  const [firstPos, setFirstPos] = useState<number | null>(from?.firstPos ?? null);
  const [err, setErr] = useState<string | null>(null);
  const [thread, setThread] = useState<{ me: string; out: CheckResult }[]>(() => (Array.isArray(from?.thread) ? from!.thread : []));
  const [follow, setFollow] = useState("");
  const [refining, setRefining] = useState(false);
  const stampRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const againRef = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const snapRef = useRef(onSnapshot);
  snapRef.current = onSnapshot;
  useEffect(() => {
    if (phase === "marking" || phase === "remarking") return;          // mid-mark: the last resting place stands
    if (phase === "ask" && pick == null && !text.trim()) return;       // nothing to remember yet
    snapRef.current?.({ phase, pick, text, res, second, tried, firstPos, thread });
  }, [phase, pick, text, res, second, tried, firstPos, thread]);

  // a written answer has to say something past the opening it was started from
  const starters = q.kind === "free" ? startersFor(q) : [];
  const wrote = text.trim().length >= 3 && !starters.some((st) => st.trim() === text.trim());
  const last = thread.length ? thread[thread.length - 1].out : res;
  // a reply that carried no grade (a clarifying question, a refine that lost a race) leaves the mark where it was
  const graded = [...thread].reverse().find((t) => t.out.graded)?.out ?? res;
  const shown = phase === "missed" || phase === "retry" || phase === "remarking" || phase === "marked";
  const marked = phase === "marked" && !!res;
  const mark = !shown || !res ? null
    : second ? (second.correct ? { tone: "near" as StampTone, title: "Got there", sub: "second go" } : { tone: "miss" as StampTone, title: "Not quite", sub: null })
    : markOf(q, graded!);
  const canRefine = q.kind === "free" && !!driver.refine && !!res && (thread.length === 0 ? (res.score ?? 0) < 100 : last!.rounds_left > 0);
  const still = reducedMotion();

  function perform(out: CheckResult, round: number) {
    if (!out.graded) { pipReact("talking", null, 2600); return; }
    const m = markOf(q, out);
    sfx.play("stamp"); haptic("heavy");
    window.setTimeout(() => {
      if (!live.current) return;
      const at = stampRef.current;
      if (m.tone === "good") {
        sfx.play("success"); haptic("success");
        if (at && !still) fx.burst({ at, kind: "confetti", n: 16, dist: 90 });
        pipReact("celebrating", pickLine(LINES.right, q.id + round), 4600);
      } else if (m.tone === "near") {
        pipReact("pointing", pickLine(LINES.nearly, q.id + round));
      } else {
        sfx.play("sad");
        pipReact(out.why_wrong ? "pointing" : "concerned", pickLine(out.why_wrong ? LINES.mistake : LINES.wrong, q.id + round), 4600);
      }
      if (out.effort_gained > 0 && at) { fx.floatText({ at, text: `+${out.effort_gained} effort`, tone: "gain" }); fx.bump("effort"); }
      if (out.renown_gained > 0 && at) fx.floatText({ at, text: `+${out.renown_gained} renown`, tone: "star" });
    }, 380);
  }

  // a second go only makes sense when Pip has said why the first one slipped and there are still options to weigh
  const retryable = (r: CheckResult) => q.kind === "mcq" && !r.correct && !!r.why_wrong && r.correct_id != null && q.choices.length >= 3;

  async function submit() {
    if (phase !== "ask" || (q.kind === "mcq" ? pick == null : !wrote)) return;
    setErr(null); setPhase("marking");
    pipReact("thinking", "Let me have a look at that.", 0);
    const t0 = performance.now();
    try {
      const out = await driver.submit(q.kind === "mcq" ? { choice: q.choice_ids[pick!], pos: pick! } : { text: text.trim() });
      await sleep(Math.max(0, 700 - (performance.now() - t0)));       // a beat of suspense, even when the server is quick
      if (!live.current) return;
      setRes(out);
      if (q.kind === "mcq" && !out.correct && pick != null) { setTried([{ pos: pick, note: out.why_wrong }]); setFirstPos(pick); }
      if (retryable(out)) {
        setPhase("missed"); setPick(null);
        window.setTimeout(() => { if (live.current) againRef.current?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" }); }, 700);
      } else setPhase("marked");
      perform(out, 0);
      onResult?.(out, 0);
    } catch (e: any) {
      if (!live.current) return;
      setErr(e?.message || "That did not go through."); setPhase("ask");
      pipReact("concerned", "My quill slipped. Try that once more.");
    }
  }

  function startRetry() {
    setPhase("retry"); setPick(null);
    pipReact("thinking", "Go on. Weigh the others against my note.", 0);
  }

  function reveal() {
    setPhase("marked");
    pipReact("talking", null, 2600);
    sfx.play("page");
  }

  async function submitRetry() {
    if (phase !== "retry" || pick == null || !res) return;
    setPhase("remarking");
    pipReact("thinking", null, 0);
    const t0 = performance.now();
    const choice = q.choice_ids[pick];
    // marked here from what the first answer revealed, unless the asker can mark a second go itself
    const local = () => checkResult({ correct: res.correct_id != null && choice === res.correct_id, feedback: "", correct_id: res.correct_id, counted: false, not_counted: "same_day" });
    let out: CheckResult;
    try { out = driver.retry ? await driver.retry({ choice, pos: pick }) : local(); } catch { out = local(); }
    await sleep(Math.max(0, 650 - (performance.now() - t0)));
    if (!live.current) return;
    if (out.correct_id == null) out = { ...out, correct_id: res.correct_id };
    setSecond(out);
    if (!out.correct) setTried((t) => [...t, { pos: pick, note: out.why_wrong }]);
    setPhase("marked");
    sfx.play("stamp"); haptic("heavy");
    window.setTimeout(() => {
      if (!live.current) return;
      const at = stampRef.current;
      if (out.correct) {
        sfx.play("chime"); haptic("success");
        if (at && !still) fx.burst({ at, kind: "spark", n: 12, dist: 70 });
        pipReact("celebrating", pickLine(LINES.secondRight, q.id), 4600);
      } else {
        sfx.play("sad");
        pipReact("talking", pickLine(LINES.secondWrong, q.id), 4600);
      }
    }, 380);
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
    if (thread.length || refining) endRef.current?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
  }, [thread.length, refining]);                                        // eslint-disable-line react-hooks/exhaustive-deps

  const rightId = !res ? null
    : res.correct ? (pick != null ? q.choice_ids[pick] : res.correct_id)
    : res.correct_id ?? (second?.correct && pick != null ? q.choice_ids[pick] : second?.correct_id ?? null);
  const splitOf = (id: number) => res?.split.find((s) => s.id === id)?.pct ?? null;
  const pickable = phase === "ask" || phase === "retry";
  const triedAt = (i: number) => tried.find((t) => t.pos === i) ?? null;
  const noted = tried.some((t) => !!t.note);
  // Pip's closing note: with the slip already explained under the answer, he says the rest
  const general = res ? generalOf(res.explain) : "";
  const pipText = !res ? "" : !noted ? res.feedback || (res.correct ? "Right you are." : "Not this time.")
    : second?.correct ? `There it is. ${general}`.trim()
    : res.explain || res.feedback;
  const good = !!res && (markOf(q, res).tone === "good" || !!second?.correct);

  return (
    <div className={cx("a2-check", compact && "a2-check--compact", shown && "is-marked", className)}>
      <div className={cx("a2-check__headrow", !shown && (compact || !!intro || !(q.skills.length > 0 || q.generated)) && "is-bare", !!intro && "is-over")}>
        {!compact && !intro && (q.skills.length > 0 || q.generated) && (
          <div className="a2-check__chips">
            {q.skills.slice(0, 2).map((s) => <Tag key={s} tone="forest">{s}</Tag>)}
            {q.generated && <Tag tone="gold">Freshly penned for you</Tag>}
          </div>
        )}
        <div className="a2-check__stampslot" ref={stampRef}>
          {shown && mark && <Stamp key={`${thread.length}:${second ? 1 : 0}`} tone={mark.tone} title={mark.title} sub={mark.sub} />}
        </div>
      </div>
      {intro}
      {q.context && <p className="a2-check__context">{q.context}</p>}
      <p className="a2-check__prompt">{q.prompt}</p>
      {q.diagram && <div className="a2-check__diagram"><Diagram spec={q.diagram} /></div>}
      {signoff}

      {q.kind === "mcq" ? (
        <div className="a2-check__opts" role="radiogroup" aria-label="Your answer">
          {q.choices.map((c, i) => {
            const id = q.choice_ids[i];
            const t = triedAt(i);
            const right = marked && rightId === id;
            const wrong = !!t || (marked && pick === i && !res!.correct && !second);
            const pct = marked ? splitOf(id) : null;
            const on = pickable && pick === i;
            return (
              <React.Fragment key={i}>
                <button type="button" role="radio" aria-checked={pick === i} disabled={!pickable || !!t}
                        className={cx("a2-check__opt", on && "is-on", (phase === "marking" || phase === "remarking") && pick === i && "is-on", right && "is-right", wrong && "is-wrong",
                                      marked && !right && !wrong && "is-dim", phase === "retry" && !t && "is-again")}
                        onPointerDown={() => { if (pickable && !t) { sfx.play("pop"); haptic("tap"); } }}
                        onClick={() => { if (!pickable || t) return; setPick(i); if (pick == null && phase === "ask") pipReact("thinking", undefined, 2200); }}>
                  <span className="a2-check__letter">{right ? <Icon.check /> : wrong ? <Icon.close /> : LETTER(i)}</span>
                  <span className="a2-check__opttext">
                    {c}
                    {firstPos === i && shown && <span className="a2-check__yours">{second ? "Your first answer" : "Your answer"}</span>}
                    {pct != null && (
                      <span className="a2-check__share">
                        <i><motion.b initial={still ? false : { width: "0%" }} animate={{ width: `${Math.max(2, pct)}%` }} transition={{ duration: 0.7, delay: 0.5 + i * 0.08, ease: [0.22, 1, 0.36, 1] }} /></i>
                        <em className="a2-num">{pct}% of the class{(firstPos ?? pick) === i ? ", you included" : ""}</em>
                      </span>
                    )}
                  </span>
                </button>
                <AnimatePresence initial={false}>
                  {t?.note && <WhyNot key={`n${i}`} pos={i} note={t.note} still={still} quiet={marked && !!second && second.correct} />}
                </AnimatePresence>
              </React.Fragment>
            );
          })}
        </div>
      ) : !shown ? (
        <div className="a2-check__write">
          <span className="a2-check__writehint" id={`wh-${q.id}`}>{text.trim() ? "Carry on in your own words. One or two sentences is plenty." : "Tap a way in, then finish the thought. One or two sentences is plenty."}</span>
          <div className="a2-check__starters" role="group" aria-label="Ways to start your answer">
            {starters.map((st) => (
              <button key={st} type="button" className={cx("a2-check__starter", text.startsWith(st) && "is-on")} disabled={phase !== "ask"}
                      onPointerDown={() => { sfx.play("tick"); haptic("tick"); }}
                      onClick={() => {
                        // swap the opening if they have not written past it yet; otherwise leave their words alone
                        const used = starters.find((x) => text.startsWith(x));
                        const rest = used ? text.slice(used.length) : text;
                        setText(st + rest.replace(/^\s+/, ""));
                        window.requestAnimationFrame(() => { const el = areaRef.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
                      }}>
                {st.trim()}…
              </button>
            ))}
          </div>
          <textarea ref={areaRef} className="a2-check__area" rows={compact ? 3 : 4} value={text} disabled={phase !== "ask"} maxLength={900} aria-label="Your answer" aria-describedby={`wh-${q.id}`}
                    placeholder="Or just start writing..." onChange={(e) => setText(e.target.value)} />
        </div>
      ) : null}

      {(phase === "marking" || phase === "remarking") && (
        <div className="a2-check__reading"><PipFace pose="thinking" size={34} /><span>{phase === "remarking" ? "Pip checks your second go" : "Pip reads it over his monocle"}</span><TypingDots /></div>
      )}
      {err && <p className="a2-check__err" role="alert">{err}</p>}

      {(phase === "ask" || phase === "marking") && (
        <Btn variant="gold" size="lg" block className="a2-check__go" busy={phase === "marking"} shine={phase === "ask" && (q.kind === "mcq" ? pick != null : text.trim().length > 12)}
             disabled={phase !== "ask" || (q.kind === "mcq" ? pick == null : !wrote)} onClick={submit}>
          {q.kind === "mcq" ? (pick == null ? "Tap your answer" : `Hand in ${LETTER(pick)}`) : wrote || !text.trim() ? "Hand it to Pip" : "Finish the thought"}
        </Btn>
      )}

      {(phase === "missed" || phase === "retry" || phase === "remarking") && (
        <motion.div className="a2-check__again" ref={againRef} initial={still ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, delay: phase === "missed" ? 0.5 : 0 }}>
          {phase === "missed" ? (
            <>
              <Btn variant="gold" size="lg" block shine onClick={startRetry}>Have another go</Btn>
              <Btn variant="ghost" block onClick={reveal}>Show me the answer</Btn>
            </>
          ) : (
            <>
              <Btn variant="gold" size="lg" block busy={phase === "remarking"} disabled={pick == null || phase === "remarking"} shine={pick != null} onClick={() => void submitRetry()}>
                {pick == null ? "Pick another answer" : `Try ${LETTER(pick)} instead`}
              </Btn>
              <Btn variant="ghost" block disabled={phase === "remarking"} onClick={reveal}>Show me the answer</Btn>
            </>
          )}
          <p className="a2-check__againnote">{res && !res.counted ? "Practice only, so try freely." : "Your first answer is the one on the ledger. A second go is just for you."}</p>
        </motion.div>
      )}

      <AnimatePresence initial={false}>
        {marked && (
          <motion.div className="a2-check__after" initial={still ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: second || noted ? 0.2 : 0.42 }}>
            <div className="a2-check__talk">
              {q.kind === "free" && <div className="a2-pipmsg a2-pipmsg--me"><p>{text.trim()}</p></div>}
              {reply?.(res!, good)}
              <div className="a2-pipmsg a2-pipmsg--pip">
                <PipFace size={32} pose={res!.correct || second?.correct ? "celebrating" : "talking"} />
                <p><Md text={pipText} /></p>
              </div>
              {thread.map((t, i) => {
                const m = markOf(q, t.out);
                return (
                  <React.Fragment key={i}>
                    <div className="a2-pipmsg a2-pipmsg--me"><p>{t.me}</p></div>
                    <div className="a2-pipmsg a2-pipmsg--pip">
                      <PipFace size={32} pose={!t.out.graded ? "talking" : t.out.correct ? "celebrating" : "talking"} />
                      <p>{t.out.graded && <><span className={cx("a2-check__chip", `a2-check__chip--${m.tone}`)}>{m.title}{m.sub ? `, ${m.sub}` : ""}</span> </>}<Md text={t.out.feedback || "Noted."} /></p>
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

            {graded!.effort_gained > 0 && <p className="a2-check__gain">{gainLine ? gainLine(graded!.effort_gained) : `+${graded!.effort_gained} effort for today's first right answer.`}</p>}
            {graded!.mastery && (graded!.mastery.after != null || graded!.mastery.band) && <MasteryTick key={thread.length} m={graded!.mastery} short={q.skills[0]} lo={q.lo_ids[0] ?? null} good={markOf(q, graded!).tone === "good"} settled={from?.phase === "marked" && thread.length === (from?.thread?.length ?? 0)} />}
            {!last!.counted && (
              <p className="a2-check__note">
                {last!.not_counted === "cooldown" ? "This one is resting after a miss, so the ledger stays where it was. It counts again in a couple of days."
                  : last!.not_counted === "settled" ? "Pip's reply leaves your mark where it was."
                  : "You have had this one already today, so the ledger stays where it was. It still sharpens you."}
              </p>
            )}
            {second && res!.counted && <p className="a2-check__note">Your first answer is the one on the ledger. The second go was for you.</p>}

            {driver.appeal && res!.appealable && firstPos != null && <AppealBox pos={firstPos} appeal={driver.appeal} />}

            {tail}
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
  if (r.mastery || !lo || !r.counted) return r;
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
  const driver = React.useMemo<CheckDriver | null>(() => (q ? tutorDriver(q) : null), [q]);
  return { deal, question: q, error, reload, driver, round: n };
}

/** The tutor's own driver for one of its questions (today's letter, practice, or a letter picked back up). */
export function tutorDriver(q: CheckQuestion): CheckDriver {
  return {
    submit: async (a) => { const r = await withTick(q, pipApi().answer(q, a)); void game().refresh(); return r; },
    refine: q.kind === "free" ? async (t) => { const r = await withTick(q, pipApi().refine(q, t)); void game().refresh(); return r; } : undefined,
    // the server marks a second go too (never counted), and has a note on every wrong option
    retry: q.kind === "mcq" ? (a) => pipApi().answer(q, a) : undefined,
    appeal: q.kind === "mcq" ? async (t) => {
      const r = await pipApi().appeal(q, t);
      if (r.counted) { void usePipData.getState().loadSkills(true); void game().refresh(); }
      return r;
    } : undefined,
  };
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
