/* The Shop Rush: sixty seconds behind your own counter. Every beat is the
   server's: it deals the customer, decides the sale and sends the next face.
   This screen only performs it. Budgets are never known here until the
   reveal; a slow answer shows a busy bell, a dropped line offers a retry and
   then catches up with whatever the server settled. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { Coin, cx, Icon, IconBtn, Portrait } from "../../../ui";
import { portraitUrl } from "../../model";
import { game } from "../../store";
import { errorLine, isDropped, isStale, shopApi } from "./api";
import { pieceArt, spotOf } from "./kit";
import { Pile } from "./Stock";
import { useHold } from "./TagRuler";
import type { ActResponse, Customer, Reveal, Rival, RushAction, RushShelf, RushStart } from "./types";
import { count, firstName, fmt, goodName, snap, stepFor, unit } from "./words";

type Phase = "banner" | "enter" | "wait" | "sending" | "result" | "idle" | "closing" | "counting" | "dropped";
type Emote = { kind: "offer" | "steal" | "happy" | "grumble" | "walk" | "rival"; text: string } | null;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? Math.min(ms, 120) : ms));

/** Text that types itself out, the way a customer talks. */
function useTyped(text: string): string {
  const [n, setN] = useState(text.length);
  useEffect(() => {
    if (reducedMotion() || !text) { setN(text.length); return; }
    setN(0);
    const t = window.setInterval(() => setN((k) => { if (k >= text.length) { clearInterval(t); return k; } return k + 2; }), 22);
    return () => clearInterval(t);
  }, [text]);
  return text.slice(0, n);
}

function HaggleBtn({ tone, label, price, hot, onPress, disabled }: {
  tone: "take" | "meet" | "firm"; label: string; price: number; hot?: string; onPress: () => void; disabled?: boolean;
}) {
  return (
    <button type="button" className={cx("a2-rush__hag", `a2-rush__hag--${tone}`)} disabled={disabled}
            onPointerDown={() => { if (!disabled) { sfx.play("press"); haptic("press"); } }} onClick={onPress}>
      <small>{label}</small>
      <b className="a2-num"><Coin size={20} />{fmt(price)}</b>
      {hot && <kbd>{hot}</kbd>}
    </button>
  );
}

export function Rush({ start, equipped, rivals, onDone, onLeave }: {
  start: RushStart;
  /** equipped kit pieces, so the cat and the awning are at the counter too */
  equipped: { id: string; asset?: string | null }[];
  /** classmates' tags by good, for the line under the tag */
  rivals: Record<string, Rival[]>;
  onDone: (reveal: Reveal, sessionId: string) => void;
  /** step away without closing: the session stays open on the server */
  onLeave: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("banner");
  const [cust, setCust] = useState<Customer | null>(null);
  const [gone, setGone] = useState<"" | "sold" | "walk">("");
  const [line, setLine] = useState("");
  const [emote, setEmote] = useState<Emote>(null);
  const [banner, setBanner] = useState<{ t: string; s?: string } | null>({ t: start.resumed ? "Back at the counter" : "Open!", s: start.resumed ? "" : "Here they come" });
  const [shelves, setShelves] = useState<RushShelf[]>(start.shelves);
  const [streak, setStreak] = useState(start.streak ?? 0);
  const [stars, setStars] = useState(start.stars ?? 0);
  const [take, setTake] = useState(start.revenue ?? 0);
  const [left, setLeft] = useState(Math.ceil(start.remaining_s ?? start.duration_s));
  const [trail, setTrail] = useState<{ name: string; portrait?: string | null; ok: boolean }[]>([]);
  const [pending, setPending] = useState<{ good_id: string; price: number } | null>(null);
  const [slow, setSlow] = useState(false);
  const [patience, setPatience] = useState<{ key: number; ms: number } | null>(null);
  const [problem, setProblem] = useState("");
  const [dearRun, setDearRun] = useState(0);
  const [last, setLast] = useState<{ sold: boolean; coins: number; tip: number; qty: number; good: string; timedOut: boolean } | null>(null);

  const refs = {
    scene: useRef<HTMLDivElement>(null), cust: useRef<HTMLImageElement>(null), pile: useRef<HTMLDivElement>(null),
    bell: useRef<HTMLImageElement>(null), streak: useRef<HTMLSpanElement>(null), stars: useRef<HTMLSpanElement>(null),
  };
  const live = useRef({
    alive: true, phase: "banner" as Phase, cust: null as Customer | null, deadline: Date.now() + (start.remaining_s ?? start.duration_s) * 1000,
    pending: null as { good_id: string; price: number } | null, lastAct: null as { i: number; action: RushAction } | null,
    patienceT: 0, lastCall: false, closing: false, streak: start.streak ?? 0, stars: start.stars ?? 0, served: 0,
  });
  const L = live.current;
  const phaseTo = (p: Phase) => { L.phase = p; setPhase(p); };

  const fast = () => L.deadline - Date.now() < 10_000;

  /* ───────── the clock ───────── */

  const finish = useCallback(async (why?: string) => {
    if (L.closing) return;
    L.closing = true;
    clearTimeout(L.patienceT);
    setPatience(null);
    phaseTo("closing");
    setEmote(null);
    setBanner(why === "sold_out" ? { t: "Sold out!", s: "Every shelf is bare" } : why === "no_more" ? { t: "That is everyone", s: "The street has gone quiet" } : { t: "Closing bell", s: "Shutters down" });
    sfx.play("bell"); haptic("heavy");
    if (why === "sold_out") fx.confetti();
    setTimeout(() => L.alive && sfx.play("bell"), 320);
    await sleep(1300);
    if (!L.alive) return;
    setBanner(null);
    phaseTo("counting");
    for (let attempt = 0; L.alive; attempt++) {
      try {
        const reveal = await shopApi().rushFinish(start.session_id);
        if (L.alive) onDone(reveal, start.session_id);
        return;
      } catch (e) {
        if (attempt >= 2) { setProblem(errorLine(e, "The till would not add up. Try once more.")); phaseTo("dropped"); L.closing = false; return; }
        await sleep(700 * (attempt + 1));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start.session_id, onDone]);

  useEffect(() => {
    const t = window.setInterval(() => {
      const s = Math.max(0, Math.ceil((L.deadline - Date.now()) / 1000));
      setLeft((prev) => {
        if (s !== prev && s <= 10 && s > 0 && !L.closing) sfx.play("tick");
        return s;
      });
      if (s <= 10 && !L.lastCall && s > 0 && !L.closing) {
        L.lastCall = true;
        sfx.play("chime"); haptic("press");
        fx.floatText({ at: refs.scene.current, text: "Last call!", tone: "star" });
      }
      if (s <= 0 && !L.closing && (L.phase === "wait" || L.phase === "idle" || L.phase === "enter" || L.phase === "banner")) finish("bell");
    }, 200);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finish]);

  /* ───────── a customer walks in ───────── */

  const enter = useCallback(async (c: Customer) => {
    if (!L.alive || L.closing) return;
    L.cust = c;
    setGone("");
    setCust(c);
    setEmote(null);
    setLine(c.opening.line);
    phaseTo("enter");
    sfx.play("pop");
    await sleep(fast() ? 240 : 420);
    if (!L.alive || L.closing) return;
    const o = c.opening;
    if (o.kind === "offer" && o.offer != null) { setEmote({ kind: "offer", text: `${o.offer}?` }); sfx.play("coo"); }
    else if (o.kind === "rival" && o.rival) { setEmote({ kind: "rival", text: `${o.rival.price}?` }); sfx.play("coo"); }
    else if (o.kind === "buy" && o.mood === "steal") setEmote({ kind: "steal", text: "A steal!" });
    if (o.kind === "walk") {
      // too dear to even haggle: nothing to decide, it just stings
      setEmote({ kind: "walk", text: "Too dear" });
      setDearRun((n) => n + 1);
      sfx.play("thud"); setTimeout(() => L.alive && sfx.play("sad"), 90); haptic("error");
      fx.shake(refs.scene.current);
      phaseTo("wait");
      await sleep(fast() ? 700 : 1300);
      if (L.alive && !L.closing && L.cust === c) send("next", true);
      return;
    }
    setDearRun(0);
    phaseTo("wait");
    const ms = c.patience_s * 1000;
    setPatience({ key: c.i, ms });
    clearTimeout(L.patienceT);
    L.patienceT = window.setTimeout(() => { if (L.alive && L.phase === "wait" && L.cust === c) send("next", true); }, ms);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ───────── performing what the server decided ───────── */

  const perform = async (r: ActResponse, c: Customer, timedOut: boolean) => {
    const x = r.result;
    if (r.shelves.length) setShelves(r.shelves);
    // the bell had already rung on the server: nothing was settled, close up
    if (!x) { setCust(null); setEmote(null); L.cust = null; finish(r.reason ?? "bell"); return; }
    if (r.remaining_s != null) L.deadline = Date.now() + r.remaining_s * 1000;
    setLast({ sold: x.sold, coins: x.coins, tip: x.tip, qty: x.qty, good: c.good_id, timedOut });
    phaseTo("result");
    setPatience(null);
    setLine(x.line || (x.sold ? "Thank you kindly." : "Good day."));
    const custEl = refs.cust.current;
    if (x.sold) {
      const big = x.qty > 1 || x.coins >= 400;
      refs.bell.current?.animate([{ transform: "rotate(0)" }, { transform: "rotate(-16deg)" }, { transform: "rotate(12deg)" }, { transform: "rotate(-6deg)" }, { transform: "rotate(0)" }], { duration: 380 });
      fx.fly({ src: `/assets/goods/${c.good_id}.png`, from: refs.pile.current, to: custEl, n: Math.min(x.qty, 5), size: 38, dur: 300, arc: 46, stagger: 70, spin: -30 });
      setEmote({ kind: x.mood === "walk" ? "happy" : x.mood, text: x.mood === "steal" ? "A steal!" : x.mood === "grumble" ? "Pricey..." : "Fair price" });
      sfx.play(big ? "ching" : "coins");
      haptic("success");
      fx.burst({ at: custEl, n: big ? 24 : x.mood === "steal" ? 16 : 10, dist: big ? 110 : 74, kind: "spark" });
      fx.coins({ from: custEl, amount: x.coins });
      if (x.tip > 0) setTimeout(() => L.alive && fx.floatText({ at: custEl, text: `+${x.tip} tip`, tone: "note", dy: -86 }), 260);
      setTake((t) => t + x.coins);
      const starred = r.star ?? r.stars > L.stars;
      if (starred) {
        setTimeout(() => {
          if (!L.alive) return;
          fx.fly({ src: "/assets/ui/icon_star.png", from: refs.streak.current ?? custEl, to: refs.stars.current, n: 1, size: 26, dur: 480, arc: 30, spread: 0, onDone: () => { sfx.play("star"); fx.ring({ at: refs.stars.current }); setStars(r.stars); } });
        }, 240);
      } else setStars(r.stars);
      L.stars = r.stars;
      void game().refresh();
    } else {
      setEmote({ kind: "walk", text: timedOut ? "Hmph!" : "Too dear" });
      // a customer who walked in already shaking their head has had their sting
      if (c.opening.kind !== "walk") { sfx.play("thud"); setTimeout(() => L.alive && sfx.play("sad"), 90); haptic("error"); fx.shake(refs.scene.current); }
      fx.burst({ at: custEl, n: 8, dist: 44, kind: "dot", colors: ["#b9ab97", "#d7cab3", "#8b7a66"], dur: 500 });
      if (L.streak >= 2 && r.streak < L.streak) fx.floatText({ at: refs.streak.current ?? custEl, text: "streak lost", tone: "loss", dy: 30, dur: 900 });
    }
    L.streak = r.streak;
    setStreak(r.streak);
    setTrail((t) => [...t, { name: c.name, portrait: c.portrait, ok: x.sold }]);
    L.served += 1;
    await sleep(x.sold ? (fast() ? 560 : 780) : fast() ? 460 : 640);
    if (!L.alive) return;
    setGone(x.sold ? "sold" : "walk");
    await sleep(fast() ? 200 : 300);
    if (!L.alive) return;
    setCust(null);
    setEmote(null);
    L.cust = null;
    if (r.done || !r.customer) { finish(r.reason ?? (L.deadline <= Date.now() ? "bell" : "no_more")); return; }
    if (L.deadline <= Date.now()) { finish("bell"); return; }
    phaseTo("idle");
    await sleep(fast() ? 140 : 320);
    enter(r.customer);
  };

  /** Ask the server where the rush stands and pick up from there. */
  const resync = async () => {
    try {
      const s = await shopApi().rushStart();
      if (!L.alive) return;
      if (s.session_id !== start.session_id || !s.customer) { finish(); return; }
      setShelves(s.shelves);
      setStreak(s.streak ?? 0); L.streak = s.streak ?? 0;
      setStars(s.stars ?? 0); L.stars = s.stars ?? 0;
      if (s.revenue != null) setTake(s.revenue);
      if (s.remaining_s != null) L.deadline = Date.now() + s.remaining_s * 1000;
      void game().refresh();
      enter(s.customer);
    } catch {
      if (L.alive) finish();
    }
  };

  const send = async (action: RushAction, timedOut = false, retry = false) => {
    const c = L.cust;
    if (!c || L.closing || (!retry && L.phase !== "wait")) return;
    clearTimeout(L.patienceT);
    phaseTo("sending");
    setProblem("");
    L.lastAct = { i: c.i, action };
    const tag = L.pending ?? undefined;
    const slowT = window.setTimeout(() => L.alive && setSlow(true), 650);
    try {
      const r = await shopApi().rushAct({ session_id: start.session_id, i: c.i, action, tag });
      clearTimeout(slowT); setSlow(false);
      if (!L.alive) return;
      if (tag && L.pending === tag) { L.pending = null; setPending(null); }
      await perform(r, c, timedOut);
    } catch (e) {
      clearTimeout(slowT); setSlow(false);
      if (!L.alive) return;
      if (isDropped(e)) {
        if (!retry) { await sleep(900); if (L.alive) send(action, timedOut, true); return; }
        setProblem(errorLine(e));
        phaseTo("dropped");
        sfx.play("deny");
        return;
      }
      if (isStale(e)) { await resync(); return; }
      game().notify({ message: errorLine(e), tone: "error" });
      phaseTo("wait");
    }
  };

  const retry = () => {
    if (L.cust && L.lastAct) send(L.lastAct.action, false, true);
    else finish();
  };

  /* ───────── start, stop ───────── */

  useEffect(() => {
    L.alive = true;
    sfx.play("bell"); haptic("heavy");
    (async () => {
      await sleep(start.resumed ? 700 : 1050);
      if (!L.alive) return;
      setBanner(null);
      if (start.customer) enter(start.customer); else finish("no_more");
    })();
    return () => { L.alive = false; clearTimeout(L.patienceT); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* keys: space rings, 1 2 3 haggle */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (L.phase !== "wait" || !L.cust || e.repeat || e.metaKey || e.ctrlKey) return;
      const k = L.cust.opening.kind;
      if (k === "buy" && (e.key === " " || e.key === "Enter")) { e.preventDefault(); ring(); }
      else if (k === "offer" || k === "rival") {
        if (e.key === "1") send(k === "rival" ? "match" : "take");
        if (e.key === "2") send("halfway");
        if (e.key === "3") send("firm");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ring = () => {
    if (L.phase !== "wait") return;
    sfx.play("bell"); haptic("press");
    refs.bell.current?.animate([{ transform: "translateY(0) scale(1)" }, { transform: "translateY(5px) scale(.94)" }, { transform: "translateY(0) scale(1)" }], { duration: 160 });
    send("ring");
  };

  /* ───────── the tag, live between customers ───────── */

  const good = cust?.good_id ?? shelves.find((s) => s.qty > 0)?.good_id ?? shelves[0]?.good_id ?? "bread";
  const shelf = shelves.find((s) => s.good_id === good);
  const shownTag = pending?.good_id === good ? pending.price : shelf?.price ?? 0;
  const step = stepFor(shownTag || 10);
  const setTag = (v: number) => {
    const price = Math.max(step, snap(v, step));
    if (price === shownTag) return;
    sfx.play("tick"); haptic("tick");
    const p = price === shelf?.price ? null : { good_id: good, price };
    L.pending = p; setPending(p);
  };
  const down = useHold(() => setTag(shownTag - step));
  const up = useHold(() => setTag(shownTag + step));
  const cheapest = (rivals[good] ?? [])[0];

  const typed = useTyped(line);
  const o = cust?.opening;
  const waiting = phase === "wait";
  const qty = cust ? Math.max(1, cust.qty) : 1;
  const tagNow = shelf?.price ?? 0;
  const mid = o?.halfway ?? (o?.offer != null ? snap((o.offer + tagNow) / 2, stepFor(tagNow || 10)) : 0);
  const has = (spot: string) => equipped.find((p) => spotOf(p.id, p.asset) === spot);
  const awning = has("awning"), cat = has("pet"), lantern = has("doorside"), bunting = has("eaves");
  const totalLeft = shelves.reduce((n, s) => n + s.qty, 0);
  const mm = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  return (
    <div className={cx("a2-rush", left <= 10 && phase !== "counting" && "is-last")} data-phase={phase}>
      <div className="a2-rush__scene" ref={refs.scene}>
        {/* the painting is a square "world"; everything in the shop is placed on it in its own units */}
        <div className="a2-rush__world">
          <img className="a2-rush__bg" src="/assets/scenes/shop_counter_square.webp" alt="" draggable={false} />
          {awning && <img className="a2-rush__awning" src={pieceArt(awning.id, awning.asset)} alt="" />}
          {lantern && <span className="a2-rush__lantern"><i /><img src={pieceArt(lantern.id, lantern.asset)} alt="" /></span>}

          {cust && (
            <div className={cx("a2-rush__cust", gone && `is-${gone}`, cust.portrait?.includes("child") && "a2-rush__cust--small")} key={`c${cust.i}`}>
              <div className={cx("a2-rush__hop", phase === "result" && !gone && (emote?.kind === "walk" ? "is-huff" : "is-hop"))}>
                <img ref={refs.cust} src={portraitUrl(cust.portrait)} alt={cust.name} draggable={false}
                     onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />
              </div>
            </div>
          )}

          {/* the same painting again, with the doorway cut out, so the customer stands behind the counter */}
          <img className="a2-rush__fg" src="/assets/scenes/shop_counter_square.webp" alt="" draggable={false} />
          {bunting && <img className="a2-rush__bunting" src={pieceArt(bunting.id, bunting.asset)} alt="" />}

          <div className="a2-rush__tagwrap" key={`t${shownTag}`}>
            <span className={cx("a2-rush__pricetag", pending && "is-pending")}><Coin size={16} /><b className="a2-num">{shownTag}</b></span>
          </div>
          <div className="a2-rush__pile" ref={refs.pile}>
            <Pile good={good} n={shelf?.qty ?? 0} max={14} size={36} />
            <span className="a2-rush__left a2-num" key={shelf?.qty}>{shelf?.qty ?? 0}</span>
            {(shelf?.qty ?? 0) === 0 && <span className="a2-rush__soldout">Sold out</span>}
          </div>
          {cat && <img className="a2-rush__cat" src={pieceArt(cat.id, cat.asset)} alt="" />}

          {emote && cust && !gone && (
            <div className={cx("a2-rush__emote", `a2-rush__emote--${emote.kind}`)} key={`e${cust.i}${emote.kind}${emote.text}`}>
              {emote.kind === "rival" && o?.rival && <Portrait name={o.rival.name} src={portraitUrl(o.rival.portrait)} size={26} />}
              {(emote.kind === "offer" || emote.kind === "rival") && <Coin size={20} />}
              <span>{emote.text}</span>
            </div>
          )}
          <span className={cx("a2-rush__streak", streak >= 2 && "is-on")} ref={refs.streak} key={`s${streak}`}>
            <img src="/assets/ui/icon_flame.png" alt="" /><small>Streak</small><b className="a2-num">{streak}</b>
          </span>
          {banner && (
            <div className="a2-rush__banner" key={`b${banner.t}`}>
              <b>{banner.t}</b>
              {banner.s && <span>{banner.s}</span>}
            </div>
          )}
        </div>

        <div className="a2-rush__top">
          <IconBtn label="Step away from the counter" icon={<Icon.back />} onClick={onLeave} />
          <span className="a2-rush__clock" aria-label={`${left} seconds left`}>
            <i style={{ transform: `scaleX(${Math.max(0, Math.min(1, left / Math.max(1, start.duration_s)))})` }} />
            <Icon.clock /><b className="a2-num">{mm}</b>
          </span>
          <span className="a2-rush__stars" ref={refs.stars} key={stars}><img src="/assets/ui/icon_star.png" alt="" /><b className="a2-num">{stars}</b></span>
        </div>
      </div>

      <div className="a2-rush__panel a2-parchment">
        <div className={cx("a2-rush__say", !cust && "is-empty")}>
          {cust ? (
            <>
              <div className="a2-rush__who">
                <b>{cust.name}</b>
                <span className={cx("a2-rush__chip", `a2-rush__chip--${cust.type}`)}>{cust.qty > 1 ? `Wants ${cust.qty}` : cust.type_label}</span>
                <span className="a2-spacer" />
                <span className="a2-rush__wants"><img src={`/assets/goods/${cust.good_id}.png`} alt="" />{count(cust.good_id, cust.qty)}</span>
              </div>
              <p>{typed || " "}</p>
            </>
          ) : (
            <>
              <div className="a2-rush__who"><b>{phase === "counting" ? "Counting the till" : phase === "closing" ? "That is the bell" : "Your counter"}</b></div>
              <p>{phase === "counting" ? "Every copper, twice." : phase === "closing" ? "Shutters down. Let us see how you did." : phase === "banner" ? "Doors open. Here they come!" : "Who is next?"}</p>
            </>
          )}
        </div>

        <div className="a2-rush__patience" aria-hidden>
          {patience && <i key={patience.key} className={cx(phase !== "wait" && "is-held")} style={{ animationDuration: `${patience.ms}ms` }} />}
        </div>

        <div className="a2-rush__act">
          {phase === "dropped" ? (
            <div className="a2-rush__dropped">
              <b>{problem || "The line to town dropped."}</b>
              <span>Nothing is lost. The town keeps the till.</span>
              <button type="button" className="a2-rush__retry" onClick={() => { sfx.play("tap"); retry(); }}>Try again</button>
            </div>
          ) : cust && o && (waiting || phase === "sending") && o.kind === "buy" ? (
            <button type="button" className={cx("a2-rush__ring", phase === "sending" && "is-busy")} disabled={!waiting} onClick={ring}>
              <img ref={refs.bell} src="/assets/ui/bell.png" alt="" draggable={false} />
              <span>
                <small>{slow ? "Ringing it up..." : qty > 1 ? `Ring up ${count(cust.good_id, qty)}` : "Ring it up"}</small>
                <b className="a2-num"><Coin size={30} />{fmt(tagNow * qty)}</b>
              </span>
            </button>
          ) : cust && o && (waiting || phase === "sending") && (o.kind === "offer" || o.kind === "rival") && o.offer != null ? (
            <div className={cx("a2-rush__hags", phase === "sending" && "is-busy")}>
              <HaggleBtn tone="take" label={o.kind === "rival" ? "Match it" : "Take it"} price={o.offer} hot="1" disabled={!waiting}
                         onPress={() => send(o.kind === "rival" ? "match" : "take")} />
              <HaggleBtn tone="meet" label="Meet halfway" price={mid} hot="2" disabled={!waiting} onPress={() => send("halfway")} />
              <HaggleBtn tone="firm" label="Hold firm" price={tagNow} hot="3" disabled={!waiting} onPress={() => send("firm")} />
            </div>
          ) : cust && o?.kind === "walk" && (waiting || phase === "sending" || phase === "result") ? (
            <div className="a2-rush__res is-walk" key={`dear${cust.i}`}>
              <small>Too dear for {firstName(cust.name)}</small>
              <b>No sale</b>
              <em>{dearRun >= 2 ? "That is a few in a row. Your tag is scaring them off." : `${firstName(cust.name)} would not pay ${fmt(tagNow)}.`}</em>
            </div>
          ) : phase === "result" && last ? (
            <div className={cx("a2-rush__res", last.sold ? "is-sold" : "is-walk")} key={trail.length}>
              {last.sold ? (
                <>
                  <small>Sold {count(last.good, last.qty)}</small>
                  <b className="a2-num"><Coin size={30} />+{fmt(last.coins)}</b>
                  {last.tip > 0 && <em>and a {last.tip} tip</em>}
                </>
              ) : (
                <>
                  <small>{last.timedOut ? "Tired of waiting" : "Walked out"}</small>
                  <b>No sale</b>
                  {streak === 0 && trail.length > 0 && <em>The streak starts over</em>}
                </>
              )}
            </div>
          ) : (
            <div className="a2-rush__idle">
              <span>{phase === "counting" ? "Counting the till" : phase === "closing" ? "Closing up" : cust && o?.kind === "walk" ? `${firstName(cust.name)} will not pay ${tagNow}` : phase === "result" ? (take > 0 ? `${fmt(take)} in the till` : "Next customer") : "Next customer"}</span>
              {phase !== "result" && <em><i /><i /><i /></em>}
            </div>
          )}
        </div>

        <div className="a2-rush__tagrow">
          <div className="a2-grow">
            <span className="a2-eyebrow">Your {goodName(good).toLowerCase()} tag</span>
            <span className="a2-rush__rival">
              {pending ? <em>From the next customer on</em>
                : dearRun >= 2 ? <em className="a2-rush__nudge">Try a lower tag</em>
                : cheapest ? <span className="a2-rush__rname">{cheapest.name} sells at <b>{cheapest.price}</b></span>
                  : <>Priced per {unit(good)}</>}
            </span>
          </div>
          <button type="button" className={cx("a2-tagstep__knob a2-tagstep__knob--sm", dearRun >= 2 && !pending && "is-nudge")} aria-label="Lower the price" {...down}><Icon.minus /></button>
          <span className={cx("a2-rush__tagnum", pending && "is-pending")} key={shownTag}><Coin size={20} /><b className="a2-num">{shownTag}</b></span>
          <button type="button" className="a2-tagstep__knob a2-tagstep__knob--sm" aria-label="Raise the price" {...up}><Icon.plus /></button>
        </div>

        <div className="a2-rush__foot">
          <span className="a2-rush__trail">
            {trail.slice(-9).map((t, i) => <Portrait key={`${t.name}${i}`} name={t.name} src={portraitUrl(t.portrait)} size={24} className={t.ok ? "" : "is-lost"} />)}
          </span>
          <span className="a2-small"><b>{totalLeft}</b> left on the shelves</span>
        </div>
      </div>
    </div>
  );
}
