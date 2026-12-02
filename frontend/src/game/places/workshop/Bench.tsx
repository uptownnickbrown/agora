/* BENCH: recipe cards. The ingredients are slots that fill from your pack,
   the margin line is live from the board, and making is a press with a
   little theatre. Missing ingredients link to where you can get them. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Btn, Chip, cx, GoodIcon, Icon, Paper, Price, Tag } from "../../../ui";
import { cap1, maxRuns, plural, recipeMargin, shortfall } from "./calc";
import type { InCost, Margin } from "./calc";
import { useW } from "./data";
import type { CatRecipe, Tab } from "./types";

export function EffortChip({ n, dim }: { n: number; dim?: boolean }) {
  return (
    <span className={cx("a2-wk-eff", dim && "is-dim")} title={`Costs ${n} effort`}>
      <img src="/assets/ui/effort_token.png" alt="" draggable={false} />{n}
    </span>
  );
}

function Slots({ good, need, have, dim }: { good: string; need: number; have: number; dim?: boolean }) {
  const shown = Math.min(need, 8);
  return (
    <div className="a2-wk-slotgroup" title={`${need} ${good}`}>
      <div className="a2-wk-slots">
        {Array.from({ length: shown }, (_, i) => (
          <span key={i} className={cx("a2-wk-slot", i < have && !dim && "is-full")}>
            <GoodIcon good={good} size={26} />
          </span>
        ))}
        {need > shown && <em className="a2-wk-slot__more">+{need - shown}</em>}
      </div>
      <span className="a2-wk-slotgroup__lbl"><b>{need}</b> {good}<i className={cx(have >= need ? "is-ok" : "is-short")}>{have >= need ? "in pack" : `${have} in pack`}</i></span>
    </div>
  );
}

/** "1 flour from your pack (the Market pays 86)" / "3 to buy (stalls sell at 123)". */
function InWords({ x }: { x: InCost }) {
  // "(the Market pays 86)" never breaks between the price and its bracket
  const at = (n: number | null, side: "pays" | "asks") => (
    <span className="a2-wk-nw">({n == null ? (side === "pays" ? "no buyer for it now" : "no stall selling")
      : side === "pays" ? <>the Market pays <Price value={n} /></> : <>stalls sell at <Price value={n} /></>})</span>
  );
  if (x.buy === 0) return <><b>{x.need} {x.good}</b> from your pack {at(x.pays, "pays")}</>;
  if (x.held === 0) return <><b>{x.need} {x.good}</b> to buy {at(x.asks, "asks")}</>;
  return <><b>{x.need} {x.good}</b>: {x.held} from your pack {at(x.pays, "pays")}, {x.buy} to buy {at(x.asks, "asks")}</>;
}

/** The card's sum, at the Market's two live prices and nothing else: what you
    hold is given up at what the Market pays, what you lack is bought where
    stalls sell, and the output is sold to the Market. */
export function MarginLine({ m, out, outName }: { m: Margin; out: string; outName: string }) {
  const loses = m.gain < 0;
  return (
    <div className="a2-wk-sum">
      <p className={cx("a2-wk-margin", m.known && loses && "is-loss")}>
        {m.ins.map((x, i) => <React.Fragment key={x.good}>{i > 0 && " and "}<InWords x={x} /></React.Fragment>)}
        {" "}plus <b>{m.effort} effort</b> make <b>{m.outQty} {out}</b>
        {m.outEach != null ? <>, and the Market pays <Price value={m.outEach} />{m.outQty > 1 ? " each" : ""} for {m.outQty > 1 ? "them" : "it"}.</> : <>. No buyer for {outName} stands in the Market right now.</>}
        {m.known && (
          <>{" "}<span className={cx("a2-wk-margin__gain", loses ? "a2-down" : "a2-up")}>
            {loses
              ? `Sold to the Market, that is ${Math.abs(Math.round(m.gain)).toLocaleString()} less than you put in.`
              : `Sold to the Market, you gain ${Math.round(m.gain).toLocaleString()}, about ${Math.round(m.perEffort)} an effort.`}
          </span></>
        )}
        {!m.known && m.outEach != null && <> Nobody is selling {m.ins.filter((x) => x.buy > 0 && x.asks == null).map((x) => x.good).join(" or ")} right now, so there is no sum to show.</>}
      </p>
      {m.outAsks != null && (m.outEach == null || m.outAsks > m.outEach) && (
        <p className="a2-small a2-wk-margin__shelf">Stalls sell {outName} at <Price value={m.outAsks} />. {m.outEach == null ? "Your own shelf can still sell it to walk-ins." : "On your own shelf, walk-ins often pay more than the Market does."}</p>
      )}
    </div>
  );
}

export function Bench({ focus, onTab }: { focus?: string | null; onTab: (t: Tab, good?: string) => void }) {
  const { state, catalog, px, ops, goMarket } = useW();
  const [runs, setRuns] = useState<Record<string, number>>({});
  const [making, setMaking] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const open = useMemo(() => {
    const rs = (catalog?.recipes || []).filter((r) => r.unlocked && (!r.license_required || (state.licenses || []).includes(r.output)));
    // ranked on the same sums the cards print; a recipe whose sum the Market cannot price right now goes last
    return rs.map((r) => ({ r, m: recipeMargin(r, 1, px, state.inventory) }))
      .sort((a, b) => Number(b.m.known) - Number(a.m.known) || b.m.perEffort - a.m.perEffort);
  }, [catalog, px, state.licenses, state.inventory]);
  const bestId = open[0]?.m.known && open[0].m.perEffort > 0 ? open[0].r.output : null;
  const later = (catalog?.recipes || []).filter((r) => !r.unlocked || (r.license_required && !(state.licenses || []).includes(r.output)));

  useEffect(() => {
    if (!focus) return;
    const el = root.current?.querySelector(`[data-recipe="${focus}"]`) || root.current?.querySelector(`[data-uses="${focus}"]`);
    if (el) { (el as HTMLElement).scrollIntoView({ behavior: "smooth", block: "center" }); setFlash(el.getAttribute("data-recipe")); window.setTimeout(() => setFlash(null), 1600); }
  }, [focus, open.length]);

  const nameOf = (id: string) => state.goods.find((g) => g.id === id)?.name || catalog?.goods.find((g) => g.id === id)?.name || cap1(id);

  async function make(r: CatRecipe, n: number, card: HTMLElement | null) {
    setMaking(r.output);
    sfx.play("thud"); haptic("press");
    const res = await ops.craft(r.output, n);
    window.setTimeout(() => setMaking(null), 560);
    if (!res) { setMaking(null); return; }
    sfx.play("chime"); haptic("success");
    const spot = card?.querySelector(".a2-wk-out") || card;
    if (spot) {
      fx.burst({ at: spot, n: 14, dist: 60 });
      fx.floatText({ at: spot, text: `+${res.crafted} ${nameOf(r.output).toLowerCase()}`, tone: "gain" });
    }
  }

  return (
    <div className="a2-wk-bench" ref={root}>
      <div className="a2-wk-recipes">
        {open.map(({ r }) => {
          const k = runs[r.output] ?? 1;
          const cardRuns = Math.max(1, k);
          const mx = maxRuns(r, state.inventory, state.player.effort);
          const m = recipeMargin(r, cardRuns, px, state.inventory);
          const lacks = shortfall(r, cardRuns, state.inventory);
          const needEffort = Math.max(0, m.effort - state.player.effort);
          const ready = lacks.length === 0 && needEffort === 0;
          const held = state.inventory[r.output] || 0;
          return (
            <Paper key={r.output} data-recipe={r.output}
                   className={cx("a2-wk-recipe", making === r.output && "is-making", flash === r.output && "is-flash", ready && "is-ready", bestId === r.output && "is-best")}>
              <div className="a2-wk-recipe__head">
                <GoodIcon good={r.output} size={50} />
                <div className="a2-grow">
                  <h3 className="a2-h">{nameOf(r.output)}</h3>
                  <p className="a2-small">{held.toLocaleString()} in your pack</p>
                  {bestId === r.output && <Tag tone="gold">Best use of effort</Tag>}
                </div>
                <EffortChip n={m.effort} dim={needEffort > 0} />
              </div>

              <div className="a2-wk-makeline">
                <div className="a2-wk-ins">
                  {Object.entries(r.inputs).map(([g, n]) => <Slots key={g} good={g} need={n * cardRuns} have={state.inventory[g] || 0} />)}
                </div>
                <span className="a2-wk-arrow" aria-hidden><i /></span>
                <div className="a2-wk-out">
                  <div className="a2-wk-slots">
                    {Array.from({ length: Math.min(m.outQty, 6) }, (_, i) => (
                      <span key={i} className={cx("a2-wk-slot a2-wk-slot--out", ready && "is-full")}><GoodIcon good={r.output} size={30} /></span>
                    ))}
                    {m.outQty > 6 && <em className="a2-wk-slot__more">+{m.outQty - 6}</em>}
                  </div>
                  <span className="a2-wk-slotgroup__lbl"><b>{m.outQty}</b> {r.output}</span>
                </div>
              </div>

              <MarginLine m={m} out={r.output} outName={nameOf(r.output).toLowerCase()} />

              <div className="a2-wk-recipe__foot">
                <div className="a2-wk-runs" role="group" aria-label="How many to make">
                  <Chip on={cardRuns === 1} onClick={() => setRuns({ ...runs, [r.output]: 1 })}>x1</Chip>
                  <Chip on={cardRuns === 5} onClick={() => setRuns({ ...runs, [r.output]: 5 })}>x5</Chip>
                  <Chip on={cardRuns === Math.max(mx, 1) && mx > 0 && cardRuns !== 1 && cardRuns !== 5} onClick={() => setRuns({ ...runs, [r.output]: Math.max(mx, 1) })}>
                    Max{mx > 1 ? ` ${mx}` : ""}
                  </Chip>
                </div>
                {ready ? (
                  <Btn variant="gold" className="a2-wk-make" onClick={(e) => make(r, cardRuns, (e.currentTarget.closest(".a2-wk-recipe") as HTMLElement))}>
                    Make {m.outQty} {r.output}
                  </Btn>
                ) : (
                  <div className="a2-wk-lack">
                    {lacks.map((l) => {
                      const can = state.goods.find((g) => g.id === l.good)?.gatherable;
                      return (
                        <div key={l.good} className="a2-wk-lack__row">
                          <span>Short <b>{l.short} {l.good}</b></span>
                          {can && <Btn size="sm" variant="sage" onClick={() => onTab("fields", l.good)}>Gather</Btn>}
                          {!can && open.some((o) => o.r.output === l.good) && <Btn size="sm" variant="sage" onClick={() => onTab("bench", l.good)}>Make</Btn>}
                          <Btn size="sm" variant="paper" onClick={() => goMarket(l.good, "buy")}>Buy</Btn>
                        </div>
                      );
                    })}
                    {needEffort > 0 && (
                      <div className="a2-wk-lack__row">
                        <span>Short <b>{needEffort} effort</b></span>
                        <Btn size="sm" variant="paper" onClick={() => onTab("kitchen")}>Eat</Btn>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </Paper>
          );
        })}
      </div>

      {later.length > 0 && (
        <>
          <h3 className="a2-h a2-wk-sub">Coming up</h3>
          <div className="a2-wk-recipes a2-wk-recipes--later">
            {later.map((r) => {
              const licence = r.unlocked && r.license_required;
              return (
                <Paper key={r.output} tone="sunk" pad="tight" className="a2-wk-locked" data-uses={r.output}>
                  <GoodIcon good={r.output} size={38} />
                  <div className="a2-grow">
                    <b>{nameOf(r.output)}</b>
                    <p className="a2-small">{Object.entries(r.inputs).map(([g, n]) => `${n} ${g}`).join(" and ")} and {r.effort} effort</p>
                  </div>
                  <span className="a2-wk-locked__why"><Icon.lock />{licence ? "Crown licence" : `Week ${r.unlock_week}`}</span>
                </Paper>
              );
            })}
          </div>
        </>
      )}
      {open.length === 0 && later.length === 0 && <p className="a2-small">The bench is bare until the catalog arrives.</p>}
    </div>
  );
}
