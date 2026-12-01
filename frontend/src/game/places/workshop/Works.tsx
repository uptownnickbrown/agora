/* WORKS: the buildings that work while you sleep. Each card says what the
   works makes tonight, what it costs to run, who works there (with the next
   hand's added output, so diminishing returns are visible) and why it would
   sit idle. Building and upgrading always show the honest payback first. */
import React, { useMemo, useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Art, Btn, cx, GoodIcon, Icon, Paper, Price, Sheet, Tag } from "../../../ui";
import { bal, nightFor, outputAt, payback, plural, smogEfficiency, wage, weatherMult } from "./calc";
import type { Night } from "./calc";
import { useW } from "./data";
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
  const { state, catalog, going, ops, goMarket } = useW();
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
  const dry = (state.world.conditions || []).some((c) => c.kind === "drought");

  const owned = state.facilities;
  const buildable = useMemo(() => defs.filter((d) => d.unlocked && (!d.license_required || licences.includes(d.output)))
    .map((d) => ({ d, n: nightFor(d, 1, 0, state, catalog, going) }))
    .sort((a, b) => b.n.net / b.d.tiers[0].build_cost - a.n.net / a.d.tiers[0].build_cost), [defs, state, catalog, going, licences]);
  const later = defs.filter((d) => !d.unlocked || (d.license_required && !licences.includes(d.output)));

  const nameOf = (id: string) => state.goods.find((g) => g.id === id)?.name || catalog?.goods.find((g) => g.id === id)?.name || id;

  const idleLine = (n: Night, def: CatFacility) => {
    if (!n.idle && !n.shortOf) return null;
    if (n.idle?.kind === "no_coins") {
      return { text: <>Idle tonight. Upkeep and wages come to <Price value={n.idle.need} /> and you hold <Price value={n.idle.have} />.</>, fix: null as null | { good: string } };
    }
    const g = (n.idle?.kind === "no_inputs" ? n.idle.good : n.shortOf) || Object.keys(def.inputs)[0];
    if (n.idle) return { text: <>Idle tonight, with no {g} in the pack. Each {def.output} needs {def.inputs[g] ?? 1} {g}.</>, fix: { good: g } };
    return { text: <>Will run short tonight: {n.makes} of {n.planned}, for want of {g}.</>, fix: { good: g } };
  };

  return (
    <div className="a2-wk-works">
      {(slowed || dry) && (
        <Paper tone="solid" pad="tight" className="a2-wk-weather">
          <Art src="/assets/ui/icon_smog.png" />
          <span>
            {slowed && <>Smog is slowing every works to <b>{Math.round(smogEff * 100)}%</b>. A scrubber cuts what a works adds to it. </>}
            {dry && <>The dry spell thins the fields and digs to <b>45%</b>.</>}
          </span>
        </Paper>
      )}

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
            const night = nightFor(def, f.tier, f.workers, state, catalog, going);
            const draft = drafts[f.id] ?? f.workers;
            const mult = smogEff * weatherMult(state, def);
            const nextTier = f.tier < def.max_tier ? def.tiers[f.tier] : null;
            const nextNight = nextTier ? nightFor(def, f.tier + 1, f.workers, state, catalog, going) : null;
            const hiring = week >= hireWeek;
            const unit = going(def.output) - Object.entries(def.inputs).reduce((s, [g, n]) => s + n * going(g), 0);
            const idle = idleLine(night, def);
            const outAt = (k: number) => outputAt(def, f.tier, k, mult);
            const draftDelta = outAt(draft) - outAt(f.workers);
            const draftNet = draftDelta * unit - (draft - f.workers) * w;
            const dirty = draft !== f.workers;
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
                  <span className={cx("a2-wk-works-card__net", night.net >= 0 ? "a2-up" : "a2-down")}>
                    {night.net >= 0 ? "Earns" : "Loses"} about <Price value={Math.abs(Math.round(night.net))} /> a night
                  </span>
                </div>
                {Object.keys(def.inputs).length > 0 && (
                  <p className="a2-small">Each {def.output} uses {Object.entries(def.inputs).map(([g, n]) => `${n} ${g}`).join(" and ")}, taken from your pack at the close.</p>
                )}

                {idle && (
                  <div className="a2-wk-idle" role="alert">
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
                        const add = outAt(i + 1) - outAt(i);
                        const pays = add * unit >= w;
                        const hired = i < draft;
                        const stateOf = hired ? "hired" : i === draft ? "next" : "later";
                        return (
                          <button key={i} type="button" className={cx("a2-wk-hand-btn", `is-${stateOf}`, !pays && "is-dud")}
                                  aria-label={hired ? `Let hand ${i + 1} go` : `Hire hand ${i + 1}`}
                                  onPointerDown={() => { sfx.play("tick", { n: i }); haptic("tick"); }}
                                  onClick={() => setDrafts({ ...drafts, [f.id]: i < draft ? i : i + 1 })}>
                            <Hand state={stateOf} />
                            <em>{add > 0 ? `+${add}` : "0"}</em>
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
                        <>No hands yet. The next one adds <b>{Math.max(0, outAt(1) - outAt(0))}</b> {nameOf(f.output).toLowerCase()} a night for <Price value={w} />.</>
                      ) : (
                        <>{f.workers} {plural(f.workers, "hand")} at work. The next adds <b>{Math.max(0, outAt(f.workers + 1) - outAt(f.workers))}</b>{outAt(f.workers + 1) - outAt(f.workers) <= 0 && " (no more room)"}, and each hand adds a little less than the last.</>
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
                    <Btn variant="paper" size="sm" onClick={() => setAsk({ kind: "upgrade", id: f.id })}>
                      Upgrade <Price value={nextTier.build_cost} />
                    </Btn>
                  )}
                  {nextTier && week < upWeek && <span className="a2-small a2-wk-soon"><Icon.lock /> Tier {f.tier + 1} opens in week {upWeek}</span>}
                  {!nextTier && <Tag tone="gold">Top tier</Tag>}
                  {f.scrubber ? <Tag tone="sage">Scrubber fitted</Tag>
                    : week >= scrubWeek ? <Btn variant="paper" size="sm" onClick={() => setAsk({ kind: "scrubber", id: f.id })}>Fit a scrubber <Price value={bal(catalog, "scrubber_cost", 250)} /></Btn> : null}
                </div>
              </Paper>
            );
          })}
        </div>
      )}

      <h3 className="a2-h a2-wk-sub">{buildable.length > 0 ? "Build a works" : "Works to come"}</h3>
      <div className="a2-wk-build">
        {buildable.map(({ d, n }) => {
          const cost = d.tiers[0].build_cost;
          const pb = payback(cost, n.net);
          const have = owned.filter((o) => o.kind === d.id).length;
          return (
            <button key={d.id} type="button" className={cx("a2-wk-bcard", coins < cost && "is-poor")} onClick={() => setAsk({ kind: "build", def: d })}>
              <GoodIcon good={d.output} size={44} />
              <b>{d.name}</b>
              <span className="a2-small">{d.tiers[0].output_per_day} {nameOf(d.output).toLowerCase()} a night</span>
              <span className="a2-wk-bcard__cost"><Price value={cost} /></span>
              <span className={cx("a2-wk-bcard__pb", pb == null ? "a2-down" : "a2-up")}>
                {pb == null ? "Loses money today" : `Pays back in about ${pb} ${plural(pb, "night")}`}
              </span>
              {have > 0 && <i className="a2-wk-bcard__own">you own {have}</i>}
            </button>
          );
        })}
        {later.map((d) => (
          <div key={d.id} className="a2-wk-bcard is-locked" aria-label={`${d.name}, not open yet`}>
            <GoodIcon good={d.output} size={44} />
            <b>{d.name}</b>
            <span className="a2-small">{d.tiers[0].output_per_day} {nameOf(d.output).toLowerCase()} a night</span>
            <span className="a2-wk-bcard__cost"><Price value={d.tiers[0].build_cost} /></span>
            <span className="a2-wk-bcard__why"><Icon.lock />{d.license_required && d.unlocked ? "Needs a Crown licence" : `Opens in week ${d.unlock_week}`}</span>
          </div>
        ))}
      </div>

      {/* ───── confirms ───── */}
      {ask?.kind === "build" && (() => {
        const d = ask.def; const cost = d.tiers[0].build_cost; const n = nightFor(d, 1, 0, state, catalog, going); const pb = payback(cost, n.net);
        return (
          <Confirm open onClose={() => setAsk(null)} good={d.output} title={`Build a ${d.name}?`}
                   sub={`It makes ${d.tiers[0].output_per_day} ${nameOf(d.output).toLowerCase()} a night`}
                   rows={[
                     { k: "Building it costs", v: <Price value={cost} /> },
                     { k: "Upkeep each night", v: <Price value={d.tiers[0].upkeep} /> },
                     { k: "Output at going prices", v: <Price value={Math.round(n.outWorth)} /> },
                     { k: "Left after upkeep and inputs", v: <><Price value={Math.abs(Math.round(n.net))} /> a night</>, tone: n.net >= 0 ? "up" : "down" },
                   ]}
                   verdict={pb == null
                     ? <>At today's prices this would lose money every night. Wait for a better price or cheaper inputs.</>
                     : <>At today's prices it pays itself back in about <b>{pb} {plural(pb, "night")}</b>. {Object.keys(d.inputs).length > 0 && <>It eats {Object.entries(d.inputs).map(([g, q]) => `${q} ${g}`).join(" and ")} for every {d.output}, so keep the pack stocked.</>}</>}
                   verdictTone={pb == null ? "warn" : "good"} cta={`Build it for ${cost.toLocaleString()}`} cost={cost} coins={coins}
                   onConfirm={async () => { const ok = await ops.build(d.id); if (ok) { sfx.play("fanfare"); haptic("success"); fx.confetti(); } return ok; }} />
        );
      })()}
      {ask?.kind === "upgrade" && (() => {
        const f = owned.find((x) => x.id === ask.id); const d = f && defOf(f.kind);
        if (!f || !d || f.tier >= d.max_tier) return null;
        const cost = d.tiers[f.tier].build_cost;
        const now = nightFor(d, f.tier, f.workers, state, catalog, going), nxt = nightFor(d, f.tier + 1, f.workers, state, catalog, going);
        const extra = nxt.net - now.net; const pb = payback(cost, extra);
        return (
          <Confirm open onClose={() => setAsk(null)} good={d.output} title={`Upgrade the ${d.name}?`} sub={`Tier ${f.tier} to tier ${f.tier + 1}`}
                   rows={[
                     { k: "The upgrade costs", v: <Price value={cost} /> },
                     { k: "Makes a night", v: <>{now.planned} to <b>{nxt.planned}</b></> },
                     { k: "Upkeep a night", v: <>{now.upkeep} to <b>{nxt.upkeep}</b></> },
                     { k: "Adds, after upkeep", v: <><Price value={Math.abs(Math.round(extra))} /> a night</>, tone: extra >= 0 ? "up" : "down" },
                   ]}
                   verdict={pb == null ? <>At today's prices the bigger works earns no more than the small one. Hold off.</> : <>At today's prices the upgrade pays itself back in about <b>{pb} {plural(pb, "night")}</b>.</>}
                   verdictTone={pb == null ? "warn" : "good"} cta={`Upgrade for ${cost.toLocaleString()}`} cost={cost} coins={coins}
                   onConfirm={async () => { const ok = await ops.upgrade(f.id); if (ok) { sfx.play("fanfare"); haptic("success"); fx.confetti({ n: 40 }); } return ok; }} />
        );
      })()}
      {ask?.kind === "scrubber" && (() => {
        const f = owned.find((x) => x.id === ask.id); const d = f && defOf(f.kind);
        if (!f || !d) return null;
        const cost = bal(catalog, "scrubber_cost", 250);
        const out = nightFor(d, f.tier, f.workers, state, catalog, going).planned * d.smog_per_unit;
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
