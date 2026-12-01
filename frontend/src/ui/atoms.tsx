/* AGORA 2 atoms. Small, dumb, good-feeling pieces; screens compose them.
   Every class is prefixed `a2-` and must be rendered inside an `.a2` root
   (the game shell, the Lab, a Sheet). See design/FRONTEND.md for the tour. */
import React, { useEffect, useRef, useState } from "react";
import { haptic, sfx, SfxName } from "../juice";
import { Icon } from "./icons";
import "./ui.css";
import { plainMessage } from "./plain";

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

/* ───────── images that fail gracefully ───────── */

/** An <img> for painted art that hides itself (or shows `fallback`) on a 404.
    New art folders land over time; nothing should ever show a broken image. */
export function Art({ src, alt = "", fallback, className, ...rest }:
  { src: string; fallback?: React.ReactNode } & Omit<React.ImgHTMLAttributes<HTMLImageElement>, "src">) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  if (failed) return fallback ? <>{fallback}</> : <img alt="" className={cx("a2-art is-missing", className)} {...rest} />;
  return <img src={src} alt={alt} draggable={false} className={cx("a2-art", className)}
              onError={() => setFailed(true)} {...rest} />;
}

/** The painted copper coin. */
export function Coin({ size = 18, className }: { size?: number; className?: string }) {
  return <img className={cx("a2-coin", className)} src="/assets/ui/coin.png" alt="" width={size} height={size} draggable={false} />;
}

/** A good's painted icon. Falls back to a lettered seal, never an emoji. */
export function GoodIcon({ good, size = 28, className }: { good: string; size?: number; className?: string }) {
  return (
    <span className={cx("a2-goodicon", className)} style={{ "--size": `${size}px` } as React.CSSProperties} title={good}>
      <Art src={`/assets/goods/${good}.png`} alt={good}
           fallback={<span className="a2-goodicon__seal" aria-label={good}>{good.slice(0, 1)}</span>} />
    </span>
  );
}

/* ───────── buttons ───────── */

type BtnVariant = "gold" | "paper" | "sage" | "terra" | "forest" | "wood" | "ghost";

export type BtnProps = {
  /** gold is the one primary action on a view; paper is the default */
  variant?: BtnVariant;
  size?: "sm" | "md" | "lg";
  /** full width */
  block?: boolean;
  /** an <img> (painted) or line icon before the label */
  icon?: React.ReactNode;
  /** show bouncing dots and ignore taps */
  busy?: boolean;
  /** the moving glint on a gold button that is the thing to do next */
  shine?: boolean;
  /** cue played on press; false for silence (default "tap", or "press" for lg/gold) */
  sound?: SfxName | false;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className"> & { className?: string };

/** The button. Gold with a pressed lip is the house primary. */
export const Btn = React.forwardRef<HTMLButtonElement, BtnProps>(function Btn(
  { variant = "paper", size = "md", block, icon, busy, shine, sound, className, children, onPointerDown, disabled, type, ...rest }, ref) {
  const cue: SfxName | false = sound ?? (size === "lg" || variant === "gold" ? "press" : "tap");
  return (
    <button
      ref={ref}
      type={type ?? "button"}
      className={cx("a2-btn", `a2-btn--${variant}`, size !== "md" && `a2-btn--${size}`,
                    block && "a2-btn--block", shine && "a2-btn--shine", className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      onPointerDown={(e) => {
        if (cue) sfx.play(cue);
        haptic(size === "lg" ? "press" : "tap");
        onPointerDown?.(e);
      }}
      {...rest}
    >
      {busy ? <span className="a2-btn__busy"><i /><i /><i /></span> : <>{icon}{children}</>}
    </button>
  );
});

/** A round icon-only button. Always pass `label` for screen readers. */
export function IconBtn({ label, icon, size, dark, className, onPointerDown, ...rest }: {
  label: string; icon: React.ReactNode; size?: "sm"; dark?: boolean; className?: string;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className">) {
  return (
    <button type="button" aria-label={label} title={label}
            className={cx("a2-ibtn", size === "sm" && "a2-ibtn--sm", dark && "a2-ibtn--dark", className)}
            onPointerDown={(e) => { sfx.play("tap"); haptic("tap"); onPointerDown?.(e); }}
            {...rest}>
      {icon}
    </button>
  );
}

/* ───────── surfaces ───────── */

type PaperTone = "card" | "solid" | "gold" | "forest" | "sunk";

/** The paper card. Pass onClick and it becomes a pressable button-card. */
export function Paper({ tone = "card", pad = "md", className, onClick, children, style, ...rest }: {
  tone?: PaperTone;
  /** md 14px, tight 10x12, flush 0 (for cards with a painted top) */
  pad?: "md" | "tight" | "flush";
  className?: string;
  onClick?: React.MouseEventHandler<HTMLElement>;
  children?: React.ReactNode;
  style?: React.CSSProperties;
} & Omit<React.HTMLAttributes<HTMLElement>, "onClick" | "className" | "style">) {
  const cls = cx("a2-paper", tone !== "card" && `a2-paper--${tone}`, pad !== "md" && `a2-paper--${pad}`, className);
  if (onClick) {
    return (
      <button type="button" className={cls} style={style} onClick={onClick}
              onPointerDown={() => { sfx.play("tap"); haptic("tap"); }}
              {...(rest as React.ButtonHTMLAttributes<HTMLButtonElement>)}>
        {children}
      </button>
    );
  }
  return <div className={cls} style={style} {...rest}>{children}</div>;
}

/* ───────── small labels ───────── */

/** A pressable filter chip with an optional count ("Bread 12"). */
export function Chip({ on, icon, count, className, children, onPointerDown, ...rest }: {
  on?: boolean; icon?: React.ReactNode; count?: number | string; className?: string;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className">) {
  return (
    <button type="button" aria-pressed={on} className={cx("a2-chip", on && "is-on", className)}
            onPointerDown={(e) => { sfx.play("tap"); haptic("tap"); onPointerDown?.(e); }} {...rest}>
      {icon}<span>{children}</span>
      {count != null && <span className="a2-chip__count">{count}</span>}
    </button>
  );
}

/** A tiny uppercase label: REGULAR, NEW, SOLD OUT. */
export function Tag({ tone, className, children }: {
  tone?: "gold" | "sage" | "terra" | "forest" | "rose"; className?: string; children: React.ReactNode;
}) {
  return <span className={cx("a2-tag", tone && `a2-tag--${tone}`, className)}>{children}</span>;
}

/** A count bubble (or a bare dot when `count` is omitted). */
export function Badge({ count, tone, className, pulse }: { count?: number | string; tone?: "gold" | "forest"; className?: string; pulse?: number }) {
  // `pulse` is a token: when it changes the badge pulses once (a new key restarts the animation).
  return (
    <span key={pulse || 0} className={cx("a2-badge", tone && `a2-badge--${tone}`, count == null && "a2-badge--dot", pulse ? "is-pulse" : null, className)}>
      {capCount(count)}
    </span>
  );
}

/** Badges never grow past two characters: 9+ . */
export function capCount(count: number | string | undefined): number | string | undefined {
  return typeof count === "number" && count > 9 ? "9+" : count;
}

export function Eyebrow({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cx("a2-eyebrow", className)}>{children}</div>;
}

/** A wooden name plaque (paper and forest variants for quieter labels). */
export function Plaque({ tone = "wood", size, className, children }: {
  tone?: "wood" | "paper" | "forest"; size?: "lg"; className?: string; children: React.ReactNode;
}) {
  return (
    <span className={cx("a2-plaque", tone !== "wood" && `a2-plaque--${tone}`, size && `a2-plaque--${size}`, className)}>
      {children}
    </span>
  );
}

/* ───────── choices ───────── */

export type SegOption<T extends string> = { id: T; label: React.ReactNode; icon?: React.ReactNode; count?: number | string };

/** Segmented control: two to four mutually exclusive views. */
export function Seg<T extends string>({ value, options, onChange, className }: {
  value: T; options: SegOption<T>[]; onChange: (id: T) => void; className?: string;
}) {
  return (
    <div className={cx("a2-seg", className)} role="tablist">
      {options.map((o) => (
        <button key={o.id} type="button" role="tab" aria-selected={o.id === value}
                className={cx("a2-seg__opt", o.id === value && "is-on")}
                onClick={() => { if (o.id !== value) { sfx.play("tap"); haptic("tap"); onChange(o.id); } }}>
          {o.icon}{o.label}{o.count != null && <em>{o.count}</em>}
        </button>
      ))}
    </div>
  );
}

/** The chunky stepper: the house replacement for every number input.
    Hold a knob to repeat (it accelerates). Clamped to [min, max]. */
export function Stepper({ value, onChange, min = 0, max = 9999, step = 1, size, block, coin, format, label, className }: {
  value: number;
  onChange: (next: number) => void;
  min?: number; max?: number; step?: number;
  size?: "sm";
  /** stretch to the container, knobs at the edges */
  block?: boolean;
  /** show the painted coin beside the number (a price) */
  coin?: boolean;
  format?: (n: number) => React.ReactNode;
  /** accessible name, e.g. "Price per loaf" */
  label?: string;
  className?: string;
}) {
  const valRef = useRef<HTMLSpanElement>(null);
  const latest = useRef(value);
  latest.current = value;
  const timer = useRef<number | null>(null);
  const stop = () => { if (timer.current != null) { window.clearTimeout(timer.current); timer.current = null; } };
  useEffect(() => stop, []);

  const nudge = (dir: 1 | -1, n = 0) => {
    const next = Math.max(min, Math.min(max, latest.current + dir * step));
    if (next === latest.current) { if (n === 0) { sfx.play("deny"); haptic("error"); } return false; }
    latest.current = next;
    onChange(next);
    sfx.play("tick", { n: Math.min(12, n) * (dir > 0 ? 1 : -1) * 0.5 + (dir > 0 ? 2 : 0) });
    haptic("tick");
    const el = valRef.current;
    if (el) { el.classList.remove("a2-bump"); void el.offsetWidth; el.classList.add("a2-bump"); }
    return true;
  };
  const hold = (dir: 1 | -1) => {
    let n = 0;
    const again = () => {
      n += 1;
      if (!nudge(dir, n)) { stop(); return; }
      timer.current = window.setTimeout(again, Math.max(40, 150 - n * 10));
    };
    if (!nudge(dir, 0)) return;
    timer.current = window.setTimeout(again, 380);
  };
  const knob = (dir: 1 | -1) => ({
    onPointerDown: (e: React.PointerEvent) => { e.preventDefault(); hold(dir); },
    onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop,
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); nudge(dir); } },
  });

  return (
    <div className={cx("a2-stepper", size && `a2-stepper--${size}`, block && "a2-stepper--block", className)}
         role="group" aria-label={label}>
      <button type="button" className="a2-stepper__knob" aria-label="less" disabled={value <= min} {...knob(-1)}>
        <Icon.minus />
      </button>
      <span className="a2-stepper__val" ref={valRef} aria-live="polite">
        {coin && <Coin size={size === "sm" ? 18 : 24} />}{format ? format(value) : value.toLocaleString()}
      </span>
      <button type="button" className="a2-stepper__knob" aria-label="more" disabled={value >= max} {...knob(1)}>
        <Icon.plus />
      </button>
    </div>
  );
}

/* ───────── gauges ───────── */

/** A horizontal bar: patience, progress, effort. */
export function Meter({ value, max = 1, tone, size, label, className }: {
  value: number; max?: number; tone?: "gold" | "terra" | "forest" | "rose"; size?: "lg"; label?: string; className?: string;
}) {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div className={cx("a2-meter", tone && `a2-meter--${tone}`, size && `a2-meter--${size}`, className)}
         role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <i style={{ width: `${pct * 100}%` }} />
    </div>
  );
}

/* ───────── money ───────── */

/** Coin + number, inheriting font size: <Price value={149} />. */
export function Price({ value, tone, className, children }: {
  value: number | string; tone?: "up" | "down"; className?: string; children?: React.ReactNode;
}) {
  return (
    <span className={cx("a2-price", tone && `a2-price--${tone}`, className)}>
      <img className="a2-coin" src="/assets/ui/coin.png" alt="" style={{ width: "0.82em", height: "0.82em" }} draggable={false} />
      {typeof value === "number" ? value.toLocaleString() : value}{children}
    </span>
  );
}

/** The paper price tag with its punched hole. */
export function PriceTag({ value, size, tilt = -3, className, children }: {
  value: number | string; size?: "sm" | "lg"; tilt?: number; className?: string; children?: React.ReactNode;
}) {
  return (
    <span className={cx("a2-pricetag-wrap", className)} style={{ transform: tilt ? `rotate(${tilt}deg)` : undefined }}>
      <span className={cx("a2-pricetag", size && `a2-pricetag--${size}`)}>
        <img src="/assets/ui/coin.png" alt="" draggable={false} />
        {typeof value === "number" ? value.toLocaleString() : value}{children}
      </span>
    </span>
  );
}

/* ───────── people ───────── */

const SEAL_HUES = ["#2D4A3A", "#8E4226", "#5E8CA3", "#86304A", "#8F6A16", "#4C6339", "#5E4630", "#6B4E8A"];

function hueFor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return SEAL_HUES[h % SEAL_HUES.length];
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** A face. With `src` it shows the painting; without, a wax seal with the
    person's initials in a colour that is stable for their name. `ring` (0..1)
    draws the gold rank-progress ring used in the HUD. */
export function Portrait({ name, src, size = 40, ring, badge, className, onClick }: {
  name: string; src?: string | null; size?: number;
  /** progress toward the next rank, 0..1; omit for a plain face */
  ring?: number;
  /** a tiny label on the corner (a rank numeral, a house initial) */
  badge?: React.ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  const seal = !src || failed;
  const style = { "--size": `${size}px`, "--ring": ring == null ? 0 : Math.max(0, Math.min(1, ring)), "--hue": hueFor(name) } as React.CSSProperties;
  const inner = (
    <>
      {ring != null && <span className="a2-portrait__ring" />}
      <span className={cx("a2-portrait__face", seal && "is-seal")}>
        {seal ? <b>{initials(name)}</b> : <img src={src!} alt="" onError={() => setFailed(true)} draggable={false} />}
      </span>
      {badge != null && <span className="a2-portrait__pip">{badge}</span>}
    </>
  );
  const cls = cx("a2-portrait", ring == null && "a2-portrait--plain", className);
  return onClick
    ? <button type="button" className={cls} style={style} aria-label={name} onClick={onClick}>{inner}</button>
    : <span className={cls} style={style} role="img" aria-label={name}>{inner}</span>;
}

/* ───────── states ───────── */

/** A friendly nothing-here panel. `art` is an /assets path. */
export function Empty({ art = "/assets/pip/pip_idle.png", title, children, action }: {
  art?: string; title: string; children?: React.ReactNode; action?: React.ReactNode;
}) {
  return (
    <div className="a2-empty">
      <Art src={art} />
      <h3>{title}</h3>
      {children && <p>{typeof children === "string" ? plainMessage(children) : children}</p>}
      {action}
    </div>
  );
}

/** Pip bobbing while something loads. */
export function Loading({ label = "One moment" }: { label?: string }) {
  return (
    <div className="a2-loading" role="status">
      <Art src="/assets/pip/pip_idle.png" />
      <span>{label}</span>
      <span className="a2-loading__dots"><i /><i /><i /></span>
    </div>
  );
}

/** A labelled text field. For words only: prices and quantities use Stepper. */
export function Field({ label, className, ...rest }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={cx("a2-field", className)}>
      <span>{label}</span>
      <input className="a2-input" {...rest} />
    </label>
  );
}
