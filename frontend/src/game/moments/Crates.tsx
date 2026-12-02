/* The errands chest, the day's capstone. All three errands are ticked, so the
   Guild sets out three crates and you pick ONE.

     choose   the crates thud down; hover or touch and they wobble
     shake    yours lifts and rattles harder and harder; the others step back
     open     the lid cracks with light, coins (or effort, or stars) pour out
     reveal   the other two open in turn and show what they held
     stamp    a "Day well spent" stamp slams onto the ticket, with tomorrow's teaser

   The server deals the crates (seeded) and settles the reward; this performs
   it. Tapping anywhere while it plays skips ahead to the stamp. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { api } from "../../api";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../juice";
import { Btn, cx, Icon } from "../../ui";
import { rankOf, rewardScale, stillOpen, streakOf } from "../model";
import type { OpenThing } from "../model";
import { placeDef } from "../places";
import { bellRope, useGame } from "../store";
import type { BellToken, Crate, CrateOffer, CrateResult, GameState, Moment } from "../types";
import { MomentCtx, MomentFrame } from "./MomentStage";

const ICON: Record<string, string> = {
  coins: "/assets/ui/coin.png",
  effort: "/assets/ui/effort_token.png",
  renown: "/assets/ui/icon_star.png",
  bell_token: "/assets/ui/bell.png",
};
const cap1 = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const NOUN: Record<string, string> = { coins: "coppers", effort: "effort", renown: "renown", bell_token: "bell token", stock: "goods", fish: "fish", kit: "piece of shop kit" };
/** The word on a crate's label, when the Guild marks its crates. */
const LABEL: Record<string, string> = { coins: "Coppers", effort: "Effort", renown: "Renown", bell_token: "A bell token", stock: "Stock", fish: "A catch", kit: "Shop kit" };

/** The picture for a crate's kind or its contents: a good's own painting when it names one. */
function iconFor(c: { kind: string; good?: string | null; icon?: string | null }): string {
  // What the shell has painted comes first: a good's own picture, then the kind's. The server's slot is the last
  // resort (its coin and renown slots are not painted, and a missing picture on a crate is worse than a plain one).
  if (c.good) return `/assets/goods/${c.good}.png`;
  if (ICON[c.kind]) return ICON[c.kind];
  if (c.icon && c.kind !== "stock" && c.kind !== "fish" && c.kind !== "kit") return /^(https?:)?\//.test(c.icon) ? c.icon : `/assets/${c.icon}${/\.(png|webp)$/.test(c.icon) ? "" : ".png"}`;
  if (c.kind === "fish") return "/assets/goods/fish.png";
  if (c.kind === "stock") return "/assets/ui/icon_basket.png";
  if (c.kind === "kit") return "/assets/places/shop.png";
  return ICON[c.kind] ?? ICON.coins;
}

/** Why this reader might want that crate today, from their own purse, pack and rank. */
function whyFor(o: CrateOffer, state: GameState | null, heavy: string | null): string {
  if (o.hint) return o.hint;
  const cap = state?.effort_cap || 40, effort = state?.player.effort ?? 0;
  const goodName = o.good ? (state?.goods?.find((g) => g.id === o.good)?.name ?? o.good).toLowerCase() : null;
  // A stage-5 chest (the server words its own labels): the coin crate is sized to the reader's own rush.
  const sized = !!o.label;
  const rank = rankOf(state);
  switch (o.kind) {
    case "coins": return sized ? "about a quarter of a rush" : "for the purse";
    case "effort": return effort >= cap - 4 ? "your pack is nearly full" : `you have ${effort} of ${cap}`;
    case "renown": return rank.known && rank.next ? `${Math.max(1, rank.next.at - rank.renown)} to ${rank.next.name}` : rank.prestige ? `${rank.prestige.toNext} to a star` : "toward your next rank";
    case "bell_token": return "an extra rush";
    case "stock": return goodName ? `${goodName} for your shelf` : "goods for the shelf";
    case "fish": return "fresh from the harbour";
    case "kit": return "a piece you do not own";
    default: return "";
  }
}

/** A stage-5 claim names a crate's good as `good_id` and a kit crate's piece as `piece`: one shape for the reveal. */
function tidyCrate<T extends Crate>(c: T): T {
  const raw = c as T & { good_id?: string | null };
  const good = c.good ?? raw.good_id ?? (c.kind === "fish" ? "fish" : null);
  const label = c.label ?? (c.kind === "kit" && c.piece?.name ? c.piece.name : undefined);
  return { ...c, good, label };
}
function tidyResult(r: CrateResult): CrateResult {
  if (!r || typeof r !== "object" || !r.reward) return r;
  return { ...r, reward: tidyCrate(r.reward), crates: Array.isArray(r.crates) ? r.crates.map(tidyCrate) : r.crates };
}

/** "twice", for the week's reward scale (template.REWARD_SCALE_PCT): how much more a reward holds than in week one. */
export function heavier(scale: number): string | null {
  if (scale >= 2.45) return "two and a half times";
  if (scale >= 1.95) return "twice";
  if (scale >= 1.7) return "nearly twice";
  if (scale >= 1.45) return "one and a half times";
  return null;
}

/** The bell token a chest rang (or the reason it could not): the extra rush, said plainly. */
export function TokenNote({ t, from }: { t: BellToken; from: string }) {
  const got = (t.granted ?? 0) > 0;
  return (
    <motion.div className={cx("a2-token", !got && "is-full")} initial={reducedMotion() ? false : { scale: 0.3, opacity: 0, y: 16 }}
                animate={{ scale: 1, opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 420, damping: 15 }}>
      <img src="/assets/ui/bell.png" alt="" />
      <span>
        <b>{got ? `And a bell token${t.granted > 1 ? `, times ${t.granted}` : ""}!` : "Your bell rope is full"}</b>
        <small>{got
          ? `Ring it at your shop for an extra rush today.${t.tokens != null && t.cap != null ? ` You hold ${t.tokens} of ${t.cap}.` : ""}`
          : t.converted?.line ? t.converted.line
          : `You already hold ${t.tokens ?? t.cap ?? 3}, so when you next open the shop this one turns into effort or renown instead.`}</small>
      </span>
    </motion.div>
  );
}
/** Decorative only: the band says nothing about what is inside. */
const BANDS = ["#D6D9DB", "#E0A25A", "#F2C640"];

type Stage = "choose" | "shake" | "open" | "reveal" | "stamp";
const ORDER: Stage[] = ["choose", "shake", "open", "reveal", "stamp"];
const past = (s: Stage, at: Stage) => ORDER.indexOf(s) >= ORDER.indexOf(at);

type Teaser = { title: string; detail?: string } | null;

/** One wooden chest, drawn in code so the lid can really open. */
function CrateArt({ open, band, n }: { open: boolean; band: string; n: number }) {
  const id = `a2k${n}`;
  return (
    <svg viewBox="0 0 120 116" className="a2-crate__svg" aria-hidden>
      <defs>
        <linearGradient id={`${id}-w`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#C9A070" /><stop offset="1" stopColor="#8A6A48" /></linearGradient>
        <linearGradient id={`${id}-l`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#D9B283" /><stop offset="1" stopColor="#A6815A" /></linearGradient>
        <linearGradient id={`${id}-m`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FFF3B8" /><stop offset="1" stopColor="#E3A52F" /></linearGradient>
        <linearGradient id={`${id}-b`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".7" /><stop offset=".45" stopColor={band} /><stop offset="1" stopColor={band} /></linearGradient>
      </defs>
      {/* the mouth: only seen once the lid is up */}
      <ellipse className="a2-crate__mouth" cx="60" cy="50" rx="46" ry="9" fill={`url(#${id}-m)`} stroke="#3F2E1F" strokeWidth="3.5" opacity={open ? 1 : 0} />
      {/* body */}
      <rect x="12" y="48" width="96" height="58" rx="7" fill={`url(#${id}-w)`} stroke="#3F2E1F" strokeWidth="4" />
      <path d="M12 66 H108 M12 86 H108" stroke="#3F2E1F" strokeOpacity=".28" strokeWidth="2.5" />
      <path d="M38 52 V70 M64 56 V66 M84 72 V100 M26 88 V102" stroke="#3F2E1F" strokeOpacity=".14" strokeWidth="1.5" strokeLinecap="round" />
      {/* iron straps */}
      <rect x="26" y="48" width="9" height="58" fill="#4A392B" stroke="#2E2218" strokeWidth="2" />
      <rect x="85" y="48" width="9" height="58" fill="#4A392B" stroke="#2E2218" strokeWidth="2" />
      <g fill="#C9B07A"><circle cx="30.5" cy="56" r="1.8" /><circle cx="30.5" cy="98" r="1.8" /><circle cx="89.5" cy="56" r="1.8" /><circle cx="89.5" cy="98" r="1.8" /></g>
      {/* coloured band and lock plate */}
      <rect x="12" y="68" width="96" height="9" fill={`url(#${id}-b)`} stroke="#3F2E1F" strokeWidth="2.5" />
      <rect x="51" y="64" width="18" height="20" rx="4" fill="#F2D27A" stroke="#3F2E1F" strokeWidth="3" />
      <circle cx="60" cy="72" r="2.8" fill="#3F2E1F" /><path d="M60 73 V79" stroke="#3F2E1F" strokeWidth="2.6" strokeLinecap="round" />
      {/* light leaking through the seam while it is still shut */}
      {!open && <rect className="a2-crate__seam" x="14" y="46.5" width="92" height="2.6" rx="1.3" fill="#FFF0B0" />}
      {/* lid: a barrel top that flaps up and back */}
      <g className="a2-crate__lid">
        <path d="M8 50 Q8 16 60 16 Q112 16 112 50 Z" fill={`url(#${id}-l)`} stroke="#3F2E1F" strokeWidth="4" strokeLinejoin="round" />
        <path d="M22 44 Q24 26 60 25" fill="none" stroke="#fff" strokeOpacity=".25" strokeWidth="3" strokeLinecap="round" />
        <path d="M26 21 V49 M94 21 V49" stroke="#4A392B" strokeWidth="8" />
        <path d="M26 21 V49 M94 21 V49" stroke="#2E2218" strokeWidth="1.5" strokeOpacity=".6" />
        <rect x="8" y="46" width="104" height="6" rx="2" fill="#4A392B" stroke="#2E2218" strokeWidth="2" />
      </g>
    </svg>
  );
}

/** Coins, effort or stars thrown up out of the mouth of the chest. Seeded so a re-render never reshuffles them. */
function Pour({ kind, n, src }: { kind: string; n: number; src?: string }) {
  const bits = useMemo(() => Array.from({ length: n }, (_, k) => {
    const r = (m: number) => { const x = Math.sin((k + 1) * m * 12.9898) * 43758.5453; return x - Math.floor(x); };
    return {
      dx: Math.round((r(1.3) - 0.5) * 230), peak: -Math.round(120 + r(2.1) * 120), fall: Math.round(10 + r(3.7) * 70),
      rot: Math.round((r(4.3) - 0.5) * 540), delay: Math.round(r(5.1) * 260), dur: Math.round(1150 + r(6.7) * 500),
      s: 0.8 + r(7.9) * 0.55,
    };
  }), [n]);
  return (
    <span className="a2-pour" aria-hidden>
      {bits.map((b, k) => (
        <img key={k} src={src ?? ICON[kind] ?? ICON.coins} alt="" className={cx("a2-pour__bit", kind !== "coins" && "is-big")}
             style={{ "--dx": `${b.dx}px`, "--peak": `${b.peak}px`, "--fall": `${b.fall}px`, "--rot": `${b.rot}deg`, "--s": b.s,
                      animationDelay: `${b.delay}ms`, animationDuration: `${b.dur}ms` } as React.CSSProperties} />
      ))}
    </span>
  );
}

function Prize({ c, mine }: { c: Crate; mine: boolean }) {
  return (
    <span className={cx("a2-crate__prize", mine && "is-mine")}>
      <img src={iconFor(c)} alt="" />{mine ? (c.gained ?? c.amount) : c.amount}
    </span>
  );
}

/** The big button under a stamped ticket, by what is still open. */
const OPEN_CTA: Record<string, string> = {
  call: "Make today's call with Pip", effort: "Spend your effort", rush: "Open the shop", wars: "Help your house",
  order: "See the grand order", project: "Visit the lighthouse fund", ring: "Go to the Auction Ring", caravan: "Go to the caravan",
  threads: "Solve the Threads board", letter: "Read Pip's letter",
};

export function CratesMoment({ m, ctx }: { m: Extract<Moment, { kind: "crates" }>; ctx: MomentCtx }) {
  const [stage, setStage] = useState<Stage>("choose");
  const [picked, setPicked] = useState<number | null>(null);
  const [result, setResult] = useState<CrateResult | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [teaser, setTeaser] = useState<Teaser>(m.teaser ?? null);
  const [pressed, setPressed] = useState<number | null>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const room = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const stageRef = useRef<Stage>("choose");
  const still = reducedMotion();
  const streak = useGame((s) => streakOf(s.state, s.streakCache));
  const day = useGame((s) => s.state?.world.day);
  const week = useGame((s) => s.state?.world.week ?? 1);
  const heavy = heavier(rewardScale(week));
  // The Guild marks its crates when the server says what kind each holds: then the pick is a choice, not a guess.
  const offer: CrateOffer[] | null = m.offer && m.offer.length === 3 ? m.offer : null;
  const marked = !!offer;
  const gameState = useGame((s) => s.state);
  const [tokenUp, setTokenUp] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);

  const later = (fn: () => void, ms: number) => {
    if (still) { fn(); return; }
    timers.current.push(window.setTimeout(fn, ms));
  };
  const goStage = (s: Stage) => { stageRef.current = s; setStage(s); };
  useEffect(() => () => { timers.current.forEach((t) => window.clearTimeout(t)); }, []);

  // Three thuds as the crates land.
  useEffect(() => {
    sfx.play("thud");
    if (still) return;
    later(() => { sfx.play("thud"); haptic("tap"); }, 160);
    later(() => { sfx.play("thud"); haptic("tap"); }, 320);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The Lab can park the chest at any beat (a still frame, no timers): `at` plus a canned result.
  useEffect(() => {
    if (!m.at || !m.result) return;
    const i = 1;
    setPicked(i);
    if (m.at === "shake") { goStage("shake"); return; }
    setResult({ ...m.result, crate: i, crates: reorder(m.result, i) });
    goStage(m.at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tomorrow's teaser comes from the dawn report (a read, never a write).
  useEffect(() => {
    if (m.teaser || m.result) return;
    const { wid, offline } = useGame.getState();
    if (offline || !wid) return;
    let live = true;
    api.maybe<any>("GET", `/worlds/${wid}/dawn`).then((d) => {
      const t = d?.teaser;
      if (live && t && typeof t === "object" && t.title) setTeaser({ title: String(t.title), detail: t.detail ? String(t.detail) : undefined });
    }).catch(() => { /* the line has a default */ });
    return () => { live = false; };
  }, [m]);

  // Tap anywhere: a crate must be chosen first; after that, skip to the stamp; at the stamp, finish.
  useEffect(() => {
    ctx.bind(() => {
      if (failed) return ctx.done();
      const s = stageRef.current;
      if (s === "stamp") return ctx.done();
      if (s === "open" || s === "reveal") { timers.current.forEach((t) => window.clearTimeout(t)); timers.current = []; goStage("stamp"); }
    });
  });

  const performReveal = (i: number, r: CrateResult) => {
    setResult(r);
    goStage("open");
    const el = refs.current[i];
    sfx.play("open");
    haptic("heavy");
    fx.burst({ at: el, n: 22, dist: 130, kind: "spark" });
    fx.ring({ at: el });
    if (r.reward.kind === "coins") {
      later(() => sfx.play("coins"), 120);
      later(() => fx.coins({ from: el, amount: r.reward.gained ?? r.reward.amount, to: "purse", quiet: true }), 650);
    } else {
      later(() => sfx.play("star"), 140);
      later(() => fx.burst({ at: el, n: 10, dist: 90, kind: "confetti" }), 300);
    }
    later(() => {
      goStage("reveal");
      [0, 1, 2].filter((k) => k !== i).forEach((k, n) => later(() => {
        sfx.play("pop"); haptic("tick");
        fx.burst({ at: refs.current[k], n: 8, dist: 60, kind: "dot" });
      }, 140 + n * 300));
    }, 1250);
    // A bell token rides in the chest on most days: it rings out after the crates have shown their hands.
    const tok = r.bell_token;
    const extra = tok ? 1100 : 0;
    if (tok) {
      later(() => {
        setTokenUp(true);
        if ((tok.granted ?? 0) > 0) {
          sfx.play("bell"); haptic("success");
          window.setTimeout(() => fx.burst({ at: bellRef.current, n: 14, dist: 80, kind: "spark" }), 60);
        } else sfx.play("pop");
      }, 2350);
    }
    later(() => goStage("stamp"), 2650 + extra);
  };

  const pick = async (i: number) => {
    if (picked != null) return;
    setPicked(i);
    goStage("shake");
    sfx.play("press");
    haptic("heavy");
    const rattle = window.setInterval(() => { haptic("tick"); sfx.play("tick"); }, 170);
    const minShake = new Promise<void>((res) => { still ? res() : void window.setTimeout(res, 950); });
    try {
      let r: CrateResult;
      // Marked crates (the Lab): crate i holds what its label says, so the canned deal is not reshuffled.
      if (m.result && offer) r = { ...m.result, crate: i, reward: { ...m.result.crates[i], picked: true, gained: m.result.crates[i].amount }, crates: m.result.crates.map((c, k) => ({ ...c, picked: k === i })) };
      else if (m.result) r = { ...m.result, crate: i, crates: reorder(m.result, i) };
      else {
        const { wid } = useGame.getState();
        r = tidyResult((await api.post(`/worlds/${wid}/errands/claim`, { crate: i })) as CrateResult);
        // Stage 4 hangs the chest's bell token at the shop door (taken at the next rush): ask the rope whether it fit.
        if (!r.bell_token) {
          const rope = await bellRope();
          if (rope?.waiting.includes("chest")) r = { ...r, bell_token: { granted: 1, tokens: rope.held, cap: rope.cap } };
          else if (rope && rope.held >= rope.cap) r = { ...r, bell_token: { granted: 0, tokens: rope.held, cap: rope.cap, capped: true } };
        }
      }
      await minShake;
      window.clearInterval(rattle);
      performReveal(i, r);
      if (!m.result) {
        const { refresh, refreshSignals } = useGame.getState();
        refresh().then(() => refreshSignals(true));   // a rank earned by the chest is staged by the store
      }
    } catch (e: any) {
      window.clearInterval(rattle);
      setFailed(String(e?.message || "The Guild could not find your crate.").replace(/^./, (c) => c.toUpperCase()));
      goStage("choose");
      sfx.play("deny");
    }
  };

  const reward = result?.reward;
  const liveState = useGame((s) => s.state);
  const liveSignals = useGame((s) => s.signals);
  // What the day still has in it: the stamp only says "well spent" when the answer is nothing.
  // Pip's call leads when it is still open: it is the day's ten-second lesson and the easiest one to walk past.
  const openNow = [...(m.open ? (m.open as OpenThing[]) : m.result ? [] : stillOpen(liveState, liveSignals))].sort((a, b) => (b.id === "call" ? 1 : 0) - (a.id === "call" ? 1 : 0));
  const goTo = (o: OpenThing) => { ctx.done(); useGame.getState().go(o.place, o.params ? { params: o.params } : undefined); };
  const firstOpen = openNow[0];
  const firstLabel = firstOpen ? OPEN_CTA[firstOpen.id] ?? `Go to ${placeDef(firstOpen.place)?.name ?? "it"}` : null;
  const crates: (Crate | null)[] = result ? result.crates : [null, null, null];
  const opened = past(stage, "open");
  const others = past(stage, "reveal");
  const done = stage === "stamp";
  const heroAmount = reward ? reward.gained ?? reward.amount : 0;
  const summary = result
    ? `You opened crate ${(picked ?? 0) + 1}: ${reward?.label ?? `${heroAmount} ${NOUN[reward?.kind ?? "coins"]}`}. The others held ${result.crates.filter((c) => !c.picked).map((c) => c.label ?? `${c.amount} ${NOUN[c.kind] ?? c.kind}`).join(" and ")}.`
    : "";

  return (
    <MomentFrame ctx={ctx}
                 hint={failed ? null : done ? null : stage === "choose" ? "Pick one crate" : past(stage, "open") ? "Tap to skip" : null}
                 foot={done && firstOpen && !failed
                   ? <div className="a2-ticket__foot">
                       <Btn variant="gold" size="lg" shine onClick={() => goTo(firstOpen)}>{firstLabel}</Btn>
                       <Btn variant="ghost" className="a2-ticket__home" onClick={() => { ctx.done(); useGame.getState().go("town"); }}>Back to town</Btn>
                     </div>
                   : done || failed ? <Btn variant="gold" size="lg" shine onClick={() => { ctx.done(); useGame.getState().go("town"); }}>Back to town</Btn> : undefined}>
      <div className={cx("a2-rays", stage === "choose" && "a2-rays--soft")} />
      <div ref={room} className={cx("a2-chestroom", `is-${stage}`, failed && "is-failed", done && openNow.length > 0 && "has-open")}>
        <div className="a2-chestroom__spot" aria-hidden />
        <div className="a2-chestroom__head">
          <div className="a2-m-eyebrow">All three errands done</div>
          <h1 className="a2-m-title a2-m-title--sm">
            {opened ? "Yours to keep" : stage === "shake" ? "Here goes..." : failed ? "The Guild lost its keys" : marked ? "Which one today?" : "Pick a crate"}
          </h1>
        </div>

        <div className="a2-crates" onClick={(e) => e.stopPropagation()} role="group" aria-label="Three crates">
          {crates.map((c, i) => {
            const mine = picked === i;
            const away = picked != null && !mine;
            const lidOff = mine ? opened : others;
            return (
              <div key={i} className={cx("a2-crate-col", mine && "is-mine", away && "is-away", away && !others && "is-back")}>
                <motion.div className="a2-crate-drop"
                            initial={still ? false : { y: -320, rotate: (i - 1) * 14, opacity: 0 }}
                            animate={still ? { y: 0, rotate: 0, opacity: 1 } : { y: [-320, 0, -16, 0, -4, 0], rotate: [(i - 1) * 14, 0, 0, 0, 0, 0], opacity: 1, scaleY: [1.05, 0.84, 1.04, 0.97, 1.01, 1], scaleX: [0.96, 1.1, 0.98, 1.02, 1, 1] }}
                            transition={{ duration: 0.85, delay: 0.16 * i, times: [0, 0.5, 0.64, 0.78, 0.9, 1], ease: "easeOut" }}>
                  <button type="button" ref={(el) => { refs.current[i] = el; }}
                          className={cx("a2-crate", mine && stage === "shake" && "is-rattle", mine && opened && "is-lifted", pressed === i && "is-pressed")}
                          disabled={picked != null || !!failed} aria-label={offer ? `Crate ${i + 1} of 3: ${(offer[i].label ?? LABEL[offer[i].kind] ?? offer[i].kind).toLowerCase()}` : `Crate ${i + 1} of 3`}
                          onPointerDown={() => setPressed(i)} onPointerUp={() => setPressed(null)} onPointerLeave={() => setPressed(null)} onPointerCancel={() => setPressed(null)}
                          onClick={() => pick(i)}>
                    <span className={cx("a2-crate__glow", lidOff && "is-on")} aria-hidden />
                    <span className="a2-crate__beam" aria-hidden />
                    <CrateArt open={lidOff} band={BANDS[i % 3]} n={i} />
                    {mine && opened && reward && <Pour kind={reward.kind} src={iconFor(reward)} n={reward.kind === "coins" ? 16 : reward.kind === "kit" ? 3 : 9} />}
                    {offer && !lidOff && (
                      <span className="a2-crate__tag" aria-hidden><img src={iconFor(offer[i])} alt="" /></span>
                    )}
                  </button>
                  <span className="a2-crate__shadow" aria-hidden />
                </motion.div>
                <div className="a2-crate__cap" aria-hidden>
                  {offer && !(c && (mine ? opened : others)) && (
                    <span className="a2-crate__label">
                      <b>{offer[i].kind === "stock" && offer[i].good ? cap1(gameState?.goods?.find((g) => g.id === offer[i].good)?.name ?? offer[i].good!) : LABEL[offer[i].kind] ?? offer[i].kind}</b>
                      {picked == null && <small>{whyFor(offer[i], gameState, offer[i].kind === "coins" ? heavy : null)}</small>}
                    </span>
                  )}
                  {c && (mine ? opened : others) && (
                    <motion.span initial={still ? false : { opacity: 0, y: 12, scale: 0.6 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                                 transition={{ type: "spring", stiffness: 380, damping: 18 }}>
                      <Prize c={c} mine={mine} />
                      <small>{mine ? "Yours" : "It held"}</small>
                    </motion.span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="a2-chestroom__prize" aria-live="polite">
          <span className="a2-sr">{summary}</span>
          {reward && opened ? (
            <>
              <motion.div className="a2-m-hero" initial={still ? false : { scale: 0.3, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
                          transition={{ type: "spring", stiffness: 380, damping: 16, delay: 0.1 }}>
                <img src={iconFor(reward)} alt="" />
                <RollNumber value={heroAmount} from={0} duration={900} format={(n) => `+${n}`} />
              </motion.div>
              <p className="a2-m-sub">
                {reward.label ?? `${heroAmount} ${NOUN[reward.kind] ?? reward.kind}`}
                {reward.kind === "effort" && reward.gained != null && reward.gained < reward.amount ? " (the rest would not fit in your pack)" : ""}
                {/* The crate's `worth` is priced off neither of the Market's two named prices, so no number is claimed for it. */}
                {reward.kind === "stock" || reward.kind === "fish" ? ", already in your pack" : ""}
                {reward.kind === "kit" ? " for your shop. It is waiting in Dress" : ""}
                {result?.bonus_renown ? `, and +${result.bonus_renown} renown for the full set.` : "."}
              </p>
              {result?.bell_token && tokenUp && !done && <div ref={bellRef}><TokenNote t={result.bell_token} from="the Guild" /></div>}
            </>
          ) : (
            <p className="a2-m-sub">
              {failed ?? (stage === "shake" ? "Something is knocking about in there."
                : marked ? "The Guild has marked its crates. You know what is in each, not how much. Take the one today needs."
                : "Three crates, and you open one. Then you see what the other two held.")}
              {!failed && stage === "choose" && heavy && !marked && <><br /><span className="a2-m-scale">Week {week}: a crate of coppers holds {heavy} what it did in week one.</span></>}
            </p>
          )}
        </div>

        <div className="a2-chestroom__slot">
        {done && (
          <div className="a2-ticket" onClick={(e) => e.stopPropagation()}>
            <motion.div className="a2-stampmark"
                        initial={still ? false : { scale: 2.8, rotate: -24, opacity: 0 }}
                        animate={{ scale: 1, rotate: -7, opacity: 1 }}
                        transition={{ type: "spring", stiffness: 520, damping: 22, delay: 0.25 }}
                        onAnimationStart={() => { if (!still) window.setTimeout(() => { sfx.play("stamp"); haptic("heavy"); fx.shake(room.current ?? undefined); }, 330); else sfx.play("stamp"); }}>
              <b>{openNow.length ? "Errands done" : "Day well spent"}</b>
              <small>{day != null ? `Day ${day}` : "Signed and sealed"}</small>
            </motion.div>
            {openNow.length > 0 ? (
              <div className="a2-ticket__tomorrow">
                <span className="a2-ticket__eyebrow">Still open today</span>
                <ul className="a2-ticket__open">{openNow.slice(0, 3).map((o) => (
                  <li key={o.id}><button type="button" onClick={() => { sfx.play("tap"); goTo(o); }}><img src={o.icon} alt="" /><span>{o.text}</span><Icon.chevron /></button></li>
                ))}</ul>
              </div>
            ) : (
              <div className="a2-ticket__tomorrow">
                <span className="a2-ticket__eyebrow">Tomorrow</span>
                <b>{teaser?.title ?? "A fresh set of errands is waiting"}</b>
                <span>{teaser ? teaser.detail ?? "Check the Crier at dawn." : "At dawn you will find the overnight tally and a new day to fill."}</span>
              </div>
            )}
            {streak >= 2 && (
              <span className="a2-ticket__streak"><img src="/assets/ui/icon_flame.png" alt="" />{streak}-day streak<Icon.check /></span>
            )}
          </div>
        )}
        </div>
      </div>
    </MomentFrame>
  );
}

/** Fixtures carry one canned deal; put its winning crate under the player's finger. */
function reorder(r: CrateResult, i: number): Crate[] {
  const rest = r.crates.filter((c) => !c.picked);
  const out: Crate[] = [];
  for (let k = 0; k < 3; k++) out.push(k === i ? { ...r.reward, picked: true } : { ...(rest.shift() ?? r.reward), picked: false });
  return out;
}
