/* The cold open: the first ninety seconds of a brand-new merchant.

   Three full-screen scenes (the gate, the sign painter, the wagon), then a
   guided first sale on the REAL screens: a spotlight finds the Market, your
   good and the Sell button by data attribute, so it works against the legacy
   Market and the new one alike. Nothing here blocks play: the dim layer never
   catches a tap, there is always a Skip, and the step is remembered.

   Targets (the Market owns the attributes):
     [data-arrival="good-<id>"]  [data-arrival="sell-side"]  [data-arrival="sell-now"]
     [data-place="market"] (the map hotspot)   [data-nav="market"] (nav slot / desktop tab) */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../juice";
import { Art, Btn, cx, finePointer, GoodIcon, Icon, pointerWords, Tag, useModalKeys } from "../../ui";
import { ProfileFields, ShopSign, useProfileEditor } from "../hud/profile";
import { errandsOf } from "../model";
import { resolvePlace } from "../places";
import { game, useGame } from "../store";
import { api } from "../../api";
import { usePerch } from "../pip/perch";
import { arrival, ArrivalStep, maybeStartArrival, maybeStartLateGuide, useArrival, watchSales } from "./flow";
import { CHEER_LINE, END_LINE, FACE_LINE, GATE_LINES, giftLine, GUIDE, GUIDE_LATE, SHOP_FIRST_LINE, WAGON_LINE, WAGON_SHOP_LINE } from "./lines";
import "./arrival.css";

/* ───────── the director: mounted once by the shell ───────── */

export function Arrival() {
  const step = useArrival((s) => s.step);
  const playerId = useGame((s) => s.state?.player.id);
  const ready = useGame((s) => s.status === "ready");

  // Due? Start it. (Once per world entry; the dev drawer and the Lab start it by hand.)
  useEffect(() => { if (ready && playerId) maybeStartArrival(); }, [ready, playerId]);
  useEffect(() => watchSales(), []);
  // The shop opened first: the Market lesson starts when they are back in town after that first rush.
  const place = useGame((s) => s.place);
  const rushes = useGame((s) => s.signals.shop?.rush?.used ?? 0);
  const quiet = useGame((s) => s.moments.length === 0);
  useEffect(() => {
    if (!ready || !playerId || step || place !== "town" || !quiet) return;
    const t = window.setTimeout(() => maybeStartLateGuide(), 900);
    return () => window.clearTimeout(t);
  }, [ready, playerId, step, place, rushes, quiet]);
  // Leaving the world mid-way pauses it; coming back resumes from memory.
  useEffect(() => () => { if (!useGame.getState().wid) useArrival.setState({ step: null }); }, []);

  if (!step) return null;
  const scene = step === "gate" || step === "face" || step === "wagon";
  return scene ? <Scenes step={step} /> : <Guide step={step} />;
}

/* ───────── Pip talking ───────── */

function useTypewriter(text: string, speed = 26) {
  const [n, setN] = useState(reducedMotion() ? text.length : 0);
  const last = useRef(0);
  useEffect(() => {
    if (reducedMotion()) { setN(text.length); return; }
    setN(0);
    let i = 0;
    const t = window.setInterval(() => {
      i += 1;
      if (i - last.current >= 4) { last.current = i; sfx.play("tick", { n: i % 5 }); }
      setN(i);
      if (i >= text.length) window.clearInterval(t);
    }, speed);
    return () => window.clearInterval(t);
  }, [text, speed]);
  return { shown: text.slice(0, n), done: n >= text.length, finish: () => setN(text.length) };
}

function Bubble({ text, onDone, className }: { text: string; onDone?: () => void; className?: string }) {
  const t = useTypewriter(text);
  useEffect(() => { if (t.done) onDone?.(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [t.done]);
  return (
    <div className={cx("a2-arr__bubble", className)} onClick={(e) => { if (!t.done) { e.stopPropagation(); t.finish(); } }} aria-live="polite">
      <span className="a2-arr__ghost" aria-hidden="true">{text}</span>
      <span className="a2-arr__live">{t.shown}</span>
    </div>
  );
}

const PIP: Record<string, string> = {
  talk: "/assets/pip/pip_talking.png", wink: "/assets/pip/pip_wink.png",
  cheer: "/assets/pip/pip_celebrating.png", point: "/assets/pip/pip_pointing.png",
};

/* ───────── the scenes ───────── */

/* The keyboard: Tab stays inside the scene, Escape is "Skip the tour", and Enter or Space press the scene's
   primary button. With a mouse the primary button takes focus as soon as it can be pressed (the wagon's waits
   for the haul); a phone never gets a focus ring it did not ask for. Typing in the name field is never interrupted. */
function useSceneKeys(ref: React.RefObject<HTMLDivElement>, step: ArrivalStep, skip: () => void) {
  useModalKeys(ref, true, skip);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const primary = () => node.querySelector<HTMLButtonElement>(".a2-arr__foot .a2-btn:not(:disabled)");
    const lost = () => { const a = document.activeElement; return !a || a === document.body || a === node || !node.contains(a); };
    const fine = finePointer();
    let n = 0;
    const t = window.setInterval(() => {
      n += 1;
      const btn = primary();
      if (btn && lost()) {
        if (fine) btn.focus({ preventScroll: true });
        else if (document.activeElement !== node) node.focus({ preventScroll: true });
      }
      if (n > 40) window.clearInterval(t);
    }, 150);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (document.activeElement !== node && document.activeElement !== document.body) return;
      const btn = primary();
      if (btn) { e.preventDefault(); btn.click(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { window.clearInterval(t); document.removeEventListener("keydown", onKey); };
  }, [ref, step]);
}

function Scenes({ step }: { step: ArrivalStep }) {
  const state = useGame((s) => s.state);
  const ref = useRef<HTMLDivElement>(null);
  const skip = () => { sfx.play("page"); arrival().finish(); };
  useSceneKeys(ref, step, skip);
  if (!state) return null;
  return createPortal(
    <div ref={ref} tabIndex={-1} className="a2 a2-arr" data-step={step} role="dialog" aria-modal="true" aria-label="Welcome to the Agora">
      <div className="a2-arr__bg" />
      <div className="a2-arr__veil" />
      <button type="button" className="a2-arr__skip" onClick={skip}>Skip the tour</button>
      <div className="a2-arr__dots" aria-hidden="true">
        {["gate", "face", "wagon"].map((k) => <i key={k} className={cx(k === step && "is-on")} />)}
      </div>
      <AnimatePresence mode="wait">
        {step === "gate" && <Gate key="gate" />}
        {step === "face" && <Face key="face" />}
        {step === "wagon" && <Wagon key="wagon" />}
      </AnimatePresence>
    </div>,
    document.body,
  );
}

const sceneMotion = () => reducedMotion()
  ? { initial: false as const }
  : { initial: { opacity: 0, y: 24 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -16, transition: { duration: 0.18 } }, transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] as [number, number, number, number] } };

function Gate() {
  const [at, setAt] = useState(0);
  const [talked, setTalked] = useState(false);
  const last = at >= GATE_LINES.length - 1;
  useEffect(() => { sfx.play("coo"); }, [at]);
  useEffect(() => { const t = window.setTimeout(() => sfx.play("bell"), 300); return () => window.clearTimeout(t); }, []);
  const next = () => {
    haptic("tap");
    if (!last) { setAt(at + 1); setTalked(false); return; }
    sfx.play("page"); arrival().to("face");
  };
  return (
    <motion.div className="a2-arr__stage" {...sceneMotion()}>
      <div className="a2-arr__eyebrow">Welcome to the Agora</div>
      <div className="a2-arr__pipwrap">
        <Bubble key={at} text={GATE_LINES[at]} onDone={() => setTalked(true)} />
        <motion.img className="a2-arr__pip" src={PIP.talk} alt="Professor Pip"
                    initial={reducedMotion() ? false : { y: 120, rotate: -8, opacity: 0 }}
                    animate={{ y: 0, rotate: 0, opacity: 1 }}
                    transition={{ type: "spring", stiffness: 180, damping: 14, delay: 0.1 }} />
      </div>
      <div className="a2-arr__foot">
        <Btn variant="gold" size="lg" block shine={talked} onClick={next}>{last ? "Hello, Pip" : "And you are?"}</Btn>
      </div>
    </motion.div>
  );
}

function Face() {
  const merchant = useGame((s) => s.state?.player.merchant) ?? "Merchant";
  const aptitude = useGame((s) => s.state?.player.aptitude);
  const [hung, setHung] = useState(false);
  const ed = useProfileEditor(true, () => {
    setHung(true);
    fx.confetti();
    window.setTimeout(() => arrival().to("wagon"), reducedMotion() ? 200 : 1100);
  });
  // A returning merchant may already have named the shop: let them straight on.
  const named = useGame((s) => !!(s.state?.player.profile_set?.shop_name));
  useEffect(() => { if (named && !hung) arrival().to("wagon"); }, [named, hung]);
  return (
    <motion.div className="a2-arr__stage a2-arr__stage--face" {...sceneMotion()}>
      <div className="a2-arr__pipline">
        <img src={PIP.wink} alt="" />
        <Bubble text={hung ? "Oh, that is a handsome sign. Wait until you see what your wagon brought." : FACE_LINE} className="is-small" />
      </div>
      <div className={cx("a2-arr__card", hung && "is-hung")}>
        {ed.profile && <ShopSign ed={ed} merchant={merchant} compact />}
        <ProfileFields ed={ed} aptitude={aptitude} strip onEnter={() => ed.save()} />
        {ed.error && <p className="a2-profile__error" role="alert">{ed.error}</p>}
      </div>
      <div className="a2-arr__foot">
        <Btn variant="gold" size="lg" block busy={ed.busy || hung} disabled={!ed.canSave && !hung} onClick={() => ed.save()}>Hang the sign</Btn>
        <button type="button" className="a2-arr__later" onClick={() => { sfx.play("page"); arrival().to("wagon"); }}>I will name it later</button>
      </div>
    </motion.div>
  );
}

function Wagon() {
  const state = useGame((s) => s.state)!;
  const apt = state.player.aptitude;
  const good = state.goods.find((g) => g.id === apt);
  const name = good?.name ?? apt;
  const qty = Math.max(0, Number(state.inventory?.[apt]) || 0);
  const [phase, setPhase] = useState<"roll" | "count" | "ready">(reducedMotion() ? "ready" : "roll");
  const still = reducedMotion();
  const offline = useGame((s) => s.offline);
  const wid = useGame((s) => s.wid);
  // Pip can stock the shelf himself when the shop says what would sell: then the first customer is one tap away,
  // and the Market lesson waits until there is a reason to care about it.
  const [plan, setPlan] = useState<{ qty: number; tag: number } | null>(() => (offline && qty > 0 ? { qty: Math.min(14, qty), tag: Math.max(2, Math.round(Number((good as any)?.price) || 8)) } : null));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (offline || !wid) return;
    let alive = true;
    api.maybe("GET", `/worlds/${wid}/shop/front`).then((f: any) => {
      if (!alive || !f || (Array.isArray(f.shelves) && f.shelves.some((x: any) => Number(x?.qty) > 0))) return;
      const row = (Array.isArray(f.stockable) ? f.stockable : []).find((x: any) => x?.good_id === apt);
      const held = Number(row?.held) || 0, tag = Math.round(Number(row?.suggest?.tag) || Number(row?.rec?.suggest) || 0);   // Pip's one tag for the day, or no plan at all
      const n = Math.min(held, Math.round(Number(row?.suggest?.qty) || 14));
      if (n > 0 && tag > 0) setPlan({ qty: n, tag });
    }).catch(() => {});
    return () => { alive = false; };
  }, [offline, wid, apt]);
  const toMarket = () => { sfx.play("whoosh"); game().go("town"); arrival().to("guide"); };
  const toShop = async () => {
    if (!plan || busy) return;
    const a = arrival();
    if (!offline && !a.rehearsal && wid) {
      setBusy(true);
      try { await api.post(`/worlds/${wid}/shop`, { good_id: apt, price: plan.tag, qty: plan.qty }); await game().refresh(); }
      catch { setBusy(false); setPlan(null); toMarket(); return; }
    }
    sfx.play("bell"); haptic("success");
    a.shopFirst();
    game().go("shop");
    window.setTimeout(() => { if (game().place === "shop") usePerch.getState().say(SHOP_FIRST_LINE(plan.qty, plan.tag), 9000); }, 1100);
  };

  useEffect(() => {
    if (still) return;
    sfx.play("whoosh");
    const a = window.setTimeout(() => { setPhase("count"); sfx.play("thud"); haptic("heavy"); }, 1250);
    const b = window.setTimeout(() => { setPhase("ready"); sfx.play("fanfare"); haptic("success"); fx.confetti(); }, 2400);
    return () => { window.clearTimeout(a); window.clearTimeout(b); };
  }, [still]);

  return (
    <motion.div className="a2-arr__stage a2-arr__stage--wagon" {...sceneMotion()}>
      <div className="a2-arr__eyebrow">Your wagon has arrived</div>
      <div className="a2-arr__wagon">
        <motion.div className="a2-arr__cart"
                    initial={still ? false : { x: "130%", rotate: 3 }} animate={{ x: 0, rotate: 0 }}
                    transition={{ type: "spring", stiffness: 70, damping: 15, duration: 1.2 }}>
          <Art src="/assets/shopkit/cart.webp" />
        </motion.div>
        {!still && phase !== "roll" && Array.from({ length: 6 }, (_, i) => (
          <motion.span key={i} className="a2-arr__pop"
                       initial={{ opacity: 0, y: 0, x: 0, scale: 0.4 }}
                       animate={{ opacity: [0, 1, 1, 0], y: [-6, -90 - (i % 3) * 22, -70 - (i % 3) * 14], x: (i - 2.5) * 34, scale: [0.4, 1, 1] }}
                       transition={{ duration: 1.3, delay: i * 0.12, ease: "easeOut" }}>
            <GoodIcon good={apt} size={38} />
          </motion.span>
        ))}
      </div>
      <motion.div className="a2-arr__haul" initial={still ? false : { opacity: 0, scale: 0.7 }}
                  animate={{ opacity: phase === "roll" ? 0 : 1, scale: phase === "roll" ? 0.7 : 1 }}
                  transition={{ type: "spring", stiffness: 300, damping: 18 }}>
        <GoodIcon good={apt} size={52} />
        <b><RollNumber value={phase === "roll" ? 0 : qty} from={0} duration={1000} /></b>
        <span>{name}</span>
      </motion.div>
      <motion.div className="a2-arr__perks" initial={still ? false : { opacity: 0 }} animate={{ opacity: phase === "ready" ? 1 : 0 }}>
        <Tag tone="gold">3 for every 1 effort</Tag>
        <Tag tone="sage">{state.player.coins.toLocaleString()} coppers to start</Tag>
      </motion.div>
      <div className="a2-arr__pipline a2-arr__pipline--low" style={{ opacity: phase === "ready" ? 1 : 0 }}>
        <img src={PIP.cheer} alt="" />
        <Bubble key={plan ? "shop" : "market"} text={plan ? WAGON_SHOP_LINE(giftLine(apt, name), plan.qty, plan.tag) : WAGON_LINE(giftLine(apt, name))} className="is-small" />
      </div>
      <div className="a2-arr__foot">
        {plan ? (
          <>
            <Btn variant="gold" size="lg" block shine={phase === "ready"} disabled={phase !== "ready"} busy={busy} data-arrival="open-shop"
                 icon={<img src="/assets/ui/bell.png" alt="" style={{ width: 26, height: 26 }} />} onClick={toShop}>Open my shop</Btn>
            <button type="button" className="a2-arr__later" disabled={phase !== "ready" || busy} onClick={toMarket}>Show me the Market first</button>
          </>
        ) : (
          <Btn variant="gold" size="lg" block shine={phase === "ready"} disabled={phase !== "ready"} onClick={toMarket}>To the Market</Btn>
        )}
      </div>
    </motion.div>
  );
}

/* ───────── the guided first sale ───────── */

interface Target { el: Element | null; text: string; kind: "market" | "good" | "side" | "sell" | "find"; }

function pickTarget(place: string, apt: string, aptName: string): Target {
  // The first VISIBLE match (the nav rail and the desktop tabs both carry data-nav).
  const q = (s: string): Element | null =>
    Array.from(document.querySelectorAll(s)).find((e) => e.getClientRects().length > 0) ?? null;
  if (place !== "market") {
    const el = place === "town" ? q('.a2-spot[data-place="market"]') : q('[data-nav="market"]');
    return { el, kind: "market", text: (arrival().late ? GUIDE_LATE.market : GUIDE.market)(aptName.toLowerCase()) };
  }
  const sell = q('[data-arrival="sell-now"]');
  if (sell) return { el: sell, kind: "sell", text: pointerWords(GUIDE.sell) };
  const side = q('[data-arrival="sell-side"]');
  if (side && !q('[data-arrival="sell-side"].is-on, [data-arrival="sell-side"][aria-pressed="true"], [data-arrival="sell-side"][aria-selected="true"]')) {
    return { el: side, kind: "side", text: pointerWords(GUIDE.side) };
  }
  const good = q(`[data-arrival="good-${apt}"]`);
  if (good) return { el: good, kind: "good", text: GUIDE.good(aptName.toLowerCase()) };
  return { el: null, kind: "find", text: GUIDE.find(aptName.toLowerCase()) };
}

function Guide({ step }: { step: ArrivalStep }) {
  if (step === "guide") return <GuideCoach />;
  return <Finale step={step} />;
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

function GuideCoach() {
  const state = useGame((s) => s.state)!;
  const place = useGame((s) => s.place);
  const offline = useGame((s) => s.offline);
  const apt = state.player.aptitude;
  const aptName = state.goods.find((g) => g.id === apt)?.name ?? apt;
  const [target, setTarget] = useState<Target>(() => pickTarget(place, apt, aptName));
  // The DOM changes under us (a lane opens, a screen swaps): look again often, update only on change.
  useEffect(() => {
    const look = () => setTarget((prev) => {
      const next = pickTarget(useGame.getState().place, apt, aptName);
      return prev.el === next.el && prev.kind === next.kind ? prev : next;
    });
    look();
    const t = window.setInterval(look, 220);
    return () => window.clearInterval(t);
  }, [place, apt, aptName]);

  const late = useArrival((s) => s.late);
  // The late lesson is about the goods still in the wagon: once the wagon is empty (stocked, sold elsewhere), it stands down.
  const leftNow = useGame((s) => Number(s.state?.inventory?.[apt]) || 0);
  useEffect(() => {
    if (!late || leftNow > 0 || offline || arrival().rehearsal) return;
    const t = window.setTimeout(() => { if (arrival().step === "guide") arrival().finish(); }, 400);
    return () => window.clearTimeout(t);
  }, [late, leftNow, offline]);
  const rect = useRect(target.el);
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const onTop = rect ? rect.top + rect.height / 2 > vh * 0.52 : false;
  const stepNo = target.kind === "market" ? 1 : target.kind === "sell" ? 3 : 2;
  const pad = target.kind === "market" && place === "town" ? 4 : 8;
  const radius = target.kind === "market" && place === "town" ? "50%" : "18px";

  useEffect(() => { sfx.play("pop"); }, [target.kind]);

  const hole = rect && (
    <div className="a2-arr__hole" style={{
      left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2, borderRadius: radius,
    }} />
  );

  return createPortal(
    <div className="a2 a2-coach-layer" data-kind={target.kind}>
      {hole}
      <motion.div key={target.kind} className={cx("a2-coach", onTop ? "is-top" : "is-bottom")}
                  initial={reducedMotion() ? false : { opacity: 0, y: onTop ? -16 : 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ type: "spring", stiffness: 320, damping: 24 }}>
        <img className="a2-coach__pip" src={PIP.point} alt="" />
        <div className="a2-coach__body">
          <span className="a2-coach__step">{late ? "Selling at the Market" : "Your first sale"} · {stepNo} of 3</span>
          <p>{target.text}</p>
          {offline && (
            <button type="button" className="a2-coach__lab" onClick={() => arrival().noteSale({ coins: 24, good: apt, qty: 3 })}>Pretend I sold</button>
          )}
        </div>
        <button type="button" className="a2-coach__skip" onClick={() => { sfx.play("page"); arrival().finish(); }}>Skip</button>
      </motion.div>
    </div>,
    document.body,
  );
}

function Finale({ step }: { step: ArrivalStep }) {
  const sale = useArrival((s) => s.sale);
  const late = useArrival((s) => s.late);
  const state = useGame((s) => s.state)!;
  const signals = useGame((s) => s.signals);
  const crierSeen = useGame((s) => s.crierSeenDay);
  const ev = useMemo(() => errandsOf(state, signals, crierSeen), [state, signals, crierSeen]);
  // The list can lag the server's count by a refresh: when the count says all are done, every tick is on.
  const allDone = ev.claimed || (ev.of > 0 && ev.done >= ev.of) || (!!state.errands?.of && (state.errands.done ?? 0) >= state.errands.of) || !!state.errands?.claimed;
  const errands = useMemo(() => ev.items.slice(0, 3).map((e) => (allDone && !e.done ? { ...e, done: true } : e)), [ev, allDone]);
  // The welcome introduces the errands and the chest: after they are done it has nothing to introduce.
  const welcomeOwed = !allDone;
  const first = errands.find((e) => !e.done && e.place && resolvePlace(String(e.place)) !== "town");
  const coins = sale?.coins ?? 0;
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (step !== "cheer") return;
    sfx.play("success"); haptic("success"); fx.confetti();
    const t = window.setTimeout(() => fx.burst({ at: box.current, n: 16, dist: 110 }), 200);
    return () => window.clearTimeout(t);
  }, [step]);

  // Picked up at the welcome (a reload) after the errands were done: there is nothing left to welcome them to.
  const rehearsal = useArrival((s) => s.rehearsal);
  const stale = step === "end" && !welcomeOwed && !rehearsal;
  useEffect(() => { if (stale) arrival().finish(); }, [stale]);
  if (stale) return null;

  if (step === "cheer") {
    return createPortal(
      <div className="a2 a2-coach-layer is-cheer">
        <motion.div ref={box} className="a2-coach a2-coach--big is-bottom"
                    initial={reducedMotion() ? false : { opacity: 0, y: 40, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={{ type: "spring", stiffness: 260, damping: 20 }}>
          <img className="a2-coach__pip" src={PIP.cheer} alt="" />
          <div className="a2-coach__body">
            <span className="a2-coach__step">{late ? "Sold at the Market" : "First sale"}</span>
            <b className="a2-coach__coins"><img src="/assets/ui/coin.png" alt="" /><RollNumber value={coins} from={0} duration={900} /></b>
            <p>{late ? GUIDE_LATE.cheer : CHEER_LINE(coins)}</p>
            {welcomeOwed
              ? <Btn variant="gold" block size="lg" shine onClick={() => { sfx.play("page"); arrival().to("end"); }}>What next?</Btn>
              : <Btn variant="gold" block size="lg" shine onClick={() => { sfx.play("page"); arrival().finish(); }}>Back to town</Btn>}
          </div>
        </motion.div>
      </div>,
      document.body,
    );
  }

  const go = (p: string) => { sfx.play("whoosh"); arrival().finish(); game().go(p); };
  return createPortal(
    <div className="a2 a2-coach-layer is-end">
      <motion.div className="a2-coach a2-coach--big is-bottom"
                  initial={reducedMotion() ? false : { opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }}
                  transition={{ type: "spring", stiffness: 260, damping: 24 }}>
        <img className="a2-coach__pip" src={PIP.wink} alt="" />
        <div className="a2-coach__body">
          <span className="a2-coach__step">Welcome aboard</span>
          <p>{END_LINE}</p>
          {errands.length > 0 && (
            <ul className="a2-coach__errands">
              {errands.map((e) => (
                <li key={e.id}><span className="a2-coach__tick">{e.done ? <Icon.check /> : null}</span>{e.title}</li>
              ))}
            </ul>
          )}
          <div className="a2-coach__btns">
            <Btn variant="gold" size="lg" block shine onClick={() => go("shop")}>Stock my shop</Btn>
            <Btn variant="paper" block onClick={() => { sfx.play("page"); arrival().finish(); if (first) game().go(first.place as string); else game().go("town"); }}>
              {first ? "Start an errand" : "Look around town"}
            </Btn>
          </div>
        </div>
      </motion.div>
    </div>,
    document.body,
  );
}
