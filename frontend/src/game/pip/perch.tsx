/* Pip's perch: reactive one-liners on real events, from a canned bank in his
   voice.

   On a phone he has a DOCK: a row of the shell itself, between the stage and
   the nav (<PerchDock/>, mounted by GameShell). While he talks the stage is
   that much shorter, so he never sits on top of a button, a price or a result:
   there is nothing under him. On desktop he is a small bubble that only lands
   where it covers no card, button or plaque, and says nothing if there is no
   such spot. He goes quiet the moment anything else has the stage (a sheet, a
   moment, a results card, the cold open) and when you walk somewhere else.

   A line may carry an action ("Open it"): then it stays until it is tapped or
   you leave the screen, and tapping it does the thing.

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
import { RANKS, rankOf } from "../model";
import { useGame } from "../store";
import type { GameState } from "../types";
import "./perch.css";

export type PerchKind = "repaint" | "sale" | "soldout" | "rankup" | "errand" | "chest" | "idle" | "streak" | "renown";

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
  chest: ["That is all three errands. The Guild has set out your crates."],
  idle: [
    "You are sitting on {n} effort and the sun is getting low. It spills over at dawn.",
    "Idle hands, evening coming. A little gathering before bed?",
    "Effort left in the tank, and the market closes soon. Just saying.",
  ],
  streak: ["Back again! That is how a streak is built."],
  // the first time renown lands: what it is for, with the real numbers
  renown: ["That star is renown. It ranks you up: {n} more makes you a {rank}. {perk}"],
};

const MIN_GAP_MS = 14_000;
const SHOW_MS = 4600;
const MAX_QUEUE = 3;
const STALE_MS = 90_000;
const GIVE_UP_MS = 8_000;

/** Which line wins when several are waiting (higher first). */
const WEIGHT: Record<PerchKind, number> = { repaint: 5, rankup: 6, chest: 5, renown: 5, errand: 4, soldout: 3, streak: 2, sale: 2, idle: 1 };

export interface PerchAction { label: string; run: () => void }
interface PerchStore {
  line: { id: number; text: string; at: number; action?: PerchAction; sticky?: boolean } | null;
  /** the strip has been tapped open to show the whole line */
  expanded: boolean;
  say: (text: string, ms?: number, extra?: { action?: PerchAction; sticky?: boolean }) => void;
  clear: () => void;
  expand: () => void;
}
let seq = 1;
let hideTimer = 0;
export const usePerch = create<PerchStore>((set) => ({
  line: null,
  expanded: false,
  say(text, ms = SHOW_MS, extra) {
    window.clearTimeout(hideTimer);
    set({ line: { id: seq++, text, at: Date.now(), action: extra?.action, sticky: extra?.sticky }, expanded: false });
    // A line with something to tap stays until it is tapped or the screen changes.
    if (!extra?.sticky) hideTimer = window.setTimeout(() => set({ line: null, expanded: false }), ms + text.length * 18);
  },
  clear() { window.clearTimeout(hideTimer); set({ line: null, expanded: false }); },
  // Opened to read: he waits a good while longer before leaving by himself.
  expand() {
    window.clearTimeout(hideTimer);
    set({ expanded: true });
    if (!usePerch.getState().line?.sticky) hideTimer = window.setTimeout(() => set({ line: null, expanded: false }), 9000);
  },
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
const HUSH_SELECTOR = "[data-perch-hush], .a2-rush, [class*='a2-reveal'], .a2-cvp-reveal, .a2-rc, .a2-coach-layer";
/** Any sheet at all (menu, purse guide, a place's own), a moment, a results card: Pip waits. */
const STAGE_SELECTOR = ".a2-sheet, [data-a2-sheet], .a2-moment";
const hushed = () => hushes.size > 0 || !!document.querySelector(HUSH_SELECTOR);
const staged = () => !!document.querySelector(STAGE_SELECTOR);

function busy(): boolean {
  const g = useGame.getState();
  return useArrival.getState().step != null || g.moments.length > 0 || g.pip.open || g.profileOpen || g.devOpen || g.honoursOpen || !!g.leaveAsk
    || staged() || hushed();
}

interface Waiting { kind: PerchKind; text: string; at: number; place?: string; action?: PerchAction; sticky?: boolean; onShown?: () => void; stale?: number }
let waiting: Waiting[] = [];
let pumpTimer = 0;

function compose(kind: PerchKind, vars: Record<string, string | number | undefined>): string {
  const bank = PERCH_LINES[kind];
  let i = Math.floor(Math.random() * bank.length);
  if (bank.length > 1 && i === lastPick[kind]) i = (i + 1) % bank.length;
  lastPick[kind] = i;
  return bank[i].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? (k === "good" ? "goods" : "")));
}

function speak(w: { text: string; action?: PerchAction; sticky?: boolean; onShown?: () => void }) {
  lastAt = Date.now();
  sfx.play("coo");
  usePerch.getState().say(w.text, undefined, { action: w.action, sticky: w.sticky });
  try { w.onShown?.(); } catch { /* a callback must not silence him */ }
}

const isPhone = () => window.innerWidth < 900;

/** Show the next waiting line when the coast is clear. A line that has waited too long is dropped, not blurted. */
function pump() {
  window.clearTimeout(pumpTimer);
  const now = Date.now();
  const here = useGame.getState().place;
  // A line about a place (why the town looks smoky) is only said there: it does not follow you into the Caravan.
  waiting = waiting.filter((w) => now - w.at < (w.stale ?? STALE_MS) && (!w.place || w.place === here || now - w.at < 1500))
    .sort((x, y) => WEIGHT[y.kind] - WEIGHT[x.kind] || x.at - y.at);
  if (!waiting.length) return;
  const next = waiting.find((w) => !w.place || w.place === here);
  // The phone dock covers nothing, so it always has room; the desktop bubble needs a free spot.
  const quiet = !!next && !usePerch.getState().line && now - lastAt >= MIN_GAP_MS && !busy() && (isPhone() || freeSlot(next.text) != null);
  if (quiet) { waiting = waiting.filter((w) => w !== next); speak(next!); }
  else if (next && !next.sticky && now - next.at > GIVE_UP_MS && !usePerch.getState().line && !busy() && now - lastAt >= MIN_GAP_MS) waiting = waiting.filter((w) => w !== next);
  if (waiting.length) pumpTimer = window.setTimeout(pump, 900);
}

/** Pip says something about `kind`. If he has just spoken, or something else has the stage, the line waits its turn
    (at most three wait; a newer line of the same kind replaces an older one). `force` is for the Lab. */
export function pipSay(kind: PerchKind, vars: Record<string, string | number | undefined> = {},
                       opts: { force?: boolean; /** only say it while the player is here */ place?: string; action?: PerchAction; sticky?: boolean; onShown?: () => void; stale?: number } = {}): boolean {
  const text = compose(kind, vars);
  if (opts.force) { speak({ text, action: opts.action, sticky: opts.sticky, onShown: opts.onShown }); return true; }
  waiting = waiting.filter((w) => w.kind !== kind);
  waiting.push({ kind, text, at: Date.now(), place: opts.place, action: opts.action, sticky: opts.sticky, onShown: opts.onShown, stale: opts.stale });
  if (waiting.length > MAX_QUEUE) waiting = waiting.sort((x, y) => WEIGHT[y.kind] - WEIGHT[x.kind]).slice(0, MAX_QUEUE);
  pump();
  return true;
}

if (import.meta.env.DEV && typeof window !== "undefined") (window as any).__pip = { pipSay: (...a: Parameters<typeof pipSay>) => pipSay(...a), pipHush: (k: string) => pipHush(k), usePerch };

/* ───────── where the bubble sits ───────── */

/** Anything the bubble must never cover: titles, prices, primary buttons, a place's own marked spots. */
const PROTECT = ".a2-cta, .a2-errand, .a2-lead, .a2-pipline, .a2-btn, .a2-ibtn, .a2-scene__title, .a2-price, .a2-pricetag, .a2-stat, [data-perch-avoid], "
  + ".a2-paper, .a2-spot__plaque, .a2-maplh, .a2-wars, .a2-chestcard, .a2-force, .a2-seg, .a2-chip, .a2-stepper, .a2-today__head, .a2-scene__bar > *, input, textarea";
export type Slot = "br" | "bl" | "bc" | "tc" | "tr" | "bottom" | "top";
export interface Placed { slot: Slot; left: number; top: number; width?: number }

const cssPx = (name: string, fallback: number) => {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return isFinite(v) ? v : fallback;
};

const STRIP_H = 46;

/** Rough bubble box for a line, before it is on screen (portrait + padding + wrapped text at 13.5px). */
function guessBox(text: string): { w: number; h: number } {
  const maxW = Math.min(290, window.innerWidth * 0.78);
  const chars = Math.max(1, Math.floor((maxW - 66) / 6.8));
  const lines = Math.max(1, Math.ceil(text.length / chars));
  return { w: maxW, h: Math.max(48, 14 + lines * 18) };
}

/** Where the line can sit without covering anything protected; null if nowhere is free.
    Phones: a strip above the nav, else a strip under the HUD (clear of a place's back button).
    Desktop: a bottom corner. */
export function freeSlot(text: string, measured?: { w: number; h: number }): Placed | null {
  const vw = window.innerWidth, vh = window.innerHeight;
  const nav = cssPx("--nav-h", 60), hud = cssPx("--hud-h", 56);
  const safeT = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-t")) || 0;
  const safeB = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-b")) || 0;
  const desktop = vw >= 900;
  const pad = 6;
  const rects = Array.from(document.querySelectorAll<HTMLElement>(PROTECT)).map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh);
  const hits = (x: number, y: number, w: number, h: number) => rects.some((r) => r.left < x + w + pad && r.right > x - pad && r.top < y + h + pad && r.bottom > y - pad);
  if (!desktop) {
    const h = Math.max(STRIP_H, measured?.h ?? STRIP_H);
    const bottom: Placed = { slot: "bottom", left: 8, top: vh - nav - safeB - 8 - h, width: vw - 16 };
    const top: Placed = { slot: "top", left: 60, top: hud + safeT + 8, width: vw - 68 };
    if (!hits(bottom.left, bottom.top, bottom.width!, h)) return bottom;
    if (!hits(top.left, top.top, top.width!, h)) return top;
    return null;
  }
  const { w, h } = measured ?? guessBox(text);
  // A bottom corner, the foot of the stage, or just under the HUD on the right: wherever nothing is underneath.
  const spots: Placed[] = [
    { slot: "br", left: vw - w - 24, top: vh - 24 - h },
    { slot: "bl", left: 14, top: vh - 24 - h },
    { slot: "bc", left: Math.round((vw - w) / 2), top: vh - 24 - h },
    { slot: "tc", left: Math.round((vw - w) / 2), top: hud + safeT + 14 },
    { slot: "tr", left: vw - w - 24, top: hud + safeT + 10 },
  ];
  for (const p of spots) if (!hits(p.left, p.top, w, h)) return p;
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
      // What actually left the pack: the good whose count fell the furthest (never the specialty by default).
      let sold: string | undefined, most = 0;
      for (const [id, q] of Object.entries(a.inventory ?? {})) {
        const drop = (Number(q) || 0) - (Number((b.inventory ?? {})[id]) || 0);
        if (drop > most) { most = drop; sold = id; }
      }
      pipSay("sale", { good: (sold && b.goods.find((g) => g.id === sold)?.name?.toLowerCase()) || "goods", coins: gain });
      return;
    }
    const ra = rankOf(a), rb = rankOf(b);
    if (ra.known && rb.known && rb.index > ra.index) { pipSay("rankup", { rank: rb.name }); return; }
    // The first renown this device has seen land: say what it is for, once, with the real numbers.
    if (ra.known && rb.known && rb.renown > ra.renown && rb.next) {
      const key = `a2_renown_told_${b.player.id}`;
      if (!ls.get(key)) {
        ls.set(key, "1");
        if (rb.index <= 2) {
          const perk = RANKS.find((r) => r.name === rb.next!.name)?.perk ?? "";
          pipSay("renown", { n: Math.max(1, rb.next.at - rb.renown), rank: rb.next.name, perk: perk ? `That opens ${perk[0].toLowerCase()}${perk.slice(1)}.` : "" });
          return;
        }
      }
    }
    const ea = a.errands, eb = b.errands;
    if (ea && eb) {
      // The chest: he stays until he is tapped (which opens it, wherever you are) or you walk on.
      if (eb.claimable && !ea.claimable) {
        pipSay("chest", {}, { sticky: true, stale: 10 * 60_000, action: { label: "Open it", run: () => useGame.getState().openChest() } });
        return;
      }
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

/** What both perches share: fall silent when something else has the stage or you walk on. */
function usePerchLine() {
  const line = usePerch((s) => s.line);
  const expanded = usePerch((s) => s.expanded);
  const clear = usePerch((s) => s.clear);
  const stageBusy = useGame((s) => s.moments.length > 0 || s.pip.open || s.profileOpen || s.devOpen || s.honoursOpen || !!s.leaveAsk);
  const arriving = useArrival((s) => s.step != null);
  const place = useGame((s) => s.place);
  const busyNow = stageBusy || arriving;
  useEffect(() => { if (busyNow) clear(); }, [busyNow, clear]);
  // Walking somewhere else: the line was about where you were.
  useEffect(() => { clear(); }, [place, clear]);
  return { line, expanded, clear };
}

const isDesktopNow = () => typeof window !== "undefined" && window.innerWidth >= 900;
function useDesktop(): boolean {
  const [d, setD] = useState(isDesktopNow);
  useEffect(() => { const on = () => setD(isDesktopNow()); window.addEventListener("resize", on); return () => window.removeEventListener("resize", on); }, []);
  return d;
}

/** Phones: Pip's dock, a row of the shell between the stage and the nav. It takes its own room (the stage is that
    much shorter while he talks), so it can never cover a control, a price or a result. Two lines of text; a longer
    line opens on a tap. A line with an action shows it as a button and waits for the tap. */
export function PerchDock() {
  const { line, expanded, clear } = usePerchLine();
  const expand = usePerch((s) => s.expand);
  const desktop = useDesktop();
  const text = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const el = text.current;
    setClipped(!!el && !expanded && el.scrollHeight > el.clientHeight + 2);
  }, [line, expanded]);
  // A sheet or a reveal arriving over him: he stops (the stage must not stay short for a line nobody can read).
  useEffect(() => {
    if (!line || desktop) return;
    const t = window.setInterval(() => { if (staged() || hushed()) clear(); }, 300);
    return () => window.clearInterval(t);
  }, [line, clear, desktop]);
  if (desktop) return null;
  const still = reducedMotion();
  const tap = () => {
    if (!line) return;
    if (line.action) { const run = line.action.run; clear(); run(); return; }
    if (clipped && !expanded) expand(); else clear();
  };
  return (
    <div className="a2-perchdock" aria-live="polite">
      <AnimatePresence initial={false}>
        {line && (
          <motion.div key={line.id} className="a2-perchdock__wrap"
                      initial={still ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }}
                      exit={still ? { opacity: 0 } : { height: 0, opacity: 0, transition: { duration: 0.18 } }}
                      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}>
            <button type="button" className="a2-perchdock__row" data-open={expanded ? "" : undefined} data-action={line.action ? "" : undefined} onClick={tap}
                    aria-label={`Pip says: ${line.text}. ${line.action ? line.action.label : clipped && !expanded ? "Tap to read it all." : "Tap to dismiss."}`}>
              <img src="/assets/pip/pip_talking.png" alt="" />
              <span ref={text}>{line.text}</span>
              {line.action ? <b className="a2-perchdock__cta">{line.action.label}</b> : clipped && !expanded ? <em aria-hidden>more</em> : null}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Mounted once by the shell: watches the game for things to remark on, and on desktop draws the floating bubble,
    which only lands where nothing is underneath and keeps checking while he talks. */
export function PipPerch() {
  const { line, clear } = usePerchLine();
  const desktop = useDesktop();
  const box = useRef<HTMLButtonElement>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);
  useEffect(() => watchPerch(), []);
  useEffect(() => { if (!line) pump(); }, [line]);

  useLayoutEffect(() => {
    if (!line || !desktop) { setPlaced(null); return; }
    const put = () => {
      const el = box.current;
      if (staged() || hushed()) { clear(); return; }
      const m = el ? { w: el.offsetWidth, h: el.offsetHeight } : undefined;
      const p = freeSlot(line.text, m);
      if (!p) { clear(); return; }
      setPlaced((cur) => (cur && cur.slot === p.slot && Math.abs(cur.left - p.left) < 1 && Math.abs(cur.top - p.top) < 1 ? cur : p));
    };
    put();
    const t = window.setInterval(put, 250);
    window.addEventListener("resize", put);
    return () => { window.clearInterval(t); window.removeEventListener("resize", put); };
  }, [line, clear, desktop]);

  // A scroll, or a click on the screen under him, sends him off (after a beat, so the click that made him speak does not).
  useEffect(() => {
    if (!line || !desktop || line.sticky) return;
    const gone = (e: Event) => {
      if (Date.now() - line.at < 900) return;
      if (e.type === "pointerdown" && box.current?.contains(e.target as Node)) return;
      clear();
    };
    document.addEventListener("scroll", gone, { capture: true, passive: true });
    document.addEventListener("pointerdown", gone, { capture: true, passive: true });
    return () => { document.removeEventListener("scroll", gone, true); document.removeEventListener("pointerdown", gone, true); };
  }, [line, clear, desktop]);

  const still = reducedMotion();
  if (!desktop) return null;
  return createPortal(
    <div className="a2 a2-perch" aria-live="polite">
      <AnimatePresence>
        {line && (
          <motion.button key={line.id} ref={box} type="button" className="a2-perch__bubble" data-slot={placed?.slot ?? "br"}
                         aria-label={`Pip says: ${line.text}. ${line.action ? line.action.label : "Tap to dismiss."}`}
                         onClick={() => { const run = line.action?.run; clear(); run?.(); }}
                         style={placed ? { left: placed.left, top: placed.top } : { visibility: "hidden", left: 0, top: 0 }}
                         initial={still ? false : { opacity: 0, y: 14, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                         exit={{ opacity: 0, y: 6, transition: { duration: 0.18 } }}
                         transition={{ type: "spring", stiffness: 380, damping: 26 }}>
            <img src="/assets/pip/pip_talking.png" alt="" />
            <span>{line.text}</span>
            {line.action && <b className="a2-perchdock__cta">{line.action.label}</b>}
          </motion.button>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  );
}
