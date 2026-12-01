import React from "react";

/** An honest "not yet" card: painting, what it is, and the weeks of the term with today and the goal marked. */
export function Gate({ art, title, week, now, children, total = 7, pos = "center" }: {
  art: string; title: string; week: number; now: number; children: React.ReactNode; total?: number; pos?: string;
}) {
  const left = Math.max(0, week - now);
  return (
    <div className="a2-gh-gate a2-paper a2-paper--solid" style={{ padding: 0 }}>
      <div className="a2-gh-gate__art" style={{ backgroundImage: `url(${art})`, backgroundPosition: pos }} />
      <div className="a2-gh-gate__body">
        <div className="a2-gh-gate__lock"><span className="a2-tag a2-tag--forest">Opens in week {week}</span>{left > 0 && <span className="a2-small">{left === 1 ? "next week" : `${left} weeks to go`}</span>}</div>
        <h3>{title}</h3>
        <p>{children}</p>
        <Weeks now={now} goal={week} total={total} />
      </div>
    </div>
  );
}

/** The weeks of the term as a strip: the ones behind you, this one, and the one something happens in. */
export function Weeks({ now, goal, total = 7 }: { now: number; goal: number; total?: number }) {
  return (
    <div className="a2-gh-weeks" role="img" aria-label={`Week ${now} of ${total}`}>
      {Array.from({ length: total }, (_, i) => {
        const w = i + 1;
        return <span key={w} className={w === goal ? "is-goal" : w === now ? "is-now" : w < now ? "is-past" : ""}>{w}</span>;
      })}
    </div>
  );
}
