/* Professor Pip, v1: the tutor check card the legacy Study still uses. */
import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Confetti, Diagram, InlineMd } from "./ui";

type Notify = (msg: string, error?: boolean) => void;

/** Anywhere in the app can summon Pip: openPip("chat" | "check"). */
export function openPip(mode: "chat" | "check" = "chat") {
  window.dispatchEvent(new CustomEvent("agora-pip", { detail: { mode } }));
}

/** One tutor check, end to end: question (with optional diagram), answer,
    feedback, next. Shared by the dock (compact) and the Study (roomy). */
export function CheckCard({ wid, lo, notify, refresh, compact, onAnswered }: {
  wid: string; lo?: string | null; notify?: Notify; refresh?: () => void;
  compact?: boolean; onAnswered?: (out: any) => void;
}) {
  const [check, setCheck] = useState<any>(null);
  const [answer, setAnswer] = useState("");
  const [feedback, setFeedback] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  // The refine loop: follow-ups on a graded written answer, re-graded in
  // context. Each entry is one round of the exchange.
  const [thread, setThread] = useState<{ me: string; out: any }[]>([]);
  const [followup, setFollowup] = useState("");
  const [refining, setRefining] = useState(false);

  const load = useCallback(async () => {
    setFeedback(null); setAnswer(""); setCheck(null);
    setThread([]); setFollowup("");
    try {
      const c = await api.get(
        `/worlds/${wid}/tutor/check${lo ? `?lo=${encodeURIComponent(lo)}` : ""}`);
      setCheck(c);
    } catch (e: any) { notify?.(e.message, true); }
  }, [wid, lo, notify]);
  useEffect(() => { load(); }, [load]);

  async function refine() {
    if (!followup.trim() || refining) return;
    setRefining(true);
    try {
      const out = await api.post(`/worlds/${wid}/tutor/check/refine`, {
        question_id: check.question_id, answer: followup,
      });
      setThread((t) => [...t, { me: followup, out }]);
      setFollowup("");
      refresh?.();
      onAnswered?.(out);
    } catch (e: any) { notify?.(e.message, true); }
    setRefining(false);
  }

  async function submit() {
    if (!check || busy) return;
    setBusy(true);
    try {
      const out = await api.post(`/worlds/${wid}/tutor/check`, {
        question_id: check.question_id, answer,
      });
      setFeedback(out);
      // Refresh on every answer, not just effort gains — the Study's mastery
      // meters should move the moment the grade lands.
      refresh?.();
      if (out.effort_gained > 0) {
        notify?.(`+${out.effort_gained} effort. Study pays.`);
      }
      onAnswered?.(out);
    } catch (e: any) { setFeedback({ feedback: e.message, correct: false, score: 0 }); }
    setBusy(false);
  }

  if (!check) return <div className="muted" style={{ padding: 8 }}>
    Pip shuffles his question cards…</div>;
  if (check.done) return <div className="msg tutor">{check.message}</div>;

  return (
    <div style={{ padding: compact ? "8px 2px" : 0 }}>
      {check.generated && (
        <span className="tag" title="You cleared the question bank for this objective, so Pip wrote this one just now — grounded in the course text."
              style={{ background: "rgba(217,169,63,0.18)",
                       borderColor: "var(--gold)" }}>
          Freshly penned by Pip
        </span>
      )}
      {check.bloom && !compact && (
        <span className="bloom-chip" title="This item's Bloom level">
          {check.bloom}</span>
      )}
      <p style={{ margin: "6px 0", fontWeight: 600 }}>{check.prompt}</p>
      {check.diagram && (
        <div style={{ margin: "8px 0", textAlign: "center" }}>
          <Diagram spec={check.diagram} width={compact ? 316 : 400}
                   height={compact ? 220 : 270} />
        </div>
      )}
      {check.kind === "mcq" ? (
        <div className="col" style={{ gap: 6 }}>
          {check.choices.map((c: string, i: number) => (
            <button key={i}
                    className={`check-choice ${answer === String(i) ? "" : "quiet"}`}
                    disabled={!!feedback}
                    onClick={() => setAnswer(String(i))}>
              {String.fromCharCode(65 + i)}. {c}
            </button>
          ))}
        </div>
      ) : (
        <textarea rows={compact ? 3 : 4} style={{ width: "100%" }} value={answer}
                  disabled={!!feedback}
                  placeholder="One or two sentences…"
                  onChange={(e) => setAnswer(e.target.value)} />
      )}
      {!feedback ? (
        <button style={{ marginTop: 8 }} disabled={answer === "" || busy}
                onClick={submit}>{busy ? "Grading…" : "Answer"}</button>
      ) : (
        <>
          <div className="msg tutor" style={{ marginTop: 8, maxWidth: "100%" }}>
            {feedback.correct && thread.length === 0 && <Confetti />}
            <b className={feedback.correct ? "heat-good" : "heat-bad"}>
              {feedback.correct ? `✓ ${feedback.score}/100` : `✗ ${feedback.score}/100`}
            </b>{" "}
            <InlineMd text={feedback.feedback} />
            {feedback.effort_gained > 0 && (
              <div className="heat-good" style={{ marginTop: 4 }}>
                +{feedback.effort_gained} effort for today's first correct answer
              </div>
            )}
          </div>
          {thread.map((t, i) => (
            <React.Fragment key={i}>
              <div className="msg user" style={{ marginTop: 6, marginLeft: "auto" }}>
                {t.me}</div>
              <div className="msg tutor" style={{ marginTop: 6, maxWidth: "100%" }}>
                {t.out.correct && <Confetti />}
                <b className={t.out.correct ? "heat-good" : "heat-bad"}>
                  {t.out.correct ? "✓" : "✗"} {t.out.score}/100
                </b>{" "}
                <InlineMd text={t.out.feedback} />
              </div>
            </React.Fragment>
          ))}
          {check.kind === "free" &&
            (thread.length === 0 || thread[thread.length - 1].out.rounds_left > 0) && (
            <div style={{ marginTop: 8 }}>
              <textarea rows={2} style={{ width: "100%" }} value={followup}
                        placeholder="Not done? Sharpen your answer or ask Pip why…"
                        onChange={(e) => setFollowup(e.target.value)} />
              <div className="row" style={{ marginTop: 4, alignItems: "center" }}>
                <button className="quiet" disabled={!followup.trim() || refining}
                        onClick={refine}>
                  {refining ? "Re-grading…" : "Send to Pip"}</button>
                <span className="muted" style={{ fontSize: 12 }}>
                  Refining can raise your score — growth counts.</span>
              </div>
            </div>
          )}
          <div><button className="quiet" style={{ marginTop: 6 }}
                       onClick={load}>Another</button></div>
        </>
      )}
    </div>
  );
}

/** Pip's chat + quiz, as a panel. The v2 shell owns WHERE Pip lives (a perch
    in the nav that opens a Sheet) and WHEN he speaks; this is only the
    conversation itself. Nothing here opens on its own: the old once-a-day
    auto-open quiz is gone on purpose (bible section 8). */
/* Common Threads: sixteen terms, four hidden groups, four mistakes.
   The whole class gets the same board each day — argue accordingly. */

const TIER_EMOJI = ["🟨", "🟩", "🟦", "🟪"]; // share-text only, never UI chrome

