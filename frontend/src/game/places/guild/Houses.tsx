import React, { useMemo, useState } from "react";
import { Paper, Seg, Portrait, Eyebrow, cx } from "../../../ui";
import { sfx } from "../../../juice";
import { portraitUrl } from "../../model";
import { Banner } from "./crests";
import type { Boards, HouseRow, Row } from "./types";
import { Unreachable } from "./Guild";
import { ordinal } from "./hooks";

type Metric = "worth" | "renown";

export function Houses({ boards, error, reload }: { boards: Boards | null; error: string | null; reload: () => void }) {
  const [metric, setMetric] = useState<Metric>("worth");
  const mineKey = boards?.houses.find((h) => h.you)?.id;
  const [pick, setPick] = useState<string | null>(null);

  const houses = useMemo(() => {
    const list = [...(boards?.houses ?? [])];
    list.sort((a, b) => (metric === "worth" ? b.worth - a.worth : b.renown - a.renown));
    return list;
  }, [boards, metric]);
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
  if (!boards) return <div className="a2-gh-skel" />;
  if (!houses.length) return <Unreachable>No houses have been named in this world yet.</Unreachable>;

  const sel = houses.find((h) => h.id === (pick ?? mineKey)) ?? houses[0];
  const top = Math.max(1, ...houses.map((h) => (metric === "worth" ? h.worth : h.renown)));
  const people = members.filter((m) => m.house?.id === sel.id).sort((a, b) => b.worth - a.worth);
  const fmt = (h: HouseRow) => (metric === "worth" ? h.worth : h.renown).toLocaleString();

  return (
    <>
      <Paper tone="solid">
        <div className="a2-gh__head"><div><h3>Six houses, one race</h3><p className="a2-gh__lede">Every merchant sits under a banner. Tap one to see who flies it.</p></div></div>
        <div className="a2-gh-banners" style={{ marginTop: 12 }}>
          {boards.houses.map((h) => (
            <Banner key={h.id} house={h} on={h.id === sel.id} you={h.you} onClick={() => { sfx.play("page"); setPick(h.id); }} />
          ))}
        </div>
      </Paper>

      <div className="a2-gh__grid2">
        <Paper tone="solid">
          <div className="a2-gh__head" style={{ marginBottom: 10 }}>
            <Eyebrow>The race</Eyebrow>
            <Seg value={metric} onChange={setMetric} options={[{ id: "worth", label: "Worth" }, { id: "renown", label: "Renown" }]} />
          </div>
          <div className="a2-gh-race">
            {houses.map((h, i) => (
              <button key={h.id} type="button" className={cx("a2-gh-lane", h.you && "is-you", h.id === sel.id && "is-sel")} style={{ "--house": h.color, textAlign: "left" } as React.CSSProperties}
                      onClick={() => { sfx.play("tick"); setPick(h.id); }}>
                <span className="a2-gh-lane__pos">{i + 1}</span>
                <span className="a2-gh-lane__bar">
                  <i style={{ width: `${Math.max(8, ((metric === "worth" ? h.worth : h.renown) / top) * 100)}%`, animationDelay: `${i * 70}ms` }} />
                  <span>{h.short}{h.you ? " (you)" : ""}</span>
                </span>
                <span className="a2-gh-lane__val">{fmt(h)}</span>
              </button>
            ))}
          </div>
          <p className="a2-small" style={{ margin: "12px 0 0", color: "var(--ink3)" }}>Wealth buys bragging rights, never grades.</p>
        </Paper>

        <Paper tone="solid" key={sel.id} style={{ borderColor: sel.color }}>
          <div className="a2-row" style={{ gap: 12, marginBottom: 6, alignItems: "center" }}>
            <Banner house={sel} size="sm" />
            <div className="a2-grow">
              <h3 style={{ font: "800 20px/1.1 var(--f-display)", margin: 0 }}>{sel.name}</h3>
              <p className="a2-small" style={{ margin: "2px 0 0" }}>{ordinal(houses.indexOf(sel) + 1)} in the race, {sel.members} {sel.members === 1 ? "merchant" : "merchants"}</p>
            </div>
          </div>
          <ul className="a2-gh-people">
            {people.map((m) => (
              <li key={m.id} className={cx("a2-gh-person", m.you && "is-you")}>
                <Portrait name={m.merchant} src={portraitUrl(m.portrait)} size={42} />
                <div className="a2-gh-person__who">
                  <b><span>{m.merchant}</span>{m.you && <i className="a2-gh-youtag">you</i>}</b>
                  <small>{m.rank && <img src={`/assets/rank/${m.rank.id}.webp`} alt="" />}{m.rank?.name ?? ""}{m.shop ? ` · ${m.shop}` : ""}</small>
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
