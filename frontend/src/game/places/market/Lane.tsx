/* The Bazaar Lane for one good. You point at people: tap a buyer to sell to
   them, tap a stall to buy from it, drag the tag on a stall of your own. The
   dock under the stage only confirms what you pointed at: which way, how
   many, at what price, and one big button that says exactly what will happen. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { arrival } from "../../arrival/flow";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { Btn, Coin, cx, Empty, GoodIcon, Icon, IconBtn, Loading, Paper, PriceTag, Tag, useIsDesktop } from "../../../ui";
import { game, useGame } from "../../store";
import type { MarketSource } from "./data";
import { AgainstStrip, Decrees, HeldStrip, OrderSheet, ShortageStrip, PriceChart, StandHint, withoutOrder } from "./lanebits";
import { capQueue, chipOf, contraryTag, decreeHold, freeDir, loudDir } from "./prices";
import {
  ago, bestInstant, buySteps, chanceWord, clamp, count, counterparts, fairQty, fmt, friendly, makePlan, ord, queueSpot, quip, rowKey,
  nick, rulerSpan, shortName, suppressedLine, TAGS, unit,
} from "./logic";
import type { Plan } from "./logic";
import { Arrow, CartChip, changeOf, FaceChip, Ruler, RulerMark } from "./parts";
import { RowFlag, Say, Stage, StageView } from "./Stage";
import { RowGapStrip, rowGap, takeTrip, useRow } from "./rowgap";
import type { Deal, Face, Lane, LaneRow, MyOrder, OrderResult, Side } from "./types";

/** the painted copper, for the gesture of paying (the amount itself lands when the town confirms it) */
const COIN_SRC = "/assets/ui/coin.png";
const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
type Note = { tone: "good" | "bad" | "info"; text: string; act?: { label: string; run: () => void } };
type Odds = { word: string; tone: "forest" | "gold" | "terra" | "rose"; chance: number };
type Cta = { tone: "gold" | "forest" | "terra" | "mute"; main: string; amt: number | null; sub: string; odds?: Odds };

/** The pile the lane opens on. Selling: what the keenest few buyers take at a
    fair price (a newcomer's guided first sale is a handful, so the purse
    visibly jumps and several named buyers step up). Buying: one, and count up. */
function firstQty(lane: Lane, side: Side, keep = 0): number {
  if (side !== "sell") return 1;
  if (arrival().step === "guide" && lane.held >= 5) return 5;
  return Math.max(1, Math.min(fairQty(lane), lane.held - keep));
}

/** In the first week, before this good is on the shop's shelves, the lane's
    own suggestion never empties the pack: the grand opening needs stock, and
    walk-ins pay more than the Market. A fifth of the pack (or all but 20) is
    offered; the player can still tap their way to the lot. */
function shopKeep(held: number, newcomer: boolean): number {
  if (!newcomer || held < 6) return 0;
  return held - Math.max(Math.ceil(held / 5), held - 20);
}

/* the tap-a-person gesture is taught once, by the person themselves */
const HINT_KEY = "a2_mk_point";
const hintLeft = (): boolean => { try { const v = localStorage.getItem(HINT_KEY); return v !== "done" && Number(v ?? 0) < 2; } catch { return false; } };
const hintShown = (done?: boolean) => { try { localStorage.setItem(HINT_KEY, done ? "done" : String(Number(localStorage.getItem(HINT_KEY) ?? 0) + 1)); } catch { /* private window */ } };

/* ───────── what the big button says ───────── */

/** The receipt, as one line. */
function itemise(plan: Plan): string {
  const f = plan.fills;
  if (!f.length) return "";
  const sell = plan.side === "sell";
  const who = (i: number) => (f[i].row.owner.portrait || f[i].row.owner.kind === "player" ? nick(f[i].row.owner.name) : "the next in line");
  if (f.length === 1) {
    return sell ? `${shortName(f[0].row.owner.name)} pays ${f[0].row.price}${f[0].qty > 1 ? " each" : ""}` : `from ${shortName(f[0].row.owner.name)} at ${f[0].row.price}${f[0].qty > 1 ? " each" : ""}`;
  }
  const head = f.slice(0, 2).map((x, i) => (sell ? `${who(i)} ${i ? "" : "pays "}${x.row.price}` : `${who(i)} at ${x.row.price}`));
  const tail = f.length > 3 ? `, ${f.length - 2} more ${sell ? "down" : "up"} to ${f[f.length - 1].row.price}` : f.length === 3 ? `, ${who(2)} ${sell ? "" : "at "}${f[2].row.price}` : "";
  return (sell ? "" : "from ") + head.join(", ") + tail;
}

function ctaOf(plan: Plan, lane: Lane, gated: boolean): Cta {
  const sell = plan.side === "sell";
  const good = lane.good_id;
  if (sell && gated) {
    return { tone: "mute", main: "Needs a Crown licence", amt: null, sub: "Licence holders only. You can still buy here." };
  }
  if (plan.block) {
    const own = /yourself/.test(plan.block);
    if (own) return { tone: "mute", main: sell ? "That is your own sign" : "That is your own stall", amt: null, sub: "Move the price, or pack that one up first" };
    if (!sell) return { tone: "mute", main: "Not enough coppers", amt: null, sub: "Try fewer, or pay less for each" };
    if (lane.held === 0) return { tone: "mute", main: `No ${lane.name.toLowerCase()} to sell`, amt: null, sub: "Tap to fetch more at the Workshop" };
    return { tone: "mute", main: `You only hold ${lane.held}`, amt: null, sub: "Try a smaller pile" };
  }
  if (plan.kind === "now") {
    return { tone: sell ? "gold" : "terra", main: `${sell ? "Sell" : "Buy"} ${plan.qty} now`, amt: plan.purse, sub: itemise(plan) };
  }
  if (plan.kind === "mixed") {
    return {
      tone: sell ? "gold" : "terra",
      main: sell ? `Sell ${plan.filled} now, stall ${plan.rest!.qty}` : `Buy ${plan.filled} now, wait for ${plan.rest!.qty}`,
      amt: sell ? plan.purse : -plan.gross,
      sub: `${itemise(plan)}. ${sell ? `The other ${plan.rest!.qty} wait at ${plan.price}.` : `Your sign offers ${plan.price} for the rest.`}`,
    };
  }
  const r = plan.rest!;
  const noun = unit(good, r.ahead);
  // will it deal before tonight? The button itself carries the odds, so nothing has to open above it
  const odds: Odds = { ...chanceWord(r.chance), chance: r.chance };
  if (sell) {
    return {
      tone: "forest", main: `Open a stall at ${plan.price}`, amt: null, odds,
      sub: r.ahead === 0 ? "Front of the line: the next buyer is yours." : `${ord(r.pos)} in line. ${r.ahead} ${noun} sell before yours.`,
    };
  }
  return {
    tone: "forest", main: `Hang a sign at ${plan.price}`, amt: null, odds,
    sub: r.ahead === 0 ? "Front of the queue: the next stall that cheap is yours." : `${ord(r.pos)} in the queue. ${r.ahead} ${noun} go to keener buyers first.`,
  };
}

/* ───────── what a person says when you point at them ───────── */

function pointLine(row: LaneRow, rowSide: Side, lane: Lane, inDeal: boolean, held: number, nth = 0): string {
  const seed = (row.owner.name.length + row.price + nth) % 3;
  const name = lane.name.toLowerCase();
  // their next pile, if they have one: a stall's price climbs as it empties, a buyer's offer drops as they fill up
  const mine = (rowSide === "sell" ? lane.stalls : lane.buyers).filter((r) => (r.owner.id ?? r.owner.name) === (row.owner.id ?? row.owner.name) && !r.owner.mine);
  const next = mine.filter((r) => (rowSide === "sell" ? r.price > row.price : r.price < row.price)).sort((a, b) => (rowSide === "sell" ? a.price - b.price : b.price - a.price))[0];
  if (next && inDeal && nth % 2 === 1) {
    if (row.qty === 1) return rowSide === "sell" ? `${row.price} for this one. After that it is ${next.price}.` : `${row.price} for the first one. After that I pay ${next.price}.`;
    return rowSide === "sell"
      ? `${row.price} each for these ${row.qty}. After that it is ${next.price}.`
      : `${row.price} each for the first ${row.qty}. After that I pay ${next.price}.`;
  }
  if (rowSide === "buy") {
    if (held === 0) return [`Got any ${name}? I'd pay ${row.price}.`, `Bring me ${name} and ${row.price} is yours.`, `${row.price} coppers, the day you have some.`][seed];
    if (!inDeal) return ["Folk ahead of me pay more. Sell to them first!", "I'm further back. The keener ones get yours first.", "They outbid me. Fair is fair."][seed];
    return [`I'll pay ${row.price}. Deal?`, `${row.price} each, coppers ready.`, `Mine for ${row.price}? Say the word.`][seed];
  }
  if (!inDeal) return ["Your purse won't stretch this far today.", "Come back with more coppers, friend.", "A little rich for you just now."][seed];
  return [`${row.price} each. Fresh today.`, `Yours for ${row.price}. Say the word.`, `${row.price}, and worth every copper.`][seed];
}

/** Small talk from the lane while nothing else is being said: it reads the market out loud. */
function chatter(lane: Lane, n: number): { face: Face; from: Side; text: string } | null {
  const u = unit(lane.good_id, 1), us = unit(lane.good_id, 2);
  const stalls = lane.stalls.filter((r) => !r.owner.mine).slice(0, 3), buyers = lane.buyers.filter((r) => !r.owner.mine).slice(0, 3);
  const fromStall = n % 2 === 0 ? stalls.length > 0 : buyers.length === 0;
  const list = fromStall ? stalls : buyers;
  if (!list.length) return null;
  const i = Math.floor(n / 2) % list.length, r = list[i];
  const tag = lane.tags[0];
  const lines = fromStall ? [
    i === 0 ? `Cheapest ${us} in the lane. ${r.price}!` : `${r.price} a ${u}. Worth the walk.`,
    tag === "over:drought" ? "Rain at last. Nobody pays drought prices now." : tag === "over:festival" ? "The crowds went home. I'll take less." : tag === "drought" ? "Hard to come by this week. Price reflects it." : tag === "festival" ? "Festival week! Buy before they're gone." : tag === "bumper" ? "So much about I can hardly give it away." : `Fresh ${us}! ${r.price} each.`,
    // the best offer from somebody else, as the board's "the Market pays" counts it (your own sign left out)
    buyers.length && i === 0 ? `Somebody offer me more than ${buyers[0].price}, please.` : `${r.qty} left at ${r.price}.`,
  ] : [
    i === 0 ? `Who'll sell me a ${u} for ${r.price}?` : `${r.price} is my limit. I can wait.`,
    tag === "over:drought" ? "The drought is over. I'll wait for it to get cheaper." : tag === "over:festival" ? "Festival's done. My purse is shut again." : tag === "drought" ? "These prices! Blame the drought." : tag === "lull" ? "Quiet today. No hurry on my side." : tag === "festival" ? "Festival coppers burning a hole in my pocket." : `I'd take ${r.qty} at ${r.price}, coppers ready.`,
    // the cheapest stall that is not yours, the board's "stalls sell at"
    stalls.length && i === 0 ? `Stalls sell at ${stalls[0].price}? I'll hold at ${r.price}.` : "Somebody always gives in before the bell.",
    // the same face can be a keen buyer here and a careful one at a shop counter: they say why
    ...(r.owner.kind === "townsfolk" ? [`Here I buy for the whole household, so ${r.price} it is. At a shop counter it's my own purse, and that's tighter.`] : []),
    // under a cap with nothing for sale: the queue says so
    ...(lane.rules.ceiling != null && r.price >= lane.rules.ceiling && !lane.stalls.some((x) => x.price <= lane.rules.ceiling!)
      ? [`Not one ${u} at ${lane.rules.ceiling} anywhere. I'll stand here till somebody sells.`] : []),
  ];
  return { face: r.owner, from: fromStall ? "sell" : "buy", text: lines[Math.floor(n / (2 * list.length)) % lines.length] };
}

/* ───────── the lane ───────── */

export function LaneView({ src, good, name, lane, error, side0, curves0, mine0, stand0, gated, deals, tagged, onBack, reload, onChanged, onStandSpent }: {
  src: MarketSource;
  /** every good's tags, from the board: names the input a drought is really on (bread is baked from flour) */
  tagged?: { id: string; name: string; tags: string[] }[];
  good: string;
  /** shown while the lane loads */
  name?: string;
  lane: Lane | null;
  error: string | null;
  side0?: Side;
  curves0?: boolean;
  /** arrive with my own stall (or sign) on this side open for a change */
  mine0?: boolean;
  /** the Auction Ring sent me here to leave my price: the sign (or stall) to set up, and how many */
  stand0?: { price: number; qty?: number; from?: "ring" };
  /** selling this takes a Crown licence the player does not hold */
  gated?: boolean;
  deals: Deal[];
  /** the standing-price hint is finished with (address bar tidy-up) */
  onStandSpent?: () => void;
  onBack: () => void;
  reload: () => Promise<Lane | null>;
  /** something of mine changed: the board and the hub badges are stale */
  onChanged: () => void;
}) {
  const state = useGame((s) => s.state);
  const coins = state?.player.coins ?? 0;
  const secs = state?.world.secs_to_close;
  const onShelf = useGame((s) => s.signals?.shop?.shelves?.find((x) => x.good === good)?.qty ?? 0);
  const myTag = useGame((s) => s.signals?.shop?.shelves?.find((x) => x.good === good && x.qty > 0)?.price ?? null);
  const newcomer = (state?.world.day ?? 99) < 7 && onShelf === 0;
  const rowShops = useRow(src, good);
  const keepOf = (held: number) => shopKeep(held, newcomer);
  const merchant = state?.player.merchant ?? "You";
  const portrait = state?.player.portrait ?? null;
  const me: Face = useMemo(() => ({ name: merchant, kind: "player", portrait, mine: true }), [merchant, portrait]);
  const desk = useIsDesktop();

  const [stand, setStand] = useState(stand0 ?? null);
  const [side, setSide] = useState<Side>(side0 ?? "sell");
  const [qty, setQty] = useState(1);
  const [price, setPrice] = useState<number | null>(stand0?.price ?? null);
  const [touched, setTouched] = useState(!!stand0);
  const [view, setView] = useState<StageView>(curves0 ? "curves" : "lane");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [dealKeys, setDealKeys] = useState<Set<string>>(() => new Set());
  const [say, setSay] = useState<Say | null>(null);
  const [tapped, setTapped] = useState<{ key: string; n: number } | null>(null);
  const [flags, setFlags] = useState<Record<string, RowFlag>>({});
  const [editing, setEditing] = useState<{ order: MyOrder; price0?: number } | null>(null);
  const [fine, setFine] = useState(false);
  const [receipt, setReceipt] = useState<Cta | null>(null);
  const [said, setSaid] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const els = useRef(new Map<string, HTMLElement>());
  const cta = useRef<HTMLButtonElement>(null);
  const pack = useRef<HTMLButtonElement>(null);
  const stageWrap = useRef<HTMLDivElement>(null);
  const inited = useRef<string | null>(null);
  const prev = useRef<Lane | null>(null);
  const sayTimer = useRef(0), flagTimer = useRef(0), sayId = useRef(0);
  const agreed = useRef<ReturnType<typeof ctaOf> | null>(null);
  const keepTold = useRef(false);

  // while a deal is being performed the lane holds still, so the people in it can finish their bow
  const [hold, setHold] = useState<Lane | null>(null);
  const skipDiff = useRef(false);
  const ready = hold ?? (lane && lane.good_id === good ? lane : null);

  const speak = useCallback((s: Omit<Say, "id">, ms = 2600) => {
    window.clearTimeout(sayTimer.current);
    setSay({ ...s, id: ++sayId.current });
    sayTimer.current = window.setTimeout(() => setSay(null), ms);
  }, []);
  const flag = useCallback((key: string, f: RowFlag, ms: number) => {
    window.clearTimeout(flagTimer.current);
    setFlags({ [key]: f });
    flagTimer.current = window.setTimeout(() => setFlags({}), ms);
  }, []);
  useEffect(() => () => { window.clearTimeout(sayTimer.current); window.clearTimeout(flagTimer.current); }, []);

  // first sight of this lane: sell if there is something to sell, else buy, and start on a sensible pile
  useEffect(() => {
    if (!ready || inited.current === good) return;
    inited.current = good;
    const s = side0 ?? (ready.held > 0 ? "sell" : "buy");
    setSide(s);
    if (stand) {
      // sent from the Ring: the price is the one on the bell, and the pile is what was left
      const cap = s === "sell" ? Math.max(1, ready.held) : 40;
      setQty(clamp(stand.qty ?? firstQty(ready, s), 1, cap));
      setPrice(clamp(stand.price, rulerSpan(ready).lo, rulerSpan(ready).hi)); setTouched(true);
    } else setQty(firstQty(ready, s, keepOf(ready.held)));
  }, [ready, good]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (side0) { setSide(side0); if (!stand0) setTouched(false); } }, [side0, good]);   // eslint-disable-line react-hooks/exhaustive-deps

  // sent here from "your stalls and signs": open that one, ready to move
  const mineDone = useRef(false);
  useEffect(() => {
    if (!mine0 || mineDone.current || !ready) return;
    mineDone.current = true;
    const o = ready.my_orders.find((x) => x.side === (side0 ?? "sell")) ?? ready.my_orders[0];
    if (o) setEditing({ order: o });
  }, [mine0, ready, side0]);

  // the lane makes small talk while nobody else is speaking
  const quietRef = useRef({ say, busy, editing, view, ready, tapped, side });
  quietRef.current = { say, busy, editing, view, ready, tapped, side };
  useEffect(() => {
    if (reducedMotion()) return;
    let n = Math.floor(Math.random() * 12), t = 0;
    const next = (ms: number) => { t = window.setTimeout(tick, ms); };
    const tick = () => {
      const q = quietRef.current;
      if (!document.hidden && q.ready && !q.say && !q.busy && !q.editing && q.view === "lane") {
        const line = chatter(q.ready, n++);
        if (line) speak(line, 3000);
      }
      next(11000 + Math.random() * 6000);
    };
    next(6000);
    return () => window.clearTimeout(t);
  }, [good, speak]);

  const span = useMemo(() => (ready ? rulerSpan(ready) : { lo: 1, hi: 100, px: 9, label: 5 }), [ready]);
  const maxQty = side === "sell" ? Math.max(1, ready?.held ?? 1) : 40;
  useEffect(() => { setQty((q) => clamp(q, 1, maxQty)); }, [maxQty]);

  // Pointing at people is the whole game here, so the keenest of them says so
  // once (twice at most, until the player has pointed at somebody).
  const hasLane = !!ready;
  useEffect(() => {
    if (!hasLane || !hintLeft() || arrival().step === "guide") return;
    const t = window.setTimeout(() => {
      const q = quietRef.current;
      if (!q.ready || q.busy || q.editing || q.tapped || q.view !== "lane" || document.hidden) return;
      const selling = q.side === "sell";
      const row = (selling ? q.ready.buyers : q.ready.stalls).find((r) => !r.owner.mine);
      if (!row) return;
      const key = rowKey(selling ? "buy" : "sell", row);
      const el = els.current.get(key);
      speak({
        face: row.owner, from: selling ? "buy" : "sell",
        text: selling ? "Tap one of us to sell. I pay the most!" : "Tap a stall to buy. Mine is the cheapest!",
      }, 5200);
      setFlags({ [key]: "point" });
      window.clearTimeout(flagTimer.current);
      flagTimer.current = window.setTimeout(() => setFlags({}), 5200);
      if (el) fx.ring({ at: el });
      sfx.play("pop");
      hintShown();
    }, 1500);
    return () => window.clearTimeout(t);
  }, [hasLane, good, speak]);

  // On a short phone the stage is taller than the room above the dock. Keep
  // the row that matters in sight: the buyers when selling, the stalls when buying.
  const align = useCallback(() => {
    const sc = scroller.current, st = stageWrap.current;
    if (!sc || !st) return;
    const room = sc.clientHeight;
    const top = st.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
    const to = quietRef.current.side === "sell" ? Math.max(0, top + st.offsetHeight - room) : 0;
    if (sc.scrollHeight - room < 4 || Math.abs(sc.scrollTop - to) < 2) return;
    sc.scrollTo({ top: to, behavior: reducedMotion() ? "auto" : "smooth" });
  }, []);
  useEffect(() => {
    if (!hasLane || desk) return;
    const t = window.setTimeout(align, 60);
    return () => window.clearTimeout(t);
  }, [hasLane, desk, side, align]);
  useEffect(() => {
    const sc = scroller.current;
    if (!hasLane || desk || !sc || typeof ResizeObserver === "undefined") return;
    let h = sc.clientHeight;
    const ro = new ResizeObserver(() => { if (Math.abs(sc.clientHeight - h) > 4) { h = sc.clientHeight; align(); } });
    ro.observe(sc);
    return () => ro.disconnect();
  }, [hasLane, desk, align]);

  // good news and plain notes clear themselves; a refusal stays until the next move
  useEffect(() => {
    if (!note || note.act) return;
    const t = window.setTimeout(() => setNote(null), note.tone === "bad" ? 8000 : 5500);
    return () => window.clearTimeout(t);
  }, [note]);

  // the default is the best instant deal; once you point or fine-tune, the price is yours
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

  const myRow = (l: Lane, o: MyOrder) => (o.side === "sell" ? l.stalls : l.buyers).find((r) => r.owner.mine && r.price === o.price);

  /* ── what changed since the last look: my stall sold, somebody undercut me, a pile shrank ── */
  useEffect(() => {
    const was = prev.current;
    prev.current = ready;
    if (!ready || !was || was.good_id !== ready.good_id || busy) return;
    if (skipDiff.current) { skipDiff.current = false; return; }

    // 1. a stall or sign of mine dealt while I watched
    for (const o of was.my_orders) {
      const now = ready.my_orders.find((x) => x.id === o.id);
      const moved = o.remaining - (now?.remaining ?? 0);
      if (moved <= 0) continue;
      const gotBack = ready.held - was.held;
      if (o.side === "sell" && !now && gotBack >= o.remaining) continue;     // it came home unsold
      if (o.side === "buy" && gotBack < moved) continue;                     // the sign came down, nothing bought
      const row = myRow(was, o);
      const key = row ? rowKey(o.side, row) : "";
      const el = (key && els.current.get(key)) || stageWrap.current;
      const out = !now;
      if (o.side === "sell") {
        const net = moved * (o.price - (ready.rules.tax || 0) + (ready.rules.subsidy || 0));
        sfx.play("ching"); haptic("success");
        if (el) {
          fx.burst({ at: el, kind: "confetti", n: out ? 20 : 12, dist: 80 });
          if (net > 0) fx.coins({ from: el, amount: net });
        }
        window.setTimeout(() => sfx.play("coins"), 260);
        speak({ face: me, from: "me", text: out ? `Sold out! ${count(good, moved)} gone at ${o.price}.` : `Sold ${count(good, moved)} at ${o.price}!` }, 3200);
        setNote({ tone: "good", text: `Your stall just sold ${count(good, moved)} for ${fmt(net)} coppers.${out ? " That is the lot." : ` ${now!.remaining} still out.`}` });
      } else {
        sfx.play("success"); haptic("success");
        if (el && pack.current) fx.fly({ src: `/assets/goods/${good}.png`, from: el, to: pack.current, n: Math.min(4, moved) });
        if (el) fx.burst({ at: el, kind: "spark", n: 10, dist: 60 });
        speak({ face: me, from: "me", text: `Got ${count(good, moved)} at ${o.price}!` }, 3200);
        setNote({ tone: "good", text: `Your sign just bought ${count(good, moved)} at ${o.price} each.${out ? "" : ` Still waiting for ${now!.remaining}.`}` });
      }
      if (key && !out) flag(key, "cheer", 1800);
      game().refresh(); onChanged();
      return;
    }

    // 2. somebody new stepped in front of a stall or sign of mine
    for (const o of ready.my_orders) {
      const before = was.my_orders.find((x) => x.id === o.id);
      if (!before || before.price !== o.price) continue;
      const sell = o.side === "sell";
      const ahead = (l: Lane) => (sell ? l.stalls : l.buyers).filter((r) => !r.owner.mine && (sell ? r.price < o.price : r.price > o.price));
      const a = ahead(was), b = ahead(ready);
      const rival = b.find((r) => !a.some((x) => rowKey(o.side, x) === rowKey(o.side, r)));
      if (!rival || b.length <= a.length) continue;
      const row = myRow(ready, o);
      sfx.play("sad"); haptic("error");
      if (row) flag(rowKey(o.side, row), sell ? "undercut" : "outbid", 6000);
      const who = nick(rival.owner.name);
      speak({ face: rival.owner, from: o.side, text: sell ? `${rival.price} each! Cheaper than yours.` : `I'll pay ${rival.price}. More than you!` }, 4200);
      const to = sell ? Math.max(span.lo, rival.price - 1) : Math.min(span.hi, rival.price + 1);
      setNote({
        tone: "bad",
        text: sell ? `${who} undercut your stall: ${rival.price} against your ${o.price}.` : `${who} outbid your sign: ${rival.price} against your ${o.price}.`,
        act: { label: sell ? `Drop to ${to}` : `Offer ${to}`, run: () => { sfx.play("tap"); setEditing({ order: o, price0: to }); } },
      });
      return;
    }

    // 3. other people's piles shrinking
    const now = new Map<string, number>();
    for (const r of ready.stalls) now.set(rowKey("sell", r), r.qty);
    for (const r of ready.buyers) now.set(rowKey("buy", r), r.qty);
    let shown = 0;
    const check = (sideOf: Side, rows: LaneRow[]) => {
      for (const r of rows) {
        const k = rowKey(sideOf, r), q = now.get(k);
        const el = els.current.get(k);
        if (q != null && q < r.qty && el && shown < 2 && !r.owner.mine) {
          shown += 1;
          fx.floatText({ at: el, text: sideOf === "sell" ? `sold ${r.qty - q}` : `got ${r.qty - q}`, tone: "note" });
        }
      }
    };
    check("sell", was.stalls.slice(0, 5));
    check("buy", was.buyers.slice(0, 5));
    // the stall at the front of the line sold out while I watched: let it land
    const front = was.stalls.find((r) => !r.owner.mine);
    if (front && !now.has(rowKey("sell", front)) && ready.recent.some((p) => p.secs_ago < 45 && p.price === front.price)) { sfx.play("plop"); haptic("tick"); }
  }, [ready, busy]);   // eslint-disable-line react-hooks/exhaustive-deps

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
  const dropStand = () => { if (stand) { setStand(null); onStandSpent?.(); } };
  const pickSide = (s: Side) => {
    if (s === side) return;
    if (stand && s !== (side0 ?? side)) dropStand();
    sfx.play("tap"); haptic("tap");
    setSide(s); setTouched(false); setQty(ready ? firstQty(ready, s, keepOf(ready.held)) : 1); clearNote();
  };
  const pickQty = (n: number) => { setQty(clamp(n, 1, maxQty)); clearNote(); };
  const movePrice = (p: number) => { setPrice(clamp(p, span.lo, span.hi)); setTouched(true); clearNote(); };
  const nudge = (d: number) => {
    if (price == null) return;
    const next = clamp(price + d, span.lo, span.hi);
    if (next === price) { sfx.play("deny"); return; }
    sfx.play("tick"); haptic("tick");
    movePrice(next);
  };
  const snapBest = () => { sfx.play("pop"); haptic("tap"); setTouched(false); clearNote(); };
  /** The quantity pill: tap it to jump between one, a handful and the lot. */
  const cycleQty = () => {
    const stops = (side === "sell" ? [1, 5, ready ? fairQty(ready) : 5, maxQty] : [1, 5, 10]).sort((a, b) => a - b).filter((n, i, a) => n <= maxQty && a.indexOf(n) === i);
    const next = stops.find((n) => n > qty) ?? stops[0];
    sfx.play("tick"); haptic("tick");
    pickQty(next);
  };

  /** Pointing at someone: "sell to them" (a buyer) or "buy from here" (a stall).
      The price jumps to theirs and the quantity to what they and everyone
      keener (or cheaper) will take, within what the pack or purse allows. */
  const pick = (row: LaneRow, rowSide: Side) => {
    if (!ready || busy) return;
    const key = rowKey(rowSide, row);
    const nth = (tapped?.n ?? 0) + 1;
    setTapped({ key, n: nth });
    hintShown(true);
    if (row.owner.mine) {
      const o = ready.my_orders.find((x) => x.side === rowSide && x.price === row.price);
      if (o) { sfx.play("tap"); haptic("tap"); setEditing({ order: o }); }
      return;
    }
    const mySide: Side = rowSide === "buy" ? "sell" : "buy";
    const upto = counterparts(ready, mySide).filter((r) => (mySide === "sell" ? r.price >= row.price : r.price <= row.price));
    const total = upto.reduce((n, r) => n + r.qty, 0);
    let q: number;
    if (mySide === "sell") q = clamp(total, 1, Math.max(1, ready.held));
    else {
      let can = 0, cost = 0;
      outer: for (const r of upto) for (let i = 0; i < r.qty; i++) { if (cost + r.price > coins) break outer; cost += r.price; can += 1; }
      q = clamp(Math.min(total, can), 1, 40);
    }
    const p = clamp(row.price, span.lo, span.hi);
    setSide(mySide); setQty(q); setPrice(p); setTouched(true); setNote(null);
    sfx.play("pop"); haptic("tap");
    const would = makePlan(ready, mySide, q, p, coins, secs);
    if (would.block && /yourself/.test(would.block)) {
      // nobody deals with themselves: my own stall (or sign) stands between me and this person
      speak({ face: me, from: "me", text: mySide === "buy" ? "That would be buying from my own stall. Pack it up first." : "That would be selling to my own sign. Take it down first." }, 3400);
      return;
    }
    const inDeal = !would.block && would.fills.some((f) => rowKey(rowSide, f.row) === key);
    speak({ face: row.owner, from: rowSide, text: pointLine(row, rowSide, ready, inDeal, ready.held, nth) });
  };
  /** My own tag is being dragged: say where that price would stand; on release, confirm it in the sheet. */
  const retag = (row: LaneRow, rowSide: Side, to: number, done: boolean) => {
    if (!ready) return;
    const o = ready.my_orders.find((x) => x.side === rowSide && x.price === row.price);
    if (!o) return;
    const p = clamp(to, span.lo, span.hi);
    if (done) { sfx.play("pop"); haptic("press"); setEditing({ order: o, price0: p }); return; }
    const bare = withoutOrder(ready, o);
    const would = makePlan(bare, rowSide, o.remaining, p, coins + (rowSide === "sell" ? 0 : o.price * o.remaining), secs);
    const text = would.filled > 0 ? `${p}: ${would.filled} would ${rowSide === "sell" ? "sell" : "arrive"} at once.`
      : would.rest ? `${p}: ${would.rest.ahead === 0 ? "front of the line" : `${ord(would.rest.pos)} in line`}. ${chanceWord(would.rest.chance).word}.` : `${p}`;
    speak({ face: me, from: "me", text }, 2200);
  };

  const refuse = (text: string) => {
    sfx.play("deny"); haptic("error");
    setNote({ tone: "bad", text });
    const el = cta.current;
    if (el && !reducedMotion()) { el.classList.remove("is-shake"); void el.offsetWidth; el.classList.add("is-shake"); }
  };

  /** Play the server's answer: each named counterparty steps up in turn, goods
      cross one way, coins the other, and they say a word of thanks. */
  const perform = async (res: OrderResult, p: { side: Side; qty: number; price: number }, laneNow: Lane, pre?: { key: string; at: number } | null) => {
    const sell = p.side === "sell";
    const noun = (n: number) => count(good, n);
    if (res.status === "suppressed") { setDealKeys(new Set()); refuse(suppressedLine(laneNow, p.side, p.price)); return; }
    const fills = res.fills ?? [];
    const gross = fills.reduce((n, f) => n + f.price * f.qty, 0);
    const proceeds = sell ? Math.max(0, res.coins_delta) : 0;
    let paid = 0;
    const rows = sell ? laneNow.buyers : laneNow.stalls;
    const other: Side = sell ? "buy" : "sell";
    const icon = `/assets/goods/${good}.png`;
    const quick = fills.length > 3;
    const beat = (ms: number) => sleep(reducedMotion() ? 0 : ms);
    for (let i = 0; i < fills.length; i++) {
      const f = fills[i];
      const row = rows.find((r) => r.price === f.price && r.owner.name === f.with.name) ?? rows.find((r) => r.price === f.price);
      const key = row ? rowKey(other, row) : "";
      const el: HTMLElement | null = (key && els.current.get(key)) || stageWrap.current;
      // the first of them stepped up (and the goods set off) the moment the button went down
      const early = i === 0 && !!pre && !!key && pre.key === key;
      if (i === 0 && pre && !early) setDealKeys(new Set());
      if (key) setDealKeys((s) => new Set(s).add(key));
      if (!early) await beat(quick ? 90 : 200);                       // they step up
      if (sell) {
        const share = i === fills.length - 1 ? proceeds - paid : Math.round((f.price * f.qty * proceeds) / Math.max(1, gross));
        paid += share;
        if (early) await beat(Math.max(0, 300 - (performance.now() - pre!.at)));
        else {
          if (el && pack.current) fx.fly({ src: icon, from: pack.current, to: el, n: Math.min(4, f.qty) });
          sfx.play("whoosh");
          await beat(quick ? 200 : 340);                              // goods cross
        }
        if (el && share > 0) fx.coins({ from: el, amount: share });   // coins arc home
        sfx.play("ching"); haptic("coin");
      } else {
        if (el) {
          fx.floatText({ at: el, text: `-${fmt(f.price * f.qty)}`, tone: "loss", coin: true });
          if (pack.current) fx.fly({ src: icon, from: el, to: pack.current, n: Math.min(4, f.qty) });
        }
        sfx.play("pop"); haptic("coin");
        await beat(quick ? 200 : 340);
      }
      if (!quick || i === 0 || i === fills.length - 1) {
        speak({ face: row?.owner ?? { name: f.with.name, kind: f.with.kind, portrait: f.with.portrait }, from: other, text: quip(f.with, p.side, f.price, laneNow.going, good) }, 2400);
      }
      if (i < fills.length - 1) await beat(quick ? 120 : 420);
    }
    if (!fills.length) setDealKeys(new Set());
    const got = res.filled_qty ?? 0;
    const rest = p.qty - got;
    let text: string;
    // a clean deal is stamped on the button itself, right under the thumb; anything with a tail gets a note
    const clean = got > 0 && rest === 0;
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
      const ghost = els.current.get(`ghost:${p.side}`) ?? stageWrap.current;
      if (ghost) fx.burst({ at: ghost, kind: "spark", n: 12, dist: 60 });
    } else {
      text = "Nobody was there at that price any more. The lane moved while you were choosing, so have another look.";
      sfx.play("sad");
    }
    if (clean) {
      setReceipt({
        tone: sell ? "gold" : "terra", main: noun(got), amt: sell ? proceeds : -gross,
        sub: sell ? (fills.length > 1 ? `${fills.length} buyers served. Coppers in your purse.` : "Coppers in your purse.") : "Safe in your pack.",
      });
      setSaid(text);
      window.setTimeout(() => sfx.play("stamp"), reducedMotion() ? 0 : 120);
      haptic("success");
    } else {
      setNote({ tone: got > 0 || res.status === "open" ? "good" : "info", text });
    }
    // the other half of a trip to Shop Row: name what just happened, once
    const trip = sell && got > 0 && fills.length ? takeTrip(game().wid, good, state?.world.day ?? 0, fills[0].price) : null;
    if (trip) {
      const each = fills[0].price - trip.price;
      window.setTimeout(() => {
        sfx.play("chime");
        setNote({ tone: "good", text: `Bought on the Row at ${trip.price}, sold here at ${fills[0].price}: ${each} a ${unit(good, 1)} for walking across town. Traders call that arbitrage, and each one pulls the two prices a little closer.` });
      }, clean ? 1300 : 3000);
    }
    if (sell && got > 0) {
      window.dispatchEvent(new CustomEvent("agora:sold", { detail: { good, qty: got, coins: res.coins_delta } }));
    }
    const [fresh] = await Promise.all([reload(), game().refresh(), sleep(clean ? 1150 : reducedMotion() ? 0 : 700)]);
    setTouched(false);
    if (got > 0 || res.status === "open") {
      // the next pile is the one just dealt (never a jump to the whole pack), within what is left
      const l = fresh ?? laneNow;
      const keep = p.side === "sell" ? keepOf(l.held) : 0;
      const cap = p.side === "sell" ? Math.max(1, l.held - keep) : 40;
      setQty(clamp(p.qty, 1, cap));
      if (keep > 0 && l.held > cap && !keepTold.current) {
        keepTold.current = true;
        window.setTimeout(() => setNote({
          tone: "info", text: `Keep some ${l.name.toLowerCase()} for your shop: walk-ins pay more than the Market.`,
          act: { label: `Sell all ${l.held}`, run: () => { sfx.play("tick"); setQty(l.held); setNote(null); } },
        }), clean ? 250 : 2600);
      }
    }
    onChanged();
    dropStand();
    setDealKeys(new Set());
    setReceipt(null);
  };

  const commit = async () => {
    if (!ready || !plan || busy) return;
    if (side === "sell" && gated) { refuse(friendly("licence", ready)); return; }
    if (plan.block && side === "sell" && ready.held === 0) { game().go("workshop"); return; }
    if (plan.block) { refuse(plan.block); return; }
    sfx.play("press"); haptic("press");
    setBusy(true); setNote(null); setHold(ready);
    // Answer the thumb at once: whoever is first in the deal steps forward and
    // the goods set off across the cobbles. The coins wait for the town's word.
    let pre: { key: string; at: number } | null = null;
    const lead = plan.filled > 0 ? plan.fills[0] : null;
    if (lead) {
      const key = rowKey(side === "sell" ? "buy" : "sell", lead.row);
      const el = els.current.get(key);
      if (el) {
        setDealKeys(new Set([key]));
        if (side === "sell" && pack.current) { fx.fly({ src: `/assets/goods/${good}.png`, from: pack.current, to: el, n: Math.min(4, lead.qty) }); sfx.play("whoosh"); }
        else if (side === "buy" && cta.current) { fx.fly({ src: COIN_SRC, from: cta.current, to: el, n: Math.min(3, lead.qty) }); sfx.play("whoosh"); }
        pre = { key, at: performance.now() };
      }
    }
    try {
      // the button quotes the walked cost; when the purse covers that but not qty x the top price,
      // buy stall by stall so the town sets aside exactly what each step costs
      const steps = buySteps(plan, coins);
      if (!steps) {
        const res = await src.order({ good_id: good, side, qty, price: plan.price, ttl_days: 2 });
        await perform(res, { side, qty, price: plan.price }, ready, pre);
      } else {
        let res: OrderResult = { order_id: null, status: "unfilled", fills: [], filled_qty: 0, coins_delta: 0 };
        let asked = 0, at = plan.price, tail: string | null = null;
        for (let i = 0; i < steps.length; i++) {
          const s = steps[i];
          let r: OrderResult;
          try { r = await src.order({ good_id: good, side, qty: s.qty, price: s.price, ttl_days: 2 }); }
          catch (e: any) { if (i === 0) throw e; tail = friendly(e?.message ?? "", ready); break; }
          asked += s.qty; at = s.price;
          res = {
            order_id: r.order_id ?? res.order_id,
            status: r.status === "open" ? "open" : r.status === "suppressed" && !res.filled_qty ? "suppressed" : res.filled_qty + (r.filled_qty ?? 0) > 0 ? "filled" : r.status,
            fills: res.fills.concat(r.fills ?? []),
            filled_qty: res.filled_qty + (r.filled_qty ?? 0),
            coins_delta: res.coins_delta + (r.coins_delta ?? 0),
          };
          // the lane moved under us (a stall sold out, a sign went up): stop here and say what happened
          if (r.status !== "filled" || (r.filled_qty ?? 0) < s.qty) break;
        }
        await perform(res, { side, qty: asked, price: at }, ready, pre);
        if (tail) setNote({ tone: "info", text: tail });
      }
    } catch (e: any) {
      setDealKeys(new Set()); setReceipt(null);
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
      skipDiff.current = true;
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
  // while the deal is being performed the button keeps saying what was agreed
  const cNow = plan ? ctaOf(plan, ready, !!gated) : null;
  if (!busy) agreed.current = cNow;
  const c = busy ? agreed.current ?? cNow : cNow;
  const last = deals.find((d) => d.good === good);
  const open = desk || fine;
  // a tag the price defies today reads "Drought, yet falling", and a strip below asks why
  // ...unless a Crown cap or floor made the move: then the lane names the decree and the gap it holds open
  const decree = stand ? null : decreeHold(ready);
  // buyers queued at a Crown cap with nothing for sale there: the shortage, shown on the day
  const queue = stand ? null : capQueue(ready);
  const moveDir = freeDir(ready.tags, loudDir(ready.going, ready.last_close));
  const against = decree ? null : contraryTag(ready.tags, moveDir);
  const showAgainst = !!against && !!moveDir && !stand && ready.last_close != null;
  // the strip carries the defied tag, so the title row does not repeat it
  const tags = ready.tags.filter((t) => TAGS[t] && !(showAgainst && t === against)).map((t) => chipOf(t, moveDir)).sort((a, b) => Number(b.contrary) - Number(a.contrary)).slice(0, desk ? 2 : 1);
  const gap = rowGap(ready, rowShops, myTag, coins);

  const ticker = (
    <>
      <b><i />Just now</b>
      {last
        ? <span key={last.id} className={cx(last.fresh && "is-fresh")}><b>{last.qty}</b> at <Coin size={14} /><b>{last.price}</b><small>{ago((Date.now() - last.at) / 1000)}</small></span>
        : <span>No deals yet today.</span>}
    </>
  );

  const shown = receipt ?? c;
  const float = (
    <div className="a2-lane__float">
      <AnimatePresence initial={false}>
        {note && (
          <motion.div key={`n${note.text}`} className={cx("a2-mdk__note", `is-${note.tone}`)} role="status"
                      onClick={note.act ? undefined : () => setNote(null)}
                      initial={{ opacity: 0, y: 10, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6, transition: { duration: 0.12 } }}
                      transition={reducedMotion() ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 28 }}>
            <span>{note.text}</span>
            {note.act && <button type="button" className="a2-mdk__act" onClick={note.act.run}>{note.act.label}</button>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
  const dock = (
    <div className="a2-lane__dock">
      {float}
      <div className={cx("a2-mdk", sell ? "is-sell" : "is-buy")}>
        <div className="a2-mdk__row">
          <div className="a2-mdk__seg" role="tablist" aria-label="Selling or buying">
            <span className="a2-mdk__thumb" />
            <button type="button" role="tab" aria-selected={sell} className={cx("a2-mdk__side", sell && "is-on")} data-arrival="sell-side" onClick={() => pickSide("sell")}>Sell</button>
            <button type="button" role="tab" aria-selected={!sell} className={cx("a2-mdk__side", !sell && "is-on")} onClick={() => pickSide("buy")}>Buy</button>
          </div>
          <div className="a2-mdk__qty">
            <button type="button" className="a2-mdk__qb" aria-label="One fewer" disabled={qty <= 1}
                    onClick={() => { sfx.play("tick"); haptic("tick"); pickQty(qty - 1); }}><Icon.minus /></button>
            <button type="button" className="a2-mdk__qv" ref={pack} onClick={cycleQty}
                    aria-label={`${count(good, qty)}${sell ? ` of the ${ready.held} in your pack` : ""}. Tap to jump to another amount.`}>
              <img src={`/assets/goods/${good}.png`} alt="" draggable={false} />
              <span><b key={qty}>×{qty}</b><small>{sell ? `of ${ready.held}` : ready.held > 0 ? `have ${ready.held}` : "to buy"}</small></span>
            </button>
            <button type="button" className="a2-mdk__qb" aria-label="One more" disabled={qty >= maxQty}
                    onClick={() => { sfx.play("tick"); haptic("tick"); pickQty(qty + 1); }}><Icon.plus /></button>
          </div>
          <button type="button" className={cx("a2-mdk__price", open && "is-on")} aria-expanded={open} disabled={desk}
                  aria-label={`${price ?? ready.going} coppers each. ${open ? "Hide" : "Show"} the price ruler.`}
                  onClick={() => { sfx.play("tap"); haptic("tap"); setFine((v) => !v); }}>
            <span><b><Coin size={17} />{price ?? ready.going}</b><small>{sell ? "each" : "at most"}</small></span>
            <Icon.chevron />
          </button>
        </div>

        {/* the ruler slides out ABOVE the row on a phone (CSS order), so nothing under the thumb moves */}
        <AnimatePresence initial={false}>
          {open && (
            <motion.div key="fine" className="a2-mdk__fine" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }} transition={{ duration: reducedMotion() ? 0 : 0.22 }}>
              <div className="a2-mdk__tape">
                <button type="button" className="a2-mdk__nb" aria-label="One copper less" onClick={() => nudge(-1)}><Icon.minus /></button>
                <Ruler value={price ?? ready.going} onChange={(p) => movePrice(p)} lo={span.lo} hi={span.hi} px={span.px} label={span.label}
                       zone={zone} marks={marks}
                       wallLo={ready.rules.floor != null ? `floor ${ready.rules.floor}` : null}
                       wallHi={ready.rules.ceiling != null ? `cap ${ready.rules.ceiling}` : null}
                       ariaLabel={sell ? `Price for each ${unit(good, 1)}` : `The most you will pay for each ${unit(good, 1)}`} />
                <button type="button" className="a2-mdk__nb" aria-label="One copper more" onClick={() => nudge(1)}><Icon.plus /></button>
              </div>
              <div className="a2-mdk__ends">
                {sell
                  ? <><button type="button" className="a2-mdk__end" onClick={snapBest} disabled={!touched}>‹ sell at once</button><span>hold out for more ›</span></>
                  : <><span>‹ pay less, wait</span><button type="button" className="a2-mdk__end" onClick={snapBest} disabled={!touched}>buy at once ›</button></>}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {desk && plan && plan.fills.length > 0 && !plan.block && !(gated && sell) && (
          <div className="a2-mdk__slip">
            {plan.fills.slice(0, 4).map((f, i) => (
              <div key={rowKey(sell ? "buy" : "sell", f.row) + i} className="a2-mdk__line">
                <span className="a2-mdk__lineface"><FaceChip face={f.row.owner} /></span>
                <span>{shortName(f.row.owner.name)}</span>
                <i>{f.qty} at</i><b><Coin size={15} />{f.row.price}</b>
              </div>
            ))}
            {plan.fills.length > 4 && <div className="a2-mdk__line is-more">and {plan.fills.length - 4} more, {sell ? "down" : "up"} to {plan.fills[plan.fills.length - 1].row.price}</div>}
            {sell && ready.rules.tax > 0 && <div className="a2-mdk__line is-more">less {ready.rules.tax * plan.filled} Crown tax</div>}
            {sell && ready.rules.subsidy > 0 && <div className="a2-mdk__line is-more">plus {ready.rules.subsidy * plan.filled} from the Crown</div>}
          </div>
        )}

        {shown && (
          <button type="button" ref={cta} className={cx("a2-cta", `a2-cta--${shown.tone}`, busy && "is-busy", receipt && "is-receipt")} onClick={commit} aria-busy={busy || undefined}
                  data-arrival={sell && plan && plan.filled > 0 && !plan.block && !gated ? "sell-now" : undefined}
                  onAnimationEnd={(e) => e.currentTarget.classList.remove("is-shake")}>
            <span className="a2-cta__main">
              <span>{receipt && <i className="a2-cta__stamp" aria-hidden="true">{sell ? "Sold" : "Bought"}</i>}{shown.main}</span>
              {shown.amt != null && <span className="a2-cta__amt" key={`${receipt ? "r" : "a"}${shown.amt}`}><Coin size={20} />{shown.amt >= 0 ? "+" : "-"}{fmt(Math.abs(shown.amt))}</span>}
              {shown.amt == null && shown.odds && !busy && <span className={cx("a2-cta__odds", `is-${shown.odds.tone}`)} key={shown.odds.word}>{shown.odds.word}</span>}
            </span>
            <span className="a2-cta__sub">{busy && !receipt ? "Shaking on it" : shown.sub}</span>
            {shown.odds && !busy && <i className="a2-cta__bar" aria-hidden="true"><i style={{ width: `${Math.round(shown.odds.chance * 100)}%` }} /></i>}
          </button>
        )}
        <span className="a2-sr" role="status">{said}</span>
      </div>
    </div>
  );

  return (
    <div className={cx("a2-lane", view === "curves" && "is-curves")} data-good={good}>
      <div className="a2-lane__scroll" ref={scroller}>
        <div className="a2-lane__first">
          <header className="a2-lane__head">
            <IconBtn label="Back to the Market Board" icon={<Icon.back />} onClick={onBack} />
            <GoodIcon good={good} size={40} />
            <div className="a2-lane__title">
              <h1>{ready.name}</h1>
              <p>
                <span className={cx("a2-lane__chg", `is-${change.dir}`)}><Arrow dir={change.dir} />{change.text}{change.dir !== "flat" && <small>today</small>}</span>
                {tags.map((t) => <Tag key={t.label} tone={t.tone} className={cx(t.contrary && "a2-mk-against")}>{t.label}</Tag>)}
                {tags.length === 0 && ready.today.volume > 0 && <span>· {ready.today.volume} dealt</span>}
              </p>
            </div>
            <button type="button" className={cx("a2-lane__curves", view === "curves" && "is-on")} aria-pressed={view === "curves"}
                    onClick={() => { sfx.play("page"); haptic("tap"); setView(view === "lane" ? "curves" : "lane"); }}>
              {view === "lane"
                ? <><svg viewBox="0 0 20 16" aria-hidden="true"><path d="M2 3c5 0 11 4 16 10" fill="none" stroke="var(--forest)" strokeWidth="2.2" strokeLinecap="round" /><path d="M2 13C7 13 13 8 18 3" fill="none" stroke="var(--terra)" strokeWidth="2.2" strokeLinecap="round" /></svg>Curves</>
                : <><Icon.back />The lane</>}
            </button>
          </header>

          <Decrees lane={ready}>
            {queue ? <ShortageStrip lane={ready} q={queue} hold={decree} /> : decree && <HeldStrip lane={ready} hold={decree} />}
            {showAgainst && <AgainstStrip lane={ready} tag={against!} dir={moveDir!} tagged={tagged} />}
          </Decrees>
          {stand && !gated && (
            <StandHint lane={ready} side={side} price={price} stand={stand}
                       onReset={() => { setPrice(clamp(stand.price, span.lo, span.hi)); setTouched(true); clearNote(); }}
                       onClose={dropStand} />
          )}
          {!stand && <CartChip className="a2-cartchip--lane" />}
          {!stand && gap && <RowGapStrip lane={ready} gap={gap} />}

          <div className="a2-lane__stagewrap" ref={stageWrap}>
            <Stage lane={ready} plan={gated && sell ? null : plan} view={view} me={me} deals={dealKeys} say={say} tapped={tapped} flags={flags}
                   quiet={busy} ticker={ticker} els={els} onPick={pick} onRetag={retag} />
          </div>

          {desk && <div className="a2-lane__side">{dock}<PriceChart lane={ready} /></div>}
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
                    <Btn size="sm" onClick={() => setEditing({ order: o })}>Change</Btn>
                  </div>
                );
              })}
            </Paper>
          )}
          {!desk && <PriceChart lane={ready} />}
        </div>
      </div>

      {!desk && dock}

      <OrderSheet order={editing?.order ?? null} price0={editing?.price0 ?? null} lane={ready} coins={coins} secs={secs} busy={busy}
                  onClose={() => setEditing(null)} onMove={moveOrder} onPack={packUp} />
    </div>
  );
}
