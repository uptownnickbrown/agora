/* CALL IT: the daily forecast as a short ritual with a clever pigeon, one
   screen a beat. (1) Yesterday: break the seal, the wheel runs round the
   options, the card flips to what happened, how the class split and what it
   did to the feathers in your cap. (2) Today: one question, three big sides.
   (3) Why: one of four reasons, each a card to tap. (4) Stake it: feathers for
   how sure you are, what rides on it, and the wax stamp.
   A wrong call never costs coppers or marks. Confidence is paid in feathers
   from the week's pouch (today.feathers: a dozen to spread over the week's
   calls), so saying Certain on Monday means saying less on Friday. Feathers
   on a right call come home to your cap. On an older server with no pouch,
   a wrong call takes feathers back out of the cap instead (pip/plume.ts). */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { Btn, cx, Eyebrow, GoodIcon, Icon, Loading, Portrait, Price, Tag } from "../../../ui";
import { portraitUrl } from "../../model";
import { useGame } from "../../store";
import { pipApi, untilClose } from "../../pip/api";
import { usePipData } from "../../pip/data";
import { LINES, pickLine, pipReact } from "../../pip/mood";
import { CapCount, FeatherFan, FeatherRow, Feathers, featherWord, Md, PipFace, PouchMeter, Spark, SplitBars, Stamp, WaxSeal } from "../../pip/parts";
import { CallNews, fixExplanation, fixPrompt, newsFor, past, saysQuiet, WorldNews } from "../../pip/news";
import { calibLine, calibTease, capIsLossy, FEATHER_LOSS, featherLoss, Plume, plumeOf, pouchTease } from "../../pip/plume";
import { Dir, fitReason, isTrap, judgeReason, keyFor } from "../../pip/reasons";
import type { CallBand, Forecast, ForecastOption, ForecastToday, ForecastYesterday, Pouch, SplitRow, Tape } from "../../pip/types";

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Which way an option points, for its arrow. */
function lean(o: ForecastOption, i: number, n: number): "up" | "flat" | "down" {
  const s = `${o.id} ${o.label}`.toLowerCase();
  if (/high|up|rise|more|above|grow|recover|yes|over|full/.test(s)) return "up";
  if (/low|down|fall|less|below|shrink|drop|no\b|under/.test(s)) return "down";
  if (/same|flat|steady|about|hold|near|level/.test(s)) return "flat";
  return n === 3 ? (["up", "flat", "down"] as const)[i] : "flat";
}

function Arrow({ dir, size = 40 }: { dir: "up" | "flat" | "down"; size?: number }) {
  return (
    <svg className={`a2-call__arrow a2-call__arrow--${dir}`} viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
      <circle cx="20" cy="20" r="19" />
      {dir === "flat" ? <path d="M10 20h20M24 14l6 6-6 6" /> : <path d="M20 30V10M12 18l8-8 8 8" transform={dir === "down" ? "rotate(180 20 20)" : undefined} />}
    </svg>
  );
}

type Beat = "reveal" | "pick" | "why" | "stake" | "sealed";

/* ───────── the morning's news ───────── */

/** What began or ended on a forecast's day, read from the world the student is standing in. */
function useNews(day: number | null | undefined, good: string | null | undefined): CallNews[] {
  const world = useGame((s) => s.state?.world) as WorldNews | undefined;
  const goods = useGame((s) => s.state?.goods);
  return useMemo(() => newsFor(world, day, good, (id) => goods?.find((g) => g.id === id)?.name ?? id), [world, goods, day, good]);
}

/** The Crier's headline beside the question it bears on. */
function NewsCard({ n, then }: { n: CallNews; then?: boolean }) {
  return (
    <div className={cx("a2-callnews", n.push && `is-${n.push}`)} role="note">
      <img className="a2-callnews__art" src={n.art ? `/assets/${n.art}.png` : "/assets/ui/bell.png"} alt="" draggable={false}
           onError={(e) => { const el = e.currentTarget; if (!el.src.endsWith("/assets/ui/bell.png")) el.src = "/assets/ui/bell.png"; }} />
      <div className="a2-grow">
        <span className="a2-callnews__cap">{then ? "The Crier, that morning" : "The Crier, this morning"}</span>
        <b>{n.title}</b>
        <p>{then ? past(n.body) : n.body}</p>
      </div>
    </div>
  );
}

/* ───────── the tape: where the answers divide, and where it stands right now ───────── */

const TAPE_EVERY_MS = 45_000;

/** Today's figure so far, re-read while the room is open and when the tab comes back. */
function useTape(t: ForecastToday | null): Tape | null {
  const [tape, setTape] = useState<Tape | null>(null);
  const good = t?.good_id ?? null, metric = t?.metric ?? "close", has = !!t?.band;
  useEffect(() => {
    if (!has) return;
    let on = true;
    const read = () => { if (document.visibilityState !== "hidden") void pipApi().tape(good, metric).then((x) => { if (on && x) setTape(x); }).catch(() => { /* the tape is a nicety */ }); };
    read();
    const id = window.setInterval(read, TAPE_EVERY_MS);
    document.addEventListener("visibilitychange", read);
    return () => { on = false; window.clearInterval(id); document.removeEventListener("visibilitychange", read); };
  }, [good, metric, has]);
  return tape;
}

type Zone = "down" | "same" | "up";
const zoneOf = (b: CallBand, v: number): Zone => (v >= b.up_at ? "up" : v <= b.down_at ? "down" : "same");

/** Where a value sits along the bar, 0..100: each answer owns a third, low numbers on the left. */
function tapeAt(b: CallBand, v: number, reach: number): number {
  const lo = b.down_at + 0.5, hi = b.up_at - 0.5;
  const x = v <= lo ? 33.3 * (1 - Math.min(1, (lo - v) / reach)) : v >= hi ? 66.7 + 33.3 * Math.min(1, (v - hi) / reach) : 33.3 + 33.4 * ((v - lo) / (hi - lo));
  return Math.max(9, Math.min(91, x));
}

/** How far past the lines the bar reaches, so a figure well outside still has somewhere to sit. */
function tapeReach(b: CallBand, now: number | null): number {
  const over = now == null ? 0 : Math.max(0, now - b.up_at, b.down_at - now);
  return Math.max(b.up_at - b.down_at - 1, 2, over * 1.25);
}

/** Yesterday's pin and the live pin, set over three equal columns (Lower, About the same, Higher). */
function TapePins({ b, now }: { b: CallBand; now: number | null }) {
  const reach = tapeReach(b, now);
  const xBase = tapeAt(b, b.base, reach), xNow = now == null ? null : tapeAt(b, now, reach);
  // two labels on one spot read as neither: yesterday's steps aside, or bows out when the two sit together
  const near = xNow != null && Math.abs(xNow - xBase) < 12;
  const side = xNow == null || near ? null : Math.abs(xNow - xBase) < 30 ? (xNow > xBase ? "is-left" : "is-right") : null;
  return (
    <div className="a2-tape__pins" aria-hidden="true">
      {!near && <span className={cx("a2-tape__pin is-base", side)} style={{ left: `${xBase}%` }}><small>Yesterday</small></span>}
      {xNow != null && <span className="a2-tape__pin is-now" style={{ left: `${xNow}%` }}><b className="a2-num">{now}</b><small>{near && now === b.base ? "now, as yesterday" : "now"}</small></span>}
    </div>
  );
}

/** The sides in number-line order when the server's three answers are the usual ones. */
const ZONES: Zone[] = ["down", "same", "up"];
const banded = (t: ForecastToday) => !!t.band && t.options.length === 3 && ZONES.every((z) => t.options.some((o) => o.id === z));

/** The three answers as one bar: yesterday's pin, and a live pin for where it stands this minute. */
function TapeBar({ t, tape, mine }: { t: ForecastToday; tape: Tape | null; mine?: string | null }) {
  const b = t.band;
  if (!b) return null;
  const now = tape?.now ?? null;
  const opt = (z: Zone) => t.options.find((o) => o.id === z);
  const nowZone = now != null ? zoneOf(b, now) : null;
  return (
    <div className="a2-tape" role="img" aria-label={`${opt("down")?.label ?? "Lower"}: ${b.down_at} or less. ${opt("up")?.label ?? "Higher"}: ${b.up_at} or more. Yesterday ${b.base}.${now != null ? ` Right now ${now}.` : ""}`}>
      <TapePins b={b} now={now} />
      <div className="a2-tape__track" aria-hidden="true">
        {ZONES.map((z) => (
          <span key={z} className={cx("a2-tape__zone", `is-${z}`, mine === z && "is-mine", nowZone === z && "is-live")}>
            <b>{opt(z)?.label ?? z}</b>
            <small className="a2-num">{z === "down" ? `${b.down_at} or less` : z === "up" ? `${b.up_at} or more` : b.up_at - b.down_at <= 2 ? `${b.down_at + 1}` : `${b.down_at + 1} to ${b.up_at - 1}`}</small>
          </span>
        ))}
      </div>
    </div>
  );
}

/** One line on the live figure, in the words of the thing being called. */
function tapeLine(t: ForecastToday, tape: Tape | null): React.ReactNode {
  if (!tape || tape.now == null) return null;
  const g = (t.good_name ?? "it").toLowerCase();
  if (t.metric === "close") {
    const sold = tape.volume != null ? (tape.volume > 0 ? `, with ${tape.volume} sold so far today` : ", and nothing has sold yet today") : "";
    return tape.judged ? <>{cap1(g)}'s day price so far is <b className="a2-num">{tape.now}</b>{sold}.</> : <>{cap1(g)} is trading near <b className="a2-num">{tape.now}</b> right now{sold}.</>;
  }
  if (t.metric === "volume") return <><b className="a2-num">{tape.now}</b> {g} sold so far today. The count only climbs from here.</>;
  return <><b className="a2-num">{tape.now}</b> units have changed hands so far today. The count only climbs from here.</>;
}
const cap1 = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** How the live figure sits against a sealed call. */
function standing(t: ForecastToday, tape: Tape | null, pick: string | null): { tone: "good" | "wait"; line: string } | null {
  const b = t.band;
  if (!b || !tape || tape.now == null || !pick) return null;
  const z = zoneOf(b, tape.now);
  const mineLabel = (t.options.find((o) => o.id === pick)?.label ?? "your call").toLowerCase();
  const there = (t.options.find((o) => o.id === z)?.label ?? z).toLowerCase();
  if (t.metric !== "close") {
    if (z === pick) return { tone: "good", line: pick === "up" ? "Already over your line. This one is all but home." : `On course for ${mineLabel} so far. The bell has the last word.` };
    return z === "up" ? { tone: "wait", line: `Already past your call and into ${there}.` } : { tone: "wait", line: `Not there yet. It needs more trade before the bell to reach ${mineLabel}.` };
  }
  return z === pick ? { tone: "good", line: "Right now it sits inside your call. The bell judges the whole day, so keep an eye on it." }
    : { tone: "wait", line: `Right now it sits in ${there}. There is time before the bell for it to come your way.` };
}

/** Where the student stands against the class, on a call that is still open. */
function leanLine(split: SplitRow[], pick: string | null): { line: string; against: boolean } | null {
  if (!split.length || !pick) return null;
  const mine = split.find((r) => r.id === pick)?.pct ?? 0;
  if (mine <= 30) return { against: true, line: mine === 0 ? "Nobody else in the class has called it your way yet. If the bell proves you right, that is one to tell the Tavern about." : `Only ${mine}% of the class is with you. If the bell proves you right, that is one to tell the Tavern about.` };
  if (mine >= 60) return { against: false, line: `You are with the crowd: ${mine}% of the class called it your way.` };
  return { against: false, line: `The class is split, and ${mine}% are with you.` };
}

/* ───────── a call half made survives a reload or a walk round the town ───────── */

interface Draft { id: string; pick: string | null; reason: string | null; conf: number | null; because: string; beat: Beat }
const draftKey = (pid: string) => `a2_call_draft_${pid}`;
function readDraft(pid: string | undefined, id: string | undefined): Draft | null {
  if (!pid || !id) return null;
  try { const d = JSON.parse(localStorage.getItem(draftKey(pid)) ?? "null"); return d && d.id === id ? d : null; } catch { return null; }
}
function writeDraft(pid: string | undefined, d: Draft | null) {
  if (!pid) return;
  try { if (d) localStorage.setItem(draftKey(pid), JSON.stringify(d)); else localStorage.removeItem(draftKey(pid)); } catch { /* private mode */ }
}

/* ───────── the wax sets: two minutes to take a call back, then it is locked ───────── */

const GRACE_MS = 120_000;
const sealedKey = (pid: string) => `a2_call_sealed_${pid}`;
function readSealedAt(pid: string | undefined, id: string | undefined): number | null {
  if (!pid || !id) return null;
  try { const v = JSON.parse(localStorage.getItem(sealedKey(pid)) ?? "null"); return v && v.id === id && typeof v.at === "number" ? v.at : null; } catch { return null; }
}
function writeSealedAt(pid: string | undefined, id: string, at: number) {
  if (!pid) return;
  try { localStorage.setItem(sealedKey(pid), JSON.stringify({ id, at })); } catch { /* private mode: the call is simply locked */ }
}
const mmss = (ms: number) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** Milliseconds left to take a sealed call back on this device (0 once the wax has set, or when it was sealed elsewhere). */
function useGrace(at: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  const left = at == null ? 0 : Math.max(0, GRACE_MS - (now - at));
  useEffect(() => {
    if (left <= 0) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [left > 0]);                                                      // eslint-disable-line react-hooks/exhaustive-deps
  return left;
}

/* ───────── the rail: where you are in the ritual ───────── */

function Rail({ at, steps }: { at: number; steps: { label: string; on?: boolean; done?: boolean; go?: () => void }[] }) {
  return (
    <div className="a2-callrail" role="tablist" aria-label="Call It, step by step">
      {steps.map((s, i) => (
        <button key={s.label} type="button" role="tab" aria-selected={i === at} disabled={!s.go}
                className={cx("a2-callrail__step", i === at && "is-on", s.done && "is-done")} onClick={s.go}>
          <i aria-hidden="true">{s.done ? <Icon.check /> : i + 1}</i><span>{s.label}</span>
        </button>
      ))}
    </div>
  );
}

/* ───────── what rides on the call ───────── */

function Rides({ t, conf, lossy }: { t: ForecastToday; conf: number; lossy: boolean }) {
  const st = t.stakes[conf - 1] ?? null;
  const wrong = t.wrong.length === 3 ? t.wrong[conf - 1] : null;
  const loss = lossy ? featherLoss(conf) : 0;
  return (
    <div className="a2-rides" aria-live="polite">
      <div className="a2-rides__box is-right">
        <span className="a2-rides__cap">If you are right</span>
        <span className="a2-rides__row">
          {st ? <><b>+{st.renown} renown</b>{st.coins > 0 && <Price value={`+${st.coins}`} />}</> : <b>Renown and coppers</b>}
        </span>
        <span className="a2-rides__feather"><FeatherFan n={1} size={18} />{conf} home to your cap</span>
      </div>
      <div className={cx("a2-rides__box is-wrong", (loss === 0 || !lossy) && "is-safe")}>
        <span className="a2-rides__cap">If you are wrong</span>
        <span className="a2-rides__row"><b>{wrong == null ? "No coppers lost" : wrong > 0 ? `+${wrong} renown` : wrong < 0 ? `${wrong} renown` : "No renown"}</b></span>
        <span className="a2-rides__feather"><FeatherFan n={1} size={18} />{!lossy ? "Only the feathers are spent" : loss === 0 ? "Cap untouched" : `${loss} out of your cap`}</span>
      </div>
    </div>
  );
}

/** What a cap of feathers is for, in one line: the forecaster's title it is building toward. */
function capPurpose(p: Plume | null): string {
  const next = p?.next;
  const tail = "Feathers never touch your grade or your purse.";
  if (!p || !next) return `A full cap is your name as a forecaster. ${tail}`;
  return `A fuller cap is your name as a forecaster: ${plural(next.need, "more feather")} and Pip calls you ${next.title === "Sharp eye" ? "a Sharp eye" : next.title === "Oracle of the Roost" ? "the Oracle of the Roost" : next.title}. ${tail}`;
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

/** One line on where the student stood against the class. */
function crowdLine(y: ForecastYesterday): { line: string; against: boolean } | null {
  if (!y.split.length || !y.outcome || y.void) return null;
  const truth = y.split.find((r) => r.id === y.outcome)?.pct ?? 0;
  const mine = y.mine ? y.split.find((r) => r.id === y.mine!.pick)?.pct ?? null : null;
  if (!y.mine) return { line: truth === 0 ? "Nobody in the class called it." : `${truth}% of the class called it.`, against: false };
  if (y.correct) {
    if (truth <= 40) return { line: `Only ${truth}% of the class saw it coming. You were one of them.`, against: true };
    return { line: truth >= 75 ? `You and most of the class: ${truth}% called it.` : `${truth}% of the class called it, you included.`, against: false };
  }
  if (truth === 0) return { line: mine != null && mine >= 99 ? "A hard one. The whole class went your way, and the market went the other." : "A hard one. Nobody in the class called it.", against: false };
  if (truth <= 40) return { line: `A hard one. Only ${truth}% of the class called it.`, against: false };
  return { line: `${truth}% of the class called it.${mine != null ? ` ${mine}% went your way.` : ""}`, against: false };
}

function Reveal({ y, rightStreak, plume, lossy, next }: { y: ForecastYesterday; rightStreak: number; plume: Plume | null; lossy: boolean; next?: { label: string; go: () => void } }) {
  const player = useGame((s) => s.state?.player);
  const today = useGame((s) => s.state?.world.day ?? null);
  const pid = player?.id ?? "me";
  const day = y.day ?? (today ?? 1) - 1;
  const [stage, setStage] = useState<"sealed" | "rolling" | "open">(() => (seenDay(pid) >= day ? "open" : "sealed"));
  const [fresh, setFresh] = useState(false);
  const [spin, setSpin] = useState(-1);
  const stampRef = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const still = reducedMotion();
  const mine = y.mine;
  const minePick = mine ? y.options.find((o) => o.id === mine.pick) ?? null : null;
  const truth = y.options.find((o) => o.id === y.outcome) ?? null;
  const crowd = useMemo(() => crowdLine(y), [y]);
  // the morning's news, when the question was written without it: the prompt is put right and Pip names the real cause
  const news = useNews(day, y.good_id);
  const asked = useMemo(() => fixPrompt(y.prompt, news, y.good_name), [y.prompt, y.good_name, news]);
  const told = useMemo(() => fixExplanation(y.explanation, news, y.base == null || y.value == null ? null : y.value > y.base ? "up" : y.value < y.base ? "down" : "flat"), [y, news]);
  // what this call did to the cap (the tally already includes it)
  const delta = mine && !y.void && y.correct != null ? (y.correct ? mine.confidence : lossy ? -featherLoss(mine.confidence) : 0) : 0;
  const capNow = plume?.feathers ?? null;
  const [cap, setCap] = useState<number | null>(capNow);
  useEffect(() => { setCap(capNow); }, [capNow]);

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
      await sleep(260);
    }
    if (!live.current) return;
    if (capNow != null && delta !== 0) setCap(Math.max(0, capNow - delta));   // start from where the cap stood, then count to now
    setFresh(true); setStage("open");
    markSeen(pid, day);
    usePipData.setState({ revealSeen: day });
    sfx.play("stamp"); haptic("heavy");
    window.setTimeout(() => {
      if (!live.current) return;
      setCap(capNow);
      const at = stampRef.current;
      if (y.correct) {
        sfx.play("fanfare"); haptic("success");
        if (!still) fx.confetti();
        pipReact("celebrating", crowd?.against ? pickLine(LINES.againstCrowd, day) : pickLine(LINES.calledIt, day), 5600);
        if (at && y.reward.renown > 0) fx.floatText({ at, text: `+${y.reward.renown} renown`, tone: "star" });
        if (at && y.reward.coins > 0) fx.coins({ from: at, amount: y.reward.coins });
      } else if (mine) {
        sfx.play("sad");
        pipReact("concerned", delta < 0 ? `${plural(-delta, "feather")} out of your cap. ${mine.confidence === 3 ? "Certain is an expensive word." : "It happens to the best of us."}`
          : !lossy && mine.confidence === 3 ? "Three feathers gone on that one. Certain is an expensive word." : pickLine(LINES.missedIt, day), 5600);
      } else {
        pipReact("pointing", "You sat that one out. Today's is right there.", 4200);
      }
    }, still ? 0 : 520);
  }

  const flipIn = fresh && !still ? { opacity: 0, rotateX: -80, y: 10 } : false;
  const tone = y.correct ? "good" : "miss";
  return (
    <AnimatePresence mode="wait" initial={false}>
      {stage !== "open" ? (
        <motion.div key="sealed" className="a2-callrev a2-callrev--sealed" style={{ transformPerspective: 900 }}
                    exit={still ? undefined : { opacity: 0, rotateX: 80, y: -8 }} transition={{ duration: 0.22, ease: "easeIn" }}>
          <Eyebrow>{y.day != null ? `Yesterday, day ${y.day}` : "Yesterday's call"}</Eyebrow>
          <p className="a2-callrev__prompt">{asked}</p>
          <div className="a2-callrev__truth is-rolling">
            <span>What happened</span>
            <b>{stage === "rolling" ? <Tumble text={y.actual ?? "..."} /> : "Sealed until you break the wax"}</b>
          </div>
          <div className={cx("a2-callrev__wheel", stage === "rolling" && "is-rolling")}>
            {y.options.map((o, i) => (
              <span key={o.id} className={cx("a2-callrev__slot", i === spin && "is-lit", mine?.pick === o.id && "is-mine")}>
                <b>{o.label}</b>
                {o.detail && <small>{o.detail}</small>}
                {mine?.pick === o.id && <em><FeatherRow n={mine.confidence} size={15} />Your call</em>}
              </span>
            ))}
          </div>
          {!mine && <p className="a2-callrev__mine">You sat this one out. See how the class did.</p>}
          <Btn variant="gold" size="lg" block shine={stage === "sealed"} busy={stage === "rolling"} disabled={stage !== "sealed"} sound={false} onClick={open} icon={<WaxSeal tone="wax" size={30} />}>
            {stage === "rolling" ? "The wheel turns" : "Break the seal"}
          </Btn>
        </motion.div>
      ) : (
        <motion.div key="open" className={cx("a2-callrev", `a2-callrev--${mine ? tone : "sat"}`)} style={{ transformPerspective: 900 }}
                    initial={flipIn} animate={{ opacity: 1, rotateX: 0, y: 0 }} transition={{ type: "spring", stiffness: 260, damping: 22 }}>
          <div className="a2-callrev__toprow">
            <Eyebrow>{y.day != null ? `Yesterday, day ${y.day}` : "Yesterday's call"}</Eyebrow>
            <div className="a2-callrev__stamp" ref={stampRef}>
              {mine && !y.void && <Stamp key={fresh ? "f" : "s"} tone={tone} title={y.correct ? "Called it" : "Missed"} className={fresh ? undefined : "is-still"} />}
            </div>
          </div>
          <div className="a2-callrev__truth">
            <span>What happened</span>
            <b>{y.void ? "No fair result" : y.actual ?? truth?.label ?? "The bell rang"}</b>
            {y.void ? <em>Too little traded to call it either way. Nothing is marked.</em> : truth && y.actual && <em>{truth.label}{truth.detail ? `: ${truth.detail}` : ""}</em>}
            {!y.void && y.figure && <small className="a2-callrev__figure">{/^[a-z]/.test(y.figure) ? `Judged on ${y.figure}.` : y.figure}</small>}
          </div>
          {minePick && (
            <div className="a2-callrev__mine">
              <span>You called <b>{minePick.label}</b> <FeatherRow n={mine!.confidence} size={18} /></span>
              <span className="a2-callrev__chips">
                {y.reward.renown > 0 && <i className="a2-callrev__chip">+{y.reward.renown} renown</i>}
                {y.reward.coins > 0 && <i className="a2-callrev__chip"><Price value={`+${y.reward.coins}`} /></i>}
                {delta !== 0 && <i className={cx("a2-callrev__chip", delta < 0 ? "is-loss" : "is-feather")}><FeatherFan n={1} size={16} />{delta > 0 ? `+${delta}` : `−${-delta}`}</i>}
              </span>
            </div>
          )}
          {y.split.length > 0 && (
            <div className="a2-callrev__class">
              {crowd?.against && <Tag tone="gold" className="a2-callrev__against">Against the crowd</Tag>}
              <SplitBars rows={y.split} mine={mine?.pick ?? null} truth={y.outcome}
                         caption={y.split.every((r) => r.count != null) ? `How the class called it (${y.split.reduce((s, r) => s + (r.count ?? 0), 0)} calls)` : "How the class called it"}
                         me={player ? <Portrait name={player.merchant} src={portraitUrl(player.portrait)} size={26} /> : undefined} />
              {crowd && <p className="a2-callrev__crowd">{crowd.line}</p>}
            </div>
          )}
          {told.cause && <NewsCard n={told.cause} then />}
          {told.text && <div className="a2-pipmsg a2-pipmsg--pip"><PipFace size={32} pose={y.correct ? "celebrating" : "talking"} /><p><Md text={told.text} /></p></div>}
          <ReasonCard y={y} fresh={fresh} />
          {(cap != null && mine && (lossy || y.correct)) || (rightStreak > 1 && y.correct) ? (
            <div className="a2-callrev__tally">
              {cap != null && mine && (lossy || y.correct) && <span className="a2-cap"><FeatherFan n={cap >= 12 ? 3 : cap >= 5 ? 2 : 1} size={22} /><b className="a2-num"><RollNumber value={cap} /></b><span>in your cap{plume?.next && plume.next.need > 0 ? `, ${plume.next.need} more to ${plume.next.title}` : ""}</span></span>}
              {rightStreak > 1 && y.correct && <span className="a2-callrev__streak">{rightStreak} right in a row</span>}
            </div>
          ) : null}
          {next && <Btn variant="gold" size="lg" block shine={fresh} onClick={next.go}>{next.label}</Btn>}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** The student's reason, stamped apart from the result, and the reason that fit what happened. */
const arrowOf = (d: Dir): "up" | "flat" | "down" => (d === "same" ? "flat" : d);
function ReasonCard({ y, fresh }: { y: ForecastYesterday; fresh: boolean }) {
  const [all, setAll] = useState(false);
  const label = (d: string) => y.options.find((o) => o.id === d)?.label ?? d;
  const note = y.reason_note ?? (y.reason_ok == null ? null : y.reason_ok ? "sound" : y.reason_partial ? "partial" : "tempting");
  const v = useMemo(() => (y.void ? null : judgeReason({ reasons: y.reasons, mine: y.mine, outcome: y.outcome, correct: y.correct, note, label })), [y]);   // eslint-disable-line react-hooks/exhaustive-deps
  const own = y.mine?.reason ? y.reasons.find((r) => r.id === y.mine!.reason) ?? null : null;
  const ownText = own?.text ?? y.reason_text;
  // no reason of your own on the call: still say which reason fit what happened
  const fit = v ? v.fit : y.void ? null : fitReason(y.reasons, y.outcome);
  const keyed = y.reasons.length > 1 && y.reasons.every((r) => r.key);
  if (!v && !fit) return null;
  return (
    <div className={cx("a2-callreason", v && `is-${v.tone}`)}>
      {v && (
        <>
          <div className="a2-callreason__top">
            <span className="a2-callreason__cap">Your reason</span>
            <Stamp key={fresh ? "f" : "s"} tone={v.tone} title={v.stamp} className={cx("a2-callreason__stamp", !fresh && "is-still")} />
          </div>
          {ownText && <p className="a2-callreason__quote">{ownText}</p>}
          <p className="a2-callreason__body"><b>{v.headline}.</b> {v.body}{y.because_score != null && <> Your own line earned {y.because_score} of 100.</>}</p>
        </>
      )}
      {fit && (
        <div className="a2-callreason__fit">
          <span><Arrow dir={arrowOf(fit.key!.supports)} size={22} />The reason that fit what happened</span>
          <p>{fit.text}</p>
        </div>
      )}
      {keyed && (
        <button type="button" className="a2-callreason__more" aria-expanded={all} onClick={() => { setAll(!all); sfx.play("page"); }}>
          {all ? "Hide the four reasons" : "All four reasons, and which way each pointed"} <Icon.chevron />
        </button>
      )}
      {keyed && all && (
        <ul className="a2-callreason__all">
          {y.reasons.map((r) => (
            <li key={r.id} className={cx(r.key!.supports === y.outcome && !isTrap(r.key) && "is-fit", r.id === y.mine?.reason && "is-mine", isTrap(r.key) && "is-trap")}>
              <Arrow dir={arrowOf(r.key!.supports)} size={24} />
              <span className="a2-grow">
                <span className="a2-callreason__tags">
                  <small>For {label(r.key!.supports).toLowerCase()}</small>
                  {r.id === y.mine?.reason && <em>Yours</em>}
                  {r.key!.supports === y.outcome && !isTrap(r.key) && <em className="is-fit">Fit what happened</em>}
                  {isTrap(r.key) && <em className="is-trap">A trap</em>}
                </span>
                {r.text}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ───────── today's question and the stake ───────── */

/** The line under the numbers: what the pin means, and how the call is scored for anyone who wants to know. */
function Scored({ t, tape, live = true }: { t: ForecastToday; tape: Tape | null; /** false before the seal: today's trading stays hidden */ live?: boolean }) {
  const [open, setOpen] = useState(false);
  const howRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) howRef.current?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" }); }, [open]);
  const line = live ? tapeLine(t, tape) : null;
  const b = t.band;
  // the Crier prints the day's last trade; the call is judged on the day's average. Say so when the two differ.
  const differs = t.metric === "close" && b && tape?.last_close != null && tape.last_close !== b.base;
  // far enough apart that a student who read the Crier would think one of the two numbers is a mistake
  const gap = differs && Math.abs(tape!.last_close! - b!.base) >= Math.max(2, b!.base * 0.15);
  if (!line && !t.how) return null;
  return (
    <div className="a2-scored">
      {gap && <p className="a2-scored__gap">The Crier printed <b className="a2-num">{tape!.last_close}</b> for yesterday: that was the day's last trade. Call It goes by the whole day's average, <b className="a2-num">{b!.base}</b>.</p>}
      <p className="a2-scored__line">
        {line && <span>{line}</span>}
        {t.how && (
          <button type="button" className="a2-scored__link" aria-expanded={open} onClick={() => { setOpen(!open); sfx.play("page"); }}>
            How is this scored? <Icon.chevron />
          </button>
        )}
      </p>
      {open && t.how && (
        <div className="a2-scored__how" ref={howRef}>
          <p>{t.how}</p>
          {differs && !gap && <p>That is why yesterday counts as <b className="a2-num">{b!.base}</b> here while the Crier printed <b className="a2-num">{tape!.last_close}</b>: the Crier prints the day's last trade, and Call It is judged on the whole day's average.</p>}
          {line && t.metric === "close" && <p>The pin on the bar is {tape?.judged ? "the day's price so far" : "the going price this minute"}, a hint and no more. The bell judges the whole day.</p>}
          {!live && <p>Today's trading stays off this page until your call is sealed and locked. After that you can watch it come in.</p>}
        </div>
      )}
    </div>
  );
}

function Facts({ t, tape }: { t: ForecastToday; tape: Tape | null }) {
  if (!(t.facts.length > 0 || t.series.length > 1)) return null;
  const b = t.band;
  const now = t.metric === "close" && tape?.now != null ? tape.now : null;
  return (
    <div className="a2-call__facts">
      {t.good_id && <GoodIcon good={t.good_id} size={40} className="a2-call__good" />}
      <div className="a2-call__factlist">
        {t.facts.map((f) => (
          <span key={f.label} className="a2-call__fact"><small>{f.label}</small>{f.coin && isFinite(+f.value) ? <Price value={+f.value} /> : <b className="a2-num">{f.value}</b>}</span>
        ))}
        {now != null && b && (
          <span className={cx("a2-call__fact a2-call__fact--now", now > b.base ? "is-up" : now < b.base ? "is-down" : null)}>
            <small>Right now</small><Price value={now} />
          </span>
        )}
      </div>
      {t.series.length > 1 && <span className="a2-call__spark"><small>Last {t.series.length} days</small><Spark series={t.series} width={96} height={38} /></span>}
    </div>
  );
}

function CallRoom({ forecast, onDone }: { forecast: Forecast; onDone?: () => void }) {
  const t = forecast.today, y = forecast.yesterday;
  const player = useGame((s) => s.state?.player);
  const worldDay = useGame((s) => s.state?.world.day ?? null);
  const past = usePipData((s) => s.past);
  const lossy = capIsLossy(forecast);
  const pouch: Pouch | null = forecast.pouch;
  const plume = useMemo(() => (past ? plumeOf(past, lossy) : null), [past, lossy]);
  // a call half made is picked up where it was left (this device), unless it has been sealed since
  const [draft] = useState<Draft | null>(() => (t && !t.mine ? readDraft(player?.id, t.id) : null));
  const draftOk = (d: Draft | null): d is Draft => !!d && !!t && (d.pick == null || t.options.some((o) => o.id === d.pick)) && (d.reason == null || t.reasons.some((r) => r.id === d.reason));
  const from = draftOk(draft) ? draft : null;
  // yesterday's seal comes first only when it is YOUR seal: a day you sat out is one tap away on the rail, never a hoop
  const [beat, setBeat] = useState<Beat>(() => {
    if (!t) return "reveal";
    if (revealWaiting(y, player?.id, worldDay) && y?.mine) return "reveal";
    if (t.mine) return "sealed";
    if (from) return from.beat === "stake" && from.pick != null ? "stake" : from.beat === "why" && from.pick != null ? "why" : "pick";
    return "pick";
  });
  const [pick, setPick] = useState<string | null>(t?.mine?.pick ?? from?.pick ?? null);
  const [conf, setConf] = useState<number | null>(t?.mine?.confidence ?? from?.conf ?? null);
  const [reason, setReason] = useState<string | null>(t?.mine?.reason ?? from?.reason ?? null);
  const [because, setBecause] = useState(t?.mine?.because ?? from?.because ?? "");
  const [ownLine, setOwnLine] = useState(!!t?.mine?.because || !!from?.because);
  const news = useNews(t?.day, t?.good_id);
  const tape = useTape(t);
  const hit = news.find((n) => n.touches) ?? null;
  // the question was written as a quiet day and the morning's news says otherwise: none of the reasons has the news in it
  const stale = !!t && !!hit && saysQuiet(t.prompt);
  const prompt = useMemo(() => (t ? fixPrompt(t.prompt, news, t.good_name) : ""), [t, news]);
  // on the question itself the headline sits on its own card, so the sentence need not carry it too
  const promptBrief = useMemo(() => (t ? fixPrompt(t.prompt, news, t.good_name, true) : ""), [t, news]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [justSealed, setJustSealed] = useState(false);
  // a call sealed on this device can be taken back for two minutes; after that (or sealed elsewhere) it is locked
  const [sealedAt, setSealedAt] = useState<number | null>(() => (t?.mine ? readSealedAt(player?.id, t.id) : null));
  const grace = useGrace(sealedAt);
  const [peeked, setPeeked] = useState(false);
  const sealRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const still = reducedMotion();

  // each beat starts at its top, like turning a page
  const go = (b: Beat) => {
    setBeat(b);
    window.requestAnimationFrame(() => {
      for (let el = topRef.current?.parentElement ?? null; el; el = el.parentElement) {
        if (el.scrollTop > 0) { el.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" }); break; }
      }
    });
  };

  const needReason = !!t && t.reasons.length > 0;
  const ready = !!t && pick != null && conf != null && (!needReason || reason != null);
  const closes = untilClose(t?.closes_in_s);
  const picked = t?.options.find((o) => o.id === pick) ?? null;
  const sealed = !!t?.mine;
  const editing = sealed && beat !== "sealed";
  useEffect(() => {
    if (!t || sealed) return;
    if (pick == null && reason == null && conf == null && !because) return;
    writeDraft(player?.id, { id: t.id, pick, reason, conf, because, beat: beat === "reveal" || beat === "sealed" ? "pick" : beat });
  }, [t, sealed, pick, reason, conf, because, beat, player?.id]);
  // the week's other calls: `spent` counts today's sealed stake, which a revision gives back first
  const otherUsed = pouch ? Math.max(0, pouch.spent - (t?.mine?.confidence ?? 0)) : 0;

  async function seal() {
    if (!t || !ready || busy) return;
    setBusy(true); setErr(null);
    pipReact("thinking", null, 0);
    try {
      const next = await pipApi().call({ pick: pick!, confidence: conf!, reason, because });
      if (!live.current) return;
      const mine = { pick: pick!, confidence: conf!, reason, because: because.trim() };
      // the two minutes run from the first seal; a revision inside them does not restart the clock
      if (!t.mine) { const at = Date.now(); writeSealedAt(player?.id, t.id, at); setSealedAt(at); }
      const cur = usePipData.getState().forecast;
      // trust the server's copy when it sends one; otherwise keep what was just sealed
      usePipData.getState().setForecast(next?.today ? next : cur ? { ...cur, today: cur.today ? { ...cur.today, mine } : null } : cur);
      writeDraft(player?.id, null);
      setJustSealed(true); go("sealed");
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
      if (!live.current) return;
      setErr(e?.message || "The wax would not take. Try again.");
      pipReact("concerned", "The wax would not take. Try once more.");
    }
    if (live.current) setBusy(false);
  }
  const keep = () => {
    if (!t?.mine) return;
    setPick(t.mine.pick); setConf(t.mine.confidence); setReason(t.mine.reason); setBecause(t.mine.because); setJustSealed(false); go("sealed");
  };

  const locked = sealed && !editing;
  const railSteps = [
    ...(y ? [{ label: "Yesterday", on: beat === "reveal", done: !revealWaiting(y, player?.id, worldDay), go: () => go("reveal") }] : []),
    { label: "Today", on: beat === "pick", done: pick != null && beat !== "pick", go: t ? () => go(locked ? "sealed" : "pick") : undefined },
    ...(needReason ? [{ label: "Why", on: beat === "why", done: reason != null && beat !== "why", go: t && !locked && pick != null ? () => go("why") : undefined }] : []),
    { label: locked ? "Sealed" : "Stake", on: beat === "stake" || beat === "sealed", done: locked, go: t && (locked || (pick != null && (!needReason || reason != null))) ? () => go(locked ? "sealed" : "stake") : undefined },
  ];
  const rail = (
    <Rail at={railSteps.findIndex((s) => s.on)} steps={railSteps} />
  );

  let body: React.ReactNode;
  if (beat === "reveal") {
    body = y
      ? <Reveal key={`y${y.day}`} y={y} rightStreak={forecast.right_streak} plume={plume} lossy={lossy}
                next={t ? { label: t.mine ? "See today's call" : "On to today's call", go: () => go(t.mine ? "sealed" : "pick") } : onDone ? { label: "Back to the desk", go: onDone } : undefined} />
      : <div className="a2-call a2-call--empty"><PipFace size={56} pose="ledger" /><p>No call was made yesterday, so there is nothing to open. Today's is waiting.</p>{t && <Btn variant="gold" onClick={() => go(t.mine ? "sealed" : "pick")}>Today's call</Btn>}</div>;
  } else if (!t) {
    body = <div className="a2-call a2-call--empty"><PipFace size={56} pose="ledger" /><p>Today's question is still being written. It arrives with the dawn.</p></div>;
  } else if (beat === "pick") {
    body = (
      <div className="a2-call a2-call--pick">
        <div className="a2-call__head">
          {stale && hit ? <Tag tone="terra" className="a2-call__catalyst">{hit.title}</Tag> : t.catalyst ? <Tag tone="terra" className="a2-call__catalyst">{t.catalyst}</Tag> : <Eyebrow>Today's question</Eyebrow>}
          {closes && <span className="a2-call__clock"><Icon.clock /> Bell in {closes}</span>}
        </div>
        <p className="a2-call__prompt">{promptBrief}</p>
        {news.filter((n) => n.touches || stale).slice(0, 2).map((n) => <NewsCard key={n.kind + n.when} n={n} />)}
        <Facts t={t} tape={null} />
        <div className={cx("a2-call__sides", banded(t) && "is-banded")}>
          {banded(t) && <TapePins b={t.band!} now={null} />}
          <div className="a2-call__opts" role="radiogroup" aria-label="Your call">
            {(banded(t) ? ZONES.map((z) => t.options.find((o) => o.id === z)!) : t.options).map((o) => {
              const i = t.options.indexOf(o);
              return (
                <button key={o.id} type="button" role="radio" aria-checked={pick === o.id} className={cx("a2-call__opt", pick === o.id && "is-on", pick != null && pick !== o.id && "is-off")}
                        onPointerDown={() => { sfx.play("pop"); haptic("tap"); }}
                        onClick={() => {
                          if (pick !== o.id) pipReact("thinking", pickLine(needReason ? LINES.pickedWhy : LINES.picked, t.id + o.id), 3200);
                          setPick(o.id);
                          window.setTimeout(() => { if (live.current) go(needReason && reason == null ? "why" : "stake"); }, still ? 0 : 360);
                        }}>
                  <Arrow dir={lean(o, i, t.options.length)} />
                  <b>{o.label}</b>
                  {o.detail && <small>{o.detail}</small>}
                </button>
              );
            })}
          </div>
        </div>
        <Scored t={t} tape={tape} live={false} />
        <p className="a2-call__fine">Tap a side. Once the wax is on you have two minutes to take it back, then the call is locked.</p>
        {sealed && <Btn variant="ghost" onClick={keep}>Keep it as it was</Btn>}
      </div>
    );
  } else if (beat === "why") {
    body = (
      <div className="a2-call a2-call--why">
        <button type="button" className="a2-call__mypick" onClick={() => go("pick")} aria-label={`Your call: ${picked?.label ?? "none"}. Change it`}>
          <Arrow dir={picked ? lean(picked, t.options.indexOf(picked), t.options.length) : "flat"} />
          <span className="a2-call__mypickmain"><small>Your call</small><b>{picked?.label ?? "Pick a side"}</b>{picked?.detail && <em>{picked.detail}</em>}</span>
          <span className="a2-call__change">Change</span>
        </button>
        <div className="a2-call__qrow">
          <h4 className="a2-call__q">Why? Pick the reason you would stand behind.</h4>
        </div>
        {stale && <div className="a2-pipmsg a2-pipmsg--pip a2-call__stale"><PipFace size={32} pose="pointing" /><p>I wrote these four before the Crier came round, so none of them has this morning's news in it. Pick the closest, then add the news in your own words on the next page. I mark that line too.</p></div>}
        <div className="a2-call__reasons" role="radiogroup" aria-label="Your reason">
          {t.reasons.map((r, i) => {
            const k = keyFor(t.template, r.text);
            const dirLabel = k ? (t.options.find((o) => o.id === k.supports)?.label ?? k.supports) : null;
            const off = !!k && pick != null && k.supports !== pick && reason === r.id;
            return (
              <React.Fragment key={r.id}>
                <motion.button type="button" role="radio" aria-checked={reason === r.id} className={cx("a2-call__reason", reason === r.id && "is-on", reason != null && reason !== r.id && "is-off", k && "is-keyed")}
                        aria-label={dirLabel ? `${r.text} Argues for ${dirLabel}.` : undefined}
                        initial={still ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, delay: 0.05 * i }}
                        onPointerDown={() => { sfx.play("tick"); haptic("tick"); }}
                        onClick={() => {
                          setReason(r.id);
                          if (stale) setOwnLine(true);
                          // a reason that argues for another side than the call: say so and wait, rather than sail on
                          if (k && pick != null && k.supports !== pick) {
                            pipReact("concerned", `That one argues for ${(dirLabel ?? "another side").toLowerCase()}, and you called ${(picked?.label ?? "it").toLowerCase()}. Sure?`, 4200);
                            return;
                          }
                          if (reason !== r.id) pipReact("thinking", pickLine(LINES.reasoned, t.id + r.id), 3200);
                          window.setTimeout(() => { if (live.current) go("stake"); }, still ? 0 : 380);
                        }}>
                  {k ? <i className="is-dir" aria-hidden="true"><Arrow dir={arrowOf(k.supports)} size={26} /></i> : <i aria-hidden="true">{String.fromCharCode(65 + i)}</i>}
                  <span>{r.text}{dirLabel && <small className="a2-call__reasondir">For {dirLabel.toLowerCase()}</small>}</span>
                </motion.button>
                {off && (
                  <div className="a2-call__mismatch" role="note">
                    <p>This reason argues for <b>{dirLabel!.toLowerCase()}</b>, and your call is <b>{(picked?.label ?? "").toLowerCase()}</b>. Pip marks a reason that points the other way as shaky, even when the call comes good.</p>
                    <div className="a2-call__mismatchbtns">
                      <Btn size="sm" onClick={() => go("pick")}>Change my call</Btn>
                      <Btn size="sm" variant="ghost" onClick={() => go("stake")}>Keep it anyway</Btn>
                    </div>
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
        {!stale && <p className="a2-call__fine">Pip marks the reason apart from the result. A sound reason counts even when the market surprises you.{t.reasons.some((r) => keyFor(t.template, r.text)) ? " Each reason shows which side it argues for." : ""}</p>}
        {sealed && <Btn variant="ghost" onClick={keep}>Keep it as it was</Btn>}
      </div>
    );
  } else if (beat === "stake") {
    const cta = conf == null ? "Stake your feathers" : sealed ? "Seal the new call" : "Seal it in wax";
    const reasonText = t.reasons.find((r) => r.id === reason)?.text ?? null;
    body = (
      <div className="a2-call a2-call--stake">
        <div className="a2-call__mine">
          <button type="button" className="a2-call__mypick" onClick={() => go("pick")} aria-label={`Your call: ${picked?.label ?? "none"}. Change it`}>
            <Arrow dir={picked ? lean(picked, t.options.indexOf(picked), t.options.length) : "flat"} />
            <span className="a2-call__mypickmain"><small>Your call</small><b>{picked?.label ?? "Pick a side"}</b>{picked?.detail && <em>{picked.detail}</em>}</span>
            <span className="a2-call__change">Change</span>
          </button>
          {needReason && (
            <button type="button" className="a2-call__myreason" onClick={() => go("why")} aria-label={`Your reason: ${reasonText ?? "none yet"}. Change it`}>
              <span className="a2-call__mypickmain"><small>Because</small><em>{reasonText ?? "Pick a reason"}</em></span>
              <span className="a2-call__change">Change</span>
            </button>
          )}
        </div>

        <div className="a2-call__qrow">
          <h4 className="a2-call__q">How sure are you?</h4>
          {plume && !pouch && <CapCount n={plume.feathers} />}
        </div>
        {pouch && (
          <PouchMeter allowance={pouch.allowance} used={otherUsed} stake={conf ?? 0}
                      caption={conf != null
                        ? <><b className="a2-num">{Math.max(0, pouch.allowance - otherUsed - conf)}</b> left for the rest of the week</>
                        : <><b className="a2-num">{Math.max(0, pouch.allowance - otherUsed)}</b> of {pouch.allowance} feathers left this week</>} />
        )}
        <Feathers value={conf} stakes={t.stakes} risk={lossy ? FEATHER_LOSS : undefined} max={pouch ? pouch.max_today : null}
                  onChange={(n) => {
                    setConf(n);
                    pipReact(n === 3 ? "astonished" : "talking", pouch ? pouchTease(n, pouch.allowance - otherUsed, plume) : (plume && calibTease(n, plume)) ?? LINES.feathers[n - 1], 4200);
                  }} />
        {conf != null ? <Rides t={t} conf={conf} lossy={lossy} />
          : <p className="a2-call__hint">{pouch ? "Feathers come out of this week's pouch, right or wrong. A right call brings them home to your cap, with renown to match." : "Right, and the feathers go in your cap. Wrong, and Certain takes three back out."} {capPurpose(plume)}</p>}

        {!sealed && t.split.length > 0 && (
          <div className="a2-call__crowd">
            <SplitBars rows={t.split} mine={pick} caption="How the class is leaning so far" me={player ? <Portrait name={player.merchant} src={portraitUrl(player.portrait)} size={26} /> : undefined} />
            {leanLine(t.split, pick) && <p className="a2-callrev__crowd">{leanLine(t.split, pick)!.line}</p>}
          </div>
        )}

        {ownLine && (
          <label className="a2-call__because">
            <span>{stale && hit ? `What does the news do to ${(t.good_name ?? "the price").toLowerCase()}? Say it in your own words. Pip reads every one.` : "In your own words, if you like. Pip reads every one."}</span>
            <input className="a2-pipcomposer__input" value={because} maxLength={240} placeholder={stale && hit ? `Because ${hit.title.toLowerCase()}, so...` : "Because..."} autoFocus={!stale} onChange={(e) => setBecause(e.target.value)} />
          </label>
        )}

        {err && <p className="a2-check__err" role="alert">{err}</p>}
        <div className="a2-call__foot">
          {sealed && <Btn variant="ghost" onClick={keep}>Keep it as it was</Btn>}
          <Btn variant="gold" size="lg" block busy={busy} disabled={!ready} shine={ready} sound={false} onClick={seal}
               icon={ready ? <img className="a2-call__sealericon" src="/assets/ui/sealer.png" alt="" /> : undefined}>{cta}</Btn>
        </div>
        <div className="a2-call__under">
          {!ownLine && <button type="button" className="a2-call__addline" onClick={() => setOwnLine(true)}><Icon.plus /> Add a line of your own</button>}
          <p className="a2-call__fine">{pouch ? "A wrong call never costs coppers or marks. Only the feathers on it." : "Feathers are for pride. A wrong call never costs coppers or marks."}</p>
        </div>
      </div>
    );
  } else {
    const reasonText = t.reasons.find((r) => r.id === reason)?.text ?? null;
    const n = conf ?? 1, loss = lossy ? featherLoss(n) : 0;
    const record = plume ? calibLine(n, plume) : null;
    const stand = standing(t, tape, pick);
    const crowdNow = leanLine(t.split, pick);
    // a day you sat out is not a hoop before today's call; once today's is sealed it is a look at what dawn will bring
    const peek = !!y && !y.mine && !peeked && (revealWaiting(y, player?.id, worldDay) || (y.day ?? 1) <= 0);
    body = (
      <div className="a2-call a2-call--sealed">
        <div className="a2-call__head">
          <Eyebrow>Sealed for day {t.day}</Eyebrow>
          {closes && <span className="a2-call__clock"><Icon.clock /> Bell in {closes}</span>}
        </div>
        <p className="a2-call__prompt a2-call__prompt--small">{prompt}</p>
        <div className="a2-call__ticket">
          <div className="a2-call__ticketmain">
            <span className="a2-call__ticketcap">You called</span>
            <b className="a2-call__ticketpick"><Arrow dir={picked ? lean(picked, t.options.indexOf(picked), t.options.length) : "flat"} />{picked?.label ?? "Your call"}</b>
            {picked?.detail && <span className="a2-call__ticketdetail">{picked.detail}</span>}
            <span className="a2-call__ticketstake"><FeatherRow n={n} /> {featherWord(n)}</span>
          </div>
          <div className={cx("a2-call__wax", justSealed && !still && "is-dropping")} ref={sealRef}>
            <WaxSeal tone="wax" size={92} />
            {justSealed && !still && <img className="a2-call__sealer" src="/assets/ui/sealer.png" alt="" />}
          </div>
        </div>
        {t.band && (grace > 0
          ? (
            <div className="a2-call__watch is-setting">
              <span className="a2-call__watchcap"><i aria-hidden="true" />The wax is setting</span>
              <p className="a2-call__watchline">Today's tape opens here once your call is locked, in <b className="a2-num">{mmss(grace)}</b>. Then you can watch it come in, right up to the bell.</p>
            </div>
          )
          : tape?.now != null && (
            <div className={cx("a2-call__watch", stand && `is-${stand.tone}`)}>
              <span className="a2-call__watchcap"><i aria-hidden="true" />How it stands right now</span>
              <TapeBar t={t} tape={tape} mine={pick} />
              <p className="a2-call__watchline">{tapeLine(t, tape)}{stand ? <> {stand.line}</> : null}</p>
            </div>
          ))}
        {t.split.length > 0
          ? (
            <div className="a2-call__crowd">
              {crowdNow?.against && <Tag tone="gold" className="a2-callrev__against">Against the crowd</Tag>}
              <SplitBars rows={t.split} mine={pick} caption={t.split.every((r) => r.count != null) ? `How the class is leaning (${plural(t.split.reduce((a, r) => a + (r.count ?? 0), 0), "call")} so far)` : "How the class is leaning"} me={player ? <Portrait name={player.merchant} src={portraitUrl(player.portrait)} size={26} /> : undefined} />
              {crowdNow && <p className="a2-callrev__crowd">{crowdNow.line}</p>}
            </div>
          )
          : <p className="a2-call__dawn">The class's leaning shows here once three classmates have called it. The answer arrives with the dawn report.</p>}
        <Rides t={t} conf={n} lossy={lossy} />
        {pouch && (
          <PouchMeter className="a2-pouch--sealed" allowance={pouch.allowance} used={otherUsed} stake={n}
                      caption={<>{plural(n, "feather")} on this call, <b className="a2-num">{Math.max(0, pouch.allowance - otherUsed - n)}</b> left for the week</>} />
        )}
        {plume && (
          <p className="a2-call__capline">
            <CapCount n={plume.feathers} label={null} />
            <span>
              {pouch ? <>Your cap holds {plural(plume.feathers, "feather")}. Right at dawn, and it holds <b>{plume.feathers + n}</b>.</>
                : <>Your cap holds {plural(plume.feathers, "feather")}. Dawn makes it <b>{plume.feathers + n}</b>{loss > 0 ? <> or <b>{Math.max(0, plume.feathers - loss)}</b></> : " or leaves it be"}.</>}
              {plume.next && plume.next.need > 0 ? ` ${plume.next.need + plume.feathers} makes you ${plume.next.title === "Sharp eye" ? "a Sharp eye" : plume.next.title === "Oracle of the Roost" ? "the Oracle of the Roost" : plume.next.title}.` : ""}
              {record ? ` ${record}` : ""}
            </span>
          </p>
        )}
        {reasonText && <p className="a2-call__quote"><span>Your reason</span>{reasonText}</p>}
        {because.trim() && <p className="a2-call__quote"><span>In your words</span>{because.trim()}</p>}
        {forecast.streak > 1 && <p className="a2-call__fine a2-call__fine--left"><b>That is {forecast.streak} days running you have called it.</b></p>}
        {peek && (
          <button type="button" className="a2-call__peek" onClick={() => { setPeeked(true); go("reveal"); }}>
            <WaxSeal tone="wax" size={34} />
            <span className="a2-call__peektext"><b>See how yesterday's call went</b><small>You sat it out. This is what dawn brings once your own seal is on one.</small></span>
            <Icon.chevron />
          </button>
        )}
        <div className="a2-call__foot">
          {grace > 0
            ? <Btn variant="ghost" onClick={() => { setJustSealed(false); go("pick"); }}>Take it back <span className="a2-num">({mmss(grace)})</span></Btn>
            : <span className="a2-call__locked"><Icon.lock /> Locked in wax. The bell decides.</span>}
          {onDone && <Btn variant="gold" block onClick={onDone}>Back to the desk</Btn>}
        </div>
      </div>
    );
  }

  return (
    <div className="a2-callroom" ref={topRef}>
      {rail}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={beat} className="a2-callroom__beat" initial={still ? false : { opacity: 0, x: 26 }} animate={{ opacity: 1, x: 0 }} exit={still ? undefined : { opacity: 0, x: -18 }} transition={{ duration: 0.18 }}>
          {body}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/* ───────── the room ───────── */

export function CallIt({ onDone }: { onDone?: () => void }) {
  const forecast = usePipData((s) => s.forecast);
  const status = usePipData((s) => s.forecastStatus);
  useEffect(() => { void usePipData.getState().loadForecast(); void usePipData.getState().loadPast(); }, []);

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
  return <CallRoom key={`${forecast.today?.id ?? "none"}:${forecast.yesterday?.day ?? "none"}`} forecast={forecast} onDone={onDone} />;
}
