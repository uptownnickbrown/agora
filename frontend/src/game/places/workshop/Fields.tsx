/* FIELDS: gather by working, not by filling in a form.
   Pick a good from the painted cards, then press and hold the pad (or tap it)
   to spend effort. Every effort is a beat on a steady rhythm: a swing, a puff
   of dust in the painting, goods arcing into the pack (which counts them as
   they land), the meter draining. Beats are only remembered locally; when you
   let go, ONE request goes to the server with the effort you worked, and the
   server's rolls are played back as a reveal (a doubled roll is a bumper).

   What the screen promises is what the server does: a beat shows only the
   units that are certain today (weather included), so the reveal can add to
   the haul and never take from it. And the haul is valued by walking today's
   buyers, keenest first, not at the going price. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { Art, Btn, cx, GoodIcon, Meter, Price } from "../../../ui";
import { dec1, endedSpells, forEffort, gatherables, plural, walkSell, yieldOf, yieldTruth } from "./calc";
import type { Walk, Yield } from "./calc";
import { useW } from "./data";
import type { Tab } from "./types";

interface Beat { id: number; guess: number; real?: number; bump?: boolean }

/** Where each good sits in the painting (fraction across), so the stage pans to it. */
const ZONE: Record<string, number> = { grain: 0.1, wool: 0.5, wood: 0.92, herbs: 0.28, ore: 0.78 };

/** One beat of a held pad: slow enough to feel like a swing, and to let go of. */
const TEMPO = 300;
const AUTO_TEMPO = 170;
const COMMIT_AFTER = 480;
/** A row is five swings: the sound climbs through it and the fifth lands harder. */
const ROW = 5;

/** "x3 specialty, x0.45 dry spell: about 1.4 a go." */
function yieldLine(y: Yield): string {
  if (y.weather === 1) {
    return y.specialty ? `Each effort brings in ${dec1(y.per)}, your specialty.` : `Each effort brings in ${dec1(y.per)}.`;
  }
  const sky = y.weather < 1 ? "dry spell" : "good season";
  const parts = [y.specialty ? `x${dec1(y.skill)} specialty` : null, `x${String(Math.round(y.weather * 100) / 100)} ${sky}`].filter(Boolean);
  return `${parts.join(", ")}: about ${dec1(y.per)} a go.`;
}

/** The buyers a haul would walk down, as a little staircase. */
function Stair({ walk }: { walk: Walk }) {
  const MAXB = 7;
  const steps = walk.steps.length > MAXB
    ? [...walk.steps.slice(0, MAXB - 1), [walk.last, walk.steps.slice(MAXB - 1).reduce((s, [, q]) => s + q, 0)] as [number, number]]
    : walk.steps;
  const top = walk.top || 1, low = walk.last;
  const label = `Today's buyers pay ${walk.steps.map(([p]) => p).join(", ")}`;
  return (
    <div className="a2-wk-stair" role="img" aria-label={label}>
      {steps.map(([p, q], i) => (
        <span key={`${p}-${i}`} className="a2-wk-stair__step"
              style={{ flexGrow: Math.max(1, Math.sqrt(q)), height: `${top === low ? 100 : 46 + 54 * ((p - low) / (top - low))}%`, animationDelay: `${i * 70}ms` }}>
          <b>{p}</b>
        </span>
      ))}
    </div>
  );
}

export function Fields({ pick, onTab }: { pick?: string | null; onTab: (t: Tab, good?: string) => void }) {
  const { state, catalog, lane, wantLanes, ops, px: market, goMarket } = useW();
  const goods = useMemo(() => gatherables(state), [state]);
  const [good, setGood] = useState<string>(() => pick && goods.some((g) => g.id === pick) ? pick : (goods.find((g) => g.aptitude)?.id || goods[0]?.id || "grain"));
  useEffect(() => { if (pick && goods.some((g) => g.id === pick)) setGood(pick); }, [pick, goods]);

  const [beats, setBeats] = useState<Beat[]>([]);
  const [phase, setPhase] = useState<"idle" | "working" | "sending" | "reveal" | "done">("idle");
  const [bumpers, setBumpers] = useState(0);
  const [held, setHeld] = useState(false);
  const [auto, setAuto] = useState(false);
  const [breath, setBreath] = useState(false);
  const [drift, setDrift] = useState(0);
  /** units that have landed in the pack chip during this burst (null: show the pack as the server has it) */
  const [landed, setLanded] = useState<number | null>(null);
  const pending = useRef(0);          // beats worked but not yet sent
  const sending = useRef(false);
  const burstGood = useRef(good);
  const burstTok = useRef(0);         // late landings from an old burst are ignored
  const basePack = useRef(0);
  const seq = useRef(0);
  const holdT = useRef<number | null>(null);
  const commitT = useRef<number | null>(null);
  const revealT = useRef<number | null>(null);
  const autoT = useRef<number | null>(null);
  const padRef = useRef<HTMLButtonElement>(null);
  const packRef = useRef<HTMLSpanElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  /** the breather: once a visit, a hold stops by itself when half the effort you came with is spent */
  const arrived = useRef(state.player.effort);
  const worked = useRef(0);
  const breathed = useRef(false);

  const y = yieldOf(state, catalog, good);
  const effortNow = state.player.effort;
  const cap = state.effort_cap || 40;
  const shownEffort = Math.max(0, effortNow - pending.current);
  const packQty = state.inventory[good] || 0;
  const packShown = landed != null && burstGood.current === good ? basePack.current + landed : packQty;
  const goodName = state.goods.find((g) => g.id === good)?.name || good;
  const burstName = state.goods.find((g) => g.id === burstGood.current)?.name || burstGood.current;
  const dry = y.weather < 1;
  // the truth before any effort is spent: the server's own sentence and its own numbers for a handful of swings
  const truth = yieldTruth(state, good);
  const lush = y.weather > 1;
  const sample = effortNow >= 10 ? 10 : effortNow >= 5 ? 5 : 1;
  const sampleNow = forEffort(state, catalog, good, sample);
  const sampleUsual = sample * y.skill;
  const lifted = !dry && !lush && endedSpells(state).some((e) => e.goods.includes(good) && state.world.day - e.ended_day <= 2);
  const weatherNote = truth?.note ?? (dry ? `The dry spell has ${goodName.toLowerCase()} coming in at ${Math.round(y.weather * 100)}% of the usual.` : lush ? `A good season: ${goodName.toLowerCase()} is coming in at ${Math.round(y.weather * 100)}% of the usual.` : null);

  // the book for this good, so the haul is valued at what the buyers would really pay
  useEffect(() => { wantLanes([good]); }, [good, wantLanes]);

  // when the haul is in, bring the whole plot above the fold: on a short
  // screen the docked pad would otherwise sit over what the haul is worth
  useEffect(() => {
    if (phase !== "done") return;
    const t = window.setTimeout(() => plotRef.current?.scrollIntoView({ block: "end", behavior: reducedMotion() ? "auto" : "smooth" }), 60);
    return () => window.clearTimeout(t);
  }, [phase]);

  const clearTimers = () => {
    for (const t of [holdT, commitT, revealT, autoT]) { if (t.current != null) { window.clearTimeout(t.current); window.clearInterval(t.current); t.current = null; } }
  };
  useEffect(() => clearTimers, []);

  /* ───── one beat of work ───── */
  const beat = useCallback((): boolean => {
    if (sending.current) return false;
    if (state.player.effort - pending.current <= 0) {
      sfx.play("deny"); haptic("error");
      return false;
    }
    if (pending.current === 0) {
      // a fresh burst: forget the last reveal
      burstGood.current = good;
      burstTok.current += 1;
      basePack.current = state.inventory[good] || 0;
      setBeats([]); setBumpers(0); setPhase("working"); setLanded(0); setBreath(false);
      if (revealT.current != null) { window.clearInterval(revealT.current); revealT.current = null; }
    }
    pending.current += 1;
    worked.current += 1;
    const n = pending.current;
    const sure = y.sure;
    setBeats((b) => [...b, { id: ++seq.current, guess: sure }]);
    setDrift((d) => d + 1);
    const rowEnd = n % ROW === 0;
    sfx.play("pop", { n: ((n - 1) % ROW) * 2 });
    if (rowEnd) sfx.play("tick", { n: 6 });
    haptic(rowEnd ? "press" : "tick");
    const stage = stageRef.current, pad = padRef.current;
    if (stage) { stage.classList.remove("is-swing"); void stage.offsetWidth; stage.classList.add("is-swing"); }
    if (pad) { pad.classList.remove("is-swing"); void pad.offsetWidth; pad.classList.add("is-swing"); }
    // the field answers: a puff where the swing landed, and the goods leave from there
    let from: { x: number; y: number } | Element | null = pad;
    if (stage) {
      const r = stage.getBoundingClientRect();
      const fx01 = 0.2 + 0.6 * Math.random();
      const groundY = Math.min(r.top + r.height * 0.7, (pad?.getBoundingClientRect().top ?? r.bottom) - 26);
      from = { x: r.left + r.width * fx01, y: Math.max(r.top + 60, groundY) };
      if (!reducedMotion()) {
        const puff = document.createElement("img");
        puff.src = "/assets/fx/puff.webp"; puff.alt = ""; puff.className = "a2-wk-puff";
        puff.style.left = `${from.x - r.left}px`; puff.style.top = `${from.y - r.top}px`;
        stage.appendChild(puff);
        window.setTimeout(() => puff.remove(), 520);
      }
    }
    const tok = burstTok.current;
    if (sure > 0 && packRef.current && from) {
      const sprites = Math.min(sure, 3);
      fx.fly({
        src: `/assets/goods/${good}.png`, from, to: packRef.current, n: sprites, size: 26, spread: 16, dur: 400, arc: 50, stagger: 45,
        onLand: (i) => {
          if (tok !== burstTok.current) return;
          setLanded((l) => (l == null ? l : l + (i < sprites - 1 ? 1 : sure - (sprites - 1))));
          const chip = packRef.current;
          if (chip) { chip.classList.remove("is-tick"); void chip.offsetWidth; chip.classList.add("is-tick"); }
        },
      });
      if (rowEnd) fx.burst({ at: from, n: 6, dist: 44, kind: "dot", colors: ["#F3D683", "#D9A93F", "#9DB57E"] });
    }
    return true;
  }, [state.player.effort, state.inventory, good, y.sure]);

  /* ───── send the burst, then play back what the server rolled ───── */
  const commit = useCallback(async () => {
    const n = pending.current;
    commitT.current = null;
    if (n <= 0 || sending.current) return;
    sending.current = true;
    setPhase("sending");
    const g = burstGood.current;
    const res = await ops.gather(g, n);
    pending.current = 0;
    sending.current = false;
    burstTok.current += 1;              // anything still in the air belongs to the old count
    setLanded(null);                    // the pack chip now reads what the server holds
    if (!res) { setBeats([]); setPhase("idle"); return; }
    wantLanes([g]);
    setPhase("reveal");
    let i = 0;
    const rolls = res.rolls.length === n ? res.rolls : Array.from({ length: n }, (_, k) => res.rolls[k] ?? 0);
    // which rolls were bumpers: the server says how many; the biggest rolls are the ones
    const order = rolls.map((v, k) => [v, k] as const).sort((a, b) => b[0] - a[0]);
    const isBump = new Set(order.slice(0, res.bumpers || 0).filter(([v]) => v > 0).map(([, k]) => k));
    let bumps = 0;
    const step = () => {
      const v = rolls[i];
      const bump = isBump.has(i);
      if (bump) {
        bumps += 1; setBumpers(bumps);
        sfx.play("star"); haptic("success");
        const chip = document.querySelector(`[data-beat="${i}"]`);
        if (chip) { fx.burst({ at: chip as Element, n: 10, dist: 56 }); }
      } else if (v > 0) sfx.play("tick", { n: 3 + Math.min(8, i) });
      const k = i;
      setBeats((b) => b.map((x, j) => (j === k ? { ...x, real: v, bump } : x)));
      i += 1;
      if (i >= n) {
        if (revealT.current != null) { window.clearInterval(revealT.current); revealT.current = null; }
        setPhase("done");
        if (res.gathered > 0) { sfx.play(bumps ? "chime" : "ching"); }
        const chip = packRef.current;
        if (chip) { chip.classList.remove("is-settle"); void chip.offsetWidth; chip.classList.add("is-settle"); fx.burst({ at: chip, n: 8, dist: 36 }); }
        if (bumps) { fx.floatText({ at: stageRef.current || { x: innerWidth / 2, y: innerHeight / 2 }, text: `${bumps} ${plural(bumps, "bumper")}!`, tone: "star", dy: -70 }); }
      }
    };
    if (reducedMotion()) { for (; i < n;) step(); return; }
    revealT.current = window.setInterval(step, n > 12 ? 55 : 95);
  }, [ops, wantLanes]);

  const scheduleCommit = useCallback(() => {
    if (sending.current) return;
    if (commitT.current != null) window.clearTimeout(commitT.current);
    commitT.current = window.setTimeout(commit, COMMIT_AFTER);
  }, [commit]);

  /* ───── the pad: hold or tap ───── */
  const stopHold = useCallback(() => {
    if (holdT.current != null) { window.clearTimeout(holdT.current); holdT.current = null; }
    setHeld(false);
    if (pending.current > 0) scheduleCommit();
  }, [scheduleCommit]);

  // the latest beat, so a running hold always swings with today's numbers
  const beatRef = useRef(beat);
  beatRef.current = beat;

  /** Half the effort you walked in with is spent: stop once, so the rest is a choice. */
  const timeToBreathe = () => {
    if (breathed.current || arrived.current < 8) return false;
    if (worked.current < Math.ceil(arrived.current / 2)) return false;
    if (state.player.effort - pending.current <= 0) return false;
    breathed.current = true;
    return true;
  };

  const down = () => {
    if (sending.current) return;
    if (auto) { stopAuto(); return; }
    if (commitT.current != null) { window.clearTimeout(commitT.current); commitT.current = null; }
    if (!beatRef.current()) return;
    setHeld(true);
    const again = () => {
      if (!beatRef.current()) { stopHold(); return; }
      if (timeToBreathe()) {
        setBreath(true);
        sfx.play("chime"); haptic("press");
        if (padRef.current) fx.floatText({ at: padRef.current, text: "Half your effort", tone: "note", dy: -84 });
        stopHold();
        return;
      }
      holdT.current = window.setTimeout(again, TEMPO);
    };
    holdT.current = window.setTimeout(again, TEMPO + 60);
  };

  const stopAuto = () => {
    if (autoT.current != null) { window.clearInterval(autoT.current); autoT.current = null; }
    setAuto(false);
    if (pending.current > 0) scheduleCommit();
  };
  const startAuto = () => {
    if (sending.current || effortNow - pending.current <= 0) { sfx.play("deny"); return; }
    if (commitT.current != null) { window.clearTimeout(commitT.current); commitT.current = null; }
    breathed.current = true;            // working it all is a choice already made
    setAuto(true);
    autoT.current = window.setInterval(() => {
      if (!beatRef.current()) { if (autoT.current != null) window.clearInterval(autoT.current); autoT.current = null; setAuto(false); scheduleCommit(); }
    }, AUTO_TEMPO);
  };

  // changing goods mid-burst sends what was worked first
  const choose = (id: string) => {
    if (id === good) return;
    if (pending.current > 0) { if (commitT.current != null) window.clearTimeout(commitT.current); void commit(); }
    if (auto) stopAuto();
    setGood(id); setDrift(0); sfx.play("whoosh");
    if (pending.current === 0 && phase !== "working") { setBeats([]); setPhase("idle"); }
  };

  const total = beats.reduce((s, b) => s + (b.real ?? b.guess), 0);
  const spent = beats.length;
  const busy = phase === "working" || phase === "sending" || phase === "reveal";
  const out = shownEffort <= 0 && !busy;
  const px = Math.min(1, (ZONE[good] ?? 0.5) + Math.min(drift, 16) * 0.006);

  // what the haul fetches: every buyer pays their own price, keenest first
  const book = lane(burstGood.current);
  const haulWalk = useMemo(() => (book && total > 0 ? walkSell(book, total) : null), [book, total]);
  // without the book, the one live number: what the Market pays now (null: nobody is buying, so no figure)
  const paysNow = market.pays(burstGood.current);
  // nobody standing on the buying side (an empty book, or no Market buyer): no figure at all
  const sellNow = haulWalk ? (haulWalk.filled > 0 ? haulWalk.total : null) : paysNow != null ? total * paysNow : null;
  const patient = haulWalk ? total * haulWalk.top : sellNow ?? 0;
  const stepsDown = haulWalk && haulWalk.steps.length > 1;
  const notAll = haulWalk != null && haulWalk.filled < total;

  const canSell = packQty > 0 && !busy;
  const showPad = !out;

  return (
    <div className="a2-wk-fields">
      <div className="a2-wk-picks" role="radiogroup" aria-label="What to gather">
        {goods.map((g) => {
          const gy = yieldOf(state, catalog, g.id);
          const gp = market.pays(g.id);
          return (
            <button key={g.id} type="button" role="radio" aria-checked={g.id === good}
                    className={cx("a2-wk-pick", g.id === good && "is-on", gy.specialty && "is-spec", gy.weather < 1 && "is-dry")} onClick={() => choose(g.id)}>
              {(gy.specialty || gy.weather !== 1) && <i className="a2-wk-pick__x3">x{dec1(gy.per)}</i>}
              {gy.weather !== 1 && <i className={cx("a2-wk-pick__wx", gy.weather < 1 ? "is-dry" : "is-lush")}>{Math.round(gy.weather * 100)}%</i>}
              <GoodIcon good={g.id} size={40} />
              <b>{g.name}</b>
              <span className="a2-wk-pick__per" title="At what the Market pays now">
                {gp != null ? <><Price value={Math.round(gy.per * gp)} /> an effort</> : "No buyer now"}
              </span>
            </button>
          );
        })}
      </div>

      <div className="a2-wk-plot" ref={plotRef}>
        <div ref={stageRef} className={cx("a2-wk-stage", held && "is-held", auto && "is-auto", phase === "reveal" && "is-reveal", dry && "is-dry")}
             data-good={good}>
          <div className="a2-wk-stage__art" style={{ backgroundPositionX: `${px * 100}%` }} />
          {dry && <div className="a2-wk-stage__cracks" />}
          <div className="a2-wk-stage__sky" />
          <div className="a2-wk-stage__top">
            <div className="a2-wk-effort" data-fx-target="effort-field" aria-label={`${shownEffort} of ${cap} effort`}>
              <img src="/assets/ui/effort_token.png" alt="" draggable={false} />
              <div className="a2-wk-effort__bar"><Meter value={shownEffort} max={cap} tone={shownEffort <= 5 ? "terra" : "gold"} /></div>
              <b><RollNumber value={shownEffort} duration={180} /></b><span>/ {cap}</span>
            </div>
            <span ref={packRef} className="a2-wk-pack" title="In your pack" aria-label={`${packShown} ${goodName.toLowerCase()} in your pack`}>
              <GoodIcon good={good} size={26} />
              <b><RollNumber value={packShown} duration={landed != null ? 110 : 500} /></b>
            </span>
          </div>

          <div className="a2-wk-stage__mid">
            <AnimatePresence mode="wait" initial={false}>
              {spent > 0 ? (
                <motion.div key="haul" className={cx("a2-wk-haul", phase === "done" && "is-done")} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                  <div className="a2-wk-haul__num">
                    <GoodIcon good={burstGood.current} size={phase === "done" ? 30 : 40} />
                    <span className="a2-hero">+{total}</span>
                    <span className="a2-wk-haul__what">
                      {burstName.toLowerCase()}
                      {bumpers > 0 && <em className="a2-wk-haul__bump">{bumpers} {plural(bumpers, "bumper")}!</em>}
                    </span>
                    {phase === "done" && haulWalk && stepsDown && <Stair walk={haulWalk} />}
                  </div>
                  {phase !== "done" && (
                    <div className="a2-wk-chips" aria-hidden>
                      {beats.map((b, i) => (
                        <span key={b.id} data-beat={i}
                              className={cx("a2-wk-chip", b.real == null ? "is-guess" : "is-real", b.bump && "is-bump",
                                            b.real != null && !b.bump && b.real > b.guess && "is-luck", b.real === 0 && "is-dry")}>
                          {b.real ?? (b.guess > 0 ? b.guess : "?")}
                        </span>
                      ))}
                    </div>
                  )}
                  {phase !== "done" && total > 0 && sellNow != null && (
                    <div className="a2-wk-haul__worth">about <Price value={Math.round(sellNow)} /> if you sold it all now</div>
                  )}
                  {phase !== "done" && total === 0 && (
                    <div className="a2-wk-haul__worth">Dry ground. Each swing might turn up one, or nothing.</div>
                  )}
                  {phase === "done" && total > 0 && sellNow == null && (
                    <div className="a2-wk-haul__worth">No buyer for it stands in the Market right now. It keeps in your pack.</div>
                  )}
                  {phase === "done" && total > 0 && sellNow != null && (
                    <div className="a2-wk-value">
                      {haulWalk && stepsDown && (
                        <p className="a2-wk-value__who">
                          {haulWalk.names.length >= 2
                            ? <>{haulWalk.names[0].name} pays {haulWalk.names[0].price}, {haulWalk.names[1].name} {haulWalk.names[1].price}{haulWalk.steps.length > 2 && `, then down to ${haulWalk.last}`}.</>
                            : <>The buyers pay {haulWalk.top}, then less, down to {haulWalk.last}.</>}
                        </p>
                      )}
                      {stepsDown ? (
                        <div className="a2-wk-value__two">
                          <span><i>All of it now</i><b>about <Price value={Math.round(sellNow)} /></b></span>
                          <span className="is-best"><i>A little each day</i><b>up to <Price value={Math.round(patient)} /></b></span>
                        </div>
                      ) : (
                        <p className="a2-wk-value__sum">
                          {notAll
                            ? <>Today's buyers want only {haulWalk!.filled} of them, for <Price value={Math.round(sellNow)} />.</>
                            : <>Worth about <Price value={Math.round(sellNow)} /> to today's buyers.</>}
                        </p>
                      )}
                    </div>
                  )}
                  {phase === "done" && total === 0 && (
                    <div className="a2-wk-haul__worth">Nothing this time. The dry ground gave none of it up.</div>
                  )}
                </motion.div>
              ) : (
                <motion.div key="hint" className={cx("a2-wk-hint", !out && (dry || lush || lifted) && "has-sky")} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <b>{out ? "Out of effort for now" : `Work the ${goodName.toLowerCase()}`}</b>
                  {(out || !(dry || lush)) && <span className="a2-wk-hint__line">{out ? (packQty > 0 ? `${packQty.toLocaleString()} ${goodName.toLowerCase()} in the pack, ready to sell or to craft.` : "The field will be here at dawn.") : yieldLine(y)}</span>}
                  {!out && (dry || lush) && (
                    <span className="a2-wk-hint__pip a2-wk-hint__sky">
                      <Art src={dry ? "/assets/pip/pip_concerned.png" : "/assets/pip/pip_wink.png"} />
                      <span>
                        {weatherNote}
                        <b>{sample === 1 ? "One effort" : `${sample} effort`} brings about {sampleNow.typical} {goodName.toLowerCase()}, not the usual {sampleUsual}.</b>
                      </span>
                    </span>
                  )}
                  {!out && lifted && (
                    <span className="a2-wk-hint__pip a2-wk-hint__sky is-lifted">
                      <Art src="/assets/pip/pip_wink.png" />
                      <span>The dry spell has lifted. <b>{goodName} comes in at full measure again: {sample === 1 ? "one effort" : `${sample} effort`} brings about {sampleNow.typical}.</b></span>
                    </span>
                  )}
                  {!out && !dry && !lush && !lifted && <span className="a2-wk-hint__more">Now and then a swing is a bumper and counts double.</span>}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* the dock: always above the fold, with the next step under the thumb */}
        <div className={cx("a2-wk-dock", !showPad && "is-out")}>
          {showPad ? (
            <>
              <div className="a2-wk-dock__side">
                {canSell && <Btn size="sm" variant="forest" className="a2-wk-dock__btn" onClick={() => goMarket(good, "sell")}>Sell some</Btn>}
              </div>
              <button ref={padRef} type="button" aria-label={`Hold to work the ${goodName.toLowerCase()}`}
                      className={cx("a2-wk-pad", held && "is-down", phase === "sending" && "is-busy")}
                      onPointerDown={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); down(); }}
                      onPointerUp={stopHold} onPointerCancel={stopHold} onLostPointerCapture={stopHold}
                      onContextMenu={(e) => e.preventDefault()}
                      onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); down(); } }}
                      onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") stopHold(); }}>
                <span className="a2-wk-pad__ring" />
                <span className="a2-wk-pad__face">
                  <GoodIcon good={good} size={40} />
                  <span className="a2-wk-pad__label">{auto ? "Tap to stop" : held ? "Working" : breath ? "Hold again" : "Hold to work"}</span>
                </span>
              </button>
              <div className="a2-wk-dock__side">
                {phase === "done" && total > 0
                  ? <Btn size="sm" variant="paper" className="a2-wk-dock__btn" onClick={() => onTab("bench", burstGood.current)}>Craft with it</Btn>
                  : !auto && shownEffort > 1 && !held && phase !== "sending" && phase !== "reveal"
                    ? <Btn size="sm" variant="paper" className="a2-wk-dock__btn a2-wk-all" onClick={startAuto}>Work it all</Btn>
                    : null}
              </div>
            </>
          ) : (
            <>
              {packQty > 0 && (
                <div className="a2-wk-dock__next">
                  <Btn variant="gold" shine className="a2-wk-dock__btn" onClick={() => goMarket(good, "sell")}>Sell some</Btn>
                  <Btn variant="paper" className="a2-wk-dock__btn" onClick={() => onTab("bench", good)}>Craft with it</Btn>
                </div>
              )}
              <div className="a2-wk-dock__spent">
                <Art src="/assets/pip/pip_concerned.png" />
                <span>That is all your effort. A loaf or a fish gives 5 more, and dawn brings {state.effort_per_day}.</span>
                <Btn size="sm" variant={packQty > 0 ? "paper" : "gold"} onClick={() => onTab("kitchen")}>Kitchen</Btn>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
