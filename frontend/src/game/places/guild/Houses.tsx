/* The Houses: six banners and one race, the House Cup. The cup has a finish
   line (the last day of the Market Wars, in week 7) and a rule everyone can
   read (the house worth the most when the Wars end), so the bars mean
   something. Tap a banner or a lane to see who flies it. */
import React, { useMemo, useState } from "react";
import { Paper, Seg, Portrait, cx } from "../../../ui";
import { sfx } from "../../../juice";
import { portraitUrl } from "../../model";
import { useGame } from "../../store";
import { Banner, tintOf } from "./crests";
import { Weeks } from "./parts";
import type { Boards, HouseRow, Row } from "./types";
import { Unreachable } from "./Guild";
import { ordinal } from "./hooks";
import { WARS_END_DAY, WARS_START_DAY, WARS_WEEK } from "./words";

type Metric = "worth" | "renown";

export function Houses({ boards, error, reload }: { boards: Boards | null; error: string | null; reload: () => void }) {
  const [metric, setMetric] = useState<Metric>("worth");
  const mineKey = boards?.houses.find((h) => h.you)?.id;
  const [pick, setPick] = useState<string | null>(null);
  const day = useGame((s) => s.state?.world.day ?? 0);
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
  if (!boards) return <div className="a2-gh-skel" style={{ height: 320 }} />;
  if (!houses.length) return <Unreachable>No houses have been named in this world yet.</Unreachable>;

  const sel = houses.find((h) => h.id === (pick ?? mineKey)) ?? houses[0];
  const val = (h: HouseRow) => (metric === "worth" ? h.worth : h.renown);
  const top = Math.max(1, ...houses.map(val));
  const people = members.filter((m) => m.house?.id === sel.id).sort((a, b) => b.worth - a.worth);
  const choose = (id: string, sound: "page" | "tick") => { sfx.play(sound); setPick(id); };

  // The cup: where your house sits in worth, and how far the finish line is.
  const mine = byWorth.find((h) => h.you) ?? null;
  const minePos = mine ? byWorth.indexOf(mine) : -1;
  const leader = byWorth[0], second = byWorth[1];
  const left = WARS_END_DAY - day;
  const when = left < 0 ? "The Wars are over and the cup is won. The Crier printed the tally."
    : day >= WARS_START_DAY ? (left === 0 ? "The Market Wars end tonight. The house worth the most at the close takes the cup."
      : `The Market Wars are on. ${left === 1 ? "One day" : `${left} days`} left, and the house worth the most at the end takes the cup.`)
    : `Decided in week ${WARS_WEEK}, when the Market Wars end. The house worth the most that night takes the cup.`;
  const race = !mine ? null
    : minePos === 0 ? (second ? `${mine.short} leads the cup, ${(mine.worth - second.worth).toLocaleString()} clear of ${second.short}.` : `${mine.short} leads the cup.`)
    : `${mine.short} is ${ordinal(minePos + 1)}, ${(leader.worth - mine.worth).toLocaleString()} behind ${leader.short}.`;

  return (
    <>
      <Paper tone="solid" className="a2-gh-cup">
        <div className="a2-gh-cup__head">
          <img src="/assets/ui/icon_trophy.png" alt="" draggable={false} />
          <div className="a2-grow">
            <h3>The House Cup</h3>
            <p className="a2-gh__lede">{when}</p>
          </div>
          {left >= 0 && <div className="a2-gh-cup__days" role="img" aria-label={`${left} days to go`}><b>{left}</b><small>{left === 1 ? "day to go" : "days to go"}</small></div>}
        </div>
        <Weeks now={week} goal={WARS_WEEK} />
        {race && <p className="a2-gh-cup__race" style={{ "--house": tintOf(mine) } as React.CSSProperties}><i />{race}</p>}
        <div className="a2-gh-banners">
          {byWorth.map((h, i) => (
            <Banner key={h.id} house={h} on={h.id === sel.id} you={h.you} onClick={() => choose(h.id, "page")}>
              <em className="a2-banner__pos">{ordinal(i + 1)}</em>
            </Banner>
          ))}
        </div>
      </Paper>

      <div className="a2-gh__grid2">
        <Paper tone="solid">
          <div className="a2-gh__head a2-gh__head--seg">
            <h3>The race</h3>
            <Seg value={metric} onChange={setMetric} options={[{ id: "worth", label: "Worth" }, { id: "renown", label: "Renown" }]} />
          </div>
          <p className="a2-gh__lede" style={{ margin: "0 0 10px" }}>{metric === "worth" ? "Worth decides the cup: every member's coppers, goods and works." : "Renown is the town's good opinion. It does not decide the cup."}</p>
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
          <p className="a2-small" style={{ margin: "12px 0 0", color: "var(--ink3)" }}>The cup is for bragging rights. It never touches a grade.</p>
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
    </>
  );
}
