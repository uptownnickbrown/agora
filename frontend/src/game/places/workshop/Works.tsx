/* WORKS: the buildings that work while you sleep. Each card says what the
   works makes tonight, what it costs to run, who works there (with the next
   hand's added output, so diminishing returns are visible) and why it would
   sit idle. Tonight is worked out the way the close runs it, in chain order
   (the mine's ore reaches the smelter the same night). Building and
   upgrading always show the honest payback first, set against the nights
   left before the final bell. */
import React, { useEffect, useMemo, useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Art, Btn, cx, GoodIcon, Icon, Paper, Price, Sheet, Tag } from "../../../ui";
import { bal, bellView, buyAt, chainTonight, dec1, gatherables, handAdds, honestNight, isSpecialty, marginalPrice, nightFor, nightsLeft, outputAt, ownSupply, plural, sellAt, smogEfficiency, wage, weatherMult, yieldMult } from "./calc";
import type { BellView, ChainNight, Honest } from "./calc";
import { useW } from "./data";
import { PipAsks } from "./PipAsks";
import type { CatFacility, Tab } from "./types";

/* ───────── small pieces ───────── */

function Pips({ tier, max }: { tier: number; max: number }) {
  return (
    <span className="a2-wk-pips" role="img" aria-label={`Tier ${tier} of ${max}`}>
      {Array.from({ length: max }, (_, i) => <i key={i} className={i < tier ? "is-on" : ""} />)}
    </span>
  );
}

function Hand({ state }: { state: "hired" | "next" | "later" | "dud" }) {
  return (
    <svg viewBox="0 0 24 24" className={cx("a2-wk-hand", `is-${state}`)} aria-hidden>
      <circle cx="12" cy="8" r="4.2" /><path d="M4 21c0-4.6 3.5-7.4 8-7.4s8 2.8 8 7.4z" />
    </svg>
  );
}

/** The nights left before the final bell, as a strip: the stretch spent
    earning the cost back, the flag where it is paid off, and what it makes
    after that. A spend that is not back by the bell fills the whole strip. */
function BellBar({ b, nights }: { b: BellView; nights: number }) {
  if (b.pb == null) return null;
  const mark = Math.min(1, b.pb / Math.max(1, nights));
  return (
    <span className={cx("a2-wk-bellbar", !b.inTime && "is-late")} aria-hidden>
      <span className="a2-wk-bellbar__track">
        <i className="a2-wk-bellbar__back" style={{ width: `${mark * 100}%` }} />
        {b.inTime && <i className="a2-wk-bellbar__gain" style={{ left: `${mark * 100}%`, width: `${(1 - mark) * 100}%` }} />}
        {b.inTime && <em className="a2-wk-bellbar__flag" style={{ left: `${mark * 100}%` }} />}
      </span>
      <Art src="/assets/ui/bell.png" className="a2-wk-bellbar__bell" />
    </span>
  );
}

interface ConfirmProps {
  open: boolean; onClose: () => void;
  good: string; title: string; sub?: string;
  rows: { k: string; v: React.ReactNode; tone?: "up" | "down" }[];
  verdict: React.ReactNode;
  verdictTone?: "good" | "warn";
  cta: string; cost: number; coins: number;
  onConfirm: () => Promise<boolean>;
}

function Confirm({ open, onClose, good, title, sub, rows, verdict, verdictTone = "good", cta, cost, coins, onConfirm }: ConfirmProps) {
  const [busy, setBusy] = useState(false);
  const short = Math.max(0, cost - coins);
  return (
    <Sheet open={open} onClose={onClose} title={title} sub={sub} icon={<GoodIcon good={good} size={44} />}
           footer={
             <div className="a2-wk-confirm__foot">
               <Btn variant="ghost" onClick={onClose}>Not now</Btn>
               <Btn variant="gold" size="lg" busy={busy} disabled={short > 0} className="a2-grow"
                    onClick={async () => { setBusy(true); const ok = await onConfirm(); setBusy(false); if (ok) onClose(); }}>
                 {short > 0 ? `Short by ${short.toLocaleString()}` : cta}
               </Btn>
             </div>
           }>
      <div className="a2-wk-confirm">
        <dl>
          {rows.map((r) => (
            <div key={r.k}><dt>{r.k}</dt><dd className={r.tone && `a2-${r.tone}`}>{r.v}</dd></div>
          ))}
          <div className="a2-wk-confirm__after"><dt>Left in your purse</dt><dd><Price value={Math.max(0, coins - cost)} /></dd></div>
        </dl>
        <p className={cx("a2-wk-verdict", verdictTone === "warn" && "is-warn")}>{verdict}</p>
      </div>
    </Sheet>
  );
}

/* ───────── one works ───────── */

type Pending = { kind: "upgrade" | "scrubber"; id: string } | { kind: "build"; def: CatFacility } | null;

export function Works({ onTab }: { onTab: (t: Tab, good?: string) => void }) {
  const { state, catalog, px, lane, wantLanes, ops, goMarket, rent } = useW();
  const [drafts, setDrafts] = useState<Record<string, number>>({});
  const [ask, setAsk] = useState<Pending>(null);
  const [busyHire, setBusyHire] = useState<string | null>(null);

  const defs = catalog?.facilities || [];
  const defOf = (kind: string) => defs.find((d) => d.id === kind);
  const week = state.world.week;
  const hireWeek = bal(catalog, "hire_unlock_week", 4);
  const upWeek = bal(catalog, "upgrade_unlock_week", 4);
  const scrubWeek = bal(catalog, "scrubber_unlock_week", 6);
  const maxWorkers = bal(catalog, "max_workers", 12);
  const w = wage(catalog);
  const coins = state.player.coins;
  const licences = state.licenses || [];

  const smogEff = smogEfficiency(catalog, state.world.smog);
  const slowed = smogEff < 1;
  // the weather as the server applies it tonight, not a remembered number
  const dryGoods = gatherables(state).map((g) => ({ g, m: yieldMult(state, g.id) })).filter((x) => x.m < 1);
  const dry = dryGoods.length > 0;

  const owned = state.facilities;
  const open = useMemo(() => defs.filter((d) => d.unlocked && (!d.license_required || licences.includes(d.output))), [defs, licences]);
  const later = defs.filter((d) => !d.unlocked || (d.license_required && !licences.includes(d.output)));

  // the books for everything a works here makes or eats, so a night is priced
  // by walking today's buyers and stalls, never at a third "usual" price
  const laneKey = useMemo(() => {
    const need = new Set<string>();
    for (const d of open) { need.add(d.output); Object.keys(d.inputs).forEach((g) => need.add(g)); }
    return [...need].sort().join(",");
  }, [open]);
  useEffect(() => { if (laneKey) wantLanes(laneKey.split(",")); }, [laneKey, wantLanes, state.world.day]);

  const H = (d: CatFacility, tier: number, workers: number, skipId?: string): Honest => honestNight(d, tier, workers, state, catalog, px, lane, skipId);
  // tonight's close for every works at once, in the order the close runs them
  const chain = useMemo(() => chainTonight(state, catalog, px), [state, catalog, px]);
  const nightOf = (f: (typeof state.facilities)[number], def: CatFacility): ChainNight =>
    chain.nights[f.id] ?? { ...nightFor(def, f.tier, f.workers, state, catalog, px), fed: [], lack: 0 };
  /** a works you do not own yet, fed from what your chain has spare tonight */
  const HB = (d: CatFacility): Honest => honestNight(d, 1, 0, state, catalog, px, lane, undefined, chain.spare);
  const nights = nightsLeft(state, catalog);
  // tonight's rent: the server's one figure (rent.tonight.due: the fixed part plus
  // the landlord's share of today's takings so far), the same the Shop's landlord
  // card and the dawn bill read. Before the shop has ever stocked a shelf it is
  // not charged at all. An older server without `tonight` falls back to the fixed part.
  const rentT = rent?.tonight ?? null;
  const rentNow = rent ? (rent.starts ? 0 : rentT ? rentT.due : rent.per_day) : 0;
  const rentFixed = rent ? (rent.starts ? 0 : rentT ? rentT.fixed : rent.per_day) : 0;
  const rentSoFar = !!rentT && !rent?.starts && rentT.share_pct > 0;
  const nameOf = (id: string) => state.goods.find((g) => g.id === id)?.name || catalog?.goods.find((g) => g.id === id)?.name || id;
  const low = (id: string) => nameOf(id).toLowerCase();

  /** How a new works would be fed: the line on the card, and how well it fits what you already run. */
  const feedOf = (d: CatFacility, h: Honest): { text: string; tone: "ok" | "warn" | "bad"; fit: number } | null => {
    const f = h.feeds.find((x) => x.own < x.need) || h.feeds[0];
    if (!f) return null;
    const eats = h.feeds.map((x) => `${x.need} ${low(x.good)}`).join(" and ");
    if (h.feeds.every((x) => x.own >= x.need)) return { text: `Eats ${eats} a night. Your own works cover it.`, tone: "ok", fit: 4 };
    if (h.feeds.every((x) => x.own >= x.need || (x.gatherable && isSpecialty(state, x.good)))) {
      return { text: `Eats ${eats} a night: about ${f.effort} effort in your own fields.`, tone: "ok", fit: 3 };
    }
    if (f.nights >= 1) return { text: `Eats ${eats} a night. Your pack covers ${f.nights} ${plural(f.nights, "night")}, then you buy or gather.`, tone: "warn", fit: f.nights >= 3 ? 1 : 0 };
    return { text: `Idle until you find ${f.short} ${low(f.good)} a night.`, tone: "bad", fit: 0 };
  };
  /** The works of yours that will run short tonight of what this one makes, if any. */
  const feedsYours = (d: CatFacility) => owned.find((o) => {
    const n = chain.nights[o.id];
    if (!n) return false;
    return n.shortOf === d.output || (n.idle?.kind === "no_inputs" && n.idle.good === d.output);
  }) || null;

  const buildable = open.map((d) => {
    const h = HB(d);
    const cost = d.tiers[0].build_cost;
    const feed = feedOf(d, h);
    const hungry = feedsYours(d);
    const bell = bellView(cost, h.net, nights);
    return { d, h, cost, pb: bell.pb, bell, feed, hungry, fit: (feed?.fit ?? 0) + (hungry ? 4 : 0) };
  });
  // a best fit has to earn its cost back before the bell: this late, a works that cannot is no fit at all
  const bestFit = buildable.filter((b) => b.bell.inTime && b.fit > 0).sort((a, b) => b.fit - a.fit || (a.pb! - b.pb!))[0]?.d.id ?? null;
  buildable.sort((a, b) => Number(b.d.id === bestFit) - Number(a.d.id === bestFit) || Number(b.bell.inTime) - Number(a.bell.inTime)
    || (a.pb ?? 999) - (b.pb ?? 999) || a.cost - b.cost);
  // the quickest to pay back, and the most tempting one that will not before the bell: Pip asks about them
  const quick = buildable.filter((b) => b.bell.inTime).sort((a, b) => a.pb! - b.pb!)[0] ?? null;
  const trap = buildable.filter((b) => b.pb != null && !b.bell.inTime).sort((a, b) => b.h.net - a.h.net)[0] ?? null;
  // when nothing pays back in time, say so once rather than on every card
  const noneInTime = buildable.length > 0 && !quick;

  /** Only when the whole chain falls short: what is missing, and how much more would do it. */
  const idleLine = (n: ChainNight, def: CatFacility) => {
    if (!n.idle && !n.shortOf) return null;
    if (n.idle?.kind === "no_coins") {
      return { text: <>Idle tonight. Upkeep and wages come to <Price value={n.idle.need} /> and you will hold <Price value={n.idle.have} /> by then.</>, fix: null as null | { good: string }, soft: false };
    }
    const g = (n.idle?.kind === "no_inputs" ? n.idle.good : n.shortOf) || Object.keys(def.inputs)[0];
    const per = def.inputs[g] ?? 1;
    const fed = n.fed.find((x) => x.good === g);
    const upstream = chain.made[g];
    if (n.idle && upstream && upstream.qty > 0) {
      return { text: <>Idle tonight. Your {upstream.from.join(" and ")}'s {upstream.qty} {low(g)} all goes to your other works first, and the pack has none. It needs {per * n.planned} a night to run flat out.</>, fix: { good: g }, soft: false };
    }
    if (n.idle) return { text: <>Idle tonight, with no {low(g)} in the pack and none of your works making it. It needs {per * n.planned} a night to run flat out.</>, fix: { good: g }, soft: false };
    const more = Math.max(1, n.lack);
    const out = low(def.output);
    if (fed && fed.tonight > 0) {
      return { text: <>{n.makes} of {n.planned} {out} tonight. {more} more {low(g)} in the pack would make the rest.</>, fix: { good: g }, soft: true };
    }
    return { text: <>Will run short tonight: {n.makes} of {n.planned} {out}, for want of {low(g)}. {more} more would make the rest.</>, fix: { good: g }, soft: n.makes > 0 };
  };

  return (
    <div className="a2-wk-works">
      {(slowed || dry) && (
        <Paper tone="solid" pad="tight" className="a2-wk-weather">
          <Art src="/assets/ui/icon_smog.png" />
          <span>
            {slowed && <>Smog is slowing every works to <b>{Math.round(smogEff * 100)}%</b>. A scrubber cuts what a works adds to it. </>}
            {dry && <>The dry spell thins {dryGoods.map((x) => low(x.g.id)).join(" and ")} to <b>{Math.round(dryGoods[0].m * 100)}%</b>, in your fields and in any works that grows it.</>}
          </span>
        </Paper>
      )}

      {(owned.length > 0 || rentNow > 0 || !!rent?.starts) && (() => {
        // what a night costs when everything runs: works pay upkeep and wages only on nights they run; the shop pays rent every open night
        const rows = owned.map((f) => ({ f, def: defOf(f.kind) })).filter((x) => x.def).map(({ f, def }) => ({ f, n: nightOf(f, def!) }));
        const running = rows.filter((r) => !r.n.idle);
        const upkeep = chain.upkeep;
        const wages = chain.wages;
        const total = upkeep + wages + rentNow;
        if (total <= 0) return null;
        // the runway is counted on a night with no sales, when rent is only its fixed part
        const bare = upkeep + wages + rentFixed;
        const days = bare > 0 ? Math.floor(coins / bare) : 0;
        return (
          <Paper tone="solid" pad="tight" className="a2-wk-bills" aria-label="What a night costs you">
            <div className="a2-wk-bills__head">
              <Art src="/assets/ui/icon_scale.png" />
              <div className="a2-grow">
                <h3 className="a2-h">{rentSoFar ? "Tonight's bills so far" : "What a night costs you"}</h3>
                <p className="a2-small">{rentSoFar ? "Taken at the close. The rent grows a little with every sale today." : "Taken at the close, sales or no sales."}</p>
              </div>
              <b className="a2-wk-bills__sum"><Price value={total} /></b>
            </div>
            <ul className="a2-wk-bills__list">
              {upkeep > 0 && <li><span>Works upkeep<small>{running.length} {plural(running.length, "works", "works")} running tonight</small></span><Price value={upkeep} /></li>}
              {wages > 0 && <li><span>Hired hands<small>{running.reduce((n, r) => n + r.f.workers, 0)} at {w} each</small></span><Price value={wages} /></li>}
              {rentNow > 0 && (
                <li><span>Shop rent{rentSoFar ? " so far" : ""}<small>{rentSoFar && rentT
                  ? <>{rentT.fixed} + {rentT.share_pct}% of today's {rentT.takings.toLocaleString()} takings</>
                  : "For keeping the shop open"}</small></span><Price value={rentNow} /></li>
              )}
              {rent?.starts && <li><span>Shop rent<small>None yet. It starts {rent.starts}.</small></span><Price value={0} /></li>}
            </ul>
            {rows.length > running.length && (
              <p className="a2-small a2-wk-bills__idle">{rows.length - running.length} {plural(rows.length - running.length, "works")} would sit idle tonight, and an idle works costs nothing.</p>
            )}
            <p className="a2-small a2-wk-bills__runway">{bare <= 0 ? null : days >= 1
              ? <>{rentSoFar ? <>On a night with no sales the bills come to <Price value={bare} />, and y</> : <>Y</>}our purse covers about <b>{days}</b> {plural(days, "night")} of {rentSoFar ? "those" : "this even if nothing sells"}.</>
              : <>That is more than your purse holds. Sell something before the close.</>}</p>
          </Paper>
        );
      })()}

      {owned.length === 0 ? (
        <Paper className="a2-wk-nowork">
          <Art src="/assets/pip/pip_wink.png" />
          <div>
            <h3 className="a2-h">Nothing built yet</h3>
            <p className="a2-body">A works makes goods every night while you sleep, and you pay for the upkeep whether the town buys or not. That is the whole bet.</p>
          </div>
        </Paper>
      ) : (
        <div className="a2-wk-cards">
          {owned.map((f) => {
            const def = defOf(f.kind);
            if (!def) return null;
            const night = nightOf(f, def);
            const draft = drafts[f.id] ?? f.workers;
            const mult = smogEff * weatherMult(state, def);
            const nextTier = f.tier < def.max_tier ? def.tiers[f.tier] : null;
            const nextNight = nextTier ? nightFor(def, f.tier + 1, f.workers, state, catalog, px) : null;
            const hiring = week >= hireWeek;
            const h = H(def, f.tier, f.workers, f.id);
            // what one more unit is worth once tonight's run has used up the keenest buyers
            // less what it eats: an input you make or gather yourself at what the Market pays, one you buy at what stalls sell at
            const unit = marginalPrice(lane(def.output), night.planned, sellAt(px, def.output)) - Object.entries(def.inputs).reduce((s, [g, n]) => {
              const own = ownSupply(state, catalog, g, f.id) > 0 || gatherables(state).some((x) => x.id === g);
              return s + n * (own ? sellAt(px, g) : (buyAt(px, g) ?? sellAt(px, g)));
            }, 0);
            const idle = idleLine(night, def);
            const outAt = (k: number) => outputAt(def, f.tier, k, mult);
            const addOf = (k: number) => handAdds(def, f.tier, k, mult, catalog);
            const dirty = draft !== f.workers;
            const draftNet = dirty ? H(def, f.tier, draft, f.id).net - h.net : 0;
            // the upgrade, set against the nights left
            const up = nextTier ? bellView(nextTier.build_cost, H(def, f.tier + 1, f.workers, f.id).net - h.net, nights) : null;
            const fedTonight = night.fed.filter((x) => x.tonight > 0);
            return (
              <Paper key={f.id} className={cx("a2-wk-works-card", night.idle && "is-idle")}>
                <div className="a2-wk-works-card__head">
                  <GoodIcon good={f.output} size={50} />
                  <div className="a2-grow">
                    <h3 className="a2-h">{f.name}</h3>
                    <div className="a2-wk-works-card__tier"><Pips tier={f.tier} max={def.max_tier} /><span className="a2-small">tier {f.tier}</span></div>
                  </div>
                  <div className="a2-wk-works-card__makes">
                    <b><span className="a2-hero">{night.idle ? 0 : night.makes}</span></b>
                    <span>{nameOf(f.output).toLowerCase()} tonight</span>
                  </div>
                </div>

                <div className="a2-wk-works-card__nums">
                  <span>Upkeep <Price value={night.upkeep} /></span>
                  {f.workers > 0 && <span>Wages <Price value={night.wages} /></span>}
                  {night.idle ? (
                    <span className="a2-wk-works-card__net a2-down">
                      Earns nothing tonight{h.net > 0 && <>. Fed and running it would add about <Price value={Math.round(h.net)} /> a night</>}
                    </span>
                  ) : (
                    <span className={cx("a2-wk-works-card__net", h.net >= 0 ? "a2-up" : "a2-down")}>
                      {h.net >= 0 ? "Adds" : "Loses"} about <Price value={Math.abs(Math.round(h.net))} /> a night, sold to today's buyers
                    </span>
                  )}
                </div>
                {Object.keys(def.inputs).length > 0 && (
                  <p className="a2-small">
                    Every one it makes uses {Object.entries(def.inputs).map(([g, n]) => `${n} ${low(g)}`).join(" and ")}, from your pack and from what your other works make the same night.
                    {h.feeds.map((x) => fedTonight.some((y) => y.good === x.good) ? "" : x.nights >= 1 ? ` The pack holds ${x.pack} ${low(x.good)}: ${x.nights} ${plural(x.nights, "night")}.` : "").join("")}
                  </p>
                )}
                {fedTonight.length > 0 && !night.idle && (
                  <div className="a2-wk-fed">
                    {fedTonight.map((x) => (
                      <span key={x.good} className="a2-wk-fed__link">
                        <GoodIcon good={x.good} size={28} />
                        <span><b>{x.tonight} {low(x.good)}</b> from your {x.from.join(" and ")} tonight{x.used > x.tonight ? <>, {x.used - x.tonight} from the pack</> : null}</span>
                        <Icon.chevron />
                        <GoodIcon good={def.output} size={28} />
                        <b className="a2-wk-fed__out">{night.makes}</b>
                      </span>
                    ))}
                  </div>
                )}

                {idle && (
                  <div className={cx("a2-wk-idle", idle.soft && "is-soft")} role={idle.soft ? undefined : "alert"}>
                    <Icon.clock />
                    <span>{idle.text}</span>
                    {idle.fix && (
                      <span className="a2-wk-idle__acts">
                        {state.goods.find((g) => g.id === idle.fix!.good)?.gatherable && <Btn size="sm" variant="sage" onClick={() => onTab("fields", idle.fix!.good)}>Gather</Btn>}
                        <Btn size="sm" variant="paper" onClick={() => goMarket(idle.fix!.good, "buy")}>Buy</Btn>
                      </span>
                    )}
                  </div>
                )}

                {hiring ? (
                  <div className="a2-wk-hands">
                    <div className="a2-wk-hands__row" role="group" aria-label="Hired hands">
                      {Array.from({ length: maxWorkers }, (_, i) => {
                        const add = addOf(i + 1);
                        const pays = add * unit >= w;
                        const hired = i < draft;
                        const stateOf = hired ? "hired" : i === draft ? "next" : "later";
                        return (
                          <button key={i} type="button" className={cx("a2-wk-hand-btn", `is-${stateOf}`, !pays && "is-dud")}
                                  aria-label={hired ? `Let hand ${i + 1} go` : `Hire hand ${i + 1}`}
                                  onPointerDown={() => { sfx.play("tick", { n: i }); haptic("tick"); }}
                                  onClick={() => setDrafts({ ...drafts, [f.id]: i < draft ? i : i + 1 })}>
                            <Hand state={stateOf} />
                            <em>{add >= 0.05 ? `+${dec1(add)}` : "0"}</em>
                          </button>
                        );
                      })}
                    </div>
                    <p className="a2-small a2-wk-hands__note">
                      {dirty ? (
                        <>
                          {draft > f.workers ? "Hiring" : "Letting go"} {Math.abs(draft - f.workers)} {plural(Math.abs(draft - f.workers), "hand")} moves tonight's output from <b>{outAt(f.workers)}</b> to <b>{outAt(draft)}</b> and wages by{" "}
                          <b className={draft > f.workers ? "a2-down" : "a2-up"}>{(draft - f.workers) > 0 ? "+" : "-"}{Math.abs(draft - f.workers) * w}</b>
                          . <span className={draftNet >= 0 ? "a2-up" : "a2-down"}>{draftNet >= 0 ? "Pays" : "Costs"} about {Math.abs(Math.round(draftNet))} a night.</span>
                        </>
                      ) : f.workers === 0 ? (
                        <>No hands yet. The first adds about <b>{dec1(addOf(1))}</b> {nameOf(f.output).toLowerCase()} a night for <Price value={w} />, and each one after adds a little less.</>
                      ) : f.workers >= maxWorkers ? (
                        <>{f.workers} hands at work, and no room for more. The last one added about <b>{dec1(addOf(f.workers))}</b> a night.</>
                      ) : (
                        <>{f.workers} {plural(f.workers, "hand")} at work. The next adds about <b>{dec1(addOf(f.workers + 1))}</b> a night, a little less than the last. The works pays out in whole {nameOf(f.output).toLowerCase()}.</>
                      )}
                    </p>
                    {dirty && (
                      <div className="a2-wk-hands__acts">
                        <Btn size="sm" variant="ghost" onClick={() => setDrafts({ ...drafts, [f.id]: f.workers })}>Reset</Btn>
                        <Btn size="sm" variant="gold" busy={busyHire === f.id}
                             onClick={async () => { setBusyHire(f.id); const ok = await ops.hire(f.id, draft); setBusyHire(null); if (ok) { sfx.play("stamp"); haptic("press"); setDrafts((d) => { const n = { ...d }; delete n[f.id]; return n; }); } }}>
                          {draft > f.workers ? `Hire ${draft - f.workers}` : `Let ${f.workers - draft} go`}
                        </Btn>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="a2-small a2-wk-soon"><Icon.lock /> Hired hands open in week {hireWeek}.</p>
                )}

                <div className="a2-wk-works-card__acts">
                  {nextTier && nextNight && week >= upWeek && (
                    <span className="a2-wk-up">
                      <Btn variant="paper" size="sm" onClick={() => setAsk({ kind: "upgrade", id: f.id })}>
                        Upgrade <Price value={nextTier.build_cost} />
                      </Btn>
                      {up && (
                        <span className={cx("a2-wk-up__pb", up.inTime ? "a2-up" : "a2-down")}>
                          {up.pb == null ? "The extra would not cover the bigger upkeep"
                            : up.inTime ? `Back in about ${up.pb} ${plural(up.pb, "night")}`
                            : `Back in about ${up.pb} nights: won't pay back before the bell`}
                        </span>
                      )}
                    </span>
                  )}
                  {nextTier && week < upWeek && <span className="a2-small a2-wk-soon"><Icon.lock /> Tier {f.tier + 1} opens in week {upWeek}</span>}
                  {!nextTier && <Tag tone="gold">Top tier</Tag>}
                  {f.scrubber ? <Tag tone="sage">Scrubber fitted</Tag>
                    : week >= scrubWeek ? <Btn variant="paper" size="sm" onClick={() => setAsk({ kind: "scrubber", id: f.id })}>Fit a scrubber <Price value={bal(catalog, "scrubber_cost", 600)} /></Btn> : null}
                </div>
              </Paper>
            );
          })}
        </div>
      )}

      <div className="a2-wk-buildhead">
        <h3 className="a2-h a2-wk-sub">{buildable.length > 0 ? "Build a works" : "Works to come"}</h3>
        {buildable.length > 0 && (
          <span className={cx("a2-wk-bellchip", nights <= 14 && "is-near")}>
            <Art src="/assets/ui/bell.png" />
            <span><b>{nights}</b> {plural(nights, "night")} to the final bell</span>
          </span>
        )}
      </div>
      {buildable.length > 0 && (nights <= 21 || noneInTime) && (
        <p className="a2-small a2-wk-buildnote">
          {noneInTime ? <><b>Nothing here pays back before the bell.</b> </> : null}A works only pays back on the nights it runs, and the term ends in {nights}. Your class worth counts a works at what you paid, but your purse only sees what it earns before the bell.
        </p>
      )}
      {trap && nights <= 28 && (
        <PipAsks key={`${state.world.day}-${trap.d.id}`} playerId={state.player.id} day={state.world.day} nights={nights}
                 trap={{ name: trap.d.name, cost: trap.cost, net: Math.round(trap.h.net), pb: trap.pb!, byBell: trap.bell.byBell }}
                 quick={quick ? { name: quick.d.name, pb: quick.pb! } : null} />
      )}
      <div className="a2-wk-build">
        {buildable.map(({ d, h, cost, pb, bell, feed, hungry }) => {
          const have = owned.filter((o) => o.kind === d.id).length;
          const buying = feed && feed.tone !== "ok";
          return (
            <button key={d.id} type="button" className={cx("a2-wk-bcard", coins < cost && "is-poor", d.id === bestFit && "is-fit")} onClick={() => setAsk({ kind: "build", def: d })}>
              <GoodIcon good={d.output} size={44} />
              <span className="a2-wk-bcard__txt">
                <b>{d.name}{have > 0 && <i className="a2-wk-bcard__own">you own {have}</i>}</b>
                <span className="a2-small">{h.planned} {low(d.output)} a night</span>
                {feed && <span className={cx("a2-wk-bcard__feed", `is-${feed.tone}`)}>{feed.text}</span>}
                <span className={cx("a2-wk-bcard__pb", pb == null || !bell.inTime ? "a2-down" : "a2-up")}>
                  {pb == null ? "Loses money at today's prices" : `Pays back in about ${pb} ${plural(pb, "night")}${buying ? `, buying the ${low((h.feeds.find((x) => x.own < x.need) || h.feeds[0]).good)}` : ""}`}
                </span>
                {pb != null && <BellBar b={bell} nights={nights} />}
                {pb != null && (bell.inTime
                  ? <span className="a2-wk-bcard__bell">Then about <b>+{bell.over.toLocaleString()}</b> before the bell</span>
                  : <span className="a2-wk-bcard__bell is-late">{!noneInTime && <Tag tone="terra">Won't pay back before the bell</Tag>} About {bell.byBell.toLocaleString()} of its {cost.toLocaleString()} comes back by the bell.</span>)}
                {d.id === bestFit && <Tag tone="gold">{hungry ? `Best fit: it feeds your ${hungry.name}` : "Best fit for your chain"}</Tag>}
              </span>
              <span className="a2-wk-bcard__cost"><Price value={cost} /></span>
            </button>
          );
        })}
        {later.map((d) => (
          <div key={d.id} className="a2-wk-bcard is-locked" aria-label={`${d.name}, not open yet`}>
            <GoodIcon good={d.output} size={44} />
            <span className="a2-wk-bcard__txt">
              <b>{d.name}</b>
              <span className="a2-small">{d.tiers[0].output_per_day} {low(d.output)} a night</span>
              <span className="a2-wk-bcard__why"><Icon.lock />{d.license_required && d.unlocked ? "Needs a Crown licence" : `Opens in week ${d.unlock_week}`}</span>
            </span>
            <span className="a2-wk-bcard__cost"><Price value={d.tiers[0].build_cost} /></span>
          </div>
        ))}
      </div>

      {/* ───── confirms ───── */}
      {ask?.kind === "build" && (() => {
        const d = ask.def; const cost = d.tiers[0].build_cost; const h = HB(d); const bell = bellView(cost, h.net, nights); const pb = bell.pb;
        const billsNow = chain.upkeep + chain.wages + rentNow;
        const feed = feedOf(d, h);
        const eats = h.feeds.map((x) => `${x.need} ${low(x.good)}`).join(" and ");
        return (
          <Confirm open onClose={() => setAsk(null)} good={d.output} title={`Build a ${d.name}?`}
                   sub={`It makes ${h.planned} ${low(d.output)} a night`}
                   rows={[
                     { k: "Building it costs", v: <Price value={cost} /> },
                     { k: `${h.planned} ${low(d.output)}, sold to today's buyers`, v: <Price value={Math.round(h.sells)} /> },
                     ...(h.feeds.length ? [{ k: `${eats} to feed it`, v: <Price value={Math.round(h.feedCost)} />, tone: "down" as const }] : []),
                     { k: "Upkeep each night", v: <Price value={h.upkeep} />, tone: "down" as const },
                     ...(billsNow > 0 ? [{ k: rentSoFar ? "Your bills tonight, so far" : "Your nightly bills", v: <><Price value={billsNow} /> to <b><Price value={billsNow + h.upkeep} /></b></> }] : []),
                     { k: h.net >= 0 ? "Left each night" : "Lost each night", v: <Price value={Math.abs(Math.round(h.net))} />, tone: h.net >= 0 ? "up" as const : "down" as const },
                     ...(pb == null ? [] : bell.inTime
                       ? [{ k: `Clear by the final bell, ${nights} ${plural(nights, "night")} away`, v: <Price value={bell.over} />, tone: "up" as const }]
                       : [{ k: `Back by the final bell, ${nights} ${plural(nights, "night")} away`, v: <><Price value={bell.byBell} /> of <Price value={cost} /></>, tone: "down" as const }]),
                   ]}
                   verdict={pb == null
                     ? <>At today's prices this would lose money every night it runs. Wait for a better price or cheaper {h.feeds.length ? low(h.feeds[0].good) : "upkeep"}.</>
                     : !bell.inTime
                     ? <>It would take about <b>{pb} nights</b> to pay for itself, and the term ends in {nights}. About {bell.byBell.toLocaleString()} of the {cost.toLocaleString()} comes back before the bell. Your class worth would still count the {d.name.toLowerCase()} at what you paid, so the board will not drop, but {Math.max(0, cost - bell.byBell).toLocaleString()} of your coppers stay in the bricks.</>
                     : <>Selling to today's buyers, it pays itself back in about <b>{pb} {plural(pb, "night")}</b>, with {nights} to go. {feed && feed.tone !== "ok" ? <>{feed.text} A works with nothing to eat sits idle and earns nothing.</> : feed ? feed.text : null}</>}
                   verdictTone={pb == null || !bell.inTime ? "warn" : "good"} cta={`Build it for ${cost.toLocaleString()}`} cost={cost} coins={coins}
                   onConfirm={async () => { const ok = await ops.build(d.id); if (ok) { sfx.play("fanfare"); haptic("success"); fx.confetti(); } return ok; }} />
        );
      })()}
      {ask?.kind === "upgrade" && (() => {
        const f = owned.find((x) => x.id === ask.id); const d = f && defOf(f.kind);
        if (!f || !d || f.tier >= d.max_tier) return null;
        const cost = d.tiers[f.tier].build_cost;
        const now = H(d, f.tier, f.workers, f.id), nxt = H(d, f.tier + 1, f.workers, f.id);
        const extra = nxt.net - now.net; const bell = bellView(cost, extra, nights); const pb = bell.pb;
        return (
          <Confirm open onClose={() => setAsk(null)} good={d.output} title={`Upgrade the ${d.name}?`} sub={`Tier ${f.tier} to tier ${f.tier + 1}`}
                   rows={[
                     { k: "The upgrade costs", v: <Price value={cost} /> },
                     { k: "Makes a night", v: <>{now.planned} to <b>{nxt.planned}</b></> },
                     { k: "Upkeep a night", v: <>{now.upkeep} to <b>{nxt.upkeep}</b></> },
                     ...(nxt.feeds.length ? [{ k: "Eats a night", v: <>{now.feeds.map((x) => x.need).join(" and ")} to <b>{nxt.feeds.map((x) => `${x.need} ${low(x.good)}`).join(" and ")}</b></> }] : []),
                     { k: extra >= 0 ? "Adds, sold to today's buyers" : "Loses, sold to today's buyers", v: <><Price value={Math.abs(Math.round(extra))} /> a night</>, tone: extra >= 0 ? "up" : "down" },
                     ...(pb == null ? [] : bell.inTime
                       ? [{ k: `Clear by the final bell, ${nights} ${plural(nights, "night")} away`, v: <Price value={bell.over} />, tone: "up" as const }]
                       : [{ k: `Back by the final bell, ${nights} ${plural(nights, "night")} away`, v: <><Price value={bell.byBell} /> of <Price value={cost} /></>, tone: "down" as const }]),
                   ]}
                   verdict={pb == null ? <>Today's buyers would not pay enough for the extra to cover the bigger upkeep. Hold off.</>
                     : !bell.inTime ? <>The extra takes about <b>{pb} nights</b> to cover the upgrade, and the term ends in {nights}. Only about {bell.byBell.toLocaleString()} of the {cost.toLocaleString()} comes back before the bell.</>
                     : <>Selling the extra to today's buyers, the upgrade pays itself back in about <b>{pb} {plural(pb, "night")}</b>, with {nights} to go.</>}
                   verdictTone={pb == null || !bell.inTime ? "warn" : "good"} cta={`Upgrade for ${cost.toLocaleString()}`} cost={cost} coins={coins}
                   onConfirm={async () => { const ok = await ops.upgrade(f.id); if (ok) { sfx.play("fanfare"); haptic("success"); fx.confetti({ n: 40 }); } return ok; }} />
        );
      })()}
      {ask?.kind === "scrubber" && (() => {
        const f = owned.find((x) => x.id === ask.id); const d = f && defOf(f.kind);
        if (!f || !d) return null;
        const cost = bal(catalog, "scrubber_cost", 600);
        const out = nightFor(d, f.tier, f.workers, state, catalog, px).planned * d.smog_per_unit;
        return (
          <Confirm open onClose={() => setAsk(null)} good={d.output} title={`Fit a scrubber to the ${d.name}?`} sub="Keeps the town's air clearer"
                   rows={[
                     { k: "The scrubber costs", v: <Price value={cost} /> },
                     { k: "Smog from this works", v: <>{out} to <b>{Math.round(out * bal(catalog, "scrubber_emission_mult", 0.25))}</b> a night</> },
                   ]}
                   verdict={<>Smog slows every works in town once it passes {bal(catalog, "smog_efficiency_threshold", 200)}, yours included. A scrubber is a cost you pay so the whole class can keep working.</>}
                   cta={`Fit it for ${cost.toLocaleString()}`} cost={cost} coins={coins}
                   onConfirm={async () => { const ok = await ops.scrubber(f.id); if (ok) { sfx.play("success"); haptic("success"); } return ok; }} />
        );
      })()}
    </div>
  );
}
