/* The Bazaar Lane stage: the book drawn as people. Sellers are stalls along
   the top (cheapest first), buyers queue along the bottom (keenest first),
   and the cobbles between them are the gap. "See the curves" sends the very
   same tokens to their steps on the supply and demand staircase. */
import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { reducedMotion } from "../../../juice";
import { Coin, cx } from "../../../ui";
import { clamp, curveGeo, KIND_TAG, rowKey, shortName, unit } from "./logic";
import type { Plan } from "./logic";
import { Awning, FaceChip, hueOf } from "./parts";
import type { Face, Lane, LaneRow, Side } from "./types";

export type StageView = "lane" | "curves";

interface Tok {
  key: string; side: Side; row: LaneRow;
  ghost?: boolean;
  /** units of this row the plan would deal with */
  hit?: number;
}

function useBox(ref: React.RefObject<HTMLElement>) {
  const [box, setBox] = useState({ w: 366, h: 300 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth || 366, h: el.clientHeight || 300 });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return box;
}

/** Choose who is drawn: the front of the line, anyone the plan touches, the
    viewer's own stalls, and the "you'd be here" ghost. */
function shown(rows: LaneRow[], side: Side, cap: number, plan: Plan | null, me: Face): { toks: Tok[]; hidden: number; edge: number | null } {
  const mineSide = plan && plan.side === side;       // my new stall/sign would join this row
  const dealSide = plan && plan.side !== side;       // these are the people I would deal with
  const hits = new Map<string, number>();
  if (dealSide) for (const f of plan!.fills) hits.set(rowKey(side, f.row), f.qty);
  const all: Tok[] = rows.map((row) => ({ key: rowKey(side, row), side, row, hit: hits.get(rowKey(side, row)) }));
  const lastHit = all.reduce((n, t, i) => (t.hit ? i : n), -1);
  const keep = Math.max(cap, Math.min(cap + 2, lastHit + 1));
  let toks = all.slice(0, keep);
  for (const t of all.slice(keep)) if (t.row.owner.mine) toks.push(t);
  let hidden = all.length - toks.length;
  if (mineSide && plan!.rest) {
    const sell = side === "sell";
    const ghost: Tok = {
      key: `ghost:${side}`, side, ghost: true,
      row: { owner: { ...me, mine: true }, price: plan!.rest.price, qty: plan!.rest.qty },
    };
    const at = toks.findIndex((t) => (sell ? t.row.price > ghost.row.price : t.row.price < ghost.row.price));
    if (at < 0) toks.push(ghost);
    else toks.splice(at, 0, ghost);
    // the ghost takes a seat: drop the furthest stranger to keep the row readable
    if (toks.length > keep + 1) {
      const drop = toks.map((t, i) => ({ t, i })).reverse().find(({ t }) => !t.ghost && !t.row.owner.mine && !t.hit);
      if (drop) { toks = toks.filter((_, i) => i !== drop.i); hidden += 1; }
    }
  }
  const last = rows.length ? rows[rows.length - 1].price : null;
  return { toks, hidden, edge: hidden > 0 ? last : null };
}

export function Stage({ lane, plan, view, me, deals, says, els, onMine, compact }: {
  lane: Lane;
  plan: Plan | null;
  view: StageView;
  me: Face;
  /** rows performing a deal right now */
  deals: Set<string>;
  /** speech bubbles by row key */
  says: Record<string, string>;
  /** the live token elements, so fx can fly to and from the people */
  els: React.MutableRefObject<Map<string, HTMLElement>>;
  onMine: (row: LaneRow, side: Side) => void;
  compact?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { w: W, h: H } = useBox(ref);
  const still = reducedMotion();
  const wide = W > 560;
  const curves = view === "curves";
  const good = lane.good_id;

  // a short stage (a small phone, or decree signs above it) gives its captions up to the people
  const tight = !wide && H < 262;
  const capT = wide ? 34 : tight ? 7 : 23, capB = wide ? 30 : tight ? 5 : 21;
  const fs = clamp(Math.min(W / 38, (H - capT - capB - (wide ? 44 : 36)) / 23.2), 7.5, 13.5);
  const tw = 7.6 * fs, stallH = 12.3 * fs, buyerH = 10.9 * fs;
  const padL = wide ? 20 : 8, moreW = wide ? 76 : 50;
  const cap = Math.max(3, Math.min(wide ? 8 : 4, Math.floor((W - 2 * padL - moreW - tw) / (tw + 3)) + 1));

  const S = useMemo(() => shown(lane.stalls, "sell", cap, plan, me), [lane.stalls, cap, plan, me]);
  const B = useMemo(() => shown(lane.buyers, "buy", cap, plan, me), [lane.buyers, cap, plan, me]);

  let bandH = H - capT - capB - stallH - buyerH, off = 0;
  const maxBand = wide ? 120 : 84;
  if (bandH > maxBand) { off = (bandH - maxBand) / 2; bandH = maxBand; }
  bandH = Math.max(36, bandH);
  const stallsY = capT + off, bandY = stallsY + stallH, buyersY = bandY + bandH;

  const geo = useMemo(
    () => curveGeo(lane, { X0: wide ? 54 : 38, X1: W - (wide ? 26 : 14), Y0: wide ? 64 : 52, Y1: H - (wide ? 44 : 36) }, wide ? 8 : 6),
    [lane, W, H, wide],
  );

  type Pos = { x: number; y: number; z: number; off?: boolean; pitch: number };
  const place = (list: Tok[], y: number, th: number): Map<string, Pos> => {
    const out = new Map<string, Pos>();
    const n = list.length;
    const pitch = n > 1 ? Math.min(tw + (wide ? 16 : 4), (W - 2 * padL - tw - moreW) / (n - 1)) : 0;
    list.forEach((t, i) => {
      if (curves) {
        const steps = t.side === "sell" ? geo.supply : geo.demand;
        const s = steps.find((st) => st.price === t.row.price);
        if (s) out.set(t.key, { x: (s.x0 + s.x1) / 2 - tw / 2, y: s.y - th / 2, z: t.row.owner.mine ? 25 : 10, pitch });
        else out.set(t.key, { x: W - tw - 6, y: t.side === "sell" ? geo.Y0 - th / 2 : geo.Y1 - th / 2, z: 1, off: true, pitch });
      } else {
        out.set(t.key, { x: padL + i * pitch, y, z: t.ghost || t.row.owner.mine ? 25 : 20 - i, pitch: n > 1 ? pitch : tw + 12 });
      }
    });
    return out;
  };
  const posS = place(S.toks, stallsY, stallH), posB = place(B.toks, buyersY, buyerH);

  const py = geo.y(plan?.price ?? lane.going);
  const priceOff = plan ? plan.price > geo.hi || plan.price < geo.lo : false;
  const noun = unit(good, 2);
  const gap = lane.best_sell != null && lane.best_buy != null ? lane.best_sell - lane.best_buy : null;

  const token = (t: Tok, pos: Pos | undefined) => {
    if (!pos) return null;
    const o = t.row.owner;
    const isStall = t.side === "sell";
    const dealing = deals.has(t.key);
    const say = says[t.key];
    const mine = !!o.mine && !t.ghost;
    return (
      <motion.div
        key={t.key}
        ref={(el: HTMLDivElement | null) => { if (el) els.current.set(t.key, el); else els.current.delete(t.key); }}
        className={cx("a2-tok", isStall ? "a2-stall" : "a2-buyer", mine && "is-mine", t.ghost && "is-ghost", !!t.hit && "is-matched", dealing && "is-deal")}
        style={{ zIndex: dealing ? 40 : pos.z, fontSize: fs, "--pitch": `${Math.round(pos.pitch - 3)}px` } as React.CSSProperties}
        initial={still ? false : { x: pos.x + (isStall ? 30 : -30), y: pos.y, opacity: 0, scale: 0.6 }}
        animate={{ x: pos.x, y: pos.y, opacity: pos.off ? 0 : 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.5, y: pos.y + (isStall ? -18 : 18), transition: { duration: still ? 0 : 0.35 } }}
        transition={still ? { duration: 0 } : { type: "spring", stiffness: 260, damping: 26, mass: 0.9 }}
        onClick={mine ? () => onMine(t.row, t.side) : undefined}
        role={mine ? "button" : undefined}
        aria-label={mine ? `Your ${isStall ? "stall" : "sign"} at ${t.row.price}. Tap to change it.` : undefined}
      >
        <div className="a2-tok__in">
          <div className="a2-tok__full">
            {isStall ? (
              <>
                <span className="a2-stall__pole is-l" /><span className="a2-stall__pole is-r" />
                <Awning hue={o.mine ? "#D9A93F" : hueOf(o.name)} />
                <FaceChip face={o} className="a2-stall__keeper" />
                <span className={cx("a2-stall__pile", t.row.qty > 2 && "is-many")}>
                  <img src={`/assets/goods/${good}.png`} alt="" draggable={false} />
                  <img src={`/assets/goods/${good}.png`} alt="" draggable={false} className="is-b2" />
                  <b>×{t.row.qty}</b>
                </span>
                <span className="a2-stall__counter" />
                <span className="a2-stall__tag"><Coin size={12} /><b>{t.row.price}</b></span>
              </>
            ) : (
              <>
                <span className="a2-buyer__sign"><Coin size={12} /><b>{t.row.price}</b></span>
                <span className="a2-buyer__stick" />
                <FaceChip face={o} className="a2-buyer__face" />
                <span className="a2-buyer__want"><img src={`/assets/goods/${good}.png`} alt="" draggable={false} /><b>×{t.row.qty}</b></span>
              </>
            )}
            <span className="a2-tok__nm">
              <b>{t.ghost ? "you'd be here" : mine ? (isStall ? "Your stall" : "Your sign") : shortName(o.name)}</b>
              {!t.ghost && <small>{mine ? "tap to change" : KIND_TAG[o.kind]}</small>}
            </span>
          </div>
          <div className="a2-tok__mini"><FaceChip face={o} /></div>
          {!!t.hit && !dealing && !curves && t.row.qty > 1 && (
            <span className="a2-tok__gain">{t.hit === t.row.qty ? `all ${t.hit}` : `${t.hit} of ${t.row.qty}`}</span>
          )}
          <AnimatePresence>
            {say && (
              <motion.span className="a2-tok__say" initial={{ opacity: 0, y: 6, scale: 0.8 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                           exit={{ opacity: 0 }} transition={{ duration: 0.22 }}>{say}</motion.span>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    );
  };

  return (
    <div className={cx("a2-stage", curves && "is-curves", wide && "is-wide", (compact || tight) && "is-compact", plan && plan.fills.length > (wide ? 4 : 3) && "is-crowd")} ref={ref}>
      <div className="a2-stage__sky" />
      <div className="a2-stage__band" style={{ top: bandY, height: bandH }}>
        <span className="a2-stage__going">
          <small>going for</small>
          <b><Coin size={wide ? 18 : 15} />{lane.going}</b>
        </span>
        <span className="a2-stage__edges">
          <span>{lane.best_sell != null ? <>cheapest stall <b>{lane.best_sell}</b></> : "no stalls open"}</span>
          {gap != null && bandH > 60 && <i>{gap} {gap === 1 ? "copper" : "coppers"} apart</i>}
          <span>{lane.best_buy != null ? <>keenest buyer <b>{lane.best_buy}</b></> : "nobody asking"}</span>
        </span>
      </div>

      <span className="a2-stage__cap is-top"><b>Stalls selling {lane.name.toLowerCase()}</b><small>cheapest first</small></span>
      <span className="a2-stage__cap is-bot"><b>Folk who want {lane.name.toLowerCase()}</b><small>keenest first</small></span>
      {!curves && S.hidden > 0 && (
        <span className="a2-stage__more" style={{ top: stallsY + stallH * 0.36 }}>
          <b>+{S.hidden}</b><small>dearer, up to {S.edge}</small>
        </span>
      )}
      {!curves && B.hidden > 0 && (
        <span className="a2-stage__more" style={{ top: buyersY + buyerH * 0.34 }}>
          <b>+{B.hidden}</b><small>more, down to {B.edge}</small>
        </span>
      )}

      {/* the staircase */}
      <svg className="a2-stage__chart" viewBox={`0 0 ${W} ${H}`} aria-hidden={!curves}>
        {geo.dealsArea && <path d={geo.dealsArea} className="a2-curve__dealt-fill" />}
        {geo.grid.map((p) => {
          const yy = geo.y(p);
          if (Math.abs(yy - geo.yc) < 11) return null;
          return (
            <g key={p}>
              <line x1={geo.X0} x2={geo.X1} y1={yy} y2={yy} className="a2-curve__grid" />
              <text x={geo.X0 - 7} y={yy + 3.5} textAnchor="end" className="a2-curve__tick">{p}</text>
            </g>
          );
        })}
        <line x1={geo.X0} x2={geo.X0} y1={geo.Y0 - 6} y2={geo.Y1} className="a2-curve__axis" />
        <line x1={geo.X0} x2={geo.X1} y1={geo.Y1} y2={geo.Y1} className="a2-curve__axis" />
        <text x={geo.X0 - 4} y={geo.Y0 - 12} textAnchor="middle" className="a2-curve__lbl">price</text>
        <line x1={geo.X0} x2={geo.xc} y1={geo.yc} y2={geo.yc} className="a2-curve__dash" />
        <line x1={geo.xc} x2={geo.xc} y1={geo.yc} y2={geo.Y1} className="a2-curve__dash" />
        {geo.dealsPath && <path d={geo.dealsPath} className="a2-curve__dealt" />}
        <path key={`d${curves}`} d={geo.demandPath} pathLength={1} className={cx("a2-curve__demand", curves && "is-draw")} />
        <path key={`s${curves}`} d={geo.supplyPath} pathLength={1} className={cx("a2-curve__supply", curves && "is-draw")} />
        {plan && plan.fills.map((f) => {
          const st = (plan.side === "sell" ? geo.demand : geo.supply).find((s) => s.price === f.row.price);
          if (!st) return null;
          const u = (st.x1 - st.x0) / Math.max(1, st.qty);
          return <line key={st.key} x1={st.x0} x2={st.x0 + Math.min(st.qty, f.qty) * u} y1={st.y} y2={st.y} className="a2-curve__hit" />;
        })}
        {geo.dealt > 0 && (
          <text x={(geo.X0 + geo.xc) / 2} y={geo.Y1 + (wide ? 19 : 15)} textAnchor="middle" className="a2-curve__lbl">{geo.dealt} dealt so far</text>
        )}
        <text x={(geo.xc + geo.X1) / 2} y={geo.Y1 + (wide ? 19 : 15)} textAnchor="middle" className="a2-curve__lbl">{noun} still waiting for a deal</text>
        <circle cx={geo.xc} cy={geo.yc} r="9" className="a2-curve__halo" />
        <circle cx={geo.xc} cy={geo.yc} r="6.5" className="a2-curve__dot" />
        <rect x={geo.X0 - (wide ? 46 : 36)} y={geo.yc - 10} width={wide ? 40 : 32} height="20" rx="10" className="a2-curve__pill" />
        <text x={geo.X0 - (wide ? 26 : 20)} y={geo.yc + 4} textAnchor="middle" className="a2-curve__pilltext">{geo.cross}</text>
        {plan && (
          <g className="a2-curve__mine" style={{ transform: `translateY(${clamp(py, geo.Y0 - 4, geo.Y1)}px)` }}>
            <line x1={geo.X0} x2={geo.X1} y1="0" y2="0" strokeDasharray={priceOff ? "2 6" : "7 5"} />
            <rect x={geo.X1 - 112} y="-21" width="112" height="18" rx="9" />
            <text x={geo.X1 - 56} y="-8.5" textAnchor="middle">your price {plan.price}{priceOff ? (plan.price > geo.hi ? " ↑" : " ↓") : ""}</text>
          </g>
        )}
      </svg>
      <div className="a2-stage__legend" aria-hidden={!curves}>
        <span className="is-supply">Supply: the stalls</span>
        <span className="is-demand">Demand: the buyers</span>
      </div>

      <div className="a2-stage__actors">
        <AnimatePresence initial={false}>
          {S.toks.map((t) => token(t, posS.get(t.key)))}
          {B.toks.map((t) => token(t, posB.get(t.key)))}
        </AnimatePresence>
      </div>
      {!lane.stalls.length && !curves && <span className="a2-stage__none" style={{ top: stallsY + stallH * 0.4 }}>No stalls are open. Be the first and name your price.</span>}
      {!lane.buyers.length && !curves && <span className="a2-stage__none" style={{ top: buyersY + buyerH * 0.4 }}>Nobody is asking for {noun} right now.</span>}
    </div>
  );
}
