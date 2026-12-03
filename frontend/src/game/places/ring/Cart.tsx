/* One cart on the clock, from the bell to the reveal.

   The clock is the server's. This screen polls POST /ring/carts/{id}/tick a
   beat after each step is due, and the big number and the button only ever
   show the last price a response confirmed. Between polls the pointer creeps
   toward the next mark and waits just short of it, so the dial breathes
   without ever showing a price the server has not said. A tap sends the price
   on the screen; the server deals at its own, which is never worse. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Btn, Coin, GoodIcon, cx } from "../../../ui";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { game, useGame } from "../../store";
import { say } from "../guild/source";
import { dealCart, readCart, tickCart } from "./data";
import { Dial, DialDot, DialHandle, DialMark } from "./Dial";
import { Face, Stars } from "./parts";
import type { Cart, Rival, Taker, Who } from "./types";
import { ErrandCollect } from "../guild/Collect";
import { aUnit, cap, cartTitle, count, first, hostLine, lower, nick, poss, refOf, rushShare, useOf, verdictWords, versusLine } from "./words";
import "./cart.css";

/** How far toward the next mark the pointer may creep before the server confirms the step. */
const CREEP = 0.8;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

type Flash = { id: number; text: string; tone: "ev" | "mine" | "good" | "warn" };
type Ghost = { key: string; who: Who; price: number; until: number };
type Slot = { who: Who; mine: boolean; price: number } | null;
/** How many a tap takes: the whole lot you can reach, about half of it, or one. */
type Lot = "all" | "half" | "one";
const lotQty = (lot: Lot, room: number) => (room <= 0 ? 0 : lot === "all" ? room : lot === "half" ? Math.max(1, Math.ceil(room / 2)) : 1);
/** Past this many units the tray is a pile with a count, not a row of slots. */
const PILE = 16;

const slotsOf = (c: Cart): Slot[] => {
  const out: Slot[] = [];
  for (const t of c.takers) for (let i = 0; i < t.qty && out.length < c.units; i++) out.push({ who: t.who, mine: t.mine, price: t.price });
  while (out.length < c.units) out.push(null);
  return out;
};
const taken = (c: Cart) => c.takers.reduce((n, t) => n + t.qty, 0);

export function CartStage({ initial, bellsLeft, onOver, onNext, onLeavePrice, onLost }: {
  initial: Cart;
  /** bells left today once this cart is over (null while the front page is re-reading) */
  bellsLeft: number | null;
  /** the cart has settled: the front page should re-read itself */
  onOver: (c: Cart) => void;
  /** the player is finished with the reveal */
  onNext: () => void;
  onLeavePrice: (good: string, kind: Cart["kind"]) => void;
  /** the server no longer knows this cart */
  onLost: () => void;
}) {
  const [cart, setCart] = useState(initial);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [said, setSaid] = useState<Record<string, { text: string; id: number }>>({});
  const [lost, setLost] = useState(false);
  const [queued, setQueued] = useState(0);
  // A cart is a lot now, not a single: one tap takes everything you can reach unless you choose less.
  const [lot, setLot] = useState<Lot>(initial.units > 1 ? "all" : "one");
  const lotRef = useRef<Lot>(lot);
  lotRef.current = lot;
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  const still = reducedMotion();

  const ref = useRef(initial);
  const seen = useRef(initial.takers.length);
  const dial = useRef<DialHandle>(null);
  const stage = useRef<HTMLDivElement>(null);
  const act = useRef<HTMLButtonElement>(null);
  const hostEl = useRef<HTMLSpanElement>(null);
  const priceEl = useRef<HTMLDivElement>(null);
  const slotEls = useRef<(HTMLSpanElement | null)[]>([]);
  const rivalEls = useRef(new Map<string, HTMLElement>());
  const timer = useRef<number | null>(null);
  const polling = useRef(false);
  const fails = useRef(0);
  const alive = useRef(true);
  const want = useRef(0);
  const dealing = useRef(false);
  /* A mouse acts on the press (every millisecond counts); a finger acts on the lift, so a scroll that starts on the button never buys. */
  const byMouse = useRef(false);
  const flashT = useRef<number | null>(null);
  const flashN = useRef(0);
  const shown = useRef(0);
  const beat = useRef({ next: 0 });
  const cbs = useRef({ onOver, onLost });
  cbs.current = { onOver, onLost };

  const buy = cart.kind === "buy";
  const done = cart.status === "done";

  const pop = useCallback((text: string, tone: Flash["tone"], ms = 1500) => {
    const id = ++flashN.current;
    setFlash({ id, text, tone });
    if (flashT.current) window.clearTimeout(flashT.current);
    flashT.current = window.setTimeout(() => setFlash((f) => (f?.id === id ? null : f)), ms);
  }, []);

  /* ───────── what a new view means: steps, takers, last call, the end ───────── */
  const apply = useCallback((v: Cart) => {
    const prev = ref.current;
    if (v.id !== prev.id || prev.status === "done") return;
    if (v.status !== "done" && v.clock.elapsedMs < prev.clock.elapsedMs) return;   // an older answer overtaken by a newer one
    const good = `/assets/goods/${v.good}.png`;
    const isBuy = v.kind === "buy";

    // every unit that changed hands since the last view, in order
    let slot = taken(prev);
    const fresh = v.takers.slice(seen.current);
    seen.current = v.takers.length;
    fresh.forEach((t: Taker, i) => {
      const el = slotEls.current[slot] ?? null;
      slot += t.qty;
      const lastOne = v.left === 0 && i === fresh.length - 1;
      if (t.mine) {
        sfx.play("ching"); haptic("success");
        pop(isBuy ? `Yours at ${t.price}!` : `Sold at ${t.price}!`, "mine", 1700);
        fx.burst({ at: el ?? act.current, kind: "spark", n: 12, dist: 60 });
        if (isBuy) {
          fx.fly({ src: good, from: hostEl.current, to: el ?? act.current, n: Math.min(3, t.qty), size: 30, arc: 60 });
          fx.floatText({ at: "purse", text: `−${(t.price * t.qty).toLocaleString()}`, tone: "loss", coin: true, dy: 46 });
        } else {
          fx.fly({ src: good, from: act.current, to: el ?? hostEl.current, n: Math.min(3, t.qty), size: 30, arc: 60 });
          fx.coins({ from: el ?? hostEl.current, amount: t.price * t.qty });
        }
      } else {
        const who = first(t.who.name);
        sfx.play(lastOne ? "thud" : "pop", { n: -5 }); haptic(lastOne ? "heavy" : "press");
        pop(isBuy ? `${who} grabbed ${t.qty > 1 ? t.qty : "one"} at ${t.price}!` : `${who} sold ${t.qty > 1 ? t.qty : "one"} at ${t.price}!`, "ev", 1900);
        const tok = rivalEls.current.get(t.who.name) ?? null;
        if (tok) { tok.classList.remove("is-leap"); void tok.offsetWidth; tok.classList.add("is-leap"); }
        fx.fly(isBuy ? { src: good, from: el ?? hostEl.current, to: tok ?? hostEl.current, n: 1, size: 28, arc: 50 }
                     : { src: good, from: tok ?? hostEl.current, to: el ?? hostEl.current, n: 1, size: 28, arc: 50 });
        fx.ring({ at: el ?? tok, color: "#E08A6A" });
        // if the server no longer lists them, keep their face on the bench for a beat with what they did
        if (!v.rivals.some((r) => r.who.name === t.who.name)) {
          const key = `${t.who.name}:${t.step}:${i}`;
          setGhosts((g) => [...g.filter((x) => x.who.name !== t.who.name), { key, who: t.who, price: t.price, until: performance.now() + 2600 }]);
          window.setTimeout(() => { if (alive.current) setGhosts((g) => g.filter((x) => x.key !== key)); }, 2700);
        } else {
          setSaid((s) => ({ ...s, [t.who.name]: { text: `at ${t.price}!`, id: Date.now() } }));
        }
      }
    });

    if (v.status === "open" && v.price != null && prev.price != null && v.price !== prev.price) {
      const t = clamp((v.price - v.clock.open) / (v.clock.end - v.clock.open || 1), 0, 1);
      sfx.play("tick", { n: Math.round(t * 10) }); haptic("tick");
      const pb = prev.market?.best ?? v.market?.best ?? null, nb = v.market?.best ?? null;
      if (nb != null && pb != null && (isBuy ? prev.price >= pb && v.price < nb : prev.price <= pb && v.price > nb) && !fresh.length) {
        sfx.play("chime"); pop(isBuy ? "Under the cheapest stall now" : "Over the best Market buyer now", "good", 1600);
      }
    }
    if (v.status === "open" && v.phase === "last" && prev.phase !== "last") {
      sfx.play("bell"); haptic("heavy"); fx.shake(stage.current);
    } else if (v.status === "open" && v.hostTell === "near_limit" && prev.hostTell !== "near_limit") {
      sfx.play("tap", { n: -6 }); haptic("press");
    }

    ref.current = v;
    setCart(v);
    setLost(false);

    if (v.status === "done") {
      want.current = 0; setQueued(0);
      const stars = v.reveal?.stars ?? 0;
      if (v.mine.qty > 0) {
        window.setTimeout(() => sfx.play(stars >= 3 ? "fanfare" : "success"), 120);
        for (let i = 0; i < stars; i++) window.setTimeout(() => { if (alive.current) { sfx.play("star"); haptic("tick"); } }, 520 + i * 220);
        if (stars >= 3) window.setTimeout(() => { if (alive.current) fx.burst({ at: priceEl.current, kind: "confetti", n: 26, dist: 150 }); }, 560);
        if ((v.reveal?.renown ?? 0) > 0) window.setTimeout(() => { if (alive.current) fx.floatText({ at: priceEl.current, text: `+${v.reveal!.renown} renown`, tone: "star", dy: -76 }); }, 1250);
      } else {
        sfx.play(v.reveal?.verdict === "snatched" ? "sad" : "thud"); haptic("error");
        if (v.reveal?.verdict === "snatched") fx.shake(stage.current);
      }
      game().refresh();
      game().refreshSignals(true);
      cbs.current.onOver(v);
    }
  }, [pop]);

  /* ───────── the poll ───────── */
  const schedule = useCallback((extra = 0) => {
    if (timer.current) window.clearTimeout(timer.current);
    const c = ref.current;
    if (c.status !== "open" || !alive.current) return;
    const since = performance.now() - c.at;
    let d: number;
    if (c.phase === "run") d = (c.clock.nextStepInMs ?? c.clock.stepMs) + 55 - since;
    else if (c.phase === "last") d = Math.min((c.clock.lastCallLeftMs ?? 500) + 70 - since, 900);
    else d = 260;
    timer.current = window.setTimeout(poll, clamp(d, 110, c.clock.stepMs + 400) + extra);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const poll = useCallback(async () => {
    if (!alive.current || polling.current) return;
    if (ref.current.status !== "open") return;
    polling.current = true;
    try {
      let v: Cart | null;
      try { v = await tickCart(ref.current.id); }
      catch (e) { v = fails.current >= 1 ? await readCart(ref.current.id) : null; if (!v) throw e; }
      fails.current = 0;
      if (alive.current && v) apply(v);
    } catch (e) {
      fails.current++;
      const msg = say(e, "");
      if (/not found/i.test(msg)) { polling.current = false; cbs.current.onLost(); return; }
      if (fails.current >= 3 && alive.current) setLost(true);
    }
    polling.current = false;
    schedule(fails.current ? Math.min(2500, 500 * fails.current) : 0);
  }, [apply, schedule]);

  useEffect(() => {
    alive.current = true;
    schedule();
    const wake = () => { if (document.visibilityState === "visible") poll(); };
    document.addEventListener("visibilitychange", wake);
    return () => {
      alive.current = false;
      if (timer.current) window.clearTimeout(timer.current);
      if (flashT.current) window.clearTimeout(flashT.current);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [schedule, poll]);

  // the bell that brought this cart
  useEffect(() => {
    if (initial.status === "open" && initial.clock.elapsedMs < 1500) fx.ring({ at: hostEl.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ───────── the sweep, the heartbeat and the last-call ring ───────── */
  useEffect(() => {
    let raf = 0, last = performance.now();
    const frame = (now: number) => {
      const c = ref.current, dt = Math.min(64, now - last); last = now;
      const span = c.clock.end - c.clock.open || 1;
      let target: number;
      if (c.status === "open" && c.price != null) {
        const since = now - c.at;
        let pf = c.price;
        if (!still && c.phase === "run" && c.clock.nextStepInMs != null) {
          const frac = clamp(1 - (c.clock.nextStepInMs - since) / c.clock.stepMs, 0, 1);
          pf = c.price + c.clock.dir * c.clock.step * frac * CREEP;
        }
        target = clamp((pf - c.clock.open) / span, 0, 1);
        const el = stage.current;
        if (el) {
          const hot = c.rivals.some((r) => r.tell >= 2), eye = c.rivals.some((r) => r.tell >= 1);
          const heat = c.phase !== "run" ? 1 : clamp(target * 0.55 + (hot ? 0.4 : eye ? 0.18 : 0) + (c.hostTell ? 0.3 : 0), 0, 1);
          el.style.setProperty("--tense", heat.toFixed(2));
          el.style.setProperty("--beat", `${Math.round(900 - 560 * heat)}ms`);
          if (c.phase === "last" && c.clock.lastCallLeftMs != null) el.style.setProperty("--last", clamp((c.clock.lastCallLeftMs - since) / (c.clock.lastCallMs || 1), 0, 1).toFixed(3));
          // the tick quickens as the tension climbs: soft beats between the server's steps
          if (!still && heat > 0.3 && now >= beat.current.next) {
            beat.current.next = now + (c.phase === "run" ? 760 - 560 * heat : 190);
            sfx.play("tick", { n: -14 + Math.round(heat * 6) });
          }
        }
      } else {
        const lp = c.takers.length ? c.takers[c.takers.length - 1].price : null;
        const stop = c.reveal?.limit ?? lp ?? c.clock.open;
        target = clamp((stop - c.clock.open) / span, 0, 1);
      }
      shown.current = still ? target : shown.current + (target - shown.current) * (1 - Math.exp(-dt / 70));
      dial.current?.paint(shown.current);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [still]);

  /* ───────── the grab: one unit a tap; taps made while one is in flight go together ───────── */
  const pump = useCallback(async () => {
    if (dealing.current || want.current <= 0) return;
    const c = ref.current;
    if (c.status !== "open" || c.price == null) { want.current = 0; setQueued(0); return; }
    dealing.current = true;
    const qty = want.current; want.current = 0;
    try {
      const d = await dealCart(c, qty, c.price);
      if (!alive.current) return;
      if (d.cart) apply(d.cart);
      if (d.ok) { game().refresh(); }
      else if (d.reason === "stale_price" && d.price != null) {
        sfx.play("deny"); haptic("error"); fx.shake(act.current);
        pop(`The clock moved on. It is ${d.price} now.`, "warn", 1800);
      } else if (d.reason === "gone" || d.reason === "over") {
        sfx.play("deny"); haptic("error");
      }
      schedule();
    } catch (e) {
      if (alive.current) { sfx.play("deny"); haptic("error"); fx.shake(act.current); game().notify(say(e), true); }
    }
    dealing.current = false;
    setQueued(want.current);
    if (want.current > 0 && alive.current) pump();
  }, [apply, pop, schedule]);

  const tap = useCallback(() => {
    const c = ref.current;
    const room = Math.min(c.left, c.can ? c.can.maxQty : c.left);
    if (c.status !== "open" || c.price == null || c.phase === "settling" || room <= 0) {
      sfx.play("deny"); haptic("error"); fx.shake(act.current);
      return;
    }
    const add = Math.min(lotQty(lotRef.current, room), room - want.current);
    if (add <= 0) return;
    want.current += add; setQueued(want.current);
    sfx.play("press"); haptic("press");
    const b = act.current;
    if (b) { b.classList.remove("is-hit"); void b.offsetWidth; b.classList.add("is-hit"); }
    pump();
  }, [pump]);

  /* ───────── what to draw ───────── */
  const slots = useMemo(() => slotsOf(cart), [cart]);
  const dots: DialDot[] = useMemo(() => {
    const out: DialDot[] = [];
    cart.takers.forEach((t, i) => { for (let q = 0; q < t.qty; q++) out.push({ id: `${i}:${q}`, price: t.price, tone: t.mine ? "me" : "rival" }); });
    if (done && cart.reveal?.nextRival) out.push({ id: "next", price: cart.reveal.nextRival.price, tone: "ghost" });
    return out;
  }, [cart, done]);
  const marketBest = cart.market?.best ?? null;
  // One reference price, named the same on the header, the dial and the result (refOf).
  const refP = refOf(cart, done);
  const flag: DialMark | null = refP ? { price: refP.price, label: refP.short } : null;
  const marks: DialMark[] = done && cart.reveal?.limit != null ? [{ price: cart.reveal.limit, label: "limit", tone: "stop" }] : [];
  const host = hostLine(cart);
  const words = done ? verdictWords(cart) : null;
  const room = cart.can ? Math.min(cart.left, cart.can.maxQty) : cart.left;
  const whyNot = !done && room <= 0 && cart.left > 0 ? cart.can?.whyNot ?? null : null;
  const price = cart.price;
  const versus = !done && price != null && refP && refP.kind !== "usual" ? (buy ? refP.price - price : price - refP.price) : null;
  const status: Flash | null = flash ?? (done ? null
    : cart.phase === "settling" ? { id: -3, text: buy ? "The cart is leaving" : "The caller is leaving", tone: "warn" }
    : cart.phase === "last" ? { id: -2, text: "Last call", tone: "warn" } : null);

  const bench = useMemo(() => {
    // The lane can hold several resting prices from one person (two bids from Bess Brine): one face per person on
    // the bench, wanting the sum, showing the hottest tell.
    type Seat = { key: string; who: Who; wants: number; tell: Rival["tell"]; say: Rival["say"]; ghost: Ghost | null };
    const byName = new Map<string, Seat>();
    for (const r of cart.rivals as Rival[]) {
      const seat = byName.get(r.who.name);
      if (!seat) { byName.set(r.who.name, { key: r.who.name, who: r.who, wants: r.wants, tell: r.tell, say: r.say, ghost: null }); continue; }
      seat.wants += r.wants;
      if (r.tell > seat.tell) { seat.tell = r.tell; seat.say = r.say; }
    }
    const live = [...byName.values()];
    const gone = ghosts.filter((g) => !cart.rivals.some((r) => r.who.name === g.who.name)).map((g) => ({ key: g.key, who: g.who, wants: 0, tell: 0 as const, say: null, ghost: g }));
    return [...gone, ...live].slice(0, 5);
  }, [cart.rivals, ghosts]);

  const lineup = useMemo(() => {
    if (!done) return [];
    type Item = { key: string; who: Who; label: string; price: number; qty: number; tone: "me" | "taker" | "would" | "host"; note?: string };
    const items: Item[] = [];
    for (const t of cart.takers) {
      const hit = items.find((x) => x.tone !== "would" && x.who.name === t.who.name && x.price === t.price && (x.tone === "me") === t.mine);
      if (hit) hit.qty += t.qty;
      else items.push({ key: `t${items.length}`, who: t.who, label: t.mine ? "You" : first(t.who.name), price: t.price, qty: t.qty, tone: t.mine ? "me" : "taker" });
    }
    const r = cart.reveal;
    if (r?.nextRival) items.push({ key: "next", who: r.nextRival.who, label: first(r.nextRival.who.name), price: r.nextRival.price, qty: 0, tone: "would", note: buy ? "would jump at" : "would sell at" });
    if (r?.limit != null) items.push({ key: "limit", who: cart.host, label: nick(cart.host.name), price: r.limit, qty: 0, tone: "host", note: buy ? "lowest" : "limit" });
    const order = (x: Item) => (x.price - cart.clock.open) * cart.clock.dir;
    return items.map((x, i) => ({ x, i })).sort((a, b) => order(a.x) - order(b.x) || a.i - b.i).map((o) => o.x).slice(0, 7);
  }, [cart, done, buy]);

  const hold = done || cart.phase === "settling";
  const take = lotQty(lot, room);
  const verb = take > 1 ? `${buy ? "Grab" : "Sell"} ${count(cart.good, take)}` : buy ? `Grab ${aUnit(cart.good)}` : `Sell ${aUnit(cart.good)}`;
  const pile = cart.units > PILE;
  const mineQty = cart.mine.qty, rivalQty = Math.max(0, cart.units - cart.left - mineQty);
  const rivalsN = cart.rivalsTotal ?? (bench.length || null);
  // What is at stake, in the cart's own first line, valued at the one live Market number the header names (buy carts at
  // what stalls sell at, sell calls at what the Market pays) and sized from the real ratio to the ringer's average rush:
  // "10 bolts, about 790 at the stalls' 79: about a third of one of your rushes."
  const stakeLine = (() => {
    if (!cart.stake) return null;
    const each = !done && refP ? refP.price : null;
    if (each == null) return null;
    const value = each * cart.units;
    const size = rushShare(value, cart.stake.avgRush);
    return `${cap(count(cart.good, cart.units))}, about ${value.toLocaleString()} at ${buy ? "the stalls'" : "the Market's"} ${each}${size ? `: ${size}` : ""}.`;
  })();
  const hasLot = !done && room > 1 && !hold;

  return (
    <div ref={stage} className={cx("a2-rc", hasLot && "has-lot", `a2-rc--${cart.kind}`, `is-${cart.phase}`, done && words?.bad && "is-bad", cart.hostTell === "near_limit" && "is-near", lost && "is-lost")} data-perch-hush={done ? undefined : ""} data-cart={cart.id} data-phase={cart.phase}>
      <div className="a2-rc__head">
        <span ref={hostEl} className="a2-rc__host"><Face who={cart.host} size={54} /></span>
        <div className="a2-rc__title">
          <h2>{cartTitle(cart)}{cart.rare && <span className="a2-rc-rare"><img src="/assets/fx/star.webp" alt="" />Rare</span>}</h2>
          <p className={cx(host.warn && !done && "is-warn", stakeLine && !host.warn && !done && !lost && "is-stake")} aria-live="polite">{done ? (buy ? `${nick(cart.host.name)} has rolled on.` : `${nick(cart.host.name)} has moved on.`) : lost ? "Lost the thread for a moment. Listening again." : host.warn ? host.text : stakeLine ?? host.text}</p>
        </div>
        {refP && <div className="a2-rc__going"><small>{refP.total != null ? (buy ? "stalls, each" : "buyers, each") : refP.kind === "stall" ? "stalls sell at" : "Market pays"}</small><b><Coin size={18} />{refP.price}</b></div>}
      </div>

      <div className="a2-rc__dialwrap">
        <Dial ref={dial} kind={cart.kind} open={cart.clock.open} end={cart.clock.end} step={cart.clock.step} flag={flag} marks={marks} dots={dots}
              className={cx(done && "is-done", cart.phase === "last" && "is-last")}
              tray={pile ? (
                <div className="a2-rc-pile" role="img" aria-label={buy ? `${cart.left} of ${count(cart.good, cart.units)} left on the cart` : `${cart.units - cart.left} of ${cart.units} bought so far`}>
                  <GoodIcon good={cart.good} size={26} />
                  <span className="a2-rc-pile__bar" ref={(el) => { slotEls.current[0] = el; }}>
                    <i className="is-mine" style={{ width: `${(mineQty / cart.units) * 100}%` }} /><i className="is-rival" style={{ width: `${(rivalQty / cart.units) * 100}%` }} />
                  </span>
                  <span className="a2-rc-pile__n"><b key={cart.left}>{cart.left}</b><small>{buy ? "left" : "wanted"}</small></span>
                </div>
              ) : (
                <div className={cx("a2-rc-tray", cart.units > 8 && "is-two")} style={{ "--n": cart.units > 8 ? Math.ceil(cart.units / 2) : cart.units } as React.CSSProperties}
                     role="img" aria-label={buy ? `${cart.left} of ${count(cart.good, cart.units)} left on the cart` : `${cart.units - cart.left} of ${cart.units} bought so far`}>
                  {slots.map((s, i) => (
                    <span key={i} ref={(el) => { slotEls.current[i] = el; }} className={cx("a2-rc-slot", s && "is-taken", s?.mine && "is-mine")}>
                      <GoodIcon good={cart.good} size={28} className="a2-rc-slot__g" />
                      {s && <span className="a2-rc-slot__by"><Face who={s.who} size={20} /></span>}
                    </span>
                  ))}
                </div>
              )}>
          {!done && price != null && (
            <div className="a2-rc-live">
              <div ref={priceEl} className={cx("a2-rc-price", price >= 1000 ? "is-4" : price >= 100 ? "is-3" : undefined)} role="img" aria-label={`The price on the clock is ${price}`}>
                <Coin size={30} /><b key={still ? "p" : price}>{price.toLocaleString()}</b>
              </div>
              <div className={cx("a2-rc-per", buy ? "is-dn" : "is-up")}><i />{aUnit(cart.good)}</div>
            </div>
          )}
          {!done && price == null && <div className="a2-rc-live"><div className="a2-rc-per">{buy ? "The cart is leaving" : "The caller is leaving"}</div></div>}
          {done && words && (
            <div ref={priceEl} className="a2-rc-vd">
              {cart.mine.qty > 0 ? <Stars n={cart.reveal?.stars ?? 0} size={36} play={!still} /> : <img className="a2-rc-vd__empty" src={`/assets/goods/${cart.good}.png`} alt="" />}
              <h3 className={cx(words.bad && "is-bad")}>{words.head}</h3>
              <span className="a2-rc-vd__sum">{cart.mine.qty > 0 && <Coin size={18} />}{words.sum}</span>
            </div>
          )}
        </Dial>
        {status && !done && <div key={status.id} className={cx("a2-rc-status", `is-${status.tone}`)} aria-live="polite"><span>{status.text}</span></div>}
        {!done && versus != null && (
          <div className={cx("a2-rc-vs", versus > 0 && "is-good")}>{versusLine(buy, versus, refP!)}</div>
        )}
        {!done && versus == null && cart.market && marketBest == null && <div className="a2-rc-vs is-good">{buy ? "The Market has none" : "Nobody at the Market is buying"}</div>}
        {cart.phase === "last" && !done && <span className="a2-rc__lastring" aria-hidden="true" />}
      </div>

      {!done && (
        <div className="a2-rc-bench">
          <div className="a2-rc-bench__cap">{bench.length
            ? (buy ? `${rivalsN && rivalsN > 1 ? `${rivalsN} rivals` : "A rival"} could empty this cart. Watch their faces.`
              : `${rivalsN && rivalsN > 1 ? `${rivalsN} rivals` : "A rival"} could fill this order. Watch their faces.`)
            : buy ? "Nobody else is in the lane. Yet." : "No other sellers in the lane. Yet."}</div>
          <div className="a2-rc-bench__row">
            {bench.map((r) => {
              const note = said[r.who.name];
              const bubble = r.ghost ? `at ${r.ghost.price}!` : note && Date.now() - note.id < 2200 ? note.text : r.say;
              return (
                <div key={r.who.name} ref={(el) => { if (el) rivalEls.current.set(r.who.name, el); else rivalEls.current.delete(r.who.name); }}
                     className={cx("a2-rc-tok", r.tell >= 2 && "is-hot", r.tell === 1 && "is-eye", r.ghost && "is-fired")}>
                  {bubble && <em key={bubble} className="a2-rc-tok__bub">{bubble}</em>}
                  <span className="a2-rc-tok__face"><Face who={r.who} size={46} />{r.wants > 1 && <i>{r.wants}</i>}</span>
                  <span className="a2-rc-tok__name">{r.who.kind === "caravan" ? nick(r.who.name) : first(r.who.name)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {done && words && (
        <div className="a2-rc-reveal">
          <p className="a2-rc-reveal__say">{words.text}</p>
          <div className="a2-rc-lineup" role="list">
            {lineup.map((x, i) => (
              <div key={x.key} role="listitem" className={cx("a2-rc-lu", `is-${x.tone}`)} style={{ animationDelay: `${0.5 + i * 0.12}s` }}>
                <span className="a2-rc-lu__face"><Face who={x.who} size={44} />{x.qty > 1 && <i>{x.qty}</i>}</span>
                <span className="a2-rc-lu__name">{x.label}</span>
                {x.note && <small>{x.note}</small>}
                <b>{x.price}</b>
              </div>
            ))}
          </div>
          <div className="a2-rc-reveal__chips">
            {cart.reveal?.rivals === 0 && !cart.reveal.nextRival && <span className="a2-rc-chip">No rival bidders</span>}
            {(cart.reveal?.renown ?? 0) > 0 && <span className="a2-rc-chip is-star"><img src="/assets/fx/star.webp" alt="" />+{cart.reveal!.renown} renown</span>}
            {cart.mine.qty > 0 && cart.reveal?.saved != null && refP && refP.kind !== "usual" && (
              <span className={cx("a2-rc-chip", cart.reveal.saved > 0 && "is-good")}><Coin size={16} />
                {(() => {
                  const sv = cart.reveal!.saved!;
                  const lots = cart.takers.filter((t) => t.mine).length;
                  const at = refP.total != null && lots === 1 ? `${refP.total.toLocaleString()} for the same ${refP.qty}` : `about ${refP.price} each`;
                  return sv === 0 ? `Same as ${refP.long} (${at})`
                    : sv > 0 ? `${buy ? "Saved" : "Earned"} ${sv.toLocaleString()} against ${refP.long} (${at})`
                      : `${(-sv).toLocaleString()} ${buy ? "more than" : "less than"} ${refP.long} (${at})`;
                })()}
              </span>
            )}
          </div>
          <ErrandCollect />
          {buy && cart.mine.qty > 0 && useOf(cart.good) && (
            <p className="a2-rc-use"><GoodIcon good={cart.good} size={26} /><span><b>{cap(lower(cart.goodName))}:</b> {useOf(cart.good)}</span></p>
          )}
          <Btn block onClick={() => onLeavePrice(cart.good, cart.kind)} data-act="leave">
            {buy ? `Leave a price for ${lower(cart.goodName)} in the Market` : `Leave ${lower(cart.goodName)} on a stall in the Market`}
          </Btn>
        </div>
      )}

      <div className={cx("a2-rc__foot", done && "is-next")}>
        {!done && (
          <>
            {hasLot && (
              <div className="a2-rc-lot" role="radiogroup" aria-label={buy ? "How many a tap takes" : "How many a tap sells"}>
                <span className="a2-rc-lot__cap">{buy ? "One tap takes" : "One tap sells"}</span>
                {([["one", "1"], ...(room >= 6 ? [["half", String(lotQty("half", room))]] : []), ["all", `All ${room}`]] as [Lot, string][]).map(([id, label]) => (
                  <button key={id} type="button" role="radio" aria-checked={lot === id} className={cx("a2-rc-lot__b", lot === id && "is-on")} data-lot={id}
                          onClick={() => { sfx.play("tick"); haptic("tap"); setLot(id); }}>{label}</button>
                ))}
              </div>
            )}
            <div className="a2-rc__actrow">
            {hasLot && (
              <button type="button" className="a2-rc-lotcycle" data-act="lot-cycle" aria-label={`One tap ${buy ? "takes" : "sells"} ${take}. Change how many`}
                      onClick={() => { sfx.play("tick"); haptic("tap"); setLot(lot === "all" ? "one" : lot === "one" && room >= 6 ? "half" : "all"); }}>
                <small>a tap</small><b>{take}</b><i aria-hidden="true">{lot === "all" ? "all" : "change"}</i>
              </button>
            )}
            <button ref={act} type="button" className={cx("a2-rc-act", buy ? "a2-rc-act--buy" : "a2-rc-act--sell", (whyNot || hold) && "is-off")}
                    onPointerDown={(e) => { if (e.pointerType === "mouse" && e.button === 0) { byMouse.current = true; tap(); } }}
                    onPointerLeave={() => { byMouse.current = false; }}
                    onClick={() => { if (byMouse.current) { byMouse.current = false; return; } tap(); }}
                    aria-label={price != null ? `${verb} for ${price}` : verb} aria-disabled={!!whyNot || hold || undefined} data-act="deal">
              <span className="a2-rc-act__txt">
                <b>{hold ? (buy ? "The cart is leaving" : "The caller is leaving") : whyNot === "coins" ? "Too dear for your purse" : whyNot === "stock" ? `No ${lower(cart.goodName)} in your pack` : verb}</b>
                <small>{hold ? "One moment" : whyNot === "coins" ? `You hold ${coins.toLocaleString()}. Wait for it to drop.` : whyNot === "stock" ? "You have sold all you carried."
                  : take > 1 && price != null ? `${take} at ${price.toLocaleString()} each, ${(take * price).toLocaleString()} in all${cart.mine.qty ? `. ${cart.mine.qty} ${buy ? "yours" : "sold"} already` : ""}`
                  : buy ? `${cart.left} left on the cart${cart.mine.qty ? `, ${cart.mine.qty} yours` : ""}` : `${cap(count(cart.good, cart.left))} still wanted${cart.mine.qty ? `, ${cart.mine.qty} from you` : ""}`}</small>
              </span>
              {price != null && !hold && <span className="a2-rc-act__price"><Coin size={22} /><b key={still ? "p" : price}>{price.toLocaleString()}</b></span>}
              {queued > 0 && <span className="a2-rc-act__q" aria-hidden="true"><i /><i /><i /></span>}
            </button>
            </div>
            <p className="a2-rc__honest">{buy ? "You pay the clock's price, or less if it just dropped." : "You get the clock's offer, or more if it just climbed."}</p>
          </>
        )}
        {done && (
          <Btn variant="gold" size="lg" block onClick={onNext} data-act="next">
            {bellsLeft == null ? "Back to the Ring" : bellsLeft > 0 ? `Call another cart (${bellsLeft} left)` : "Back to the Ring"}
          </Btn>
        )}
      </div>
    </div>
  );
}

/** A finished cart, drawn still: the same reveal, for the recent-carts sheet. */
export function CartReveal({ cart }: { cart: Cart }) {
  const dial = useRef<DialHandle>(null);
  const words = verdictWords(cart);
  const buy = cart.kind === "buy";
  useEffect(() => {
    const lp = cart.takers.length ? cart.takers[cart.takers.length - 1].price : null;
    const stop = cart.reveal?.limit ?? lp ?? cart.clock.open;
    dial.current?.paint(clamp((stop - cart.clock.open) / (cart.clock.end - cart.clock.open || 1), 0, 1));
  }, [cart]);
  const dots: DialDot[] = [];
  cart.takers.forEach((t, i) => { for (let q = 0; q < t.qty; q++) dots.push({ id: `${i}:${q}`, price: t.price, tone: t.mine ? "me" : "rival" }); });
  if (cart.reveal?.nextRival) dots.push({ id: "next", price: cart.reveal.nextRival.price, tone: "ghost" });
  const rows: { who: Who; label: string; text: string; tone: string }[] = [];
  const grouped: { who: Who; mine: boolean; price: number; qty: number }[] = [];
  for (const t of cart.takers) {
    const lastRow = grouped[grouped.length - 1];
    if (lastRow && lastRow.who.name === t.who.name && lastRow.price === t.price && lastRow.mine === t.mine) lastRow.qty += t.qty;
    else grouped.push({ who: t.who, mine: t.mine, price: t.price, qty: t.qty });
  }
  for (const t of grouped) rows.push({ who: t.who, label: t.mine ? "You" : t.who.name, text: `${buy ? "took" : "sold"} ${t.qty} at ${t.price}`, tone: t.mine ? "me" : "taker" });
  if (cart.reveal?.nextRival) rows.push({ who: cart.reveal.nextRival.who, label: cart.reveal.nextRival.who.name, text: `${buy ? "would have jumped at" : "would have sold at"} ${cart.reveal.nextRival.price}`, tone: "would" });
  if (cart.reveal?.limit != null) rows.push({ who: cart.host, label: cart.host.name, text: `${buy ? "would not go below" : "would not go above"} ${cart.reveal.limit}`, tone: "host" });
  return (
    <div className={cx("a2-rc a2-rc--still", `a2-rc--${cart.kind}`, words.bad && "is-bad")}>
      <div className="a2-rc__dialwrap">
        <Dial ref={dial} kind={cart.kind} open={cart.clock.open} end={cart.clock.end} step={cart.clock.step} dots={dots} className="is-done"
              flag={(() => { const r = refOf(cart, true); return r ? { price: r.price, label: r.short } : null; })()}
              marks={cart.reveal?.limit != null ? [{ price: cart.reveal.limit, label: "limit", tone: "stop" }] : []}>
          <div className="a2-rc-vd">
            {cart.mine.qty > 0 ? <Stars n={cart.reveal?.stars ?? 0} size={34} play={false} /> : <img className="a2-rc-vd__empty" src={`/assets/goods/${cart.good}.png`} alt="" />}
            <h3 className={cx(words.bad && "is-bad")}>{words.head}</h3>
            <span className="a2-rc-vd__sum">{cart.mine.qty > 0 && <Coin size={18} />}{words.sum}</span>
          </div>
        </Dial>
      </div>
      <p className="a2-rc-reveal__say">{words.text}</p>
      <ul className="a2-rc-rows">
        {rows.map((r, i) => <li key={i} className={`is-${r.tone}`}><Face who={r.who} size={36} /><b>{r.label}</b><span>{r.text}</span></li>)}
      </ul>
      {cart.left > 0 && <p className="a2-small" style={{ margin: 0, textAlign: "center" }}>{buy ? `${cap(count(cart.good, cart.left))} went unsold of ${cart.units}.` : `${cap(poss(first(cart.host.name)))} order was ${cart.left} short of ${cart.units}.`}</p>}
    </div>
  );
}

