/* The Market Wars pulse: while the Wars run, the moment you score for your
   house the game says so, wherever you are standing. A fish put back at the
   Docks, a starred rush, a call that came right at dawn: each one stamps your
   house's shield on screen with "+5 for House Quill", and the action that
   meets the day's house objective plays a short beat ("You did it: Mind the
   Harbour is met. +80 to Quill. Quill climbs from 5th to 3rd.").

   How: after every /state refresh (each place refreshes after an action) it
   re-reads GET /tournament, at most every few seconds and only while the Wars
   are on, and compares it with the last read it kept for this world. Nothing
   is computed here that the server did not say.

   installWarsPulse() is idempotent; the Guild, Ring, Caravan and Tavern call
   it, and the shell (or any place) may call it too. pulseNow() reads at once,
   for a place that has just done something that scores. <WarsChip/> is a small
   house-crest chip a place can show while the Wars run. */
import React, { useEffect } from "react";
import { api } from "../../../api";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { useGame } from "../../store";
import { normWars, standingText, warsStanding, type Wars } from "./finale";
import { ordinal } from "./hooks";
import { tintOf } from "./crests";
import "./warspulse.css";

interface Snap {
  day: number; points: number; units: Record<string, number>;
  met: boolean; objKey: string; pos: number | null; score: number;
}
const memKey = (wid: string) => `a2_wars_pulse_${wid}`;
const readSnap = (wid: string): Snap | null => { try { const v = localStorage.getItem(memKey(wid)); return v ? JSON.parse(v) as Snap : null; } catch { return null; } };
const writeSnap = (wid: string, s: Snap) => { try { localStorage.setItem(memKey(wid), JSON.stringify(s)); } catch { /* private window: this visit only */ } };

const snapOf = (w: Wars): Snap | null => {
  if (!w.me || !w.me.counts) return null;
  const mine = w.race.find((h) => h.you) ?? null;
  return {
    day: w.today, points: w.me.points, units: Object.fromEntries(w.me.sources.map((s) => [s.key, s.units])),
    met: !!w.objective?.met, objKey: w.objective?.key ?? "", pos: mine?.pos ?? null, score: mine?.score ?? 0,
  };
};

/** What each source is called in a toast: "+5 for House Quill: a fish put back". */
const WHAT: Record<string, [string, string]> = {
  renown: ["renown earned", "renown earned"], stars: ["a rush star", "rush stars"], errands: ["an errand done", "errands done"],
  calls: ["a call that came right", "calls that came right"], steward: ["a fish put back", "fish put back"],
};
const what = (key: string, n: number) => (WHAT[key] ? WHAT[key][n === 1 ? 0 : 1] : "");

let installed = false;
let mem: Record<string, Snap | null> = {};
let lastAt = 0;
let timer: number | null = null;
let inflight = false;
let again = false;
let quietUntilDay: Record<string, number> = {};

/** The fraction a house's raw points are multiplied by (the small-house handicap). */
export function handicapOf(w: Wars, members: number | undefined): number {
  const largest = w.handicap?.largest ?? 0;
  return largest > 0 && members && members > 0 ? largest / members : 1;
}

async function read() {
  const s = useGame.getState();
  const wid = s.wid;
  if (!wid || s.offline || inflight || s.status !== "ready") return;
  const st = s.state;
  if (!st || st.world.week < 6) return;
  const day = st.world.day ?? 0;
  if ((quietUntilDay[wid] ?? -1) >= day) return;   // the Wars are not on today: look again tomorrow
  if (typeof document !== "undefined" && document.hidden) return;
  inflight = true; lastAt = Date.now();
  try {
    const raw = await api.maybe("GET", `/worlds/${wid}/tournament`).catch(() => null);
    if (!raw || useGame.getState().wid !== wid) return;
    const w = normWars(raw);
    if (w.status !== "active") { quietUntilDay[wid] = day; mem[wid] = null; return; }
    const now = snapOf(w);
    if (!now) return;
    const before = mem[wid] ?? readSnap(wid);
    mem[wid] = now; writeSnap(wid, now);
    if (!before) return;   // the first read only sets the baseline
    announce(w, before, now);
  } finally {
    inflight = false;
    if (again) { again = false; schedule(); }   // an action landed while this read was in the air: read once more
  }
}

function announce(w: Wars, a: Snap, b: Snap) {
  const house = w.me?.house;
  if (!house) return;
  const g = useGame.getState();
  const gained = b.points - a.points;
  const sameDay = a.day === b.day;
  // Which source moved (on a new day every unit is new).
  const moved = Object.entries(b.units).map(([k, u]) => ({ k, n: u - (sameDay ? a.units[k] ?? 0 : 0) })).filter((x) => x.n > 0);
  const objMet = b.met && !(sameDay && a.met && a.objKey === b.objKey);
  const climbed = a.pos != null && b.pos != null && b.pos < a.pos;

  if (gained > 0) {
    const mine = w.race.find((h) => h.you);
    const mult = handicapOf(w, mine?.members);
    const forHouse = Math.floor(gained * mult);
    const src = moved.length === 1 ? `: ${moved[0].n === 1 ? what(moved[0].k, 1) : `${moved[0].n} ${what(moved[0].k, moved[0].n)}`}` : "";
    const extra = mult !== 1 ? ` (worth ${forHouse} after the small-house bonus)` : "";
    if (!objMet) {
      const st = warsStanding(w);
      g.notify({ message: `+${gained} for House ${house.short}${src}${extra}.${st ? ` ${house.short} is ${standingText(st)} now.` : ""}`, tone: "good", sound: "star" });
    }
    stamp(house.key, `+${forHouse} ${house.short}`);
  }
  if (objMet && w.objective) {
    const o = w.objective;
    const byMe = moved.some((x) => x.k === o.source || (o.source === "placed" && x.k === "calls"));
    const pos = b.pos ?? 0;
    const body = [
      `+${o.bonus.toLocaleString()} to House ${house.short}${gained > 0 ? `, and +${gained} from you` : ""}.`,
      climbed ? `${house.short} climbs from ${ordinal(a.pos!)} to ${ordinal(pos)}.` : pos === 1 ? `${house.short} leads the Market Wars.` : "",
      warsStanding(w) ? `${house.short} is ${standingText(warsStanding(w)!)} now.` : "",
    ].filter(Boolean).join(" ");
    g.pushMoment({
      kind: "card", key: `wars-met:${w.today}:${o.key}`, eyebrow: `Market Wars, day ${w.day ?? 1} of ${w.of ?? 4}`,
      title: byMe ? `You did it: ${o.title} is met` : `${house.name} met ${o.title}`,
      body, art: "/assets/events/market_wars.png", cta: "Onward",
    });
    if (!reducedMotion()) window.setTimeout(() => fx.confetti(), 200);
  } else if (climbed && gained <= 0) {
    g.notify({ message: `House ${house.short} climbs to ${ordinal(b.pos!)} in the Market Wars.`, tone: "good" });
  }
}

/** The house shield rises up the screen, like a banner up its pole. */
function stamp(key: string, text: string) {
  if (typeof window === "undefined") return;
  const w = window.innerWidth, h = window.innerHeight;
  const from = { x: w / 2, y: h * 0.62 }, to = { x: w / 2, y: h * 0.2 };
  haptic("success");
  if (reducedMotion()) { fx.floatText({ at: to, text, tone: "star" }); return; }
  fx.fly({ src: `/assets/rank/house_${key}.webp`, from, to, size: 64, spread: 0, dur: 760, arc: 30, spin: 0,
           onDone: () => { fx.floatText({ at: to, text, tone: "star", dy: -40 }); fx.burst({ at: to, n: 12, kind: "spark", dist: 60 }); } });
}

/* A scoring action refreshes /state; the tally is read a beat after that (the beat lets the place's own
   animation start), and never more often than every 1.2 seconds. Meeting the objective has to land within a second or two. */
const BEAT = 250, GAP = 1200;
function schedule() {
  if (timer != null) return;
  const wait = Math.max(BEAT, GAP - (Date.now() - lastAt));
  timer = window.setTimeout(() => { timer = null; void read(); }, wait);
}

/** Read the tally right now: a place calls this straight after an action that scores (a fish put back, a rush that
    ended, an errand collected), so the house's "+5" lands with the action instead of at the next refresh. Safe anywhere, any time. */
export function pulseNow() {
  installWarsPulse();
  if (timer != null) { window.clearTimeout(timer); timer = null; }
  if (inflight) { again = true; return; }
  void read();
}

/** Start listening (once per page). Safe to call from any place, any number of times. */
export function installWarsPulse() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  let lastState = useGame.getState().state;
  let lastWid = useGame.getState().wid;
  useGame.subscribe((s) => {
    if (s.wid !== lastWid) { lastWid = s.wid; mem = {}; quietUntilDay = {}; }
    if (s.state !== lastState) { lastState = s.state; if (s.state) schedule(); }
  });
  void read();
}

/** React wrapper: install on mount. */
export function useWarsPulse() { useEffect(() => { installWarsPulse(); }, []); }

/** A small house-crest chip for a place while the Wars run: "Quill, 3rd in the Wars, +15 today".
    Reads what the shell already fetched (signals.wars); draws nothing outside the Wars. */
export function WarsChip({ onClick }: { onClick?: () => void }) {
  useWarsPulse();
  const wars = useGame((s) => s.signals.wars);
  const go = useGame((s) => s.go);
  if (!wars || wars.status !== "active") return null;
  const w = normWars(wars);
  const mine = w.race.find((h) => h.you);
  const house = w.me?.house ?? mine;
  if (!house || !mine) return null;
  return (
    <button type="button" className="a2-wars-chip" style={{ "--house": tintOf(house) } as React.CSSProperties}
            onClick={() => { sfx.play("page"); if (onClick) onClick(); else go("guild", { params: { room: "wars" } }); }}
            aria-label={`House ${house.short}, ${ordinal(mine.pos)} in the Market Wars. Open the Wars`}>
      <img src={`/assets/rank/house_${house.key}.webp`} alt="" />
      <span><b>{house.short}</b> {ordinal(mine.pos)} in the Wars{w.me && w.me.today > 0 ? `, +${w.me.today} from you today` : ""}</span>
    </button>
  );
}
