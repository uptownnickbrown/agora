/* Market Square: small shared pieces (faces, awnings, sparklines, the ruler). */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { haptic, sfx } from "../../../juice";
import { cx, Icon } from "../../../ui";
import { game, useGame } from "../../store";
import { portraitUrl } from "../../model";
import { clamp } from "./logic";
import type { Face, Side } from "./types";

/* ───────── faces ───────── */

const HUES = ["#C4633E", "#5E8CA3", "#7A9460", "#D9A93F", "#B5485D", "#8A6A48", "#4C6339", "#86304A"];
export function hueOf(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return HUES[h % HUES.length];
}
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

/** A round face chip. Sized in em so a token can scale as one piece; pass
    `size` for a fixed pixel size instead. */
export function FaceChip({ face, size, className }: { face: Face; size?: number; className?: string }) {
  const src = portraitUrl(face.portrait);
  const [ok, setOk] = useState(true);
  useEffect(() => { setOk(true); }, [src]);
  const crop = !face.portrait ? "" : face.portrait.startsWith("folk/") ? "is-folk" : face.portrait.startsWith("npc/") ? "is-npc" : "is-bust";
  return (
    <span className={cx("a2-mface", face.mine && "is-mine", className)}
          style={{ "--hue": hueOf(face.name), ...(size ? { fontSize: size / 4.4 } : null) } as React.CSSProperties}
          role="img" aria-label={face.name}>
      {src && ok
        ? <span className={cx("a2-mface__img", crop)} style={{ backgroundImage: `url(${src})` }}>
            <img src={src} alt="" onError={() => setOk(false)} hidden />
          </span>
        : <b>{initials(face.name)}</b>}
    </span>
  );
}

/* ───────── the striped awning over a stall ───────── */

let awnSeq = 0;
export function Awning({ hue }: { hue: string }) {
  const id = useMemo(() => `a2awn${++awnSeq}`, []);
  const sT = 58 / 7, sB = 74 / 7;
  const stripes: string[] = [];
  for (let i = 0; i < 7; i += 2) stripes.push(`${9 + sT * i},3 ${9 + sT * (i + 1)},3 ${1 + sB * (i + 1)},31 ${1 + sB * i},31`);
  let d = "M9 3H67L75 19";
  for (let i = 0; i < 7; i++) d += `a${sB / 2} 5.5 0 0 1 ${-sB} 0`;
  d += "Z";
  return (
    <svg className="a2-stall__awn" viewBox="0 0 76 30" aria-hidden="true">
      <defs><clipPath id={id}><path d={d} /></clipPath></defs>
      <g clipPath={`url(#${id})`}>
        <rect width="76" height="30" fill="#FBF3DE" />
        {stripes.map((p) => <polygon key={p} points={p} fill={hue} />)}
        <rect y="17" width="76" height="14" fill="rgba(74,59,44,.12)" />
      </g>
      <path d={d} fill="none" stroke="#4A3B2C" strokeWidth="1.3" strokeLinejoin="round" />
      <rect x="6.5" y="1.2" width="63" height="3.4" rx="1.7" fill="#9A7650" stroke="#4A3B2C" strokeWidth="1" />
    </svg>
  );
}

/** A tiny awning glyph: "you have a stall here". */
export function StallMark() {
  return (
    <svg className="a2-mkt-stallmark" viewBox="0 0 20 16" aria-hidden="true">
      <path d="M2 2h16l1.5 5a2.4 2.4 0 0 1-4.3 0a2.4 2.4 0 0 1-4.3 0a2.4 2.4 0 0 1-4.3 0a2.4 2.4 0 0 1-4.3 0Z" fill="currentColor" />
      <path d="M3.5 9v5.5h13V9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/* ───────── arrows and sparklines ───────── */

export function Arrow({ dir }: { dir: "up" | "down" | "flat" }) {
  if (dir === "flat") return <svg className="a2-mkt-arrow" viewBox="0 0 10 10" aria-hidden="true"><rect x="1" y="4" width="8" height="2" rx="1" fill="currentColor" /></svg>;
  return (
    <svg className="a2-mkt-arrow" viewBox="0 0 10 10" aria-hidden="true">
      <path d={dir === "up" ? "M5 1.2 9.2 8.4H.8Z" : "M5 8.8 9.2 1.6H.8Z"} fill="currentColor" />
    </svg>
  );
}

/** What changed since last night's close, in the unit that reads best: coppers
    for cheap goods (one copper on a sack of grain is a big percentage). */
export function changeOf(going: number, lastClose: number | null, pct: number): { dir: "up" | "down" | "flat"; text: string; fresh: boolean } {
  if (lastClose == null) return { dir: "flat", text: "new today", fresh: true };
  const d = going - lastClose;
  if (d === 0) return { dir: "flat", text: "steady", fresh: false };
  const text = going < 40 ? `${Math.abs(d)}` : `${Math.abs(Math.round(pct))}%`;
  return { dir: d > 0 ? "up" : "down", text: text === "0%" ? `${Math.abs(d)}` : text, fresh: false };
}

export function Spark({ points, dir, w = 72, h = 28 }: { points: number[]; dir: "up" | "down" | "flat"; w?: number; h?: number }) {
  if (points.length < 2) return <svg className="a2-mkt-spark" width={w} height={h} aria-hidden="true" />;
  const lo = Math.min(...points), hi = Math.max(...points);
  const span = Math.max(1, hi - lo);
  const x = (i: number) => 2 + (i / (points.length - 1)) * (w - 6);
  const y = (p: number) => h - 4 - ((p - lo) / span) * (h - 8);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p).toFixed(1)}`).join("");
  const last = points.length - 1;
  return (
    <svg className={cx("a2-mkt-spark", `is-${dir}`)} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <path d={`${d}L${x(last).toFixed(1)} ${h}L${x(0).toFixed(1)} ${h}Z`} className="a2-mkt-spark__fill" />
      <path d={d} className="a2-mkt-spark__line" />
      <circle cx={x(last)} cy={y(points[last])} r="2.6" className="a2-mkt-spark__dot" />
    </svg>
  );
}

/* ───────── the price ruler ───────── */

export interface RulerMark { key: string; price: number; face: Face; side: Side }

/** A tape of prices under a fixed needle. Drag the tape, tap a spot, or use
    the arrow keys. The gold stretch is every price that deals at once; the
    faces pinned on it are the people in the lane. */
export function Ruler({ value, onChange, lo, hi, px, label, zone, marks, wallLo, wallHi, hint, onGrab, ariaLabel }: {
  value: number;
  onChange: (price: number, by: "drag" | "tap" | "key") => void;
  lo: number; hi: number;
  /** pixels per copper, and the copper step between printed numbers */
  px: number; label: number;
  /** prices that deal at once, inclusive */
  zone?: { from: number; to: number } | null;
  marks?: RulerMark[];
  /** a Crown decree stops the tape at this end */
  wallLo?: string | null; wallHi?: string | null;
  /** wiggle once to show it can be dragged */
  hint?: boolean;
  onGrab?: () => void;
  ariaLabel: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(340);
  const [pf, setPf] = useState<number | null>(null);
  const drag = useRef<{ x0: number; v0: number; moved: boolean; last: number } | null>(null);
  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const measure = () => setW(el.clientWidth || 340);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const shown = pf ?? value;
  const tx = w / 2 - (shown - lo) * px;
  const half = w / 2 / px;
  const labels: number[] = [];
  for (let p = Math.ceil((shown - half - label) / label) * label; p <= shown + half + label; p += label) {
    if (p >= lo && p <= hi && p > 0) labels.push(p);
  }
  const set = (p: number, by: "drag" | "tap" | "key") => {
    const next = clamp(Math.round(p), lo, hi);
    if (next !== value) {
      sfx.play("tick");
      haptic("tick");
      onChange(next, by);
    } else if (Math.round(p) !== next && by !== "drag") {
      sfx.play("deny");
    }
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button != null && e.button > 0) return;
    track.current?.setPointerCapture(e.pointerId);
    drag.current = { x0: e.clientX, v0: value, moved: false, last: value };
    onGrab?.();
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    if (!d.moved && Math.abs(dx) < 4) return;
    d.moved = true;
    // past either end the tape stretches a little and then holds
    const raw = d.v0 - dx / px;
    const f = raw < lo ? lo - Math.min(0.8, (lo - raw) * 0.15) : raw > hi ? hi + Math.min(0.8, (raw - hi) * 0.15) : raw;
    setPf(f);
    const next = clamp(Math.round(f), lo, hi);
    if (next !== d.last) {
      d.last = next;
      sfx.play("tick");
      haptic("tick");
      onChange(next, "drag");
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setPf(null);
    if (d && !d.moved && track.current) {
      const r = track.current.getBoundingClientRect();
      set(value + (e.clientX - (r.left + r.width / 2)) / px, "tap");
    }
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 5 : 1;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); set(value - step, "key"); }
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); set(value + step, "key"); }
  };

  const zl = zone ? (zone.from - lo) * px : 0;
  const zr = zone ? (zone.to - lo) * px : 0;
  return (
    <div className={cx("a2-ruler", pf != null && "is-grab")} ref={track} role="slider" tabIndex={0}
         aria-label={ariaLabel} aria-valuemin={lo} aria-valuemax={hi} aria-valuenow={value}
         onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}>
      <div className={cx("a2-ruler__tape", pf == null && "is-snap", hint && "is-hint")}
           style={{ width: (hi - lo) * px, transform: `translate3d(${tx}px,0,0)`, backgroundSize: `${px}px 9px`, backgroundPositionX: -0.75 }}>
        {zone && zone.to >= zone.from && (
          <span className={cx("a2-ruler__zone", zone.from <= lo ? "is-left" : "is-right")}
                style={zone.from <= lo ? { left: -600, width: zr + 600 } : { left: zl, width: (hi - lo) * px - zl + 600 }} />
        )}
        {wallLo && <span className="a2-ruler__wall is-lo"><i>{wallLo}</i></span>}
        {wallHi && <span className="a2-ruler__wall is-hi" style={{ left: (hi - lo) * px }}><i>{wallHi}</i></span>}
        {labels.map((p) => (
          <span key={p} className="a2-ruler__tk" style={{ left: (p - lo) * px }}><s>{p}</s></span>
        ))}
        {(marks ?? []).filter((m) => Math.abs(m.price - shown) < half + 3 && m.price >= lo && m.price <= hi).map((m) => (
          <span key={m.key} className={cx("a2-ruler__mk", m.side === "sell" ? "is-stall" : "is-buyer")} style={{ left: (m.price - lo) * px }}>
            <FaceChip face={m.face} />
          </span>
        ))}
      </div>
      <span className="a2-ruler__needle" />
    </div>
  );
}

/* ───────── a cart of mine is on the clock at the Auction Ring ───────── */

export function CartChip({ className }: { className?: string }) {
  const open = useGame((s) => !!(s.state?.badges as { ring_cart_open?: boolean } | null | undefined)?.ring_cart_open);
  if (!open) return null;
  return (
    <button type="button" className={cx("a2-cartchip", className)} onClick={() => { sfx.play("whoosh"); haptic("tap"); game().go("ring"); }}>
      <img src="/assets/ui/bell.png" alt="" draggable={false} />
      <span><b>Your cart is on the clock</b><small>The price is still moving at the Auction Ring</small></span>
      <Icon.chevron size={18} />
    </button>
  );
}
