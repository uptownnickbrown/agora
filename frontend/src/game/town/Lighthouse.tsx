/* The town project as a drawing: an inked lighthouse that fills with warm stone from the rocks up as the fund rises,
   and lights its lamp once it is built. The same drawing stands on the town map (on the grassy point by the water),
   in the Today tray, in the fund's sheet and on the dawn card, so the class watches one thing grow.

     <Lighthouse pct={64} />            // 64% funded: the tower is two thirds stone, one third scaffold
     <Lighthouse pct={100} lit />       // built and shining

   Pure SVG, no art file: the painted asset pipeline has no lighthouse yet, and this one has to fill by a number. */
import React, { useId } from "react";
import { cx } from "../../ui";
import "./lighthouse.css";

export function Lighthouse({ pct, lit, size = 64, className, still }: {
  pct: number; lit?: boolean; size?: number; className?: string;
  /** no motion (thumbnails, reduced motion is honoured by the stylesheet anyway) */
  still?: boolean;
}) {
  const id = useId().replace(/:/g, "");
  const p = Math.max(0, Math.min(100, pct || 0)) / 100;
  // The tower runs from y=92 (the rocks) to y=34 (the gallery). The stone climbs it as the fund fills.
  const top = 34, base = 92;
  const fillY = base - (base - top) * p;
  const tower = "M19 92 L24 34 L44 34 L49 92 Z";
  return (
    <svg className={cx("a2-lh", lit && "is-lit", still && "is-still", className)} viewBox="0 0 68 104" width={size} height={size * (104 / 68)}
         role="img" aria-label={lit ? "The lighthouse, lit" : `The lighthouse, ${Math.round(p * 100)}% funded`}>
      <defs>
        <clipPath id={`lh-t-${id}`}><path d={tower} /></clipPath>
        <linearGradient id={`lh-s-${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#F4E6C8" /><stop offset=".55" stopColor="#FFF6E0" /><stop offset="1" stopColor="#D9C29A" />
        </linearGradient>
        <radialGradient id={`lh-g-${id}`} cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#FFF6D2" /><stop offset=".45" stopColor="#F3D683" stopOpacity=".8" /><stop offset="1" stopColor="#F3D683" stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* the beam and the glow, once lit */}
      {lit && (
        <g className="a2-lh__beam">
          <circle cx="34" cy="24" r="30" fill={`url(#lh-g-${id})`} />
          <path d="M34 24 L-6 10 L-6 34 Z M34 24 L74 10 L74 34 Z" fill="#FFF3C4" opacity=".55" />
        </g>
      )}
      {/* rocks */}
      <path d="M8 96 Q12 88 20 90 Q26 86 34 89 Q42 86 48 90 Q56 88 60 96 Z" fill="#9A8A74" stroke="#3F2E1F" strokeWidth="2.2" strokeLinejoin="round" />
      {/* the unbuilt tower: scaffold poles and a pale outline */}
      <path d={tower} fill="rgba(255, 246, 224, .35)" stroke="#3F2E1F" strokeWidth="2" strokeDasharray="4 3" strokeLinejoin="round" />
      <g stroke="#7A5B3C" strokeWidth="1.6" opacity=".75">
        <path d="M16 92 L22 34 M52 92 L46 34" />
        <path d="M18 74 L50 74 M20 56 L48 56 M22 40 L46 40" />
      </g>
      {/* the stone, rising */}
      <g clipPath={`url(#lh-t-${id})`}>
        <rect className="a2-lh__fill" x="0" y={fillY} width="68" height={base - fillY + 2} fill={`url(#lh-s-${id})`} />
        <g className="a2-lh__fill" fill="#C4633E" opacity=".9">
          <rect x="0" y="78" width="68" height="7" style={{ opacity: p >= 0.2 ? 1 : 0 }} />
          <rect x="0" y="58" width="68" height="7" style={{ opacity: p >= 0.55 ? 1 : 0 }} />
          <rect x="0" y="40" width="68" height="6" style={{ opacity: p >= 0.88 ? 1 : 0 }} />
        </g>
        {p > 0 && p < 1 && <rect className="a2-lh__edge" x="0" y={fillY - 1} width="68" height="2.4" fill="#3F2E1F" opacity=".55" />}
      </g>
      {p > 0 && <path d={tower} fill="none" stroke="#3F2E1F" strokeWidth="2.4" strokeLinejoin="round" clipPath={`url(#lh-t-${id})`} />}
      {/* the door */}
      {p >= 0.12 && <path d="M30 92 V84 Q34 79 38 84 V92 Z" fill="#5E4630" stroke="#3F2E1F" strokeWidth="1.6" />}
      {/* gallery, lantern room and cap: drawn only once the stone reaches them */}
      <g className="a2-lh__head" style={{ opacity: p >= 1 || lit ? 1 : 0.28 }}>
        <rect x="20" y="31" width="28" height="4" rx="1.5" fill="#5E4630" stroke="#3F2E1F" strokeWidth="1.8" />
        <rect x="26" y="18" width="16" height="13" rx="2" fill={lit ? "#FFE9A6" : "#BFD3D6"} stroke="#3F2E1F" strokeWidth="2" />
        <path d="M30 18 V31 M34 18 V31 M38 18 V31" stroke="#3F2E1F" strokeWidth="1.1" opacity=".6" />
        <path d="M23 19 L34 8 L45 19 Z" fill="#C4633E" stroke="#3F2E1F" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="34" cy="7" r="2.2" fill="#D9A93F" stroke="#3F2E1F" strokeWidth="1.4" />
      </g>
    </svg>
  );
}
