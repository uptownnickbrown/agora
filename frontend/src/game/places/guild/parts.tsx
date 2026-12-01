import React from "react";
import type { HouseInfo } from "./types";

/** A small colour dot in the house colour, then the house name. */
export function houseDot(h: HouseInfo | null) {
  if (!h) return null;
  return <><i style={{ width: 9, height: 9, borderRadius: "50%", background: h.color, flex: "none", boxShadow: "0 0 0 1.5px rgba(63,46,31,.35)" }} /> </>;
}

/** An honest "not yet" card: painting, what it is, and the weeks of the term with today and the goal marked. */
export function Gate({ art, title, week, now, children, total = 7 }: {
  art: string; title: string; week: number; now: number; children: React.ReactNode; total?: number;
}) {
  const left = Math.max(0, week - now);
  return (
    <div className="a2-gh-gate a2-paper a2-paper--solid" style={{ padding: 0 }}>
      <div className="a2-gh-gate__art" style={{ backgroundImage: `url(${art})` }} />
      <div className="a2-gh-gate__body">
        <div className="a2-gh-gate__lock"><span className="a2-tag a2-tag--forest">Opens in week {week}</span>{left > 0 && <span className="a2-small">{left === 1 ? "next week" : `${left} weeks to go`}</span>}</div>
        <h3>{title}</h3>
        <p>{children}</p>
        <div className="a2-gh-weeks" aria-label={`Week ${now} of ${total}`}>
          {Array.from({ length: total }, (_, i) => {
            const w = i + 1;
            return <span key={w} className={w === week ? "is-goal" : w === now ? "is-now" : w < now ? "is-past" : ""}>{w}</span>;
          })}
        </div>
      </div>
    </div>
  );
}
