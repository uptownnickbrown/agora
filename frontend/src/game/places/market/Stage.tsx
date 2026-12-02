/* The Bazaar Lane stage: the book drawn as people you can point at. Stalls
   stand along the top (cheapest first), buyers queue along the bottom
   (keenest first), and the cobbles between them carry the going price and
   whoever is talking. Tap a buyer to sell to them, tap a stall to buy from
   it, drag the tag on a stall of your own to reprice it. "See the curves"
   sends the same faces to their steps on the supply and demand staircase. */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { Coin, cx } from "../../../ui";
import { clamp, curveGeo, nick, ownerKey, rowKey, shortName, unit } from "./logic";
import { capQueue } from "./prices";
import type { Plan } from "./logic";
import { Awning, FaceChip, hueOf } from "./parts";
import type { Face, Lane, LaneRow, Side } from "./types";

export type StageView = "lane" | "curves";
/** One line of talk on the cobbles. `from` is the row the speaker stands in. */
export interface Say { id: number; face: Face; text: string; from: Side | "me" }
/** Something that just happened to a row: it shows on the card for a moment. */
/** "point" is the one-time lesson: this is somebody you can tap. */
export type RowFlag = "undercut" | "outbid" | "cheer" | "point";

interface Tok {
  key: string; side: Side; row: LaneRow;
  ghost?: boolean;
  /** units of this row the plan would deal with */
  hit?: number;
  /** sold out a moment ago: one last bow */
  gone?: boolean;
  /** every pile this card stands for (a person with several piles is one card until tapped) */
  keys: string[];
  /** the dearer (or cheaper) piles folded behind this one */
  more?: { n: number; qty: number; to: number };
  /** an unfolded pile: how many of theirs go before this one */
  after?: number;
}

function useBox(ref: React.RefObject<HTMLElement>) {
  const [box, setBox] = useState({ w: 366, h: 320 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth || 366, h: el.clientHeight || 320 });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return box;
}

/** A row that sells out does not blink away: it stays a beat with a stamp
    across it. A row counts as sold when it vanished and a deal was just struck
    at its price (a stall that was only packed up leaves quietly). */
function useSoldOut(lane: Lane, side: Side): { key: string; row: LaneRow }[] {
  const mem = useRef<{ good: string; rows: Map<string, LaneRow>; gone: Map<string, { row: LaneRow; until: number }> } | null>(null);
  const [, bump] = useState(0);
  const rows = side === "sell" ? lane.stalls : lane.buyers;
  const now = Date.now();
  let m = mem.current;
  if (!m || m.good !== lane.good_id) m = mem.current = { good: lane.good_id, rows: new Map(), gone: new Map() };
  const cur = new Map(rows.map((r) => [rowKey(side, r), r] as const));
  const fresh = new Set(lane.recent.filter((p) => p.secs_ago < 45).map((p) => p.price));
  for (const [k, r] of m.rows) {
    if (!cur.has(k) && !m.gone.has(k) && fresh.has(r.price)) m.gone.set(k, { row: r, until: now + 1500 });
  }
  for (const [k, g] of m.gone) if (g.until <= now || cur.has(k)) m.gone.delete(k);
  m.rows = cur;
  const n = m.gone.size;
  useEffect(() => {
    if (!n) return;
    const t = window.setTimeout(() => bump((x) => x + 1), 1550);
    return () => window.clearTimeout(t);
  });
  return Array.from(m.gone, ([key, g]) => ({ key, row: g.row }));
}

/** Everyone in one row, in line order: the people, anyone taking a last bow,
    and the "you'd be here" ghost of the stall or sign the plan would open. */
function lineUp(rows: LaneRow[], side: Side, plan: Plan | null, me: Face, gone: { key: string; row: LaneRow }[], open: string | null | "all"): Tok[] {
  const hits = new Map<string, number>();
  if (plan && plan.side !== side) for (const f of plan.fills) hits.set(rowKey(side, f.row), f.qty);
  const sell = side === "sell";
  const better = (a: number, b: number) => (sell ? a - b : b - a);
  // One card a person. Somebody with several piles at several prices shows
  // their best one, with the rest folded behind it until they are tapped.
  const toks: Tok[] = [];
  const heads = new Map<string, Tok>();
  const seen = new Map<string, number>();
  for (const row of rows.slice().sort((a, b) => better(a.price, b.price))) {
    const key = rowKey(side, row), who = ownerKey(row.owner);
    const head = heads.get(who);
    const before = seen.get(who) ?? 0;
    seen.set(who, before + row.qty);
    if (!head || row.owner.mine || open === "all" || open === who) {
      const t: Tok = { key, side, row, hit: hits.get(key), keys: [key], after: head && !row.owner.mine ? before : undefined };
      if (!head) heads.set(who, t);
      toks.push(t);
    } else {
      head.keys.push(key);
      head.more = { n: (head.more?.n ?? 0) + 1, qty: (head.more?.qty ?? 0) + row.qty, to: row.price };
      const h = hits.get(key);
      if (h) head.hit = (head.hit ?? 0) + h;
    }
  }
  for (const g of gone) {
    // a folded pile that sold leaves quietly; only a card that was showing takes a bow
    const head = heads.get(ownerKey(g.row.owner));
    if (head && open !== "all" && open !== ownerKey(g.row.owner) && better(g.row.price, head.row.price) > 0) continue;
    toks.push({ key: g.key, side, row: g.row, gone: true, keys: [g.key] });
  }
  if (plan && plan.side === side && plan.rest) {
    toks.push({ key: `ghost:${side}`, side, ghost: true, keys: [`ghost:${side}`], row: { owner: { ...me, mine: true }, price: plan.rest.price, qty: plan.rest.qty } });
  }
  // The line is in price order; a person's unfolded piles stand right beside
  // them (a drawer pulled out), each marked as their next pile.
  const rungs = toks.filter((t) => t.after != null);
  const main = toks.filter((t) => t.after == null).map((t, i) => ({ t, i }))
    .sort((a, b) => better(a.t.row.price, b.t.row.price) || (a.t.ghost ? 1 : 0) - (b.t.ghost ? 1 : 0) || a.i - b.i)
    .map((x) => x.t);
  if (!rungs.length) return main;
  return main.flatMap((t) => (heads.get(ownerKey(t.row.owner)) === t ? [t, ...rungs.filter((r) => ownerKey(r.row.owner) === ownerKey(t.row.owner))] : [t]));
}

/* ───────── one person ───────── */

function Who({ t, good, going, dealing, tapped, flag, still, reg, onPick, onRetag, cap }: {
  t: Tok; good: string; going: number; dealing: boolean; tapped: number; flag?: RowFlag; still: boolean;
  /** a Crown cap that has buyers queued at it: a buyer standing there is waiting, unserved */
  cap?: number | null;
  reg: (keys: string[], el: HTMLElement | null, was: HTMLElement | null) => void;
  onPick: (row: LaneRow, side: Side) => void;
  onRetag: (row: LaneRow, side: Side, price: number, done: boolean) => void;
}) {
  const o = t.row.owner;
  const keysRef = useRef(t.keys);
  keysRef.current = t.keys;
  const elRef = useRef<HTMLElement | null>(null);
  const stall = t.side === "sell";
  const mine = !!o.mine && !t.ghost;
  const live = !t.ghost && !t.gone;
  const [dragP, setDragP] = useState<number | null>(null);
  const drag = useRef<{ x: number; y: number; last: number; moved: boolean } | null>(null);
  const swallow = useRef(false);
  const btn = useRef<HTMLButtonElement>(null);
  // pointed at: a little hop (restarted by hand so the button keeps its focus)
  useEffect(() => {
    const el = btn.current;
    if (!tapped || !el || still) return;
    el.classList.remove("is-tapped"); void el.offsetWidth; el.classList.add("is-tapped");
  }, [tapped, still]);
  const price = dragP ?? t.row.price;
  const perCopper = going < 30 ? 14 : going < 120 ? 7 : 4;

  // my own tag is a handle: pull it up (or along the line) to ask more, down to ask less
  const tagDrag = mine && live ? {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button != null && e.button > 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, y: e.clientY, last: t.row.price, moved: false };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.abs(dx) + Math.abs(dy) < 6) return;
      d.moved = true;
      const next = Math.max(1, t.row.price + Math.round(((stall ? dx : -dx) - dy) / perCopper));
      if (next !== d.last) {
        d.last = next;
        sfx.play("tick"); haptic("tick");
        setDragP(next);
        onRetag(t.row, t.side, next, false);
      }
    },
    onPointerUp: () => {
      const d = drag.current;
      drag.current = null;
      if (!d || !d.moved) return;
      swallow.current = true;
      window.setTimeout(() => { swallow.current = false; }, 60);
      setDragP(null);
      if (d.last !== t.row.price) onRetag(t.row, t.side, d.last, true);
    },
    onPointerCancel: () => { drag.current = null; setDragP(null); },
  } : null;

  const queued = !stall && cap != null && t.row.price >= cap && !t.ghost && !t.gone;
  const label = t.ghost ? "you'd be here" : mine ? (stall ? "Your stall" : "Your sign") : shortName(o.name);
  const folded = t.more ? `${t.more.n} more pile${t.more.n === 1 ? "" : "s"} ${stall ? "up" : "down"} to ${t.more.to}. ` : "";
  const aria = t.ghost ? undefined
    : mine ? `Your ${stall ? "stall" : "sign"} at ${t.row.price}. Tap to change it, or drag the price tag.`
    : stall ? `${o.name} sells ${t.row.qty} at ${t.row.price} each. ${folded}Tap to buy from this stall.`
    : `${o.name} wants ${t.row.qty} and pays ${t.row.price} each${queued ? ", waiting at the Crown's cap with nothing for sale" : ""}. ${folded}Tap to sell to them.`;
  const gain = !t.hit ? "" : t.more && t.hit > t.row.qty ? `${t.hit}, some at ${stall ? "more" : "less"}` : t.hit === t.row.qty ? `all ${t.hit}` : `${t.hit} of ${t.row.qty}`;
  const tag = (
    <span className={cx(stall ? "a2-who__tag" : "a2-who__sign", dragP != null && "is-drag")} {...(tagDrag ?? {})}>
      <Coin size={14} /><b key={price}>{price}</b>
      {mine && live && <i aria-hidden="true" />}
    </span>
  );
  return (
    <motion.div
      layout={still ? false : "position"}
      ref={(el: HTMLDivElement | null) => { reg(keysRef.current, el, elRef.current); if (el) elRef.current = el; }}
      data-who={t.key}
      className={cx("a2-who", stall ? "a2-who--stall" : "a2-who--buyer", mine && "is-mine", t.ghost && "is-ghost", t.gone && "is-gone", t.after != null && "is-rung", !!t.more && live && "has-more",
        !!t.hit && "is-hit", dealing && "is-deal", flag && `is-${flag}`, queued && "is-queued")}
      initial={still ? false : { opacity: 0, scale: 0.5, y: stall ? -18 : 18 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.6, y: stall ? -14 : 14, transition: { duration: still ? 0 : 0.26 } }}
      transition={still ? { duration: 0 } : { type: "spring", stiffness: 330, damping: 27 }}
    >
      <button type="button" ref={btn} className="a2-who__in" disabled={!live} aria-label={aria}
              onAnimationEnd={(e) => { if (e.target === e.currentTarget) e.currentTarget.classList.remove("is-tapped"); }}
              onClick={() => { if (swallow.current) return; onPick(t.row, t.side); }}>
        {stall && <Awning hue={o.mine ? "#D9A93F" : hueOf(o.name)} />}
        {!stall && tag}
        <span className="a2-who__face"><FaceChip face={o} /></span>
        <span className="a2-who__pile">
          <img src={`/assets/goods/${good}.png`} alt="" draggable={false} />
          <b key={t.row.qty}>×{t.row.qty}</b>
        </span>
        {stall && <span className="a2-who__counter" />}
        {stall && tag}
        <span className={cx("a2-who__nm", (t.more || t.after != null) && "is-one")}>
          {t.more || t.after != null ? <span>{label.length > 11 ? nick(label) : label}</span> : label}
          {t.more && live && <small>+{t.more.n} {stall ? "dearer" : "lower"}</small>}
          {t.after != null && live && <small>{stall ? "next pile" : "then pays"}</small>}
        </span>
        {!!t.hit && !dealing && (t.row.qty > 1 || t.hit > 1) && <span className="a2-who__gain">{gain}</span>}
        {t.gone && <span className="a2-who__stamp">{stall ? "Sold out" : "Served"}</span>}
        {queued && !t.hit && <span className="a2-who__wait">Unserved</span>}
        {(flag === "undercut" || flag === "outbid") && <span className="a2-who__flag">{flag === "undercut" ? "Undercut" : "Outbid"}</span>}
      </button>
    </motion.div>
  );
}

/* ───────── the stage ───────── */

export function Stage({ lane, plan, view, me, deals, say, tapped, flags, quiet, ticker, els, onPick, onRetag }: {
  lane: Lane;
  plan: Plan | null;
  view: StageView;
  me: Face;
  /** rows performing a deal right now */
  deals: Set<string>;
  /** the one person talking, if anyone is */
  say: Say | null;
  /** the row last pointed at, and a counter so the same row can hop twice */
  tapped: { key: string; n: number } | null;
  flags: Record<string, RowFlag>;
  /** a deal of mine is being performed: no ambient ticks over it */
  quiet?: boolean;
  /** what the cobbles show when nobody is talking */
  ticker: React.ReactNode;
  /** the live row elements, so fx can fly to and from the people */
  els: React.MutableRefObject<Map<string, HTMLElement>>;
  onPick: (row: LaneRow, side: Side) => void;
  onRetag: (row: LaneRow, side: Side, price: number, done: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const rowS = useRef<HTMLDivElement>(null), rowB = useRef<HTMLDivElement>(null);
  const { w: W, h: H } = useBox(ref);
  const still = reducedMotion();
  const wide = W > 560;
  const curves = view === "curves";
  const good = lane.good_id;
  // buyers queued at a Crown cap with nothing for sale there: the shortage, on the day
  const q = capQueue(lane);

  // whose folded piles are spread out along the row: the person last pointed at (point again to fold them away)
  const [open, setOpen] = useState<{ side: Side; who: string } | null>(null);
  const tapN = tapped?.n ?? 0;
  useEffect(() => {
    if (!tapped) return;
    const side: Side = tapped.key.startsWith("sell:") ? "sell" : "buy";
    const row = (side === "sell" ? lane.stalls : lane.buyers).find((r) => rowKey(side, r) === tapped.key);
    if (!row || row.owner.mine) return;
    const who = ownerKey(row.owner);
    setOpen((cur) => (cur && cur.side === side && cur.who === who ? cur : { side, who }));
  }, [tapN]);   // eslint-disable-line react-hooks/exhaustive-deps
  const openS = open?.side === "sell" ? open.who : null, openB = open?.side === "buy" ? open.who : null;

  const goneS = useSoldOut(lane, "sell"), goneB = useSoldOut(lane, "buy");
  const S = useMemo(() => lineUp(lane.stalls, "sell", plan, me, goneS, openS), [lane.stalls, plan, me, openS, goneS.map((g) => g.key).join()]);   // eslint-disable-line react-hooks/exhaustive-deps
  const B = useMemo(() => lineUp(lane.buyers, "buy", plan, me, goneB, openB), [lane.buyers, plan, me, openB, goneB.map((g) => g.key).join()]);    // eslint-disable-line react-hooks/exhaustive-deps
  // the staircase wants every step, folded or not
  const SAll = useMemo(() => (curves ? lineUp(lane.stalls, "sell", plan, me, [], "all") : []), [curves, lane.stalls, plan, me]);
  const BAll = useMemo(() => (curves ? lineUp(lane.buyers, "buy", plan, me, [], "all") : []), [curves, lane.buyers, plan, me]);

  // a mouse cannot swipe a row: on wide screens each row gets a pair of arrows when it runs off the edge
  const [more, setMore] = useState({ sl: false, sr: false, bl: false, br: false });
  useEffect(() => {
    const read = () => {
      const s = rowS.current, b = rowB.current;
      const next = {
        sl: !!s && s.scrollLeft > 6, sr: !!s && s.scrollLeft + s.clientWidth < s.scrollWidth - 26,
        bl: !!b && b.scrollLeft > 6, br: !!b && b.scrollLeft + b.clientWidth < b.scrollWidth - 26,
      };
      setMore((m) => (m.sl === next.sl && m.sr === next.sr && m.bl === next.bl && m.br === next.br ? m : next));
    };
    read();
    const s = rowS.current, b = rowB.current;
    s?.addEventListener("scroll", read, { passive: true });
    b?.addEventListener("scroll", read, { passive: true });
    return () => { s?.removeEventListener("scroll", read); b?.removeEventListener("scroll", read); };
  }, [S.length, B.length, W, curves]);
  const page = (row: React.RefObject<HTMLDivElement>, dir: 1 | -1) => {
    const el = row.current;
    if (!el) return;
    sfx.play("tick");
    el.scrollBy({ left: dir * el.clientWidth * 0.7, behavior: still ? "auto" : "smooth" });
  };
  const arrows = (row: React.RefObject<HTMLDivElement>, left: boolean, right: boolean, what: string) => wide && (left || right) && (
    <span className="a2-lst__pager">
      <button type="button" className="a2-lst__pg" disabled={!left} aria-label={`Back along the ${what}`} onClick={() => page(row, -1)}>‹</button>
      <button type="button" className="a2-lst__pg" disabled={!right} aria-label={`Further along the ${what}`} onClick={() => page(row, 1)}>›</button>
    </span>
  );

  // a card answers for every pile folded behind it, so fx can find "the person" whichever pile dealt
  const reg = (keys: string[], el: HTMLElement | null, was: HTMLElement | null) => {
    for (const k of keys) {
      if (el) els.current.set(k, el);
      else if (els.current.get(k) === was) els.current.delete(k);
    }
  };

  // the going price ticks: a soft sound and a flash of colour on the plaque
  const [flash, setFlash] = useState<"up" | "down" | null>(null);
  const wasGoing = useRef<{ good: string; going: number } | null>(null);
  useEffect(() => {
    const was = wasGoing.current;
    wasGoing.current = { good, going: lane.going };
    if (!was || was.good !== good || was.going === lane.going) return;
    setFlash(lane.going > was.going ? "up" : "down");
    if (!quiet) { sfx.play("tick"); haptic("tick"); }
    const t = window.setTimeout(() => setFlash(null), 1500);
    return () => window.clearTimeout(t);
  }, [good, lane.going]);   // eslint-disable-line react-hooks/exhaustive-deps

  // keep the "you'd be here" ghost in sight as the price moves it along the line
  const ghostAt = (list: Tok[]) => list.findIndex((t) => t.ghost);
  const gS = ghostAt(S), gB = ghostAt(B);
  useEffect(() => {
    const go = (row: HTMLDivElement | null, key: string, at: number) => {
      const el = els.current.get(key);
      if (!row || !el || at < 0) return;
      const to = Math.max(0, el.offsetLeft - (row.clientWidth - el.offsetWidth) / 2);
      row.scrollTo({ left: to, behavior: still ? "auto" : "smooth" });
    };
    go(rowS.current, "ghost:sell", gS);
    go(rowB.current, "ghost:buy", gB);
  }, [gS, gB, still, els]);
  // something just happened to a row of mine (undercut, a sale): bring it into view
  const flagged = Object.keys(flags).join("|");
  useEffect(() => {
    for (const key of Object.keys(flags)) {
      const el = els.current.get(key);
      const row = el?.parentElement;
      if (el && row) row.scrollTo({ left: Math.max(0, el.offsetLeft - (row.clientWidth - el.offsetWidth) / 2), behavior: still ? "auto" : "smooth" });
    }
  }, [flagged]);   // eslint-disable-line react-hooks/exhaustive-deps
  // pointing at the other side sends that row home, so the people who would deal are in view
  const planSide = plan?.side;
  useEffect(() => {
    const row = planSide === "sell" ? rowB.current : planSide === "buy" ? rowS.current : null;
    if (row && row.scrollLeft > 0 && plan && plan.fills.length > 0) row.scrollTo({ left: 0, behavior: still ? "auto" : "smooth" });
  }, [planSide]);   // eslint-disable-line react-hooks/exhaustive-deps

  const geo = useMemo(
    () => curveGeo(lane, { X0: wide ? 54 : 40, X1: W - (wide ? 26 : 14), Y0: wide ? 64 : 54, Y1: H - (wide ? 44 : 38) }, wide ? 8 : 6),
    [lane, W, H, wide],
  );
  const py = geo.y(plan?.price ?? lane.going);
  // at the cap: how far the buyers reach along the staircase, and how far the stalls do
  const short = useMemo(() => {
    if (!q) return null;
    const dx = geo.demand.filter((s) => s.price >= q.cap).reduce((x, s) => Math.max(x, s.x1), geo.xc);
    const sx = geo.supply.filter((s) => s.price <= q.cap).reduce((x, s) => Math.max(x, s.x1), geo.xc);
    return dx > sx ? { x0: sx, x1: dx, y: geo.y(q.cap) } : null;
  }, [q?.cap, q?.waiting, q?.offered, geo]);   // eslint-disable-line react-hooks/exhaustive-deps
  const priceOff = plan ? plan.price > geo.hi || plan.price < geo.lo : false;
  const noun = unit(good, 2);
  const mini = wide ? 30 : 26;

  const row = (list: Tok[], side: Side) => (
    <AnimatePresence initial={false}>
      {list.map((t) => (
        <Who key={t.key} t={t} good={good} going={lane.going} cap={q?.cap} dealing={t.keys.some((k) => deals.has(k))} still={still} reg={reg}
             tapped={tapped && t.keys.includes(tapped.key) ? tapped.n : 0} flag={flags[t.key] ?? t.keys.map((k) => flags[k]).find(Boolean)} onPick={onPick} onRetag={onRetag} />
      ))}
      {!list.length && (
        <motion.p key="none" className="a2-lst__none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          {side === "sell"
            ? (q ? `No stall will sell at the Crown's cap of ${q.cap}. Sell one there and a waiting buyer takes it.` : "No stalls are open. Be the first and name your price.")
            : `Nobody is asking for ${noun} right now.`}
        </motion.p>
      )}
    </AnimatePresence>
  );
  const facesOn = (steps: typeof geo.supply, list: Tok[], side: Side) => steps.map((s) => {
    const t = list.find((x) => x.row.price === s.price && !x.gone);
    if (!t) return null;
    const o = t.row.owner;
    return (
      <motion.span key={t.key} className={cx("a2-curves__face", side === "sell" ? "is-stall" : "is-buyer", (o.mine || t.ghost) && "is-mine")}
                   style={{ left: (s.x0 + s.x1) / 2 - mini / 2, top: s.y - mini / 2, fontSize: mini / 4.4 }}
                   initial={still ? false : { opacity: 0, scale: 0.2, y: side === "sell" ? -60 : 60 }} animate={{ opacity: 1, scale: 1, y: 0 }}
                   transition={still ? { duration: 0 } : { type: "spring", stiffness: 240, damping: 22, delay: 0.25 + 0.05 * steps.indexOf(s) }}>
        <FaceChip face={o} />
      </motion.span>
    );
  });

  return (
    <div className={cx("a2-lst", wide && "is-wide", curves && "is-curves")} ref={ref}>
      <div className="a2-lst__sky" />

      <div className="a2-lst__lane" aria-hidden={curves}>
        <p className="a2-lst__cap"><b>Stalls</b><span>cheapest first. Tap one to buy.</span>{arrows(rowS, more.sl, more.sr, "stalls")}</p>
        <motion.div className="a2-lst__row is-stalls" ref={rowS} layoutScroll>{row(S, "sell")}</motion.div>

        <div className="a2-lst__band">
          <span className={cx("a2-lst__going", flash && `is-${flash}`)}>
            {/* under a shortage nobody can buy at the going price, so the plaque names the cap instead */}
            <small>{q ? "Crown cap" : "going for"}</small>
            <b><Coin size={wide ? 20 : 17} /><RollNumber value={q ? q.cap : lane.going} /></b>
          </span>
          <div className="a2-lst__talk" aria-live="polite">
            <AnimatePresence mode="wait" initial={false}>
              {say ? (
                <motion.div key={say.id} className={cx("a2-say", `is-${say.from}`)}
                            initial={{ opacity: 0, scale: 0.7, y: say.from === "sell" ? -10 : 10 }} animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={still ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 24 }}>
                  <span className="a2-say__face"><FaceChip face={say.face} /></span>
                  <span className="a2-say__text">{say.text}</span>
                </motion.div>
              ) : (
                <motion.div key="tick" className="a2-lst__tick" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
                  {ticker}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        <motion.div className="a2-lst__row is-buyers" ref={rowB} layoutScroll>{row(B, "buy")}</motion.div>
        <p className={cx("a2-lst__cap", q && "is-short")}><b>Buyers</b>{q
          ? <span>{q.waiting} {unit(good, q.waiting)} wanted at the cap, {q.offered === 0 ? "none" : q.offered} for sale.</span>
          : <span>keenest first. Tap one to sell.</span>}{arrows(rowB, more.bl, more.br, "queue")}</p>
      </div>

      {/* the staircase */}
      <AnimatePresence>
        {curves && (
          <motion.div key="curves" className="a2-curves" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: still ? 0 : 0.3 }}>
            <svg className="a2-curves__chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Supply and demand for ${lane.name.toLowerCase()}: the stalls climb, the buyers step down, and they meet at ${geo.cross}.`}>
              {geo.dealsArea && <path d={geo.dealsArea} className="a2-curve__dealt-fill" />}
              {geo.grid.map((p) => {
                const yy = geo.y(p);
                if (Math.abs(yy - geo.yc) < 11) return null;
                return (
                  <g key={p}>
                    <line x1={geo.X0} x2={geo.X1} y1={yy} y2={yy} className="a2-curve__grid" />
                    <text x={geo.X0 - 7} y={yy + 4} textAnchor="end" className="a2-curve__tick">{p}</text>
                  </g>
                );
              })}
              <line x1={geo.X0} x2={geo.X0} y1={geo.Y0 - 6} y2={geo.Y1} className="a2-curve__axis" />
              <line x1={geo.X0} x2={geo.X1} y1={geo.Y1} y2={geo.Y1} className="a2-curve__axis" />
              <text x={geo.X0 - 4} y={geo.Y0 - 12} textAnchor="middle" className="a2-curve__lbl">price</text>
              <line x1={geo.X0} x2={geo.xc} y1={geo.yc} y2={geo.yc} className="a2-curve__dash" />
              <line x1={geo.xc} x2={geo.xc} y1={geo.yc} y2={geo.Y1} className="a2-curve__dash" />
              {geo.dealsPath && <path d={geo.dealsPath} className="a2-curve__dealt" />}
              <path d={geo.demandPath} pathLength={1} className="a2-curve__demand is-draw" />
              <path d={geo.supplyPath} pathLength={1} className="a2-curve__supply is-draw" />
              {/* one mark a step: two people at one price share a step, so their fills are summed (and keyed once) */}
              {plan && Array.from(plan.fills.reduce((m, f) => m.set(f.row.price, (m.get(f.row.price) ?? 0) + f.qty), new Map<number, number>())).map(([price, qty]) => {
                const st = (plan.side === "sell" ? geo.demand : geo.supply).find((s) => s.price === price);
                if (!st) return null;
                const u = (st.x1 - st.x0) / Math.max(1, st.qty);
                return <line key={st.key} x1={st.x0} x2={st.x0 + Math.min(st.qty, qty) * u} y1={st.y} y2={st.y} className="a2-curve__hit" />;
              })}
              {geo.dealt > 0 && (
                <text x={(geo.X0 + geo.xc) / 2} y={geo.Y1 + (wide ? 19 : 16)} textAnchor="middle" className="a2-curve__lbl">{geo.dealt} dealt so far</text>
              )}
              <text x={(geo.xc + geo.X1) / 2} y={geo.Y1 + (wide ? 19 : 16)} textAnchor="middle" className="a2-curve__lbl">{noun} still waiting for a deal</text>
              {short && (
                <g className="a2-curve__short">
                  <line x1={geo.X0} x2={geo.X1} y1={short.y} y2={short.y} className="a2-curve__capline" />
                  <rect x={short.x0} y={short.y - 8} width={Math.max(6, short.x1 - short.x0)} height="16" rx="4" className="a2-curve__gap" />
                </g>
              )}
              <circle cx={geo.xc} cy={geo.yc} r="9" className="a2-curve__halo" />
              <circle cx={geo.xc} cy={geo.yc} r="6.5" className="a2-curve__dot" />
              <rect x={geo.X0 - (wide ? 46 : 38)} y={geo.yc - 11} width={wide ? 40 : 34} height="22" rx="11" className="a2-curve__pill" />
              <text x={geo.X0 - (wide ? 26 : 21)} y={geo.yc + 4.5} textAnchor="middle" className="a2-curve__pilltext">{geo.cross}</text>
              {plan && (
                <g className="a2-curve__mine" style={{ transform: `translateY(${clamp(py, geo.Y0 - 4, geo.Y1)}px)` }}>
                  <line x1={geo.X0} x2={geo.X1} y1="0" y2="0" strokeDasharray={priceOff ? "2 6" : "7 5"} />
                  <rect x={geo.X1 - 124} y="-23" width="124" height="20" rx="10" />
                  <text x={geo.X1 - 62} y="-9" textAnchor="middle">your price {plan.price}{priceOff ? (plan.price > geo.hi ? " ↑" : " ↓") : ""}</text>
                </g>
              )}
            </svg>
            {q && short && (
              <p className="a2-curves__shortnote"><i aria-hidden="true" />Shortage at the cap: {q.waiting} wanted, {q.offered === 0 ? "none" : q.offered} for sale</p>
            )}
            <div className="a2-curves__legend">
              <span className="is-supply">Supply: the stalls</span>
              <span className="is-demand">Demand: the buyers</span>
            </div>
            {facesOn(geo.supply, SAll, "sell")}
            {facesOn(geo.demand, BAll, "buy")}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
