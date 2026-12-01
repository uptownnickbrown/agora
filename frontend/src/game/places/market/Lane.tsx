/* The Bazaar Lane for one good: the stage of stalls and buyers, and ONE
   control under it. Pick a side, a quantity and a price; the people who would
   deal step forward and the button says exactly what will happen. */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { arrival } from "../../arrival/flow";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { Btn, Coin, cx, Empty, GoodIcon, Icon, IconBtn, Loading, Meter, Paper, PriceTag, Sheet, Tag } from "../../../ui";
import { game, useGame } from "../../store";
import type { MarketSource } from "./data";
import {
  ago, bestInstant, chanceWord, clamp, count, counterparts, fmt, friendly, makePlan, ord, queueSpot, quip, rowKey,
  rulerSpan, shortName, suppressedLine, TAGS, unit,
} from "./logic";
import type { Plan } from "./logic";
import { Arrow, changeOf, FaceChip, Ruler, RulerMark } from "./parts";
import { Stage, StageView } from "./Stage";
import type { Deal, Face, Lane, LaneRow, MyOrder, OrderResult, Side } from "./types";

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
type Note = { tone: "good" | "bad" | "info"; text: string };

/* ───────── what the big button says ───────── */

function itemise(plan: Plan): string {
  const f = plan.fills;
  if (!f.length) return "";
  const sell = plan.side === "sell";
  const who = (i: number) => (f[i].row.owner.portrait || f[i].row.owner.kind === "player" ? shortName(f[i].row.owner.name) : "the next in line");
  if (f.length === 1) {
    return sell ? `${who(0)} pays ${f[0].row.price}${f[0].qty > 1 ? " each" : ""}` : `from ${who(0)} at ${f[0].row.price}${f[0].qty > 1 ? " each" : ""}`;
  }
  const head = f.slice(0, 2).map((x, i) => (sell ? `${who(i)} ${i ? "" : "pays "}${x.row.price}` : `${who(i)} at ${x.row.price}`));
  const tail = f.length > 3 ? `, ${f.length - 2} more ${sell ? "down" : "up"} to ${f[f.length - 1].row.price}` : f.length === 3 ? `, ${who(2)} ${sell ? "" : "at "}${f[2].row.price}` : "";
  return (sell ? "" : "from ") + head.join(", ") + tail;
}

function ctaOf(plan: Plan, lane: Lane): { tone: "gold" | "forest" | "terra" | "mute"; main: string; amt: number | null; sub: string } {
  const sell = plan.side === "sell";
  const good = lane.good_id;
  if (plan.block) {
    const own = /yourself/.test(plan.block);
    if (own) return { tone: "mute", main: sell ? "That is your own sign" : "That is your own stall", amt: null, sub: "Move the price, or pack that one up first" };
    if (!sell) return { tone: "mute", main: "Not enough coppers", amt: null, sub: "Try fewer, or pay less for each" };
    if (lane.held === 0) return { tone: "mute", main: `No ${lane.name.toLowerCase()} to sell`, amt: null, sub: "Gather or make some at the Workshop, or buy here" };
    return { tone: "mute", main: `You only hold ${lane.held}`, amt: null, sub: "Try a smaller pile" };
  }
  if (plan.kind === "now") {
    return { tone: sell ? "gold" : "terra", main: `${sell ? "Sell" : "Buy"} ${plan.qty} now`, amt: plan.purse, sub: itemise(plan) };
  }
  if (plan.kind === "mixed") {
    return {
      tone: sell ? "gold" : "terra",
      main: sell ? `Sell ${plan.filled} now, stall ${plan.rest!.qty} at ${plan.price}` : `Buy ${plan.filled} now, wait for ${plan.rest!.qty}`,
      amt: sell ? plan.purse : -plan.gross, sub: itemise(plan),
    };
  }
  const r = plan.rest!;
  const noun = unit(good, r.ahead);
  if (sell) {
    return {
      tone: "forest", main: `Open a stall at ${plan.price}`, amt: null,
      sub: r.ahead === 0 ? "Front of the line. The next buyer who pays that is yours." : `${ord(r.pos)} in line. ${r.ahead} ${noun} sell before yours.`,
    };
  }
  return {
    tone: "forest", main: `Hang a sign at ${plan.price}`, amt: null,
    sub: r.ahead === 0 ? "Front of the queue. The next stall that cheap is yours." : `${ord(r.pos)} in the queue. ${r.ahead} ${noun} go to keener buyers first.`,
  };
}

/* ───────── the "just now" strip ───────── */

function JustNow({ deals, good }: { deals: Deal[]; good: string }) {
  const mine = deals.filter((d) => d.good === good).slice(0, 5);
  const [, tick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 20000); return () => window.clearInterval(t); }, []);
  return (
    <div className="a2-lane__now" aria-live="polite">
      <span className="a2-lane__nowlbl"><i />Just now</span>
      {mine.length === 0 && <span className="a2-lane__nowquiet">No deals yet today. Yours could be the first.</span>}
      <AnimatePresence initial={false}>
        {mine.map((d, i) => (
          <motion.span key={d.id} layout className={cx("a2-lane__deal", d.fresh && i === 0 && "is-fresh")}
                       initial={{ opacity: 0, x: -24, scale: 0.8 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0 }}
                       transition={{ type: "spring", stiffness: 320, damping: 28 }}>
            <b>{d.qty}</b> at <Coin size={13} /><b>{d.price}</b>
            {i === 0 && <small>{ago((Date.now() - d.at) / 1000)}</small>}
          </motion.span>
        ))}
      </AnimatePresence>
    </div>
  );
}

/* ───────── Crown decrees, as signage ───────── */

function Decrees({ lane }: { lane: Lane }) {
  const { ceiling, floor, tax, subsidy } = lane.rules;
  const name = lane.name.toLowerCase();
  const u = unit(lane.good_id, 1);
  const signs: { icon: string; text: React.ReactNode }[] = [];
  if (ceiling != null) signs.push({ icon: "icon_license", text: <>Crown price cap: no {name} may sell above <b>{ceiling}</b>.</> });
  if (floor != null) signs.push({ icon: "icon_license", text: <>Crown price floor: no {name} may sell below <b>{floor}</b>.</> });
  if (tax > 0) signs.push({ icon: "icon_tax", text: <>Crown tax: sellers give up <b>{tax}</b> on every {u}.</> });
  if (subsidy > 0) signs.push({ icon: "icon_subsidy", text: <>Crown bonus: sellers get <b>{subsidy}</b> extra on every {u}.</> });
  if (!signs.length) return null;
  return (
    <div className="a2-lane__signs">
      {signs.map((s, i) => (
        <div key={i} className="a2-lane__sign"><img src={`/assets/ui/${s.icon}.png`} alt="" /><span>{s.text}</span></div>
      ))}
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

function PriceChart({ lane }: { lane: Lane }) {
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
  return (
    <Paper className="a2-lane__chart">
      <div className="a2-lane__charthead">
        <b>{lane.name} these past days</b>
        <span>
          {lane.last_close != null && <>Yesterday closed at <b>{lane.last_close}</b>. </>}
          {high != null && low != null ? (high === low ? <>Today every deal was at <b>{high}</b>.</> : <>Today from <b>{low}</b> to <b>{high}</b>.</>) : "No deals yet today."}
        </span>
      </div>
      <div ref={ref}>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${lane.name} closing prices and today's range`}>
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

function withoutOrder(lane: Lane, o: MyOrder): Lane {
  const which = o.side === "sell" ? "asks" : "bids";
  return {
    ...lane,
    my_orders: lane.my_orders.filter((x) => x.id !== o.id),
    held: lane.held + (o.side === "sell" ? o.remaining : 0),
    curve: { ...lane.curve, [which]: lane.curve[which].map(([p, q]) => [p, p === o.price ? Math.max(0, q - o.remaining) : q] as [number, number]) },
  };
}

function OrderSheet({ order, lane, coins, secs, busy, onClose, onMove, onPack }: {
  order: MyOrder | null; lane: Lane; coins: number; secs?: number | null; busy: boolean;
  onClose: () => void; onMove: (o: MyOrder, price: number) => void; onPack: (o: MyOrder) => void;
}) {
  const [price, setPrice] = useState(order?.price ?? 1);
  const kept = useRef<MyOrder | null>(order);
  if (order) kept.current = order;
  useEffect(() => { if (order) setPrice(order.price); }, [order?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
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
            : plan.kind === "rest" ? <>{plan.rest!.ahead === 0 ? "Front of the line" : `${ord(plan.rest!.pos)} in line, ${plan.rest!.ahead} ahead of you`} at {price}. <b>{word!.word}</b> to deal today.</>
            : sell ? <>At {price}, {plan.filled} {plan.filled === 1 ? "sells" : "sell"} at once for <b>{fmt(plan.purse)}</b>{plan.rest ? ` and ${plan.rest.qty} stay on the stall` : ""}.</>
            : <>At {price}, you get {plan.filled} at once for <b>{fmt(plan.gross)}</b>{plan.rest ? ` and keep waiting for ${plan.rest.qty}` : ""}.</>}
        </p>
        <p className="a2-small">{sell ? "Unsold goods come back to your pack" : "Coppers set aside come back to your purse"} when it is packed up, or by itself after day {o.expires_day}.</p>
      </div>
    </Sheet>
  );
}

/* ───────── the lane ───────── */

export function LaneView({ src, good, name, lane, error, side0, curves0, deals, onBack, reload, onChanged }: {
  src: MarketSource;
  good: string;
  /** shown while the lane loads */
  name?: string;
  lane: Lane | null;
  error: string | null;
  side0?: Side;
  curves0?: boolean;
  deals: Deal[];
  onBack: () => void;
  reload: () => Promise<Lane | null>;
  /** something of mine changed: the board and the hub badges are stale */
  onChanged: () => void;
}) {
  const state = useGame((s) => s.state);
  const coins = state?.player.coins ?? 0;
  const secs = state?.world.secs_to_close;
  const merchant = state?.player.merchant ?? "You";
  const portrait = state?.player.portrait ?? null;
  const me: Face = useMemo(() => ({ name: merchant, kind: "player", portrait, mine: true }), [merchant, portrait]);

  const [side, setSide] = useState<Side>(side0 ?? "sell");
  const [qty, setQty] = useState(1);
  const [price, setPrice] = useState<number | null>(null);
  const [touched, setTouched] = useState(false);
  const [view, setView] = useState<StageView>(curves0 ? "curves" : "lane");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [dealKeys, setDealKeys] = useState<Set<string>>(() => new Set());
  const [says, setSays] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<MyOrder | null>(null);
  const [hint, setHint] = useState(true);
  const els = useRef(new Map<string, HTMLElement>());
  const cta = useRef<HTMLButtonElement>(null);
  const pack = useRef<HTMLSpanElement>(null);
  const stageWrap = useRef<HTMLDivElement>(null);
  const inited = useRef<string | null>(side0 ? good : null);
  const prev = useRef<Lane | null>(null);

  // while a deal is being performed the lane holds still, so the people in it can finish their bow
  const [hold, setHold] = useState<Lane | null>(null);
  const skipDiff = useRef(false);
  const ready = hold ?? (lane && lane.good_id === good ? lane : null);

  // first sight of this lane: sell if there is something to sell, else buy
  useEffect(() => {
    if (!ready || inited.current === good) return;
    inited.current = good;
    setSide(ready.held > 0 ? "sell" : "buy");
  }, [ready, good]);
  useEffect(() => { if (side0) { setSide(side0); setTouched(false); } }, [side0, good]);

  const span = useMemo(() => (ready ? rulerSpan(ready) : { lo: 1, hi: 100, px: 9, label: 5 }), [ready]);
  const maxQty = side === "sell" ? Math.max(1, ready?.held ?? 1) : 40;
  useEffect(() => { setQty((q) => clamp(q, 1, maxQty)); }, [maxQty]);
  // A newcomer's guided first sale is a handful, not one sack: five sacks make
  // the purse visibly jump and several named buyers step forward at once.
  const firstSale = useRef(false);
  useEffect(() => {
    if (firstSale.current || !ready || side !== "sell" || arrival().step !== "guide") return;
    firstSale.current = true;
    if (ready.held >= 5) setQty(5);
  }, [ready, side]);

  // the default is the best instant deal; once the ruler is touched the price is the player's
  useEffect(() => {
    if (!ready) return;
    setPrice((p) => (touched && p != null ? clamp(p, span.lo, span.hi) : clamp(bestInstant(ready, side, qty), span.lo, span.hi)));
  }, [ready, side, qty, touched, span.lo, span.hi]);

  const plan = useMemo(
    () => (ready && price != null ? makePlan(ready, side, qty, price, coins, secs) : null),
    [ready, side, qty, price, coins, secs],
  );

  // crossing between "deals at once" and "waits in line" is the moment that matters: mark it
  const kindWas = useRef<string | null>(null);
  useEffect(() => {
    const k = plan ? (plan.filled > 0 ? "now" : "rest") : null;
    if (touched && k && kindWas.current && k !== kindWas.current && !busy) {
      sfx.play(k === "now" ? "pop" : "plop"); haptic("press");
    }
    kindWas.current = k;
  }, [plan, touched, busy]);

  // what changed since the last look: a stall that sold, a buyer who was served
  useEffect(() => {
    const was = prev.current;
    prev.current = ready;
    if (!ready || !was || was.good_id !== ready.good_id || busy) return;
    if (skipDiff.current) { skipDiff.current = false; return; }
    const now = new Map<string, number>();
    for (const r of ready.stalls) now.set(rowKey("sell", r), r.qty);
    for (const r of ready.buyers) now.set(rowKey("buy", r), r.qty);
    let shown = 0;
    const check = (sideOf: Side, rows: LaneRow[]) => {
      for (const r of rows) {
        const k = rowKey(sideOf, r), q = now.get(k) ?? 0;
        const el = els.current.get(k);
        if (q < r.qty && el && shown < 2) {
          shown += 1;
          fx.floatText({ at: el, text: sideOf === "sell" ? `sold ${r.qty - q}` : `got ${r.qty - q}`, tone: "note" });
          if (r.owner.mine) { sfx.play("ching"); haptic("success"); }
        }
      }
    };
    check("sell", was.stalls.slice(0, 6));
    check("buy", was.buyers.slice(0, 6));
  }, [ready, busy]);

  const marks: RulerMark[] = useMemo(() => {
    if (!ready) return [];
    const m: RulerMark[] = [];
    ready.buyers.slice(0, 10).forEach((r) => m.push({ key: rowKey("buy", r), price: r.price, face: r.owner, side: "buy" }));
    ready.stalls.slice(0, 10).forEach((r) => m.push({ key: rowKey("sell", r), price: r.price, face: r.owner, side: "sell" }));
    return m;
  }, [ready]);
  const zone = useMemo(() => {
    if (!ready) return null;
    const best = counterparts(ready, side)[0];
    if (!best) return null;
    return side === "sell" ? { from: span.lo, to: best.price } : { from: best.price, to: span.hi };
  }, [ready, side, span.lo, span.hi]);

  const clearNote = () => { if (note) setNote(null); };
  const pickSide = (s: Side) => {
    if (s === side) return;
    sfx.play("tap"); haptic("tap");
    setSide(s); setTouched(false); clearNote();
  };
  const pickQty = (n: number) => { setQty(clamp(n, 1, maxQty)); clearNote(); };
  const movePrice = (p: number) => { setPrice(clamp(p, span.lo, span.hi)); setTouched(true); setHint(false); clearNote(); };
  const nudge = (d: number) => {
    if (price == null) return;
    const next = clamp(price + d, span.lo, span.hi);
    if (next === price) { sfx.play("deny"); return; }
    sfx.play("tick"); haptic("tick");
    movePrice(next);
  };
  const snapBest = () => { sfx.play("pop"); haptic("tap"); setTouched(false); clearNote(); };

  const refuse = (text: string) => {
    sfx.play("deny"); haptic("error");
    setNote({ tone: "bad", text });
    const el = cta.current;
    if (el && !reducedMotion()) { el.classList.remove("is-shake"); void el.offsetWidth; el.classList.add("is-shake"); }
  };

  /** Play the server's answer: each named counterparty in turn, goods one way and coins the other. */
  const perform = async (res: OrderResult, p: { side: Side; qty: number; price: number }, laneNow: Lane) => {
    const sell = p.side === "sell";
    const noun = (n: number) => count(good, n);
    if (res.status === "suppressed") { refuse(suppressedLine(laneNow, p.side, p.price)); return; }
    const fills = res.fills ?? [];
    const gross = fills.reduce((n, f) => n + f.price * f.qty, 0);
    const proceeds = sell ? Math.max(0, res.coins_delta) : 0;
    let paid = 0;
    const rows = sell ? laneNow.buyers : laneNow.stalls;
    const other: Side = sell ? "buy" : "sell";
    const icon = `/assets/goods/${good}.png`;
    for (let i = 0; i < fills.length; i++) {
      const f = fills[i];
      const row = rows.find((r) => r.price === f.price && r.owner.name === f.with.name) ?? rows.find((r) => r.price === f.price);
      const key = row ? rowKey(other, row) : "";
      const el: HTMLElement | null = (key && els.current.get(key)) || stageWrap.current;
      if (key) {
        setDealKeys((s) => new Set(s).add(key));
        setSays({ [key]: quip(f.with, p.side, f.price, laneNow.going, good) });
      }
      if (sell) {
        const share = i === fills.length - 1 ? proceeds - paid : Math.round((f.price * f.qty * proceeds) / Math.max(1, gross));
        paid += share;
        if (el && cta.current) fx.fly({ src: icon, from: cta.current, to: el, n: Math.min(4, f.qty) });
        await sleep(reducedMotion() ? 0 : 330);
        if (el && share > 0) fx.coins({ from: el, amount: share });
        sfx.play("ching"); haptic("coin");
      } else {
        if (el) {
          fx.floatText({ at: el, text: `-${fmt(f.price * f.qty)}`, tone: "loss", coin: true });
          if (pack.current) fx.fly({ src: icon, from: el, to: pack.current, n: Math.min(4, f.qty) });
        }
        sfx.play("pop"); haptic("coin");
        await sleep(reducedMotion() ? 0 : 330);
      }
      if (i < fills.length - 1) await sleep(reducedMotion() ? 0 : fills.length > 3 ? 110 : 240);
    }
    const got = res.filled_qty ?? 0;
    const rest = p.qty - got;
    let text: string;
    if (got > 0 && res.status !== "open") {
      text = sell ? `Sold ${noun(got)} for ${fmt(proceeds)} coppers.` : `Bought ${noun(got)} for ${fmt(gross)} coppers.`;
      if (rest > 0) text += ` Nobody was left at ${p.price} for the other ${rest}.`;
      if (sell) sfx.play("coins"); else sfx.play("success");
    } else if (got > 0) {
      text = sell
        ? `Sold ${noun(got)} for ${fmt(proceeds)}. The other ${rest} ${rest === 1 ? "is" : "are"} on your stall at ${p.price}.`
        : `Bought ${noun(got)} for ${fmt(gross)}. Your sign is up for the other ${rest} at ${p.price}.`;
      sfx.play("coins");
    } else if (res.status === "open") {
      text = sell ? `Your stall is open: ${noun(rest)} at ${p.price}. It stays out for two days, or until it sells.`
        : `Your sign is up: ${p.price} each for ${noun(rest)}. ${fmt(rest * p.price)} coppers are set aside.`;
      sfx.play("stamp"); haptic("press");
      if (stageWrap.current) fx.burst({ at: stageWrap.current, kind: "spark", n: 10, dist: 60 });
    } else {
      text = "Nobody was there at that price any more. The lane moved while you were choosing, so have another look.";
      sfx.play("sad");
    }
    setNote({ tone: got > 0 || res.status === "open" ? "good" : "info", text });
    if (sell && got > 0) {
      window.dispatchEvent(new CustomEvent("agora:sold", { detail: { good, qty: got, coins: res.coins_delta } }));
    }
    await sleep(reducedMotion() ? 0 : 700);
    setTouched(false);
    if (got > 0 || res.status === "open") setQty(1);
    await Promise.all([reload(), game().refresh()]);
    onChanged();
    setDealKeys(new Set());
    window.setTimeout(() => setSays({}), 900);
  };

  const commit = async () => {
    if (!ready || !plan || busy) return;
    if (plan.block) { refuse(plan.block); return; }
    sfx.play("press"); haptic("press");
    setBusy(true); setNote(null); setHold(ready);
    try {
      const res = await src.order({ good_id: good, side, qty, price: plan.price, ttl_days: 2 });
      await perform(res, { side, qty, price: plan.price }, ready);
    } catch (e: any) {
      refuse(friendly(e?.message ?? "", ready));
      reload();
    } finally {
      skipDiff.current = true;
      setHold(null); setBusy(false);
    }
  };

  const packUp = async (o: MyOrder) => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      await src.cancel(o.id);
      sfx.play("plop"); haptic("tap");
      setEditing(null);
      setNote({
        tone: "info",
        text: o.side === "sell" ? `Stall packed up. ${count(good, o.remaining)} back in your pack.` : `Sign taken down. ${fmt(o.price * o.remaining)} coppers back in your purse.`,
      });
      await Promise.all([reload(), game().refresh()]);
      onChanged();
    } catch (e: any) {
      setEditing(null);
      refuse(friendly(e?.message ?? "", ready));
      reload();
    } finally {
      setBusy(false);
    }
  };
  const moveOrder = async (o: MyOrder, to: number) => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      await src.cancel(o.id);
      setEditing(null);
      const bare = (await reload()) ?? withoutOrder(ready, o);
      setHold(bare);
      const res = await src.order({ good_id: good, side: o.side, qty: o.remaining, price: to, ttl_days: 2 });
      await perform(res, { side: o.side, qty: o.remaining, price: to }, bare);
    } catch (e: any) {
      setEditing(null);
      refuse(friendly(e?.message ?? "", ready));
      reload(); game().refresh();
    } finally {
      skipDiff.current = true;
      setHold(null); setBusy(false);
    }
  };
  const openMine = (row: LaneRow, s: Side) => {
    const o = ready?.my_orders.find((x) => x.side === s && x.price === row.price);
    if (o) { sfx.play("tap"); setEditing(o); }
  };

  /* ── loading and trouble ── */
  if (!ready) {
    return (
      <div className="a2-lane">
        <header className="a2-lane__head">
          <IconBtn label="Back to the Market Board" icon={<Icon.back />} onClick={onBack} />
          <GoodIcon good={good} size={40} />
          <div className="a2-lane__title"><h1>{name ?? good}</h1></div>
        </header>
        {error
          ? <Empty title="The lane is closed off" action={<Btn onClick={onBack}>Back to the board</Btn>}>{/not (yet )?(traded|unlocked)|does not exist/i.test(error) ? "Nobody trades that in town yet. It opens later in the term." : error}</Empty>
          : <Loading label="Walking down the lane" />}
      </div>
    );
  }

  const sell = side === "sell";
  const change = changeOf(ready.going, ready.last_close, ready.change_pct);
  const c = plan ? ctaOf(plan, ready) : null;
  const word = plan?.rest ? chanceWord(plan.rest.chance) : null;
  const chips = sell ? [1, 5, ready.held].filter((n, i, a) => n >= 1 && n <= maxQty && a.indexOf(n) === i) : [1, 5, 10];
  const lowName = ready.name.toLowerCase();

  return (
    <div className="a2-lane" data-good={good}>
      <div className="a2-lane__first">
        <header className="a2-lane__head">
          <IconBtn label="Back to the Market Board" icon={<Icon.back />} onClick={onBack} />
          <GoodIcon good={good} size={40} />
          <div className="a2-lane__title">
            <h1>{ready.name}</h1>
            <p>
              {ready.tags.filter((t) => TAGS[t]).slice(0, 2).map((t) => <Tag key={t} tone={TAGS[t].tone}>{TAGS[t].label}</Tag>)}
              {ready.tags.length === 0 && <span>{ready.today.volume > 0 ? `${ready.today.volume} dealt today` : "Bazaar Lane"}</span>}
            </p>
          </div>
          <div className="a2-lane__price">
            <span className="a2-lane__going"><Coin size={20} /><RollNumber value={ready.going} /></span>
            <span className={cx("a2-lane__chg", `is-${change.dir}`)}><Arrow dir={change.dir} />{change.text}{change.dir !== "flat" && <small> today</small>}</span>
          </div>
        </header>

        <div className="a2-lane__strip">
          <div className="a2-lane__striprow">
            <JustNow deals={deals} good={good} />
            <button type="button" className={cx("a2-lane__curves", view === "curves" && "is-on")} aria-pressed={view === "curves"}
                    onClick={() => { sfx.play("page"); haptic("tap"); setView(view === "lane" ? "curves" : "lane"); }}>
              {view === "lane"
                ? <><svg viewBox="0 0 20 16" aria-hidden="true"><path d="M2 3c5 0 11 4 16 10" fill="none" stroke="var(--forest)" strokeWidth="2.2" strokeLinecap="round" /><path d="M2 13C7 13 13 8 18 3" fill="none" stroke="var(--terra)" strokeWidth="2.2" strokeLinecap="round" /></svg>See the curves</>
                : <><Icon.back />See the lane</>}
            </button>
          </div>
          <Decrees lane={ready} />
        </div>

        <div className="a2-lane__stagewrap" ref={stageWrap}>
          <Stage lane={ready} plan={plan} view={view} me={me} deals={dealKeys} says={says} els={els} onMine={openMine} />
        </div>

        <div className={cx("a2-dock", sell ? "is-sell" : "is-buy")}>
          <div className="a2-dock__row">
            <div className="a2-dock__seg" role="tablist" aria-label="Selling or buying">
              <span className="a2-dock__thumb" />
              <button type="button" role="tab" aria-selected={sell} className={cx("a2-dock__side", sell && "is-on")} data-arrival="sell-side" onClick={() => pickSide("sell")}>I'm selling</button>
              <button type="button" role="tab" aria-selected={!sell} className={cx("a2-dock__side", !sell && "is-on")} onClick={() => pickSide("buy")}>I'm buying</button>
            </div>
            <div className="a2-dock__qty">
              <button type="button" className="a2-dock__qb" aria-label="One fewer" disabled={qty <= 1}
                      onClick={() => { sfx.play("tick"); haptic("tick"); pickQty(qty - 1); }}><Icon.minus /></button>
              <span className="a2-dock__qv" ref={pack} aria-label={`${count(good, qty)}`}>
                <img src={`/assets/goods/${good}.png`} alt="" draggable={false} /><i>×</i><b>{qty}</b>
              </span>
              <button type="button" className="a2-dock__qb" aria-label="One more" disabled={qty >= maxQty}
                      onClick={() => { sfx.play("tick"); haptic("tick"); pickQty(qty + 1); }}><Icon.plus /></button>
            </div>
          </div>

          <div className="a2-dock__row a2-dock__row--chips">
            <span className="a2-dock__hold">
              {sell ? (ready.held > 0 ? <>You hold <b>{count(good, ready.held)}</b></> : <>Your pack has no {lowName}</>)
                : <>Purse <b>{fmt(coins)}</b>{ready.held > 0 && <>, pack <b>{ready.held}</b></>}</>}
            </span>
            <span className="a2-dock__chips">
              {chips.map((n, i) => (
                <button key={n} type="button" className={cx("a2-dock__chip", qty === n && "is-on")}
                        onClick={() => { sfx.play("tap"); haptic("tap"); pickQty(n); }}>
                  {sell && i === chips.length - 1 && n === ready.held && n > 1 ? `All ${n}` : n}
                </button>
              ))}
            </span>
          </div>

          <div className="a2-dock__read">
            <button type="button" className="a2-dock__nb" aria-label="One copper less" onClick={() => nudge(-1)}><Icon.back /></button>
            <div className="a2-dock__rd">
              <small>{sell ? "Your price, each" : "The most you'll pay, each"}</small>
              <span><Coin size={24} /><b>{price ?? ready.going}</b></span>
            </div>
            <button type="button" className="a2-dock__nb" aria-label="One copper more" onClick={() => nudge(1)}><Icon.chevron /></button>
          </div>

          <Ruler value={price ?? ready.going} onChange={(p) => movePrice(p)} lo={span.lo} hi={span.hi} px={span.px} label={span.label}
                 zone={zone} marks={marks} hint={hint && !touched}
                 wallLo={ready.rules.floor != null ? `floor ${ready.rules.floor}` : null}
                 wallHi={ready.rules.ceiling != null ? `cap ${ready.rules.ceiling}` : null}
                 ariaLabel={sell ? `Price for each ${unit(good, 1)}` : `The most you will pay for each ${unit(good, 1)}`} />
          <div className="a2-dock__ends">
            {sell
              ? <><button type="button" className="a2-dock__end" onClick={snapBest} disabled={!touched}>‹ sell at once</button><span>hold out for more ›</span></>
              : <><span>‹ pay less, wait longer</span><button type="button" className="a2-dock__end" onClick={snapBest} disabled={!touched}>buy at once ›</button></>}
          </div>

          <div className="a2-dock__info">
            <AnimatePresence mode="wait" initial={false}>
              {note ? (
                <motion.div key={`n${note.text}`} className={cx("a2-dock__note", `is-${note.tone}`)} role="status"
                            initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
                  {note.text}
                </motion.div>
              ) : plan && plan.block ? (
                <motion.div key="block" className="a2-dock__note is-warn" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                  {plan.block}
                </motion.div>
              ) : plan && plan.fills.length > 0 ? (
                <motion.div key="receipt" className="a2-dock__receipt" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                  <span className="a2-dock__items">
                    {plan.fills.slice(0, 6).map((f, i) => (
                      <span key={rowKey(sell ? "buy" : "sell", f.row) + i} className="a2-dock__item">
                        {i > 0 && <i>+</i>}
                        <FaceChip face={f.row.owner} size={20} />
                        <b>{f.row.price}</b>{f.qty > 1 && <small>×{f.qty}</small>}
                      </span>
                    ))}
                    {plan.fills.length > 6 && <span className="a2-dock__item"><i>+</i><small>{plan.fills.length - 6} more</small></span>}
                  </span>
                  <span className="a2-dock__sum">
                    {plan.rest
                      ? <small className={`is-${word!.tone}`}>{sell ? "stall" : "sign"}: {word!.word.toLowerCase()}</small>
                      : sell && (ready.rules.tax > 0 || ready.rules.subsidy > 0)
                        ? <small>{ready.rules.tax > 0 ? `less ${ready.rules.tax * plan.filled} tax` : `plus ${ready.rules.subsidy * plan.filled} from the Crown`}</small>
                        : plan.fills.length > 1 || plan.fills[0].qty > 1 ? <small>each {unit(good, 1)} {sell ? "fetches less" : "costs more"}</small> : <small>the best price in the lane</small>}
                  </span>
                </motion.div>
              ) : plan && plan.rest ? (
                <motion.div key="meter" className="a2-dock__meter" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                  <span>{plan.rest.qty > 1 ? `Chance all ${plan.rest.qty} ${sell ? "sell" : "arrive"} today` : `Chance to ${sell ? "sell" : "get it"} today`}</span>
                  <Meter value={plan.rest.chance} max={1} tone={word!.tone} label={`${Math.round(plan.rest.chance * 100)} percent`} />
                  <b className={`is-${word!.tone}`}>{word!.word}</b>
                </motion.div>
              ) : <span key="none" />}
            </AnimatePresence>
          </div>

          {c && (
            <button type="button" ref={cta} className={cx("a2-cta", `a2-cta--${c.tone}`, busy && "is-busy")} onClick={commit} aria-busy={busy || undefined}
                    data-arrival={sell && plan && plan.filled > 0 && !plan.block ? "sell-now" : undefined}
                    onAnimationEnd={(e) => e.currentTarget.classList.remove("is-shake")}>
              <span className="a2-cta__main">
                <span>{c.main}</span>
                {c.amt != null && <span className="a2-cta__amt"><Coin size={20} />{c.amt >= 0 ? "+" : "-"}{fmt(Math.abs(c.amt))}</span>}
              </span>
              <span className="a2-cta__sub">{busy ? "Shaking on it" : c.sub}</span>
            </button>
          )}
        </div>
      </div>

      <div className="a2-lane__more">
        {ready.my_orders.length > 0 && (
          <Paper className="a2-lane__mine">
            <b className="a2-lane__minehead">Your stalls and signs in this lane</b>
            {ready.my_orders.map((o) => {
              const spot = queueSpot(withoutOrder(ready, o), o.side, o.price);
              return (
                <div key={o.id} className="a2-lane__order">
                  <PriceTag value={o.price} size="sm" />
                  <span className="a2-grow">
                    <b>{o.side === "sell" ? `Selling ${count(good, o.remaining)}` : `Wanting ${count(good, o.remaining)}`}</b>
                    <small>{spot.ahead === 0 ? "front of the line" : `${ord(spot.pos)} in line, ${spot.ahead} ahead`} · stays until day {o.expires_day}</small>
                  </span>
                  <Btn size="sm" onClick={() => setEditing(o)}>Change</Btn>
                </div>
              );
            })}
          </Paper>
        )}
        <PriceChart lane={ready} />
      </div>

      <OrderSheet order={editing} lane={ready} coins={coins} secs={secs} busy={busy}
                  onClose={() => setEditing(null)} onMove={moveOrder} onPack={packUp} />
    </div>
  );
}
