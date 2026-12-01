/* The daily visitor. A large portrait, a speech bubble for every reply,
   patience pips, a price stepper, and at the end the surplus drawn as a split
   bar: what you took, and what you left on the table. Same API as v1
   (GET /haggle, POST /haggle/offer, POST /haggle/walk). */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Btn, Coin, GoodIcon, Paper, Stepper, Tag, cx } from "../../../ui";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { game } from "../../store";
import { getVisit, goingPrice } from "../guild/data";
import { useLoad } from "../guild/hooks";
import { say, source } from "../guild/source";
import type { Visit } from "../guild/types";
import { goodName } from "../guild/words";
import { okLine, openingLine, verdict, walkLine, wavedLine } from "./words";

type Bubble = { id: string; who: "them" | "you"; text: React.ReactNode; tone?: "close" | "far" | "ok" | "bye" };

const MAX_PATIENCE = 3;

export function Haggle() {
  const visit = useLoad(getVisit, []);
  const v = visit.data;
  if (visit.error && !v) return null;   // a world with no visitor today: nothing to show
  if (!v) return <div className="a2-gh-skel" style={{ height: 340 }} />;
  return <Stage v={v} reload={visit.reload} setV={visit.setData} />;
}

function Stage({ v, reload, setV }: { v: Visit; reload: () => void; setV: (x: Visit) => void }) {
  const buying = v.side === "npc_buys";
  const done = v.state !== "open";
  const still = reducedMotion();
  const [going, setGoing] = useState<number | null>(null);
  const start = v.offers.length ? v.offers[v.offers.length - 1] : 0;
  const [price, setPrice] = useState(start || 20);
  const [busy, setBusy] = useState(false);
  const [react, setReact] = useState<"idle" | "nod" | "shake" | "wince">("idle");
  const [result, setResult] = useState<{ left: number; whole: number; total: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const chatEnd = useRef<HTMLDivElement>(null);

  // The conversation so far, rebuilt from the server's offers so a reload keeps it.
  const [chat, setChat] = useState<Bubble[]>(() => {
    const list: Bubble[] = [{ id: "open", who: "them", text: openingLine(v) }];
    v.offers.forEach((o, i) => {
      list.push({ id: `y${i}`, who: "you", text: `${o} each` });
      const last = i === v.offers.length - 1;
      if (last && v.state === "accepted") list.push({ id: `a${i}`, who: "them", text: okLine(o), tone: "ok" });
      else if (last && v.state === "walked") list.push({ id: `w${i}`, who: "them", text: walkLine(o), tone: "bye" });
      else list.push({ id: `r${i}`, who: "them", text: "Not at that price." });
    });
    if (v.state === "declined") list.push({ id: "wave", who: "them", text: wavedLine(v.qty), tone: "bye" });
    return list;
  });
  const push = (b: Bubble) => setChat((c) => [...c, b]);

  useEffect(() => { let on = true; goingPrice(v.good).then((p) => { if (on && p) { setGoing(p); if (!v.offers.length) setPrice(p); } }); return () => { on = false; }; }, [v.good]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { chatEnd.current?.scrollIntoView?.({ block: "nearest", behavior: still ? "auto" : "smooth" }); }, [chat.length, still]);

  const total = price * v.qty;
  const max = Math.max(60, Math.round(Math.max(going ?? 20, price) * 4));

  async function quote() {
    if (busy || done || price < 1) return;
    setBusy(true);
    const idx = chat.length;
    push({ id: `y${idx}`, who: "you", text: `${price} each` });
    try {
      const out = await source().post("/haggle/offer", { price });
      if (out.result === "accepted") {
        sfx.play("ching"); haptic("success");
        push({ id: `a${idx}`, who: "them", text: okLine(price), tone: "ok" });
        setReact("nod");
        const t = out.total ?? price * v.qty;
        if (buying && t > 0) window.setTimeout(() => fx.coins({ from: btnRef.current ?? cardRef.current, amount: t }), 350);
        setResult({ left: Number(out.left_on_table) || 0, whole: Math.abs(Number(out.reservation) * v.qty) || 0, total: Math.abs(t) });
        const next = await getVisit(); setV(next);
        await game().refresh(); game().refreshSignals(true);
      } else {
        const close = out.hint === "close";
        sfx.play(close ? "plop" : "deny"); haptic("error");
        setReact(close ? "wince" : "shake");
        push({ id: `r${idx}`, who: "them", text: out.flavor || "Not at that price.", tone: close ? "close" : "far" });
        if (out.result === "walked") {
          window.setTimeout(() => { sfx.play("sad"); push({ id: `w${idx}`, who: "them", text: walkLine(price), tone: "bye" }); }, 700);
        }
        setV(await getVisit());
      }
    } catch (e) {
      setChat((c) => c.filter((b) => b.id !== `y${idx}`));
      game().notify(say(e), true);
    }
    window.setTimeout(() => setReact("idle"), 900);
    setBusy(false);
  }

  async function wave() {
    if (busy) return;
    setBusy(true);
    try {
      await source().post("/haggle/walk");
      sfx.play("whoosh");
      push({ id: "wave", who: "them", text: wavedLine(price), tone: "bye" });
      setV(await getVisit()); game().refreshSignals(true);
    } catch (e) { game().notify(say(e), true); }
    setBusy(false);
  }

  const lastOffer = v.offers[v.offers.length - 1];
  const gone = v.state === "walked" || v.state === "declined";

  return (
    <div ref={cardRef}><Paper tone="solid" pad="flush" className="a2-cv">
      <div className="a2-cv-scene">
        <div className="a2-cv-scene__top">
          <Tag tone="forest">Today's visitor</Tag>
          {!done && (
            <div className="a2-cv-patience" aria-label={`${v.offersLeft} offers before they walk away`}>
              <small>Patience</small>
              {Array.from({ length: MAX_PATIENCE }, (_, i) => <i key={i} className={i < v.offersLeft ? "" : "is-spent"} />)}
            </div>
          )}
        </div>
        <div className={cx("a2-cv-portrait", `is-${react}`, gone && "is-gone", v.state === "accepted" && "is-happy")} key={react + (gone ? "g" : "")}>
          <img src={`/assets/npc/caravan_${v.portrait}.png`} alt={v.visitor} draggable={false} />
        </div>
        <div className="a2-cv-rug" aria-hidden="true" />
        <div className="a2-cv-nameplate"><b>{v.visitor}</b></div>
      </div>

      <div className="a2-cv-body">
        <div className="a2-cv-want">
          <GoodIcon good={v.good} size={40} />
          <div><b>{buying ? "Wants to buy" : "Wants to sell"} {v.qty} {goodName(v.good)}</b>
            <small>{buying ? "You would sell it to them" : "You would buy it from them"}</small></div>
        </div>

        <div className="a2-cv-chat" aria-live="polite">
          <AnimatePresence initial={false}>
            {chat.map((b, i) => (
              <motion.div key={b.id} className={cx("a2-cv-bubble", `is-${b.who}`, b.tone && `is-${b.tone}`)}
                          initial={still ? false : { opacity: 0, y: 10, scale: 0.92 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                          transition={{ type: "spring", stiffness: 420, damping: 26, delay: b.who === "them" && i > 0 ? 0.28 : 0 }}>
                {b.who === "them" && b.tone === "close" && <small className="a2-cv-warm is-warm">Getting warm</small>}
                {b.who === "them" && b.tone === "far" && <small className="a2-cv-warm is-cold">Nowhere near</small>}
                {b.text}
              </motion.div>
            ))}
          </AnimatePresence>
          <div ref={chatEnd} />
        </div>

        {!done && (
          <div className="a2-cv-offer">
            <div className="a2-cv-offer__label">{buying ? "What will you ask, per piece?" : "What will you offer, per piece?"}</div>
            <Stepper value={price} onChange={setPrice} min={1} max={max} step={1} coin block label="Your price per piece" />
            <div className="a2-cv-nudges">
              {going != null && <button type="button" className="a2-cv-nudge is-ref" onClick={() => { sfx.play("tick"); setPrice(going); }}>Market price {going}</button>}
              {lastOffer != null && <button type="button" className="a2-cv-nudge" onClick={() => { sfx.play("tick"); setPrice(lastOffer); }}>My last {lastOffer}</button>}
              <button type="button" className="a2-cv-nudge" onClick={() => { sfx.play("tick"); setPrice(Math.max(1, Math.round(price * 0.9))); }}>-10%</button>
              <button type="button" className="a2-cv-nudge" onClick={() => { sfx.play("tick"); setPrice(Math.min(max, Math.round(price * 1.1) + (Math.round(price * 1.1) === price ? 1 : 0))); }}>+10%</button>
            </div>
            <div className="a2-cv-total">{v.qty} x {price} = <b><Coin size={18} />{total.toLocaleString()}</b> {buying ? "to you" : "from you"}</div>
            <Btn ref={btnRef} variant="gold" size="lg" block busy={busy} onClick={quote}>Name your price</Btn>
            <button type="button" className="a2-cv-wave" onClick={wave}>Wave them off for today</button>
          </div>
        )}

        {done && <Reveal v={v} result={result} />}
      </div>
    </Paper></div>
  );
}

/** The surplus reveal: your share and what stayed on the table, then every offer against their limit. */
function Reveal({ v, result }: { v: Visit; result: { left: number; whole: number; total: number } | null }) {
  const res = v.reservation ?? 0;
  const buying = v.side === "npc_buys";
  const p = v.acceptedPrice;
  const accepted = v.state === "accepted" && p != null;
  const left = accepted ? Math.abs(res - p!) * v.qty : 0;
  const whole = accepted ? (buying ? res * v.qty : p! * v.qty) : 0;   // sell: you paid p; they'd have taken res
  const mine = accepted ? whole - left : 0;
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
        </>
      ) : (
        <div className="a2-cv-reveal__head">
          <b>{v.state === "walked" ? "They walked away." : "You waved them off."}</b>
          <small>Their limit was {res} each. A new traveller arrives tomorrow.</small>
        </div>
      )}
      <Ruler v={v} />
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
    <div className="a2-cv-ruler" aria-label="Every offer against their limit">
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
