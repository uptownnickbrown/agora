/* The stage: docks_water.webp as a world you can fish in. Everything that
   lives in the water is drawn in the painting's own 1600x900 coordinates, so
   it stays put whatever shape the screen is (the world is sized like
   `object-fit: cover`, see .a2-dk__world).

   Drawn here: the rod, the line, the bobber, the ripples, fish shadows (their
   number follows the real stock), the one shadow that has found your bait, the
   splash, the fish that leaps when you land it, and the weather of a thin
   harbour (the painting greys out as the stock falls). The caption and the
   buttons are HTML on top, in Docks.tsx. */
import React, { useEffect, useMemo, useRef } from "react";
import { reducedMotion } from "../../../juice";
import { Angler, CAST_MS } from "./angler";
import type { Band, Water } from "./types";

const W = 1600, H = 900;
export const TIP = { x: 0.285, y: 0.47 };
const BASE = { x: 0.125, y: 0.82 };
const SPOT: Record<Water, { x: number; y: number }> = { shallows: { x: 0.5, y: 0.675 }, deep: { x: 0.59, y: 0.57 } };

/** where the bobber comes down: the water's spot, nudged by how well you let go */
export function landing(water: Water, power: number) {
  const s = SPOT[water];
  const d = (power - 0.72);
  return { x: s.x + d * 0.045, y: s.y - d * 0.05 };
}

/** where the bobber ends up when the line is all the way in (the fish leaps from here) */
function reelEnd(land: { x: number; y: number }, tip: { x: number; y: number }) {
  return { x: land.x + (tip.x + 40 - land.x) * 0.86, y: land.y + (tip.y + 90 - land.y) * 0.86 };
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const ease = (t: number) => 1 - Math.pow(1 - t, 3);
const px = (p: { x: number; y: number }) => ({ x: p.x * W, y: p.y * H });

function rngOf(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The shadows are the same every visit: seeded by their slot, not by chance. */
function shadowSlots() {
  const r = rngOf(2024);
  return Array.from({ length: 12 }, (_, i) => {
    const deep = i % 3 === 1;
    const x = deep ? 0.55 + r() * 0.2 : 0.32 + r() * 0.3;
    const y = deep ? 0.5 + r() * 0.1 : 0.66 + r() * 0.22;
    const s = (deep ? 1.35 : 0.8) + r() * 0.5;
    return {
      i, deep, x: x * W, y: y * H, s,
      dx: (0.4 + r() * 0.6) * 240, dy: (r() - 0.5) * 36, dur: 11 + r() * 9, delay: -r() * 14, op: deep ? 0.26 : 0.32,
    };
  });
}
const SLOTS = shadowSlots();

/** The slots that stay when the harbour thins: spread through both waters, so the deep empties as well as the shallows. */
function visibleSlots(n: number) {
  const order = [0, 4, 8, 2, 6, 10, 1, 5, 9, 3, 7, 11];
  const keep = new Set(order.slice(0, n));
  return SLOTS.filter((s) => keep.has(s.i));
}

const FISH_PATH = "M-30,0 C-18,-12 8,-13 20,-3 L36,-13 L31,0 L36,13 L20,3 C8,13 -18,12 -30,0 Z";

/** Where classmates' floats sit on the water (fractions of the painting): clear of the aim spots, the rod line and the pier,
    the first two inside what a phone shows. */
const MATE_SLOTS = [{ x: 0.425, y: 0.5 }, { x: 0.585, y: 0.715 }, { x: 0.7, y: 0.5 }];
/** a phone shows only the middle of the painting: two floats, nearer in */
const MATE_SLOTS_NARROW = [{ x: 0.425, y: 0.5 }, { x: 0.395, y: 0.635 }, null];
export interface MateFloat { id: string; name: string; portrait: string | null; line: string; /** a housemate in the Wars: the house colour */ tint?: string }

/** Classmates who are out on the water today: a float each, with a name. Decoration; the board lists them properly. */
function Mates({ rows }: { rows: MateFloat[] }) {
  return (
    <div className="a2-dk__mates" aria-hidden>
      {rows.slice(0, MATE_SLOTS.length).map((m, i) => (
        <div key={m.id} className={`a2-dk__mate${m.tint ? " is-mate" : ""}`} style={{ "--x": `${MATE_SLOTS[i].x * 100}%`, "--y": `${MATE_SLOTS[i].y * 100}%`, "--xn": `${(MATE_SLOTS_NARROW[i] ?? MATE_SLOTS[i]).x * 100}%`, "--yn": `${(MATE_SLOTS_NARROW[i] ?? MATE_SLOTS[i]).y * 100}%`, "--i": i, "--house": m.tint } as React.CSSProperties}
             data-wide-only={MATE_SLOTS_NARROW[i] ? undefined : ""}>
          <span className="a2-dk__matetag">
            {m.portrait && <img src={m.portrait} alt="" draggable={false} />}
            <b>{m.name}</b><small>{m.line}</small>
          </span>
          <img className="a2-dk__matebob" src="/assets/fx/bobber.webp" alt="" draggable={false} />
        </div>
      ))}
    </div>
  );
}

export function Stage({ a, harbour, band, leap, flourish, back, onTap, mates, children }: {
  a: Angler;
  harbour: { shadows: number };
  band: Band;
  /** picture (a full url) of what comes out of the water when the line is in: the biggest fish, or the junk */
  leap: string | null;
  /** a clean strike earns the bigger splash */
  flourish?: boolean;
  /** a fish that was just let go: it drops back in, splashes and swims off. `key` replays it. */
  back?: { key: number; art: string } | null;
  onTap: () => void;
  /** classmates fishing today */
  mates?: MateFloat[];
  children?: React.ReactNode;
}) {
  const rodRef = useRef<SVGPathElement>(null);
  const gripRef = useRef<SVGPathElement>(null);
  const reelRef = useRef<SVGGElement>(null);
  const lineRef = useRef<SVGPathElement>(null);
  const bobRef = useRef<SVGGElement>(null);
  const aimRef = useRef<SVGGElement>(null);
  const live = useRef({ phase: a.phase, castKey: a.castKey, nibbles: a.nibbles, jig: a.jig, water: a.water, power: a.power, bite: a.cast?.bite ?? "firm", since: performance.now(), nibbleAt: -1e9, jigAt: -1e9 });
  const L = live.current;
  const still = reducedMotion();

  // The draw loop reads this; React state only changes it a few times per cast.
  useEffect(() => {
    const now = performance.now();
    if (L.phase !== a.phase || L.castKey !== a.castKey) L.since = now;
    L.phase = a.phase; L.castKey = a.castKey; L.water = a.water; L.power = a.power; L.bite = a.cast?.bite ?? "firm";
    if (a.nibbles !== L.nibbles) { L.nibbleAt = now; L.nibbles = a.nibbles; }
    if (a.jig !== L.jig) { L.jigAt = now; L.jig = a.jig; }
  }, [a.phase, a.castKey, a.nibbles, a.jig, a.water, a.power, a.cast]);

  useEffect(() => {
    let raf = 0;
    const draw = (now: number) => {
      const t = now - L.since;
      const tip0 = px(TIP), base = px(BASE);
      let tip = { ...tip0 };
      const charge = L.phase === "charging" ? a.charge.current : 0;
      let bob: { x: number; y: number; vis: boolean; scale: number } = { x: 0, y: 0, vis: false, scale: 1 };
      let slack = 0, taut = false, shake = 0;
      const land = px(landing(L.water, L.power));
      if (L.phase === "charging") { tip = { x: tip0.x - 46 * charge, y: tip0.y - 26 * charge + 10 * charge * charge }; }
      if (L.phase === "casting") {
        const u = clamp(t / (still ? 120 : CAST_MS), 0, 1);
        const e = ease(u);
        const arc = 0.26 * Math.hypot(land.x - tip0.x, land.y - tip0.y);
        bob = { x: tip0.x + (land.x - tip0.x) * e, y: tip0.y + (land.y - tip0.y) * e - Math.sin(Math.PI * u) * arc, vis: true, scale: 1 };
        tip = { x: tip0.x + 30 * (1 - u) * Math.sin(u * Math.PI), y: tip0.y + 14 * Math.sin(u * Math.PI) };
        slack = 40 * (1 - u) + 16;
      } else if (L.phase === "waiting" || L.phase === "strike" || L.phase === "away") {
        let dy = Math.sin(now / 520) * 3.5;
        let dx = Math.sin(now / 910) * 2;
        const nibble = clamp(1 - (now - L.nibbleAt) / 420, 0, 1);
        dy += nibble * 9 * Math.sin((now - L.nibbleAt) / 22);
        const jig = clamp(1 - (now - L.jigAt) / 360, 0, 1);
        dx += jig * 7 * Math.sin((now - L.jigAt) / 30);
        let sink = 0;
        if (L.phase === "strike") sink = (L.bite === "heavy" ? 36 : L.bite === "firm" ? 26 : 14) * ease(clamp(t / 140, 0, 1));
        bob = { x: land.x + dx, y: land.y + dy + sink, vis: true, scale: 1 - (sink > 0 ? 0.08 : 0) };
        slack = L.phase === "strike" ? 0 : 14 + Math.sin(now / 700) * 4;
        taut = L.phase === "strike";
        if (taut) shake = L.bite === "heavy" ? 3 : 1.5;
      } else if (L.phase === "reel") {
        const p = a.progress.current;
        const e = ease(p);
        const end = reelEnd(land, tip0);
        bob = { x: land.x + (end.x - land.x) * e, y: land.y + (end.y - land.y) * e + Math.sin(now / 55) * 3, vis: true, scale: 1 };
        taut = true;
        shake = (L.bite === "heavy" ? 3.4 : 2) * (0.6 + 0.4 * Math.sin(now / 40));
        tip = { x: tip0.x + 8 * Math.sin(now / 60) * (L.bite === "heavy" ? 1 : 0.4), y: tip0.y + (L.bite === "heavy" ? 20 : 10) * (0.5 + 0.5 * Math.sin(now / 90)) };
      }
      if (rodRef.current) {
        const mx = (base.x + tip.x) / 2 - 18, my = (base.y + tip.y) / 2 - 30 + (L.phase === "reel" ? 14 : 0);
        rodRef.current.setAttribute("d", `M${base.x},${base.y} Q${mx},${my} ${tip.x},${tip.y}`);
        // the grip and the reel ride the same curve
        const at = (u: number) => ({ x: (1 - u) * (1 - u) * base.x + 2 * (1 - u) * u * mx + u * u * tip.x, y: (1 - u) * (1 - u) * base.y + 2 * (1 - u) * u * my + u * u * tip.y });
        const g0 = at(0), g1 = at(0.2), r = at(0.26);
        gripRef.current?.setAttribute("d", `M${g0.x},${g0.y} L${g1.x},${g1.y}`);
        reelRef.current?.setAttribute("transform", `translate(${r.x} ${r.y + 12})`);
      }
      if (lineRef.current) {
        if (bob.vis) {
          const mx = (tip.x + bob.x) / 2, my = (tip.y + bob.y) / 2 + (taut ? shake * Math.sin(now / 30) : slack);
          lineRef.current.setAttribute("d", `M${tip.x},${tip.y} Q${mx},${my} ${bob.x},${bob.y - 8}`);
          lineRef.current.style.opacity = "1";
        } else lineRef.current.style.opacity = "0";
      }
      if (bobRef.current) {
        bobRef.current.setAttribute("transform", `translate(${bob.x} ${bob.y}) scale(${bob.scale})`);
        bobRef.current.style.opacity = bob.vis ? "1" : "0";
      }
      if (aimRef.current) {
        const aim = px(SPOT[L.water]);
        aimRef.current.setAttribute("transform", `translate(${aim.x} ${aim.y})`);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shadows = useMemo(() => visibleSlots(harbour.shadows), [harbour.shadows]);
  const land = px(landing(a.water, a.power));
  const end = reelEnd(land, px(TIP));
  const casting = a.phase === "casting" || a.phase === "waiting" || a.phase === "strike" || a.phase === "away" || a.phase === "reel";
  const aiming = a.phase === "idle" || a.phase === "charging" || a.phase === "result";
  const hit = !!a.cast && a.cast.qty > 0;
  const heroSize = a.cast ? (a.cast.qty === 0 ? 0.7 : a.cast.bite === "heavy" ? 1.6 : a.cast.bite === "firm" ? 1.15 : 0.9) : 1;

  return (
    <div className={`a2-dk__stage is-${band}`} onPointerDown={(e) => { if ((e.target as HTMLElement).closest("button,a,[data-nostage]")) return; onTap(); }}>
      <div className="a2-dk__world">
        <img className="a2-dk__paint" src="/assets/scenes/docks_water.webp" alt="" draggable={false} />
        <div className="a2-dk__mood" aria-hidden />
        {mates && mates.length > 0 && <Mates rows={mates} />}
        <svg className="a2-dk__svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
          {/* what the harbour is carrying: weed when it is thin, a lone boot when it is bare */}
          {(band === "scarce" || band === "bare") && (
            <g className="a2-dk__flot">
              <path className="a2-dk__weed" d="M0,0 c14,-10 30,8 48,-2 c14,-8 22,6 38,-1" transform="translate(610 585)" />
              <path className="a2-dk__weed" d="M0,0 c10,8 26,-6 40,4 c12,8 26,-4 34,2" transform="translate(930 520)" />
              <path className="a2-dk__weed" d="M0,0 c12,-8 24,6 42,-2" transform="translate(760 650)" />
            </g>
          )}
          {band === "bare" && (
            <g className="a2-dk__boot" transform="translate(690 590)">
              <path d="M0,0 h52 q10,0 10,10 v8 h-70 v-42 q0,-8 8,-8 h8 q4,0 4,8 z" />
              <path d="M-8,18 h70" className="sole" />
            </g>
          )}
          {/* the school: as many shadows as the harbour deserves */}
          <g className="a2-dk__school">
            {shadows.map((s) => (
              <g key={s.i} transform={`translate(${s.x} ${s.y})`}>
                <g className="a2-dk__swim" style={{ "--dx": `${s.dx}px`, "--dy": `${s.dy}px`, "--d": `${s.dur}s`, animationDelay: `${s.delay}s` } as React.CSSProperties}>
                  <g className="a2-dk__face" style={{ "--d2": `${s.dur * 2}s`, animationDelay: `${s.delay}s` } as React.CSSProperties}>
                    <path d={FISH_PATH} transform={`scale(${s.s})`} fill="#1d4c52" opacity={s.op} />
                  </g>
                </g>
              </g>
            ))}
          </g>
          {/* where the bait will go */}
          {aiming && (
            <g ref={aimRef} className="a2-dk__aim">
              <ellipse rx="46" ry="15" /><ellipse rx="22" ry="7" />
            </g>
          )}
          {/* splash rings: one set per cast, keyed so they replay */}
          {casting && a.phase !== "casting" && (
            <g key={`ring-${a.castKey}`} transform={`translate(${land.x} ${land.y + 6})`} className="a2-dk__rings">
              <ellipse className="r1" rx="30" ry="9" /><ellipse className="r2" rx="30" ry="9" /><ellipse className="r3" rx="30" ry="9" />
            </g>
          )}
          {a.phase === "waiting" && a.cast && (hit || a.miss === "away") && (
            <g transform={`translate(${land.x} ${land.y + 14})`}>
              <g className={`a2-dk__hero n${Math.min(2, a.nibbles)}${hit ? "" : " is-miss"}`} style={{ "--s": heroSize } as React.CSSProperties}>
                <g className="a2-dk__orbit"><g transform="translate(70 0)"><path d={FISH_PATH} fill="#173f45" opacity=".55" transform={`rotate(-90) scale(${heroSize})`} /></g></g>
              </g>
            </g>
          )}
          {a.phase === "strike" && a.cast && (
            <g transform={`translate(${land.x} ${land.y + 14})`}>
              <g className="a2-dk__dart"><path d={FISH_PATH} fill="#173f45" opacity=".6" transform={`scale(${heroSize})`} /></g>
              <g key={`sp-${a.castKey}`} className="a2-dk__drops">{Array.from({ length: 7 }, (_, i) => <circle key={i} r="4" style={{ "--a": `${i * 51 - 150}deg` } as React.CSSProperties} />)}</g>
            </g>
          )}
          {/* it came for a look and thought better of it: no strike is ever asked for */}
          {a.phase === "away" && a.cast && (
            <g transform={`translate(${land.x} ${land.y + 14})`}>
              <g className="a2-dk__flee"><path d={FISH_PATH} fill="#173f45" opacity=".6" transform="scale(-1 1)" /></g>
              <g className="a2-dk__wake"><ellipse rx="26" ry="7" /><ellipse rx="26" ry="7" /></g>
            </g>
          )}
          {a.phase === "reel" && a.cast && hit && (
            <g transform={`translate(${land.x} ${land.y + 14})`} className="a2-dk__churn">
              <ellipse rx="40" ry="12" /><ellipse rx="64" ry="18" />
            </g>
          )}
          {/* rod, line, bobber */}
          <path ref={rodRef} className="a2-dk__rod" d="" />
          <path ref={gripRef} className="a2-dk__grip" d="" />
          <g ref={reelRef} className="a2-dk__reel"><circle r="12" /><circle r="4" className="hub" /><path d="M0,0 L14,-10" className="crank" /></g>
          <path ref={lineRef} className="a2-dk__line" d="" />
          <g ref={bobRef} className="a2-dk__bob" style={{ opacity: 0 }}>
            <ellipse cx="0" cy="9" rx="13" ry="4" className="sh" />
            <path d="M-9,0 a9,9 0 0 1 18,0 z" className="top" />
            <path d="M-9,0 a9,9 0 0 0 18,0 z" className="bot" />
            <rect x="-1.2" y="-18" width="2.4" height="10" rx="1" className="stick" />
          </g>
          {/* the fish you landed leaps out of the water */}
          {a.phase === "result" && leap && (
            <g key={`leap-${a.castKey}`} transform={`translate(${end.x} ${end.y})`}>
              <g className={flourish ? "a2-dk__crown is-big" : "a2-dk__crown"}><image href="/assets/fx/splash.webp" x="-96" y="-104" width="192" height="129" /></g>
              <g className={flourish ? "a2-dk__leap is-big" : "a2-dk__leap"}>
                <image href={leap} x="-80" y="-60" width="160" height="120" preserveAspectRatio="xMidYMid meet" />
              </g>
              <g className="a2-dk__drops big">{Array.from({ length: flourish ? 13 : 9 }, (_, i) => <circle key={i} r="5" style={{ "--a": `${i * (flourish ? 28 : 40) - 170}deg` } as React.CSSProperties} />)}</g>
            </g>
          )}
          {/* a fish let go: back into the water it goes, and off to join the others */}
          {back && (
            <g key={`back-${back.key}`} transform={`translate(${px(SPOT.shallows).x} ${px(SPOT.shallows).y})`} className="a2-dk__back">
              <g className="a2-dk__backfish"><image href={back.art} x="-90" y="-68" width="180" height="136" preserveAspectRatio="xMidYMid meet" /></g>
              <g className="a2-dk__backcrown"><image href="/assets/fx/splash.webp" x="-110" y="-118" width="220" height="148" /></g>
              <g className="a2-dk__backrings"><ellipse className="r1" rx="34" ry="10" /><ellipse className="r2" rx="34" ry="10" /><ellipse className="r3" rx="34" ry="10" /></g>
              <g className="a2-dk__backshadow"><path d={FISH_PATH} fill="#173f45" transform="scale(-1.25 1.25)" /></g>
            </g>
          )}
        </svg>
      </div>
      {children}
    </div>
  );
}
