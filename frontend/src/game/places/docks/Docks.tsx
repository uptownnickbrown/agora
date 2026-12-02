/* The Docks: docks_water.webp as a toy. Hold the cast button and let go in the
   green, wait for the nibbles, set the hook when the bobber dunks, hold to
   reel, turn the catch over, keep it or let it go. The harbour gauge, the
   day's named hauls and your catch book sit beside (desktop) or under (phone)
   the water.

   The server decides every catch before the bobber lands; the strike and the
   reel are show, and the water says so. A strike is only ever asked for when
   there is a fish on the line; an empty cast swims off or hauls up something
   for the shelf of things that are not fish (extras.ts).

   On a phone the water gets the screen. Under it sits one strip with the live
   harbour count; it opens the harbour board (gauge, class, hauls, friends) as
   a sheet, and the catch-book pill opens the book as a full-height sheet. On a
   desktop both live in the side column.

   All the cast state lives in angler.ts (one machine). This file is layout,
   the pad, and the wiring to the store. */
import { holdMoments } from "../../moments/hold";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { ApiError } from "../../../api";
import { Art, Btn, cx, Icon, IconBtn, Loading, Paper, Seg, Sheet, Tag, useIsDesktop } from "../../../ui";
import { game, useGame } from "../../store";
import { Angler, sweetSpot, useAngler } from "./angler";
import { docksApi, errorLine } from "./api";
import { CatchCard } from "./CatchCard";
import { Form, JUNK, MissPlan, noteForm, planMiss, recall, starsOf } from "./extras";
import { Gauge, Hauls, Stewards, Today } from "./Harbour";
import { ordinal } from "../guild/hooks";
import { tintOf } from "../guild/crests";
import { HouseLine, HouseRibbon, type HouseNote, useDocksWars } from "./house";
import { Book } from "./Log";
import { type MateFloat, Stage } from "./Stage";
import { portraitUrl } from "../../model";
import type { CastResult, DocksState, Harbour, ReleaseResult, Water } from "./types";
import { BAND_LINE, BAND_NAME, HONEST_LINE, oddsAfterMiss, oddsLine, oddsWords, plural, WATER_TAG } from "./words";
import "./docks.css";

export type DocksView = "home" | "wait" | "strike" | "reel" | "haul" | "trophy" | "miss" | "junk" | "away" | "release" | "book" | "harbour";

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
    if (a.phase === "idle" || a.phase === "result" || a.phase === "casting" || a.phase === "waiting" || a.phase === "away") {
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
        <b>{padWord(a.phase, disabled, a.grade === "snag")}</b>
        <small>{disabled && (a.phase === "idle" || a.phase === "result") ? "" : padSub(a.phase)}</small>
      </span>
    </button>
  );
}

function padWord(p: Angler["phase"], off: boolean, snag = false): string {
  switch (p) {
    case "charging": return "Let go!";
    case "casting": return "Cast";
    case "waiting": return "Wait";
    case "strike": return "Strike!";
    case "away": return "Gone";
    case "reel": return snag ? "Haul" : "Reel";
    default: return off ? "Rest" : "Cast";
  }
}
function padSub(p: Angler["phase"]): string {
  switch (p) {
    case "charging": return "in the green";
    case "waiting": return "for a bite";
    case "strike": return "tap now";
    case "away": return "it swam off";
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
          <strong>{oddsWords(w.hit_pct)}</strong>
          {w.hit_pct >= 30 && <em>{w.id === "deep" ? `Up to ${w.most}, and legends` : WATER_TAG[w.id]}</em>}
        </button>
      ))}
    </div>
  );
}

const toneOf = (h: Harbour) => (h.band === "teeming" || h.band === "steady" ? "ok" : h.band === "thinning" ? "warn" : "bad");

function HarbourPill({ h, onTap, countRef }: { h: Harbour; onTap: () => void; countRef: React.Ref<HTMLButtonElement> }) {
  const tone = toneOf(h);
  return (
    <button type="button" ref={countRef} className={cx("a2-dk__pill", `is-${tone}`)} onClick={onTap} aria-label={`The harbour is ${BAND_NAME[h.band]}, ${Math.round(h.share * 100)} percent full. See the gauge.`} data-nostage>
      <span className="a2-dk__pillbar"><i style={{ width: `${Math.round(h.share * 100)}%` }} /></span>
      <b>{BAND_NAME[h.band]}</b>
      <span className="a2-num">{Math.round(h.share * 100)}%</span>
    </button>
  );
}

/* ───────── the strip under the water (phones) ─────────
   The live count sits right under the cast button, so every fish taken and
   every fish let go is seen to move it. Tap it or drag it up for the board. */
function Peek({ s, onOpen, countRef }: { s: DocksState; onOpen: () => void; countRef: React.Ref<HTMLElement> }) {
  const h = s.harbour;
  const tone = toneOf(h);
  const top = s.hauls[0];
  const prev = s.hauls_yesterday.find((h) => !h.mine) ?? s.hauls_yesterday[0];
  const y0 = useRef<number | null>(null);
  return (
    <button type="button" className={cx("a2-dk__peek", `is-${tone}`)} onClick={onOpen}
            onPointerDown={(e) => { y0.current = e.clientY; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* an old browser: a tap still opens it */ } }}
            onPointerMove={(e) => { if (y0.current != null && y0.current - e.clientY > 18) { y0.current = null; onOpen(); } }}
            onPointerUp={() => { y0.current = null; }} onPointerCancel={() => { y0.current = null; }}
            aria-label={`The harbour: ${h.stock} of ${h.capacity} fish left, ${BAND_NAME[h.band]}. Open the harbour board.`}>
      <i className="a2-dk__peekgrab" aria-hidden />
      <span className="a2-dk__peekrow">
        <b className="a2-dk__peeknum" ref={countRef}><RollNumber value={h.stock} /></b>
        <span className="a2-dk__peekof">of {h.capacity} fish left</span>
        <span className="a2-dk__peekbar" aria-hidden><i style={{ width: `${Math.round(h.share * 100)}%` }} /></span>
        <Tag tone={tone === "ok" ? "sage" : tone === "warn" ? "gold" : "terra"}>{BAND_NAME[h.band]}</Tag>
      </span>
      <span className="a2-dk__peeksub">
        <span>{top
          ? `Biggest today: ${top.mine ? "You" : top.player.shop_name}, ${top.trophy ?? plural(top.qty, "fish", "fish")}`
          : s.class_today.casts === 0 && prev
            ? `Nobody out yet today. Yesterday: ${prev.mine ? "You" : prev.player.merchant}, ${prev.trophy ?? plural(prev.qty, "fish", "fish")}`
            : `The class today: ${plural(s.class_today.casts, "cast")}, nothing landed yet`}</span>
        <em>Board<Icon.chevron /></em>
      </span>
    </button>
  );
}

/* ───────── the place ───────── */

export function Docks({ initial }: { initial?: DocksView }) {
  const offline = useGame((s) => s.offline);
  const pid = useGame((s) => s.state?.player?.id) ?? "me";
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
  // What an empty cast turned out to be, how well the catch was landed, and the best weights before it.
  const [miss, setMiss] = useState<MissPlan | null>(null);
  const [form, setForm] = useState<{ form: Form; run: number }>({ form: null, run: 0 });
  const [before, setBefore] = useState<Record<string, number>>({});
  const [mem, setMem] = useState(() => recall(pid));
  useEffect(() => { setMem(recall(pid)); }, [pid]);
  const [sheet, setSheet] = useState<"" | "book" | "harbour">("");
  const pageRef = useRef<"book" | "harbour">("harbour");
  // A fish on its way back into the water: the card steps aside so it can be seen.
  const [back, setBack] = useState<{ key: number; art: string } | null>(null);
  const [aside, setAside] = useState(false);
  const countRef = useRef<HTMLElement | null>(null);
  const setCount = useCallback((el: HTMLElement | null) => { countRef.current = el; }, []);
  const later = useRef(new Set<number>());
  const soon = useCallback((ms: number, fn: () => void) => {
    const id = window.setTimeout(() => { later.current.delete(id); if (alive.current) fn(); }, ms);
    later.current.add(id);
  }, []);
  useEffect(() => () => { later.current.forEach((t) => window.clearTimeout(t)); later.current.clear(); }, []);

  // The Market Wars: a ribbon on the water, and what each fish put back did for the house.
  const { wars, afterRelease } = useDocksWars();
  const [house, setHouse] = useState<HouseNote | null>(null);
  const [freed, setFreed] = useState(false);
  const shieldRef = useRef<HTMLImageElement>(null);

  const a = useAngler({
    api: docksApi,
    canCast,
    onCast: (c: CastResult) => {
      setHouse(null); setFreed(false);
      const d = dataRef.current;
      setBefore(Object.fromEntries((d?.mine.collection ?? []).map((e) => [e.species_id, e.best_weight])));
      setData((x) => (x ? { ...x, effort: { ...x.effort, have: c.effort, casts: Math.floor(c.effort / x.effort.cost) } } : x));
      if (c.qty > 0) { setMiss(null); return null; }
      const plan = planMiss(c, pid);
      setMiss(plan);
      return plan.kind;
    },
    onResult: (c: CastResult) => {
      const big = c.fish.find((f) => f.trophy) ?? [...c.fish].sort((x, y) => y.weight - x.weight)[0];
      setLeap(big ? `/assets/${big.art}.webp` : missRef.current?.kind === "junk" ? missRef.current.junk.art : null);
      if (c.qty > 0) {
        const f: Form = gradeRef.current.grade === "clean" ? (gradeRef.current.clean ? "textbook" : "clean") : null;
        setForm({ form: f, run: noteForm(pid, f).run });
      } else setForm({ form: null, run: 0 });
      setMem(recall(pid));
      void load();
    },
  });
  const missRef = useRef(miss);
  missRef.current = miss;
  const gradeRef = useRef({ grade: a.grade, clean: a.clean });
  gradeRef.current = { grade: a.grade, clean: a.clean };

  useEffect(() => {
    if (a.phase !== "result") { setShowCard(false); return; }
    const hit = (a.cast?.qty ?? 0) > 0;
    const t = window.setTimeout(() => setShowCard(true), reducedMotion() ? 0 : hit || a.miss === "junk" ? 780 : 320);
    return () => window.clearTimeout(t);
  }, [a.phase, a.cast, a.miss]);

  // The card closed (Cast again, or a new hold): the town may have news (effort, a trophy's renown).
  const prev = useRef(a.phase);
  useEffect(() => {
    if (prev.current === "result" && a.phase !== "result") { void game().refresh(); void load(); }
    prev.current = a.phase;
  }, [a.phase, load]);
  useEffect(() => () => { void game().refresh(); }, []);
  // A trophy plaque or a new rank waits for the card to be turned and put away.
  // (Once a release has met the house objective the hold lifts: that card is the point of the release.)
  const casting = a.phase !== "idle";
  useEffect(() => (casting && !freed ? holdMoments("cast") : undefined), [casting, freed]);
  useEffect(() => { if (a.phase === "idle") setFreed(false); }, [a.phase]);

  /* Lab: open in a given moment of the cast */
  const seeded = useRef(false);
  useEffect(() => {
    if (!offline || !initial || initial === "home" || seeded.current || !data) return;
    seeded.current = true;
    if (initial === "book" || initial === "harbour") {
      window.setTimeout(() => openBoard(initial), 300);
      return;
    }
    void (async () => {
      try {
        const water: Water = initial === "trophy" ? "deep" : "shallows";
        a.setWater(water);
        setBefore(Object.fromEntries(data.mine.collection.map((e) => [e.species_id, e.best_weight])));
        const c = await docksApi().cast(water);
        setData((d) => (d ? { ...d, effort: { ...d.effort, have: c.effort } } : d));
        let plan: MissPlan | null = null;
        if (c.qty === 0) {
          plan = initial === "junk" ? { kind: "junk", junk: JUNK[0], line: JUNK[0].line, fresh: true, count: 1, found: 1 }
            : { kind: "away", line: c.miss_flavor && !/boot|seaweed/i.test(c.miss_flavor) ? c.miss_flavor : "Something enormous inspects your bait, and declines." };
          setMiss(plan);
        }
        a.seed(initial === "wait" ? "waiting" : initial === "strike" ? "strike" : initial === "reel" ? "reel" : "result", c, plan?.kind ?? null);
        if (["haul", "trophy", "miss", "junk", "away", "release"].includes(initial)) {
          const big = c.fish[0];
          setLeap(big ? `/assets/${big.art}.webp` : plan?.kind === "junk" ? plan.junk.art : null);
          if (initial === "haul") setForm({ form: "textbook", run: 3 });
          void load();
        }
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
      const n = Math.max(1, r.released || indices.length);
      // The count moves when the fish hits the water, not before.
      const land = () => {
        sfx.play("plop"); haptic("success");
        setData((d) => (d ? { ...d, harbour: r.harbour, mine: { ...d.mine, steward: r.steward, fish_in_pack: r.fish_in_pack } } : d));
        const at = countRef.current;
        if (at) { fx.floatText({ at, text: `+${n} fish`, tone: "gain" }); fx.bump(at); }
        if (r.achievement) game().notify({ message: `${r.achievement.name}. The harbour is grateful.`, tone: "good", sound: "star" });
      };
      const f = c.fish[indices[0]];
      if (reducedMotion() || !f) {
        land();
        if (from) fx.floatText({ at: from, text: "Back in the harbour", tone: "note" });
      } else {
        sfx.play("whoosh");
        setBack({ key: Date.now(), art: `/assets/${f.art}.webp` });
        setAside(true);
        soon(470, land);
        soon(1350, () => setAside(false));
        soon(2000, () => setBack(null));
      }
      // The house hears about it as the fish lands: the shield rises off the card with the number.
      void afterRelease().then((note) => {
        if (!note || !alive.current) return;
        soon(reducedMotion() ? 0 : 560, () => scoreForHouse(note, from));
      });
      return r;
    } catch (e) {
      sfx.play("deny");
      game().notify({ message: errorLine(e), tone: "error", sound: false });
      return null;
    }
  }, [a.cast, soon, afterRelease]);

  const scoreForHouse = (note: HouseNote, from: Element | null) => {
    setHouse(note);
    if (!note.gained && !note.met) return;
    const to = shieldRef.current ?? countRef.current;
    const text = `+${note.gained || note.met?.bonus || 0} ${note.short}`;
    haptic("success");
    sfx.play(note.met ? "fanfare" : "star");
    const land = () => { if (to) { fx.floatText({ at: to, text, tone: "star" }); fx.burst({ at: to, n: 12, kind: "spark", dist: 56 }); fx.bump(to as HTMLElement); } };
    if (from && to && !reducedMotion()) fx.fly({ src: `/assets/rank/house_${note.key}.webp`, from, to, size: 56, spread: 0, dur: 720, arc: 60, spin: 0, onDone: land });
    else land();
    if (note.met) {
      if (!reducedMotion()) window.setTimeout(() => fx.confetti(), 300);
      const where = note.pos == null ? "" : note.pos === 1 ? `${note.short} leads the Market Wars.`
        : note.climbed ? `${note.short} climbs to ${ordinal(note.pos)}.`
        : `${note.short} is ${ordinal(note.pos)}${note.leader ? `, ${note.behind.toLocaleString()} behind ${note.leader}` : ""}.`;
      game().pushMoment({
        kind: "card", key: note.cardKey, eyebrow: note.eyebrow, title: `You did it: ${note.met.title} is met`,
        body: `+${note.met.bonus.toLocaleString()} to House ${note.short}${note.gained ? `, and +${note.gained} from you` : ""}. ${where}`,
        art: "/assets/events/market_wars.png", cta: "Back to the water",
      });
      // The card is the point of this release: let it play now, over the water, not after the next cast.
      soon(reducedMotion() ? 200 : 1500, () => setFreed(true));
    }
  };

  // The book and the board: a sheet on a phone, the side column on a desktop.
  const openBoard = (which: "book" | "harbour" | "shelf") => {
    const name = which === "book" ? "Your catch book" : which === "shelf" ? "Things that are not fish" : "The harbour gauge";
    const show = (root: ParentNode | null | undefined) => {
      const el = root?.querySelector(`[aria-label='${name}']`);
      if (el) { el.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" }); fx.ring({ at: el }); }
    };
    if (desktop) { show(panelRef.current); return; }
    setSheet(which === "harbour" ? "harbour" : "book");
    // The shelf is a page down in the book: turn to it once the sheet is up.
    if (which === "shelf") soon(520, () => show(document.querySelector(".a2-dk-sheet")));
  };
  useEffect(() => { if (desktop) setSheet(""); }, [desktop]);

  // Classmates out on the water today (the day's hauls), a float each; housemates wear the house colour in the Wars.
  const housemates = useMemo(() => new Set((wars?.mates ?? []).filter((m) => !m.you).map((m) => m.id)), [wars]);
  const mates = useMemo<MateFloat[]>(() => {
    const seen = new Set<string>();
    return (data?.hauls ?? []).filter((h) => !h.mine && h.player.merchant).flatMap((h) => {
      const id = h.player.player_id ?? h.player.merchant;
      if (seen.has(id)) return [];
      seen.add(id);
      return [{ id, name: h.player.merchant, portrait: h.player.portrait ? portraitUrl(h.player.portrait) ?? null : null,
                line: h.trophy ? "a legend!" : plural(h.qty, "fish", "fish"), tint: housemates.has(id) && wars?.me?.house ? tintOf(wars.me.house) : undefined }];
    });
  }, [data?.hauls, housemates]);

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
    || (data.mine.casts_today === 0 ? "Pick your water, hold the button, let go in the green." : HONEST_LINE);
  const resultOpen = a.phase === "result" && !!a.cast && showCard;
  const canEat = data.mine.fish_in_pack > 0 && effort < effortCap;
  const hitPct = data.waters.find((w) => w.id === (a.cast?.water ?? a.water))?.hit_pct ?? 0;
  const resultWord = (a.cast?.qty ?? 0) > 0 ? (a.cast?.trophy ? "A legend!" : "Got one!") : a.miss === "junk" ? "That is no fish..." : a.miss === "empty" ? "Nothing." : "Gone.";
  const stars = data.mine.collection.reduce((n, e) => n + starsOf(e.species_id, e.best_weight), 0);
  // The page the sheet is showing (kept while it slides shut).
  if (sheet) pageRef.current = sheet;
  const page = pageRef.current;
  const board = (
    <>
      <Gauge s={data} />
      <Today s={data} />
      <Hauls s={data} />
      <Stewards rows={data.stewards} />
    </>
  );

  return (
    <div className={cx("a2-dk", desktop && "is-wide")} data-band={band}>
      <Stage a={a} harbour={shadowFor} band={band} leap={leap} flourish={form.form != null} back={back} mates={mates} onTap={() => { if (a.phase === "waiting" || a.phase === "strike") a.tap(); }}>
        <div className={cx("a2-dk__ui", resultOpen && "has-result")}>
          <header className="a2-dk__bar" data-nostage>
            <IconBtn label="Back to town" icon={<Icon.back />} dark onClick={() => go("town")} />
            <div className="a2-dk__title"><h1>The Docks</h1></div>
            <button type="button" className="a2-dk__pill a2-dk__pill--book" onClick={() => openBoard("book")} aria-label={`Your catch book: ${data.mine.species_found} of ${data.mine.species_total} fish found, ${stars} of ${data.mine.species_total * 3} stars. Open it.`}>
              <Art src="/assets/fish/copper_minnow.webp" alt="" /><span className="a2-num">{data.mine.species_found}/{data.mine.species_total}</span>
              <span className="a2-dk__pillstars"><Art src="/assets/fx/star.webp" alt="" /><span className="a2-num">{stars}</span></span>
            </button>
            {desktop && <HarbourPill h={data.harbour} onTap={() => openBoard("harbour")} countRef={setCount} />}
          </header>
          {wars && <HouseRibbon wars={wars} shieldRef={shieldRef} onOpen={() => { sfx.play("page"); go("guild", { params: { room: "wars" } }); }} />}

          {!resultOpen && (
            <div className="a2-dk__mid">
              {a.phase === "idle" || a.phase === "charging" ? (
                <WaterPick s={data} water={a.water} onPick={(w) => { a.setWater(w); sfx.play("pop"); }} locked={a.phase === "charging"} />
              ) : (
                <div className="a2-dk__wheres"><span>{a.water === "deep" ? "Out in the Deep" : "In the Shallows"}</span></div>
              )}
              <p className={cx("a2-dk__caption", a.phase === "strike" && "is-strike", a.grade === "clean" && (a.phase === "reel" || a.phase === "result") && "is-clean")} role="status" aria-live="polite" key={`${a.phase}-${a.caption}`}>
                {a.phase === "idle" || a.phase === "charging" ? idleCaption : a.phase === "result" ? resultWord : a.caption}
              </p>
            </div>
          )}

          {resultOpen && (
            <div className={cx("a2-dk__result", aside && "is-aside")} data-nostage>
              <CatchCard key={a.cast!.catch_id} cast={a.cast!} onRelease={onRelease} onDone={a.dismiss}
                         miss={miss} form={form.form} run={form.run} before={before}
                         odds={oddsAfterMiss(hitPct, a.cast!.water)} shelf={{ found: Math.max(Object.keys(mem.junk).length, miss?.kind === "junk" ? miss.found : 0), total: JUNK.length }}
                         onShelf={() => openBoard("shelf")}
                         steward={{ released: data.mine.steward.released, next: data.mine.steward.next }}
                         house={house ? <HouseLine note={house} /> : null} />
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

      {desktop ? (
        <div className="a2-dk__panel" ref={panelRef}>
          {board}
          <Book s={data} mem={mem} />
        </div>
      ) : (
        <Peek s={data} onOpen={() => openBoard("harbour")} countRef={setCount} />
      )}

      {/* One sheet, two pages: the board and the book are a tap apart whichever way you came in. */}
      <Sheet open={sheet !== ""} onClose={() => setSheet("")} className="a2-dk-sheet"
             title={page === "book" ? "Your catch book" : "The harbour"}
             sub={page === "book" ? `${data.mine.species_found} of ${data.mine.species_total} fish, ${stars} of ${data.mine.species_total * 3} stars` : "One water, shared by the whole class"}
             icon={<Art src={page === "book" ? "/assets/fish/copper_minnow.webp" : "/assets/fx/bobber.webp"} alt="" />}>
        <Seg className="a2-dk-sheet__tabs" value={page} onChange={(v) => setSheet(v)}
             options={[{ id: "harbour", label: "The harbour" }, { id: "book", label: "Catch book", count: `${data.mine.species_found}/${data.mine.species_total}` }]} />
        {page === "book" ? <Book s={data} mem={mem} /> : board}
      </Sheet>
    </div>
  );
}
