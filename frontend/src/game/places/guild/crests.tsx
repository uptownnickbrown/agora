/* The six house crests, drawn in line so they sit on a banner in any colour.
   (No painted crests exist yet, and an emoji is never an icon.) */
import React from "react";
import { cx } from "../../../ui";
import type { HouseInfo } from "./types";

const P: Record<string, React.ReactNode> = {
  lantern: <><path d="M9 4.5h6M12 2.5v2" /><path d="M8 7h8l1 10H7z" /><path d="M7 20h10" /><path d="M12 10.5c1.6 1.3 1.8 3 0 4.3-1.8-1.3-1.6-3 0-4.3z" fill="currentColor" stroke="none" /></>,
  anchor: <><circle cx="12" cy="5.2" r="2" /><path d="M12 7.2V20M8.5 11h7" /><path d="M4.5 14c0 3.6 3.4 6 7.5 6s7.5-2.4 7.5-6" /><path d="M3 15l1.5-1.5L6 15M18 15l1.5-1.5L21 15" /></>,
  quill: <><path d="M19.5 3.5C12 4 7.5 8.5 7 15l-2.5 5.5" /><path d="M19.5 3.5c0 6-3.5 11-10 11.5" /><path d="M10 11l5-1M9 14l5.5-1.2" /></>,
  ledger: <><path d="M5 4.5h11a2 2 0 0 1 2 2V20H7a2 2 0 0 1-2-2z" /><path d="M5 18a2 2 0 0 1 2-2h11" /><path d="M9 8.5h6M9 11.5h4" /></>,
  compass: <><circle cx="12" cy="12" r="8.5" /><path d="M15.5 8.5l-2 5-5 2 2-5z" fill="currentColor" /><path d="M12 3.5v1.5M12 19v1.5M3.5 12H5M19 12h1.5" /></>,
  bellows: <><path d="M5 6c3-2.5 9-2.5 12.5 1l-2 9.5c-3 1.3-7 1.3-10.5-.5z" /><path d="M17.5 7l3.5-1.5.5 2.5-3.5 1.2" /><path d="M7.5 7.5l-.2 9" /><path d="M5 17.5l-2 3" /></>,
};

export function Crest({ k, size = 28, className }: { k: string; size?: number; className?: string }) {
  return (
    <svg className={cx("a2-crest", className)} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {P[k] ?? P.ledger}
    </svg>
  );
}

/** A hanging banner in the house colour. */
export function Banner({ house, size = "md", on, onClick, you, children }: {
  house: Pick<HouseInfo, "key" | "color" | "short">; size?: "sm" | "md"; on?: boolean; onClick?: () => void; you?: boolean; children?: React.ReactNode;
}) {
  const style = { "--house": house.color } as React.CSSProperties;
  const inner = (
    <>
      <span className="a2-banner__cloth"><Crest k={house.key} size={size === "sm" ? 22 : 30} /></span>
      <span className="a2-banner__name">{house.short}{you && <i>you</i>}</span>
      {children}
    </>
  );
  return onClick ? (
    <button type="button" className={`a2-banner a2-banner--${size}${on ? " is-on" : ""}`} style={style} onClick={onClick} aria-pressed={on}>{inner}</button>
  ) : (
    <span className={`a2-banner a2-banner--${size}${on ? " is-on" : ""}`} style={style}>{inner}</span>
  );
}
