/* FIELDS: gather by working, not by filling in a form.
   Pick a good from the painted cards, then press and hold the pad (or tap it)
   to spend effort. Every effort is a beat: a swing, a pop of goods into the
   pack, the meter draining. Beats are only remembered locally; when you let
   go, ONE request goes to the server with the effort you worked, and the
   server's rolls are played back as a reveal (a doubled roll is a bumper). */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { Art, Btn, cx, GoodIcon, Meter, Paper, Price } from "../../../ui";
import { gatherables, isSpecialty, plural, yieldPerEffort } from "./calc";
import { useW } from "./data";
import type { Tab } from "./types";

interface Beat { id: number; guess: number; real?: number }

/** Where each good sits in the painting (fraction across), so the stage pans to it. */
const ZONE: Record<string, number> = { grain: 0.1, wool: 0.5, wood: 0.92, herbs: 0.28, ore: 0.78 };

const COMMIT_AFTER = 480;

export function Fields({ pick, onTab }: { pick?: string | null; onTab: (t: Tab, good?: string) => void }) {
  const { state, catalog, going, ops, goMarket } = useW();
  const goods = useMemo(() => gatherables(state), [state]);
  const [good, setGood] = useState<string>(() => pick && goods.some((g) => g.id === pick) ? pick : (goods.find((g) => g.aptitude)?.id || goods[0]?.id || "grain"));
  useEffect(() => { if (pick && goods.some((g) => g.id === pick)) setGood(pick); }, [pick, goods]);

  const [beats, setBeats] = useState<Beat[]>([]);
  const [phase, setPhase] = useState<"idle" | "working" | "sending" | "reveal" | "done">("idle");
  const [bumpers, setBumpers] = useState(0);
  const [held, setHeld] = useState(false);
  const [auto, setAuto] = useState(false);
  const pending = useRef(0);          // beats worked but not yet sent
  const burstGood = useRef(good);
  const seq = useRef(0);
  const holdT = useRef<number | null>(null);
  const commitT = useRef<number | null>(null);
  const revealT = useRef<number | null>(null);
  const autoT = useRef<number | null>(null);
  const padRef = useRef<HTMLButtonElement>(null);
  const packRef = useRef<HTMLSpanElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const lastGuess = useRef(1);

  const per = yieldPerEffort(state, catalog, good);
  const effortNow = state.player.effort;
  const cap = state.effort_cap || 40;
  const shownEffort = Math.max(0, effortNow - pending.current);
  const packQty = state.inventory[good] || 0;
  const goodName = state.goods.find((g) => g.id === good)?.name || good;
  const burstName = state.goods.find((g) => g.id === burstGood.current)?.name || burstGood.current;

  const clearTimers = () => {
    for (const t of [holdT, commitT, revealT, autoT]) { if (t.current != null) { window.clearTimeout(t.current); window.clearInterval(t.current); t.current = null; } }
  };
  useEffect(() => clearTimers, []);

  /* ───── one beat of work ───── */
  const beat = useCallback((): boolean => {
    if (state.player.effort - pending.current <= 0) {
      sfx.play("deny"); haptic("error");
      return false;
    }
    if (pending.current === 0) {
      // a fresh burst: forget the last reveal
      burstGood.current = good;
      setBeats([]); setBumpers(0); setPhase("working");
      if (revealT.current != null) { window.clearInterval(revealT.current); revealT.current = null; }
    }
    pending.current += 1;
    const n = pending.current;
    lastGuess.current = per;
    setBeats((b) => [...b, { id: ++seq.current, guess: per }]);
    sfx.play("pop", { n: Math.min(10, n) });
    haptic("tick");
    const stage = stageRef.current, pad = padRef.current;
    if (stage) { stage.classList.remove("is-swing"); void stage.offsetWidth; stage.classList.add("is-swing"); }
    if (pad) { pad.classList.remove("is-swing"); void pad.offsetWidth; pad.classList.add("is-swing"); }
    if (pad && packRef.current) {
      fx.fly({ src: `/assets/goods/${good}.png`, from: pad, to: packRef.current, n: Math.min(per, 3), size: 26, spread: 14, dur: 420, arc: 54, stagger: 35 });
      if (n % 3 === 1) fx.burst({ at: pad, n: 5, dist: 44, kind: "dot", colors: ["#F3D683", "#D9A93F", "#9DB57E"] });
    }
    return true;
  }, [state.player.effort, good, per]);

  /* ───── send the burst, then play back what the server rolled ───── */
  const commit = useCallback(async () => {
    const n = pending.current;
    if (n <= 0) return;
    commitT.current = null;
    setPhase("sending");
    const res = await ops.gather(burstGood.current, n);
    pending.current = 0;
    if (!res) { setBeats([]); setPhase("idle"); return; }
    setPhase("reveal");
    let i = 0;
    const rolls = res.rolls.length === n ? res.rolls : Array.from({ length: n }, (_, k) => res.rolls[k] ?? 0);
    const base = lastGuess.current;
    let bumps = 0;
    const step = () => {
      const v = rolls[i];
      const bump = v > base;
      if (bump) {
        bumps += 1; setBumpers(bumps);
        sfx.play("star"); haptic("success");
        const chip = document.querySelector(`[data-beat="${i}"]`);
        if (chip) { fx.burst({ at: chip as Element, n: 10, dist: 56 }); }
      } else if (v > 0) sfx.play("tick", { n: 3 + Math.min(8, i) });
      setBeats((b) => b.map((x, k) => (k === i ? { ...x, real: v } : x)));
      i += 1;
      if (i >= n) {
        if (revealT.current != null) { window.clearInterval(revealT.current); revealT.current = null; }
        setPhase("done");
        if (res.gathered > 0) { sfx.play(bumps ? "chime" : "ching"); }
        if (bumps) { fx.floatText({ at: stageRef.current || { x: innerWidth / 2, y: innerHeight / 2 }, text: `${bumps} ${plural(bumps, "bumper")}!`, tone: "star", dy: -70 }); }
      }
    };
    if (reducedMotion()) { for (; i < n;) step(); return; }
    revealT.current = window.setInterval(step, n > 12 ? 55 : 95);
  }, [ops]);

  const scheduleCommit = useCallback(() => {
    if (commitT.current != null) window.clearTimeout(commitT.current);
    commitT.current = window.setTimeout(commit, COMMIT_AFTER);
  }, [commit]);

  /* ───── the pad: hold or tap ───── */
  const stopHold = useCallback(() => {
    if (holdT.current != null) { window.clearTimeout(holdT.current); holdT.current = null; }
    setHeld(false);
    if (pending.current > 0) scheduleCommit();
  }, [scheduleCommit]);

  const down = useCallback(() => {
    if (phase === "sending") return;
    if (auto) { stopAuto(); return; }
    if (commitT.current != null) { window.clearTimeout(commitT.current); commitT.current = null; }
    if (!beat()) return;
    setHeld(true);
    let k = 0;
    const again = () => {
      k += 1;
      if (!beat()) { stopHold(); return; }
      holdT.current = window.setTimeout(again, Math.max(95, 250 - k * 9));
    };
    holdT.current = window.setTimeout(again, 360);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, auto, beat, stopHold]);

  const stopAuto = () => {
    if (autoT.current != null) { window.clearInterval(autoT.current); autoT.current = null; }
    setAuto(false);
    if (pending.current > 0) scheduleCommit();
  };
  const startAuto = () => {
    if (phase === "sending" || effortNow - pending.current <= 0) { sfx.play("deny"); return; }
    if (commitT.current != null) { window.clearTimeout(commitT.current); commitT.current = null; }
    setAuto(true);
    autoT.current = window.setInterval(() => {
      if (!beat()) { if (autoT.current != null) window.clearInterval(autoT.current); autoT.current = null; setAuto(false); scheduleCommit(); }
    }, 150);
  };

  // changing goods mid-burst sends what was worked first
  const choose = (id: string) => {
    if (id === good) return;
    if (pending.current > 0) { if (commitT.current != null) window.clearTimeout(commitT.current); void commit(); }
    if (auto) stopAuto();
    setGood(id); sfx.play("whoosh");
    if (pending.current === 0 && phase !== "working") { setBeats([]); setPhase("idle"); }
  };

  const total = beats.reduce((s, b) => s + (b.real ?? b.guess), 0);
  const worth = total * going(burstGood.current);
  const spent = beats.length;
  const out = shownEffort <= 0 && phase !== "working";
  const px = ZONE[good] ?? 0.5;

  return (
    <div className="a2-wk-fields">
      <div className="a2-wk-picks" role="radiogroup" aria-label="What to gather">
        {goods.map((g) => {
          const y = yieldPerEffort(state, catalog, g.id);
          const spec = isSpecialty(state, g.id);
          return (
            <button key={g.id} type="button" role="radio" aria-checked={g.id === good}
                    className={cx("a2-wk-pick", g.id === good && "is-on", spec && "is-spec")} onClick={() => choose(g.id)}>
              {spec && <i className="a2-wk-pick__x3">x{y}</i>}
              <GoodIcon good={g.id} size={40} />
              <b>{g.name}</b>
              <span className="a2-wk-pick__per"><Price value={Math.round(y * going(g.id))} /> an effort</span>
            </button>
          );
        })}
      </div>

      <div ref={stageRef} className={cx("a2-wk-stage", held && "is-held", auto && "is-auto", phase === "reveal" && "is-reveal")}
           style={{ "--px": `${px * 100}%` } as React.CSSProperties} data-good={good}>
        <div className="a2-wk-stage__sky" />
        <div className="a2-wk-stage__top">
          <div className="a2-wk-effort" data-fx-target="effort-field" aria-label={`${shownEffort} of ${cap} effort`}>
            <img src="/assets/ui/effort_token.png" alt="" draggable={false} />
            <div className="a2-wk-effort__bar"><Meter value={shownEffort} max={cap} tone={shownEffort <= 5 ? "terra" : "gold"} /></div>
            <b><RollNumber value={shownEffort} duration={180} /></b><span>/ {cap}</span>
          </div>
          <span ref={packRef} className="a2-wk-pack" title="In your pack">
            <GoodIcon good={good} size={26} />
            <b><RollNumber value={packQty} duration={500} /></b>
          </span>
        </div>

        <div className="a2-wk-stage__mid">
          <AnimatePresence mode="wait">
            {spent > 0 ? (
              <motion.div key="haul" className="a2-wk-haul" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <div className="a2-wk-haul__num">
                  <GoodIcon good={burstGood.current} size={40} />
                  <span className="a2-hero">+{total}</span>
                </div>
                <div className="a2-wk-haul__worth">
                  {burstName.toLowerCase()} worth about <Price value={worth} />
                  {bumpers > 0 && <em className="a2-wk-haul__bump">{bumpers} {plural(bumpers, "bumper")}!</em>}
                </div>
              </motion.div>
            ) : (
              <motion.div key="hint" className="a2-wk-hint" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <b>{out ? "Out of effort for now" : `Work the ${goodName.toLowerCase()}`}</b>
                <span>{out ? "Eat a meal for a little more, or come back at dawn." : `Each effort brings in ${per} ${per === 1 ? "unit" : "units"}${isSpecialty(state, good) ? ", your specialty" : ""}.`}</span>
              </motion.div>
            )}
          </AnimatePresence>
          <div className="a2-wk-chips" aria-hidden>
            {beats.map((b, i) => (
              <span key={b.id} data-beat={i}
                    className={cx("a2-wk-chip", b.real == null ? "is-guess" : "is-real", b.real != null && b.real > b.guess && "is-bump", b.real === 0 && "is-dry")}>
                {b.real ?? b.guess}
              </span>
            ))}
          </div>
        </div>

        <div className="a2-wk-stage__pad">
          <button ref={padRef} type="button" aria-label={`Hold to work the ${goodName.toLowerCase()}`}
                  className={cx("a2-wk-pad", held && "is-down", out && "is-out", phase === "sending" && "is-busy")}
                  onPointerDown={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); down(); }}
                  onPointerUp={stopHold} onPointerCancel={stopHold} onLostPointerCapture={stopHold}
                  onContextMenu={(e) => e.preventDefault()}
                  onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); down(); } }}
                  onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") stopHold(); }}>
            <span className="a2-wk-pad__ring" />
            <span className="a2-wk-pad__face">
              <GoodIcon good={good} size={44} />
              <span className="a2-wk-pad__label">{out ? "Out of effort" : auto ? "Tap to stop" : held ? "Working" : "Hold to work"}</span>
            </span>
          </button>
          {!out && !auto && shownEffort > 1 && (
            <Btn size="sm" variant="paper" className="a2-wk-all" onClick={startAuto}>Work it all</Btn>
          )}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {phase === "done" && total > 0 && (
          <motion.div key="after" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} style={{ overflow: "hidden" }}>
            <Paper tone="gold" className="a2-wk-after">
              <div className="a2-wk-after__txt">
                <b>{total} {burstName.toLowerCase()} in the pack</b>
                <span>That is about <Price value={worth} /> at today's going price.</span>
              </div>
              <div className="a2-wk-after__acts">
                <Btn size="sm" variant="forest" onClick={() => goMarket(burstGood.current, "sell")}>Sell some</Btn>
                <Btn size="sm" variant="paper" onClick={() => onTab("bench", burstGood.current)}>Craft with it</Btn>
              </div>
            </Paper>
          </motion.div>
        )}
        {out && (phase === "idle" || phase === "done" || phase === "reveal") && (
          <motion.div key="out" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} style={{ overflow: "hidden" }}>
            <Paper tone="solid" className="a2-wk-after">
              <Art src="/assets/pip/pip_concerned.png" className="a2-wk-after__pip" />
              <div className="a2-wk-after__txt">
                <b>That is all the effort you have</b>
                <span>A loaf or a fish gives +5, twice a day. Dawn brings {state.effort_per_day} more.</span>
              </div>
              <div className="a2-wk-after__acts"><Btn size="sm" variant="gold" onClick={() => onTab("kitchen")}>To the kitchen</Btn></div>
            </Paper>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
