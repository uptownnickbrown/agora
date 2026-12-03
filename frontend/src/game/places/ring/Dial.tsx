/* The Ring's clock: a brass-rimmed dial whose pointer sweeps from the opening
   price toward the far end. React draws the face (ticks, numbers, the Market
   flag, a dot for every unit taken); the pointer and the trail are painted
   imperatively every frame through `paint(t)`, so the sweep costs no render. */
import React, { forwardRef, useId, useImperativeHandle, useMemo, useRef } from "react";
import { cx } from "../../../ui";

export interface DialHandle {
  /** t: 0 at the opening price, 1 at the far end of the dial */
  paint(t: number): void;
}

export interface DialDot { id: string; price: number; tone: "me" | "rival" | "ghost" }
export interface DialMark { price: number; label: string; tone?: "gold" | "stop" }

const C = 160, R = 122, A0 = 135, SWEEP = 270;
const ARC = (R * SWEEP * Math.PI) / 180;
const polar = (r: number, deg: number): [number, number] => { const a = (deg * Math.PI) / 180; return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
const f1 = (n: number) => n.toFixed(1);
const [SX, SY] = polar(R, A0), [EX, EY] = polar(R, A0 + SWEEP);
const TRACK = `M${f1(SX)} ${f1(SY)}A${R} ${R} 0 1 1 ${f1(EX)} ${f1(EY)}`;

/** A pleasant gap between the numbers on the face: about five of them. */
function majorEvery(span: number): number {
  for (const m of [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500]) if (span / m <= 8) return m;
  return 1000;
}

export const Dial = forwardRef<DialHandle, {
  open: number; end: number; step: number;
  /** "buy" paints the trail cool-to-hot as the price falls; "sell" the same as the offer climbs */
  kind: "buy" | "sell";
  flag?: DialMark | null;
  marks?: DialMark[];
  dots?: DialDot[];
  className?: string;
  children?: React.ReactNode;
  tray?: React.ReactNode;
}>(function Dial({ open, end, step, kind, flag, marks, dots, className, children, tray }, ref) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const ptr = useRef<SVGGElement>(null);
  const trail = useRef<SVGPathElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => ({
    paint(t: number) {
      const k = Math.max(0, Math.min(1, t));
      ptr.current?.setAttribute("transform", `rotate(${(A0 + SWEEP * k).toFixed(2)} ${C} ${C})`);
      if (trail.current) trail.current.style.strokeDashoffset = (ARC * (1 - k)).toFixed(1);
      root.current?.style.setProperty("--heat", k.toFixed(3));
    },
  }), []);

  const span = Math.abs(end - open) || 1;
  const angle = (p: number) => A0 + SWEEP * Math.max(0, Math.min(1, (p - open) / (end - open || 1)));
  const inside = (p: number) => (p - open) / (end - open || 1) >= -0.001 && (p - open) / (end - open || 1) <= 1.001;

  const face = useMemo(() => {
    const lo = Math.min(open, end), hi = Math.max(open, end), major = majorEvery(span);
    const minor = span / step <= 40 ? step : major / 5 >= 1 ? major / 5 : major;
    const out: React.ReactNode[] = [];
    const labels: { p: number; x: number; y: number }[] = [];
    const firstTick = Math.ceil(lo / minor) * minor;
    for (let p = firstTick; p <= hi + 1e-6; p += minor) {
      const maj = Math.round(p) % major === 0, a = angle(p);
      const [x1, y1] = polar(maj ? 103 : 105.5, a), [x2, y2] = polar(109.5, a);
      out.push(<line key={`t${p}`} x1={f1(x1)} y1={f1(y1)} x2={f1(x2)} y2={f1(y2)} stroke={`rgba(98,93,78,${maj ? 0.85 : 0.36})`} strokeWidth={maj ? 2 : 1.2} strokeLinecap="round" />);
      if (maj) { const [tx, ty] = polar(92.5, a); labels.push({ p: Math.round(p), x: tx, y: ty }); }
    }
    return { lines: out, labels };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, end, step]);

  // The flag (where the Market stands) is a line on the rim and a label just outside it.
  const flagAt = flag && inside(flag.price) ? (() => {
    const a = angle(flag.price), [x1, y1] = polar(110, a), [x2, y2] = polar(136, a), [tx, ty] = polar(153, a);
    return { x1, y1, x2, y2, tx, ty };
  })() : null;

  return (
    <div ref={root} className={cx("a2-rc-dial", `a2-rc-dial--${kind}`, className)}>
      <svg viewBox="0 0 320 320" aria-hidden="true">
        <defs>
          <radialGradient id={`w${uid}`} cx="50%" cy="36%" r="72%"><stop offset="0" stopColor="#b69068" /><stop offset=".78" stopColor="#8A6A48" /><stop offset="1" stopColor="#674b31" /></radialGradient>
          <radialGradient id={`f${uid}`} cx="50%" cy="40%" r="64%"><stop offset="0" stopColor="#FFFCF3" /><stop offset="1" stopColor="#F0E4C6" /></radialGradient>
          <linearGradient id={`h${uid}`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#7A9460" /><stop offset=".5" stopColor="#D9A93F" /><stop offset="1" stopColor="#C4633E" /></linearGradient>
          <radialGradient id={`g${uid}`}><stop offset="0" stopColor="#F3CF73" stopOpacity=".95" /><stop offset="1" stopColor="#F3CF73" stopOpacity="0" /></radialGradient>
        </defs>
        <circle cx={C} cy={C} r={158} fill={`url(#w${uid})`} />
        <circle cx={C} cy={C} r={157.2} fill="none" stroke="#523a23" strokeWidth={1.6} />
        <circle cx={C} cy={C} r={153} fill="none" stroke="rgba(255,255,255,.2)" strokeWidth={1.5} />
        <circle cx={C} cy={C} r={147.5} fill={`url(#f${uid})`} stroke="#D9A93F" strokeWidth={2.5} />
        <circle cx={C} cy={C} r={143} fill="none" stroke="rgba(90,60,20,.12)" strokeWidth={6} />
        <path d={TRACK} fill="none" stroke="rgba(138,106,72,.2)" strokeWidth={17} strokeLinecap="round" />
        <path ref={trail} d={TRACK} fill="none" stroke={`url(#h${uid})`} strokeWidth={17} strokeLinecap="round" strokeDasharray={ARC.toFixed(1)} strokeDashoffset={ARC.toFixed(1)} />
        <g>{face.lines}</g>
        {(marks ?? []).filter((m) => inside(m.price)).map((m) => {
          const a = angle(m.price), [x1, y1] = polar(110, a), [x2, y2] = polar(134, a);
          return <line key={`m${m.price}${m.label}`} className={cx("a2-rc-dial__mark", m.tone === "stop" && "is-stop")} x1={f1(x1)} y1={f1(y1)} x2={f1(x2)} y2={f1(y2)} />;
        })}
        <g>
          {(dots ?? []).filter((d) => inside(d.price)).map((d, i, all) => {
            // units taken at the same price fan out a little along the rim so each one shows
            const same = all.slice(0, i).filter((o) => o.price === d.price).length;
            const [x, y] = polar(139.5, angle(d.price) - same * 3.6);
            return <circle key={d.id} className={cx("a2-rc-dial__dot", `is-${d.tone}`)} cx={f1(x)} cy={f1(y)} r={d.tone === "me" ? 6.5 : 5} style={{ transformOrigin: `${f1(x)}px ${f1(y)}px` }} />;
          })}
        </g>
        {flagAt && (
          <g>
            <line x1={f1(flagAt.x1)} y1={f1(flagAt.y1)} x2={f1(flagAt.x2)} y2={f1(flagAt.y2)} stroke="#1E3327" strokeWidth={4} strokeLinecap="round" />
            <line x1={f1(flagAt.x1)} y1={f1(flagAt.y1)} x2={f1(flagAt.x2)} y2={f1(flagAt.y2)} stroke="#F3CF73" strokeWidth={2} strokeLinecap="round" />
          </g>
        )}
        <g ref={ptr} transform={`rotate(${A0} ${C} ${C})`} className="a2-rc-dial__ptr">
          <circle className="a2-rc-dial__glow" cx={282} cy={160} r={26} fill={`url(#g${uid})`} />
          <path d="M261 160L271 153.5V166.5Z" fill="#1E3327" />
          <circle cx={282} cy={160} r={12.5} fill="#F3CF73" stroke="#1E3327" strokeWidth={3} />
          <circle cx={278.5} cy={156.5} r={3.6} fill="rgba(255,255,255,.8)" />
        </g>
      </svg>
      {/* numbers are HTML so they keep a readable size however small the dial is drawn */}
      <div className="a2-rc-dial__nums" aria-hidden="true">
        {face.labels.map((l) => <span key={l.p} style={{ left: `${(l.x / 3.2).toFixed(2)}%`, top: `${(l.y / 3.2).toFixed(2)}%` }}>{l.p}</span>)}
        {flagAt && flag && <span className="a2-rc-dial__flag" style={{ left: `${Math.max(12, Math.min(88, flagAt.tx / 3.2)).toFixed(2)}%`, top: `${Math.max(3, Math.min(97, flagAt.ty / 3.2)).toFixed(2)}%` }}>{flag.label}</span>}
      </div>
      <div className="a2-rc-dial__core">{children}</div>
      {tray}
    </div>
  );
});
