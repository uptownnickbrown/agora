/* "Does the shop pay?" The honest comparison, straight from the town's own
   numbers (GET /shop/pays): what the Market's waiting buyers pay this minute
   against what walk-ins pay at the counter, and what the player's own recent
   rushes really took against what the Market would have given for the same
   goods. When the Market wins, the card says so. On a server without the
   route there is no card. */
import React, { useState } from "react";
import { sfx } from "../../../juice";
import { Coin, cx, GoodIcon, Icon, Sheet } from "../../../ui";
import type { Pays, PaysGood } from "./types";
import { marketFor, suggestFor } from "./verdict";
import { fmt, goodName, unit } from "./words";

/* One number per good, the same as every other shop screen: the shelf's own recommendation when the town sent one (the pays
   route's figure only when it did not), and the Market's live best buyer when known. */
const one = (g: PaysGood): PaysGood => {
  const s = suggestFor(g.good_id), m = marketFor(g.good_id);
  const tag = s && s.confidence !== "too_few" && s.tag > 0 ? s.tag : g.suggest;
  return { ...g, suggest: tag, market_one: m ? m.pays ?? 0 : g.market_one, line: s?.basis || g.line };
};

const pct = (n: number | null | undefined) => (n == null ? "" : `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`);

/** Two bars on one scale: the counter against the Market. */
export function Bars({ counter, market, counterLabel, marketLabel }: { counter: number; market: number; counterLabel: string; marketLabel: string }) {
  const top = Math.max(counter, market, 1);
  return (
    <span className="a2-pays__bars">
      <span className="a2-pays__bar a2-pays__bar--counter">
        <small>{counterLabel}</small>
        <i><em style={{ width: `${Math.max(6, (counter / top) * 100)}%` }} /></i>
        <b className="a2-num"><Coin size={15} />{fmt(counter)}</b>
      </span>
      <span className="a2-pays__bar a2-pays__bar--market">
        <small>{marketLabel}</small>
        <i><em style={{ width: `${Math.max(market > 0 ? 6 : 0, (market / top) * 100)}%` }} /></i>
        <b className="a2-num">{market > 0 ? <><Coin size={15} />{fmt(market)}</> : "nobody buying"}</b>
      </span>
    </span>
  );
}

/** The good the card leads with: whatever is on the shelves in the greatest number, else the biggest pile in the pack. */
const lead = (p: Pays): PaysGood | null => [...p.goods].sort((a, b) => b.on_shelf - a.on_shelf || b.held - a.held)[0] ?? null;

function Row({ g: raw, onPick }: { g: PaysGood; onPick?: (good: string) => void }) {
  const g = one(raw), s = suggestFor(g.good_id);
  const tagOff = g.tag != null && g.tag_can_pay_pct != null;
  return (
    <button type="button" className="a2-pays__row" onClick={() => onPick?.(g.good_id)} disabled={!onPick}>
      <span className="a2-pays__rowhead">
        <GoodIcon good={g.good_id} size={34} />
        <b>{goodName(g.good_id)}</b>
        {g.edge_pct != null && <em className={cx("a2-pays__edge", g.edge_pct > 0 ? "is-up" : g.edge_pct < 0 ? "is-down" : "")}>{pct(g.edge_pct)}</em>}
      </span>
      <Bars counter={g.suggest} market={g.market_one} counterLabel={`Pip's tag, a ${unit(g.good_id)}`} marketLabel="The Market pays, right now" />
      <span className="a2-pays__rowfoot">
        <span>
          {tagOff
            ? <>Your tag is <b>{fmt(g.tag!)}</b>: about <b>{Math.max(0, Math.min(10, Math.round(g.tag_can_pay_pct! / 10)))} in 10</b> walk-ins can pay it.</>
            : s?.basis ? <>{s.basis}</> : <>About <b>{Math.round(g.can_pay_pct / 10)} in 10</b> walk-ins can pay <b>{fmt(g.suggest)}</b>.</>}
        </span>
        {onPick && <Icon.chevron />}
      </span>
    </button>
  );
}

export function PaysCard({ pays, onPick }: { pays: Pays; /** open the tag sheet for a good */ onPick?: (good: string) => void }) {
  const [open, setOpen] = useState(false);
  const y = pays.yours, l = lead(pays), g = l ? one(l) : null;
  if (!y && !g) return null;
  const edge = y ? y.edge_pct : g!.edge_pct;
  const tone = edge == null ? "" : edge > 0 ? "is-up" : edge < 0 ? "is-down" : "";
  return (
    <>
      <button type="button" className={cx("a2-pays", tone)} onClick={() => { sfx.play("page"); setOpen(true); }} aria-label={y ? y.line : g!.line}>
        <img className="a2-pays__icon" src="/assets/ui/icon_scale.png" alt="" draggable={false} />
        <span className="a2-pays__words">
          <b>
            {y ? (edge != null && edge > 0 ? "Your counter beat the Market" : edge != null && edge < 0 ? "The Market beat your counter" : "Your counter matched the Market")
              : edge == null ? `Nobody at the Market wants ${goodName(g!.good_id).toLowerCase()} today` : edge > 0 ? "Walk-ins pay more than the Market" : "The Market pays as much today"}
          </b>
          <small>
            {y ? <><em className="a2-num">{fmt(y.took)}</em> for your last {fmt(y.units)} sold. The Market's buyers would have paid <em className="a2-num">{fmt(y.market_would_pay)}</em> for all of them at once, each one lower down its list</>
              : <>About <em className="a2-num">{fmt(g!.suggest)}</em> a {unit(g!.good_id)} here{g!.market_one > 0 ? <>, <em className="a2-num">{fmt(g!.market_one)}</em> there</> : ""}, for {goodName(g!.good_id).toLowerCase()}</>}
          </small>
          <span className="a2-pays__mini" aria-hidden>
            <i className="is-counter" style={{ width: `${Math.max(8, ((y ? y.took : g!.suggest) / Math.max(1, y ? Math.max(y.took, y.market_would_pay) : Math.max(g!.suggest, g!.market_one))) * 100)}%` }} />
            <i className="is-market" style={{ width: `${Math.max(4, ((y ? y.market_would_pay : g!.market_one) / Math.max(1, y ? Math.max(y.took, y.market_would_pay) : Math.max(g!.suggest, g!.market_one))) * 100)}%` }} />
          </span>
        </span>
        {edge != null && <b className={cx("a2-pays__badge a2-num", tone)}>{pct(edge)}</b>}
        <Icon.chevron />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Does the shop pay?" label="Does the shop pay?" sub="The Market's buyers against your walk-ins, good by good"
             icon={<img src="/assets/ui/icon_scale.png" alt="" width={44} height={44} />}>
        <div className="a2-pays__sheet">
          {y && <p className="a2-pays__yours"><b>From your own till.</b> {y.line}</p>}
          {pays.goods.map((x) => <Row key={x.good_id} g={x} onPick={onPick ? (good) => { setOpen(false); onPick(good); } : undefined} />)}
          {pays.note && <p className="a2-pays__note">{pays.note}</p>}
        </div>
      </Sheet>
    </>
  );
}
