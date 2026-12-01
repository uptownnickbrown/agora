/* Pip's small parts: the pigeon himself, wax seals, feathers, the rubber
   stamp, the class split, the diagram and a few bits of chat furniture. */
import React, { useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import { haptic, reducedMotion, sfx } from "../../juice";
import { cx } from "../../ui";
import { Pose, poseSrc, usePipMood } from "./mood";
import type { Band, DiagramSpec } from "./types";

/* ───────── Pip ───────── */

const PRELOAD: Pose[] = ["idle", "talking", "thinking", "celebrating", "concerned", "wink", "pointing"];
let preloaded = false;
function preloadPoses() {
  if (preloaded || typeof Image === "undefined") return;
  preloaded = true;
  for (const p of PRELOAD) { const i = new Image(); i.src = poseSrc(p); }
}

/** Pip, full figure on his stump, in whatever pose his mood says. He hops when he reacts. */
export function PipFigure({ className, pose: fixed }: { className?: string; pose?: Pose }) {
  const pose = usePipMood((s) => s.pose);
  const seq = usePipMood((s) => s.seq);
  useEffect(preloadPoses, []);
  return (
    <span className={cx("a2-pipfig", className)} aria-hidden="true">
      <img key={seq} className={seq > 0 ? "a2-pipfig__img is-hop" : "a2-pipfig__img"} src={poseSrc(fixed ?? pose)} alt="" draggable={false} />
    </span>
  );
}

/** Pip's head in a round frame, for bubbles and rows. */
export function PipFace({ size = 36, pose = "idle", className }: { size?: number; pose?: Pose; className?: string }) {
  return <img className={cx("a2-pipface", className)} src={poseSrc(pose)} alt="" width={size} height={size} style={{ width: size, height: size }} draggable={false} />;
}

/** What Pip is saying right now (his mood line), as a speech bubble. */
export function PipSays({ fallback, className }: { fallback?: string; className?: string }) {
  const line = usePipMood((s) => s.line) ?? fallback ?? null;
  const still = reducedMotion();
  return (
    <div className={cx("a2-pipsays", className)} role="status">
      <AnimatePresence mode="wait" initial={false}>
        {line && (
          <motion.p key={line} initial={still ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={still ? undefined : { opacity: 0, y: -4 }} transition={{ duration: 0.18 }}>
            {line}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}

export function TypingDots({ label = "Pip is thinking" }: { label?: string }) {
  return <span className="a2-pipdots" role="status" aria-label={label}><i /><i /><i /></span>;
}

/** Bold and italic from asterisks: Pip writes in them, so render them. */
export function Md({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let last = 0, k = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[1] ? <b key={k++}>{m[1]}</b> : <i key={k++}>{m[2]}</i>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <span className="a2-pipmd">{out}</span>;
}

/* ───────── wax seals (painted: assets/ui/seal_*.png) ───────── */

export type SealTone = Band | "wax";
const SEAL_SRC: Record<SealTone, string> = {
  wax: "/assets/ui/seal_bronze.png", bronze: "/assets/ui/seal_bronze.png", silver: "/assets/ui/seal_silver.png", gold: "/assets/ui/seal_gold.png", unseen: "/assets/ui/seal_silver.png",
};
const RING: Record<SealTone, string> = { wax: "#B23A2E", bronze: "#B4763F", silver: "#8E9AA3", gold: "#D9A93F", unseen: "#B9A77F" };

/** A pressed wax seal. Bronze, silver and gold are the painted seals; "wax" is Pip's red; "unseen" is the blank
    waiting to be pressed. `pct` draws a progress ring round it. */
export function WaxSeal({ tone = "wax", size = 56, pct, className, title }: {
  tone?: SealTone; size?: number; pct?: number | null; className?: string; title?: string;
}) {
  const ring = pct == null ? null : Math.max(0, Math.min(100, pct));
  const R = 47, C = 2 * Math.PI * R;
  return (
    <span className={cx("a2-seal", `a2-seal--${tone}`, ring != null && "has-ring", className)} style={{ width: size, height: size }} role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <img src={SEAL_SRC[tone]} alt="" draggable={false} />
      {ring != null && (
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r={R} fill="none" stroke="rgba(94,70,48,.16)" strokeWidth="4.5" />
          <circle className="a2-seal__ring" cx="50" cy="50" r={R} fill="none" stroke={RING[tone]} strokeWidth="4.5" strokeLinecap="round" strokeDasharray={`${(ring / 100) * C} ${C}`} transform="rotate(-90 50 50)" />
        </svg>
      )}
    </span>
  );
}

export const BAND_WORD: Record<Band, string> = { unseen: "Not pressed yet", bronze: "Bronze", silver: "Silver", gold: "Gold" };

/* ───────── feathers (painted: assets/ui/feather_1..3.png) ───────── */

const FEATHER_WORDS = ["A hunch", "Fairly sure", "Certain"];
export const featherWord = (n: number) => FEATHER_WORDS[Math.max(1, Math.min(3, n)) - 1];

/** One, two or three feathers as a painted fan. */
export function FeatherFan({ n, size = 40, on = true, className }: { n: number; size?: number; on?: boolean; className?: string }) {
  const k = Math.max(1, Math.min(3, Math.round(n)));
  return <img className={cx("a2-feather", on && "is-on", className)} src={`/assets/ui/feather_${k}.png`} alt="" style={{ height: size }} draggable={false} />;
}

/** One to three feathers of confidence. Big targets, a flutter on each. Each shows what a right call pays and,
    when `risk` is given, how many feathers a wrong one takes back out of your cap. */
export function Feathers({ value, onChange, stakes, risk, max, disabled }: {
  value: number | null; onChange: (n: number) => void; stakes?: { renown: number; coins: number }[]; risk?: readonly number[];
  /** the most today's call may carry from the week's pouch; stakes above it are greyed */
  max?: number | null; disabled?: boolean;
}) {
  return (
    <div className="a2-feathers" role="radiogroup" aria-label="How sure are you">
      {[1, 2, 3].map((n) => {
        const st = stakes?.[n - 1], lose = risk?.[n - 1];
        const shut = max != null && n > max;
        return (
          <button key={n} type="button" role="radio" aria-checked={value === n} disabled={disabled || shut} aria-disabled={shut || undefined}
                  className={cx("a2-feathers__btn", value === n && "is-on", value != null && value !== n && "is-off", shut && "is-shut")}
                  onPointerDown={() => { if (!shut) { sfx.play("tick"); haptic("tick"); } }} onClick={() => { if (!shut) onChange(n); }}>
            <span className="a2-feathers__fan"><FeatherFan n={n} size={46} on={value === n} /></span>
            <b>{FEATHER_WORDS[n - 1]}</b>
            {shut ? <small className="a2-feathers__shut">Pouch too light</small>
              : st && (st.renown > 0 || st.coins > 0) && <small className="a2-feathers__win">{st.renown > 0 ? `+${st.renown} renown` : `+${st.coins}`}</small>}
            {!shut && lose != null && <small className={cx("a2-feathers__risk", lose === 0 && "is-safe")}>{lose === 0 ? "safe if wrong" : `risks ${lose}`}{lose > 0 && <FeatherFan n={1} size={15} />}</small>}
            {!shut && max != null && <small className="a2-feathers__cost">uses {n} from the pouch</small>}
          </button>
        );
      })}
    </div>
  );
}

/** The week's pouch as a row of painted feathers: spent on earlier calls, riding on today's, still free. */
export function PouchMeter({ allowance, used, stake, className, caption }: {
  allowance: number;
  /** spent on the week's other calls */
  used: number;
  /** on today's call (picked or sealed) */
  stake: number;
  className?: string;
  caption?: React.ReactNode;
}) {
  const n = Math.max(1, Math.min(21, allowance));
  const left = Math.max(0, allowance - used - stake);
  return (
    <div className={cx("a2-pouch", className)}>
      <span className="a2-pouch__row" role="img" aria-label={`${left} of ${allowance} feathers left this week${stake ? `, ${stake} on today's call` : ""}`}>
        {Array.from({ length: n }, (_, i) => {
          const kind = i < used ? "is-spent" : i < used + stake ? "is-stake" : "is-left";
          return <img key={i} className={cx("a2-pouch__f", kind)} src="/assets/ui/feather_1.png" alt="" draggable={false} style={{ transitionDelay: `${(i - used) * 30}ms` }} />;
        })}
      </span>
      <span className="a2-pouch__cap">{caption ?? <><b className="a2-num">{left}</b> of {allowance} left this week</>}</span>
    </div>
  );
}

/** How many feathers are in the cap: the painted feather and a number. */
export function CapCount({ n, className, label = "in your cap" }: { n: number; className?: string; label?: string | null }) {
  return (
    <span className={cx("a2-cap", className)} role="img" aria-label={`${n} ${n === 1 ? "feather" : "feathers"} in your cap`}>
      <FeatherFan n={n >= 12 ? 3 : n >= 5 ? 2 : 1} size={22} /><b className="a2-num">{n}</b>{label && <span>{label}</span>}
    </span>
  );
}

/** The stake already placed, small: a fan of n feathers. */
export function FeatherRow({ n, size = 20 }: { n: number; size?: number }) {
  return <span className="a2-featherrow" role="img" aria-label={`${n} of 3 feathers`}><FeatherFan n={n} size={size + 4} /></span>;
}

/* ───────── the rubber stamp ───────── */

export type StampTone = "good" | "near" | "miss";

/** A mark slammed onto the paper. Mount it to play it. */
export function Stamp({ tone, title, sub, className }: { tone: StampTone; title: string; sub?: string | null; className?: string }) {
  return (
    <span className={cx("a2-pstamp", `a2-pstamp--${tone}`, reducedMotion() && "is-still", className)} role="img" aria-label={sub ? `${title}, ${sub}` : title}>
      <b>{title}</b>
      {sub && <small>{sub}</small>}
    </span>
  );
}

/* ───────── the class split ───────── */

export interface SplitBarRow { id: string | number; label: string; pct: number; count?: number | null }

/** How the class answered: a bar per option, yours and the true one marked. */
export function SplitBars({ rows, mine, truth, me, caption }: {
  rows: SplitBarRow[]; mine?: string | number | null; truth?: string | number | null; me?: React.ReactNode; caption?: React.ReactNode;
}) {
  if (!rows.length) return null;
  return (
    <div className="a2-split">
      {caption && <div className="a2-split__cap">{caption}</div>}
      {rows.map((r, i) => (
        <div key={String(r.id)} className={cx("a2-split__row", r.id === truth && "is-true", r.id === mine && "is-mine")}>
          <span className="a2-split__label">{r.label}</span>
          <span className="a2-split__track">
            <motion.span className="a2-split__fill" initial={reducedMotion() ? false : { width: "0%" }} animate={{ width: `${Math.max(2, r.pct)}%` }}
                         transition={{ duration: 0.7, delay: 0.12 * i, ease: [0.22, 1, 0.36, 1] }} />
            {r.id === mine && me && <span className="a2-split__me" style={{ left: `${Math.max(2, Math.min(96, r.pct))}%` }}>{me}</span>}
          </span>
          <span className="a2-split__pct a2-num">{r.pct}%</span>
        </div>
      ))}
    </div>
  );
}

/* ───────── a small sparkline ───────── */

export function Spark({ series, width = 120, height = 40 }: { series: number[]; width?: number; height?: number }) {
  if (series.length < 2) return null;
  const lo = Math.min(...series), hi = Math.max(...series), span = hi - lo || 1;
  const X = (i: number) => 4 + (i / (series.length - 1)) * (width - 12);
  const Y = (v: number) => height - 6 - ((v - lo) / span) * (height - 12);
  const pts = series.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
  const up = series[series.length - 1] >= series[0];
  return (
    <svg className="a2-pspark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Recent closes from ${series[0]} to ${series[series.length - 1]}`}>
      <polyline points={pts} fill="none" stroke={up ? "var(--sage-d)" : "var(--terra)"} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={X(series.length - 1)} cy={Y(series[series.length - 1])} r="4" fill="var(--gold)" stroke="var(--ink)" strokeWidth="1.3" />
    </svg>
  );
}

/* ───────── the diagram (data space 0..100 on both axes; spec in pedagogy/bank.py) ───────── */

const DCOL: Record<string, string> = { sage: "#4C6339", terracotta: "#A84F2F", sky: "#4A7A96", ink: "#3B3023" };

export function Diagram({ spec }: { spec: DiagramSpec }) {
  const width = 360, height = 250, padL = 36, padR = 36, padT = 16, padB = 32;
  const X = (x: number) => padL + (x / 100) * (width - padL - padR);
  const Y = (y: number) => height - padB - (y / 100) * (height - padT - padB);
  const color = (c?: string) => DCOL[c ?? "ink"] ?? DCOL.ink;
  const placed: { x: number; y: number }[] = [];
  const place = (x: number, y: number): [number, number] => {
    x = Math.min(x, width - 16);
    y = Math.max(padT + 8, Math.min(y, height - padB - 2));
    for (const l of placed) if (Math.abs(l.x - x) < 26 && Math.abs(l.y - y) < 13) y = l.y + (y >= l.y ? 13 : -13);
    placed.push({ x, y });
    return [x, y];
  };
  return (
    <svg className="a2-pdiagram" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${spec.ylab ?? "Price"} against ${spec.xlab ?? "quantity"}`}>
      <line x1={X(0)} y1={Y(0)} x2={X(0)} y2={Y(102)} stroke="#6B5D49" strokeWidth="1.5" />
      <line x1={X(0)} y1={Y(0)} x2={X(103)} y2={Y(0)} stroke="#6B5D49" strokeWidth="1.5" />
      <text x={X(0) - 4} y={padT - 3} fontSize="11" fontWeight="700" fill="#6B5D49">{spec.ylab}</text>
      <text x={width - padR} y={height - 6} fontSize="11" fontWeight="700" fill="#6B5D49" textAnchor="end">{spec.xlab}</text>
      {(spec.guides ?? []).map((g, i) => (
        <g key={`g${i}`}>
          <line x1={X(g.q)} y1={Y(0)} x2={X(g.q)} y2={Y(g.p)} stroke="#8A6A48" strokeWidth="1" strokeDasharray="2 4" />
          <line x1={X(0)} y1={Y(g.p)} x2={X(g.q)} y2={Y(g.p)} stroke="#8A6A48" strokeWidth="1" strokeDasharray="2 4" />
          <text x={X(g.q)} y={Y(0) + 12} fontSize="10" fill="#6B5D49" textAnchor="middle">{g.q}</text>
        </g>
      ))}
      {spec.hline && (
        <g>
          <line x1={X(0)} y1={Y(spec.hline.p)} x2={X(100)} y2={Y(spec.hline.p)} stroke="#B5485D" strokeWidth="2" strokeDasharray="7 5" />
          <text x={X(100) + 3} y={Y(spec.hline.p) + 4} fontSize="10.5" fontWeight="700" fill="#B5485D">{spec.hline.label}</text>
          <text x={X(0) - 4} y={Y(spec.hline.p) + 4} fontSize="10" fill="#B5485D" textAnchor="end">{spec.hline.p}</text>
        </g>
      )}
      {(spec.lines ?? []).map((l, i) => {
        const pts = l.pts.map(([x, y]) => `${X(x)},${Y(y)}`).join(" ");
        const [lx, ly] = l.pts[l.pts.length - 1];
        const [, py] = l.pts[l.pts.length - 2] ?? l.pts[0];
        const [tx, ty] = place(X(lx) + 5, Y(ly) + (ly >= py ? -5 : 13));
        return (
          <g key={`l${i}`}>
            <polyline points={pts} fill="none" stroke={color(l.color)} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={l.dashed ? "7 5" : undefined} />
            <text x={tx} y={ty} fontSize="12" fontWeight="800" fill={color(l.color)} stroke="#FFFDF6" strokeWidth="3" paintOrder="stroke">{l.label}</text>
          </g>
        );
      })}
      {(spec.points ?? []).map((p, i) => {
        const [tx, ty] = p.label ? place(X(p.q) + 8, Y(p.p) - 7) : [0, 0];
        return (
          <g key={`p${i}`}>
            <circle cx={X(p.q)} cy={Y(p.p)} r="4.5" fill="#D9A93F" stroke="#3B3023" strokeWidth="1.3" />
            {p.label && <text x={tx} y={ty} fontSize="12" fontWeight="800" fill="#3B3023" stroke="#FFFDF6" strokeWidth="3" paintOrder="stroke">{p.label}</text>}
          </g>
        );
      })}
    </svg>
  );
}
