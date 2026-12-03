/* What Pip's screens share: today's forecast, the ledger and the conversation.
   One small store, so the Roost, the nav sheet and the desk tiles all show the
   same thing and a chat carries on wherever you open it. */
import { create } from "zustand";
import { game } from "../store";
import type { GameState } from "../types";
import { pipApi } from "./api";
import { pipReact } from "./mood";
import type { ChatMsg, Forecast, ForecastPast, Skill } from "./types";

const GREETING = "Ask me anything about your shop, the market or the week's ideas. I answer straight, and I use your real numbers.";

interface PipData {
  wid: string | null;
  forecast: Forecast | null;
  /** "none": this server has no forecasts yet */
  forecastStatus: "idle" | "loading" | "ready" | "none" | "error";
  /** the student's own resolved calls, newest first; null until read */
  past: ForecastPast[] | null;
  skills: Skill[] | null;
  skillsError: boolean;
  msgs: ChatMsg[];
  chatLoaded: boolean;
  chatBusy: boolean;
  /** today's budget for live answers is used up; Pip answers from his notes */
  chatSpent: boolean;
  /** bumps when yesterday's reveal is opened on this device, so tiles stop announcing it */
  revealSeen: number;
  loadForecast: (force?: boolean) => Promise<Forecast | null>;
  setForecast: (f: Forecast | null) => void;
  loadPast: (force?: boolean) => Promise<void>;
  loadSkills: (force?: boolean) => Promise<void>;
  loadChat: () => Promise<void>;
  send: (text: string) => Promise<void>;
  retry: () => void;
}

const blank = { revealSeen: 0, past: null, forecast: null, forecastStatus: "idle" as const, skills: null, skillsError: false, msgs: [], chatLoaded: false, chatBusy: false, chatSpent: false };
let forecastAt = 0, skillsAt = 0, pastAt = 0;

export const usePipData = create<PipData>((set, get) => {
  /** Everything here belongs to one world; walking into another starts clean. */
  const sync = () => {
    const wid = game().wid;
    if (wid !== get().wid) { forecastAt = 0; skillsAt = 0; pastAt = 0; set({ ...blank, wid }); }
    return wid;
  };
  return {
    wid: null, ...blank,

    async loadForecast(force) {
      const wid = sync();
      const s = get();
      if (!force && s.forecastStatus !== "idle" && Date.now() - forecastAt < 60_000) return s.forecast;
      if (s.forecastStatus === "idle") set({ forecastStatus: "loading" });
      try {
        const f = await pipApi().forecast();
        if (game().wid !== wid) return null;
        forecastAt = Date.now();
        set({ forecast: f, forecastStatus: f ? "ready" : "none" });
        return f;
      } catch {
        if (game().wid === wid && !get().forecast) set({ forecastStatus: "error" });
        return get().forecast;
      }
    },
    setForecast(f) { forecastAt = Date.now(); set({ forecast: f, forecastStatus: f ? "ready" : "none" }); },

    async loadPast(force) {
      const wid = sync();
      if (!force && get().past && Date.now() - pastAt < 120_000) return;
      try {
        const past = await pipApi().pastCalls();
        if (game().wid !== wid) return;
        pastAt = Date.now();
        set({ past });
      } catch { if (game().wid === wid && !get().past) set({ past: [] }); }
    },

    async loadSkills(force) {
      const wid = sync();
      if (!force && get().skills && Date.now() - skillsAt < 30_000) return;
      try {
        const skills = await pipApi().mastery();
        if (game().wid !== wid) return;
        skillsAt = Date.now();
        set({ skills, skillsError: false });
      } catch { if (game().wid === wid && !get().skills) set({ skillsError: true }); }
    },

    async loadChat() {
      const wid = sync();
      if (get().chatLoaded) return;
      try {
        const msgs = await pipApi().history();
        if (game().wid !== wid || get().msgs.length) return;
        set({ msgs, chatLoaded: true });
      } catch { set({ chatLoaded: true }); }
    },

    async send(text) {
      const wid = sync();
      const message = text.trim();
      if (!message || get().chatBusy) return;
      set({ msgs: [...get().msgs.filter((m) => !m.failed), { role: "user", content: message }], chatBusy: true });
      pipReact("thinking", null, 0);
      try {
        const out = await pipApi().chat(message);
        if (game().wid !== wid) return;
        set({ msgs: [...get().msgs, { role: "tutor", content: out.reply || "Hm. I lost my thread. Ask me that again?", canned: out.canned }], chatBusy: false, chatSpent: out.budget_spent });
        pipReact("talking", null, 2600);
      } catch {
        if (game().wid !== wid) return;
        set({ msgs: [...get().msgs, { role: "tutor", content: "My inkwell ran dry mid-sentence. Give me a moment and ask again.", failed: true }], chatBusy: false });
        pipReact("concerned", null, 2600);
      }
    },
    retry() {
      const msgs = get().msgs;
      const lastUser = [...msgs].reverse().find((m) => m.role === "user");
      if (!lastUser) return;
      // drop the failed exchange and say it again
      const cut = msgs.lastIndexOf(lastUser);
      set({ msgs: msgs.slice(0, cut) });
      void get().send(lastUser.content);
    },
  };
});

export const PIP_GREETING = GREETING;

/* ───────── three things worth asking, drawn from where the student stands ───────── */

const EVENT_WORD: Record<string, string> = { festival: "the festival", drought: "the drought", smog: "the smog", tournament: "the tournament", ceiling: "the price ceiling", price_ceiling: "the price ceiling", tax: "the new tax", quota: "the fishing quota", subsidy: "the subsidy" };

export function suggestPrompts(state: GameState | null, forecast: Forecast | null, asked: string[] = []): string[] {
  const out: string[] = [];
  const add = (s: string) => { if (!out.includes(s)) out.push(s); };
  if (state) {
    const goods = state.goods ?? [], inv = state.inventory ?? {};
    const name = (id: string) => (goods.find((g) => g.id === id)?.name ?? id).toLowerCase();
    // Nothing here asks Pip to reason through today's open call: that is the student's to make.
    if (forecast?.today && !forecast.today.mine && !forecast.yesterday) add("How does Call It work, and what do feathers do?");
    const open = forecast?.today && !forecast.today.mine ? forecast.today.good_id : null;
    const top = Object.entries(inv).filter(([id, q]) => q > 0 && id !== open).sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] >= 3) add(`I am holding ${top[1]} ${name(top[0])}. Sell today or wait?`);
    // while the call is open, "what does the festival do to prices" IS the call, so that one waits until it is sealed
    const callOpen = !!forecast?.today && !forecast.today.mine;
    const cond = (state.world.conditions ?? []).find((c) => EVENT_WORD[c.kind]) ?? (state.world.variant && EVENT_WORD[state.world.variant] ? { kind: state.world.variant } : null);
    if (cond && !callOpen) add(`What does ${EVENT_WORD[cond.kind]} mean for my prices?`);
    if (state.badges?.shop_empty) add("My shelves are bare. What should I stock first?");
    else add("How do I know if my shop prices are too high?");
    if ((state.player.effort ?? 0) >= 12) add(`What is the best use of my ${state.player.effort} effort today?`);
    const ahead = state.player.standing?.ahead;
    if (ahead?.merchant) add(`How do I catch up with ${ahead.merchant}?`);
    if (state.loan) add("Is my loan worth keeping?");
  }
  if (!(forecast?.today && !forecast.today.mine)) add("Why did prices move today?");
  add("What should I do first tomorrow?");
  add("Explain supply and demand using my shop.");
  add("What is the one idea from this week I should not miss?");
  add("Quiz me on something I got wrong lately.");
  // a chip that has been asked in this conversation is retired
  const gone = new Set(asked.map((a) => a.trim().toLowerCase()));
  return out.filter((p) => !gone.has(p.toLowerCase())).slice(0, 3);
}
