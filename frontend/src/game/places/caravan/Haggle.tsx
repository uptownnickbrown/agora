/* The daily visitor, staged as a real back-and-forth.

   The visitor stands in front of the tent and talks: every reply is theirs,
   in a speech bubble, with a reaction you can read (they lean in when you are
   close, turn away when you are nowhere near, tap the lamp when you are down
   to your last word). You answer on the rope: a price line you drag, with the
   Market's price flagged on it, your earlier offers pinned to it, and the part
   of the line their answers have ruled out struck through. Three offers, and
   each "no" narrows where their limit can be, so the second and third offers
   are a real decision: play safe, or push it.

   Same API as v1 (GET /haggle, POST /haggle/offer, POST /haggle/walk). The
   server only says yes, "close" (within 15% of their limit) or "far"; the
   rope draws exactly what those answers mean and nothing more. At the end the
   surplus is drawn as a split bar: what you took, what you left on the table. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Art, Btn, Coin, GoodIcon, Icon, Paper, cx } from "../../../ui";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { game, useGame } from "../../store";
import { getVisit, goingPrice } from "../guild/data";
import { useLoad } from "../guild/hooks";
import { say, source } from "../guild/source";
import type { Visit } from "../guild/types";
import { goodName } from "../guild/words";
import { bandLine, bandOf, lastWord, okLine, openingLine, pointLine, shortName, verdict, walkLine, wavedLine } from "./words";

const MAX_PATIENCE = 3;
type Mood = "idle" | "think" | "lean" | "away" | "nod";
type Said = { id: string; text: React.ReactNode; tone?: "close" | "far" | "ok" | "bye" };
type Heard = { price: number; hint: "close" | "far" };

const unquote = (s: string) => s.replace(/^["“]+|["”]+$/g, "");
const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
/** If the stage has scrolled off the top, bring it back: the answer happens there. */
function bringUp(el: HTMLElement | null, still: boolean) {
  const view = el?.closest(".a2-view") as HTMLElement | null;
  if (!el || !view) return;
  const gap = el.getBoundingClientRect().top - view.getBoundingClientRect().top - 8;
  if (gap < 0) view.scrollBy({ top: gap, behavior: still ? "auto" : "smooth" });
}

export function Haggle() {
  const visit = useLoad(getVisit, []);
  const v = visit.data;
  if (visit.error && !v) return null;   // a world with no visitor today: nothing to show
  if (!v) return <div className="a2-gh-skel" style={{ height: 420 }} />;
  return <Stage v={v} setV={visit.setData} />;
}

/** The same screen for a visit somebody else already loaded (the Caravan reads
    GET /haggle once and hands the old three-guess visit here when the server
    does not speak the conversation yet). */
export function HaggleClassic({ first }: { first: Visit }) {
  const [v, setV] = useState(first);
  return <Stage v={v} setV={setV} />;
}

/* What each "no" told us, kept on this device so a reload keeps the rope's markings.
   (The server keeps the offers; it does not keep which ones were "close".) */
const heardKey = (wid: string | null, day: number) => `a2_cv_heard_${wid ?? "w"}_${day}`;
function loadHeard(key: string, offers: number[]): Heard[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "[]");
    if (Array.isArray(raw)) return raw.filter((h) => h && offers.includes(h.price) && (h.hint === "close" || h.hint === "far"));
  } catch { /* private window */ }
  return [];
}

function Stage({ v, setV }: { v: Visit; setV: (x: Visit) => void }) {
  const buying = v.side === "npc_buys";
  const done = v.state !== "open";
  const still = reducedMotion();
  const wid = useGame((s) => s.wid);
  const day = useGame((s) => s.state?.world.day ?? 0);
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  const who = useGame((s) => s.state?.player.merchant ?? "you");
  const held = useGame((s) => s.state?.inventory?.[v.good] ?? 0);
  const go = useGame((s) => s.go);
  const [going, setGoing] = useState<number | null>(null);
  const start = v.offers.length ? v.offers[v.offers.length - 1] : 0;
  const [price, setPrice] = useState(start || 20);
  const [busy, setBusy] = useState(false);
  const [mood, setMood] = useState<Mood>("idle");
  const [asked, setAsked] = useState<number | null>(null);
  const hKey = heardKey(wid, day);
  const [heard, setHeard] = useState<Heard[]>(() => loadHeard(hKey, v.offers));
  const cardRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const figRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);

  // What the visitor is saying right now: one bubble, theirs.
  const [said, setSaid] = useState<Said>(() => {
    const last = v.offers[v.offers.length - 1];
    if (v.state === "accepted") return { id: "ok", text: okLine(last ?? 0), tone: "ok" };
    if (v.state === "walked") return { id: "walk", text: walkLine(last ?? 0), tone: "bye" };
    if (v.state === "declined") return { id: "wave", text: wavedLine(v.qty), tone: "bye" };
    if (v.offers.length) return { id: "back", text: v.offersLeft === 1 ? lastWord(v.portrait) : "Well? I am still listening. Just about." };
    return { id: "open", text: openingLine(v) };
  });

  useEffect(() => { let on = true; goingPrice(v.good, v.side === "npc_buys").then((p) => { if (on && p) { setGoing(p); if (!v.offers.length) setPrice(p); } }); return () => { on = false; }; }, [v.good]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { localStorage.setItem(hKey, JSON.stringify(heard)); } catch { /* private window */ } }, [heard, hKey]);

  const band = useMemo(() => bandOf(v.side, v.offers, heard), [v.side, v.offers, heard]);
  const total = price * v.qty;
  const short = !buying && total > coins;
  // They want more than you carry: an offer could never close, so it must not cost you patience.
  const lacking = buying && !done && held < v.qty;
  const ref = going ?? (start || 20);
  const lo = Math.max(1, Math.min(Math.round(ref * 0.4), price, ...v.offers.length ? v.offers : [price]));
  const hi = Math.max(Math.round(ref * 2.4), 12, price, ...v.offers);
  const lastOne = !done && v.offersLeft === 1;
  const name = shortName(v.visitor);

  const react = (m: Mood, ms = 1400) => { setMood(m); if (m !== "think") window.setTimeout(() => setMood((x) => (x === m ? "idle" : x)), ms); };

  async function quote() {
    if (busy || done || price < 1 || short || lacking) return;
    setBusy(true);
    bringUp(sceneRef.current, still);
    setAsked(price);
    setMood("think");
    sfx.play("whoosh");
    const t0 = Date.now();
    try {
      const out = await source().post("/haggle/offer", { price });
      // A beat of "hmm" before the answer, however fast the server was.
      if (!still) await wait(Math.max(0, 750 - (Date.now() - t0)));
      if (out.result === "accepted") {
        sfx.play("ching"); haptic("success");
        setSaid({ id: `a${v.offers.length}`, text: okLine(price), tone: "ok" });
        react("nod", 1600);
        const t = out.total ?? price * v.qty;
        if (buying && t > 0) window.setTimeout(() => fx.coins({ from: figRef.current ?? cardRef.current, amount: t }), 350);
        const left = Number(out.left_on_table) || 0;
        if (left <= 0) window.setTimeout(() => fx.burst({ at: figRef.current, kind: "confetti", n: 22, dist: 120 }), 300);
        setV(await getVisit());
        await game().refresh(); game().refreshSignals(true);
      } else {
        const close = out.hint === "close";
        const walked = out.result === "walked";
        const nextHeard: Heard[] = [...heard, { price, hint: close ? "close" : "far" }];
        setHeard(nextHeard);
        sfx.play(close ? "plop" : "deny"); haptic(close ? "press" : "error");
        react(close ? "lean" : "away");
        const flavor = unquote(String(out.flavor || "Not at that price."));
        const first = heard.length === 0;
        const extra = walked ? null
          : out.offers_left === 1 ? lastWord(v.portrait)
          : !close && first && going ? pointLine(v.side, going, price) : null;
        setSaid({ id: `r${v.offers.length}`, tone: close ? "close" : "far", text: extra ? <>{flavor} <span className="a2-cv-say__more">{extra}</span></> : flavor });
        if (walked) window.setTimeout(() => { sfx.play("sad"); setSaid({ id: "walk", text: walkLine(price), tone: "bye" }); }, still ? 0 : 1300);
        const next = await getVisit();
        setV(next);
        // Put the handle somewhere sensible for the next offer: just inside what is still possible.
        if (!walked) {
          const b = bandOf(v.side, next.offers, nextHeard);
          if (buying && b.hi != null) setPrice(Math.max(1, b.hi));
          if (!buying && b.lo != null) setPrice(b.lo);
        }
        game().refreshSignals(true);
      }
    } catch (e) {
      setMood("idle");
      game().notify(say(e), true);
    }
    setAsked(null);
    setBusy(false);
  }

  async function wave() {
    if (busy) return;
    setBusy(true);
    try {
      await source().post("/haggle/walk");
      sfx.play("whoosh");
      setSaid({ id: "wave", text: wavedLine(price), tone: "bye" });
      setV(await getVisit()); game().refreshSignals(true);
    } catch (e) { game().notify(say(e), true); }
    setBusy(false);
  }

  const gone = v.state === "walked" || v.state === "declined";
  const figMood = gone ? "gone" : v.state === "accepted" ? "nod" : mood;

  return (
    <div ref={cardRef}><Paper tone="solid" pad="flush" className={cx("a2-cv", lastOne && "is-lastword")}>
      <div className="a2-cv-scene" ref={sceneRef}>
        <div className="a2-cv-scene__top">
          <div className="a2-cv-nameplate"><b>{name}</b>{v.visitor.length > name.length && <small>{v.visitor.slice(name.length).trim()}</small>}</div>
          {!done && (
            <div className={cx("a2-cv-patience", lastOne && "is-last")} role="img" aria-label={`${v.offersLeft} of ${MAX_PATIENCE} offers left before they walk away`}>
              <small>{lastOne ? "Last offer" : "Patience"}</small>
              {Array.from({ length: MAX_PATIENCE }, (_, i) => <i key={i} className={i < v.offersLeft ? "" : "is-spent"} />)}
            </div>
          )}
        </div>
        <div className="a2-cv-fig" ref={figRef}>
          <div className={cx("a2-cv-fig__body", `is-${figMood}`)} key={figMood}>
            <Art src={`/assets/folk/${v.portrait}.webp`} alt={v.visitor} fallback={<img src={`/assets/npc/caravan_${v.portrait}.png`} alt={v.visitor} draggable={false} />} />
          </div>
        </div>
        {mood !== "think" && (said.tone === "close" || said.tone === "far") && (
          <span className={cx("a2-cv-stamp", said.tone === "close" ? "is-warm" : "is-cold")} key={said.id}>{said.tone === "close" ? "Getting warm" : "Nowhere near"}</span>
        )}
        <div className="a2-cv-says" aria-live="polite">
          <AnimatePresence mode="popLayout" initial={false}>
            {asked != null && (
              <motion.div key="you" className="a2-cv-say is-you" initial={still ? false : { opacity: 0, y: 24, scale: 0.8 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={{ type: "spring", stiffness: 420, damping: 26 }}>
                {asked} each?
              </motion.div>
            )}
            {mood === "think" ? (
              <motion.div key="think" className="a2-cv-say is-them is-think" initial={still ? false : { opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} aria-label={`${name} is thinking`}>
                <i /><i /><i />
              </motion.div>
            ) : (
              <motion.div key={said.id} className={cx("a2-cv-say is-them", said.tone && `is-${said.tone}`)}
                          initial={still ? false : { opacity: 0, x: 14, scale: 0.9 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }}
                          transition={{ type: "spring", stiffness: 420, damping: 26 }}>
                {said.text}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <div className="a2-cv-body">
        <div className="a2-cv-want">
          <GoodIcon good={v.good} size={40} />
          <div className="a2-grow"><b>{buying ? "Wants to buy" : "Wants to sell"} {v.qty} {goodName(v.good)}</b>
            <small>{buying
              ? `You sell, they pay. You hold ${held.toLocaleString()}. Ask too much and they walk.`
              : going != null ? `They sell, you pay. Stalls sell it at ${going}. Offer too little and they walk.` : "They sell, you pay. Offer too little and they walk."}</small></div>
        </div>

        {!done && (
          <div className="a2-cv-offer">
            <Rope lo={lo} hi={hi} value={price} onChange={setPrice} going={going} side={v.side} offers={v.offers} heard={heard} band={band} disabled={busy} />
            {v.offers.length > 0 && <p className={cx("a2-cv-read", heard[heard.length - 1]?.hint === "close" && "is-warm")} key={v.offers.length}>{bandLine(v.side, band, name)}</p>}
            {band.lo != null && band.hi != null && (
              <div className="a2-cv-nudges">
                <button type="button" className="a2-cv-nudge is-safe" onClick={() => { sfx.play("tick"); setPrice(buying ? band.lo! : band.hi!); }}>Play safe {buying ? band.lo : band.hi}</button>
                {band.hi - band.lo >= 2 && <button type="button" className="a2-cv-nudge" onClick={() => { sfx.play("tick"); setPrice(Math.round((band.lo! + band.hi!) / 2)); }}>Push it {Math.round((band.lo + band.hi) / 2)}</button>}
                <button type="button" className="a2-cv-nudge" onClick={() => { sfx.play("tick"); setPrice(buying ? band.hi! : band.lo!); }}>All in {buying ? band.hi : band.lo}</button>
              </div>
            )}
            {lacking ? (
              <div className="a2-cv-lack">
                <p><b>{name} wants {v.qty} {goodName(v.good)} and you hold {held}.</b> Bring {v.qty - held} more and come back. {name} is here until the close, and no patience is spent while you are gone.</p>
                <div className="a2-cv-lack__row">
                  <Btn onClick={() => go("market", { params: { good: v.good } })}>To the Market</Btn>
                  <Btn onClick={() => go("workshop")}>To the Workshop</Btn>
                </div>
              </div>
            ) : (
              <>
                <div className={cx("a2-cv-total", short && "is-short")}>
                  {short ? <>That comes to {total.toLocaleString()} and you hold {coins.toLocaleString()}, which is {Math.floor(coins / v.qty)} each at most. Offer less, or wave them off: an offer you cannot pay would only spend their patience.</>
                    : <>{v.qty} x {price} = <b><Coin size={18} />{total.toLocaleString()}</b> {buying ? "to you" : "from you"}</>}
                </div>
                <Btn ref={btnRef} variant="gold" size="lg" block busy={busy} disabled={short} shine={!busy && v.offers.length === 0} onClick={quote}>
                  {short ? "More than your purse holds" : <>{lastOne ? "Last word: " : ""}{buying ? "Ask" : "Offer"} {price} each</>}
                </Btn>
              </>
            )}
            <button type="button" className="a2-cv-wave" onClick={wave} disabled={busy}>Wave them off for today</button>
          </div>
        )}

        {done && <Reveal v={v} who={who} wid={wid} />}
      </div>
    </Paper></div>
  );
}

/* ───────── the rope: a price line you drag ───────── */
function Rope({ lo, hi, value, onChange, going, side, offers, heard, band, disabled }: {
  lo: number; hi: number; value: number; onChange: (n: number) => void; going: number | null; side: Visit["side"];
  offers: number[]; heard: Heard[]; band: { lo: number | null; hi: number | null }; disabled?: boolean;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef(false);
  const lastTick = useRef(0);
  const span = Math.max(1, hi - lo);
  const at = (n: number) => `${Math.max(0, Math.min(1, (n - lo) / span)) * 100}%`;
  const buying = side === "npc_buys";
  const set = (clientX: number) => {
    const r = bar.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return;
    const n = Math.round(lo + Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * span);
    if (n !== value) {
      onChange(Math.max(1, n));
      const now = Date.now();
      if (now - lastTick.current > 45) { lastTick.current = now; sfx.play("tick"); haptic("tick"); }
    }
  };
  const key = (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
    if (!d) return;
    e.preventDefault(); onChange(Math.max(1, value + d * (e.shiftKey ? 5 : 1)));
  };
  // What their answers ruled out: asking above this (or offering below it) is a sure no.
  const noFrom = buying ? band.hi : null, noTo = buying ? null : band.lo;
  const hintOf = (p: number) => heard.find((h) => h.price === p)?.hint;
  // The knobs at each end: one copper a tap, and they repeat while held.
  const latest = useRef(value); latest.current = value;
  const timer = useRef<number | null>(null);
  const stop = () => { if (timer.current != null) { window.clearInterval(timer.current); timer.current = null; } };
  useEffect(() => stop, []);
  const step = (d: number) => { const n = Math.max(1, latest.current + d); if (n !== latest.current) { latest.current = n; onChange(n); sfx.play("tick"); haptic("tick"); } };
  const hold = (d: number) => (e: React.PointerEvent) => { e.preventDefault(); stop(); step(d); let k = 0; timer.current = window.setInterval(() => { k++; if (k > 3) step(d); }, 90); };
  const knob = (d: number) => ({ onPointerDown: hold(d), onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop,
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); step(d); } } });
  return (
    <div className={cx("a2-cv-rope", disabled && "is-busy")}>
      <button type="button" className="a2-cv-rope__knob" aria-label="One copper less" {...knob(-1)}><Icon.minus /></button>
      <div className="a2-cv-rope__bar" ref={bar} role="slider" tabIndex={0} aria-label={buying ? "Your asking price, each" : "Your offer, each"} aria-valuemin={lo} aria-valuemax={hi} aria-valuenow={value}
           onKeyDown={key}
           onPointerDown={(e) => { if (disabled) return; drag.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); set(e.clientX); }}
           onPointerMove={(e) => { if (drag.current) set(e.clientX); }}
           onPointerUp={() => { drag.current = false; }} onPointerCancel={() => { drag.current = false; }}>
        <i className="a2-cv-rope__line" />
        {noFrom != null && <i className="a2-cv-rope__no" style={{ left: at(noFrom + 0.5), right: -6 }} />}
        {noTo != null && <i className="a2-cv-rope__no" style={{ left: -6, width: `calc(${at(noTo - 0.5)} + 6px)` }} />}
        {band.lo != null && band.hi != null && <i className="a2-cv-rope__warm" style={{ left: at(band.lo - 0.5), width: `calc(${at(band.hi + 0.5)} - ${at(band.lo - 0.5)})` }} />}
        {going != null && <span className="a2-cv-rope__flag" style={{ left: at(going) }}><b>{side === "npc_buys" ? `Market pays ${going}` : `Stalls sell at ${going}`}</b></span>}
        {offers.map((o, i) => <span key={i} className={cx("a2-cv-rope__pin", hintOf(o) === "close" ? "is-warm" : "is-cold")} style={{ left: at(o) }}>{i + 1}</span>)}
        <span className="a2-cv-rope__thumb" style={{ left: at(value) }}><b><Coin size={16} />{value}</b></span>
      </div>
      <button type="button" className="a2-cv-rope__knob" aria-label="One copper more" {...knob(1)}><Icon.plus /></button>
    </div>
  );
}

/** The surplus reveal: your share and what stayed on the table, then every offer against their limit. */
function Reveal({ v, who, wid }: { v: Visit; who: string; wid: string | null }) {
  const res = v.reservation ?? 0;
  const buying = v.side === "npc_buys";
  const p = v.acceptedPrice;
  const accepted = v.state === "accepted" && p != null;
  const left = accepted ? Math.abs(res - p!) * v.qty : 0;
  const whole = accepted ? (buying ? res * v.qty : p! * v.qty) : 0;   // sell: you paid p; they'd have taken res
  const mine = accepted ? whole - left : 0;
  // How much of the bargaining room you kept, and your best yet on this device.
  const share = accepted && whole > 0 ? Math.round((1 - left / Math.max(1, whole)) * 100) : null;
  const day = useGame((st) => st.state?.world.day ?? 0);
  const bestKey = `a2_cv_best_${wid ?? "w"}_${who}`;
  // Read once per visit, and written so that reading it twice gives the same answer.
  const [best] = useState<number | null>(() => {
    try {
      const rec = JSON.parse(localStorage.getItem(bestKey) || "null") as { best: number; prev: number; day: number } | null;
      const old = rec ? (rec.day === day ? rec.prev : rec.best) : 0;
      if (share != null && share > old) localStorage.setItem(bestKey, JSON.stringify({ best: share, prev: old, day }));
      return old || null;
    } catch { return null; }
  });
  return (
    <div className="a2-cv-reveal">
      {accepted ? (
        <>
          <div className="a2-cv-reveal__head">
            <b>{buying ? `Sold ${v.qty} ${goodName(v.good)} for ` : `Bought ${v.qty} ${goodName(v.good)} for `}<Coin size={20} /><RollNumber value={p! * v.qty} /></b>
            <small>{p} each. Their limit was {res} each.</small>
          </div>
          <div className="a2-cv-split" role="img" aria-label={`Yours ${mine}, left on the table ${left}`}>
            <i className="is-yours" style={{ flexGrow: Math.max(mine, 1) }}><b>{mine.toLocaleString()}</b></i>
            {left > 0 && <i className="is-left" style={{ flexGrow: Math.max(left, 1) }}><b>{left.toLocaleString()}</b></i>}
          </div>
          <div className="a2-cv-legend"><span className="is-yours">{buying ? "Yours" : "The least they would take"}</span>{left > 0 && <span className="is-left">Left on the table</span>}</div>
          <p className="a2-cv-verdict">{verdict(v.side, left, whole)}</p>
          {share != null && (
            <p className="a2-cv-best">
              <img src="/assets/fx/star.webp" alt="" />
              {best == null ? `You kept ${share}% of what there was to win. That is the mark to beat tomorrow.`
                : share > best ? `You kept ${share}% of what there was to win. A new best, up from ${best}%.`
                : `You kept ${share}% of what there was to win. Your best is ${best}%.`}
            </p>
          )}
        </>
      ) : (
        <div className="a2-cv-reveal__head">
          <b>{v.state === "walked" ? "They walked away." : "You waved them off."}</b>
          <small>Their limit was {res} each. A new traveller arrives tomorrow.</small>
        </div>
      )}
      <Ruler v={v} />
      {accepted && <p className="a2-cv-tomorrow">A new traveller pitches up at dawn.</p>}
    </div>
  );
}

function Ruler({ v }: { v: Visit }) {
  const res = v.reservation ?? 0;
  const vals = [...v.offers, res].filter((n) => n > 0);
  if (!vals.length || !res) return null;
  const lo = Math.max(0, Math.min(...vals) * 0.8), hi = Math.max(...vals) * 1.15;
  const at = (n: number) => `${((n - lo) / Math.max(1, hi - lo)) * 100}%`;
  const buying = v.side === "npc_buys";
  return (
    <div className="a2-cv-ruler" role="img" aria-label="Every offer against their limit">
      <div className="a2-cv-ruler__bar">
        <i className={cx("zone", buying ? "is-below" : "is-above")} style={buying ? { left: 0, width: at(res) } : { left: at(res), right: 0 }} />
        <span className="limit" style={{ left: at(res) }}><b>Limit {res}</b></span>
        {v.offers.map((o, i) => {
          const hit = v.state === "accepted" && i === v.offers.length - 1;
          return <span key={i} className={cx("pin", hit && "is-hit")} style={{ left: at(o) }}>{i + 1}<em>{o}</em></span>;
        })}
      </div>
      <small>{buying ? "Anything left of the line, they would have bought." : "Anything right of the line, they would have sold."} Numbered pins are your offers.</small>
    </div>
  );
}
