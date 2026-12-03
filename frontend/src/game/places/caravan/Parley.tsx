/* The Caravan conversation: a haggle with a person.

   The traveller stands in the camp and opens with an offer. You answer with
   one of three replies (each names the exact price it says) or a price of
   your own, they think, and they answer back: a line, a gesture you can learn
   to read, and a new offer that slides along the rope toward yours. The thing
   on the table (a sandglass, a mug of tea, the sun, a ball of yarn, a candle)
   is their patience; when it runs out they leave. Five rounds at most, then
   their offer is their last word. You can shake on their offer or walk away
   at any time, and when the table clears the limit they never said out loud
   is unsealed (Reveal.tsx).

   The server decides everything (S/design/CARAVAN_API.md): who, the hidden
   limit, each answer and each line. This screen performs what it is told and
   animates on `event`. Nothing here can work out the limit. */
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Art, Btn, GoodIcon, Paper, Stepper, cx } from "../../../ui";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { game, useGame } from "../../store";
import { say as sayErr } from "../guild/source";
import { accept, counter, openNext, walk } from "./api";
import { PatienceToy } from "./PatienceToy";
import { MEMORY_TAG, POSE, sheetOf, stanceCopy, youSay } from "./personas";
import { Reveal } from "./Reveal";
import type { Mood, Parley as ParleyT, ParleyEvent, StanceId } from "./types";
import "./parley.css";
import { marketFlag, marketSays, noMarket, theOtherWay } from "./words";
import { liveBoard, type LiveQuote } from "../guild/data";
import { rushShare, useOf } from "../ring/words";
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** If the stage has scrolled off the top, bring it back: the answer happens there. */
function bringUp(el: HTMLElement | null, still: boolean) {
  const view = el?.closest(".a2-view") as HTMLElement | null;
  if (!el || !view) return;
  const gap = el.getBoundingClientRect().top - view.getBoundingClientRect().top - 8;
  // (Scrolling up only ever reveals more of the top bar, so this cannot half-hide the back button.)
  if (gap < 0) view.scrollBy({ top: gap, behavior: still ? "auto" : "smooth" });
}

export function Parley({ first }: { first: ParleyT }) {
  const [v, setV] = useState(first);
  // A new face at the table is a new scene: everything about the last one is put away.
  return <Table key={v.id} v={v} setV={setV} arrived={v !== first} />;
}

type Busy = null | "say" | "shake" | "walk" | "next";

function Table({ v: v0, setV, arrived }: { v: ParleyT; setV: (x: ParleyT) => void; arrived: boolean }) {
  // The Market's number, read live from the board when the table opens (numbers round): the haggle's own figure is a
  // snapshot from when the traveller pitched up, and a stall bought out since then must not still be quoted.
  const [board, setBoard] = useState<Record<string, LiveQuote> | null>(null);
  useEffect(() => { let on = true; liveBoard().then((b) => { if (on) setBoard(b); }); return () => { on = false; }; }, [v0.good]);
  const lq = board?.[v0.good];
  const liveSide = lq ? (v0.side === "npc_buys" ? lq.pays : lq.asks) : undefined;
  const v: ParleyT = liveSide === undefined ? v0 : { ...v0, going: liveSide, noQuote: liveSide == null };
  const resale = lq?.pays ?? null;   // what the Market pays: what a lot you buy would fetch if you sold it on
  const sheet = sheetOf(v.portrait);
  const still = reducedMotion();
  const buying = v.side === "npc_buys";
  const done = v.state !== "open";
  const name = v.persona.name;
  const coins = useGame((s) => s.state?.player.coins ?? v.purse ?? 0);
  const heldLive = useGame((s) => (s.state?.inventory as Record<string, number> | undefined)?.[v.good]);
  const held = heldLive ?? v.youHold ?? 0;
  const go = useGame((s) => s.go);

  const [busy, setBusy] = useState<Busy>(null);
  const [mine, setMine] = useState<string | null>(null);        // what you just said, while they think
  const [thinking, setThinking] = useState(false);
  const [beat, setBeat] = useState(0);                          // replays the gesture
  const [live, setLive] = useState(false);                      // the haggle ended while we watched
  const [showReveal, setShowReveal] = useState(done);
  const [mode, setMode] = useState<"replies" | "own">("replies");
  const [own, setOwn] = useState(v.yourAsk ?? v.suggestedAsk);
  const [armed, setArmed] = useState(false);                    // "walk away" asks once
  const [greeting, setGreeting] = useState(!!v.memory && !done && v.exchanges === 0);
  const [entered] = useState(() => !done && v.exchanges === 0); // walk in, rather than already standing there

  const sceneRef = useRef<HTMLDivElement>(null);
  const figRef = useRef<HTMLDivElement>(null);
  const toyRef = useRef<HTMLDivElement>(null);
  const themRef = useRef<HTMLSpanElement>(null);
  const youRef = useRef<HTMLSpanElement>(null);
  const timers = useRef<number[]>([]);
  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, still ? Math.min(ms, 60) : ms)); };
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  // The camp never shrinks mid-haggle: a short line must not make the table and the replies jump.
  const [tall, setTall] = useState(0);
  useLayoutEffect(() => {
    const h = sceneRef.current?.offsetHeight ?? 0;
    if (h > tall + 1) setTall(h);
  });
  // On a short phone the replies start under the fold: settle the page so the whole table is in reach.
  const closeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (done) return;
    const t = window.setTimeout(() => {
      const scene = sceneRef.current, close = closeRef.current, view = scene?.closest(".a2-view") as HTMLElement | null;
      if (!scene || !close || !view) return;
      const vr = view.getBoundingClientRect();
      if (scene.getBoundingClientRect().top < vr.top) { bringUp(scene, still); return; }   // a new face walked in while the page was scrolled down
      const toScene = scene.getBoundingClientRect().top - vr.top - 6;
      let want = Math.min(toScene, close.getBoundingClientRect().bottom - vr.bottom + 10);
      // Never leave the back button half under the HUD: keep the whole top bar in view, or (when the table
      // really needs the room) go all the way to the table so the bar is cleanly off the top.
      const bar = view.querySelector(".a2-scene__bar") as HTMLElement | null;
      if (bar && want > 4) {
        const keep = bar.getBoundingClientRect().top - vr.top - 4;
        if (want > keep) want = want - keep < 56 ? keep : toScene;
      }
      if (want > 4) view.scrollBy({ top: want, behavior: still ? "auto" : "smooth" });
    }, arrived ? 60 : 700);
    return () => window.clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A returning visitor says their piece first, then makes the offer.
  useEffect(() => {
    if (!greeting) return;
    const t = window.setTimeout(() => setGreeting(false), still ? 6000 : 3400);
    return () => window.clearTimeout(t);
  }, [greeting, still]);
  useEffect(() => { if (arrived || entered) sfx.play("pop"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!armed) return; const t = window.setTimeout(() => setArmed(false), 4200); return () => window.clearTimeout(t); }, [armed]);

  /* ── what you can afford to say ── */
  const maxPay = buying ? Infinity : v.mostYouCanPay ?? Math.floor(coins / Math.max(1, v.qty));
  // (Not while an answer is on its way: the purse and the pack can settle a beat before the table does.)
  const lacking = buying && !done && !busy && held < v.qty;
  const cannotShake = !done && (lacking || (!buying && v.theirOffer > maxPay) || !v.canCover && !buying);
  const firstAsk = v.yourAsk == null;
  const ownMin = buying ? v.theirOffer + 1 : Math.max(1, firstAsk ? 1 : v.yourAsk!);
  const ownMax = buying ? (firstAsk ? Math.max(v.suggestedAsk * 2, Math.round((v.going ?? v.theirOffer) * 3)) : Math.max(v.yourAsk!, v.theirOffer + 1)) : Math.min(v.theirOffer - 1, maxPay);
  const canOwn = !done && !v.final && ownMax >= ownMin;
  const ownShown = Math.max(ownMin, Math.min(ownMax, own));
  const worseThanMarket = v.going != null && (buying ? v.theirOffer < v.going : v.theirOffer > v.going);

  /* ── the visitor's answer lands ── */
  function land(out: ParleyT, prev: ParleyT) {
    const ev: ParleyEvent = out.event ?? (out.state === "accepted" ? "deal" : out.state === "walked" ? "they_walked" : out.state === "declined" ? "you_walked" : "countered");
    setV(out);
    if (out.id !== prev.id) return;
    setBeat((b) => b + 1);
    setMode("replies");
    setOwn(out.yourAsk ?? out.suggestedAsk);
    const dP = out.patience - prev.patience;
    const moved = Math.abs(out.theirOffer - prev.theirOffer);
    if (ev === "countered") {
      const mood = out.mood;
      sfx.play(mood === "tempted" ? "chime" : mood === "conceding" ? "pop" : mood === "insulted" ? "deny" : "plop");
      haptic(mood === "insulted" ? "error" : mood === "firm" ? "press" : "success");
      if (mood === "insulted") fx.shake();
      later(() => {
        if (moved > 0) fx.floatText({ at: themRef.current, text: `${buying ? "+" : "−"}${moved}`, tone: "gain" });
        else fx.floatText({ at: themRef.current, text: "not a copper", tone: "note" });
      }, 220);
      if (dP !== 0) later(() => fx.floatText({ at: toyRef.current, text: `${dP > 0 ? "+" : "−"}${Math.abs(dP)} patience`, tone: dP > 0 ? "gain" : "loss", dy: -44 }), 520);
      if (out.final) later(() => sfx.play("thud"), 700);
      return;
    }
    setLive(true);
    if (ev === "deal") {
      sfx.play("ching"); haptic("success");
      const total = out.reveal?.total ?? (buying ? 1 : -1) * out.theirOffer * out.qty;
      if (total > 0) later(() => fx.coins({ from: figRef.current, amount: total }), 380);
      else {
        later(() => fx.fly({ src: `/assets/goods/${out.good}.png`, from: figRef.current, to: youRef.current ?? sceneRef.current, n: Math.min(6, out.qty), size: 30 }), 300);
        later(() => fx.floatText({ at: "purse", text: `−${Math.abs(total).toLocaleString()}`, tone: "loss", coin: true, dy: 44 }), 380);
      }
      if (out.reveal?.verdict === "silver_tongue") later(() => fx.confetti(), 700);
      later(() => setShowReveal(true), 1250);
      game().refresh();
    } else if (ev === "they_walked") {
      sfx.play("sad"); haptic("error");
      later(() => setShowReveal(true), 1500);
    } else {
      sfx.play("whoosh");
      later(() => setShowReveal(true), 1000);
    }
    game().refreshSignals(true);
  }

  async function reply(kind: StanceId | "price", ask: number) {
    if (busy || done || (buying && held < v.qty)) return;
    setBusy("say"); setGreeting(false); setArmed(false);
    setMine(youSay(kind, ask, v.side, firstAsk));
    setThinking(true);
    sfx.play("whoosh");
    bringUp(sceneRef.current, still);
    const t0 = Date.now();
    try {
      const out = await counter(kind === "price" ? { price: ask } : { stance: kind });
      if (!still) await wait(Math.max(0, sheet.think - (Date.now() - t0)));
      land(out, v);
    } catch (e) { game().notify(sayErr(e), true); }
    setMine(null); setThinking(false); setBusy(null);
  }

  async function shake() {
    if (busy || done || cannotShake) return;
    setBusy("shake"); setGreeting(false); setArmed(false);
    setMine(`${v.theirOffer} it is. Shake on it.`);
    setThinking(true);
    bringUp(sceneRef.current, still);
    const t0 = Date.now();
    try {
      const out = await accept();
      if (!still) await wait(Math.max(0, 420 - (Date.now() - t0)));
      land(out, v);
    } catch (e) { game().notify(sayErr(e), true); }
    setMine(null); setThinking(false); setBusy(null);
  }

  async function leave() {
    if (busy || done) return;
    if (!armed) { setArmed(true); sfx.play("tap"); return; }
    setBusy("walk"); setGreeting(false);
    bringUp(sceneRef.current, still);
    try { land(await walk(), v); } catch (e) { game().notify(sayErr(e), true); }
    setArmed(false); setBusy(null);
  }

  async function next() {
    if (busy) return;
    setBusy("next");
    try {
      const out = await openNext();
      if (out.id === v.id) game().notify("Nobody else is at the gate today. A new traveller pitches up at dawn.");
      setV(out);
      game().refreshSignals(true);
    } catch (e) { game().notify(sayErr(e), true); }
    setBusy(null);
  }

  /* ── what is on stage ── */
  const mood: Mood = v.mood;
  const pose = thinking ? "think" : done ? (v.state === "accepted" ? "hop" : "gone") : beat === 0 && entered ? "arrive" : POSE[mood] ?? "idle";
  const sway = sheet.edgy + (sheet.calm - sheet.edgy) * clamp01((v.patience - 1) / Math.max(1, v.patienceMax - 1));
  const last = v.talk[v.talk.length - 1];
  const lastMoved = last?.ask != null && last.moved != null && !done ? last.moved : null;
  const tell = sheet.tells[mood] ?? "";
  const bubbleKey = greeting ? "greet" : `${v.talk.length}-${v.state}`;
  const round = Math.min(v.exchanges + 1, v.maxExchanges);
  const title = v.visitor.startsWith(name) ? v.visitor.slice(name.length).trim() : "";
  const offersSoFar = v.talk.filter((t) => t.offer != null && !t.action).map((t) => t.offer!);
  const overMarket = v.going != null ? (buying ? v.theirOffer - v.going : v.going - v.theirOffer) * v.qty : 0;
  const lotLine = (price: number) => `${v.qty} x ${price} = ${(price * v.qty).toLocaleString()}`;
  // The lot, valued at the one Market number this table names (the Market pays N when you sell; stalls sell at N
  // when you buy), and sized from the real ratio to your average rush.
  const lotWorth = v.going != null && v.stake ? v.going * v.qty : null;
  const size = lotWorth != null ? rushShare(lotWorth, v.stake?.avgRush) : null;
  const gname = v.goodName.toLowerCase();
  const worthLine = lotWorth == null ? ""
    : buying ? ` Sold there, your ${v.qty} would bring about ${lotWorth.toLocaleString()}${size ? `, ${size}` : ""}.`
    : ` ${v.qty} from the stalls would cost about ${lotWorth.toLocaleString()}${size ? `, ${size}` : ""}.`;
  const resaleLine = buying || resale == null ? "" : ` The Market pays ${resale.toLocaleString()} for ${gname} right now: the number to beat if you mean to sell it on.`;

  return (
    <Paper tone="solid" pad="flush" className={cx("a2-cvp", `is-${sheet.id}`, v.final && "is-final", done && "is-done")}
           style={{ "--cvp-ink": sheet.ink, "--cvp-tint": sheet.tint } as React.CSSProperties}>
      {/* ── the camp ── */}
      <div className="a2-cvp-scene" ref={sceneRef} style={tall && !done ? { minHeight: tall } : undefined}>
        <div className="a2-cvp-fig" ref={figRef}>
          <div className={cx("a2-cvp-fig__body", `is-${pose}`)} key={`${pose}-${beat}`} style={{ "--sway": `${sway.toFixed(2)}s` } as React.CSSProperties}>
            <Art src={`/assets/folk/${v.portrait}.webp`} alt={v.visitor} draggable={false}
                 fallback={<img src={`/assets/npc/caravan_${v.portrait}.png`} alt={v.visitor} draggable={false} />} />
          </div>
        </div>

        <div className="a2-cvp-plate">
          <b>{name}{title && <small> {title}</small>}</b>
          <span><GoodIcon good={v.good} size={22} />{buying ? "buying" : "selling"} {v.qty} {v.goodName.toLowerCase()}{lotWorth != null ? <em className="a2-cvp-plate__stake">about {lotWorth.toLocaleString()}</em> : null}</span>
        </div>
        {v.memory && <span className="a2-cvp-memo">{MEMORY_TAG[v.memory.kind] ?? "Remembers you"}</span>}
        {v.waiting && !v.memory && !done && v.exchanges === 0 && <span className="a2-cvp-memo">Waiting for a word with you</span>}
        {v.condition && !done && <span className={cx("a2-cvp-memo is-cond", v.condition.lean === "cheap" && "is-cheap")}>{conditionChip(v)}</span>}

        <div className="a2-cvp-says" aria-live="polite">
          <AnimatePresence mode="popLayout" initial={false}>
            {mine != null && (
              <motion.div key="you" className="a2-cvp-say is-you" initial={still ? false : { opacity: 0, y: 26, scale: 0.8 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={{ type: "spring", stiffness: 420, damping: 26 }}>
                {mine}
              </motion.div>
            )}
            {thinking ? (
              <motion.div key="think" className="a2-cvp-say is-them is-think" initial={still ? false : { opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} aria-label={`${name} is thinking`}>
                <i /><i /><i />
              </motion.div>
            ) : (
              <motion.div key={bubbleKey} className={cx("a2-cvp-say is-them", `is-${greeting ? "memory" : mood}`)}
                          initial={still ? false : { opacity: 0, x: 16, scale: 0.9 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }}
                          transition={{ type: "spring", stiffness: 420, damping: 26 }}
                          onClick={greeting ? () => setGreeting(false) : undefined}>
                {greeting ? (
                  <><span className="a2-cvp-say__tell">{name} knows your face</span>{v.memory!.line}</>
                ) : (
                  <>
                    {tell && <span className="a2-cvp-say__tell">{tell}{lastMoved != null && <em>{lastMoved > 0 ? `${buying ? "up" : "down"} ${lastMoved}` : "did not move"}</em>}</span>}
                    {v.line}
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* ── the bargaining table: the rope between your price and theirs, and their patience ── */}
      <div className="a2-cvp-table">
        <Gap v={v} preview={mode === "own" && canOwn ? ownShown : null} themRef={themRef} youRef={youRef} />
        <PatienceToy ref={toyRef} toy={sheet.toy} left={v.patience} max={v.patienceMax} name={sheet.toyName} beat={beat} gone={v.state === "walked"} />
      </div>

      <div className="a2-cvp-body">
        {!done && (
          <div className="a2-cvp-reply">
            <div className="a2-cvp-reply__head">
              <b>{v.final ? `${name}'s last word` : "Your answer"}</b>
              <span className={cx("a2-cvp-rounds", v.exchangesLeft <= 1 && "is-last")} role="img" aria-label={v.final ? "All five rounds used" : `Round ${round} of ${v.maxExchanges}`}>
                {Array.from({ length: v.maxExchanges }, (_, i) => <i key={i} className={i < v.exchanges ? "is-used" : i === v.exchanges ? "is-now" : ""} />)}
                <small>{v.final ? `${v.maxExchanges} of ${v.maxExchanges}` : v.patience <= 1 ? "Patience nearly gone" : v.exchangesLeft === 1 ? "Last round" : `Round ${round} of ${v.maxExchanges}`}</small>
              </span>
            </div>

            {lacking ? (
              <div className="a2-cvp-lack">
                <p><b>{name} wants {v.qty} {v.goodName.toLowerCase()} and you hold {held}.</b> Bring {v.qty - held} more and come back. {name} is in camp until the close, and no patience is spent while you are gone.</p>
                <div className="a2-cvp-lack__row">
                  <Btn onClick={() => go("market", { params: { good: v.good } })}>To the Market</Btn>
                  <Btn onClick={() => go("workshop")}>To the Workshop</Btn>
                </div>
              </div>
            ) : v.final ? (
              <p className="a2-cvp-hint is-final">{v.theirOffer} each is as far as {name} goes. Shake on it, or walk away with nothing changed.</p>
            ) : mode === "own" && canOwn ? (
              <div className="a2-cvp-own">
                <Stepper value={ownShown} onChange={setOwn} min={ownMin} max={ownMax} coin block label={buying ? "Your asking price, each" : "Your offer, each"} />
                <div className="a2-cvp-own__row">
                  <Btn variant="gold" size="lg" busy={busy === "say"} disabled={!!busy} onClick={() => reply("price", ownShown)}>
                    {buying ? "Ask" : "Offer"} {ownShown} each
                  </Btn>
                  <button type="button" className="a2-cvp-link" onClick={() => { sfx.play("tap"); setMode("replies"); }} disabled={!!busy}>Back</button>
                </div>
              </div>
            ) : (
              <>
                <div className="a2-cvp-stances">
                  {v.stances.filter((s) => (buying ? s.ask > v.theirOffer : s.ask < v.theirOffer)).map((s) => {
                    const c = stanceCopy(s.id, firstAsk, v.side);
                    const tooDear = !buying && s.ask > maxPay;
                    return (
                      <button key={s.id} type="button" className={cx("a2-cvp-stance", `is-${s.id}`)} disabled={!!busy || tooDear}
                              onClick={() => { haptic("press"); reply(s.id, s.ask); }}>
                        <span>{c.label}</span>
                        <b>{s.ask}</b>
                        <small>{tooDear ? "past your purse" : c.sub}</small>
                      </button>
                    );
                  })}
                </div>
                {v.exchanges === 0 && <p className="a2-cvp-hint">Name your price and watch how {name} takes it.</p>}
              </>
            )}

            <div className="a2-cvp-close" ref={closeRef}>
              <Btn variant={v.final ? "gold" : worseThanMarket ? "paper" : "sage"} size="lg" block shine={v.final && !busy} busy={busy === "shake"} disabled={!!busy || cannotShake}
                   className="a2-cvp-shake" icon={<img src="/assets/ui/icon_handshake.png" alt="" />} onClick={shake}>
                <span className="a2-cvp-shake__txt">
                  <b>Shake on {v.theirOffer} each</b>
                  <small>{!buying && v.theirOffer > maxPay ? `More than your purse holds (${maxPay} each at most)`
                    : worseThanMarket ? `${lotLine(v.theirOffer)}, and ${marketSays(buying, v.going!)}`
                    : `${lotLine(v.theirOffer)} ${buying ? "to you" : "from you"}${overMarket > 0 ? `, about ${overMarket.toLocaleString()} better than ${theOtherWay(buying)} at ${v.going}` : ""}`}</small>
                </span>
              </Btn>
              <div className="a2-cvp-close__row">
                {!v.final && !lacking && mode === "replies" && canOwn && (
                  <button type="button" className="a2-cvp-link" onClick={() => { sfx.play("tap"); setMode("own"); setOwn(v.yourAsk ?? v.suggestedAsk); }} disabled={!!busy}>Name your own price</button>
                )}
                <button type="button" className={cx("a2-cvp-link is-walk", armed && "is-armed")} onClick={leave} disabled={!!busy && busy !== "walk"}>
                  {armed ? `Tap again to send ${name} away` : "Walk away"}
                </button>
              </div>
            </div>

            <div className="a2-cvp-about">
              {v.condition && <p className="a2-cvp-about__cond"><img src="/assets/ui/icon_scale.png" alt="" />{v.condition.note}</p>}
              {v.persona.blurb && <p><b>{name}.</b> {v.persona.blurb} {sheet.toyWarn}</p>}
              {offersSoFar.length > 1 && <p>{name}'s offers so far: {offersSoFar.join(", ")}.</p>}
              {(v.going != null || v.noQuote) && <p>{v.going == null ? `${noMarket(buying)}, so ${name} is the only ${buying ? "buyer" : "seller"} in town for this.${buying ? ` You hold ${held}.` : ""}` : buying ? `For ${gname}, ${marketSays(true, v.going)} right now. You hold ${held}.` : `For ${gname}, ${marketSays(false, v.going)} right now.`}{worthLine}{resaleLine}</p>}
              {!buying && useOf(v.good) && <p>{useOf(v.good)}</p>}
            </div>
          </div>
        )}

        {done && !showReveal && (
          <div className={cx("a2-cvp-struck", v.state === "accepted" ? "is-deal" : "is-nodeal")} role="status">
            {v.state === "accepted" && <img src="/assets/ui/icon_handshake.png" alt="" />}
            <b>{v.state === "accepted" ? `Shaken at ${v.reveal?.price ?? v.theirOffer} each` : v.state === "walked" ? `${name} has had enough` : `You wave ${name} off`}</b>
            <small>{v.state === "accepted" ? `Now, what would ${name} really have gone to?` : `So what was ${name} holding back?`}</small>
          </div>
        )}
        {done && showReveal && v.reveal && <Reveal v={v} live={live} busy={busy === "next"} onNext={next} liveGoing={liveSide} />}
        {done && showReveal && !v.reveal && <p className="a2-cvp-tomorrow">The table is cleared. A new traveller pitches up at dawn.</p>}
      </div>
    </Paper>
  );
}

/** The news leaning on this visitor's limit, short enough for a chip (the full note sits under the replies). */
function conditionChip(v: ParleyT): string {
  const kind = v.condition?.kinds[0];
  const word = kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : "News";
  const dear = v.condition?.lean === "dear";
  if (v.side === "npc_buys") return dear ? `${word}: paying more` : `${word}: paying less`;
  return dear ? `${word}: asking more` : `${word}: selling cheaper`;
}

/* ───────── the rope: their offer, your price, and the gap between ───────── */
function Gap({ v, preview, themRef, youRef }: { v: ParleyT; preview: number | null; themRef: React.Ref<HTMLSpanElement>; youRef: React.Ref<HTMLSpanElement> }) {
  const buying = v.side === "npc_buys";
  const done = v.state !== "open";
  const asks = v.talk.filter((t) => t.ask != null).map((t) => t.ask!);
  const theirs = v.talk.filter((t) => t.offer != null).map((t) => t.offer!);
  const mineNow = preview ?? v.yourAsk;
  const dealt = v.state === "accepted";

  // A scale that holds still while the haggle moves: the opening, the Market, the suggested first ask.
  const fixed = [v.opening, v.theirOffer, v.suggestedAsk, ...(v.going != null ? [v.going] : [])];
  const b0 = Math.min(...fixed), b1 = Math.max(...fixed), span = Math.max(4, b1 - b0);
  const near = [...asks, ...(preview != null ? [preview] : [])].filter((a) => a >= b0 - span * 0.8 && a <= b1 + span * 0.8);
  const lo0 = Math.min(b0, ...near), hi0 = Math.max(b1, ...near), pad = Math.max(1, (hi0 - lo0) * 0.07);
  const lo = lo0 - pad, hi = hi0 + pad;
  const at = (x: number) => clamp01((x - lo) / (hi - lo));
  const pct = (x: number) => `${at(x) * 100}%`;
  const off = (x: number) => x < lo || x > hi;

  const themAt = at(v.theirOffer), youAt = mineNow != null ? at(mineNow) : null;
  const gap = mineNow != null ? Math.abs(mineNow - v.theirOffer) : null;
  // The Market's flag goes in whichever row has room for it.
  const mkAt = v.going != null ? at(v.going) : null;
  const dTop = mkAt != null ? Math.abs(mkAt - themAt) : 1, dBot = mkAt != null && youAt != null ? Math.abs(mkAt - youAt) : 1;
  const edge = (a: number) => (a < 0.14 ? "is-start" : a > 0.86 ? "is-end" : "");
  const mkRow = dTop >= dBot ? "top" : "bot";
  const mkTag = mkRow === "top" ? themAt : youAt ?? 1;
  // Room to sit centred on its pole? Otherwise it hangs off the side away from the price tag in that row.
  const mkSide = mkAt == null ? "" : Math.max(dTop, dBot) >= 0.42 ? edge(mkAt) : mkTag > mkAt ? (mkAt < 0.16 ? "is-start" : "is-left") : mkAt > 0.84 ? "is-end" : "is-right";
  const aria = `${v.persona.name} offers ${v.theirOffer}. ${v.yourAsk != null ? `You ${buying ? "ask" : "offer"} ${v.yourAsk}.` : ""} ${v.going != null ? `${cap(marketSays(buying, v.going))}.` : ""}`;

  // The guess above works in fractions of the rope; on a narrow phone the tags are wide for
  // the rope and the Market's flag can land on one. Check in pixels and move it if it would.
  const boxRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ row: string; side: string; short?: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el || mkAt == null) { setFit(null); return; }
    const place = () => {
      const W = el.clientWidth;
      const chip = el.querySelector<HTMLElement>(".a2-cvp-gap__market b");
      if (!W || !chip) return;
      const them = el.querySelector<HTMLElement>(".a2-cvp-tag.is-them");
      const you = el.querySelector<HTMLElement>(".a2-cvp-tag.is-you");
      // Measure the full label: a crowded rope falls back to the short one ("pays 150"), never a clipped one.
      const full = chip.dataset.full === "1" ? chip.offsetWidth : chip.offsetWidth / 0.6;
      let cw = full; const x = mkAt * W;
      const span = (a: number, w: number) => { const lean = a < 0.14 ? 0.26 : a > 0.86 ? 0.74 : 0.5; return [a * W - lean * w, a * W + (1 - lean) * w]; };
      const tag = (row: string) => row === "top" ? (them ? span(themAt, them.offsetWidth) : null)
        : you ? span(youAt ?? (buying ? 1 : 0), you.offsetWidth) : null;
      const chipAt = (side: string) => side === "is-start" ? [x - 14, x - 14 + cw] : side === "is-end" ? [x + 14 - cw, x + 14]
        : side === "is-left" ? [x - 3 - cw, x - 3] : side === "is-right" ? [x + 3, x + 3 + cw] : [x - cw / 2, x + cw / 2];
      const clear = (row: string, side: string) => {
        const [a, b] = chipAt(side);
        if (a < -10 || b > W + 10) return false;   // the longer named flag must not run off the card
        const t = tag(row);
        return !t || b + 4 <= t[0] || t[1] + 4 <= a;
      };
      const tries = [[`${mkRow}`, mkSide], ...["bot", "top"].flatMap((r) => ["", "is-right", "is-left", "is-start", "is-end"].map((s) => [r, s]))];
      let hit = tries.find(([r, s]) => clear(r, s));
      let short = false;
      if (!hit) { cw = full * 0.6; short = true; hit = tries.find(([r, s]) => clear(r, s)); }
      setFit(hit && (short || hit[0] !== mkRow || hit[1] !== mkSide) ? { row: hit[0], side: hit[1], short } : short ? { row: mkRow, side: mkSide, short } : null);
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mkAt, themAt, youAt, mkRow, mkSide, buying]);

  return (
    <div ref={boxRef} className={cx("a2-cvp-gap", dealt && "is-dealt")} role="img" aria-label={aria}>
      <i className="a2-cvp-gap__rope" />
      <div className="a2-cvp-gap__scale">
        {youAt != null && !dealt && <i className="a2-cvp-gap__between" style={{ left: `${Math.min(themAt, youAt) * 100}%`, width: `${Math.abs(youAt - themAt) * 100}%` }} />}
        {theirs.slice(0, -1).map((o, i) => <i key={`t${i}`} className="a2-cvp-gap__dot is-them" style={{ left: pct(o) }} />)}
        {asks.slice(0, preview != null ? undefined : -1).filter((a) => !off(a)).map((a, i) => <i key={`y${i}`} className="a2-cvp-gap__dot is-you" style={{ left: pct(a) }} />)}
        {mkAt != null && <span className={cx("a2-cvp-gap__market", `is-${fit?.row ?? mkRow}`, fit ? fit.side : mkSide)} style={{ left: `${mkAt * 100}%` }}><b data-full={fit?.short ? "0" : "1"}>{fit?.short ? (buying ? `pays ${v.going}` : `stalls ${v.going}`) : marketFlag(buying, v.going!)}</b></span>}
        {gap != null && gap > 0 && !done && youAt != null && Math.abs(youAt - themAt) > 0.3 && (
          <span className="a2-cvp-gap__apart" style={{ left: `${((themAt + youAt) / 2) * 100}%` }}>{gap} apart</span>
        )}
      </div>
      <span ref={themRef} className={cx("a2-cvp-tag is-them", edge(themAt))} style={{ left: `${themAt * 100}%` }}>
        <img src={`/assets/folk/${v.portrait}.webp`} alt="" /><b>{v.theirOffer}</b>
      </span>
      {youAt != null && mineNow != null && (
        <span ref={youRef} className={cx("a2-cvp-tag is-you", preview != null && "is-ghost", edge(youAt), off(mineNow) && "is-off")} style={{ left: `${youAt * 100}%` }}>
          <em>You</em><b>{mineNow}</b>
        </span>
      )}
      {youAt == null && !done && <span ref={youRef} className={cx("a2-cvp-tag is-you is-unset", buying ? "is-end" : "is-start")} style={{ left: buying ? "100%" : "0%" }}><em>You</em><b>?</b></span>}
    </div>
  );
}
