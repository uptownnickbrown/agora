/* The week-1 trade route as a little journey: ports as cards on a road, cargo
   as tokens in a hold. Same API as v1 (GET /merchant, POST /merchant/submit).
   Buy at a stop and it sells at the NEXT one; the gaps between towns are the lesson. */
import React, { useEffect, useMemo, useState } from "react";
import { Btn, Coin, GoodIcon, Meter, Paper, Sheet, Stepper, Tag, cx } from "../../../ui";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { game } from "../../store";
import { getRoute } from "../guild/data";
import { useLoad } from "../guild/hooks";
import { say, source } from "../guild/source";
import type { Route as RouteT } from "../guild/types";
import { goodName } from "../guild/words";

type Plan = Record<string, Record<string, number>>;

export function Route() {
  const route = useLoad(getRoute, []);
  const [plan, setPlan] = useState<Plan>({});
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  // The ride itself (fun5 guild #7): -1 is the camels leaving, then one beat per leg as its cargo sells at the next town.
  const [leg, setLeg] = useState<number | null>(null);
  const r = route.data;
  if (!r) return route.error ? null : <div className="a2-gh-skel" style={{ height: 240 }} />;
  if (r.completed) return <Done r={r} />;

  const legs = r.ports.slice(0, -1);
  const rows = legs.map((port, i) => {
    const next = r.ports[i + 1];
    let crates = 0, cost = 0, revenue = 0;
    for (const g of r.goods) { const q = plan[port]?.[g] ?? 0; crates += q; cost += q * (r.prices[port]?.[g] ?? 0); revenue += q * (r.prices[next]?.[g] ?? 0); }
    return { port, next, crates, cost, revenue };
  });
  let purse = r.bankroll;
  const timeline = rows.map((row) => { const before = purse; purse = purse - row.cost + row.revenue; return { before, after: purse, short: row.cost > before }; });
  const profit = purse - r.bankroll;
  const overloaded = rows.some((x) => x.crates > r.capacity);
  const short = timeline.some((t) => t.short);
  const empty = rows.every((x) => x.crates === 0);
  const set = (port: string, g: string, q: number) => setPlan((p) => ({ ...p, [port]: { ...(p[port] ?? {}), [g]: q } }));

  async function ride() {
    setBusy(true);
    try {
      const body = { legs: legs.map((port) => ({ port, buy: Object.fromEntries(Object.entries(plan[port] ?? {}).filter(([, q]) => q > 0)) })) };
      const out = await source().post("/merchant/submit", body);
      setAsk(false);
      if (!reducedMotion()) {
        const pause = (ms: number) => new Promise<void>((res) => window.setTimeout(res, ms));
        setLeg(-1); sfx.play("whoosh");
        await pause(700);
        for (let k = 0; k < rows.length; k++) {
          setLeg(k);
          const gain = rows[k].revenue - rows[k].cost;
          sfx.play(gain > 0 ? "coins" : gain < 0 ? "deny" : "tick"); haptic(gain > 0 ? "coin" : "tick");
          await pause(950);
        }
      }
      setLeg(null);
      sfx.play("fanfare");
      route.setData({ ...(r as RouteT), completed: true, profit: Number(out.profit), best: Number(out.best_profit), pct: Number(out.pct_of_best) });
      window.setTimeout(() => fx.coins({ from: { x: window.innerWidth / 2, y: window.innerHeight * 0.6 }, amount: Number(out.reward) || 0 }), 350);
      if ((out.pct_of_best ?? 0) >= 80) window.setTimeout(() => fx.confetti(), 500);
      await game().refresh(); game().refreshSignals(true);
    } catch (e) { setAsk(false); game().notify(say(e), true); }
    setBusy(false);
  }

  return (
    <div className="a2-cv-route">
      <Paper tone="solid">
        <div className="a2-row" style={{ gap: 12, alignItems: "center" }}>
          <img src="/assets/ui/icon_camel.png" alt="" width={54} height={54} />
          <div className="a2-grow">
            <h3 className="a2-cv-h">The trade route</h3>
            <p className="a2-small" style={{ margin: "2px 0 0" }}>The caravan master stakes you {r.bankroll} coppers (not your purse) and room for {r.capacity} crates on each leg. Buy at a stop, and it sells at the next one. The profit is yours to keep.</p>
          </div>
        </div>
      </Paper>

      <ol className="a2-cv-road">
        {r.ports.map((port, i) => {
          const last = i === r.ports.length - 1;
          const row = rows[i];
          const t = timeline[i];
          return (
            <li key={port} className="a2-cv-stop">
              <div className="a2-cv-stop__pin"><span>{i + 1}</span></div>
              <Paper tone="solid" className="a2-cv-port">
                <div className="a2-cv-port__head">
                  <h4>{port}</h4>
                  {!last ? <Tag tone={row.crates > r.capacity ? "rose" : "forest"}>{row.crates} of {r.capacity} crates</Tag> : <Tag tone="gold">Journey's end</Tag>}
                </div>
                <ul className="a2-cv-goods">
                  {r.goods.map((g) => {
                    const here = r.prices[port]?.[g] ?? 0;
                    const nxt = last ? null : r.prices[r.ports[i + 1]]?.[g] ?? 0;
                    const q = plan[port]?.[g] ?? 0;
                    return (
                      <li key={g} className={cx(q > 0 && "is-loaded")}>
                        <GoodIcon good={g} size={34} />
                        <div className="a2-cv-goods__who"><b>{goodName(g)}</b><small>{last ? "sells here" : "costs"} <Coin size={13} />{here}</small></div>
                        {!last && (
                          <Stepper size="sm" value={q} min={0} max={Math.max(q, r.capacity - row.crates + q)} onChange={(n) => set(port, g, n)} label={`${goodName(g)} to buy at ${port}`} />
                        )}
                        {nxt != null && q > 0 && <span className={cx("a2-cv-gain", nxt - here >= 0 ? "is-up" : "is-down")}>{nxt - here >= 0 ? "+" : ""}{(nxt - here) * q} at {r.ports[i + 1]}</span>}
                      </li>
                    );
                  })}
                </ul>
                {!last && (
                  <>
                    <div className="a2-cv-hold" aria-label="Cargo hold">
                      {Array.from({ length: r.capacity }, (_, k) => {
                        const flat = r.goods.flatMap((g) => Array.from({ length: plan[port]?.[g] ?? 0 }, () => g));
                        const g = flat[k];
                        return <i key={k} className={g ? "is-full" : ""}>{g && <GoodIcon good={g} size={22} />}</i>;
                      })}
                    </div>
                    <div className="a2-cv-leg">
                      <span>Spend <b><Coin size={14} />{row.cost}</b></span>
                      <span>Sells for <b><Coin size={14} />{row.revenue}</b> at {row.next}</span>
                      {t.short && <span className="a2-cv-warn">Not enough coppers here</span>}
                    </div>
                  </>
                )}
              </Paper>
            </li>
          );
        })}
      </ol>

      <Paper tone="forest" className="a2-cv-ride">
        {leg != null && (
          <div className="a2-cv-trek" role="status" aria-live="polite">
            <div className="a2-cv-trek__road">
              {r.ports.map((port, i) => <span key={port} className={cx("a2-cv-trek__town", i <= leg + 1 && "is-reached")} style={{ left: `${(i / Math.max(1, r.ports.length - 1)) * 100}%` }}><i /><small>{port}</small></span>)}
              <img className="a2-cv-trek__camel" src="/assets/ui/icon_camel.png" alt="" style={{ left: `${((leg + 1) / Math.max(1, r.ports.length - 1)) * 100}%` }} />
            </div>
            <b>{leg < 0 ? `The camels leave ${r.ports[0]}` : `${rows[leg].next}: sold for ${rows[leg].revenue}, ${rows[leg].revenue - rows[leg].cost >= 0 ? "+" : ""}${rows[leg].revenue - rows[leg].cost} on the leg`}</b>
          </div>
        )}
        <div className="a2-cv-ride__nums">
          <small>{leg != null ? "The caravan's purse" : "Your purse at the end"}</small>
          <b><Coin size={26} /><RollNumber value={leg == null ? purse : leg < 0 ? r.bankroll : timeline[leg].after} /></b>
          <span className={profit > 0 ? "is-up" : profit < 0 ? "is-down" : ""}>{profit === 0 ? "Plan your cargo" : `${profit > 0 ? "+" : ""}${profit} coppers of profit`}</span>
        </div>
        <Btn variant="gold" size="lg" disabled={overloaded || short || empty || leg != null} onClick={() => setAsk(true)}>{leg != null ? "On the road" : "Ride the route"}</Btn>
        {(overloaded || short) && <p className="a2-cv-warn">{overloaded ? "A camel can only carry so much. Lighten the load." : "You cannot afford that load at every stop."}</p>}
      </Paper>

      <Sheet open={ask} onClose={() => !busy && setAsk(false)} title="Ride with this plan?" sub="You only get one run of the route."
             footer={<div className="a2-col" style={{ gap: 8 }}><Btn variant="gold" block busy={busy} onClick={ride}>Ride the route</Btn><Btn variant="ghost" block onClick={() => setAsk(false)}>Keep planning</Btn></div>}>
        <p className="a2-body" style={{ margin: 0 }}>Your plan ends with {purse} coppers, a profit of {profit}. Once the camels leave, the plan is sealed and the best possible route is revealed.</p>
      </Sheet>
    </div>
  );
}

function Done({ r }: { r: RouteT }) {
  const pct = r.pct ?? 0;
  const profit = r.profit ?? 0;
  const best = r.best ?? 0;
  const left = Math.max(0, best - profit);
  return (
    <Paper tone={pct >= 80 ? "gold" : "solid"} className="a2-cv-done">
      <img src="/assets/ui/icon_camel.png" alt="" width={64} height={64} />
      <h3 className="a2-cv-h">Route complete</h3>
      <div className="a2-cv-done__big"><Coin size={30} />{profit > 0 ? "+" : ""}{profit}<small>coppers of trading profit</small></div>
      {best > 0 && (
        <>
          <div className="a2-cv-split" role="img" aria-label={`You found ${pct} percent of the best route`}>
            <i className="is-yours" style={{ flexGrow: Math.max(profit, 1) }}><b>{profit}</b></i>
            {left > 0 && <i className="is-left" style={{ flexGrow: left }}><b>{left}</b></i>}
          </div>
          <div className="a2-cv-legend"><span className="is-yours">You found</span>{left > 0 && <span className="is-left">Left on the road</span>}</div>
          <p className="a2-cv-verdict">You found <b>{pct}%</b> of the best possible route. A perfect run earns {best}.</p>
        </>
      )}
      <p className="a2-small" style={{ margin: 0 }}>
        {pct >= 100 ? "Flawless. The merchant quietly asks if you are hiring." : pct >= 80 ? "The merchant tips his hat, impressed." : pct >= 50 ? "A respectable run. Next time, watch where the gaps are widest." : "Buy low in one town and sell high in the next. The gap is the whole game."}
      </p>
    </Paper>
  );
}
