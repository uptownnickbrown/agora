/* Workshop & Fields: the data and the verbs. One provider fetches the
   catalog (rules), the board (the Market's two live prices) and the meal ledger once, keeps
   prices fresh while the place is open, and exposes `ops`, one function per
   thing a student can do. Each op talks to the real routes, or, in the Lab,
   to the mock, then re-reads /state so the HUD and the pack agree. */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../api";
import { game, useGame } from "../../store";
import { openLane } from "../market/data";
import type { GameState } from "../../types";
import { fixtureBoard, fixtureCatalog, fixtureLane, fixtureRent, labKnobs } from "./fixtures";
import { mock } from "./mock";
import type { Board, Catalog, GatherResult, LaneLite, MealResult, MealStatus, ShopRent } from "./types";
import type { Px } from "./calc";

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
  /** what the shop front costs to keep open each night (GET /shop/front); null on a server without rent */
  rent: ShopRent | null;
  /** the Market's two live numbers (board best_buy / best_sell): the only prices this place shows */
  px: Px;
  /** a good's lane (the visible book) if it has been read; ask with `wantLanes` */
  lane(good: string): LaneLite | null;
  /** read these lanes (again, if they are older than half a minute) */
  wantLanes(goods: string[], force?: boolean): void;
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

  // the live Market numbers: now, after anything that moves coins, and every 45s while visible
  const reloadBoard = useCallback(() => {
    if (offline) { const s = useGame.getState().state; setBoard(fixtureBoard(week, s?.inventory, labKnobs(s).lab_thin)); return; }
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
  // the day's meal ledger is read again when the world day turns, so "2 left" is never yesterday's
  const day = state.world.day;
  useEffect(() => { setMeal(null); reloadMeal(); }, [reloadMeal, day]);

  // the shop's rent: a fixed cost that belongs in any honest count of what a night costs
  const [rent, setRent] = useState<ShopRent | null>(null);
  useEffect(() => {
    if (offline) { setRent(fixtureRent(useGame.getState().state ?? state)); return; }
    api.maybe<{ rent?: ShopRent | null }>("GET", `/worlds/${wid}/shop/front`).then((f) => {
      const r = f?.rent;
      if (live.current && r && typeof r.per_day === "number") setRent(r);
    }).catch(() => {});
  }, [wid, offline, day]);   // eslint-disable-line react-hooks/exhaustive-deps

  // the books: read on demand, so a pile is valued by walking the buyers
  const [lanes, setLanes] = useState<Record<string, LaneLite>>({});
  const laneAt = useRef<Record<string, number>>({});
  const wantLanes = useCallback((goods: string[], force = false) => {
    const now = Date.now();
    for (const g of new Set(goods)) {
      if (!g || (!force && now - (laneAt.current[g] || 0) < 30000)) continue;
      laneAt.current[g] = now;
      if (offline) { const l = fixtureLane(g, week, labKnobs(useGame.getState().state).lab_thin); setLanes((m) => ({ ...m, [g]: l })); continue; }
      api.maybe<LaneLite>("GET", `/worlds/${wid}/markets/${g}/lane`)
        .then((l) => { if (live.current && l && l.curve) setLanes((m) => ({ ...m, [g]: l })); })
        .catch(() => { laneAt.current[g] = 0; });
    }
  }, [wid, offline, week]);
  const lane = useCallback((good: string) => lanes[good] ?? null, [lanes]);

  // "the Market pays N" and "stalls sell at N", read from the board and nowhere
  // else; null when nobody stands on that side (never a remembered or "usual" price)
  const px = useMemo<Px>(() => {
    const row = (good: string) => board?.goods.find((g) => g.id === good);
    const live = (n: number | null | undefined) => (typeof n === "number" && n > 0 ? n : null);
    return { pays: (g) => live(row(g)?.best_buy), asks: (g) => live(row(g)?.best_sell) };
  }, [board]);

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

  const value = useMemo<W>(() => ({ state, wid, catalog, board, meal, rent, px, lane, wantLanes, ops, reloadBoard, goMarket }),
    [state, wid, catalog, board, meal, rent, px, lane, wantLanes, ops, reloadBoard, goMarket]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
