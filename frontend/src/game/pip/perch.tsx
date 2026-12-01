/* Pip's perch: reactive one-liners on real events, from a canned bank in his
   voice. A small bubble above his nav slot (bottom-right on desktop). It never
   catches a tap, fades by itself, and stays quiet while anything else has the
   stage (a sheet, a moment, the cold open).

   Events are read from the store, never invented: a sale is coins up and goods
   out between two reads of /state; a sold-out stall is an open stall that
   vanished while coins rose; and so on. Places may add their own with
   `pipSay("sale", { good: "wool", coins: 148 })`. */
import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { create } from "zustand";
import { reducedMotion, sfx } from "../../juice";
import { useArrival } from "../arrival/flow";
import { rankOf } from "../model";
import { useGame } from "../store";
import type { GameState } from "../types";
import "./perch.css";

export type PerchKind = "sale" | "soldout" | "rankup" | "errand" | "chest" | "idle" | "streak";

export const PERCH_LINES: Record<PerchKind, string[]> = {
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

const MIN_GAP_MS = 18_000;
const SHOW_MS = 4600;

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

function busy(): boolean {
  const g = useGame.getState();
  return useArrival.getState().step != null || g.moments.length > 0 || g.pip.open || g.profileOpen || g.devOpen
    || !!document.querySelector(".a2-sheet, [data-a2-sheet]");
}

/** Pip says something about `kind`, if he has not just spoken and nothing else has the stage. */
export function pipSay(kind: PerchKind, vars: Record<string, string | number | undefined> = {}, opts: { force?: boolean } = {}): boolean {
  const now = Date.now();
  if (!opts.force && (now - lastAt < MIN_GAP_MS || busy())) return false;
  const bank = PERCH_LINES[kind];
  let i = Math.floor(Math.random() * bank.length);
  if (bank.length > 1 && i === lastPick[kind]) i = (i + 1) % bank.length;
  lastPick[kind] = i;
  const text = bank[i].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? (k === "good" ? "goods" : "")));
  lastAt = now;
  sfx.play("coo");
  usePerch.getState().say(text);
  return true;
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
  useEffect(() => watchPerch(), []);
  // Anything else taking the stage sends him quiet.
  const stageBusy = useGame((s) => s.moments.length > 0 || s.pip.open || s.profileOpen || s.devOpen);
  const arriving = useArrival((s) => s.step != null);
  const busyNow = stageBusy || arriving;
  useEffect(() => { if (busyNow) clear(); }, [busyNow, clear]);
  const still = reducedMotion();
  return createPortal(
    <div className="a2 a2-perch" aria-live="polite">
      <AnimatePresence>
        {line && (
          <motion.div key={line.id} className="a2-perch__bubble" role="status"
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
