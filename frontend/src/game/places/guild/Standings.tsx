import React, { useState } from "react";
import { Paper, Seg, Portrait, Eyebrow, cx } from "../../../ui";
import { portraitUrl } from "../../model";
import { houseDot } from "./parts";
import type { BoardId, Boards, Row } from "./types";
import { Unreachable } from "./Guild";
import { ordinal } from "./hooks";

const BOARDS: { id: BoardId; label: string; unit: string; head: string; lede: string; empty: string }[] = [
  { id: "worth", label: "Worth", unit: "", head: "Who is worth the most", lede: "Coppers, goods and works, tallied at the close.", empty: "The scribes are still tallying." },
  { id: "renown", label: "Renown", unit: "", head: "Who the town talks about", lede: "Earned by errands and good deeds. It never touches your grade.", empty: "Nobody has earned renown yet." },
  { id: "streaks", label: "Streaks", unit: "days", head: "Common Threads streaks", lede: "Solve the Tavern's board every day to keep yours alive.", empty: "No streaks yet. The Tavern's board is waiting." },
  { id: "catch", label: "Catch", unit: "", head: "The biggest fish landed", lede: "The heaviest single catch on the Docks.", empty: "Nothing landed yet. The Docks are calling." },
];
const fmtVal = (id: BoardId, v: number) => (id === "catch" ? `${(v / 10).toFixed(0)} drams` : id === "streaks" ? `${v} ${v === 1 ? "day" : "days"}` : v.toLocaleString());
const MEDAL = ["gold", "silver", "bronze"];

export function Standings({ boards, error, reload }: { boards: Boards | null; error: string | null; reload: () => void }) {
  const [id, setId] = useState<BoardId>("worth");
  if (error && !boards) return <Unreachable onRetry={reload} />;
  if (!boards) return <div className="a2-gh-skel" />;
  const meta = BOARDS.find((b) => b.id === id)!;
  const rows = boards[id];
  const top3 = rows.slice(0, 3);
  const rest = rows.slice(3);
  const me = rows.find((r) => r.you);
  const meIdx = me ? rows.indexOf(me) : -1;
  const above = meIdx > 0 ? rows[meIdx - 1] : null;
  const below = meIdx >= 0 && meIdx < rows.length - 1 ? rows[meIdx + 1] : null;
  const podium = top3.length === 3 ? [top3[1], top3[0], top3[2]] : top3;
  const gap = (a: Row, b: Row) => Math.abs(a.value - b.value);

  return (
    <>
      <Seg value={id} onChange={setId} options={BOARDS.map((b) => ({ id: b.id, label: b.label }))} />
      <div className="a2-gh__grid2" key={id}>
        <Paper tone="solid">
          <div className="a2-gh__head"><div><h3>{meta.head}</h3><p className="a2-gh__lede">{meta.lede}</p></div></div>
          {!rows.length && <p className="a2-small" style={{ margin: "14px 0 4px" }}>{meta.empty}</p>}
          {top3.length > 0 && (
            <div className="a2-gh-podium" style={{ marginTop: 14 }}>
              {podium.map((r) => {
                const place = r.pos || rows.indexOf(r) + 1;
                return (
                  <div key={r.id} className={cx("a2-gh-pod", `is-${place}`, r.you && "is-you")}>
                    <Portrait name={r.merchant} src={portraitUrl(r.portrait)} size={place === 1 ? 62 : 52} />
                    <div className="a2-gh-pod__who">{r.you ? "You" : r.merchant.split(" ")[0]}</div>
                    <div className="a2-gh-pod__val">{fmtVal(id, r.value)}</div>
                    <div className="a2-gh-pod__step"><img src={`/assets/ui/icon_medal_${MEDAL[place - 1]}.png`} alt={ordinal(place)} /></div>
                  </div>
                );
              })}
            </div>
          )}
        </Paper>
        <Paper tone="solid">
          {me ? (
            <div className="a2-gh-me" style={{ marginBottom: 10 }}>
              <Portrait name={me.merchant} src={portraitUrl(me.portrait)} size={42} />
              <div className="a2-grow">
                <b>You are {ordinal(me.pos)}</b>
                <small>
                  {above ? `${gap(me, above).toLocaleString()} behind ${above.merchant.split(" ")[0]}` : "Nobody is ahead of you"}
                  {below ? `, ${gap(me, below).toLocaleString()} clear of ${below.merchant.split(" ")[0]}` : ""}
                </small>
              </div>
            </div>
          ) : rows.length > 0 ? (
            <p className="a2-small" style={{ margin: "0 0 10px" }}>
              {id === "streaks" ? "Solve today's Common Threads to get on this board." : id === "catch" ? "Land a fish at the Docks to get on this board." : "You are not on this board yet."}
            </p>
          ) : null}
          <ul className="a2-gh-people">
            {rest.map((r, i) => {
              const gapRow = i > 0 && r.pos - rest[i - 1].pos > 1;
              const near = r === above || r === below;
              return (
                <React.Fragment key={r.id}>
                  {gapRow && <li className="a2-gh-gap" aria-hidden="true">...</li>}
                  <li className={cx("a2-gh-person", r.you && "is-you")} style={{ animation: `a2-gh-in .3s var(--out) ${Math.min(i, 12) * 30}ms both` }}>
                    <span className="a2-gh-pos">{r.pos}</span>
                    <Portrait name={r.merchant} src={portraitUrl(r.portrait)} size={40} />
                    <div className="a2-gh-person__who">
                      <b><span>{r.merchant}</span>{r.you && <i className="a2-gh-youtag">you</i>}{!r.you && near && <i className="a2-gh-youtag" style={{ background: "var(--parch3)", color: "var(--ink2)" }}>{r === above ? "ahead" : "behind"}</i>}</b>
                      <small>{houseDot(r.house)}{r.shop || r.rank?.name}</small>
                    </div>
                    <div className="a2-gh-person__val">{fmtVal(id, r.value)}{id === "streaks" && r.extra ? <small>best {r.extra}</small> : null}</div>
                  </li>
                </React.Fragment>
              );
            })}
          </ul>
        </Paper>
      </div>
    </>
  );
}
