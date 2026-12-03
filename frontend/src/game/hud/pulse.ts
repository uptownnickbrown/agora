/* Badge pulses: when a badge appears or its number changes, it pulses ONCE,
   wherever it is drawn (the map, the nav, the desktop tabs). The watcher is
   mounted once by the shell and remembers the last badges it saw at module
   level, so walking back into the town never replays old news. */
import { useEffect } from "react";
import { create } from "zustand";
import { badgesOf } from "../model";
import type { PlaceId } from "../places";
import { useGame } from "../store";

interface PulseStore { ids: Partial<Record<PlaceId, number>>; mark: (ids: PlaceId[]) => void }
let seq = 1;
export const usePulse = create<PulseStore>((set) => ({
  ids: {},
  mark(ids) {
    const next: Partial<Record<PlaceId, number>> = {};
    ids.forEach((id) => { next[id] = seq++; });
    set((s) => ({ ids: { ...s.ids, ...next } }));
  },
}));

/** The pulse token for a place: it changes each time the badge changes; a component keys its animation on it. */
export function usePulseOf(id: PlaceId | string | null | undefined): number {
  return usePulse((s) => (id ? s.ids[id as PlaceId] ?? 0 : 0));
}

const sig = (b?: { count?: number; tone?: string } | null) => (b ? `${b.count ?? "dot"}:${b.tone ?? ""}` : "");
let last: Record<string, string> | null = null;
let lastWho = "";

/** Mount once inside the shell. */
export function useBadgePulse() {
  const state = useGame((s) => s.state);
  const signals = useGame((s) => s.signals);
  const crierSeen = useGame((s) => s.crierSeenDay);
  useEffect(() => {
    if (!state) return;
    const who = `${state.world.id}:${state.player.id}`;
    const now: Record<string, string> = {};
    const badges = badgesOf(state, signals, crierSeen, useGame.getState().shopSeenDay);
    for (const [id, b] of Object.entries(badges)) if (b) now[id] = sig(b);
    if (last == null || who !== lastWho) { last = now; lastWho = who; return; }
    // a badge that is new, or whose number went up or changed; one that merely went away stays quiet
    const changed = Object.keys(now).filter((id) => last![id] !== now[id]);
    last = now;
    if (changed.length) usePulse.getState().mark(changed as PlaceId[]);
  }, [state, signals, crierSeen]);
}
