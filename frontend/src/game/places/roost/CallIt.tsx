/* CALL IT: the daily forecast as a friendly wager with a clever pigeon.
   Today's slip (pick a side, stake one to three feathers, give your reason,
   seal it in wax) and yesterday's reveal (what happened, whether you called
   it, how the class split, Pip's one-line why). Nothing is ever lost on a
   wrong call; the stake only scales what a right one pays. */
import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { Btn, cx, Eyebrow, GoodIcon, Icon, Loading, Portrait, Price, Tag } from "../../../ui";
import { portraitUrl } from "../../model";
import { useGame } from "../../store";
import { pipApi, untilClose } from "../../pip/api";
import { usePipData } from "../../pip/data";
import { LINES, pickLine, pipReact } from "../../pip/mood";
import { FeatherRow, Feathers, featherWord, Md, PipFace, Spark, SplitBars, Stamp, WaxSeal } from "../../pip/parts";
import type { ForecastOption, ForecastToday, ForecastYesterday } from "../../pip/types";

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** Which way an option points, for its arrow. */
function lean(o: ForecastOption, i: number, n: number): "up" | "flat" | "down" {
  const s = `${o.id} ${o.label}`.toLowerCase();
  if (/high|up|rise|more|above|grow|recover|yes|over/.test(s)) return "up";
  if (/low|down|fall|less|below|shrink|drop|no\b|under/.test(s)) return "down";
  if (/same|flat|steady|about|hold|near/.test(s)) return "flat";
  return n === 3 ? (["up", "flat", "down"] as const)[i] : "flat";
}

function Arrow({ dir }: { dir: "up" | "flat" | "down" }) {
  return (
    <svg className={`a2-call__arrow a2-call__arrow--${dir}`} viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
      <circle cx="20" cy="20" r="19" />
      {dir === "flat" ? <path d="M10 20h20M24 14l6 6-6 6" /> : <path d="M20 30V10M12 18l8-8 8 8" transform={dir === "down" ? "rotate(180 20 20)" : undefined} />}
    </svg>
  );
}

/* ───────── today's slip ───────── */

function Slip({ t, streak, onDone }: { t: ForecastToday; streak: number; onDone?: () => void }) {
  const reward = t.stakes.length === 3;
  const [editing, setEditing] = useState(!t.mine);
  const [pick, setPick] = useState<string | null>(t.mine?.pick ?? null);
  const [conf, setConf] = useState<number | null>(t.mine?.confidence ?? null);
  const [reason, setReason] = useState<string | null>(t.mine?.reason ?? null);
  const [because, setBecause] = useState(t.mine?.because ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [justSealed, setJustSealed] = useState(false);
  const sealRef = useRef<HTMLDivElement>(null);
  const still = reducedMotion();
  const needReason = t.reasons.length > 0;
  const ready = pick != null && conf != null && (!needReason || reason != null);
  const closes = untilClose(t.closes_in_s);
  const picked = t.options.find((o) => o.id === pick) ?? null;

  async function seal() {
    if (!ready || busy) return;
    setBusy(true); setErr(null);
    pipReact("thinking", null, 0);
    try {
      const next = await pipApi().call({ pick: pick!, confidence: conf!, reason, because });
      const mine = { pick: pick!, confidence: conf!, reason, because: because.trim() };
      const cur = usePipData.getState().forecast;
      // trust the server's copy when it sends one; otherwise keep what was just sealed
      usePipData.getState().setForecast(next?.today ? next : cur ? { ...cur, today: cur.today ? { ...cur.today, mine } : null } : cur);
      setEditing(false); setJustSealed(true);
      await sleep(still ? 0 : 60);
      sfx.play("whoosh");
      window.setTimeout(() => {
        sfx.play("stamp"); haptic("heavy");
        if (sealRef.current && !still) { fx.burst({ at: sealRef.current, kind: "spark", n: 14, dist: 64 }); fx.ring({ at: sealRef.current }); }
        pipReact("wink", pickLine(LINES.sealed, t.id + pick), 5200);
      }, still ? 0 : 330);
      void useGame.getState().refreshSignals(true);
      void useGame.getState().refresh();
    } catch (e: any) {
      setErr(e?.message || "The wax would not take. Try again.");
      pipReact("concerned", "The wax would not take. Try once more.");
    }
    setBusy(false);
  }

  if (!editing && pick != null) {
    const reasonText = t.reasons.find((r) => r.id === reason)?.text ?? null;
    return (
      <div className="a2-call a2-call--sealed">
        <div className="a2-call__head">
          <Eyebrow>Call it, day {t.day}</Eyebrow>
          {closes && <span className="a2-call__clock"><Icon.clock /> Bell in {closes}</span>}
        </div>
        <p className="a2-call__prompt">{t.prompt}</p>
        <div className="a2-call__ticket">
          <div className="a2-call__ticketmain">
            <span className="a2-call__ticketcap">You called</span>
            <b className="a2-call__ticketpick"><Arrow dir={picked ? lean(picked, t.options.indexOf(picked), t.options.length) : "flat"} />{picked?.label ?? "Your call"}</b>
            {picked?.detail && <span className="a2-call__ticketdetail">{picked.detail}</span>}
            <span className="a2-call__ticketstake"><FeatherRow n={conf ?? 1} /> {featherWord(conf ?? 1)}</span>
          </div>
          <div className={cx("a2-call__wax", justSealed && !still && "is-dropping")} ref={sealRef}>
            <WaxSeal tone="wax" size={92} />
            {justSealed && !still && <img className="a2-call__sealer" src="/assets/ui/sealer.png" alt="" />}
          </div>
        </div>
        {reasonText && <p className="a2-call__quote"><span>Your reason</span>{reasonText}</p>}
        {because.trim() && <p className="a2-call__quote"><span>In your words</span>{because.trim()}</p>}
        <p className="a2-call__fine">
          The answer comes with the dawn report. {reward && conf ? <>A right call pays <b>{t.stakes[conf - 1].renown} renown and {t.stakes[conf - 1].coins} coppers</b>.</> : "A right call pays renown and a few coppers, more with more feathers."} A wrong one costs nothing.
          {streak > 1 && <b> That is {streak} days running you have called it.</b>}
        </p>
        <div className="a2-call__foot">
          <Btn variant="ghost" onClick={() => { setEditing(true); setJustSealed(false); }}>Change my call</Btn>
          {onDone && <Btn variant="gold" block onClick={onDone}>Back to the desk</Btn>}
        </div>
      </div>
    );
  }

  const step = pick == null ? 1 : conf == null ? 2 : needReason && reason == null ? 3 : 4;
  return (
    <div className="a2-call">
      <div className="a2-call__head">
        <Eyebrow>Call it, day {t.day}</Eyebrow>
        {closes && <span className="a2-call__clock"><Icon.clock /> Bell in {closes}</span>}
      </div>
      {t.catalyst && <Tag tone="terra" className="a2-call__catalyst">{t.catalyst}</Tag>}
      <p className="a2-call__prompt">{t.prompt}</p>

      {(t.facts.length > 0 || t.series.length > 1) && (
        <div className="a2-call__facts">
          {t.good_id && <GoodIcon good={t.good_id} size={40} className="a2-call__good" />}
          <div className="a2-call__factlist">
            {t.facts.map((f) => (
              <span key={f.label} className="a2-call__fact"><small>{f.label}</small>{f.coin && isFinite(+f.value) ? <Price value={+f.value} /> : <b className="a2-num">{f.value}</b>}</span>
            ))}
          </div>
          {t.series.length > 1 && <span className="a2-call__spark"><small>Last {t.series.length} days</small><Spark series={t.series} width={104} height={38} /></span>}
        </div>
      )}

      <div className="a2-call__opts" role="radiogroup" aria-label="Your call">
        {t.options.map((o, i) => (
          <button key={o.id} type="button" role="radio" aria-checked={pick === o.id} className={cx("a2-call__opt", pick === o.id && "is-on", pick != null && pick !== o.id && "is-off")}
                  onPointerDown={() => { sfx.play("pop"); haptic("tap"); }}
                  onClick={() => { if (pick !== o.id) pipReact("thinking", pickLine(LINES.picked, t.id + o.id), 2600); setPick(o.id); }}>
            <Arrow dir={lean(o, i, t.options.length)} />
            <b>{o.label}</b>
            {o.detail && <small>{o.detail}</small>}
          </button>
        ))}
      </div>

      <AnimatePresence initial={false}>
        {step >= 2 && (
          <motion.div key="conf" className="a2-call__step" initial={still ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} transition={{ duration: 0.28 }}>
            <h4 className="a2-call__q">How sure are you?</h4>
            <Feathers value={conf} stakes={t.stakes} onChange={(n) => { setConf(n); pipReact(n === 3 ? "astonished" : "talking", LINES.feathers[n - 1], 2600); }} />
          </motion.div>
        )}
        {step >= 3 && needReason && (
          <motion.div key="why" className="a2-call__step" initial={still ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} transition={{ duration: 0.28 }}>
            <h4 className="a2-call__q">What is your reason?</h4>
            <div className="a2-call__reasons" role="radiogroup" aria-label="Your reason">
              {t.reasons.map((r) => (
                <button key={r.id} type="button" role="radio" aria-checked={reason === r.id} className={cx("a2-call__reason", reason === r.id && "is-on")}
                        onPointerDown={() => { sfx.play("tick"); haptic("tick"); }} onClick={() => setReason(r.id)}>
                  <i aria-hidden="true" />{r.text}
                </button>
              ))}
            </div>
          </motion.div>
        )}
        {step >= 4 && (
          <motion.label key="because" className="a2-call__step a2-call__because" initial={still ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} transition={{ duration: 0.28 }}>
            <span>Want to add a line of your own? Pip reads every one.</span>
            <input className="a2-pipcomposer__input" value={because} maxLength={240} placeholder="Because..." onChange={(e) => setBecause(e.target.value)} />
          </motion.label>
        )}
      </AnimatePresence>

      {err && <p className="a2-check__err" role="alert">{err}</p>}
      <div className="a2-call__foot">
        {t.mine && <Btn variant="ghost" onClick={() => { setEditing(false); setPick(t.mine!.pick); setConf(t.mine!.confidence); setReason(t.mine!.reason); setBecause(t.mine!.because); }}>Keep it as it was</Btn>}
        <Btn variant="gold" size="lg" block busy={busy} disabled={!ready} shine={ready} sound={false} onClick={seal}
             icon={ready ? <img className="a2-call__sealericon" src="/assets/ui/sealer.png" alt="" /> : undefined}>
          {step === 1 ? "Pick a side" : step === 2 ? "Stake your feathers" : step === 3 ? "Choose your reason" : t.mine ? "Seal the new call" : "Seal it in wax"}
        </Btn>
      </div>
      <p className="a2-call__fine">A forecast, not a bet. A wrong call costs nothing, and a sound reason counts with Pip either way.</p>
    </div>
  );
}

/* ───────── yesterday's reveal ───────── */

/** The answer with its digits still tumbling. */
function Tumble({ text }: { text: string }) {
  const [t, setT] = useState(text);
  useEffect(() => {
    const id = window.setInterval(() => setT(text.replace(/\d/g, () => String(Math.floor(Math.random() * 10)))), 70);
    return () => window.clearInterval(id);
  }, [text]);
  return <>{t}</>;
}

const seenKey = (pid: string) => `a2_call_seen_${pid}`;
function seenDay(pid: string): number { try { return Number(localStorage.getItem(seenKey(pid))) || 0; } catch { return 0; } }
function markSeen(pid: string, day: number) { try { localStorage.setItem(seenKey(pid), String(day)); } catch { /* private mode */ } }

/** True while yesterday's result is waiting to be opened on this device. */
export function revealWaiting(y: ForecastYesterday | null | undefined, pid: string | undefined, today?: number | null): boolean {
  if (!y || !pid) return false;
  return seenDay(pid) < (y.day ?? (today ?? 1) - 1);
}

function Reveal({ y, rightStreak }: { y: ForecastYesterday; rightStreak: number }) {
  const player = useGame((s) => s.state?.player);
  const today = useGame((s) => s.state?.world.day ?? null);
  const pid = player?.id ?? "me";
  const day = y.day ?? (today ?? 1) - 1;
  const [stage, setStage] = useState<"sealed" | "rolling" | "open">(() => (seenDay(pid) >= day ? "open" : "sealed"));
  const [fresh, setFresh] = useState(false);
  const [spin, setSpin] = useState(0);
  const stampRef = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const still = reducedMotion();
  const mine = y.mine;
  const minePick = mine ? y.options.find((o) => o.id === mine.pick) ?? null : null;
  const truth = y.options.find((o) => o.id === y.outcome) ?? null;

  async function open() {
    if (stage !== "sealed") return;
    setStage("rolling");
    pipReact("thinking", "Let us see what the market did.", 0);
    sfx.play("open"); haptic("press");
    if (!still) {
      // the wheel runs round the options, slowing, and stops on what happened
      const n = Math.max(1, y.options.length), target = Math.max(0, y.options.findIndex((o) => o.id === y.outcome));
      for (let i = 0; i <= n * 3 + target; i++) {
        setSpin(i % n); sfx.play("tick"); haptic("tick");
        await sleep(70 + i * 15);
        if (!live.current) return;
      }
      await sleep(240);
    }
    if (!live.current) return;
    setFresh(true); setStage("open");
    markSeen(pid, day);
    usePipData.setState({ revealSeen: day });
    sfx.play("stamp"); haptic("heavy");
    window.setTimeout(() => {
      if (!live.current) return;
      const at = stampRef.current;
      if (y.correct) {
        sfx.play("fanfare"); haptic("success");
        if (!still) fx.confetti();
        pipReact("celebrating", pickLine(LINES.calledIt, day), 5600);
        if (at && y.reward.renown > 0) fx.floatText({ at, text: `+${y.reward.renown} renown`, tone: "star" });
        if (at && y.reward.coins > 0) fx.coins({ from: at, amount: y.reward.coins });
      } else if (mine) {
        sfx.play("sad");
        pipReact("concerned", pickLine(LINES.missedIt, day), 5600);
      } else {
        pipReact("pointing", "You sat that one out. Today's is right there.", 4200);
      }
    }, still ? 0 : 420);
  }

  if (stage !== "open") {
    return (
      <div className="a2-callrev a2-callrev--sealed">
        <Eyebrow>Yesterday's call</Eyebrow>
        <p className="a2-callrev__prompt">{y.prompt}</p>
        {minePick
          ? <p className="a2-callrev__mine">You called <b>{minePick.label}</b> <FeatherRow n={mine!.confidence} size={18} /></p>
          : <p className="a2-callrev__mine">You did not call this one. See how the class did.</p>}
        {stage === "rolling" ? (
          <>
            <div className="a2-callrev__truth is-rolling"><span>What happened</span><b><Tumble text={y.actual ?? "..."} /></b></div>
            <div className="a2-callrev__wheel" aria-hidden="true">{y.options.map((o, i) => <i key={o.id} className={i === spin ? "is-lit" : undefined}>{o.label}</i>)}</div>
          </>
        ) : (
          <Btn variant="gold" size="lg" block shine sound={false} onClick={open} icon={<WaxSeal tone="wax" size={30} />}>Break the seal</Btn>
        )}
      </div>
    );
  }

  const tone = y.correct ? "good" : "miss";
  return (
    <motion.div className={cx("a2-callrev", `a2-callrev--${mine ? tone : "sat"}`)} initial={fresh && !still ? { opacity: 0, y: 14 } : false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
      <div className="a2-callrev__toprow">
        <Eyebrow>Yesterday's call</Eyebrow>
        <div className="a2-callrev__stamp" ref={stampRef}>
          {mine && !y.void && <Stamp key={fresh ? "f" : "s"} tone={tone} title={y.correct ? "Called it" : "Missed"} className={fresh ? undefined : "is-still"} />}
        </div>
      </div>
      <p className="a2-callrev__prompt">{y.prompt}</p>
      <div className="a2-callrev__truth">
        <span>What happened</span>
        <b>{y.void ? "No fair result" : y.actual ?? truth?.label ?? "The bell rang"}</b>
        {y.void ? <em>Too little traded to call it either way. Nothing is marked.</em> : truth && y.actual && <em>{truth.label}{truth.detail ? `: ${truth.detail}` : ""}</em>}
      </div>
      {minePick && (
        <p className="a2-callrev__mine">
          You called <b>{minePick.label}</b> <FeatherRow n={mine!.confidence} size={18} />
          {(y.reward.renown > 0 || y.reward.coins > 0) && (
            <span className="a2-callrev__reward">{y.reward.renown > 0 && <>+{y.reward.renown} renown</>}{y.reward.coins > 0 && <Price value={`+${y.reward.coins}`} />}</span>
          )}
        </p>
      )}
      <SplitBars rows={y.split} mine={mine?.pick ?? null} truth={y.outcome}
                 caption={y.split.every((r) => r.count != null) ? `How the class called it (${y.split.reduce((s, r) => s + (r.count ?? 0), 0)} calls)` : "How the class called it"}
                 me={player ? <Portrait name={player.merchant} src={portraitUrl(player.portrait)} size={26} /> : undefined} />
      {y.explanation && <div className="a2-pipmsg a2-pipmsg--pip"><PipFace size={32} pose={y.correct ? "celebrating" : "talking"} /><p><Md text={y.explanation} /></p></div>}
      {mine && y.reason_ok != null && (
        <p className={cx("a2-callrev__reason", y.reason_ok ? "is-ok" : "is-off")}>
          <b>{y.reason_ok ? "Your reason held up." : y.reason_partial ? "Your reason was fair, though not the strongest." : "Your reason was the tempting one."}</b>{" "}
          {y.reason_text ?? (y.reason_ok ? "That is the part that goes on your ledger, luck or no luck." : y.sound_reason ? `The one that held: ${y.sound_reason}` : "It sounds right and is not. Read Pip's note above.")}
          {y.because_score != null && <> Your own line earned {y.because_score} of 100.</>}
        </p>
      )}
      {rightStreak > 1 && y.correct && <p className="a2-callrev__streak">{rightStreak} right in a row.</p>}
    </motion.div>
  );
}

/* ───────── the room ───────── */

export function CallIt({ onDone }: { onDone?: () => void }) {
  const forecast = usePipData((s) => s.forecast);
  const status = usePipData((s) => s.forecastStatus);
  useEffect(() => { void usePipData.getState().loadForecast(); }, []);

  if (status === "idle" || status === "loading") return <Loading label="Pip sharpens his quill" />;
  if (!forecast || (!forecast.today && !forecast.yesterday)) {
    return (
      <div className="a2-call a2-call--empty">
        <PipFace size={64} pose="ledger" />
        <h3 className="a2-h">No call on the desk yet</h3>
        <p>{status === "error" ? "Pip cannot find today's question. Give it a moment and look again." : "Pip writes one forecast a day from what the whole town can see. The next one arrives with the dawn."}</p>
        {status === "error" && <Btn onClick={() => usePipData.getState().loadForecast(true)}>Look again</Btn>}
      </div>
    );
  }
  return (
    <div className="a2-callroom">
      {forecast.yesterday && <Reveal key={`y${forecast.yesterday.day}`} y={forecast.yesterday} rightStreak={forecast.right_streak} />}
      {forecast.today
        ? <Slip key={forecast.today.id} t={forecast.today} streak={forecast.streak} onDone={onDone} />
        : <div className="a2-call a2-call--empty"><PipFace size={56} pose="ledger" /><p>Today's question is still being written. It arrives with the dawn.</p></div>}
    </div>
  );
}
