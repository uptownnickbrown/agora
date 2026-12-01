/* Pip's perch: reactive one-liners on real events, from a canned bank in his
   voice. A small bubble above his nav slot (bottom-right on desktop). It never
   catches a tap, fades by itself, and stays quiet while anything else has the
   stage (a sheet, a moment, the cold open).

   Events are read from the store, never invented: a sale is coins up and goods
   out between two reads of /state; a sold-out stall is an open stall that
   vanished while coins rose; and so on. Places may add their own with
   `pipSay("sale", { good: "wool", coins: 148 })`. */
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { create } from "zustand";
import { reducedMotion, sfx } from "../../juice";
import { useArrival } from "../arrival/flow";
import { rankOf } from "../model";
import { useGame } from "../store";
import type { GameState } from "../types";
import "./perch.css";

export type PerchKind = "repaint" | "sale" | "soldout" | "rankup" | "errand" | "chest" | "idle" | "streak";

export const PERCH_LINES: Record<PerchKind, string[]> = {
  repaint: ["{line}"],
  sale: [
    "Ka-ching! That is how it is done.",
    "Sold, and nobody had to haggle twice.",
    "A fine sale. The ledger purrs.",
    "Coins in, goods out. My favourite direction.",
    "Somebody out there is very pleased with their {good}.",
    "Another one for the books. I will just ink that in.",
  ],
  soldout: [
    "Your stall is empty. Priced well, or far too low? Worth a peek at the lane.",
    "Sold out! Restock while the price is warm.",
    "Bare shelves and a full purse. Lovely problem to have.",
  ],
  rankup: ["{rank}! I always said you had the look of one."],
  errand: [
    "One errand ticked. The Guild clerk nods.",
    "Ticked! Keep going, there is a chest in this.",
    "That is one down. I am not saying I am impressed, but I am a little impressed.",
  ],
  chest: ["That is all three. Pop over to the Guild and open the chest."],
  idle: [
    "You are sitting on {n} effort and the sun is getting low. It spills over at dawn.",
    "Idle hands, evening coming. A little gathering before bed?",
    "Effort left in the tank, and the market closes soon. Just saying.",
  ],
  streak: ["Back again! That is how a streak is built."],
};

const MIN_GAP_MS = 14_000;
const SHOW_MS = 4600;
const MAX_QUEUE = 3;
const STALE_MS = 90_000;
const GIVE_UP_MS = 8_000;

/** Which line wins when several are waiting (higher first). */
const WEIGHT: Record<PerchKind, number> = { repaint: 5, rankup: 6, chest: 5, errand: 4, soldout: 3, streak: 2, sale: 2, idle: 1 };

interface PerchStore {
  line: { id: number; text: string } | null;
  say: (text: string, ms?: number) => void;
  clear: () => void;
}
let seq = 1;
let hideTimer = 0;
export const usePerch = create<PerchStore>((set) => ({
  line: null,
  say(text, ms = SHOW_MS) {
    window.clearTimeout(hideTimer);
    set({ line: { id: seq++, text } });
    hideTimer = window.setTimeout(() => set({ line: null }), ms + text.length * 18);
  },
  clear() { window.clearTimeout(hideTimer); set({ line: null }); },
}));

let lastAt = 0;
const lastPick: Partial<Record<PerchKind, number>> = {};

/** Timed play (the shop rush, a cast) asks Pip to hold his tongue. */
const hushes = new Set<string>();
/** `const off = pipHush("rush")` while a timed thing runs; call `off()` when it ends. */
export function pipHush(key: string): () => void {
  hushes.add(key);
  usePerch.getState().clear();
  return () => { hushes.delete(key); };
}
/** A place can also just render an element with `data-perch-hush` for as long as it wants quiet. */
const HUSH_SELECTOR = "[data-perch-hush], .a2-rush";
const hushed = () => hushes.size > 0 || !!document.querySelector(HUSH_SELECTOR);

function busy(): boolean {
  const g = useGame.getState();
  return useArrival.getState().step != null || g.moments.length > 0 || g.pip.open || g.profileOpen || g.devOpen
    || !!document.querySelector(".a2-sheet, [data-a2-sheet]") || hushed();
}

interface Waiting { kind: PerchKind; text: string; at: number }
let waiting: Waiting[] = [];
let pumpTimer = 0;

function compose(kind: PerchKind, vars: Record<string, string | number | undefined>): string {
  const bank = PERCH_LINES[kind];
  let i = Math.floor(Math.random() * bank.length);
  if (bank.length > 1 && i === lastPick[kind]) i = (i + 1) % bank.length;
  lastPick[kind] = i;
  return bank[i].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? (k === "good" ? "goods" : "")));
}

function speak(text: string) {
  lastAt = Date.now();
  sfx.play("coo");
  usePerch.getState().say(text);
}

/** Show the next waiting line when the coast is clear. A line that has waited too long is dropped, not blurted. */
function pump() {
  window.clearTimeout(pumpTimer);
  const now = Date.now();
  waiting = waiting.filter((w) => now - w.at < STALE_MS).sort((x, y) => WEIGHT[y.kind] - WEIGHT[x.kind] || x.at - y.at);
  if (!waiting.length) return;
  const quiet = !usePerch.getState().line && now - lastAt >= MIN_GAP_MS && !busy() && freeSlot(waiting[0].text) != null;
  if (quiet) { speak(waiting.shift()!.text); }
  else if (waiting[0] && now - waiting[0].at > GIVE_UP_MS && !usePerch.getState().line && !busy() && now - lastAt >= MIN_GAP_MS) waiting.shift();
  if (waiting.length) pumpTimer = window.setTimeout(pump, 900);
}

/** Pip says something about `kind`. If he has just spoken, or something else has the stage, the line waits its turn
    (at most three wait; a newer line of the same kind replaces an older one). `force` is for the Lab. */
export function pipSay(kind: PerchKind, vars: Record<string, string | number | undefined> = {}, opts: { force?: boolean } = {}): boolean {
  const text = compose(kind, vars);
  if (opts.force) { speak(text); return true; }
  waiting = waiting.filter((w) => w.kind !== kind);
  waiting.push({ kind, text, at: Date.now() });
  if (waiting.length > MAX_QUEUE) waiting = waiting.sort((x, y) => WEIGHT[y.kind] - WEIGHT[x.kind]).slice(0, MAX_QUEUE);
  pump();
  return true;
}

if (import.meta.env.DEV && typeof window !== "undefined") (window as any).__pip = { pipSay: (...a: Parameters<typeof pipSay>) => pipSay(...a), pipHush: (k: string) => pipHush(k), usePerch };

/* ───────── where the bubble sits ───────── */

/** Anything the bubble must never cover: titles, prices, primary buttons, a place's own marked spots. */
const PROTECT = ".a2-cta, .a2-errand, .a2-lead, .a2-pipline, .a2-btn--gold, .a2-scene__title, .a2-price, .a2-pricetag, .a2-stat, [data-perch-avoid]";
export type Slot = "br" | "tr" | "tl" | "bl";
export interface Placed { slot: Slot; left: number; top: number }
const SLOT_ORDER: Slot[] = ["br", "tr", "tl", "bl"];

const cssPx = (name: string, fallback: number) => {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return isFinite(v) ? v : fallback;
};

/** Rough bubble box for a line, before it is on screen (portrait + padding + wrapped text at 13.5px). */
function guessBox(text: string): { w: number; h: number } {
  const maxW = Math.min(290, window.innerWidth * 0.78);
  const chars = Math.max(1, Math.floor((maxW - 66) / 6.8));
  const lines = Math.max(1, Math.ceil(text.length / chars));
  return { w: maxW, h: Math.max(48, 14 + lines * 18) };
}

/** First of the four corners where the bubble would not sit on top of anything protected; null if all are taken. */
export function freeSlot(text: string, measured?: { w: number; h: number }): Placed | null {
  const vw = window.innerWidth, vh = window.innerHeight;
  const { w, h } = measured ?? guessBox(text);
  const nav = cssPx("--nav-h", 60), hud = cssPx("--hud-h", 56);
  const desktop = vw >= 900;
  const topEdge = hud + 8 + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-t")) || 0);
  const bottomEdge = vh - (desktop ? 24 : nav + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-b")) || 0) + 10);
  const pad = 8;
  const spots: Record<Slot, Placed> = {
    br: { slot: "br", left: vw - w - 14 - (desktop ? 10 : 0), top: bottomEdge - h },
    bl: { slot: "bl", left: 14, top: bottomEdge - h },
    tr: { slot: "tr", left: vw - w - 14, top: topEdge },
    tl: { slot: "tl", left: 14, top: topEdge },
  };
  const rects = Array.from(document.querySelectorAll<HTMLElement>(PROTECT)).map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh);
  const hits = (p: Placed) => rects.some((r) => r.left < p.left + w + pad && r.right > p.left - pad && r.top < p.top + h + pad && r.bottom > p.top - pad);
  const order = desktop ? (["br", "bl"] as Slot[]) : SLOT_ORDER;
  for (const k of order) if (!hits(spots[k])) return spots[k];
  return null;
}

const units = (s: GameState) => Object.values(s.inventory ?? {}).reduce((n: number, q: any) => n + (Number(q) || 0), 0);
const ls = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

/** Watch /state for the things Pip would remark on. */
export function watchPerch(): () => void {
  return useGame.subscribe((s, prev) => {
    const a = prev.state, b = s.state;
    if (!a || !b || s.offline || a.player.id !== b.player.id) return;
    const gain = b.player.coins - a.player.coins;
    const stalls = (x: GameState) => x.badges?.open_stalls ?? x.open_orders?.filter?.((o: any) => o.side === "sell").length ?? 0;
    if (gain > 0 && units(b) < units(a)) {
      if (stalls(b) < stalls(a)) { pipSay("soldout"); return; }
      pipSay("sale", { good: b.goods.find((g) => g.id === b.player.aptitude)?.name?.toLowerCase(), coins: gain });
      return;
    }
    const ra = rankOf(a), rb = rankOf(b);
    if (ra.known && rb.known && rb.index > ra.index) { pipSay("rankup", { rank: rb.name }, { force: true }); return; }
    const ea = a.errands, eb = b.errands;
    if (ea && eb) {
      if (eb.claimable && !ea.claimable) { pipSay("chest"); return; }
      if ((eb.done ?? 0) > (ea.done ?? 0)) { pipSay("errand"); return; }
    }
    // Late in the day with effort going spare.
    const close = b.world.secs_to_close;
    if (close != null && close > 0 && close < 2.5 * 3600 && b.player.effort >= 20) {
      const key = `a2_idle_${b.player.id}`, stamp = `${b.world.id}:${b.world.day}`;
      if (ls.get(key) !== stamp && pipSay("idle", { n: b.player.effort })) ls.set(key, stamp);
    }
  });
}

export function PipPerch() {
  const line = usePerch((s) => s.line);
  const clear = usePerch((s) => s.clear);
  const box = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);
  useEffect(() => watchPerch(), []);
  // Anything else taking the stage sends him quiet.
  const stageBusy = useGame((s) => s.moments.length > 0 || s.pip.open || s.profileOpen || s.devOpen);
  const arriving = useArrival((s) => s.step != null);
  const busyNow = stageBusy || arriving;
  useEffect(() => { if (busyNow) clear(); }, [busyNow, clear]);

  // Find a corner that covers nothing, and keep checking while he talks: a screen can change under him.
  useLayoutEffect(() => {
    if (!line) { setPlaced(null); return; }
    const place = () => {
      const el = box.current;
      const m = el ? { w: el.offsetWidth, h: el.offsetHeight } : undefined;
      const p = freeSlot(line.text, m);
      if (!p) { clear(); return; }
      if (hushed()) { clear(); return; }
      setPlaced((cur) => (cur && cur.slot === p.slot && Math.abs(cur.left - p.left) < 1 && Math.abs(cur.top - p.top) < 1 ? cur : p));
    };
    place();
    const t = window.setInterval(place, 500);
    window.addEventListener("resize", place);
    return () => { window.clearInterval(t); window.removeEventListener("resize", place); };
  }, [line, clear]);
  useEffect(() => { if (!line) pump(); }, [line]);

  const still = reducedMotion();
  return createPortal(
    <div className="a2 a2-perch" aria-live="polite">
      <AnimatePresence>
        {line && (
          <motion.div key={line.id} ref={box} className="a2-perch__bubble" role="status" data-slot={placed?.slot ?? "br"}
                      style={placed ? { left: placed.left, top: placed.top } : { visibility: "hidden", left: 0, top: 0 }}
                      initial={still ? false : { opacity: 0, y: 14, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, transition: { duration: 0.18 } }}
                      transition={{ type: "spring", stiffness: 380, damping: 24 }}>
            <img src="/assets/pip/pip_talking.png" alt="" />
            <span>{line.text}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  );
}
