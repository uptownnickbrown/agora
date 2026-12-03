/* The cold open's brain: a tiny store for "which step is the new merchant
   on", when it is due, and how a first sale is recognised.

   Steps, in order:
     gate   Pip greets you
     face   you pick a face and name the shop (the real /profile)
     wagon  your specialty rolls in
     guide  the real screens, spotlit: Market, your good, Sell now
     cheer  the first coins land
     end    the three errands and the shop

   The wagon scene can go straight to the shop instead (Pip stocks the shelf,
   the grand opening is one tap away). The guided Market sale then waits,
   remembered as "open", until the first rush is done and the merchant is
   back in town with goods still in the wagon.

   It is remembered per device (a2_arrival_<player>): the last step, "open",
   or "done". The server remembers the part that matters (profile_set), so a
   merchant who has named the shop never meets the arrival again.         */
import { create } from "zustand";
import { game, useGame } from "../store";
import type { GameState } from "../types";

export type ArrivalStep = "gate" | "face" | "wagon" | "guide" | "cheer" | "end";
const ORDER: ArrivalStep[] = ["gate", "face", "wagon", "guide", "cheer", "end"];

const ls = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};
const keyFor = (pid: string) => `a2_arrival_${pid}`;
/** This merchant has already traded at the Market (or bought anywhere): the Market lesson is not owed any more. */
const tradedKey = (pid: string) => `a2_traded_${pid}`;
/** The day the guided Market sale was put off to: it is owed that day only. */
const openDayKey = (pid: string) => `a2_arrival_openday_${pid}`;
export function noteTraded() {
  const pid = useGame.getState().state?.player.id;
  if (pid) ls.set(tradedKey(pid), "1");
}

export interface ArrivalStore {
  /** null: not running */
  step: ArrivalStep | null;
  /** what the first sale paid, once it has happened */
  sale: { coins: number; good?: string; qty?: number } | null;
  /** the cold open is being shown by hand (dev drawer, Lab): never writes memory */
  rehearsal: boolean;
  /** the guided Market sale is running after the grand opening, not before it */
  late: boolean;
  start: (step?: ArrivalStep, opts?: { rehearsal?: boolean; late?: boolean }) => void;
  /** the scenes are over and the shop opens first: the Market lesson waits for later */
  shopFirst: () => void;
  to: (step: ArrivalStep) => void;
  /** leave early (skip) or at the end; both are "done" */
  finish: () => void;
  noteSale: (s: { coins: number; good?: string; qty?: number }) => void;
}

function remember(step: ArrivalStep | "done") {
  const s = useArrival.getState();
  const pid = useGame.getState().state?.player.id;
  if (!pid || s.rehearsal) return;
  ls.set(keyFor(pid), step);
}

export const useArrival = create<ArrivalStore>((set, get) => ({
  step: null,
  sale: null,
  rehearsal: false,
  late: false,
  start(step = "gate", opts) {
    set({ step, sale: null, rehearsal: !!opts?.rehearsal, late: !!opts?.late });
    remember(step);
  },
  shopFirst() {
    const g = useGame.getState().state;
    const pid = g?.player.id;
    if (pid && !get().rehearsal) { ls.set(keyFor(pid), "open"); ls.set(openDayKey(pid), String(g!.world.day)); }
    set({ step: null, sale: null });
  },
  to(step) {
    set({ step });
    remember(step);
  },
  finish() {
    remember("done");
    set({ step: null, sale: null });
  },
  noteSale(s) {
    if (get().step !== "guide" && get().step !== "cheer") return;
    if (get().sale) return;
    set({ sale: s, step: "cheer" });
    remember("cheer");
  },
}));

export const arrival = () => useArrival.getState();

/** Is this merchant brand new? v2 only (the frozen v1 API has no profile_set). */
export function arrivalDue(state: GameState | null): boolean {
  if (!state) return false;
  const p = state.player;
  const saved = ls.get(keyFor(p.id));
  if (saved === "done" || saved === "open") return false;
  // Begun on this device and not finished: pick it up where it was left.
  if (saved && ORDER.includes(saved as ArrivalStep)) return true;
  if (!p.profile_set) return false;
  if (p.profile_set.shop_name || p.profile_set.portrait) return false;
  if ((p.renown ?? 0) > 0) return false;
  return !state.world.demo;
}

/** Where a merchant who comes back mid-way should pick up. */
export function resumeStep(state: GameState): ArrivalStep {
  const saved = ls.get(keyFor(state.player.id)) as ArrivalStep | null;
  const i = saved ? ORDER.indexOf(saved) : -1;
  // Never replay the greeting to someone who was already past the sign.
  return i < 0 ? "gate" : ORDER[Math.min(i, ORDER.indexOf("guide"))];
}

export function resetArrivalMemory(pid: string) { ls.del(keyFor(pid)); }

/** Start the real cold open if (and only if) this merchant is due for it. */
export function maybeStartArrival(): boolean {
  const { state, offline } = game();
  const a = arrival();
  if (offline || a.step || !state || !arrivalDue(state)) return false;
  a.start(resumeStep(state));
  return true;
}

/** The grand opening is behind them and the Market lesson is still owed: start it once the merchant is back in
    town after a first rush, with goods still to sell. (A new day, or an empty wagon, and it is quietly dropped.) */
export function maybeStartLateGuide(): boolean {
  const g = game();
  const a = arrival();
  const st = g.state;
  if (g.offline || a.step || !st || ls.get(keyFor(st.player.id)) !== "open") return false;
  const left = Number(st.inventory?.[st.player.aptitude]) || 0;
  const ran = (g.signals.shop?.rush?.used ?? 0) > 0;
  const pid = st.player.id;
  const openDay = ls.get(openDayKey(pid));
  const er = st.errands;
  const marketErrand = (g.signals.errands?.items ?? []).some((e) => e.done && String(e.place ?? "") === "market");
  // Nothing left to sell, a new day, a Market trade already made, the day's errands done or the chest opened, or a
  // merchant who has plainly found their feet: the lesson is not owed any more, and it never plays late.
  if ((ran && left <= 0) || (st.player.renown ?? 0) > 150 || ls.get(tradedKey(pid)) === "1" || marketErrand
      || (openDay != null && openDay !== String(st.world.day))
      || !!er?.claimed || (er?.of != null && er.of > 0 && (er.done ?? 0) >= er.of)) {
    ls.set(keyFor(pid), "done"); return false;
  }
  if (!ran || left <= 0 || g.place !== "town" || g.moments.length > 0 || g.instructorView) return false;
  a.start("guide", { late: true });
  return true;
}

/** True while the arrival is running, so other moments hold their tongue. */
export function arrivalHolds(): boolean { return arrival().step != null; }

/* ───────── recognising the first sale ───────── */

const units = (s: GameState) => Object.values(s.inventory ?? {}).reduce((n: number, q: any) => n + (Number(q) || 0), 0);

/** Coins up and goods out between two reads of /state: a sale (the Market's
    own fx has already thrown the coins by then). */
export function watchSales(): () => void {
  const un1 = useGame.subscribe((s, prev) => {
    const a = arrival();
    if (!s.state || !prev.state || s.state.player.id !== prev.state.player.id) return;
    const gain = s.state.player.coins - prev.state.player.coins;
    // Coins out and goods in: a purchase. A merchant who buys has found the Market; the late lesson stands down.
    if (gain < 0 && units(s.state) > units(prev.state)) {
      noteTraded();
      if (a.step === "guide" && a.late && !a.rehearsal) { a.finish(); return; }
    }
    if (a.step !== "guide") return;
    if (gain > 0 && units(s.state) < units(prev.state)) {
      const apt = s.state.player.aptitude;
      a.noteSale({ coins: gain, good: apt, qty: Math.max(0, (prev.state.inventory?.[apt] ?? 0) - (s.state.inventory?.[apt] ?? 0)) || undefined });
    }
  });
  // The new Market may say exactly what it sold.
  const onSold = (e: Event) => {
    const d = (e as CustomEvent).detail ?? {};
    const coins = Number(d.coins);
    if (coins > 0 && arrival().step !== "guide") noteTraded();
    if (arrival().step === "guide" && coins > 0) arrival().noteSale({ coins, good: d.good, qty: Number(d.qty) || undefined });
  };
  window.addEventListener("agora:sold", onSold);
  return () => { un1(); window.removeEventListener("agora:sold", onSold); };
}
