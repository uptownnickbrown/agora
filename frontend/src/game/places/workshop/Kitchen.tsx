/* KITCHEN: a small ritual. A plate, a bite, effort refilling. A loaf or a
   fish is +5 effort, twice a day, which is also why the town always wants
   bread. */
import React, { useEffect, useRef, useState } from "react";
import { fx, haptic, RollNumber, sfx } from "../../../juice";
import { Art, Btn, cx, GoodIcon, Meter, Paper, Price } from "../../../ui";
import { game } from "../../store";
import { useW } from "./data";
import type { Tab } from "./types";

const FOODS = ["bread", "fish"] as const;

export function Kitchen({ onTab }: { onTab: (t: Tab, good?: string) => void }) {
  const { state, meal, ops, px, goMarket } = useW();
  const cap = state.effort_cap || 40;
  const effort = state.player.effort;
  // the ledger is the server's: until it has answered, say so instead of guessing "2 left"
  const known = meal != null;
  const per = meal?.meals_per_day ?? 2;
  const left = meal?.meals_left ?? per;
  const gain = meal?.effort_per_meal ?? 5;
  const [biting, setBiting] = useState<string | null>(null);
  const [anim, setAnim] = useState<{ from: number; filled: number } | null>(null);
  const timers = useRef<number[]>([]);
  const plateRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)); };

  const full = effort >= cap;
  const shown = anim ? anim.from + anim.filled : effort;
  const busy = biting != null || anim != null;

  async function eat(good: string) {
    if (busy) return;
    const plate = plateRefs.current[good];
    const from = effort;
    const res = await ops.eat(good);
    if (!res) { if (plate) { plate.classList.remove("a2-shake"); void plate.offsetWidth; plate.classList.add("a2-shake"); } return; }
    setBiting(good);
    setAnim({ from, filled: 0 });
    // three bites
    [0, 300, 600].forEach((ms, i) => later(() => { sfx.play("thud"); haptic("tap"); sfx.play("pop", { n: 2 + i * 2 }); if (plate) fx.burst({ at: plate, n: 6, dist: 40, kind: "dot", colors: ["#E7C58A", "#C99A55", "#F6E7C2"] }); }, ms));
    later(() => {
      setBiting(null);
      if (plate) fx.fly({ src: "/assets/ui/effort_token.png", from: plate, to: "effort", n: res.effort_gained, size: 26, dur: 650, stagger: 80, arc: 90 });
      for (let i = 0; i < res.effort_gained; i++) {
        later(() => { sfx.play("tick", { n: 3 + i * 2 }); haptic("tick"); setAnim((a) => (a ? { ...a, filled: i + 1 } : a)); }, i * 110);
      }
      later(() => {
        sfx.play("chime"); haptic("success");
        if (barRef.current) fx.floatText({ at: barRef.current, text: `+${res.effort_gained} effort`, tone: "gain" });
        setAnim(null);
      }, res.effort_gained * 110 + 280);
    }, 960);
  }

  return (
    <div className="a2-wk-kitchen">
      <Paper tone="forest" className="a2-wk-table">
        <div className="a2-wk-table__head">
          <div>
            <h3 className="a2-h">The kitchen table</h3>
            <p>A loaf or a fish puts {gain} effort back. You can sit down {per} times a day{known && left < per && left > 0 ? `, and you have had ${per - left} today` : ""}.</p>
          </div>
          <div className={cx("a2-wk-sittings", !known && "is-unknown")} aria-label={known ? `${left} of ${per} meals left today` : "Checking today's meals"}>
            {Array.from({ length: per }, (_, i) => <i key={i} className={known && i < per - left ? "is-eaten" : ""} />)}
            <span>{known ? (left === 0 ? "none left" : `${left} left`) : "checking"}</span>
          </div>
        </div>

        <div className="a2-wk-plates">
          {FOODS.map((g) => {
            const have = state.inventory[g] || 0;
            const name = g === "bread" ? "Bread" : "Fish";
            const can = have > 0 && left > 0 && !full && !busy;   // unknown counts as open: the server refuses a third meal in plain words
            return (
              <div key={g} className={cx("a2-wk-platewrap", have === 0 && "is-none")}>
                <button type="button" className={cx("a2-wk-plate", can && "is-can", biting === g && "is-biting")} disabled={!can}
                        aria-label={`Eat ${name.toLowerCase()}`} onClick={() => eat(g)}>
                  <div ref={(el) => { plateRefs.current[g] = el; }} className="a2-wk-plate__disc">
                    <img className={cx("a2-wk-food", biting === g && "is-eaten")} src={`/assets/goods/${g}.png`} alt="" draggable={false} />
                    <i className="a2-wk-plate__shine" />
                  </div>
                  <span className="a2-wk-plate__count"><RollNumber value={have} duration={400} /></span>
                </button>
                <b>{name}</b>
                <span className="a2-wk-plate__sub">
                  {have === 0 ? "None in the pack"
                    : known && left === 0 ? "No more meals today"
                    : full ? "You are full of beans"
                    : "Tap to take a bite"}
                </span>
                {have === 0 && (
                  <span className="a2-wk-plate__acts">
                    {/* the cheapest stall, the price one would really cost; nothing shown when no stall is selling */}
                    <Btn size="sm" variant="gold" onClick={() => goMarket(g, "buy")}>{px.asks(g) != null ? <>Buy at <Price value={px.asks(g)!} /></> : "Find some"}</Btn>
                    {g === "fish" && <Btn size="sm" variant="paper" onClick={() => game().go("docks")}>Go fishing</Btn>}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <div className="a2-wk-refill" ref={barRef}>
          <div className="a2-wk-refill__row">
            <img src="/assets/ui/effort_token.png" alt="" draggable={false} />
            <b className="a2-hero"><RollNumber value={shown} duration={150} /></b><span>of {cap} effort</span>
          </div>
          <div className="a2-wk-refill__bar">
            <Meter value={shown} max={cap} tone="gold" size="lg" label="Effort" />
            <div className="a2-wk-refill__ticks" aria-hidden>{Array.from({ length: cap / 5 - 1 }, (_, i) => <i key={i} />)}</div>
          </div>
          {full && <p className="a2-small">Spend some effort first, then there is room for a meal.</p>}
        </div>
      </Paper>

      {known && left === 0 && (
        <Paper tone="solid" className="a2-wk-note">
          <Art src="/assets/pip/pip_asleep.png" />
          <p className="a2-body">That is both meals for today. The next sitting is tomorrow, and bakers will have fresh loaves by then.</p>
          <Btn size="sm" variant="paper" onClick={() => onTab("fields")}>Back to work</Btn>
        </Paper>
      )}
    </div>
  );
}
