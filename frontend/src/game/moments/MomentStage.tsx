/* The moments director. ONE full-screen stage, a queue, tap to continue.
   Chest, achievement, trophy, event card, rank-up and the dawn report all
   play here, one at a time, so rewards are never stacked pills.

     game().pushMoment({ kind: "achievement", name: "Silver Tongue" });
     game().pushMoment({ kind: "event", title: "The Lantern Festival opens",
                         body: "...", means: "Bread and garments will fly.", art: "festival" });

   <MomentStage/> (mounted once by the shell) plays the store's queue.
   <MomentView/> plays a single moment from props: the Lab uses it. */
import { useMomentHold } from "./hold";
import React, { useEffect, useReducer, useRef } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../juice";
import { Art, Btn, Eyebrow, Icon, Portrait, pointerWords, useModalKeys } from "../../ui";
import { useArrival } from "../arrival/flow";
import { honourFor } from "../hud/honours";
import { useGame } from "../store";
import type { Moment } from "../types";
import { ChestMoment } from "./Chest";
import { CratesMoment } from "./Crates";
import { DawnMoment } from "./Dawn";
import { FinalBellMoment, LighthouseMoment } from "./Finale";
import "./moments.css";

export type MomentCtx = {
  /** this moment is over: bring on the next */
  done: () => void;
  /** register what a tap anywhere (or Enter) does; null means "finish" */
  bind: (fn: (() => void) | null) => void;
  /** the purse number shown in the corner (the player's coppers) */
  purse: number | null;
  /** the player's merchant name, for portraits */
  who: string;
  /** more moments are waiting behind this one */
  queued: number;
  /** Stage the purse: show it `n` more coppers short (money this moment is about to count in). The server has
      already banked it; this only lets the player watch it arrive. The HUD purse follows (store.purseHeld). */
  hold: (n: number) => void;
  /** Let `n` of the held coppers land in the purse (all of them when omitted). */
  release: (n?: number) => void;
  /** register what Escape (skip) does, when leaving early needs tidying up; null means "finish" */
  skip: (fn: (() => void) | null) => void;
};

/** The frame every moment uses: purse + dots on top, body, CTA at the foot. */
export function MomentFrame({ ctx, dots, at = 0, skip, foot, hint = "Tap to continue", wide, children }: {
  ctx: MomentCtx;
  /** number of steps in this moment (shows progress dots) */
  dots?: number; at?: number;
  /** show a Skip link (long sequences) */
  skip?: boolean;
  foot?: React.ReactNode;
  hint?: string | null;
  /** let the body use the width of a desktop screen (the morning ledger) */
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <>
      <div className={wide ? "a2-moment__top is-wide" : "a2-moment__top"}>
        {ctx.purse != null
          ? <span className="a2-moment__purse" data-fx-target="purse"><img src="/assets/ui/coin.png" alt="" /><RollNumber value={ctx.purse} duration={320} /></span>
          : <span style={{ width: 1 }} />}
        <span className="a2-moment__dots">
          {dots != null && dots > 1 && Array.from({ length: dots }, (_, i) => (
            <i key={i} className={i === at ? "is-on" : i < at ? "is-done" : undefined} />
          ))}
        </span>
        {skip ? <button type="button" className="a2-moment__skip" onClick={(e) => { e.stopPropagation(); ctx.done(); }}>Skip</button>
          : ctx.purse != null && <span className="a2-moment__skip" aria-hidden style={{ visibility: "hidden" }}>Skip</span>}
      </div>
      <div className={wide ? "a2-moment__body is-wide" : "a2-moment__body"}>{children}</div>
      <div className="a2-moment__foot" onClick={(e) => e.stopPropagation()}>
        {foot}
        {hint && <span className="a2-moment__hint">{pointerWords(hint)}</span>}
      </div>
    </>
  );
}

const pop = (delay = 0) => reducedMotion()
  ? { initial: false as const }
  : { initial: { opacity: 0, scale: 0.6, y: 20 }, animate: { opacity: 1, scale: 1, y: 0 }, transition: { type: "spring" as const, stiffness: 420, damping: 24, delay } };
const rise = (delay = 0) => reducedMotion()
  ? { initial: false as const }
  : { initial: { opacity: 0, y: 16 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.4, delay, ease: [0.22, 1, 0.36, 1] as [number, number, number, number] } };

/** "A Remarkably Smug Trout" -> smug_trout: the painting's file name drops the article and the adverb. */
export function trophySlug(name: string) {
  return name.toLowerCase().replace(/^(the|an|a)\s+/, "").replace(/\b[a-z]+ly\s+/g, "")
    .replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

function AchievementMoment({ m, ctx }: { m: Extract<Moment, { kind: "achievement" }>; ctx: MomentCtx }) {
  const medal = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ctx.bind(null);
    sfx.play(m.trophy ? "fanfare" : "star");
    haptic("success");
    const t = window.setTimeout(() => {
      fx.burst({ at: medal.current, n: 18, dist: 120 });
      if (m.trophy) fx.confetti();
    }, 260);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const art = m.art ?? (m.trophy ? `/assets/trophies/${trophySlug(m.name)}.png` : "/assets/ui/icon_medal_gold.png");
  const known = honourFor(m.id, m.name);
  const blurb = m.blurb ?? known?.earned;
  const toWall = () => { ctx.done(); useGame.getState().setHonoursOpen(true); };
  return (
    <MomentFrame ctx={ctx} foot={<>
      <Btn variant="gold" size="lg" onClick={ctx.done}>{m.trophy ? "Mount it on the wall" : "Splendid"}</Btn>
      {!useGame.getState().offline && <button type="button" className="a2-d-later" onClick={toWall}>See your honours wall</button>}
    </>}>
      <div className="a2-rays" />
      <motion.div {...rise(0.05)} className="a2-m-eyebrow">{m.trophy ? "Trophy landed" : "Achievement unlocked"}</motion.div>
      <motion.div ref={medal} className={`a2-medal ${m.trophy ? "a2-medal--wide" : ""}`} {...pop(0.12)}>
        <Art src={art} fallback={<img src={m.trophy ? "/assets/ui/icon_trophy.png" : "/assets/ui/icon_medal.png"} alt="" />} />
      </motion.div>
      <motion.h1 className="a2-m-title" {...rise(0.3)}>{m.name}</motion.h1>
      {blurb && <motion.p className="a2-m-sub" {...rise(0.42)}>{blurb}</motion.p>}
      {known?.unlocks && <motion.p className="a2-m-unlock" {...rise(0.55)}>Unlocks the {known.unlocks} for your shop</motion.p>}
    </MomentFrame>
  );
}

function EventMoment({ m, ctx }: { m: Extract<Moment, { kind: "event" }>; ctx: MomentCtx }) {
  useEffect(() => {
    ctx.bind(null);
    sfx.play("page");
    const t = window.setTimeout(() => sfx.play("bell"), 280);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <MomentFrame ctx={ctx} foot={<Btn variant="gold" size="lg" onClick={ctx.done}>{m.variant ? "See the town" : "Noted"}</Btn>}>
      <motion.div className="a2-m-card" onClick={(e) => e.stopPropagation()}
                  initial={reducedMotion() ? false : { opacity: 0, y: 60, rotate: -3, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, rotate: 0, scale: 1 }}
                  transition={{ type: "spring", stiffness: 260, damping: 24 }}>
        {m.art && <Art className="a2-m-card__art" src={`/assets/events/${m.art}.png`} />}
        <div className="a2-m-card__pad">
          <Eyebrow>{m.eyebrow ?? "The Crier · Extra"}</Eyebrow>
          <h2>{m.title}</h2>
          {m.body && <p>{m.body}</p>}
          {m.means && (
            <div className="a2-m-means">
              <img src="/assets/pip/pip_talking.png" alt="" />
              <div><b>What this means for you</b><span>{m.means}</span></div>
            </div>
          )}
        </div>
      </motion.div>
    </MomentFrame>
  );
}

function RankMoment({ m, ctx }: { m: Extract<Moment, { kind: "rankup" }>; ctx: MomentCtx }) {
  const badge = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ctx.bind(null);
    sfx.play("rankup");
    haptic("success");
    const t = window.setTimeout(() => { sfx.play("stamp"); fx.burst({ at: badge.current, n: 22, dist: 150 }); fx.confetti(); }, 620);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const prestige = !!m.prestige;
  const rankId = prestige ? "magnate" : m.to.toLowerCase();
  const perks = m.perks ?? [];
  // A new dressing spot is the most visible thing a rank opens: offer to go and fill it.
  const dress = !useGame.getState().offline && perks.some((p) => /spot|front|showpiece|trophy shelf/i.test(p));
  const toShop = () => { ctx.done(); useGame.getState().go("shop", { params: { room: "dress" } }); };
  return (
    <MomentFrame ctx={ctx} foot={<>
      <Btn variant="gold" size="lg" onClick={ctx.done}>Wear it well</Btn>
      {dress && <button type="button" className="a2-d-later" onClick={(e) => { e.stopPropagation(); toShop(); }}>Dress the shop now</button>}
    </>}>
      <div className="a2-rays" />
      <motion.div className="a2-m-eyebrow" {...rise(0.05)}>{prestige ? `Prestige star ${m.prestige!.stars}` : "A new rank"}</motion.div>
      <motion.div className={prestige ? "a2-rankart is-prestige" : "a2-rankart"} {...pop(0.1)}>
        <Art src={`/assets/rank/${rankId}.webp`} fallback={<Portrait name={ctx.who} size={104} ring={1} />} />
        {prestige && <span className="a2-rankart__stars" aria-hidden>{Array.from({ length: Math.min(5, m.prestige!.stars) }, (_, i) => <img key={i} src="/assets/ui/icon_star.png" alt="" style={{ "--i": i } as React.CSSProperties} />)}</span>}
      </motion.div>
      <div className="a2-rankname" ref={badge}>
        <motion.s {...rise(0.25)}>{m.from}</motion.s>
        <motion.b initial={reducedMotion() ? false : { opacity: 0, scale: 3, rotate: -12 }}
                  animate={{ opacity: 1, scale: 1, rotate: -3 }}
                  transition={{ type: "spring", stiffness: 300, damping: 18, delay: 0.55 }}>{m.to}</motion.b>
      </div>
      {(perks.length > 0 || m.token) && (
        <motion.div className="a2-opens" {...rise(0.9)}>
          <span className="a2-opens__eyebrow">{prestige ? "What the star brings" : "What it opens"}</span>
          <ul className="a2-perks">
            {perks.map((p, i) => (
              <motion.li key={p} initial={reducedMotion() ? false : { opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }}
                         transition={{ delay: 1.0 + i * 0.16, type: "spring", stiffness: 380, damping: 26 }}
                         onAnimationStart={() => { if (!reducedMotion()) window.setTimeout(() => sfx.play("tick", { n: i }), 0); }}>
                <Icon.check />{p}
              </motion.li>
            ))}
            {m.token && (
              <motion.li className="is-gift" initial={reducedMotion() ? false : { opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }}
                         transition={{ delay: 1.1 + perks.length * 0.16, type: "spring", stiffness: 420, damping: 16 }}
                         onAnimationStart={() => { if (!reducedMotion()) window.setTimeout(() => sfx.play("bell"), 120); }}>
                <img src="/assets/ui/bell.png" alt="" />A bell token: ring it at your shop for an extra rush
              </motion.li>
            )}
          </ul>
        </motion.div>
      )}
    </MomentFrame>
  );
}

function CardMoment({ m, ctx }: { m: Extract<Moment, { kind: "card" }>; ctx: MomentCtx }) {
  useEffect(() => { ctx.bind(null); sfx.play("page"); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  return (
    <MomentFrame ctx={ctx} foot={<Btn variant="gold" size="lg" onClick={ctx.done}>{m.cta ?? "Continue"}</Btn>}>
      <motion.div className="a2-m-card" onClick={(e) => e.stopPropagation()} {...pop(0.05)}>
        {m.art && <Art className="a2-m-card__art" src={m.art} />}
        <div className="a2-m-card__pad">
          {m.eyebrow && <Eyebrow>{m.eyebrow}</Eyebrow>}
          <h2>{m.title}</h2>
          {m.body && <p>{m.body}</p>}
        </div>
      </motion.div>
    </MomentFrame>
  );
}

/** Play one moment. `purse` and `who` default to the signed-in player. */
export function MomentView({ moment, onDone, queued = 0, purse, who }: {
  moment: Moment; onDone: () => void; queued?: number; purse?: number | null; who?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const advance = useRef<(() => void) | null>(null);
  const escape = useRef<(() => void) | null>(null);
  const coins = useGame((s) => s.state?.player.coins ?? null);
  const merchant = useGame((s) => s.state?.player.merchant ?? "You");
  const held = useGame((s) => s.purseHeld);
  useModalKeys(ref, true, () => (escape.current ?? onDone)());
  const go = () => (advance.current ?? onDone)();
  const ctx: MomentCtx = {
    done: onDone,
    bind: (fn) => { advance.current = fn; },
    purse: purse !== undefined ? purse : coins == null ? null : Math.max(0, coins - held),
    who: who ?? merchant,
    queued,
    hold: (n) => useGame.getState().holdPurse(n),
    release: (n) => useGame.getState().landPurse(n),
    skip: (fn) => { escape.current = fn; },
  };
  // A body-level layer, so a moment always plays above an open sheet.
  return createPortal(
    <motion.div
      ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label="A moment in town"
      className="a2 a2-moment" data-kind={moment.kind}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
      onClick={go}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " " || e.key === "ArrowRight") { e.preventDefault(); go(); } }}
    >
      {moment.kind === "dawn" && <DawnMoment m={moment} ctx={ctx} />}
      {moment.kind === "chest" && <ChestMoment m={moment} ctx={ctx} />}
      {moment.kind === "achievement" && <AchievementMoment m={moment} ctx={ctx} />}
      {moment.kind === "event" && <EventMoment m={moment} ctx={ctx} />}
      {moment.kind === "rankup" && <RankMoment m={moment} ctx={ctx} />}
      {moment.kind === "card" && <CardMoment m={moment} ctx={ctx} />}
      {moment.kind === "crates" && <CratesMoment m={moment} ctx={ctx} />}
      {moment.kind === "finalbell" && <FinalBellMoment m={moment} ctx={ctx} />}
      {moment.kind === "lighthouse" && <LighthouseMoment m={moment} ctx={ctx} />}
    </motion.div>,
    document.body,
  );
}

let seq = 0;
const ids = new WeakMap<object, number>();
const idOf = (m: Moment) => { let id = ids.get(m); if (id == null) { id = ++seq; ids.set(m, id); } return id; };

/** A timed game that is on screen right now, or the result card it ends on: a live cart at the Auction Ring (and its
    verdict), a haggle in mid-parley, anything a place marks `data-moment-hold`. A moment that arrives meanwhile (the
    nightly close can land in the middle of a cart) waits and plays when the player steps away, so nobody loses a
    verdict to an achievement. Places can still hold by hand (moments/hold.ts); this catches the ones that do not. */
const BUSY_SELECTOR = "[data-moment-hold], .a2-rc, .a2-cvp:not(.is-done)";
const BUSY_MAX_MS = 150_000;   // never a deadlock: after this long the queue plays regardless

function useStageBusy(waiting: boolean): boolean {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const since = useRef(0);
  useEffect(() => {
    if (!waiting) { since.current = 0; return; }
    const t = window.setInterval(tick, 400);
    return () => window.clearInterval(t);
  }, [waiting]);
  // Looked up as the stage renders (not a beat later), so a moment never slips on before the check has run.
  if (!waiting || typeof document === "undefined") return false;
  if (!document.querySelector(BUSY_SELECTOR)) { since.current = 0; return false; }
  if (!since.current) since.current = Date.now();
  return Date.now() - since.current < BUSY_MAX_MS;
}

/** Mounted once by the shell: plays the store's queue. */
export function MomentStage() {
  const moments = useGame((s) => s.moments);
  const next = useGame((s) => s.nextMoment);
  // The cold open holds every other moment until it is over: a streak purse
  // landing on top of Pip's greeting would spoil both.
  const arriving = useArrival((s) => s.step != null);
  // A place mid-drama (a card still face down, the rush clock) can ask us to wait.
  const held = useMomentHold((s) => s.keys.length > 0);
  // Only a moment that has not started yet can be made to wait: one already on stage plays out.
  const onStage = useRef<Moment | null>(null);
  const busy = useStageBusy(moments.length > 0 && onStage.current !== moments[0]);
  const wait = arriving || held || (busy && onStage.current !== moments[0]);
  const current = wait ? undefined : moments[0];
  onStage.current = current ?? null;
  return (
    <AnimatePresence mode="wait">
      {current && <MomentView key={current.key ?? idOf(current)} moment={current} onDone={next} queued={moments.length - 1} />}
    </AnimatePresence>
  );
}
