/* The Market Board: every good in town at a glance. What you hold comes
   first, then the rest by tier, then what has not opened yet. Tap a card to
   walk down that good's lane. */
import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { RollNumber, sfx } from "../../../juice";
import { Coin, cx, Empty, GoodIcon, Icon, Loading, Tag, useIsDesktop } from "../../../ui";
import { game } from "../../store";
import { PlaceScene } from "../PlaceScene";
import { ago, count, fmt, listOf, MADE_FROM, OVER, TAGS, TIERS } from "./logic";
import { Arrow, CartChip, changeOf, Spark, StallMark } from "./parts";
import type { Board, BoardGood, CatalogGood, Deal, Side } from "./types";
import { Ended, firstSight, overTagsFor, reachOf } from "./weather";
import { chipOf, contraryTag, contraryWhy, freeDir, liveLine, loudDir, PRICE_NAMES } from "./prices";

/** What is on my shop shelves, as the town's signals report it. */
export interface Shelf { good: string; name: string; qty: number; price: number; going?: number | null }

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
  const explained = g.tags.some((t) => (d > 0 ? PUSH_UP : PUSH_DOWN).includes(t) || (t.startsWith("over:") && OVER[t.slice(5)]?.dir === (d > 0 ? "up" : "down")));
  return { d, pct, score: pct * Math.min(1, Math.abs(d) / 12) * Math.min(1.5, 0.5 + g.volume_today / 6) * (explained ? 2 : 1) };
}
function movers(goods: BoardGood[]) {
  return goods.map((g) => ({ g, m: moveOf(g) })).filter((x): x is { g: BoardGood; m: NonNullable<ReturnType<typeof moveOf>> } => !!x.m)
    .sort((a, b) => b.m.score - a.m.score);
}

/** Why a good is moving, in one plain sentence, when the town knows: a spell
    on the good itself, a spell that ended this morning, or a spell on what it
    is made from (the drought is on grain, and bread is baked from it). */
function whyOf(g: BoardGood, up: boolean, all: BoardGood[], ended: Ended[]): string | null {
  const name = g.name.toLowerCase();
  const tag = g.tags.find((t) => (up ? PUSH_UP : PUSH_DOWN).includes(t) && TAGS[t]);
  // the decree is the move: say it holds the price, not that the market chose it
  if (tag === "ceiling") return `The Crown has capped ${name}. Buyers would pay more, but no stall may ask it.`;
  if (tag === "floor") return `The Crown has set a lowest price for ${name}. Sellers would take less, but nobody may sell under it.`;
  if (tag) return TAGS[tag].line;
  for (const t of g.tags) {
    if (!t.startsWith("over:")) continue;
    const k = t.slice(5), o = OVER[k], e = ended.find((x) => x.tag === k);
    if (!o || o.dir !== (up ? "up" : "down")) continue;
    const direct = !e || e.goods.includes(g.id);
    const src = e && !direct ? listOf(e.goods.map((id) => (all.find((x) => x.id === id)?.name ?? id).toLowerCase())) : "";
    if (k === "drought") {
      return direct
        ? `The drought is over. ${g.name} is coming in again, so sellers are cutting prices to find buyers.`
        : `The drought is over and ${src} is cheap again, so ${name} costs less to make. Makers are passing it on.`;
    }
    if (k === "bumper" && !direct) return `The glut of ${src} is used up, so ${name} costs more to make.`;
    return o.line;
  }
  const seen = new Set<string>();
  let front = MADE_FROM[g.id] ?? [];
  while (front.length) {
    for (const id of front) {
      const s = all.find((x) => x.id === id);
      if (!s || seen.has(id)) continue;
      seen.add(id);
      const sn = s.name.toLowerCase();
      if (up && s.tags.includes("drought")) return `${g.name} is made from ${sn}, and the drought has made ${sn} scarce and dear.`;
      if (!up && s.tags.includes("bumper")) return `${g.name} is made from ${sn}, and there is a glut of ${sn}. Cheaper to make, cheaper to buy.`;
    }
    front = front.flatMap((id) => MADE_FROM[id] ?? []).filter((id) => !seen.has(id));
  }
  return null;
}

/** No news explains it: then it is the dealing itself, and that is worth saying. */
function flowLine(g: BoardGood, up: boolean): string {
  const n = g.volume_today;
  if (n >= 12) {
    return up
      ? `${n} dealt so far today. That much buying emptied the cheapest stalls, so the rest ask more.`
      : `${n} dealt so far today. That much selling filled the keenest buyers, so the rest pay less.`;
  }
  if (n <= 4) return `Only ${n} dealt today. In a quiet lane, a deal or two can move the price.`;
  return `${n} dealt so far today, and nothing in the news explains it.`;
}

function HotToday({ list, all, ended, onOpen }: { list: ReturnType<typeof movers>; all: BoardGood[]; ended: Ended[]; onOpen: (id: string) => void }) {
  const { g, m } = list[0];
  const up = m.d > 0;
  const against = contraryTag(g.tags, up ? "up" : "down");
  const why = whyOf(g, up, all, ended)
    ?? (against && g.last_close != null
      ? contraryWhy({ id: g.id, name: g.name, tag: against, dir: up ? "up" : "down", going: g.going, lastClose: g.last_close, closes: g.spark, volToday: g.volume_today, tagged: all, lastIsDayPrice: g.day_price_yesterday != null && g.day_price_yesterday === g.last_close }, { short: true })
      : null);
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
            {why ?? flowLine(g, up)}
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

/* ───────── a spell has ended: news with the same weight as its beginning ───────── */

const SPELL_WORD: Record<string, string> = { drought: "drought pricing", festival: "festival pricing", floor: "the old floor price" };

/** Pip ties the news to something of mine: a shop tag, a stall, a pile in the pack. */
function pipOn(e: Ended, reach: BoardGood[], shelves: Shelf[], orders: OpenOrder[], onOpen: (id: string, side?: Side, mine?: boolean) => void): { text: string; act?: { label: string; run: () => void } } | null {
  const o = OVER[e.tag];
  if (o.dir === "down") {
    const word = SPELL_WORD[e.tag] ?? "the old price";
    for (const g of reach) {
      const name = g.name.toLowerCase();
      // a shopper's other choice is the cheapest stall, so that is what a shop tag is held against.
      // Pip's own tag for the shelf can sit anywhere up to 1.6 x what stalls sell at (walk-ins pay more
      // than the Market), so only a tag above that band is stale: below it, this card would argue with Pip.
      const asks = g.best_sell;
      const shelf = asks != null ? shelves.find((x) => x.good === g.id && x.qty > 0 && x.price > Math.ceil(asks * 1.6)) : undefined;
      if (shelf && asks != null) {
        return {
          text: `Your ${name} tag in the shop still says ${fmt(shelf.price)}. That was ${word}. In the Market, stalls sell ${name} at ${fmt(asks)} now.`,
          act: { label: "Retag it", run: () => game().go("shop") },
        };
      }
    }
    for (const g of reach) {
      const pays = g.best_buy;
      const stall = pays != null ? orders.find((x) => x.good_id === g.id && x.side === "sell" && x.remaining > 0 && x.price > pays * 1.12) : undefined;
      if (stall && pays != null) {
        return {
          text: `Your ${g.name.toLowerCase()} stall still asks ${fmt(stall.price)}. That was ${word}. Now ${liveLine(pays, g.best_sell === stall.price ? null : g.best_sell, fmt)}.`,
          act: { label: "Move it", run: () => onOpen(g.id, "sell", true) },
        };
      }
    }
    for (const g of reach) {
      const peak = Math.max(0, ...g.spark.slice(-5));
      const pays = g.best_buy;
      if (g.held > 0 && pays != null && peak > pays * 1.15) {
        return {
          text: `You hold ${count(g.id, g.held)}. ${g.name} had a day price of ${fmt(peak)} a few days ago, and the Market pays ${fmt(pays)} now. ${e.tag === "festival" ? "Fewer buyers about" : "More of it about"}, so each one fetches less.`,
          act: { label: "Sell some", run: () => onOpen(g.id, "sell") },
        };
      }
    }
  }
  const story = spellStory(e, reach);
  return story ? { text: story } : null;
}

/** What a spell did to a price, told from the day prices the board holds, not
    from the tag: "Garments went for 160 at the low of the quiet spell and 168
    yesterday." When the numbers did not move the way the tag says, say that. */
function spellStory(e: Ended, reach: BoardGood[]): string | null {
  const shift = e.tag === "drought" || e.tag === "bumper" ? "supply" : e.tag === "festival" || e.tag === "lull" ? "demand" : null;
  if (!shift) return null;
  const what = e.tag === "drought" ? "Less of it about" : e.tag === "bumper" ? "More of it about" : e.tag === "festival" ? "More buyers" : "Fewer buyers";
  const g = reach.find((x) => x.spark.length >= 3);
  if (!g) return `${what} was meant to move the price. Economists call that a shift in ${shift}. Watch the next few day prices to see whether it really did.`;
  const days = g.spark.slice(-7);
  const yday = g.day_price_yesterday ?? days[days.length - 1];
  const spellUp = e.tag === "drought" || e.tag === "festival";
  const peak = spellUp ? Math.max(...days) : Math.min(...days);
  const name = g.name;
  const start = days[0];
  const moved = spellUp ? peak >= start * 1.08 && peak > start + 2 : peak <= start * 0.92 && peak < start - 2;
  const edge = spellUp ? "high" : "low";
  if (moved) {
    return `${what} pushed ${name.toLowerCase()} ${spellUp ? "up" : "down"}: its day price went from ${fmt(start)} to ${fmt(peak)} at the ${edge}, and was ${fmt(yday)} yesterday. Economists call that a shift in ${shift}.`;
  }
  return `${what} should have pushed ${name.toLowerCase()} ${spellUp ? "up" : "down"}, but its day price barely moved: ${fmt(start)} ${days.length} days ago, ${fmt(yday)} yesterday. Other things were moving it too, so this spell is not a clean lesson in ${shift}.`;
}

function Turned({ e, wid, day, goods, shelves, orders, onOpen }: {
  e: Ended; wid: string | null; day: number; goods: BoardGood[]; shelves: Shelf[]; orders: OpenOrder[];
  onOpen: (id: string, side?: Side, mine?: boolean) => void;
}) {
  const o = OVER[e.tag];
  const reach = reachOf(e).map((id) => goods.find((g) => g.id === id)).filter((g): g is BoardGood => !!g);
  const names = reach.map((g) => g.name.toLowerCase());
  const src = listOf(e.goods.map((id) => (goods.find((g) => g.id === id)?.name ?? id).toLowerCase()));
  const when = e.day >= day ? "this morning" : "yesterday";
  const body = !o ? "" : e.tag === "drought"
    ? `The drought broke ${when}. More ${src} is coming to market, so ${listOf(names)} ${names.length > 1 ? "are" : "is"} sliding back toward ordinary prices.`
    : e.tag === "festival" ? `The festival ended ${when}. The crowds that bid up ${listOf(names)} have gone home.`
    : o.line;
  const pip = o ? pipOn(e, reach, shelves, orders, onOpen) : null;
  const desk = useIsDesktop();
  // the morning it happens, the Crier runs an extra, once
  const key = `${e.tag}:${e.day}`;
  useEffect(() => {
    if (!o || !reach.length) return;
    if (!firstSight(wid, e)) return;
    sfx.play("chime");
    if (e.day >= day && !game().offline) {
      game().pushMoment({ kind: "card", key: `over:${wid}:${key}`, eyebrow: "The Crier · Extra", title: o.title, body, art: o.art.replace("_sm", ""), cta: "To the stalls" });
    }
  }, [key]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!o || !reach.length) return null;
  return (
    <section className={cx("a2-turn", `is-${e.tag}`)} aria-label={o.title}>
      <div className="a2-turn__top">
        <img className="a2-turn__art" src={o.art} alt="" onError={(ev) => { ev.currentTarget.style.display = "none"; }} />
        <div className="a2-turn__txt">
          <small>{e.day >= day ? "News this morning" : "Since yesterday"}</small>
          <b>{o.title}</b>
          <span>{body}</span>
        </div>
      </div>
      <div className="a2-turn__goods">
        {reach.map((g) => {
          const ch = changeOf(g.going, g.last_close, g.change_pct);
          return (
            <button key={g.id} type="button" className={cx("a2-turn__good", `is-${ch.dir}`)} onClick={() => onOpen(g.id)}
                    aria-label={`${g.name}, going for ${g.going}. Open the lane.`}>
              <GoodIcon good={g.id} size={desk ? 34 : 24} />
              <span>{g.name}</span>
              <em>
                <b>{fmt(g.going)}</b>
                {ch.dir !== "flat" && g.last_close != null && <i><Arrow dir={ch.dir} />{Math.max(1, Math.round((Math.abs(g.going - g.last_close) / Math.max(1, g.last_close)) * 100))}%</i>}
              </em>
            </button>
          );
        })}
      </div>
      {pip && (
        <div className="a2-turn__pip">
          <img src="/assets/pip/pip_pointing.png" alt="" />
          <p><b>Pip</b>{pip.text}</p>
          {pip.act && <button type="button" className="a2-turn__act" onClick={() => { sfx.play("tap"); pip.act!.run(); }}>{pip.act.label}</button>}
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

/** The two live numbers, in the words every screen and every character uses:
    "Market pays N" (what you can sell for now) and "stalls sell at N" (what a
    shopper can buy for now). A card for something you hold leads with what the
    Market pays; the rest lead with the stalls. Nobody standing there says so;
    it never falls back to a past price. */
function touchOf(g: BoardGood, big: boolean): { label: string; value: number | null; none: string }[] {
  const buyer = { label: PRICE_NAMES.buyer, value: g.best_buy, none: "no buyer now" };
  const stall = { label: PRICE_NAMES.stall, value: g.best_sell, none: "no stall selling" };
  return big ? [buyer, stall] : [stall, buyer];
}

function GoodCard({ g, big, hot, onOpen }: { g: BoardGood; big?: boolean; hot?: boolean; onOpen: (id: string) => void }) {
  const ch = changeOf(g.going, g.last_close, g.change_pct);
  const loud = !!moveOf(g);
  const points = g.spark.concat([g.going]);
  // a fall under a Crown cap (a rise under a floor) is the decree's, so no tag is "defied"
  const dir = freeDir(g.tags, loudDir(g.going, g.last_close));
  // a tag that pushes against today's move says so ("Drought, yet falling"), and comes first
  const tags = g.tags.filter((t) => TAGS[t]).map((t) => chipOf(t, dir)).sort((a, b) => Number(b.contrary) - Number(a.contrary));
  const touch = touchOf(g, !!big);
  const known = touch.filter((x) => x.value != null);
  return (
    <button type="button" className={cx("a2-gcard", big && "a2-gcard--big", `is-${ch.dir}`, hot && "is-hot")} data-arrival={`good-${g.id}`}
            onClick={() => onOpen(g.id)}
            aria-label={`${g.name}, last deal ${g.going}; ${touch.map((x) => (x.value != null ? `${x.label} ${x.value}` : x.none)).join(", ")}. Open the lane.`}>
      <span className="a2-gcard__icon"><GoodIcon good={g.id} size={big ? 52 : 42} /></span>
      <span className="a2-gcard__id">
        <b>{g.name}</b>
        {big
          ? <small>{g.held > 0 ? <>{g.held} in your pack</> : "all out on your stall"}</small>
          : <small>{g.volume_today > 0 ? `${g.volume_today} dealt today` : "quiet today"}</small>}
        {(tags.length > 0 || g.my_stalls > 0) && (
          <span className="a2-gcard__tags">
            {g.my_stalls > 0 && <span className="a2-gcard__stall"><StallMark />{g.my_stalls === 1 ? "your stall" : `${g.my_stalls} stalls`}</span>}
            {tags.slice(0, 2).map((t) => <Tag key={t.label} tone={t.tone} className={cx(t.contrary && "a2-mk-against")}>{t.label}</Tag>)}
          </span>
        )}
      </span>
      <span className="a2-gcard__spark"><Spark points={points} dir={ch.dir} w={big ? 76 : 64} h={big ? 30 : 24} /></span>
      <span className="a2-gcard__price">
        <b><Coin size={big ? 18 : 15} /><RollNumber value={g.going} /></b>
        <span className={cx("a2-gcard__chg", `is-${ch.dir}`, loud && "is-loud")}><Arrow dir={ch.dir} />{ch.text}</span>
      </span>
      <span className="a2-gcard__touch">
        {known.length
          ? touch.map((x) => (x.value != null
            ? <span key={x.label}>{x.label} <b><Coin size={13} />{fmt(x.value)}</b></span>
            : <span key={x.label} className="is-none">{x.none}</span>))
          : <span>no stalls or buyers yet</span>}
      </span>
    </button>
  );
}

/** What each figure on the board means, named once, in the words every screen uses. */
function PriceKey({ dayServer }: { dayServer: boolean }) {
  return (
    <section className="a2-pkey" aria-label="How to read these prices">
      <h2 className="a2-board__h">How to read these prices</h2>
      <dl>
        <div><dt>{PRICE_NAMES.buyer}</dt><dd>The most you can sell one for this minute: the keenest buyer standing in the lane.</dd></div>
        <div><dt>{PRICE_NAMES.stall[0].toUpperCase() + PRICE_NAMES.stall.slice(1)}</dt><dd>The least a shopper can buy one for this minute: the cheapest stall in the lane.</dd></div>
        <div><dt>Big number</dt><dd>The latest deal, kept between those two. Nobody is promised it: sell at what the Market pays, buy at what stalls sell at.</dd></div>
        <div><dt>Arrow</dt><dd>{dayServer
          ? <>The change since <b>{PRICE_NAMES.day}</b>.</>
          : <>The change since <b>{PRICE_NAMES.close}</b>, the last deal before the bell.</>}</dd></div>
        <div><dt>Day price</dt><dd>The average of all of a day's deals. Pip judges forecasts on it, so one odd deal counts for little.</dd></div>
        <div><dt>Little line</dt><dd>Two weeks of {dayServer ? "day prices" : "closing prices"}.</dd></div>
      </dl>
    </section>
  );
}

export function BoardView({ board: raw, error, catalog, deals, orders, ended, shelves, wid, onOpen, onRetry }: {
  board: Board | null; error: string | null; catalog: CatalogGood[] | null; deals: Deal[];
  /** my open stalls and signs, from /state */
  orders: OpenOrder[];
  /** spells that ended this morning or yesterday (weather.ts) */
  ended?: Ended[];
  shelves?: Shelf[];
  wid?: string | null;
  onOpen: (good: string, side?: Side, mine?: boolean) => void; onRetry: () => void;
}) {
  // a spell that just ended tags its goods (and what is made from them) the way a live one does
  const over = ended ?? [];
  const board = useMemo(
    () => (raw && over.length ? { ...raw, goods: raw.goods.map((g) => { const t = overTagsFor(g.id, over); return t.length ? { ...g, tags: t.concat(g.tags) } : g; }) } : raw),
    [raw, over],
  );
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
        <CartChip />
        <Ticker deals={deals} names={names} />
        {over.map((e) => <Turned key={`${e.tag}:${e.day}`} e={e} wid={wid ?? null} day={board.day} goods={board.goods} shelves={shelves ?? []} orders={mine} onOpen={onOpen} />)}
        {hot.length > 0 && <HotToday list={hot} all={board.goods} ended={over} onOpen={onOpen} />}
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
        <PriceKey dayServer={board.goods.some((g) => g.day_price_yesterday !== undefined)} />
      </div>
    </PlaceScene>
  );
}
