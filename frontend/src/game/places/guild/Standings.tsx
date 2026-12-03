/* The Standings: four boards (worth, renown, Common Threads streaks, the
   biggest catch), a podium for the top three and everyone else as a roll.
   Names are cut with an ellipsis and the figure column keeps its width, so
   one long shop name can never push the numbers off the page. */
import React, { useMemo, useState } from "react";
import { Paper, Seg, Portrait, cx } from "../../../ui";
import { portraitUrl } from "../../model";
import { tintOf } from "./crests";
import type { BoardId, Boards, Row } from "./types";
import { Unreachable } from "./Guild";
import { ordinal } from "./hooks";
import { lb, starsOf } from "./words";

const BOARDS: { id: BoardId; label: string; head: string; lede: string; empty: string }[] = [
  { id: "worth", label: "Worth", head: "Who has built the most", lede: "Coppers and goods, plus your shop, its kit and your works at what they cost. Dressing the shop never drops you down.", empty: "The scribes are still tallying." },
  { id: "renown", label: "Renown", head: "Who the town talks about", lede: "Earned by errands and good deeds. It never touches your grade.", empty: "Nobody has earned renown yet." },
  { id: "streaks", label: "Streaks", head: "Common Threads streaks", lede: "Solve the Tavern's board every day to keep yours alive.", empty: "No streaks yet. The Tavern's board is waiting." },
  { id: "catch", label: "Catch", head: "The biggest fish landed", lede: "The heaviest single catch on the Docks.", empty: "Nothing landed yet. The Docks are calling." },
];
const fmtVal = (id: BoardId, v: number) => (id === "catch" ? lb(v) : id === "streaks" ? `${v} ${v === 1 ? "day" : "days"}` : v.toLocaleString());
const MEDAL = ["gold", "silver", "bronze"];
const firstName = (r: Row) => (r.you ? "You" : r.merchant.split(" ")[0]);

export function Standings({ boards, error, reload }: { boards: Boards | null; error: string | null; reload: () => void }) {
  const [id, setId] = useState<BoardId>("worth");
  // A Magnate's stars follow them onto every board.
  const stars = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of boards?.renown ?? []) m.set(r.id, r.stars ?? starsOf(r.value).stars);
    for (const b of [boards?.worth, boards?.streaks, boards?.catch]) for (const r of b ?? []) if (r.stars != null && !m.has(r.id)) m.set(r.id, r.stars);
    return m;
  }, [boards]);
  if (error && !boards) return <Unreachable onRetry={reload} />;
  if (!boards) return <div className="a2-gh-skel" style={{ height: 320 }} />;
  const meta = BOARDS.find((b) => b.id === id)!;
  // One sorted list, real ties only (numbers round): a place is 1 + everyone strictly ahead, so two equal figures share it.
  const rows = [...boards[id]].sort((a, b) => b.value - a.value).map((r, _i, all) => ({ ...r, pos: 1 + all.filter((x) => x.value > r.value).length }));
  const top3 = rows.slice(0, 3);
  const rest = rows.slice(3);
  const me = rows.find((r) => r.you);
  const meIdx = me ? rows.indexOf(me) : -1;
  // The nearest figure strictly ahead and strictly behind: a tie is not "ahead of you".
  const above = me ? [...rows.slice(0, meIdx)].reverse().find((r) => r.value > me.value) ?? null : null;
  const below = me ? rows.slice(meIdx + 1).find((r) => r.value < me.value) ?? null : null;
  const level = me ? rows.filter((r) => r !== me && r.value === me.value) : [];
  const podium = top3.length === 3 ? [top3[1], top3[0], top3[2]] : top3;
  const gap = (a: Row, b: Row) => Math.abs(a.value - b.value);
  const gapTxt = (a: Row, b: Row) => (id === "catch" ? lb(gap(a, b)) : gap(a, b).toLocaleString());

  return (
    <>
      <Seg value={id} onChange={setId} options={BOARDS.map((b) => ({ id: b.id, label: b.label }))} />
      <div className="a2-gh__grid2" key={id}>
        <Paper tone="solid" className="a2-gh-podcard">
          <div className="a2-gh__head"><div><h3>{meta.head}</h3><p className="a2-gh__lede">{meta.lede}</p></div></div>
          {!rows.length && <p className="a2-small" style={{ margin: "14px 0 4px" }}>{meta.empty}</p>}
          {top3.length > 0 && (
            <div className={cx("a2-gh-podium", `has-${podium.length}`)}>
              {podium.map((r) => {
                const place = r.pos || rows.indexOf(r) + 1;
                return (
                  <div key={r.id} className={cx("a2-gh-pod", `is-${place}`, r.you && "is-you")}>
                    <Portrait name={r.merchant} src={portraitUrl(r.portrait)} size={place === 1 ? 62 : 52} />
                    <div className="a2-gh-pod__who">{firstName(r)}</div>
                    <div className="a2-gh-pod__val">{fmtVal(id, r.value)}</div>
                    {id === "worth" && r.built ? <div className="a2-gh-pod__built">{r.built.toLocaleString()} built</div> : null}
                    <div className="a2-gh-pod__step"><img src={`/assets/ui/icon_medal_${MEDAL[Math.min(2, place - 1)]}.png`} alt={ordinal(place)} /></div>
                  </div>
                );
              })}
            </div>
          )}
        </Paper>
        <Paper tone="solid">
          {me ? (
            <div className="a2-gh-me">
              <Portrait name={me.merchant} src={portraitUrl(me.portrait)} size={42} />
              <div className="a2-grow">
                <b>You are {level.length ? "level " : ""}{ordinal(me.pos)}{level.length ? ` with ${level.length === 1 ? firstName(level[0]) : `${level.length} others`}` : ""}</b>
                <small>
                  {above ? `${gapTxt(me, above)} behind ${firstName(above)}` : "Nobody is ahead of you"}
                  {below ? `, ${gapTxt(me, below)} clear of ${firstName(below)}` : ""}
                </small>
                {id === "worth" && me.built ? <small>{me.built.toLocaleString()} of your {me.value.toLocaleString()} is the shop and works you have built.</small> : null}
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
              const st = stars.get(r.id) ?? 0;
              return (
                <React.Fragment key={r.id}>
                  {gapRow && <li className="a2-gh-gap" aria-hidden="true">...</li>}
                  <li className={cx("a2-gh-person", r.you && "is-you")} style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}>
                    <span className="a2-gh-pos">{r.pos}</span>
                    <Portrait name={r.merchant} src={portraitUrl(r.portrait)} size={40} />
                    <div className="a2-gh-person__who">
                      <b><span>{r.merchant}</span>{st > 0 && <i className="a2-gh-starchip" role="img" aria-label={`${st} ${st === 1 ? "star" : "stars"}`}><img src="/assets/fx/star.webp" alt="" />{st}</i>}{r.you && <i className="a2-gh-youtag">you</i>}{!r.you && near && <i className="a2-gh-youtag is-near">{r === above ? "ahead" : "behind"}</i>}</b>
                      <small>{r.house && <i className="a2-gh-dot" style={{ background: tintOf(r.house) }} />}<span>{r.shop || r.rank?.name}</span></small>
                    </div>
                    <div className="a2-gh-person__val">{fmtVal(id, r.value)}{id === "streaks" && r.extra ? <small>best {r.extra}</small> : id === "worth" && r.built ? <small>{r.built.toLocaleString()} built</small> : null}</div>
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
