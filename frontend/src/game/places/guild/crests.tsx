/* The six house crests. The painted shields (assets/rank/house_*.webp) hang
   as the banners; the line crests stay as the fallback and for tiny chips.
   (An emoji is never an icon.) */
import React from "react";
import { Art, cx } from "../../../ui";
import type { HouseInfo } from "./types";

const P: Record<string, React.ReactNode> = {
  lantern: <><path d="M9 4.5h6M12 2.5v2" /><path d="M8 7h8l1 10H7z" /><path d="M7 20h10" /><path d="M12 10.5c1.6 1.3 1.8 3 0 4.3-1.8-1.3-1.6-3 0-4.3z" fill="currentColor" stroke="none" /></>,
  anchor: <><circle cx="12" cy="5.2" r="2" /><path d="M12 7.2V20M8.5 11h7" /><path d="M4.5 14c0 3.6 3.4 6 7.5 6s7.5-2.4 7.5-6" /><path d="M3 15l1.5-1.5L6 15M18 15l1.5-1.5L21 15" /></>,
  quill: <><path d="M19.5 3.5C12 4 7.5 8.5 7 15l-2.5 5.5" /><path d="M19.5 3.5c0 6-3.5 11-10 11.5" /><path d="M10 11l5-1M9 14l5.5-1.2" /></>,
  ledger: <><path d="M5 4.5h11a2 2 0 0 1 2 2V20H7a2 2 0 0 1-2-2z" /><path d="M5 18a2 2 0 0 1 2-2h11" /><path d="M9 8.5h6M9 11.5h4" /></>,
  compass: <><circle cx="12" cy="12" r="8.5" /><path d="M15.5 8.5l-2 5-5 2 2-5z" fill="currentColor" /><path d="M12 3.5v1.5M12 19v1.5M3.5 12H5M19 12h1.5" /></>,
  bellows: <><path d="M5 6c3-2.5 9-2.5 12.5 1l-2 9.5c-3 1.3-7 1.3-10.5-.5z" /><path d="M17.5 7l3.5-1.5.5 2.5-3.5 1.2" /><path d="M7.5 7.5l-.2 9" /><path d="M5 17.5l-2 3" /></>,
};
const PAINTED = new Set(["lantern", "anchor", "quill", "ledger", "compass", "bellows"]);

/** The colour each painted shield is, so a house's bar and chips match its banner. */
const TINT: Record<string, string> = {
  lantern: "#D9A93F", anchor: "#4F7F9B", quill: "#B49F6C", ledger: "#B5485D", compass: "#3F7D58", bellows: "#C4633E",
};
export const tintOf = (h: { key?: string; color?: string } | null | undefined) => (h?.key && TINT[h.key]) || h?.color || "#8A6A48";

export function Crest({ k, size = 28, className }: { k: string; size?: number; className?: string }) {
  return (
    <svg className={cx("a2-crest", className)} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {P[k] ?? P.ledger}
    </svg>
  );
}

/** The painted shield for a house; a cloth banner with the line crest if the painting is missing. */
export function Shield({ k, color, className }: { k: string; color?: string; className?: string }) {
  const cloth = <span className={cx("a2-banner__cloth", className)} style={{ "--house": tintOf({ key: k, color }) } as React.CSSProperties}><Crest k={k} size={24} /></span>;
  if (!PAINTED.has(k)) return cloth;
  return <Art className={cx("a2-shield", className)} src={`/assets/rank/house_${k}.webp`} fallback={cloth} />;
}

/** A house banner: the shield, and under it the house's short name. `bare` leaves the name off. */
export function Banner({ house, size = "md", on, onClick, you, bare, children }: {
  house: Pick<HouseInfo, "key" | "color" | "short">; size?: "sm" | "md"; on?: boolean; onClick?: () => void; you?: boolean; bare?: boolean; children?: React.ReactNode;
}) {
  const style = { "--house": tintOf(house) } as React.CSSProperties;
  const cls = cx("a2-banner", `a2-banner--${size}`, on && "is-on", you && "is-you");
  const inner = (
    <>
      <Shield k={house.key} color={house.color} />
      {!bare && <span className="a2-banner__name">{house.short}</span>}
      {!bare && you && <i className="a2-banner__you">you</i>}
      {children}
    </>
  );
  return onClick
    ? <button type="button" className={cls} style={style} onClick={onClick} aria-pressed={on} aria-label={`House ${house.short}${you ? ", your house" : ""}`}>{inner}</button>
    : <span className={cls} style={style}>{inner}</span>;
}
