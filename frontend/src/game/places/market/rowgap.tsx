/* When a classmate's shop tag sits under what a buyer in this lane pays, the
   gap is coppers on the cobbles. Pip points it out from the lane: buy on Shop
   Row, sell here, keep the difference. Do it (or watch others do it) and the
   two prices walk toward each other, which is the lesson. The same strip
   warns a player whose own shop tag sits under the Market's best buyer. */
import React, { useEffect, useMemo, useState } from "react";
import { haptic, sfx } from "../../../juice";
import { Btn, Coin, Icon, Portrait, Sheet } from "../../../ui";
import { portraitUrl } from "../../model";
import { game, useGame } from "../../store";
import { counterparts, fmt, nick, unit } from "./logic";
import type { MarketSource, RowLite } from "./data";
import type { Lane } from "./types";

export type { RowLite };
export interface RowOffer { shop: RowLite; price: number; qty: number }
export interface RowGapInfo {
  bid: number; buyer: string;
  offers: RowOffer[];
  /** coppers the gap is worth today, walking the lane's buyers against the Row's shelves */
  worth: number; units: number;
  /** the player's own shop tag, when it sits under the lane's best buyer */
  own: number | null;
}

/** What the Row offers under this lane's best buyer, within what a classmate may buy today. */
export function rowGap(lane: Lane, shops: RowLite[] | null, myTag: number | null, coins: number): RowGapInfo | null {
  const buyers = counterparts(lane, "sell");
  const top = buyers[0];
  if (!top) return null;
  const bid = top.price;
  const offers: RowOffer[] = [];
  for (const s of shops ?? []) {
    if (s.me) continue;
    const sh = s.shelves.find((x) => x.good_id === lane.good_id && x.qty > 0);
    if (!sh || sh.price >= bid || sh.price > coins) continue;
    const left = s.limits?.left_today ?? 8;
    const band = s.limits?.bands?.[lane.good_id];
    if (left <= 0 || (band && (sh.price < band[0] || sh.price > band[1]))) continue;
    offers.push({ shop: s, price: sh.price, qty: Math.min(sh.qty, left) });
  }
  offers.sort((a, b) => a.price - b.price);
  // walk the cheapest shelves against the keenest buyers while it still pays
  let worth = 0, units = 0, purse = coins;
  const asks = offers.flatMap((o) => Array.from({ length: o.qty }, () => o.price));
  const bids = buyers.flatMap((r) => Array.from({ length: Math.min(r.qty, 40) }, () => r.price));
  for (let i = 0; i < Math.min(asks.length, bids.length); i++) {
    if (bids[i] <= asks[i] || purse < asks[i]) break;
    worth += bids[i] - asks[i]; units += 1; purse -= asks[i];
  }
  const own = myTag != null && myTag > 0 && myTag < bid ? myTag : null;
  if (!units && own == null) return null;
  return { bid, buyer: nick(top.owner.name), offers: units ? offers : [], worth, units, own };
}

/** GET /shops once per lane visit (and again after a minute), when the source can. */
export function useRow(src: MarketSource, good: string): RowLite[] | null {
  const [rows, setRows] = useState<RowLite[] | null>(null);
  useEffect(() => {
    if (!src.row) return;
    let live = true;
    const load = () => src.row!().then((r) => { if (live) setRows(r); }).catch(() => {});
    load();
    const t = window.setInterval(() => { if (!document.hidden) load(); }, 60000);
    return () => { live = false; window.clearInterval(t); };
  }, [src, good]);
  return rows;
}

/* ── a trip to the Row, remembered so the sale back here can be named ── */

const TRIP = "a2_mk_rowtrip";
interface Trip { wid: string; good: string; price: number; day: number; bid: number }
export function noteTrip(t: Trip) { try { localStorage.setItem(TRIP, JSON.stringify(t)); } catch { /* private window */ } }
/** The trip this sale completes, if any (and forget it). */
export function takeTrip(wid: string | null, good: string, day: number, soldAt: number): Trip | null {
  try {
    const t = JSON.parse(localStorage.getItem(TRIP) ?? "null") as Trip | null;
    if (!t || t.wid !== wid || t.good !== good || day - t.day > 1 || soldAt <= t.price) return null;
    localStorage.removeItem(TRIP);
    return t;
  } catch { return null; }
}
const SEEN = "a2_mk_rowgap_seen";
const seenOnce = (): boolean => { try { return localStorage.getItem(SEEN) === "1"; } catch { return true; } };

/* ── the strip and its sheet ── */

export function RowGapStrip({ lane, gap }: { lane: Lane; gap: RowGapInfo }) {
  const [open, setOpen] = useState(false);
  const wid = useGame((s) => s.wid);
  const day = useGame((s) => s.state?.world.day ?? 0);
  const name = lane.name.toLowerCase();
  const u = unit(lane.good_id, 1), us = unit(lane.good_id, 2);
  const cheap = gap.offers[0];
  const fresh = useMemo(() => !seenOnce(), []);
  const show = () => {
    sfx.play("page"); haptic("tap"); setOpen(true);
    try { localStorage.setItem(SEEN, "1"); } catch { /* private window */ }
  };
  const visit = () => {
    if (cheap) noteTrip({ wid: wid ?? "", good: lane.good_id, price: cheap.price, day, bid: gap.bid });
    setOpen(false);
    game().go("shop", { params: { room: "row" } });
  };

  const title = cheap ? `${lane.name} at ${cheap.price} on Shop Row` : `Your shop tags ${name} at ${gap.own}`;
  const sub = `${gap.buyer} pays ${gap.bid} here`;
  return (
    <>
      <button type="button" className={`a2-rowgap${fresh ? " is-fresh" : ""}`} onClick={show}>
        <img src="/assets/pip/pip_pointing.png" alt="" draggable={false} />
        <span><b>{title}</b><small>{sub}</small></span>
        {cheap && gap.worth > 0 && <em><Coin size={14} />+{fmt(gap.worth)}</em>}
        <Icon.chevron size={18} />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={cheap ? "A gap between two prices" : "Your tag is under the Market"}
             sub={`${lane.name} on Shop Row and in this lane`}
             icon={<img src="/assets/pip/pip_pointing.png" alt="" style={{ width: 44, height: 44, objectFit: "contain" }} />}
             footer={cheap
               ? <Btn variant="gold" block onClick={visit}>Walk to Shop Row</Btn>
               : <Btn variant="gold" block onClick={() => { setOpen(false); game().go("shop"); }}>Change the tag in your shop</Btn>}>
        <div className="a2-rowgap__sheet">
          {cheap ? (
            <>
              <p className="a2-rowgap__pip">
                {cheap.shop.shop_name} sells {name} at <b>{cheap.price}</b>. {gap.buyer} pays <b>{gap.bid}</b> for it in this lane.
                Buy on the Row, sell here, and the difference is yours.
              </p>
              <ul className="a2-rowgap__list">
                {gap.offers.slice(0, 4).map((o) => (
                  <li key={o.shop.player_id}>
                    <Portrait name={o.shop.name} src={portraitUrl(o.shop.portrait)} size={40} />
                    <span className="a2-rowgap__who"><b>{o.shop.shop_name}</b><small>{o.qty} you can buy today</small></span>
                    <i><Coin size={15} />{o.price}</i>
                  </li>
                ))}
              </ul>
              <div className="a2-rowgap__worth">
                <span>Worth today, if nobody beats you to it</span>
                <b><Coin size={18} />+{fmt(gap.worth)}</b>
                <small>{gap.units} {gap.units === 1 ? u : us}, bought on the Row and sold down this lane's buyers</small>
              </div>
              <p className="a2-rowgap__why">
                Watch what happens next. Every trader who does this empties the cheap shelves and fills the buyers here,
                so the Row's price climbs and the lane's falls until there is no gap left. Nobody tells the two prices to meet.
              </p>
            </>
          ) : (
            <p className="a2-rowgap__pip">
              Your shop tags {name} at <b>{gap.own}</b>, and {gap.buyer} pays <b>{gap.bid}</b> right here. A customer who talks you
              down to a rival's tag is getting a {u} the Market would pay more for. Sell the spare ones in this lane, or raise the tag.
            </p>
          )}
        </div>
      </Sheet>
    </>
  );
}
