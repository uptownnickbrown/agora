/* The lane's quieter pieces: Crown decrees as signage, the compact price
   chart, and the sheet for a stall or sign of your own. */
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { sfx } from "../../../juice";
import { Btn, cx, GoodIcon, Icon, IconBtn, Paper, PriceTag, Sheet } from "../../../ui";
import { chanceWord, clamp, count, counterparts, fmt, makePlan, nick, ord, queueSpot, rowKey, rulerSpan, unit } from "./logic";
import { Ruler, RulerMark } from "./parts";
import { CapQueue, chipOf, contraryWhy, daysAgoWord, DecreeHold, Dir, yesterdayOf } from "./prices";
import type { Lane, MyOrder, Side } from "./types";

/* ───────── Crown decrees, as signage ───────── */

export function Decrees({ lane, children }: { lane: Lane; children?: React.ReactNode }) {
  const { ceiling, floor, tax, subsidy } = lane.rules;
  const name = lane.name.toLowerCase();
  const u = unit(lane.good_id, 1);
  const signs: { icon: string; text: React.ReactNode }[] = [];
  if (ceiling != null) signs.push({ icon: "icon_ceiling", text: <>Crown price cap: no {name} may sell above <b>{ceiling}</b>.</> });
  if (floor != null) signs.push({ icon: "icon_floor", text: <>Crown price floor: no {name} may sell below <b>{floor}</b>.</> });
  if (tax > 0) signs.push({ icon: "icon_tax", text: <>Crown tax: sellers give up <b>{tax}</b> on every {u}.</> });
  // the Crown pays makers when they gather or craft; it no longer tops up a sale (older servers still do)
  const perMade = lane.subsidy_per_made ?? 0;
  if (perMade > 0) signs.push({ icon: "icon_subsidy", text: <>Crown bonus: makers get <b>{perMade}</b> extra for every {u} they gather or craft.</> });
  else if (subsidy > 0) signs.push({ icon: "icon_subsidy", text: <>Crown bonus: sellers get <b>{subsidy}</b> extra on every {u}.</> });
  if (!signs.length && !children) return null;
  return (
    <div className="a2-lane__signs">
      {signs.map((s, i) => (
        <div key={i} className="a2-lane__sign"><img src={`/assets/ui/${s.icon}.png`} alt="" /><span>{s.text}</span></div>
      ))}
      {children}
    </div>
  );
}

/* ───────── a tag the price is defying today: "Drought, yet falling. Why?" ───────── */

/** The painted sign for each kind of push (art pass 3 has the weather shock, the cap and the floor). */
const AGAINST_ICON: Record<string, string> = { drought: "icon_shock", bumper: "icon_shock", ceiling: "icon_ceiling", floor: "icon_floor" };

/** One line under the lane's title when its tag and its price disagree. The
    tap is the payoff: Pip lays the two days side by side and says what is
    really moving the price. */
export function AgainstStrip({ lane, tag, dir, tagged }: {
  lane: Lane; tag: string; dir: Dir; tagged?: { id: string; name: string; tags: string[] }[];
}) {
  const [open, setOpen] = useState(false);
  if (lane.last_close == null) return null;
  const chip = chipOf(tag, dir);
  // a Stage 5 server sends the day price, and then `last_close` IS yesterday's day price
  const dayServer = lane.day_price_yesterday != null && lane.day_price_yesterday === lane.last_close;
  const y = yesterdayOf(lane.history, lane.last_close);
  const closes = lane.history.map((h) => h.close).filter((c): c is number => c != null);
  const why = contraryWhy({
    id: lane.good_id, name: lane.name, tag, dir, going: lane.going, lastClose: lane.last_close, closes,
    volToday: lane.today.volume, volYesterday: y?.volume ?? null, tagged, lastIsDayPrice: dayServer,
  });
  const name = lane.name.toLowerCase();
  const k = tag.startsWith("over:") ? tag.slice(5) : tag;
  const icon = AGAINST_ICON[k];
  const pct = Math.round((Math.abs(lane.going - lane.last_close) / lane.last_close) * 100);
  return (
    <>
      <button type="button" className="a2-against" onClick={() => { sfx.play("page"); setOpen(true); }}
              aria-label={`${chip.label}: ${lane.name} is ${dir === "down" ? "down" : "up"} ${pct}%. Why?`}>
        {icon ? <img src={`/assets/ui/${icon}.png`} alt="" draggable={false} /> : <img src="/assets/pip/pip_pointing.png" alt="" draggable={false} />}
        <span><b>{chip.label}</b><small> {lane.name} is {dir === "down" ? "down" : "up"} {pct}% against the {k === "ceiling" || k === "floor" ? "Crown's rule" : "news"}.</small></span>
        <i>Why?</i>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={`Why is ${name} ${dir === "down" ? "falling" : "rising"}?`}
             sub={`${chip.label.split(",")[0]} pushes it ${dir === "down" ? "up" : "down"}, and it went the other way.`}
             icon={<GoodIcon good={lane.good_id} size={40} />}
             footer={<Btn variant="gold" block onClick={() => setOpen(false)}>Back to the lane</Btn>}>
        <div className="a2-against__sheet">
          <div className="a2-against__days">
            <div>
              <small>Yesterday</small>
              <b>{fmt(lane.last_close)}</b>
              <span>{dayServer ? "day price" : "close"}{y ? (y.volume === 1 ? ", on 1 deal" : `, on ${y.volume} deals`) : ""}</span>
              {dayServer && lane.last_print != null && lane.last_print !== lane.last_close && <span>last deal {fmt(lane.last_print)}</span>}
              {!dayServer && lane.day_price_yesterday != null && <span>day price {fmt(lane.day_price_yesterday)}</span>}
            </div>
            <i aria-hidden="true">→</i>
            <div className={cx(dir === "down" ? "is-down" : "is-up")}>
              <small>Today so far</small>
              <b>{fmt(lane.going)}</b>
              <span>{lane.today.volume === 1 ? "on 1 deal" : `on ${lane.today.volume} deals`}</span>
              {lane.today.low != null && lane.today.high != null && lane.today.low !== lane.today.high && <span>from {fmt(lane.today.low)} to {fmt(lane.today.high)}</span>}
            </div>
          </div>
          <div className="a2-against__pip">
            <img src="/assets/pip/pip_pointing.png" alt="" />
            <p><b>Pip</b>{why}</p>
          </div>
        </div>
      </Sheet>
    </>
  );
}

/* ───────── a cap with a queue at it: the shortage, on the day ───────── */

/** Buyers stand at the legal price and no stall will sell there. The strip
    counts them (wanted against offered at the cap), and the tap shows the two
    numbers side by side with Pip naming the gap. When the cap moved the price,
    the price before it rides along. */
export function ShortageStrip({ lane, q, hold }: { lane: Lane; q: CapQueue; hold: DecreeHold | null }) {
  const [open, setOpen] = useState(false);
  const name = lane.name.toLowerCase();
  const short = q.waiting - q.offered;
  const many = unit(lane.good_id, q.waiting);
  const when = hold ? daysAgoWord(hold.daysAgo) : null;
  const weather = lane.tags.includes("drought") ? `The drought still pushes ${name} up, so buyers` : lane.tags.includes("festival") ? `The festival crowds still push ${name} up, so buyers` : "Buyers";
  const pip = `The Crown says no ${name} may sell above ${q.cap}. ${weather} would pay more${hold ? `: ${when} they paid ${hold.free}` : ""}. At ${q.cap}, buyers want ${q.waiting} ${many} and ${q.offered === 0 ? "the stalls offer none" : `the stalls offer only ${q.offered}`}. Economists call that gap of ${short} a shortage: more is wanted at the legal price than anyone will sell.${q.gaveUp ? ` Another ${q.gaveUp} already gave up and went home today.` : ""} The waiting buyers go on tonight's record as unserved.`;
  return (
    <>
      <button type="button" className="a2-against is-held is-short" onClick={() => { sfx.play("page"); setOpen(true); }}
              aria-label={`Shortage at the cap: ${q.waiting} ${many} wanted at ${q.cap}, ${q.offered} for sale. Why?`}>
        <img src="/assets/ui/icon_ceiling.png" alt="" draggable={false} />
        <span><b>Shortage: {q.waiting} wanted at {fmt(q.cap)}</b><small> {q.offered === 0 ? "and not one" : `and only ${q.offered}`} {unit(lane.good_id, Math.max(1, q.offered))} for sale at the cap.</small></span>
        <i>Why?</i>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={`A shortage of ${name}`}
             sub={`No stall may ask over ${q.cap}.${hold ? ` Buyers paid ${hold.free} ${when}.` : ""}`}
             icon={<GoodIcon good={lane.good_id} size={40} />}
             footer={<Btn variant="gold" block onClick={() => setOpen(false)}>Back to the lane</Btn>}>
        <div className="a2-against__sheet">
          <div className="a2-against__days">
            <div className="is-up">
              <small>Wanted at {q.cap}</small>
              <b>{fmt(q.waiting)}</b>
              <span>{q.people === 1 ? "one buyer waiting" : q.people > 1 ? `${q.people} buyers waiting` : "buyers waiting"}</span>
            </div>
            <i aria-hidden="true">vs</i>
            <div className="is-down">
              <small>For sale at {q.cap}</small>
              <b>{fmt(q.offered)}</b>
              <span>{q.offered === 0 ? "no stall will sell" : "on the stalls"}</span>
            </div>
          </div>
          <div className="a2-against__pip">
            <img src="/assets/pip/pip_pointing.png" alt="" />
            <p><b>Pip</b>{pip}</p>
          </div>
        </div>
      </Sheet>
    </>
  );
}

/* ───────── a decree holding the price: "Held down by the Crown. Why?" ───────── */

/** When a cap (or floor) is what moved the price, the lane says so and shows
    the gap between the legal price and the last price the dealing set on its
    own. That gap is the shortage (or the surplus), and the tap names it. */
export function HeldStrip({ lane, hold }: { lane: Lane; hold: DecreeHold }) {
  const [open, setOpen] = useState(false);
  const name = lane.name.toLowerCase();
  const cap = hold.kind === "ceiling";
  const when = daysAgoWord(hold.daysAgo);
  const weather = lane.tags.find((t) => (cap ? ["drought", "festival"] : ["bumper", "lull"]).includes(t));
  const push = weather === "drought" ? `The drought still pushes ${name} up`
    : weather === "festival" ? `The festival crowds still push ${name} up`
    : weather === "bumper" ? `The bumper crop still pushes ${name} down`
    : weather === "lull" ? `The quiet spell still holds ${name} down` : null;
  const stalls = lane.stalls.reduce((n, r) => n + r.qty, 0);
  const buyers = lane.buyers.filter((r) => r.price >= hold.limit).reduce((n, r) => n + r.qty, 0);
  const seen = cap
    ? (stalls === 0
        ? ` Look at the lane: not one stall is open${buyers >= 3 ? `, and buyers want ${buyers} at the cap` : ""}.`
        : buyers > stalls && buyers >= 3 ? ` Look at the lane: buyers want ${buyers} at the cap and the stalls hold ${stalls}.` : "")
    : (buyers === 0 && stalls > 0 ? ` Look at the lane: ${stalls} wait on the stalls and nobody is buying at ${hold.limit}.` : "");
  const pip = cap
    ? `The Crown says no ${name} may sell above ${hold.limit}, and that is what moved the price. ${push ? `${push}, so buyers` : "Buyers"} would still pay more: ${when} they paid ${hold.free}. At ${hold.limit} more folk want ${name} than makers will sell, so stalls empty fast and some buyers go home with none.${seen} Economists call that a shortage.`
    : `The Crown says no ${name} may sell below ${hold.limit}, and that is what moved the price. ${push ? `${push}, and ${when}` : `${when[0].toUpperCase()}${when.slice(1)}`} it went for ${hold.free}. At ${hold.limit} makers bring more ${name} than folk will buy, so stalls sit full.${seen} Economists call that a surplus.`;
  return (
    <>
      <button type="button" className="a2-against is-held" onClick={() => { sfx.play("page"); setOpen(true); }}
              aria-label={`Held ${cap ? "down" : "up"} by the Crown: ${lane.name} went for ${hold.free} ${when}. Why?`}>
        <img src={`/assets/ui/${cap ? "icon_ceiling" : "icon_floor"}.png`} alt="" draggable={false} />
        <span><b>Held {cap ? "down" : "up"} by the Crown</b><small> {lane.name} went for {fmt(hold.free)} {when}, before the {cap ? "cap" : "floor"}.</small></span>
        <i>Why?</i>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={`Why is ${name} stuck at ${hold.limit}?`}
             sub={cap ? `Buyers paid ${hold.free} ${when}. Today no stall may ask over ${hold.limit}.` : `It went for ${hold.free} ${when}. Today nobody may sell under ${hold.limit}.`}
             icon={<GoodIcon good={lane.good_id} size={40} />}
             footer={<Btn variant="gold" block onClick={() => setOpen(false)}>Back to the lane</Btn>}>
        <div className="a2-against__sheet">
          <div className="a2-against__days">
            <div>
              <small>Before the {cap ? "cap" : "floor"}</small>
              <b>{fmt(hold.free)}</b>
              <span>{when}</span>
            </div>
            <i aria-hidden="true">→</i>
            <div className={cx(cap ? "is-down" : "is-up")}>
              <small>Today, by law</small>
              <b>{fmt(lane.going)}</b>
              <span>{cap ? "cap" : "floor"} {fmt(hold.limit)}</span>
            </div>
          </div>
          <div className="a2-against__pip">
            <img src="/assets/pip/pip_pointing.png" alt="" />
            <p><b>Pip</b>{pip}</p>
          </div>
        </div>
      </Sheet>
    </>
  );
}

/* ───────── "leave my price": what the Auction Ring sent me here to do ───────── */

export function StandHint({ lane, side, price, stand, onReset, onClose }: {
  lane: Lane; side: Side; price: number | null; stand: { price: number; qty?: number }; onReset: () => void; onClose: () => void;
}) {
  const name = lane.name.toLowerCase();
  const sell = side === "sell";
  // held against the live numbers on its own side: a stall against the stalls, a sign against the buyers
  const others = (sell ? lane.stalls : lane.buyers).filter((r) => !r.owner.mine);
  const ref = others.length ? others[0].price : null;
  const p = stand.price;
  const where = ref == null
    ? (sell ? "and no other stall is selling, so it is the first a shopper sees" : "and nobody else is buying, so it is first in line")
    : sell
      ? (p < ref ? `${ref - p} under the next stall (stalls sell at ${ref}), so it should go first` : p === ref ? `level with the cheapest stall at ${ref}` : `${p - ref} over the cheapest stall at ${ref}, so it may wait`)
      : (p > ref ? `${p - ref} over the keenest buyer (the Market pays ${ref}), so it is first in line` : p === ref ? `level with the keenest buyer at ${ref}` : `${ref - p} under what the Market pays (${ref}), so it may wait`);
  const moved = price != null && price !== stand.price;
  return (
    <div className="a2-lane__stand" role="note">
      <img src="/assets/ui/bell.png" alt="" draggable={false} />
      <span className="a2-lane__standtxt">
        <b>{sell ? `Your price: a stall at ${stand.price}` : `Your price: a sign at ${stand.price}`}</b>
        <small>{sell ? `Waits here for a buyer, ${where}.` : `Waits here for a seller, ${where}. Coppers are set aside.`}</small>
      </span>
      {moved && <button type="button" className="a2-lane__standbtn" onClick={() => { sfx.play("tap"); onReset(); }}>Back to {stand.price}</button>}
      <button type="button" className="a2-lane__standx" aria-label="Dismiss this note" onClick={onClose}><Icon.close size={14} /></button>
    </div>
  );
}

/* ───────── the compact price chart ───────── */

function useWidth(ref: React.RefObject<HTMLElement>, fallback = 320) {
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const m = () => setW(el.clientWidth || fallback);
    m();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(m);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, fallback]);
  return w;
}

/** A price that has not moved in days is not "nothing happening": somebody is
      holding it there. Say who, and what the player could do about it. */
function steadyLine(lane: Lane): React.ReactNode {
  const closes = lane.history.map((h) => h.close).filter((c): c is number => c != null);
  let n = 0;
  for (let i = closes.length - 1; i >= 0 && closes[i] === lane.going; i--) n += 1;
  const { high, low } = lane.today;
  if (n < 3 || (high != null && low != null && high !== low)) return null;
  const stall = lane.stalls.find((r) => !r.owner.mine), buyer = lane.buyers.find((r) => !r.owner.mine);
  const name = lane.name;
  if (stall && stall.owner.kind === "caravan" && stall.price <= lane.going * 1.03) {
    return (
      <>{name} has sat at <b>{lane.going}</b> for {n} days. The caravans keep stalls stocked at <b>{stall.price}</b>, so no buyer needs to pay more.
        {stall.price > 2 && <> Ask <b>{stall.price - 1}</b> and the next buyer comes to you first.</>}</>
    );
  }
  if (stall && buyer) {
    return (
      <>{name} has sat at <b>{lane.going}</b> for {n} days: {nick(stall.owner.name)} sells at <b>{stall.price}</b> and the keenest buyer pays <b>{buyer.price}</b>.
        Whoever gives way first sets the new price.</>
    );
  }
  return <>{name} has sat at <b>{lane.going}</b> for {n} days. The first new stall or buyer will move it.</>;
}

export function PriceChart({ lane }: { lane: Lane }) {
  const ref = useRef<HTMLDivElement>(null);
  const W = useWidth(ref), H = 132;
  const closes = lane.history.filter((h) => h.close != null).slice(-13) as { day: number; close: number }[];
  const { high, low } = lane.today;
  const hiT = Math.max(high ?? lane.going, lane.going), loT = Math.min(low ?? lane.going, lane.going);
  const all = closes.map((c) => c.close).concat([hiT, loT]);
  let lo = Math.min(...all), hi = Math.max(...all);
  const pad = Math.max(1, (hi - lo) * 0.18);
  lo = Math.max(0, lo - pad); hi += pad;
  const X0 = 34, X1 = W - 46, Y0 = 12, Y1 = H - 24;
  const n = closes.length;
  const x = (i: number) => X0 + (n ? (i / n) * (X1 - X0) : 0);
  const y = (p: number) => Y1 - ((p - lo) / Math.max(1, hi - lo)) * (Y1 - Y0);
  const line = closes.map((c, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(c.close).toFixed(1)}`).join("");
  const xt = X1;
  const up = lane.last_close != null && lane.going > lane.last_close, down = lane.last_close != null && lane.going < lane.last_close;
  const steady = steadyLine(lane);
  return (
    <Paper className="a2-lane__chart">
      <div className="a2-lane__charthead">
        <b>{lane.name} these past days</b>
        <span>
          {steady ?? (
            <>
              {lane.last_close != null && (lane.day_price_yesterday !== undefined && lane.day_price_yesterday != null
                ? <>Yesterday's day price, the average of its deals, was <b>{lane.day_price_yesterday}</b>{lane.last_print != null && lane.last_print !== lane.day_price_yesterday ? <>; its last deal was <b>{lane.last_print}</b></> : null}. </>
                : <>Yesterday closed at <b>{lane.last_close}</b>. </>)}
              {high != null && low != null ? (high === low ? <>Today every deal was at <b>{high}</b>.</> : <>Today from <b>{low}</b> to <b>{high}</b>.</>) : "No deals yet today."}
            </>
          )}
        </span>
      </div>
      <div ref={ref}>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${lane.name} ${lane.day_price_yesterday !== undefined ? "day prices" : "closing prices"} and today's range`}>
          {[lo + pad, hi - pad].map((p, i) => (
            <g key={i}>
              <line x1={X0} x2={X1 + 8} y1={y(p)} y2={y(p)} className="a2-pc__grid" />
              <text x={X0 - 6} y={y(p) + 4} textAnchor="end" className="a2-pc__tick">{Math.round(p)}</text>
            </g>
          ))}
          {lane.last_close != null && (
            <>
              <line x1={X0} x2={X1 + 8} y1={y(lane.last_close)} y2={y(lane.last_close)} className="a2-pc__close" />
            </>
          )}
          {n > 1 && <path d={`${line}L${x(n - 1).toFixed(1)} ${Y1}L${X0} ${Y1}Z`} className="a2-pc__fill" />}
          {n > 1 && <path d={line} className="a2-pc__line" />}
          {closes.map((c, i) => <circle key={c.day} cx={x(i)} cy={y(c.close)} r={i === n - 1 ? 3.2 : 2} className="a2-pc__pt" />)}
          {n > 0 && <line x1={x(n - 1)} x2={xt} y1={y(closes[n - 1].close)} y2={y(lane.going)} className="a2-pc__lead" />}
          <line x1={xt} x2={xt} y1={y(hiT)} y2={y(loT)} className="a2-pc__range" />
          <line x1={xt - 5} x2={xt + 5} y1={y(hiT)} y2={y(hiT)} className="a2-pc__range" />
          <line x1={xt - 5} x2={xt + 5} y1={y(loT)} y2={y(loT)} className="a2-pc__range" />
          <circle cx={xt} cy={y(lane.going)} r="5" className={cx("a2-pc__now", up && "is-up", down && "is-down")} />
          <text x={xt + 10} y={y(lane.going) + 4} className="a2-pc__nowtext">{lane.going}</text>
          {n > 0 && <text x={X0} y={H - 6} className="a2-pc__tick">day {closes[0].day}</text>}
          <text x={xt} y={H - 6} textAnchor="middle" className="a2-pc__tick is-strong">today</text>
        </svg>
      </div>
    </Paper>
  );
}

/* ───────── my stalls and signs: reprice or pack up ───────── */

export function withoutOrder(lane: Lane, o: MyOrder): Lane {
  const which = o.side === "sell" ? "asks" : "bids";
  return {
    ...lane,
    my_orders: lane.my_orders.filter((x) => x.id !== o.id),
    held: lane.held + (o.side === "sell" ? o.remaining : 0),
    curve: { ...lane.curve, [which]: lane.curve[which].map(([p, q]) => [p, p === o.price ? Math.max(0, q - o.remaining) : q] as [number, number]) },
  };
}

export function OrderSheet({ order, price0, lane, coins, secs, busy, onClose, onMove, onPack }: {
  order: MyOrder | null;
  /** open on this price (the tag was dragged here) */
  price0?: number | null; lane: Lane; coins: number; secs?: number | null; busy: boolean;
  onClose: () => void; onMove: (o: MyOrder, price: number) => void; onPack: (o: MyOrder) => void;
}) {
  const [price, setPrice] = useState(order?.price ?? 1);
  const kept = useRef<MyOrder | null>(order);
  if (order) kept.current = order;
  useEffect(() => { if (order) setPrice(price0 ?? order.price); }, [order?.id, price0]);   // eslint-disable-line react-hooks/exhaustive-deps
  const o = kept.current;
  if (!o) return null;
  const sell = o.side === "sell";
  const span = rulerSpan(lane);
  const bare = withoutOrder(lane, o);
  const plan = makePlan(bare, o.side, o.remaining, price, coins + (sell ? 0 : o.price * o.remaining), secs);
  const here = queueSpot(bare, o.side, o.price);
  const u = count(lane.good_id, o.remaining);
  const word = plan.rest ? chanceWord(plan.rest.chance) : null;
  const moved = price !== o.price;
  const best = counterparts(bare, o.side)[0];
  const zone = !best ? null : sell ? { from: span.lo, to: best.price } : { from: best.price, to: span.hi };
  const marks: RulerMark[] = bare.buyers.slice(0, 10).map((r) => ({ key: rowKey("buy", r), price: r.price, face: r.owner, side: "buy" as Side }))
    .concat(bare.stalls.filter((r) => !r.owner.mine || r.price !== o.price).slice(0, 10).map((r) => ({ key: rowKey("sell", r), price: r.price, face: r.owner, side: "sell" as Side })));
  return (
    <Sheet open={!!order} onClose={onClose} title={sell ? `Your ${lane.name.toLowerCase()} stall` : `Your sign for ${lane.name.toLowerCase()}`}
           sub={sell ? `${u} out at ${o.price} each. ${ord(here.pos)} in line.` : `Offering ${o.price} each for ${u}. ${ord(here.pos)} in the queue.`}
           icon={<GoodIcon good={lane.good_id} size={40} />}
           footer={
             <div className="a2-osheet__foot">
               <Btn variant="paper" busy={busy} onClick={() => onPack(o)}>{sell ? "Pack it up" : "Take it down"}</Btn>
               <Btn variant="gold" busy={busy} disabled={!moved || !!plan.block} onClick={() => onMove(o, price)}>
                 {!moved ? "Pick a new price" : plan.kind === "rest" ? `Move it to ${price}` : sell ? `Sell ${plan.filled} now` : `Buy ${plan.filled} now`}
               </Btn>
             </div>
           }>
      <div className="a2-osheet">
        <div className="a2-osheet__tag">
          <IconBtn label="One copper less" icon={<Icon.minus />} onClick={() => setPrice((v) => clamp(v - 1, span.lo, span.hi))} />
          <PriceTag value={price} size="lg" />
          <IconBtn label="One copper more" icon={<Icon.plus />} onClick={() => setPrice((v) => clamp(v + 1, span.lo, span.hi))} />
        </div>
        <Ruler value={price} onChange={(v) => setPrice(v)} lo={span.lo} hi={span.hi} px={span.px} label={span.label}
               zone={zone} marks={marks}
               wallLo={lane.rules.floor != null ? `floor ${lane.rules.floor}` : null}
               wallHi={lane.rules.ceiling != null ? `cap ${lane.rules.ceiling}` : null}
               ariaLabel={sell ? "New price for your stall" : "New offer on your sign"} />
        <p className={cx("a2-osheet__line", plan.block && "is-bad")}>
          {plan.block ? plan.block
            : !moved ? (sell ? "Slide the price down to sell sooner, or up to hold out for more." : "Slide your offer up to buy sooner, or down to wait for a bargain.")
            : plan.kind === "rest" ? <>{plan.rest!.ahead === 0 ? "Front of the line" : `${ord(plan.rest!.pos)} in line, ${plan.rest!.ahead} ahead of you`} at {price}. Will it deal today? <b>{word!.word}.</b></>
            : sell ? <>At {price}, {plan.filled} {plan.filled === 1 ? "sells" : "sell"} at once for <b>{fmt(plan.purse)}</b>{plan.rest ? ` and ${plan.rest.qty} stay on the stall` : ""}.</>
            : <>At {price}, you get {plan.filled} at once for <b>{fmt(plan.gross)}</b>{plan.rest ? ` and keep waiting for ${plan.rest.qty}` : ""}.</>}
        </p>
        <p className="a2-small">{sell ? "Unsold goods come back to your pack" : "Coppers set aside come back to your purse"} when it is packed up, or by itself after day {o.expires_day}.</p>
      </div>
    </Sheet>
  );
}
