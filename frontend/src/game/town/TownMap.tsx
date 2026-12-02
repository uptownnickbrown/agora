/* TownMap: the hub painting as the stage. Ten hotspots with painted name
   plaques and live badges, ambient life that suits a painting, and a soft
   crossfade when the town repaints itself.

   It is a pure component (variant + badges in, onPick out) so the Lab can
   mount all eight repaints from fixtures. TownView wires it to the store. */
import React, { useEffect, useRef, useState } from "react";
import { haptic, reducedMotion, sfx } from "../../juice";
import { capCount, cx } from "../../ui";
import { BadgeView, portraitUrl } from "../model";
import { MAP_PLACES, PlaceId, TOWN_ASPECT, townArt, TownVariant } from "../places";
import "./town.css";
import "./project.css";

/* Ambient anchors, as fractions of the painting (x of width, y of height). */
const CHIMNEYS: [number, number][] = [[0.312, 0.176], [0.229, 0.352]];
const GLINTS: [number, number, number][] = [
  [0.03, 0.872, 3.4], [0.05, 0.968, 4.4], [0.2, 0.984, 3.9], [0.425, 0.982, 5.1],
  [0.7, 0.974, 3.2], [0.775, 0.99, 4.7], [0.13, 0.905, 5.6], [0.545, 0.962, 4.1],
];
const LAMPS: [number, number, number][] = [
  [0.59, 0.297, 2.6], [0.78, 0.543, 3.1], [0.028, 0.66, 2.9], [0.264, 0.738, 2.3],
  [0.428, 0.777, 3.4], [0.5, 0.8, 2.7], [0.222, 0.48, 3.8], [0.139, 0.582, 3.0],
  [0.312, 0.492, 2.8], [0.285, 0.268, 3.3], [0.618, 0.14, 3.6], [0.84, 0.117, 2.5],
  [0.875, 0.229, 3.2], [0.437, 0.453, 2.9], [0.708, 0.727, 2.4], [0.785, 0.766, 3.5],
  [0.833, 0.716, 2.8], [0.896, 0.744, 3.1],
];
const STARS: [number, number, number][] = [
  [0.06, 0.018, 2.8], [0.17, 0.045, 3.6], [0.3, 0.014, 4.2], [0.41, 0.036, 3.1], [0.63, 0.012, 3.9],
  [0.72, 0.04, 2.6], [0.93, 0.022, 4.4], [0.97, 0.075, 3.3], [0.52, 0.02, 3.0], [0.22, 0.012, 4.8],
];
const BIRDS: { x: number; y: number; dx: number; dy: number; rx: string; ry: string; s: number }[] = [
  { x: 0.7, y: 0.07, dx: 14, dy: 6.5, rx: "420%", ry: "130%", s: 1 },
  { x: 0.4, y: 0.045, dx: 19, dy: 8, rx: "620%", ry: "90%", s: 0.8 },
  { x: 0.82, y: 0.3, dx: 11, dy: 5, rx: "260%", ry: "170%", s: 0.9 },
];
const FESTIVAL_COLORS = ["#C4633E", "#D9A93F", "#7A9460", "#B5485D", "#5E8CA3", "#F3D683"];

const pct = (v: number) => `${v * 100}%`;

function Ambient({ variant }: { variant: TownVariant }) {
  const lit = variant === "night" || variant === "dusk";
  const birds = variant !== "night" && variant !== "rain" && variant !== "smog";
  return (
    <div className="a2-map__ambient" aria-hidden="true">
      {(variant === "day" || variant === "festival" || variant === "tournament" || variant === "drought") && (
        <>
          <div className="a2-amb-cloud" style={{ left: 0, top: "12%" }} />
          <div className="a2-amb-cloud" style={{ left: 0, top: "58%", animationDelay: "-34s", animationDuration: "92s" }} />
        </>
      )}
      {CHIMNEYS.map(([x, y], c) =>
        [0, 1, 2, 3].map((k) => (
          <div key={`s${c}-${k}`} className="a2-amb-smoke"
               style={{ left: pct(x), top: pct(y), animationDelay: `${-(k * 1.75 + c * 0.9)}s` }} />
        )))}
      {GLINTS.map(([x, y, d], i) => (
        <div key={`g${i}`} className="a2-amb-glint"
             style={{ left: pct(x), top: pct(y), "--d": `${d}s`, animationDelay: `${-(i * 0.7)}s` } as React.CSSProperties} />
      ))}
      {birds && BIRDS.map((b, i) => (
        <div key={`b${i}`} className="a2-amb-bird"
             style={{ left: pct(b.x), top: pct(b.y), width: `${2.4 * b.s}%`, "--dx": `${b.dx}s`, "--dy": `${b.dy}s`, "--rx": b.rx, "--ry": b.ry, animationDelay: `${-i * 4}s` } as React.CSSProperties}>
          <span>
            <svg viewBox="0 0 24 12"><path d="M1 9 Q6 1 12 8 Q18 1 23 9" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
        </div>
      ))}
      {lit && LAMPS.map(([x, y, d], i) => (
        <div key={`l${i}`} className="a2-amb-lamp"
             style={{ left: pct(x), top: pct(y), "--d": `${d}s`, animationDelay: `${-(i * 0.37)}s`, opacity: variant === "dusk" ? 0.55 : undefined } as React.CSSProperties} />
      ))}
      {variant === "night" && STARS.map(([x, y, d], i) => (
        <div key={`st${i}`} className="a2-amb-star"
             style={{ left: pct(x), top: pct(y), "--d": `${d}s`, animationDelay: `${-(i * 0.45)}s` } as React.CSSProperties} />
      ))}
      {variant === "rain" && (<><div className="a2-amb-rain" /><div className="a2-amb-rain" /></>)}
      {variant === "smog" && (
        <>
          <div className="a2-amb-haze" style={{ top: "8%" }} />
          <div className="a2-amb-haze" style={{ top: "38%", "--d": "52s", animationDelay: "-20s" } as React.CSSProperties} />
          <div className="a2-amb-haze" style={{ top: "66%", "--d": "44s", animationDelay: "-9s" } as React.CSSProperties} />
        </>
      )}
      {(variant === "festival" || variant === "tournament") && Array.from({ length: 14 }, (_, i) => (
        <div key={`m${i}`} className="a2-amb-mote"
             style={{ left: pct(0.08 + ((i * 0.071) % 0.86)), top: pct(0.02 + ((i * 0.053) % 0.5)), background: FESTIVAL_COLORS[i % FESTIVAL_COLORS.length], "--d": `${7 + (i % 5) * 1.3}s`, animationDelay: `${-(i * 0.9)}s` } as React.CSSProperties} />
      ))}
    </div>
  );
}

/** The painting with a crossfade: the new repaint fades in over the old. */
function Paint({ variant, lit }: { variant: TownVariant; lit?: boolean }) {
  const src = townArt(variant, false, lit);
  const [layers, setLayers] = useState<{ v: string; id: number }[]>([{ v: src, id: 0 }]);
  const seq = useRef(1);
  useEffect(() => {
    setLayers((ls) => (ls[ls.length - 1].v === src ? ls : [...ls.slice(-1), { v: src, id: seq.current++ }]));
  }, [src]);
  return (
    <div className="a2-map__paint">
      {layers.map((l, i) => (
        <img key={l.id} src={l.v} alt="" draggable={false}
             className={i > 0 ? "is-in" : undefined}
             onAnimationEnd={() => setLayers((ls) => (ls.length > 1 && ls[ls.length - 1].id === l.id ? ls.slice(-1) : ls))} />
      ))}
    </div>
  );
}

/* Classmates out and about: where the cobbles are, as [x0, y0, x1, y1] fractions. */
const WALKS: [number, number, number, number][] = [
  [0.4, 0.62, 0.58, 0.69], [0.58, 0.6, 0.45, 0.59], [0.27, 0.575, 0.37, 0.63], [0.58, 0.69, 0.66, 0.73],
];

export type Folk = { name: string; portrait?: string | null };

/** The top of the class strolling the square. Decorative, and honest: it is
    simply the first few names on the standings, nobody invented. */
function Milling({ folk }: { folk: Folk[] }) {
  return (
    <div className="a2-map__folk" aria-hidden="true">
      {folk.slice(0, WALKS.length).map((f, i) => {
        const [x0, y0, x1, y1] = WALKS[i];
        const src = portraitUrl(f.portrait);
        return (
          <div key={f.name} className="a2-walker" title={`${f.name} is out and about`}
               style={{ left: pct(x0), top: pct(y0), "--dx": `${(x1 - x0) * 100}cqw`, "--dy": `${(y1 - y0) * TOWN_ASPECT * 100}cqw`, "--t": `${24 + i * 5}s`, animationDelay: `${-i * 7}s` } as React.CSSProperties}>
            <span className="a2-walker__step" style={{ animationDelay: `${-i * 0.3}s` }}>
              {src ? <img src={src} alt="" draggable={false} /> : <b>{f.name.slice(0, 1)}</b>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export type TownMapProps = {
  variant: TownVariant;
  badges?: Partial<Record<PlaceId, BadgeView>>;
  /** per place: a token that changes when its badge changes (the badge pulses once) */
  pulse?: Partial<Record<PlaceId, number>>;
  onPick?: (place: PlaceId, el: HTMLElement) => void;
  /** places drawn with a quiet plaque (not open yet) */
  quiet?: PlaceId[];
  /** turn off ambient motion (thumbnails in the Lab) */
  still?: boolean;
  className?: string;
  style?: React.CSSProperties;
  /** classmates to show strolling in the square (decorative) */
  folk?: Folk[];
  /** the class's lighthouse is built and lit: it is painted on the point, and its lamp turns */
  lit?: boolean;
  children?: React.ReactNode;
};

export function TownMap({ variant, badges = {}, pulse = {}, onPick, quiet = [], still, folk = [], lit, className, style, children }: TownMapProps) {
  const ref = useRef<HTMLDivElement>(null);

  // A whisper of parallax for mice; phones get the breathing only.
  useEffect(() => {
    const el = ref.current;
    if (!el || still || reducedMotion() || !window.matchMedia("(hover: hover)").matches) return;
    let raf = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        el.style.setProperty("--px", String(Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2))));
        el.style.setProperty("--py", String(Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - 0.5) * 2))));
      });
    };
    const leave = () => { el.style.setProperty("--px", "0"); el.style.setProperty("--py", "0"); };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => { cancelAnimationFrame(raf); el.removeEventListener("pointermove", move); el.removeEventListener("pointerleave", leave); };
  }, [still]);

  return (
    <div ref={ref} className={cx("a2-map", className)} data-variant={variant}
         style={{ backgroundImage: `url(${townArt(variant, true, lit)})`, ...style }}>
      <Paint variant={variant} lit={lit} />
      {!still && <Ambient variant={variant} />}
      {lit && <div className={cx("a2-map__lamp", still && "is-still")} data-dark={variant === "night" || variant === "dusk" || variant === "smog" || variant === "rain" ? "" : undefined} aria-hidden="true"><i /><b /></div>}
      {!still && folk.length > 0 && variant !== "rain" && <Milling folk={folk} />}
      <div className="a2-map__spots">
        {MAP_PLACES.map((p, i) => {
          const s = p.spot!;
          const badge = badges[p.id];
          // The button is a circle over the building; the plaque is placed
          // relative to it (the button is 2r wide, and square).
          const side = s.r * 2;
          const lx = 50 + ((s.lx - s.x) / side) * 100;
          const ly = 50 + (((s.ly - s.y) * TOWN_ASPECT) / side) * 100;
          return (
            <button key={p.id} type="button" className="a2-spot" data-place={p.id}
                    style={{ left: pct(s.x), top: pct(s.y), width: pct(side), "--i": i } as React.CSSProperties}
                    aria-label={badge ? `${p.name}. ${badge.hint}` : p.name}
                    title={badge?.hint}
                    onPointerDown={() => { sfx.play("tap", { n: i % 5 }); haptic("tap"); }}
                    onClick={(e) => onPick?.(p.id, e.currentTarget)}>
              <span className={cx("a2-spot__plaque", quiet.includes(p.id) && "is-quiet")} style={{ left: `${lx}%`, top: `${ly}%` }}>
                <i className="a2-spot__hit" aria-hidden="true" />
                {p.short}
                {badge && (
                  <span key={pulse[p.id] || 0} className={cx("a2-spot__badge", pulse[p.id] ? "is-pulse" : null, badge.tone !== "terra" && `a2-spot__badge--${badge.tone}`, badge.count == null && "a2-spot__badge--dot")}>
                    {capCount(badge.count)}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {children}
    </div>
  );
}
