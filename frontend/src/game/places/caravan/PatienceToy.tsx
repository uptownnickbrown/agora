/* Patience you can see. Each traveller keeps a different thing on the
   bargaining table, and it runs down as their patience does: Mirela's
   sandglass, Old Tam's mug of tea, the sun Sable keeps checking, Grandmother
   Vex's ball of yarn, Brother Alms's candle. The pips underneath give the
   exact count; the object gives the feeling. Drawn, not painted: there is no
   art for these on disk, and they have to move. */
import React from "react";
import { cx } from "../../../ui";
import type { Toy } from "./personas";

const INK = "#3B3023";
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function Hourglass({ f }: { f: number }) {
  // top bulb sand: a wedge that shrinks; bottom pile: a mound that grows
  const top = lerp(27, 12, f);            // sand surface in the top bulb
  const pile = lerp(44.5, 33, 1 - f);     // top of the mound in the bottom bulb
  return (
    <g>
      <defs>
        <clipPath id="cvp-hg-top"><path d="M17 11 H39 C39 21 30 25 28.6 28 H27.4 C26 25 17 21 17 11 Z" /></clipPath>
        <clipPath id="cvp-hg-bot"><path d="M27.4 28 H28.6 C30 31 39 35 39 45 H17 C17 35 26 31 27.4 28 Z" /></clipPath>
      </defs>
      <path d="M17 11 H39 C39 21 30 25 28.6 28 C30 31 39 35 39 45 H17 C17 35 26 31 27.4 28 C26 25 17 21 17 11 Z" fill="#FDF8E9" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
      <g clipPath="url(#cvp-hg-top)"><rect className="a2-cvp-toy__lvl" x="15" y={top} width="26" height="20" fill="#E3B453" /></g>
      <g clipPath="url(#cvp-hg-bot)"><path className="a2-cvp-toy__lvl" d={`M15 46 L15 ${pile + 6} Q28 ${pile - 5} 41 ${pile + 6} L41 46 Z`} fill="#E3B453" /></g>
      {f > 0 && <line className="a2-cvp-toy__stream" x1="28" y1="27" x2="28" y2="44" stroke="#C99635" strokeWidth="1.6" strokeDasharray="2 3" />}
      <rect x="13" y="7" width="30" height="5" rx="2.5" fill="#8A6A48" stroke={INK} strokeWidth="2" />
      <rect x="13" y="44" width="30" height="5" rx="2.5" fill="#8A6A48" stroke={INK} strokeWidth="2" />
    </g>
  );
}

function Mug({ f }: { f: number }) {
  const lvl = lerp(45, 21, f);
  return (
    <g>
      <defs><clipPath id="cvp-mug"><path d="M13 19 H37 V40 Q37 47 30 47 H20 Q13 47 13 40 Z" /></clipPath></defs>
      <path d="M37 24 H40 Q46 24 46 30.5 Q46 37 40 37 H37" fill="none" stroke={INK} strokeWidth="5" strokeLinecap="round" />
      <path d="M37 24 H40 Q46 24 46 30.5 Q46 37 40 37 H37" fill="none" stroke="#B9CBA4" strokeWidth="2" strokeLinecap="round" />
      <path d="M13 19 H37 V40 Q37 47 30 47 H20 Q13 47 13 40 Z" fill="#FDF8E9" />
      <g clipPath="url(#cvp-mug)"><rect className="a2-cvp-toy__lvl" x="11" y={lvl} width="28" height="30" fill="#B8763A" /><rect className="a2-cvp-toy__lvl" x="11" y={lvl} width="28" height="2.5" fill="#D99A56" /></g>
      <path d="M13 19 H37 V40 Q37 47 30 47 H20 Q13 47 13 40 Z" fill="none" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
      <path d="M13 19 H37" stroke="#7A9460" strokeWidth="4" strokeLinecap="round" />
      {f > 0.15 && (
        <g className="a2-cvp-toy__steam" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity={0.35 + f * 0.55}>
          <path d="M19 14 q-3 -3 0 -6 q3 -3 0 -6" /><path d="M26 14 q-3 -3 0 -6 q3 -3 0 -6" />{f > 0.5 && <path d="M33 14 q-3 -3 0 -6 q3 -3 0 -6" />}
        </g>
      )}
    </g>
  );
}

function Sun({ f }: { f: number }) {
  // fills the whole disc: a little window of sky, with the sun sliding down behind the hills
  const t = 1 - f;
  const cy = lerp(17, 43, t), cx_ = lerp(20, 34, t);
  const sky = t < 0.4 ? "#BFE0EC" : t < 0.75 ? "#F7D9A8" : "#EE9F78";
  return (
    <g>
      <rect className="a2-cvp-toy__sky" x="-2" y="-2" width="60" height="60" fill={sky} />
      <g className="a2-cvp-toy__lvl" style={{ transform: `translate(${cx_}px, ${cy}px)` }}>
        <g className="a2-cvp-toy__rays" stroke="#E8A52C" strokeWidth="2.4" strokeLinecap="round">
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <line key={a} x1="0" y1="-12.5" x2="0" y2="-16.5" transform={`rotate(${a})`} />)}
        </g>
        <circle r="9" fill="#F7C948" stroke={INK} strokeWidth="2" />
      </g>
      <path d="M-4 46 Q10 30 24 42 Q36 31 60 44 V60 H-4 Z" fill="#6E8A56" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
      <path d="M-4 52 Q16 42 34 50 Q46 46 60 52 V60 H-4 Z" fill="#587345" />
    </g>
  );
}

function Yarn({ f }: { f: number }) {
  const r = lerp(6, 15, f);
  const cx_ = 25, cy = 46 - r;
  return (
    <g>
      {/* the loose end, longer as the ball runs down */}
      <path d={`M${cx_ + r * 0.5} ${cy + r * 0.8} Q${lerp(46, 40, f)} 52 ${lerp(50, 46, f)} ${lerp(40, 44, f)} Q${lerp(52, 48, f)} ${lerp(33, 40, f)} ${lerp(45, 44, f)} ${lerp(31, 39, f)}`} fill="none" stroke="#B5485D" strokeWidth="2.2" strokeLinecap="round" />
      {/* two needles stuck through the ball */}
      <g className="a2-cvp-toy__lvl" style={{ transform: `translate(${cx_}px, ${cy}px)` }}>
        <line x1={-r * 0.2} y1={r * 0.2} x2={r + 9} y2={-r - 9} stroke={INK} strokeWidth="4.4" strokeLinecap="round" />
        <line x1={-r * 0.2} y1={r * 0.2} x2={r + 9} y2={-r - 9} stroke="#EBDDBB" strokeWidth="2.2" strokeLinecap="round" />
        <circle cx={r + 9} cy={-r - 9} r="2.8" fill="#D9A93F" stroke={INK} strokeWidth="1.6" />
        <circle r={r} fill="#C9596F" stroke={INK} strokeWidth="2" />
        <g fill="none" stroke="#8F2F45" strokeWidth="1.5" strokeLinecap="round" opacity=".85">
          <path d={`M${-r * 0.82} ${-r * 0.35} Q0 ${-r * 0.95} ${r * 0.82} ${-r * 0.3}`} />
          <path d={`M${-r * 0.95} ${r * 0.15} Q0 ${-r * 0.4} ${r * 0.95} ${r * 0.2}`} />
          <path d={`M${-r * 0.75} ${r * 0.6} Q0 ${r * 0.15} ${r * 0.7} ${r * 0.65}`} />
          <path d={`M${-r * 0.35} ${-r * 0.9} Q${r * 0.55} 0 ${-r * 0.1} ${r * 0.95}`} />
        </g>
        <line x1={r * 0.15} y1={-r * 0.1} x2={-r - 6} y2={-r - 10} stroke={INK} strokeWidth="4.4" strokeLinecap="round" />
        <line x1={r * 0.15} y1={-r * 0.1} x2={-r - 6} y2={-r - 10} stroke="#EBDDBB" strokeWidth="2.2" strokeLinecap="round" />
        <circle cx={-r - 6} cy={-r - 10} r="2.8" fill="#D9A93F" stroke={INK} strokeWidth="1.6" />
      </g>
    </g>
  );
}

function Candle({ f }: { f: number }) {
  const h = lerp(5, 27, f);
  const top = 43 - h;
  return (
    <g>
      <ellipse cx="28" cy="45" rx="15" ry="4.5" fill="#B88A3C" stroke={INK} strokeWidth="2" />
      <g className="a2-cvp-toy__lvl">
        <rect x="21" y={top} width="14" height={h + 1} rx="2.5" fill="#FDF3D3" stroke={INK} strokeWidth="2" />
        <path d={`M22 ${top + 2} q2.5 6 5 1`} fill="#F3E3B0" stroke="none" />
        <line x1="28" y1={top} x2="28" y2={top - 3} stroke={INK} strokeWidth="1.6" strokeLinecap="round" />
        {f > 0 ? (
          <g className="a2-cvp-toy__flame" style={{ transformOrigin: `28px ${top - 2}px` }}>
            <path d={`M28 ${top - 15} C34 ${top - 8} 33 ${top - 1} 28 ${top - 1} C23 ${top - 1} 22 ${top - 8} 28 ${top - 15} Z`} fill="#F2A63A" stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
            <path d={`M28 ${top - 9} C30.5 ${top - 6} 30 ${top - 2.5} 28 ${top - 2.5} C26 ${top - 2.5} 25.5 ${top - 6} 28 ${top - 9} Z`} fill="#FFE9A6" />
          </g>
        ) : (
          <path className="a2-cvp-toy__steam" d={`M28 ${top - 5} q-4 -4 0 -8 q4 -4 0 -8`} fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity=".7" />
        )}
      </g>
    </g>
  );
}

const DRAW: Record<Toy, (p: { f: number }) => React.ReactElement> = { hourglass: Hourglass, mug: Mug, sun: Sun, yarn: Yarn, candle: Candle };

export const PatienceToy = React.forwardRef<HTMLDivElement, { toy: Toy; left: number; max: number; name: string; beat?: number; gone?: boolean }>(
  function PatienceToy({ toy, left, max, name, beat = 0, gone }, ref) {
    const f = Math.max(0, Math.min(1, left / Math.max(1, max)));
    const Draw = DRAW[toy];
    return (
      <div ref={ref} className={cx("a2-cvp-toy", left <= 1 && !gone && "is-low", gone && "is-gone")} role="img"
           aria-label={gone ? `${name}: patience gone` : `${name}: ${left} of ${max} patience left`}>
        <div className={cx("a2-cvp-toy__disc", `is-${toy}`)} key={beat}>
          <svg viewBox="0 0 56 56" width="56" height="56" aria-hidden="true">{Draw({ f })}</svg>
        </div>
        <div className="a2-cvp-toy__pips" aria-hidden="true">
          {Array.from({ length: max }, (_, i) => <i key={i} className={i < left ? "" : "is-spent"} />)}
        </div>
        <small>Patience</small>
      </div>
    );
  });
