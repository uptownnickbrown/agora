/* The angler: ONE state machine for the whole cast, so the v1 softlock cannot
   come back.

     idle -> charging -> casting -> waiting -> strike -> reel -> result -> idle
                                       |\_ away ________________/   (it swam off)
                                       \__ reel (a snag) _______/   (junk on the hook)
                                   any phase can be left by dismiss()

   Rules that make it safe:
   - Every transition goes through `to()`, which cancels every timer first.
     Nothing scheduled in one phase can fire in another.
   - Every phase that waits has a watchdog that moves it on.
   - The strike and the reel are theatre. The server decided the catch before
     the response arrived; timing changes the show, never the haul.
   - STRIKE ALWAYS MEANS A FISH. A cast that lands nothing never asks for a
     strike: the shadow nibbles and swims off ("away"), or the line snags on
     something that is not a fish and is hauled up, or (a bare harbour) nothing
     stirs at all.
   - `pressStart` is honoured from idle AND result, so recasting right away
     always works (the open card is kept as it stands: fish are kept by default).
   - A stale response (the player left, a newer cast began) is dropped by token. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { haptic, reducedMotion, sfx } from "../../../juice";
import { errorLine } from "./api";
import type { CastResult, DocksApi, Water } from "./types";
import { pick, STRIKE_LINES } from "./words";

export type Phase = "idle" | "charging" | "casting" | "waiting" | "strike" | "away" | "reel" | "result";
export type Grade = "clean" | "ok" | "late" | "snag";
/** what a cast that lands nothing looks like (decided by the screen, see extras.planMiss) */
export type MissKind = "junk" | "away" | "empty";

export const CAST_MS = 720;
const SWEET: [number, number] = [0.58, 0.84];
const CHARGE_MS = 1150;
/** how long the strike prompt stays up after the window closes before the line takes itself */
const STRIKE_GRACE = 900;
/** how long after the line comes in before the button will cast again */
const RESULT_GUARD = 1200;
const REEL_MS = { light: 950, firm: 1350, heavy: 1900 } as const;

export const sweetSpot = SWEET;

export interface Angler {
  phase: Phase;
  water: Water;
  cast: CastResult | null;
  /** set when the cast landed no fish */
  miss: MissKind | null;
  /** nibbles shown so far */
  nibbles: number;
  grade: Grade | null;
  caption: string;
  /** a counter that bumps whenever the bobber should jiggle (an early tap) */
  jig: number;
  /** a counter that bumps on every new cast (stage animations key off it) */
  castKey: number;
  power: number;
  clean: boolean;
  /** 0..1, written every frame while reeling; read by the stage and the pad */
  progress: React.MutableRefObject<number>;
  /** 0..1, written by the pad while the cast is held */
  charge: React.MutableRefObject<number>;
  setWater: (w: Water) => void;
  pressStart: () => boolean;
  pressEnd: (power: number) => void;
  /** a press while charging was cancelled (pointer left, window lost focus) */
  cancel: () => void;
  /** tap while waiting or striking */
  tap: () => void;
  /** hold the reel */
  hold: (on: boolean) => void;
  /** close the result and go back to idle */
  dismiss: () => void;
  /** Lab: jump to a phase with a ready cast */
  seed: (phase: Phase, cast: CastResult | null, miss?: MissKind | null) => void;
}

export function useAngler(opts: {
  api: () => DocksApi;
  /** can the player cast right now? returns a plain reason when not */
  canCast: () => string | null;
  /** after a cast response lands (effort has been spent). For a cast that landed nothing, says how it plays. */
  onCast: (c: CastResult) => MissKind | null | void;
  onResult: (c: CastResult) => void;
}): Angler {
  const [phase, setPhase] = useState<Phase>("idle");
  const [water, setWaterState] = useState<Water>("shallows");
  const [cast, setCast] = useState<CastResult | null>(null);
  const [miss, setMiss] = useState<MissKind | null>(null);
  const [nibbles, setNibbles] = useState(0);
  const [grade, setGrade] = useState<Grade | null>(null);
  const [caption, setCaption] = useState("");
  const [jig, setJig] = useState(0);
  const [castKey, setCastKey] = useState(0);
  const [power, setPower] = useState(0);
  const progress = useRef(0);
  const charge = useRef(0);

  const live = useRef({ phase: "idle" as Phase, water: "shallows" as Water, cast: null as CastResult | null, holding: false, alive: true, epoch: 0, strikeAt: 0, resultAt: 0, grade: null as Grade | null, miss: null as MissKind | null });
  const timers = useRef(new Set<number>());
  const raf = useRef(0);
  const o = useRef(opts);
  o.current = opts;

  const clear = useCallback(() => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current.clear();
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
  }, []);

  const after = useCallback((ms: number, fn: () => void) => {
    const epoch = live.current.epoch;
    const id = window.setTimeout(() => {
      timers.current.delete(id);
      if (!live.current.alive || live.current.epoch !== epoch) return;
      fn();
    }, ms);
    timers.current.add(id);
  }, []);

  const to = useCallback((next: Phase) => {
    clear();
    live.current.epoch += 1;
    live.current.phase = next;
    live.current.holding = false;
    setPhase(next);
  }, [clear]);

  useEffect(() => {
    live.current.alive = true;
    return () => { live.current.alive = false; clear(); };
  }, [clear]);

  /* ───────── result ───────── */
  const toResult = useCallback(() => {
    const c = live.current.cast;
    to("result");
    live.current.resultAt = performance.now();
    if (!c) return;
    setCaption("");
    if (c.qty > 0) {
      sfx.play("plop");
      haptic(c.trophy ? "heavy" : "press");
    } else if (live.current.miss === "junk") {
      sfx.play("plop");
      haptic("press");
    } else {
      sfx.play("sad");
    }
    o.current.onResult(c);
  }, [to]);

  /* ───────── reel ───────── */
  const startReel = useCallback((g: Grade) => {
    const c = live.current.cast;
    if (!c) { to("idle"); return; }
    live.current.grade = g;
    setGrade(g);
    to("reel");
    progress.current = 0;
    setCaption(g === "snag" ? "Something is snagged. Haul it up." : g === "clean" ? pick(STRIKE_LINES.clean, c.casts_today) : g === "ok" ? pick(STRIKE_LINES.ok, c.casts_today) : pick(STRIKE_LINES.late, c.casts_today));
    sfx.play(g === "clean" ? "star" : g === "snag" ? "thud" : "pop");
    haptic(g === "late" ? "tap" : "heavy");
    const total = (g === "snag" ? REEL_MS.firm : REEL_MS[c.bite]) * (reducedMotion() ? 0.5 : 1);
    let last = performance.now();
    const t0 = last;
    const tick = (now: number) => {
      if (!live.current.alive || live.current.phase !== "reel") return;
      const dt = now - last;
      last = now;
      // Held: full speed. Not held: a slow crawl, so nobody is ever stuck on the line.
      progress.current = Math.min(1, progress.current + dt / total * (live.current.holding ? 1 : 0.4));
      if (progress.current >= 1 || now - t0 > 7000) { progress.current = 1; toResult(); return; }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    // Whatever happens to the frame loop, the line comes in.
    after(8000, toResult);
  }, [after, to, toResult]);

  /* ───────── the bite ───────── */
  const strike = useCallback(() => {
    const c = live.current.cast;
    if (!c) { to("idle"); return; }
    to("strike");
    live.current.strikeAt = performance.now();
    setCaption("Strike!");
    sfx.play("pop");
    haptic(c.bite === "heavy" ? "heavy" : "press");
    // Window closes, then the line takes itself in. Slow hands still land what was decided.
    after(c.strike_ms + STRIKE_GRACE, () => startReel("late"));
  }, [after, startReel, to]);

  /* ───────── it swam off ───────── */
  const swimOff = useCallback(() => {
    to("away");
    setCaption("It thought better of it.");
    sfx.play("whoosh");
    haptic("tap");
    after(reducedMotion() ? 500 : 1150, toResult);
  }, [after, to, toResult]);

  /* ───────── the wait ───────── */
  const beginWait = useCallback((c: CastResult) => {
    to("waiting");
    setNibbles(0);
    setGrade(null);
    setCaption("Wait for it...");
    const fast = reducedMotion() ? 0.7 : 1;
    const bite = Math.max(500, c.bite_ms * fast);
    const kind = c.qty > 0 ? null : live.current.miss ?? "away";
    if (kind === "empty") {
      // A bare harbour: nothing even looks at the bait.
      after(bite * 0.7, () => setCaption("Nothing stirs."));
      after(bite + 500, toResult);
      return;
    }
    if (kind === "junk") {
      // No fish, no nibble: the line just goes heavy.
      after(bite * 0.8, () => startReel("snag"));
      return;
    }
    // A fish that will swim off still comes for a look first.
    const nibbles = kind === "away" ? Math.max(1, c.nibbles) : c.nibbles;
    for (let i = 0; i < nibbles; i++) {
      const at = bite * (i + 1) / (nibbles + 1);
      after(at, () => {
        setNibbles((n) => n + 1);
        sfx.play("tick");
        haptic("tick");
        setCaption(i === 0 ? "A nibble..." : "Another...");
      });
    }
    after(bite, kind === "away" ? swimOff : strike);
  }, [after, startReel, strike, swimOff, to, toResult]);

  /* ───────── casting ───────── */
  const doCast = useCallback(async (p: number, clean: boolean) => {
    const w = live.current.water;
    to("casting");
    setPower(p);
    setNibbles(0);
    setGrade(null);
    live.current.cast = null;
    live.current.miss = null;
    setCast(null);
    setMiss(null);
    setCastKey((k) => k + 1);
    setCaption(clean ? "A clean cast." : "");
    sfx.play("whoosh");
    haptic("press");
    const epoch = live.current.epoch;
    // If the server never answers at all, reel the empty line back in. Set
    // BEFORE the await so it belongs to this phase and dies with it.
    after(15000, () => { to("idle"); setCaption("The line went slack. Try again."); });
    const flight = new Promise<void>((r) => window.setTimeout(r, reducedMotion() ? 120 : CAST_MS));
    try {
      const [c] = await Promise.all([o.current.api().cast(w), flight]);
      if (!live.current.alive || live.current.epoch !== epoch) return;
      live.current.cast = c;
      setCast(c);
      sfx.play("plop");
      const kind = o.current.onCast(c) ?? null;
      live.current.miss = c.qty > 0 ? null : kind ?? "away";
      setMiss(live.current.miss);
      beginWait(c);
    } catch (e) {
      if (!live.current.alive || live.current.epoch !== epoch) return;
      to("idle");
      sfx.play("deny");
      haptic("error");
      setCaption(errorLine(e, "The line tangled. Try that again."));
    }
  }, [after, beginWait, to]);

  /* ───────── the pad ───────── */
  const pressStart = useCallback((): boolean => {
    const ph = live.current.phase;
    if (ph !== "idle" && ph !== "result") return false;
    // A thumb still drumming on the reel must not throw the catch away unseen:
    // the card gets its moment before the button casts again.
    if (ph === "result" && performance.now() - live.current.resultAt < RESULT_GUARD) return false;
    const why = o.current.canCast();
    if (why) { setCaption(why); sfx.play("deny"); haptic("error"); return false; }
    to("charging");
    setCaption("Hold... let go in the green.");
    sfx.play("press");
    haptic("press");
    // A hold left forever (finger slid off, focus lost) lets go by itself.
    after(CHARGE_MS * 4, () => { to("idle"); setCaption(""); });
    return true;
  }, [after, to]);

  const pressEnd = useCallback((p: number) => {
    if (live.current.phase !== "charging") return;
    const clean = p >= SWEET[0] && p <= SWEET[1];
    void doCast(Math.max(0.12, Math.min(1, p)), clean);
  }, [doCast]);

  const cancel = useCallback(() => {
    if (live.current.phase === "charging") { to("idle"); setCaption(""); }
  }, [to]);

  const tap = useCallback(() => {
    const ph = live.current.phase;
    if (ph === "waiting") {
      setJig((j) => j + 1);
      setCaption("Not yet. Patience...");
      sfx.play("tick");
    } else if (ph === "strike") {
      const dt = performance.now() - live.current.strikeAt;
      const w = live.current.cast?.strike_ms ?? 750;
      startReel(dt < w * 0.55 ? "clean" : dt < w ? "ok" : "late");
    }
  }, [startReel]);

  const hold = useCallback((on: boolean) => { live.current.holding = on; }, []);

  const dismiss = useCallback(() => {
    to("idle");
    setCaption("");
  }, [to]);

  const setWater = useCallback((w: Water) => {
    live.current.water = w;
    setWaterState(w);
  }, []);

  const seed = useCallback((ph: Phase, c: CastResult | null, kind: MissKind | null = null) => {
    live.current.cast = c;
    live.current.miss = c && c.qty === 0 ? kind ?? "away" : null;
    setMiss(live.current.miss);
    setCast(c);
    setCastKey((k) => k + 1);
    if (c) { live.current.water = c.water; setWaterState(c.water); }
    if (ph === "waiting" && c) beginWait(c);
    else if (ph === "strike" && c) { setNibbles(c.nibbles); strike(); }
    else if (ph === "away" && c) { setNibbles(1); swimOff(); }
    else if (ph === "reel" && c) { setNibbles(c.nibbles); live.current.cast = c; startReel(c.qty > 0 ? "ok" : "snag"); }
    else if (ph === "result") { to("result"); }
    else to(ph);
  }, [beginWait, startReel, strike, swimOff, to]);

  const clean = power >= SWEET[0] && power <= SWEET[1];
  return useMemo<Angler>(() => ({
    phase, water, cast, miss, nibbles, grade, caption, jig, castKey, power, clean, progress, charge,
    setWater, pressStart, pressEnd, cancel, tap, hold, dismiss, seed,
  }), [phase, water, cast, miss, nibbles, grade, caption, jig, castKey, power, clean, setWater, pressStart, pressEnd, cancel, tap, hold, dismiss, seed]);
}
