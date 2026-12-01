/* The FX layer: coins that fly to the purse, bursts, floating text, shake.
   <FxLayer/> is mounted ONCE by the shell (and by the Lab); everything else
   calls the imperative `fx` API from event handlers:

     fx.coins({ from: e, amount: 150 });          // fly to the purse in the HUD
     fx.burst({ at: buttonEl });                  // gold sparks
     fx.floatText({ at: el, text: "+150", tone: "gain", coin: true });
     fx.shake();                                  // nudge the whole stage
     fx.confetti();                               // the big one

   A "point" (from / to / at) can be an Element, a mouse or pointer event, an
   {x, y} in viewport pixels, or the name of a registered target: any element
   with `data-fx-target="purse"` (the HUD registers "purse", "effort" and
   "streak"). Amounts shown must be amounts the server returned; fx never
   changes a balance, it only performs one.

   Everything is plain DOM + Web Animations on a fixed, pointer-events:none
   layer, so it costs nothing while idle and never blocks a tap. */
import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { haptic } from "./haptics";
import { clamp, reducedMotion, timeScale } from "./motion";
import { sfx } from "./sfx";
import "./fx.css";

export type FxPoint =
  | Element
  | { x: number; y: number }
  | { clientX: number; clientY: number }
  | { currentTarget: EventTarget | null }
  | string
  | null
  | undefined;

const COIN_SRC = "/assets/ui/coin.png";
const SPARK_COLORS = ["#F3D683", "#D9A93F", "#FFF6D2", "#C4633E"];
const CONFETTI_COLORS = ["#C4633E", "#7A9460", "#D9A93F", "#B5485D", "#AECBD8", "#F3D683"];

let layer: HTMLDivElement | null = null;

function target(name: string): Element | null {
  // The last match wins, so a moment can register a nearer purse than the HUD.
  const all = document.querySelectorAll(`[data-fx-target="${name}"]`);
  for (let i = all.length - 1; i >= 0; i--) {
    const r = all[i].getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return all[i];
  }
  return null;
}

/** Resolve any FxPoint to viewport pixels (null when it cannot be found). */
export function pointOf(p: FxPoint): { x: number; y: number } | null {
  if (p == null) return null;
  if (typeof p === "string") return pointOf(target(p));
  if (p instanceof Element) {
    const r = p.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  if ("x" in p && "y" in p) return { x: p.x, y: p.y };
  if ("clientX" in p && typeof p.clientX === "number" && (p.clientX !== 0 || p.clientY !== 0)) {
    return { x: p.clientX, y: p.clientY };
  }
  if ("currentTarget" in p && p.currentTarget instanceof Element) return pointOf(p.currentTarget);
  return null;
}

function elementOf(p: FxPoint): Element | null {
  if (typeof p === "string") return target(p);
  if (p instanceof Element) return p;
  return null;
}

function mk<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}

function restart(el: Element, cls: string) {
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
}

/** A quick scale pop on any element (a chip receiving coins, a ticked errand). */
function bump(p: FxPoint) {
  const el = elementOf(p);
  if (el) restart(el, "a2-bump");
}

type FlyOpts = {
  /** image to throw */
  src: string;
  from: FxPoint;
  to: FxPoint;
  /** how many copies (default 1) */
  n?: number;
  size?: number;
  /** random scatter around the start, px */
  spread?: number;
  /** flight time per item, ms */
  dur?: number;
  /** arc height, px */
  arc?: number;
  /** gap between launches, ms */
  stagger?: number;
  delay?: number;
  spin?: number;
  /** called as each one lands, with its index */
  onLand?: (i: number) => void;
  /** called once after the last one lands */
  onDone?: () => void;
};

/** Throw images along an arc from one point to another. */
function fly({ src, from, to, n = 1, size = 26, spread = 26, dur = 560, arc = 70, stagger = 45,
               delay = 0, spin = 360, onLand, onDone }: FlyOpts) {
  const a = pointOf(from), b = pointOf(to);
  if (!layer || !a || !b || reducedMotion()) {
    for (let i = 0; i < n; i++) onLand?.(i);
    onDone?.();
    return;
  }
  let landed = 0;
  for (let i = 0; i < n; i++) {
    const c = mk("img", "a2-fx-fly");
    c.src = src;
    c.alt = "";
    c.style.width = `${size}px`;
    c.style.height = `${size}px`;
    layer.appendChild(c);
    const sx = a.x + (Math.random() - 0.5) * spread;
    const sy = a.y + (Math.random() - 0.5) * spread;
    const mx = (sx + b.x) / 2 + (Math.random() - 0.5) * 110;
    const my = Math.min(sy, b.y) - arc * (0.5 + Math.random());
    const frames: Keyframe[] = [];
    const N = 14;
    for (let k = 0; k <= N; k++) {
      const t = k / N, u = 1 - t;
      const x = u * u * sx + 2 * u * t * mx + t * t * b.x;
      const y = u * u * sy + 2 * u * t * my + t * t * b.y;
      const sc = k === 0 ? 0.4 : 1.1 - 0.4 * t;
      frames.push({
        transform: `translate(${x - size / 2}px,${y - size / 2}px) scale(${sc}) rotate(${t * spin}deg)`,
        opacity: k === 0 ? 0 : 1,
      });
    }
    const anim = c.animate(frames, {
      duration: (dur + Math.random() * 160) * timeScale,
      delay: (delay + i * stagger) * timeScale,
      easing: "cubic-bezier(.45,0,.65,1)",
      fill: "both",
    });
    anim.onfinish = () => {
      c.remove();
      onLand?.(i);
      if (++landed === n) onDone?.();
    };
  }
}

type CoinsOpts = {
  /** where the coins come from */
  from: FxPoint;
  /** the server-returned amount; decides how many coins fly and the float text */
  amount: number;
  /** defaults to the purse in the HUD */
  to?: FxPoint;
  /** override the number of coin sprites (default: scaled from amount, 3 to 14) */
  count?: number;
  /** suppress the "+N" float text at the origin */
  quiet?: boolean;
  /** each coin as it lands: `i` of `n` (a staged purse counts up on these) */
  onLand?: (i: number, n: number) => void;
  onDone?: () => void;
};

/** Coins arc from `from` into the purse; each landing ticks, the purse bumps. */
function coins({ from, amount, to = "purse", count, quiet, onLand, onDone }: CoinsOpts) {
  const n = count ?? clamp(Math.round(Math.log2(Math.max(2, Math.abs(amount))) * 1.25), 3, 14);
  const dest = pointOf(to) ? to : null;
  if (!quiet && amount !== 0) {
    floatText({ at: from, text: `${amount > 0 ? "+" : "−"}${Math.abs(amount).toLocaleString()}`, tone: amount > 0 ? "gain" : "loss", coin: true });
  }
  if (!dest || amount <= 0) {
    // Nowhere to fly (or money leaving): a burst and a single tick still sell it.
    if (amount > 0) { burst({ at: from }); sfx.play("coin"); }
    for (let i = 0; i < n; i++) onLand?.(i, n);
    onDone?.();
    return;
  }
  burst({ at: from, n: 8, dist: 46 });
  fly({
    src: COIN_SRC, from, to: dest, n, size: 26, arc: 80, stagger: 55,
    onLand: (i) => {
      sfx.play("coin", { n: i });
      if (i % 2 === 0) haptic("coin");
      bump(dest);
      onLand?.(i, n);
    },
    onDone,
  });
}

type BurstOpts = {
  at: FxPoint;
  n?: number;
  /** travel distance, px */
  dist?: number;
  kind?: "spark" | "dot" | "confetti";
  colors?: string[];
  dur?: number;
};

/** A radial pop of sparks (or dots, or paper confetti) from a point. */
function burst({ at, n = 12, dist = 70, kind = "spark", colors, dur = 620 }: BurstOpts) {
  const p = pointOf(at);
  if (!layer || !p || reducedMotion()) return;
  const palette = colors ?? (kind === "confetti" ? CONFETTI_COLORS : SPARK_COLORS);
  for (let i = 0; i < n; i++) {
    const e = mk("div", `a2-fx-${kind}`);
    e.style.background = palette[i % palette.length];
    layer.appendChild(e);
    const ang = Math.random() * Math.PI * 2;
    const d = dist * (0.45 + Math.random() * 0.75);
    const dx = Math.cos(ang) * d, dy = Math.sin(ang) * d - 18;
    const s = 0.7 + Math.random() * 1.1;
    const fall = kind === "confetti" ? 90 + Math.random() * 80 : 26;
    e.animate(
      [
        { transform: `translate(${p.x - 6}px,${p.y - 6}px) scale(${s}) rotate(0)`, opacity: 1 },
        { transform: `translate(${p.x - 6 + dx}px,${p.y - 6 + dy + fall}px) scale(${kind === "confetti" ? s * 0.8 : 0}) rotate(${(Math.random() - 0.5) * 640}deg)`, opacity: kind === "confetti" ? 0 : 0.9 },
      ],
      { duration: (dur + Math.random() * 250) * (kind === "confetti" ? 1.9 : 1) * timeScale, easing: "cubic-bezier(.15,.7,.3,1)", fill: "both" },
    ).onfinish = () => e.remove();
  }
}

/** Paper confetti across the top of the screen (or from a point). */
function confetti({ at, n = 70 }: { at?: FxPoint; n?: number } = {}) {
  if (!layer || reducedMotion()) return;
  const origin = pointOf(at);
  if (origin) { burst({ at: origin, n, dist: 190, kind: "confetti" }); return; }
  const w = window.innerWidth;
  for (let k = 0; k < 5; k++) {
    burst({ at: { x: w * (0.1 + 0.2 * k), y: window.innerHeight * 0.16 }, n: Math.ceil(n / 5), dist: 170, kind: "confetti" });
  }
}

type FloatOpts = {
  at: FxPoint;
  text: string;
  /** gain: gold with a dark stroke. loss: pale terracotta. star: white on forest. note: a small forest pill. */
  tone?: "gain" | "loss" | "star" | "note";
  /** show the painted coin beside the text */
  coin?: boolean;
  /** rise distance in px (negative is up) */
  dy?: number;
  dur?: number;
};

/** Text that pops, rises and fades: "+150", "Sold out!", "2 stars". */
function floatText({ at, text, tone = "gain", coin, dy = -58, dur = 1100 }: FloatOpts) {
  const p = pointOf(at);
  if (!layer || !p) return;
  const e = mk("div", `a2-fx-float a2-fx-float--${tone}`);
  if (coin) {
    const c = mk("img", "");
    c.src = COIN_SRC; c.alt = "";
    e.appendChild(c);
  }
  e.appendChild(document.createTextNode(text));
  layer.appendChild(e);
  const w = e.offsetWidth, h = e.offsetHeight;
  const x = clamp(p.x - w / 2, 6, window.innerWidth - w - 6);
  const y = Math.max(8 - dy, p.y - h / 2);
  const still = reducedMotion();
  e.animate(
    still
      ? [{ transform: `translate(${x}px,${y + dy * 0.5}px)`, opacity: 0 }, { transform: `translate(${x}px,${y + dy * 0.5}px)`, opacity: 1, offset: 0.15 }, { transform: `translate(${x}px,${y + dy * 0.5}px)`, opacity: 1, offset: 0.8 }, { transform: `translate(${x}px,${y + dy * 0.5}px)`, opacity: 0 }]
      : [
          { transform: `translate(${x}px,${y + 10}px) scale(.4)`, opacity: 0 },
          { transform: `translate(${x}px,${y}px) scale(1.15)`, opacity: 1, offset: 0.16 },
          { transform: `translate(${x}px,${y + dy * 0.7}px) scale(1)`, opacity: 1, offset: 0.75 },
          { transform: `translate(${x}px,${y + dy}px) scale(.95)`, opacity: 0 },
        ],
    { duration: dur * timeScale, easing: "ease-out", fill: "both" },
  ).onfinish = () => e.remove();
}

/** Shake an element, or the whole game stage when called with no argument. */
function shake(p?: FxPoint) {
  const el = p ? elementOf(p) : document.querySelector("[data-fx-stage]");
  if (!el || reducedMotion()) return;
  restart(el, "a2-shake");
  haptic("heavy");
}

/** A soft ring that expands from a point: "something happened here". */
function ring({ at, color = "#F3D683" }: { at: FxPoint; color?: string }) {
  const p = pointOf(at);
  if (!layer || !p || reducedMotion()) return;
  const e = mk("div", "a2-fx-ring");
  e.style.borderColor = color;
  layer.appendChild(e);
  e.animate(
    [
      { transform: `translate(${p.x - 20}px,${p.y - 20}px) scale(.3)`, opacity: 0.95 },
      { transform: `translate(${p.x - 20}px,${p.y - 20}px) scale(2.6)`, opacity: 0 },
    ],
    { duration: 620 * timeScale, easing: "cubic-bezier(.15,.7,.3,1)", fill: "both" },
  ).onfinish = () => e.remove();
}

export const fx = { coins, fly, burst, confetti, floatText, shake, bump, ring, pointOf };

/** Mount once, anywhere. It portals itself to <body>, so it is above every
    other layer (sheets, moments) and never inside a transformed ancestor. */
export function FxLayer() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    layer = ref.current;
    return () => { if (layer === ref.current) layer = null; };
  }, []);
  return createPortal(<div ref={ref} className="a2 a2-fx" aria-hidden="true" />, document.body);
}
