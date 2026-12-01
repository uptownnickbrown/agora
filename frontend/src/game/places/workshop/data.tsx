/* Workshop & Fields: the data and the verbs. One provider fetches the
   catalog (rules), the board (going prices) and the meal ledger once, keeps
   prices fresh while the place is open, and exposes `ops`, one function per
   thing a student can do. Each op talks to the real routes, or, in the Lab,
   to the mock, then re-reads /state so the HUD and the pack agree. */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../api";
import { game, useGame } from "../../store";
import { openLane } from "../market/data";
import type { GameState } from "../../types";
import { fixtureBoard, fixtureCatalog, fixtureMeal } from "./fixtures";
import { mock } from "./mock";
import type { Board, Catalog, GatherResult, MealResult, MealStatus } from "./types";
import type { Going } from "./calc";

export interface Ops {
  gather(good: string, effort: number): Promise<GatherResult | null>;
  craft(output: string, runs: number): Promise<{ crafted: number } | null>;
  eat(good: string): Promise<MealResult | null>;
  build(kind: string): Promise<boolean>;
  upgrade(id: string): Promise<boolean>;
  hire(id: string, workers: number): Promise<boolean>;
  scrubber(id: string): Promise<boolean>;
}

export interface W {
  state: GameState;
  wid: string;
  catalog: Catalog | null;
  board: Board | null;
  meal: MealStatus | null;
  going: Going;
  ops: Ops;
  reloadBoard(): void;
  /** hop to the market on a good's lane, as a buyer or a seller */
  goMarket(good: string, side: "buy" | "sell"): void;
}

const Ctx = createContext<W | null>(null);
export const useW = () => useContext(Ctx)!;

const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : "That did not work. Try again in a moment.");

export function WorkshopProvider({ children }: { children: React.ReactNode }) {
  const state = useGame((s) => s.state)!;
  const wid = useGame((s) => s.wid)!;
  const offline = useGame((s) => s.offline);
  const week = state.world.week;
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [board, setBoard] = useState<Board | null>(null);
  const [meal, setMeal] = useState<MealStatus | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  // the rules: once per week
  useEffect(() => {
    if (offline) { setCatalog(fixtureCatalog(week)); return; }
    api.maybe<Catalog>("GET", `/worlds/${wid}/catalog`).then((c) => { if (live.current && c) setCatalog(c); }).catch(() => {});
  }, [wid, week, offline]);

  // going prices: now, after anything that moves coins, and every 45s while visible
  const reloadBoard = useCallback(() => {
    if (offline) { setBoard(fixtureBoard(week, useGame.getState().state?.inventory)); return; }
    api.maybe<Board>("GET", `/worlds/${wid}/market/board`).then((b) => { if (live.current && b) setBoard(b); }).catch(() => {});
  }, [wid, offline, week]);
  useEffect(() => {
    reloadBoard();
    const t = window.setInterval(() => { if (!document.hidden) reloadBoard(); }, 45000);
    return () => window.clearInterval(t);
  }, [reloadBoard]);

  const reloadMeal = useCallback(() => {
    if (offline) { setMeal(mock.mealStatus()); return; }
    api.maybe<MealStatus>("GET", `/worlds/${wid}/meal`).then((m) => { if (live.current && m) setMeal(m); }).catch(() => {});
  }, [wid, offline]);
  useEffect(() => { reloadMeal(); }, [reloadMeal]);

  const going = useCallback<Going>((good) => {
    const b = board?.goods.find((g) => g.id === good);
    if (b && b.going > 0) return b.going;
    return catalog?.goods.find((g) => g.id === good)?.anchor ?? 0;
  }, [board, catalog]);

  const ops = useMemo<Ops>(() => {
    const cat = () => catalog || fixtureCatalog(week);
    const settle = async (also?: () => void) => { await game().refresh(); also?.(); };
    const run = async <T,>(real: () => Promise<T>, fake: () => T, after?: () => void): Promise<T | null> => {
      try {
        const out = offline ? fake() : await real();
        await settle(after);
        return out;
      } catch (e) {
        game().notify(errText(e), true);
        return null;
      }
    };
    return {
      gather: (good, effort) => run(
        () => api.post(`/worlds/${wid}/gather`, { good_id: good, effort, roll: true }),
        () => mock.gather(cat(), good, effort)),
      craft: (output, runs) => run(
        () => api.post(`/worlds/${wid}/craft`, { output, runs }),
        () => mock.craft(cat(), output, runs), reloadBoard),
      eat: (good) => run(
        () => api.post(`/worlds/${wid}/meal`, { good_id: good }),
        () => mock.eat(good), reloadMeal),
      build: async (kind) => (await run(() => api.post(`/worlds/${wid}/facilities`, { kind }), () => mock.build(cat(), kind), reloadBoard)) != null,
      upgrade: async (id) => (await run(() => api.post(`/worlds/${wid}/facilities/${id}/upgrade`), () => mock.upgrade(cat(), id), reloadBoard)) != null,
      hire: async (id, workers) => (await run(() => api.post(`/worlds/${wid}/facilities/${id}/workers`, { workers }), () => mock.hire(cat(), id, workers))) != null,
      scrubber: async (id) => (await run(() => api.post(`/worlds/${wid}/facilities/${id}/scrubber`), () => mock.scrubber(cat(), id), reloadBoard)) != null,
    };
  }, [wid, offline, catalog, week, reloadBoard, reloadMeal]);

  const goMarket = useCallback((good: string, side: "buy" | "sell") => {
    // straight to that good's lane, on the right side (market/data is tiny: api + store)
    openLane(good, side);
  }, []);

  const value = useMemo<W>(() => ({ state, wid, catalog, board, meal, going, ops, reloadBoard, goMarket }),
    [state, wid, catalog, board, meal, going, ops, reloadBoard, goMarket]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
