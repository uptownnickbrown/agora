/* Pip's tour for demo visitors: three stops that are played, not read.

     1. Your shop      walk in, ring the bell, read what each customer would have paid
     2. The Market     every price came from a real trade; walk a lane
     3. Call It        one forecast a day, answered at dawn

   It is the same spotlight coach as the day-0 first sale (arrival/): a two-line
   bubble that sits away from the control it points at, with everything else
   dimmed. It waits for the dawn report (and any other moment) to finish, steps
   aside for sheets and for the rush itself, and never covers the nav or HUD.
   The instructor's tour still lives in src/tour.tsx. */
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { reducedMotion, sfx } from "../../juice";
import { cx, pointerWords } from "../../ui";
import { useArrival } from "../arrival/flow";
import { useGame } from "../store";
import "./tour.css";

type StopId = "shop" | "market" | "call";
const STOPS: StopId[] = ["shop", "market", "call"];

interface View {
  /** what the spotlight rings (null: no spotlight, just the bubble) */
  el: Element | null;
  text: string;
  /** a round spotlight (map hotspots) */
  round?: boolean;
  /** a button on the bubble, for stops that end on a tap */
  cta?: { label: string; go: () => void };
  /** nothing to say right now (a sheet is up, the rush is running) */
  hidden?: boolean;
  /** a bubble with no spotlight sits at the bottom, unless a dock is pinned down there: then it takes the top */
  top?: boolean;
}

/** What the visitor has done so far, kept across looks. */
interface Seen { dealt: boolean }

const q = (sel: string): Element | null =>
  Array.from(document.querySelectorAll(sel)).find((e) => e.getClientRects().length > 0) ?? null;

function viewFor(stop: StopId, place: string, next: () => void, end: () => void, seen: Seen): View {
  const v = pickView(stop, place, next, end, seen);
  // On a phone the bubble must never sit on the controls it is talking about (the lane's deal dock, the shop's
  // bell row), which are pinned to the bottom there. On a wide screen it lives in the corner, clear of both.
  if (!v.hidden && !v.el) v.top = window.innerWidth < 900 && !!q(".a2-mdk, .a2-shopdock");
  return v;
}

function pickView(stop: StopId, place: string, next: () => void, end: () => void, seen: Seen): View {
  // Anything modal has the floor: a sheet (the look-over before the bell), the rush clock, a moment.
  if (q(".a2-sheet") || q(".a2-moment")) return { el: null, text: "", hidden: true };
  // A visitor who has wandered off to another room is exploring: the tour waits in town and never sits on that room
  // (the bubble used to cover Pip's Roost). It picks up again in town, or wherever its own stops are.
  const mine: Record<StopId, string[]> = { shop: ["town", "shop"], market: ["town", "shop", "market"], call: ["town", "shop", "market"] };
  if (!mine[stop].includes(place)) return { el: null, text: "", hidden: true };
  if (stop === "shop") {
    if (place !== "shop") {
      const spot = place === "town" ? q('.a2-spot[data-place="shop"]') : null;
      return { el: spot ?? q('[data-nav="shop"]'), round: !!spot, text: "This is your shop. Step inside: the best minute in town happens at your counter." };
    }
    if (q("[class*='a2-reveal']")) {
      return { el: null, text: "Each dot is what one customer would have paid. Nobody tells you that while the doors are open.", cta: { label: "On to the Market", go: next } };
    }
    if (q(".a2-rush")) return { el: null, text: "", hidden: true };
    const bell = q(".a2-shop__bell")?.closest("button") ?? null;
    if (bell && !(bell as HTMLButtonElement).disabled) {
      return { el: bell, text: "Ring the bell. Sixty seconds of customers, and every one has a price in their head." };
    }
    return { el: null, text: "Your counter is shut for today, so the rush will have to wait. These shelves still sell overnight at the tags you set.", cta: { label: "On to the Market", go: next } };
  }
  if (stop === "market") {
    if (place !== "market") {
      const spot = place === "town" ? q('.a2-spot[data-place="market"]') : null;
      return { el: spot ?? q('[data-nav="market"]'), round: !!spot, text: "Now the Market. Nobody sets these prices: each one is the last real trade between merchants." };
    }
    // In a lane the deal dock is the point: ring it (which also sends the bubble to the far end) until one deal is done.
    const dock = q(".a2-mdk");
    if (dock) {
      if (q(".a2-cta.is-receipt")) seen.dealt = true;
      if (seen.dealt) return { el: null, text: "Sold. The keenest buyer pays first, and each one after pays a little less.", cta: { label: "One more stop", go: next } };
      return { el: dock, text: "Sell a few and watch the price give way under you.", cta: { label: "One more stop", go: next } };
    }
    return { el: null, text: pointerWords("Tap any good to walk its lane. Sell a few and watch the price give way under you."), cta: { label: "One more stop", go: next } };
  }
  return {
    el: null,
    text: "Last stop is mine. One question a day: where will a price close? Call it, give your reason, and the answer comes with the dawn. That, not your purse, is what feeds a grade.",
    cta: { label: "Show me today's call", go: () => { end(); useGame.getState().go("roost", { params: { view: "call" } }); } },
  };
}

function useRect(el: Element | null) {
  const [r, setR] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!el) { setR(null); return; }
    let raf = 0, alive = true;
    const tick = () => {
      if (!alive) return;
      const b = el.getBoundingClientRect();
      setR((p) => (p && Math.abs(p.x - b.x) < 0.5 && Math.abs(p.y - b.y) < 0.5 && Math.abs(p.width - b.width) < 0.5 && Math.abs(p.height - b.height) < 0.5 ? p : b));
      raf = requestAnimationFrame(tick);
    };
    el.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    raf = requestAnimationFrame(tick);
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, [el]);
  return r;
}

export function GameTour({ onDone }: { onDone: () => void }) {
  const [i, setI] = useState(0);
  const place = useGame((s) => s.place);
  const waiting = useGame((s) => s.moments.length > 0);
  const arriving = useArrival((s) => s.step != null);
  const stop = STOPS[i];
  const end = () => { sfx.play("success"); onDone(); };
  const next = () => { sfx.play("page"); setI((n) => Math.min(STOPS.length - 1, n + 1)); };

  const seen = useRef<Seen>({ dealt: false }).current;
  const [view, setView] = useState<View>(() => viewFor(stop, place, next, end, seen));
  // The screen changes under the coach (a sheet opens, the rush starts, the reveal lands): look again often.
  useEffect(() => {
    const look = () => setView((prev) => {
      const v = viewFor(STOPS[i], useGame.getState().place, next, end, seen);
      return prev.el === v.el && prev.text === v.text && !!prev.hidden === !!v.hidden && !!prev.top === !!v.top ? prev : v;
    });
    look();
    const t = window.setInterval(look, 220);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, place]);
  useEffect(() => { if (!view.hidden && view.text) sfx.play("pop"); }, [view.text, view.hidden]);
  // The last stop only points at the Roost: a visitor who walked there already has what it was going to show.
  useEffect(() => { if (stop === "call" && place === "roost") onDone(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [stop, place]);

  const rect = useRect(view.hidden ? null : view.el);
  if (waiting || arriving || view.hidden || !view.text) return null;

  const vh = window.innerHeight;
  // The bubble takes whichever end of the screen the spotlight is not in.
  const onTop = rect ? rect.top + rect.height / 2 > vh * 0.52 : !!view.top;
  const pad = view.round ? 4 : 8;
  return createPortal(
    <div className="a2 a2-coach-layer a2-tourcoach" data-stop={stop}>
      {rect && (
        <div className="a2-arr__hole" style={{
          left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2, borderRadius: view.round ? "50%" : "18px",
        }} />
      )}
      <motion.div key={`${stop}:${view.text}`} className={cx("a2-coach", onTop ? "is-top" : "is-bottom")} role="dialog" aria-label="Pip's tour"
                  initial={reducedMotion() ? false : { opacity: 0, y: onTop ? -16 : 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ type: "spring", stiffness: 320, damping: 24 }}>
        <img className="a2-coach__pip" src="/assets/pip/pip_pointing.png" alt="" />
        <div className="a2-coach__body">
          <span className="a2-coach__step">Pip's tour · {i + 1} of {STOPS.length}</span>
          <p>{view.text}</p>
          <div className="a2-tourcoach__btns">
            {view.cta && <button type="button" className="a2-tourcoach__next" onClick={view.cta.go}>{view.cta.label}</button>}
            {!view.cta && i < STOPS.length - 1 && <button type="button" className="a2-tourcoach__skip" onClick={next}>Skip this stop</button>}
            <button type="button" className="a2-tourcoach__skip" onClick={end}>End the tour</button>
          </div>
        </div>
      </motion.div>
    </div>,
    document.body,
  );
}
