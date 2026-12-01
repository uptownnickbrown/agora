/* The Market Board: every good in town at a glance. What you hold comes
   first, then the rest by tier, then what has not opened yet. Tap a card to
   walk down that good's lane. */
import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { RollNumber } from "../../../juice";
import { Coin, cx, Empty, GoodIcon, Icon, Loading, Tag } from "../../../ui";
import { game } from "../../store";
import { PlaceScene } from "../PlaceScene";
import { ago, count, fmt, TAGS, TIERS } from "./logic";
import { Arrow, changeOf, Spark, StallMark } from "./parts";
import type { Board, BoardGood, CatalogGood, Deal, Side } from "./types";

export interface OpenOrder { id: string; good_id: string; side: string; qty: number; remaining: number; price: number; expires_day: number }

function Ticker({ deals, names }: { deals: Deal[]; names: Record<string, string> }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 15000); return () => window.clearInterval(t); }, []);
  const shown = deals.slice(0, 8);
  return (
    <div className="a2-mkt-ticker" aria-live="polite">
      <span className="a2-mkt-ticker__lbl"><i />Just now</span>
      <div className="a2-mkt-ticker__run">
        {shown.length === 0 && <span className="a2-mkt-ticker__quiet">The square is quiet. The first deal of the day could be yours.</span>}
        <AnimatePresence initial={false}>
          {shown.map((d, i) => (
            <motion.span key={d.id} layout className={cx("a2-mkt-ticker__deal", d.fresh && i === 0 && "is-fresh")}
                         initial={{ opacity: 0, x: -30, scale: 0.8 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0 }}
                         transition={{ type: "spring", stiffness: 300, damping: 28 }}>
              <GoodIcon good={d.good} size={22} />
              <b>{d.qty}</b> {(names[d.good] ?? d.good).toLowerCase()} at <Coin size={13} /><b>{d.price}</b>
              <small>{ago((Date.now() - d.at) / 1000)}</small>
            </motion.span>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ───────── hot today: the biggest honest mover, and why when something explains it ───────── */

const PUSH_UP = ["festival", "drought", "floor"], PUSH_DOWN = ["lull", "bumper", "ceiling"];
/** A move worth shouting about: real coppers (one copper on a sack of grain is
    a big percentage and no news) on real deals. */
function moveOf(g: BoardGood): { d: number; pct: number; score: number } | null {
  if (g.last_close == null || g.volume_today < 1) return null;
  const d = g.going - g.last_close;
  const pct = Math.abs(d) / Math.max(1, g.last_close);
  if (Math.abs(d) < 3 || pct < 0.08) return null;
  // a move the news explains is the better story, and pennies on a cheap good count for less
  const explained = g.tags.some((t) => (d > 0 ? PUSH_UP : PUSH_DOWN).includes(t));
  return { d, pct, score: pct * Math.min(1, Math.abs(d) / 12) * Math.min(1.5, 0.5 + g.volume_today / 6) * (explained ? 2 : 1) };
}
function movers(goods: BoardGood[]) {
  return goods.map((g) => ({ g, m: moveOf(g) })).filter((x): x is { g: BoardGood; m: NonNullable<ReturnType<typeof moveOf>> } => !!x.m)
    .sort((a, b) => b.m.score - a.m.score);
}

function HotToday({ list, onOpen }: { list: ReturnType<typeof movers>; onOpen: (id: string) => void }) {
  const { g, m } = list[0];
  const up = m.d > 0;
  const tag = g.tags.find((t) => (up ? PUSH_UP : PUSH_DOWN).includes(t) && TAGS[t]);
  const pctText = `${Math.round(m.pct * 100)}%`;
  return (
    <section className="a2-hot">
      <button type="button" className={cx("a2-hot__card", up ? "is-up" : "is-down")} onClick={() => onOpen(g.id)}
              aria-label={`Hot today: ${g.name} is ${up ? "up" : "down"} ${Math.abs(m.d)} to ${g.going}. Open the lane.`}>
        <span className="a2-hot__icon"><GoodIcon good={g.id} size={56} /></span>
        <span className="a2-hot__txt">
          <small>Hot today</small>
          <b>{g.name} is {up ? "up" : "down"} {Math.abs(m.d)}</b>
          <span>
            {tag ? TAGS[tag].line : `${g.volume_today} dealt so far today, and nothing in the news explains it.`}
            {g.held > 0 && <> You hold {g.held}.</>}
          </span>
        </span>
        <span className="a2-hot__num">
          <b><Coin size={18} /><RollNumber value={g.going} /></b>
          <i><Arrow dir={up ? "up" : "down"} />{pctText}</i>
          <Spark points={g.spark.concat([g.going])} dir={up ? "up" : "down"} w={70} h={24} />
        </span>
      </button>
      {list.length > 1 && (
        <div className="a2-hot__also">
          <span>Also moving</span>
          {list.slice(1, 4).map(({ g: o, m: om }) => (
            <button key={o.id} type="button" className={cx("a2-hot__chip", om.d > 0 ? "is-up" : "is-down")} onClick={() => onOpen(o.id)}>
              <GoodIcon good={o.id} size={22} />{o.name}<i><Arrow dir={om.d > 0 ? "up" : "down"} />{Math.round(om.pct * 100)}%</i>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/* ───────── my stalls and wanted signs, with how each one stands ───────── */

function standing(o: OpenOrder, g: BoardGood | undefined, day: number): { text: string; tone: "good" | "bad" | "mid" } {
  const sell = o.side === "sell";
  if (!g) return { text: "waiting", tone: "mid" };
  const best = sell ? g.best_sell : g.best_buy;
  if (best == null || (sell ? o.price <= best : o.price >= best)) {
    return { text: sell ? "cheapest in the lane" : "best offer in the lane", tone: "good" };
  }
  const gap = Math.abs(o.price - best);
  if (sell) return { text: `undercut by ${gap}`, tone: "bad" };
  return { text: `outbid by ${gap}`, tone: "bad" };
}

function MyStalls({ orders, board, onOpen }: { orders: OpenOrder[]; board: Board; onOpen: (id: string, side?: Side, mine?: boolean) => void }) {
  if (!orders.length) return null;
  const byId = new Map(board.goods.map((g) => [g.id, g] as const));
  return (
    <section className="a2-board__sec">
      <h2 className="a2-board__h">Your stalls and signs<small>tap one to move it</small></h2>
      <div className="a2-mine">
        {orders.map((o) => {
          const g = byId.get(o.good_id);
          const sell = o.side === "sell";
          const st = standing(o, g, board.day);
          const sold = o.qty - o.remaining;
          return (
            <button key={o.id} type="button" className={cx("a2-mine__chip", `is-${st.tone}`)} onClick={() => onOpen(o.good_id, sell ? "sell" : "buy", true)}>
              <span className="a2-mine__icon"><GoodIcon good={o.good_id} size={34} />{sell ? <StallMark /> : null}</span>
              <span className="a2-mine__txt">
                <b>{sell ? "Selling" : "Wanting"} {count(o.good_id, o.remaining)} at <Coin size={13} />{o.price}</b>
                <small><i />{st.text}{sold > 0 ? ` · ${sold} ${sell ? "sold" : "bought"}` : ""}{o.expires_day <= board.day ? " · packs up tonight" : ""}</small>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function GoodCard({ g, big, hot, onOpen }: { g: BoardGood; big?: boolean; hot?: boolean; onOpen: (id: string) => void }) {
  const ch = changeOf(g.going, g.last_close, g.change_pct);
  const loud = !!moveOf(g);
  const points = g.spark.concat([g.going]);
  const tags = g.tags.filter((t) => TAGS[t]);
  return (
    <button type="button" className={cx("a2-gcard", big && "a2-gcard--big", `is-${ch.dir}`, hot && "is-hot")} data-arrival={`good-${g.id}`}
            onClick={() => onOpen(g.id)} aria-label={`${g.name}, going for ${g.going}. Open the lane.`}>
      <span className="a2-gcard__icon"><GoodIcon good={g.id} size={big ? 52 : 42} /></span>
      <span className="a2-gcard__id">
        <b>{g.name}</b>
        {big
          ? <small>{g.held > 0 ? <>{g.held} in your pack<i> · worth {fmt(g.held * g.going)}</i></> : "all out on your stall"}</small>
          : <small>{g.volume_today > 0 ? `${g.volume_today} dealt today` : "quiet today"}</small>}
        {(tags.length > 0 || g.my_stalls > 0) && (
          <span className="a2-gcard__tags">
            {g.my_stalls > 0 && <span className="a2-gcard__stall"><StallMark />{g.my_stalls === 1 ? "your stall" : `${g.my_stalls} stalls`}</span>}
            {tags.slice(0, 2).map((t) => <Tag key={t} tone={TAGS[t].tone}>{TAGS[t].label}</Tag>)}
          </span>
        )}
      </span>
      <span className="a2-gcard__spark"><Spark points={points} dir={ch.dir} w={big ? 76 : 64} h={big ? 30 : 24} /></span>
      <span className="a2-gcard__price">
        <b><Coin size={big ? 18 : 15} /><RollNumber value={g.going} /></b>
        <span className={cx("a2-gcard__chg", `is-${ch.dir}`, loud && "is-loud")}><Arrow dir={ch.dir} />{ch.text}</span>
      </span>
    </button>
  );
}

export function BoardView({ board, error, catalog, deals, orders, onOpen, onRetry }: {
  board: Board | null; error: string | null; catalog: CatalogGood[] | null; deals: Deal[];
  /** my open stalls and signs, from /state */
  orders: OpenOrder[];
  onOpen: (good: string, side?: Side, mine?: boolean) => void; onRetry: () => void;
}) {
  if (!board) {
    return (
      <PlaceScene place="market">
        {error
          ? <Empty title="The market is shut for a moment" action={<button type="button" className="a2-btn a2-btn--paper" onClick={onRetry}>Try the gate again</button>}>{error}</Empty>
          : <Loading label="Setting out the stalls" />}
      </PlaceScene>
    );
  }
  const names: Record<string, string> = {};
  for (const g of board.goods) names[g.id] = g.name;
  const pack = board.goods.filter((g) => g.held > 0 || g.my_stalls > 0);
  const rest = board.goods.filter((g) => !(g.held > 0 || g.my_stalls > 0));
  const locked = (catalog ?? []).filter((c) => !c.unlocked && !names[c.id]).sort((a, b) => a.unlock_week - b.unlock_week);
  const news = board.news.find((n) => n.kind !== "market_report" && n.day >= board.day - 2);
  const moving = board.goods.filter((g) => g.last_close != null && g.going !== g.last_close).length;
  const hot = movers(board.goods);
  const hotId = hot[0]?.g.id;
  const mine = orders.filter((o) => names[o.good_id]);
  return (
    <PlaceScene place="market" sub={`${board.goods.length} goods trading · day ${board.day}${moving ? ` · ${moving} on the move` : ""}`}>
      <div className="a2-board">
        <Ticker deals={deals} names={names} />
        {hot.length > 0 && <HotToday list={hot} onOpen={onOpen} />}
        <MyStalls orders={mine} board={board} onOpen={onOpen} />
        {news && !hot.length && (
          <button type="button" className="a2-board__news" onClick={() => game().go("crier")}>
            <img src="/assets/places/crier.png" alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} />
            <span><small>The Crier</small><b>{news.title}</b></span>
            <Icon.chevron />
          </button>
        )}

        <section className="a2-board__sec">
          <h2 className="a2-board__h">In your pack<small>tap to sell or buy more</small></h2>
          {pack.length === 0
            ? <p className="a2-board__empty">Your pack is empty. Gather or craft something at the Workshop, or buy from a stall below.</p>
            : <div className="a2-board__pack">{pack.map((g) => <GoodCard key={g.id} g={g} big hot={g.id === hotId} onOpen={onOpen} />)}</div>}
        </section>

        {TIERS.map((t) => {
          const list = rest.filter((g) => g.tier === t.id);
          if (!list.length) return null;
          return (
            <section key={t.id} className="a2-board__sec">
              <h2 className="a2-board__h">{t.title}</h2>
              <div className="a2-board__grid">{list.map((g) => <GoodCard key={g.id} g={g} hot={g.id === hotId} onOpen={onOpen} />)}</div>
            </section>
          );
        })}
        {rest.some((g) => !TIERS.some((t) => t.id === g.tier)) && (
          <section className="a2-board__sec">
            <h2 className="a2-board__h">Also trading</h2>
            <div className="a2-board__grid">{rest.filter((g) => !TIERS.some((t) => t.id === g.tier)).map((g) => <GoodCard key={g.id} g={g} onOpen={onOpen} />)}</div>
          </section>
        )}

        {locked.length > 0 && (
          <section className="a2-board__sec">
            <h2 className="a2-board__h">Not in town yet</h2>
            <div className="a2-board__grid">
              {locked.map((c) => (
                <div key={c.id} className="a2-gcard a2-gcard--locked">
                  <span className="a2-gcard__icon"><GoodIcon good={c.id} size={42} /></span>
                  <span className="a2-gcard__id">
                    <b>{c.name}</b>
                    <small>{c.unlock_week - board.week <= 1 ? "Arrives next week" : `Arrives in week ${c.unlock_week}`}{c.license_required ? ", by Crown licence" : ""}</small>
                  </span>
                  <span className="a2-gcard__lock"><Icon.lock /></span>
                </div>
              ))}
            </div>
          </section>
        )}
        <p className="a2-board__foot">Prices move as folk deal. The little line on each card is its last two weeks of closing prices.</p>
      </div>
    </PlaceScene>
  );
}
