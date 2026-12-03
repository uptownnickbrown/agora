/* Pip's tip: coppers per effort for the few best things to do right now, at
   what the Market pays (the Bench's own sums). Tappable: it takes you to the thing. */
import React, { useMemo } from "react";
import { Art, cx, GoodIcon, Price } from "../../../ui";
import { bestUse, dec1, gatherables, Option, yieldOf } from "./calc";
import { useW } from "./data";
import type { Tab } from "./types";

export function Tip({ onPick }: { onPick: (tab: Tab, good: string) => void }) {
  const { state, catalog, px, board } = useW();
  const opts = useMemo(() => bestUse(state, catalog, px), [state, catalog, px]);
  if (!catalog || !board || opts.length === 0) return null;
  const top = opts.slice(0, 3);
  const best = top[0];
  // a dry spell (or a good season) on something you gather is worth a word: the ranking already counts it
  const hit = gatherables(state).map((g) => ({ g, y: yieldOf(state, catalog, g.id) })).filter((x) => x.y.weather !== 1)
    .sort((a, b) => Number(b.y.specialty) - Number(a.y.specialty))[0];
  const line = hit
    ? hit.y.weather < 1
      ? `The dry spell cuts ${hit.g.name.toLowerCase()} to about ${dec1(hit.y.per)} an effort. ${best.name} is today's best hour.`
      : `A good season lifts ${hit.g.name.toLowerCase()} to about ${dec1(hit.y.per)} an effort. ${best.name} is today's best hour.`
    : `${best.name} is today's best hour.`;
  const basis = " Each figure is for selling to the Market at what it pays now.";
  return (
    <section className="a2-wk-tip" aria-label="Pip's tip">
      <Art src="/assets/pip/pip_pointing.png" className="a2-wk-tip__pip" />
      <div className="a2-wk-tip__body">
        <p className="a2-wk-tip__line"><b>Pip's tip.</b> {line}{basis}</p>
        <div className="a2-wk-tip__chips">
          {top.map((o: Option, i) => (
            <button key={`${o.kind}-${o.good}`} type="button" className={cx("a2-wk-tipchip", i === 0 && "is-top")}
                    onClick={() => onPick(o.kind === "craft" ? "bench" : "fields", o.good)}>
              <GoodIcon good={o.good} size={26} />
              <span className="a2-wk-tipchip__t"><b>{o.name}</b><em>{o.kind === "craft" ? (o.ready ? "bench, ready" : "at the bench") : "in the field"}</em></span>
              <span className="a2-wk-tipchip__v"><Price value={Math.round(o.perEffort)} /><i>an effort</i></span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
