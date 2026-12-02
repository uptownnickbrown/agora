/* The Houses: six banners and who flies them. Before week 7 the room shows
   the houses as they stand and what the Market Wars will score; while the
   Wars run (and after the final bell) it becomes the race itself (Wars.tsx).
   Tap a banner or a lane to see who flies it. */
import React, { useMemo, useState } from "react";
import { Paper, Seg, Portrait, cx } from "../../../ui";
import { sfx } from "../../../juice";
import { portraitUrl } from "../../model";
import { useGame } from "../../store";
import { Banner, tintOf } from "./crests";
import { Weeks } from "./parts";
import type { Boards, HouseRow, Row } from "./types";
import type { Wars } from "./finale";
import { Rules, WarsRoom, WarsTeaser } from "./Wars";
import { Unreachable } from "./Guild";
import { ordinal } from "./hooks";
import { WARS_WEEK } from "./words";

type Metric = "worth" | "renown";

export function Houses({ boards, error, reload, wars, warsLoaded = true }: { boards: Boards | null; error: string | null; reload: () => void; wars?: Wars | null; warsLoaded?: boolean }) {
  if (wars && (wars.status === "active" || wars.status === "over")) return <WarsRoom wars={wars} reload={reload} />;
  return <HouseBoard boards={boards} error={error} reload={reload} wars={wars ?? null} warsLoaded={warsLoaded} />;
}

function HouseBoard({ boards, error, reload, wars, warsLoaded }: { boards: Boards | null; error: string | null; reload: () => void; wars: Wars | null; warsLoaded: boolean }) {
  const [metric, setMetric] = useState<Metric>("renown");
  const mineKey = boards?.houses.find((h) => h.you)?.id;
  const [pick, setPick] = useState<string | null>(null);
  const week = useGame((s) => s.state?.world.week ?? 1);

  const byWorth = useMemo(() => [...(boards?.houses ?? [])].sort((a, b) => b.worth - a.worth), [boards]);
  const houses = useMemo(() => (metric === "worth" ? byWorth : [...byWorth].sort((a, b) => b.renown - a.renown)), [byWorth, metric]);
  // Members: every merchant row on the boards carries their house.
  const members = useMemo(() => {
    const by = new Map<string, Row>();
    for (const r of [...(boards?.worth ?? []), ...(boards?.renown ?? [])]) {
      if (!r.house) continue;
      const prev = by.get(r.id);
      by.set(r.id, prev ? { ...prev, ...r, value: prev.value } : r);
    }
    const worth = new Map((boards?.worth ?? []).map((r) => [r.id, r.value]));
    const ren = new Map((boards?.renown ?? []).map((r) => [r.id, r.value]));
    return [...by.values()].map((r) => ({ ...r, worth: worth.get(r.id) ?? 0, renown: ren.get(r.id) ?? 0 }));
  }, [boards]);

  if (error && !boards) return <Unreachable onRetry={reload} />;
  if (!boards || !warsLoaded) return <div className="a2-gh-skel" style={{ height: 320 }} />;
  if (!houses.length) return <Unreachable>No houses have been named in this world yet.</Unreachable>;

  const sel = houses.find((h) => h.id === (pick ?? mineKey)) ?? houses[0];
  const val = (h: HouseRow) => (metric === "worth" ? h.worth : h.renown);
  const top = Math.max(1, ...houses.map(val));
  const people = members.filter((m) => m.house?.id === sel.id).sort((a, b) => b.worth - a.worth);
  const choose = (id: string, sound: "page" | "tick") => { sfx.play(sound); setPick(id); };

  // Where your house sits on the board you are looking at.
  const mine = houses.find((h) => h.you) ?? null;
  // Real ties only: a place is 1 + houses strictly ahead on this board; the gap is to the leader.
  const ranked = [...houses].sort((a, b) => val(b) - val(a));
  const minePos = mine ? houses.filter((h) => val(h) > val(mine)).length : -1;
  const leader = ranked[0], second = ranked.find((h) => h !== mine && (!mine || val(h) < val(mine)));
  const levelWith = mine ? houses.filter((h) => h !== mine && val(h) === val(mine)) : [];
  const race = !mine ? null
    : minePos === 0 ? (levelWith.length ? `${mine.short} is level 1st in ${metric} with ${levelWith.map((h) => h.short).join(" and ")}.` : second ? `${mine.short} leads in ${metric}, ${(val(mine) - val(second)).toLocaleString()} clear of ${second.short}.` : `${mine.short} leads in ${metric}.`)
    : `${mine.short} is ${levelWith.length ? "level " : ""}${ordinal(minePos + 1)} in ${metric}, ${(val(leader) - val(mine)).toLocaleString()} behind ${leader.short}.`;

  return (
    <>
      <WarsTeaser wars={wars} week={week} />
      <Paper tone="solid" className="a2-gh-cup">
        <Weeks now={week} goal={WARS_WEEK} />
        {race && <p className="a2-gh-cup__race" style={{ "--house": tintOf(mine) } as React.CSSProperties}><i />{race}</p>}
        <div className="a2-gh-banners">
          {houses.map((h, i) => (
            <Banner key={h.id} house={h} on={h.id === sel.id} you={h.you} onClick={() => choose(h.id, "page")}>
              <em className="a2-banner__pos">{ordinal(i + 1)}</em>
            </Banner>
          ))}
        </div>
      </Paper>

      <div className="a2-gh__grid2">
        <Paper tone="solid">
          <div className="a2-gh__head a2-gh__head--seg">
            <h3>The houses today</h3>
            <Seg value={metric} onChange={setMetric} options={[{ id: "worth", label: "Worth" }, { id: "renown", label: "Renown" }]} />
          </div>
          <p className="a2-gh__lede" style={{ margin: "0 0 10px" }}>{metric === "worth" ? "Every member's coppers, goods, shop and works, added up." : "Renown earned by every member. In the Wars, renown is one of the things that score."}</p>
          <div className="a2-gh-race">
            {houses.map((h, i) => (
              <button key={h.id} type="button" className={cx("a2-gh-lane", h.you && "is-you", h.id === sel.id && "is-sel")} style={{ "--house": tintOf(h) } as React.CSSProperties}
                      onClick={() => choose(h.id, "tick")} aria-pressed={h.id === sel.id}>
                <span className="a2-gh-lane__pos">{i + 1}</span>
                <span className="a2-gh-lane__bar">
                  <i style={{ width: `${Math.max(8, (val(h) / top) * 100)}%`, animationDelay: `${i * 70}ms` }} />
                  <span>{h.short}{h.you ? " (you)" : ""}</span>
                </span>
                <span className="a2-gh-lane__val">{val(h).toLocaleString()}</span>
              </button>
            ))}
          </div>
          <p className="a2-small" style={{ margin: "12px 0 0", color: "var(--ink3)" }}>Houses are for glory. They never touch a grade.</p>
        </Paper>

        <Paper tone="solid" key={sel.id} className="a2-gh-roll" style={{ "--house": tintOf(sel) } as React.CSSProperties}>
          <div className="a2-gh-roll__head">
            <Banner house={sel} size="sm" bare />
            <div className="a2-grow">
              <h3>{sel.name}</h3>
              <p className="a2-small">{ordinal(houses.indexOf(sel) + 1)} in {metric}, {sel.members} {sel.members === 1 ? "merchant" : "merchants"}</p>
            </div>
          </div>
          <ul className="a2-gh-people">
            {people.map((m) => (
              <li key={m.id} className={cx("a2-gh-person", m.you && "is-you")}>
                <Portrait name={m.merchant} src={portraitUrl(m.portrait)} size={42} />
                <div className="a2-gh-person__who">
                  <b><span>{m.merchant}</span>{m.you && <i className="a2-gh-youtag">you</i>}</b>
                  <small>{m.rank && <img src={`/assets/rank/${m.rank.id}.webp`} alt="" />}<span>{[m.rank?.name, m.shop].filter(Boolean).join(", ")}</span></small>
                </div>
                <div className="a2-gh-person__val">{(metric === "worth" ? m.worth : m.renown).toLocaleString()}<small>{metric === "worth" ? "worth" : "renown"}</small></div>
              </li>
            ))}
            {!people.length && <li className="a2-small" style={{ padding: "8px 0" }}>The roll is still being written.</li>}
          </ul>
        </Paper>
      </div>
      <Rules wars={wars} />
    </>
  );
}
