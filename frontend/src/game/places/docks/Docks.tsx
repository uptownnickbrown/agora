/* The Docks: docks_water.webp as a toy. Hold the cast button and let go in the
   green, wait for the nibbles, set the hook when the bobber dunks, hold to
   reel, turn the catch over, keep it or let it go. The harbour gauge, the
   day's named hauls and your catch book sit beside (desktop) or under (phone)
   the water.

   The server decides every catch before the bobber lands; the strike and the
   reel are show. All the state lives in angler.ts (one machine). This file
   is layout, the pad, and the wiring to the store. */
import { holdMoments } from "../../moments/hold";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { ApiError } from "../../../api";
import { Art, Btn, cx, Icon, IconBtn, Loading, Paper, useIsDesktop } from "../../../ui";
import { game, useGame } from "../../store";
import { Angler, sweetSpot, useAngler } from "./angler";
import { docksApi, errorLine } from "./api";
import { CatchCard } from "./CatchCard";
import { Gauge, Hauls, Stewards, Today } from "./Harbour";
import { Book } from "./Log";
import { Stage } from "./Stage";
import type { CastResult, DocksState, Harbour, ReleaseResult, Water } from "./types";
import { BAND_LINE, BAND_NAME, oddsLine, WATER_TAG } from "./words";
import "./docks.css";

export type DocksView = "home" | "wait" | "strike" | "reel" | "haul" | "trophy" | "miss" | "book" | "harbour";

const LegacyDocks = React.lazy(() => import("../legacy").then((m) => ({ default: m.DocksPlace })));

/* ───────── the cast pad ───────── */

const R = 44, C = 2 * Math.PI * R;
const CHARGE_MS = 1150;

function CastPad({ a, disabled, label, onTapNoCast }: { a: Angler; disabled: boolean; label: string; onTapNoCast: () => void }) {
  const ringRef = useRef<SVGCircleElement>(null);
  const padRef = useRef<HTMLButtonElement>(null);
  const mode = useRef<"" | "charge" | "tap" | "reel">("");
  const raf = useRef(0);
  const aRef = useRef(a);
  aRef.current = a;

  const stopLoop = () => { if (raf.current) cancelAnimationFrame(raf.current); raf.current = 0; };

  const loop = useCallback((t0: number) => {
    const tick = (now: number) => {
      const cur = aRef.current;
      let p = 0;
      if (cur.phase === "charging") {
        const t = ((now - t0) % (CHARGE_MS * 2)) / CHARGE_MS;
        p = t < 1 ? t : 2 - t;
        cur.charge.current = p;
      } else if (cur.phase === "reel") p = cur.progress.current;
      else if (cur.phase === "strike") p = 1;
      if (ringRef.current) {
        ringRef.current.style.strokeDashoffset = String(C * (1 - p));
        ringRef.current.classList.toggle("is-sweet", cur.phase === "charging" && p >= sweetSpot[0] && p <= sweetSpot[1]);
      }
      if (cur.phase === "charging" || cur.phase === "reel") raf.current = requestAnimationFrame(tick);
    };
    stopLoop();
    raf.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => () => stopLoop(), []);
  useEffect(() => {
    if (a.phase === "reel") loop(performance.now());
    if (a.phase === "idle" || a.phase === "result" || a.phase === "casting" || a.phase === "waiting") {
      stopLoop();
      if (ringRef.current) { ringRef.current.style.strokeDashoffset = String(C); ringRef.current.classList.remove("is-sweet"); }
    }
  }, [a.phase, loop]);

  const down = () => {
    const ph = aRef.current.phase;
    if (ph === "idle" || ph === "result") {
      if (disabled) { onTapNoCast(); return; }
      if (aRef.current.pressStart()) { mode.current = "charge"; loop(performance.now()); }
    } else if (ph === "waiting" || ph === "strike") { mode.current = "tap"; aRef.current.tap(); }
    else if (ph === "reel") { mode.current = "reel"; aRef.current.hold(true); }
  };
  const up = () => {
    const m = mode.current;
    mode.current = "";
    if (m === "charge") aRef.current.pressEnd(aRef.current.charge.current);
    else if (m === "reel") aRef.current.hold(false);
  };

  // Space does what a thumb does.
  useEffect(() => {
    let isDown = false;
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
    const kd = (e: KeyboardEvent) => { if (e.code !== "Space" || e.repeat || isDown || typing(e.target)) return; if ((e.target as HTMLElement)?.closest?.("button") && e.target !== padRef.current) return; e.preventDefault(); isDown = true; down(); };
    const ku = (e: KeyboardEvent) => { if (e.code !== "Space" || !isDown) return; isDown = false; up(); };
    window.addEventListener("keydown", kd); window.addEventListener("keyup", ku);
    return () => { window.removeEventListener("keydown", kd); window.removeEventListener("keyup", ku); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  const sweetLen = (sweetSpot[1] - sweetSpot[0]) * C;
  return (
    <button
      ref={padRef}
      type="button"
      className={cx("a2-dk__pad", `is-${a.phase}`, disabled && (a.phase === "idle" || a.phase === "result") && "is-off")}
      style={{ "--strike": `${a.cast?.strike_ms ?? 750}ms` } as React.CSSProperties}
      aria-label={label}
      onPointerDown={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); down(); }}
      onPointerUp={up}
      onPointerCancel={() => { mode.current = ""; aRef.current.cancel(); aRef.current.hold(false); }}
      onLostPointerCapture={() => { if (mode.current === "charge") { mode.current = ""; aRef.current.cancel(); } }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <svg viewBox="0 0 100 100" className="a2-dk__ring" aria-hidden>
        <circle cx="50" cy="50" r={R} className="track" />
        <circle cx="50" cy="50" r={R} className="sweet" strokeDasharray={`${sweetLen} ${C}`} strokeDashoffset={-sweetSpot[0] * C} transform="rotate(-90 50 50)" />
        <circle ref={ringRef} cx="50" cy="50" r={R} className="fill" strokeDasharray={C} strokeDashoffset={C} transform="rotate(-90 50 50)" />
      </svg>
      <span className="a2-dk__padtext">
        <b>{padWord(a.phase, disabled)}</b>
        <small>{padSub(a.phase)}</small>
      </span>
    </button>
  );
}

function padWord(p: Angler["phase"], off: boolean): string {
  switch (p) {
    case "charging": return "Let go!";
    case "casting": return "Cast";
    case "waiting": return "Wait";
    case "strike": return "Strike!";
    case "reel": return "Reel";
    default: return off ? "Rest" : "Cast";
  }
}
function padSub(p: Angler["phase"]): string {
  switch (p) {
    case "charging": return "in the green";
    case "waiting": return "for a bite";
    case "strike": return "tap now";
    case "reel": return "hold it";
    case "casting": return "";
    default: return "hold, then let go";
  }
}

/* ───────── choosing the water ───────── */

/** "9 casts in 10 land a fish" as ten pips: the odds, drawn. */
function Pips({ n, label }: { n: number; label: string }) {
  return (
    <span className="a2-dk__pips" role="img" aria-label={label}>
      {Array.from({ length: 10 }, (_, i) => <i key={i} className={i < n ? "is-on" : ""} />)}
    </span>
  );
}

function WaterPick({ s, water, onPick, locked }: { s: DocksState; water: Water; onPick: (w: Water) => void; locked: boolean }) {
  return (
    <div className="a2-dk__waters" role="radiogroup" aria-label="Where to cast" data-nostage>
      {s.waters.map((w) => (
        <button key={w.id} type="button" role="radio" aria-checked={water === w.id} disabled={locked}
                className={cx("a2-dk__water", `is-${w.id}`, water === w.id && "is-on")}
                onPointerDown={() => { sfx.play("tap"); haptic("tap"); }} onClick={() => onPick(w.id)}>
          <b>{w.name}</b>
          <Pips n={Math.round(w.hit_pct / 10)} label={oddsLine(w.hit_pct, w.id)} />
          <em>{w.hit_pct > 4 ? (w.id === "deep" ? `Up to ${w.most} a cast, and legends` : WATER_TAG[w.id]) : "Nothing is biting"}</em>
        </button>
      ))}
    </div>
  );
}

function HarbourPill({ h, onTap }: { h: Harbour; onTap: () => void }) {
  const tone = h.band === "teeming" || h.band === "steady" ? "ok" : h.band === "thinning" ? "warn" : "bad";
  return (
    <button type="button" className={cx("a2-dk__pill", `is-${tone}`)} onClick={onTap} aria-label={`The harbour is ${BAND_NAME[h.band]}, ${Math.round(h.share * 100)} percent full. See the gauge.`} data-nostage>
      <span className="a2-dk__pillbar"><i style={{ width: `${Math.round(h.share * 100)}%` }} /></span>
      <b>{BAND_NAME[h.band]}</b>
      <span className="a2-num">{Math.round(h.share * 100)}%</span>
    </button>
  );
}

/* ───────── the place ───────── */

export function Docks({ initial }: { initial?: DocksView }) {
  const offline = useGame((s) => s.offline);
  const effortCap = useGame((s) => s.state?.effort_cap) || 40;
  const go = useGame((s) => s.go);
  const desktop = useIsDesktop();
  const [data, setData] = useState<DocksState | null>(null);
  const [fail, setFail] = useState<"" | "old" | "error">("");
  const dataRef = useRef<DocksState | null>(null);
  dataRef.current = data;
  const alive = useRef(true);
  const panelRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const s = await docksApi().state();
      if (alive.current) { setData(s); setFail(""); }
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof ApiError && (e.status === 404 || e.status === 405 || e.status === 501)) setFail("old");
      else if (!dataRef.current) setFail("error");
    }
  }, []);
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, [load]);

  /* the machine */
  const canCast = useCallback((): string | null => {
    const s = dataRef.current;
    if (!s) return "The harbour is still waking up.";
    if (s.closed) return "The fishery is closed by royal order.";
    if (s.quota && s.quota.left <= 0) return `That is your ${s.quota.per_player_per_day} for today. The Crown says so.`;
    if (s.effort.have < s.effort.cost) return `Too tired to cast. A fish for supper gives you ${s.meal.effort_per_meal} effort.`;
    return null;
  }, []);

  const [leap, setLeap] = useState<string | null>(null);
  // The fish gets a beat to leap out of the water before the card is dealt.
  const [showCard, setShowCard] = useState(false);
  const a = useAngler({
    api: docksApi,
    canCast,
    onCast: (c: CastResult) => {
      setData((d) => (d ? { ...d, effort: { ...d.effort, have: c.effort, casts: Math.floor(c.effort / d.effort.cost) } } : d));
    },
    onResult: (c: CastResult) => {
      const big = c.fish.find((f) => f.trophy) ?? [...c.fish].sort((x, y) => y.weight - x.weight)[0];
      setLeap(big ? big.art : null);
      void load();
    },
  });

  useEffect(() => {
    if (a.phase !== "result") { setShowCard(false); return; }
    const hit = (a.cast?.qty ?? 0) > 0;
    const t = window.setTimeout(() => setShowCard(true), reducedMotion() ? 0 : hit ? 780 : 420);
    return () => window.clearTimeout(t);
  }, [a.phase, a.cast]);

  // The card closed (Cast again, or a new hold): the town may have news (effort, a trophy's renown).
  const prev = useRef(a.phase);
  useEffect(() => {
    if (prev.current === "result" && a.phase !== "result") { void game().refresh(); void load(); }
    prev.current = a.phase;
  }, [a.phase, load]);
  useEffect(() => () => { void game().refresh(); }, []);
  // A trophy plaque or a new rank waits for the card to be turned and put away.
  const casting = a.phase !== "idle";
  useEffect(() => (casting ? holdMoments("cast") : undefined), [casting]);

  /* Lab: open in a given moment of the cast */
  const seeded = useRef(false);
  useEffect(() => {
    if (!offline || !initial || initial === "home" || seeded.current || !data) return;
    seeded.current = true;
    if (initial === "book" || initial === "harbour") {
      window.setTimeout(() => panelRef.current?.querySelector(initial === "book" ? "[aria-label='Your catch book']" : "[aria-label='The harbour gauge']")?.scrollIntoView({ block: "start" }), 300);
      return;
    }
    void (async () => {
      try {
        const water: Water = initial === "trophy" ? "deep" : "shallows";
        a.setWater(water);
        const c = await docksApi().cast(water);
        setData((d) => (d ? { ...d, effort: { ...d.effort, have: c.effort } } : d));
        a.seed(initial === "wait" ? "waiting" : initial === "strike" ? "strike" : initial === "reel" ? "reel" : "result", c);
        if (["haul", "trophy", "miss"].includes(initial)) { const big = c.fish[0]; setLeap(big ? big.art : null); void load(); }
      } catch { /* the lab's mock refused: nothing to show */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, offline, initial]);

  const [eating, setEating] = useState(false);
  const eatRef = useRef<HTMLButtonElement>(null);
  const eat = async () => {
    if (eating || !data) return;
    setEating(true);
    try {
      const r = await docksApi().eat();
      sfx.play("chime"); haptic("success");
      if (eatRef.current) fx.floatText({ at: eatRef.current, text: `+${r.effort_gained} effort`, tone: "gain" });
      setData((d) => (d ? { ...d, effort: { ...d.effort, have: r.effort, casts: Math.floor(r.effort / d.effort.cost) }, mine: { ...d.mine, fish_in_pack: Math.max(0, d.mine.fish_in_pack - 1) } } : d));
      void game().refresh();
    } catch (e) {
      sfx.play("deny");
      game().notify({ message: errorLine(e), tone: "error", sound: false });
    } finally { setEating(false); }
  };

  const onRelease = useCallback(async (indices: number[], from: Element | null): Promise<ReleaseResult | null> => {
    const c = a.cast;
    if (!c) return null;
    try {
      const r = await docksApi().release(c.catch_id, indices);
      sfx.play("plop"); haptic("success");
      if (from) fx.floatText({ at: from, text: "Back in the harbour", tone: "note" });
      setData((d) => (d ? { ...d, harbour: r.harbour, mine: { ...d.mine, steward: r.steward, fish_in_pack: r.fish_in_pack } } : d));
      if (r.achievement) game().notify({ message: `${r.achievement.name}. The harbour is grateful.`, tone: "good", sound: "star" });
      return r;
    } catch (e) {
      sfx.play("deny");
      game().notify({ message: errorLine(e), tone: "error", sound: false });
      return null;
    }
  }, [a.cast]);

  const scrollTo = (label: string) => {
    const el = panelRef.current?.querySelector(`[aria-label='${label}']`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const band = data?.harbour.band ?? "steady";
  const shadowFor = useMemo(() => ({ shadows: data?.harbour.shadows ?? 8 }), [data?.harbour.shadows]);

  if (fail === "old") return <React.Suspense fallback={<Loading />}><LegacyDocks /></React.Suspense>;
  if (!data) {
    return (
      <div className="a2-dk a2-dk--loading">
        {fail === "error"
          ? <Paper className="a2-dk__err"><p>The harbourmaster could not be reached.</p><Btn variant="gold" onClick={() => { setFail(""); void load(); }}>Try again</Btn></Paper>
          : <Loading />}
      </div>
    );
  }

  const off = canCast();
  const busyPhase = a.phase !== "idle" && a.phase !== "result";
  const effort = data.effort.have;
  const cost = data.effort.cost;
  const idleCaption = a.caption
    || (data.closed ? "The fishery is closed by royal order." : "")
    || (data.quota && data.quota.left <= 0 ? `That is your ${data.quota.per_player_per_day} for today. The Crown says so.` : "")
    || (effort < cost ? `Too tired to cast. A fish for supper gives you ${data.meal.effort_per_meal} effort.` : "")
    || (band === "thinning" || band === "scarce" || band === "bare" ? BAND_LINE[band] : "")
    || (data.quota ? `Royal quota: ${data.quota.per_player_per_day} fish a day. You have kept ${data.quota.kept_today}.` : "")
    || (data.mine.casts_today === 0 ? "Pick your water, hold the button, let go in the green." : "");
  const resultOpen = a.phase === "result" && !!a.cast && showCard;
  const canEat = data.mine.fish_in_pack > 0 && effort < effortCap;

  return (
    <div className={cx("a2-dk", desktop && "is-wide")} data-band={band}>
      <Stage a={a} harbour={shadowFor} band={band} leap={leap} onTap={() => { if (a.phase === "waiting" || a.phase === "strike") a.tap(); }}>
        <div className="a2-dk__ui">
          <header className="a2-dk__bar" data-nostage>
            <IconBtn label="Back to town" icon={<Icon.back />} dark onClick={() => go("town")} />
            <div className="a2-dk__title"><h1>The Docks</h1></div>
            <button type="button" className="a2-dk__pill a2-dk__pill--book" onClick={() => scrollTo("Your catch book")} aria-label={`Your catch book: ${data.mine.species_found} of ${data.mine.species_total} fish found`}>
              <Art src="/assets/fish/copper_minnow.webp" alt="" /><span className="a2-num">{data.mine.species_found}/{data.mine.species_total}</span>
            </button>
            <HarbourPill h={data.harbour} onTap={() => scrollTo("The harbour gauge")} />
          </header>

          {!resultOpen && (
            <div className="a2-dk__mid">
              {a.phase === "idle" || a.phase === "charging" ? (
                <WaterPick s={data} water={a.water} onPick={(w) => { a.setWater(w); sfx.play("pop"); }} locked={a.phase === "charging"} />
              ) : (
                <div className="a2-dk__wheres"><span>{a.water === "deep" ? "Out in the Deep" : "In the Shallows"}</span></div>
              )}
              <p className={cx("a2-dk__caption", a.phase === "strike" && "is-strike", a.grade === "clean" && (a.phase === "reel" || a.phase === "result") && "is-clean")} role="status" aria-live="polite" key={`${a.phase}-${a.caption}`}>
                {a.phase === "idle" || a.phase === "charging" ? idleCaption : a.phase === "result" ? ((a.cast?.qty ?? 0) > 0 ? (a.cast?.trophy ? "A legend!" : "Got one!") : "Empty...") : a.caption}
              </p>
            </div>
          )}

          {resultOpen && (
            <div className="a2-dk__result" data-nostage>
              <CatchCard key={a.cast!.catch_id} cast={a.cast!} onRelease={onRelease} onDone={a.dismiss}
                         steward={{ released: data.mine.steward.released, next: data.mine.steward.next }} />
            </div>
          )}

          <footer className="a2-dk__foot" data-nostage>
            <div className="a2-dk__side a2-dk__side--l">
              <div className={cx("a2-dk__effort", effort < cost && "is-low")}>
                <b className="a2-num">{effort}</b><span>effort</span>
                <small>{cost} a cast</small>
              </div>
            </div>
            <CastPad a={a} disabled={!!off} label={off ?? padWord(a.phase, false)} onTapNoCast={() => { sfx.play("deny"); haptic("error"); game().notify({ message: off ?? "", tone: "info", sound: false }); }} />
            <div className="a2-dk__side a2-dk__side--r">
              <button type="button" ref={eatRef} className="a2-dk__eat" disabled={!canEat || eating || busyPhase} onClick={eat}
                      aria-label={`Eat a fish for ${data.meal.effort_per_meal} effort. ${data.mine.fish_in_pack} in your pack.`}>
                <img src="/assets/goods/fish.png" alt="" width={30} height={30} draggable={false} />
                <span><b>Eat a fish</b><small>{data.mine.fish_in_pack} in pack · +{data.meal.effort_per_meal}</small></span>
              </button>
            </div>
          </footer>
        </div>
      </Stage>

      <div className="a2-dk__panel" ref={panelRef}>
        <Gauge s={data} />
        <Today s={data} />
        <Hauls s={data} />
        <Stewards rows={data.stewards} />
        <Book s={data} />
      </div>
    </div>
  );
}
