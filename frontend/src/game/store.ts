/* The game store (zustand). One place for: the player's /state, where you
   are, toasts, the moments queue, Pip, and the live world socket.

     const coins = useGame((s) => s.state?.player.coins);      // subscribe to a slice
     const { go, notify, refresh } = game();                   // actions, from anywhere

   Rules of the road:
   - Balances come from the server. After any action call `await refresh()`;
     never set coins or effort locally.
   - `notify("Sold 3 bread for 447")` for small feedback; `pushMoment(...)`
     for anything worth stopping the game for.
   - `go("market")` navigates; Back always returns to town.               */
import { create } from "zustand";
import { api, ApiError, worldSocketUrl } from "../api";
import { haptic, sfx, SfxName } from "../juice";
import { artSlug, errandFrom, headlineOf, normalizeDawn, rankOf, variantForEvent, variantOf, RANKS } from "./model";
import { PlaceId, resolvePlace, TownVariant } from "./places";
import type { GameState, Moment, Signals, Toast, ToastTone, WorldEvent } from "./types";

/** Server refusals arrive lower-case ("not enough coins"); toasts read as sentences. */
export function sentence(m: string): string {
  const t = (m ?? "").trim();
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

/** Network and server noise in plain words. Everything else passes through (the server's own sentences are already readable). */
export function plainMessage(m: string): string {
  const t = (m ?? "").trim();
  if (/failed to fetch|networkerror|load failed|network request failed|network connection was lost|err_internet/i.test(t)) return "Cannot reach the town right now. Check your connection and try again.";
  if (/timed? ?out|timeout|aborted|the operation was aborted/i.test(t)) return "The town is slow to answer. Give it a moment and try again.";
  if (/^(internal server error|bad gateway|service unavailable|gateway time-?out|50\d)\b/i.test(t)) return "The Guild clerk dropped something. Try again in a moment.";
  if (/unexpected token|is not valid json|json\.parse/i.test(t)) return "The town sent back gibberish. Try again in a moment.";
  return t;
}

export type PlaceParams = Record<string, string>;

export type NotifyInput = string | { message: string; tone?: ToastTone; sound?: SfxName | false };

type Status = "idle" | "loading" | "ready" | "forbidden" | "error";

export interface GameStore {
  wid: string | null;
  status: Status;
  state: GameState | null;
  signals: Signals;
  /** where the player is */
  place: PlaceId;
  /** where they just were (drives the travel transition) */
  from: PlaceId | null;
  /** the `?k=v` part of the address: which lane, which room. Places read it; the URL keeps it across reloads. */
  params: PlaceParams;
  /** bumped when the player taps the tab they are already on: the place remounts at its home */
  placeKey: number;
  /** the instructor's "god" view, for instructors who are also enrolled */
  instructorView: boolean;
  toasts: Toast[];
  /** moments[0] is on stage; the rest wait their turn */
  moments: Moment[];
  pip: { open: boolean; mode: "chat" | "check" };
  socket: "off" | "connecting" | "open";
  /** last day the Crier was opened on this device (null: never) */
  crierSeenDay: number | null;
  /** streak remembered from the one response that pays the daily bonus */
  streakCache: number | null;
  devOpen: boolean;
  /** the sign painter's sheet (shop name and portrait) */
  profileOpen: boolean;
  /** true in the Lab: there is no server, so nothing may call the API */
  offline: boolean;
  /** playtest only: force a town repaint regardless of the server or the clock */
  devVariant: TownVariant | null;

  enter: (wid: string) => void;
  leave: () => void;
  /** Re-read /state. Resolves to the new state (or null on failure). */
  refresh: () => Promise<GameState | null>;
  /** Re-read the light town reads behind badges and the Today tray. */
  refreshSignals: (force?: boolean) => Promise<void>;
  go: (place: PlaceId | string, opts?: { replace?: boolean; params?: PlaceParams }) => void;
  /** Rewrite the address bar's `?k=v` for the place you are in (no navigation, no history entry). */
  setParams: (params: PlaceParams) => void;
  /** Send the current place back to its home (what tapping the active nav tab does). */
  resetPlace: () => void;
  setInstructorView: (on: boolean) => void;
  /** A toast. `notify("...", true)` (the v1 signature) marks an error. */
  notify: (input: NotifyInput, error?: boolean) => void;
  dismissToast: (id: number) => void;
  /** Queue one or more full-screen moments. `front` jumps the queue. */
  pushMoment: (m: Moment | Moment[], opts?: { front?: boolean }) => void;
  /** The moment on stage is finished; bring on the next. */
  nextMoment: () => void;
  openPip: (mode?: "chat" | "check") => void;
  closePip: () => void;
  markCrierRead: () => void;
  /** Ask the server for the dawn report and stage it. `force` ignores "already seen today". */
  checkDawn: (force?: boolean) => Promise<boolean>;
  setDevOpen: (on: boolean) => void;
  setProfileOpen: (on: boolean) => void;
}

/* ───────── module-private machinery ───────── */

const POLL_MS = 20_000;
const SIGNALS_TTL = 45_000;
let pollTimer: number | null = null;
let ws: WebSocket | null = null;
let wsRetry: number | null = null;
let wsBackoff = 1000;
let wsWid: string | null = null;
let toastSeq = 1;
let primed = false;
let pollFails = 0;
let staleToast = false;
let refreshing: Promise<GameState | null> | null = null;
const worldListeners = new Set<(e: WorldEvent) => void>();

const ls = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  num(k: string): number | null { const v = ls.get(k); const n = v == null ? NaN : Number(v); return isFinite(n) ? n : null; },
};

/** "What this means for you", per event painting. Canned on purpose: it is
    shown the moment the news breaks, with no model in the loop. */
const EVENT_MEANS: Record<string, string> = {
  festival: "Visitors pour in hungry and free with their coppers. Food and finery sell fast while it lasts, then glut when they leave.",
  drought: "Grain is scarce, so everything made from it costs more to make. Sell dear, or stock up before the price climbs again.",
  decree: "The Crown has capped a price. Expect queues and bare shelves at that price, and think about what you could sell instead.",
  auction: "Licences are going under the hammer. Work out what one would earn you before you name a number.",
  gray_skies: "The workshops are smoking up the district. Dirty works cost everyone a little, and cleaning yours up costs you.",
  fishery_collapse: "The water is nearly empty. Every cast now takes from what is left for the whole class.",
  market_wars: "The Houses are competing in the open market. Every trade you make this week counts for yours.",
  merchant: "A trade route is leaving town. Buy low at one stop, sell high at the next, and mind your cargo space.",
  charter: "The Guild is granting charters. Read the terms before you sign anything.",
};

/** Subscribe to live world events (trades, day closes). Returns unsubscribe. */
export function onWorldEvent(fn: (e: WorldEvent) => void): () => void {
  worldListeners.add(fn);
  return () => { worldListeners.delete(fn); };
}

/* ───────── routing: #/{worldId}/{place} ───────── */

const HASH_RE = /^#\/([0-9a-f-]{36})(?:\/([a-z]+))?(?:\?(.*))?$/;

function readQuery(q: string | undefined): PlaceParams {
  const out: PlaceParams = {};
  if (!q) return out;
  new URLSearchParams(q).forEach((v, k) => { if (k && v) out[k] = v; });
  return out;
}

export function parseHash(): { wid: string | null; view: string | null; params: PlaceParams } {
  const m = location.hash.match(HASH_RE);
  return { wid: m?.[1] || null, view: m?.[2] || null, params: readQuery(m?.[3]) };
}

export function hashFor(wid: string | null, view?: string | null, params?: PlaceParams | null): string {
  if (!wid) return "#";
  const base = `#/${wid}${view && view !== "town" ? `/${view}` : ""}`;
  const q = params && view && view !== "town" ? new URLSearchParams(params).toString() : "";
  return q ? `${base}?${q}` : base;
}

/** History depth we created inside the game: 0 at town, 1 inside a place. */
function depth(): number {
  return (history.state && typeof history.state.a2 === "number") ? history.state.a2 : 0;
}

/* ───────── the store ───────── */

export const useGame = create<GameStore>((set, get) => {
  function applyUrl() {
    const { wid, view, params } = parseHash();
    const s = get();
    if (!s.wid || wid !== s.wid) return;
    const god = view === "god";
    const place = god ? s.place : resolvePlace(view);
    if (place !== s.place || god !== s.instructorView) {
      set({ from: s.place, place, instructorView: god, params });
      if (place === "town") get().refreshSignals();
    } else if (!god && JSON.stringify(params) !== JSON.stringify(s.params)) {
      // Same place, a different room or lane (a pasted link, the back button).
      set({ params });
    }
  }

  function startPolling() {
    stopPolling();
    pollTimer = window.setInterval(() => {
      if (document.visibilityState === "visible" && get().status === "ready") get().refresh();
    }, POLL_MS);
  }
  function stopPolling() { if (pollTimer != null) { window.clearInterval(pollTimer); pollTimer = null; } }

  let wentOffline = false;
  function onOffline() {
    if (get().status !== "ready") return;
    wentOffline = true;
    get().notify({ message: "You are offline. What you see is the last the town told us. We will catch up when you are back.", tone: "error", sound: false });
  }
  function onOnline() {
    if (!wentOffline) return;
    wentOffline = false;
    get().notify({ message: "Back online. Catching up with the town.", tone: "good", sound: false });
    get().refresh(); get().refreshSignals(true);
    const w = get().wid;
    if (w && !ws) connect(w);
  }

  function onVisible() {
    if (document.visibilityState !== "visible") return;
    const s = get();
    if (s.status === "ready") { s.refresh(); s.refreshSignals(); }
    if (s.wid && !ws) connect(s.wid);
  }

  function connect(wid: string) {
    disconnect();
    const url = worldSocketUrl(wid);
    if (!url || typeof WebSocket === "undefined") return;
    wsWid = wid;
    set({ socket: "connecting" });
    let sock: WebSocket;
    try { sock = new WebSocket(url); } catch { scheduleReconnect(); return; }
    ws = sock;
    sock.onopen = () => { if (ws === sock) { wsBackoff = 1000; set({ socket: "open" }); } };
    sock.onmessage = (ev) => {
      let msg: WorldEvent | null = null;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (!msg || typeof msg.type !== "string") return;
      worldListeners.forEach((fn) => { try { fn(msg!); } catch { /* a listener must not kill the socket */ } });
      if (msg.type === "day_closed") {
        get().refresh().then(() => { get().refreshSignals(true); });
      }
    };
    sock.onclose = (ev) => {
      if (ws !== sock) return;
      ws = null;
      set({ socket: "off" });
      // 4401: the token was rejected; 4403: not a member. Retrying cannot help.
      if (ev.code === 4401 || ev.code === 4403 || ev.code === 1008) return;
      scheduleReconnect();
    };
    sock.onerror = () => { /* onclose follows */ };
  }
  function scheduleReconnect() {
    if (wsRetry != null || !wsWid) return;
    const wid = wsWid;
    wsRetry = window.setTimeout(() => {
      wsRetry = null;
      if (get().wid === wid && get().status !== "forbidden") connect(wid);
    }, wsBackoff + Math.random() * 400);
    wsBackoff = Math.min(30_000, wsBackoff * 2);
  }
  function disconnect() {
    if (wsRetry != null) { window.clearTimeout(wsRetry); wsRetry = null; }
    wsWid = null;
    if (ws) { const old = ws; ws = null; old.onclose = null; try { old.close(); } catch { /* already closed */ } }
    if (get().socket !== "off") set({ socket: "off" });
  }

  /** Compare the new /state with what this device has seen and queue moments. */
  function detectMoments(prev: GameState | null, next: GameState) {
    const pid = next.player.id;
    const queue: Moment[] = [];

    // The streak purse: /state carries it on exactly one response per world day.
    if (next.daily_bonus) {
      const key = `a2_chest_${pid}`;
      const stamp = `${next.world.id}:${next.world.day}`;
      ls.set(`a2_streak_${pid}`, JSON.stringify({ day: next.world.day, n: next.daily_bonus.streak }));
      set({ streakCache: next.daily_bonus.streak });
      if (ls.get(key) !== stamp) {
        ls.set(key, stamp);
        queue.push({ kind: "chest", key: `chest:${stamp}`, streak: next.daily_bonus.streak, coins: next.daily_bonus.coins });
      }
    }

    // Achievements: the first load on a device records the past silently.
    const achKey = `agora_ach_${pid}`;
    const ids = next.achievements.map((a) => a.id);
    const seenRaw = ls.get(achKey);
    if (seenRaw == null) ls.set(achKey, JSON.stringify(ids));
    else {
      let seen: string[] = [];
      try { seen = JSON.parse(seenRaw); } catch { /* corrupt: treat as empty */ }
      const fresh = next.achievements.filter((a) => !seen.includes(a.id));
      if (fresh.length) {
        ls.set(achKey, JSON.stringify(ids));
        // One at a time, but never a parade: past three, the two that matter
        // most are staged and the rest share one card.
        const ordered = [...fresh].sort((a, b) => Number(!!b.trophy) - Number(!!a.trophy));
        const staged = ordered.length > 3 ? ordered.slice(0, 2) : ordered;
        for (const a of staged) queue.push({ kind: "achievement", key: `ach:${a.id}`, name: a.name, trophy: a.trophy });
        const rest = ordered.slice(staged.length);
        if (rest.length) {
          queue.push({
            kind: "card", key: `ach:more:${rest.map((a) => a.id).join(",")}`,
            eyebrow: "The trophy wall", title: `And ${rest.length} more honours`,
            body: `${rest.map((a) => a.name).join(", ")}. They are all on your wall at the shop.`,
            cta: "Splendid",
          });
        }
      }
    }

    // Rank: only when the server tells us (v1 has no renown).
    const rank = rankOf(next);
    if (rank.known) {
      const rkKey = `a2_rank_${pid}`;
      const was = ls.num(rkKey);
      if (was == null) ls.set(rkKey, String(rank.index));
      else if (rank.index > was) {
        ls.set(rkKey, String(rank.index));
        queue.push({ kind: "rankup", key: `rank:${rank.index}`, from: RANKS[was]?.name ?? "Peddler", to: rank.name, index: rank.index, perks: RANKS[rank.index] ? [RANKS[rank.index].perk] : undefined });
      } else if (rank.index < was) ls.set(rkKey, String(rank.index));
    }

    // A new day since the last look: the dawn report plays first, and the
    // rewards queue behind it (the report is fetched, so they wait for it).
    const newDay = !prev || prev.world.day !== next.world.day;
    const after = () => { if (queue.length) get().pushMoment(queue); };
    if (newDay && next.dawn?.pending) get().checkDawn().then(after, after);
    else { after(); if (newDay) get().checkDawn(); }
  }

  /** Event cards. A scripted condition with a painting (festival, drought,
      smog, the Market Wars: v2's world.conditions) or a fresh Crier headline
      with one (v1) arrives as a full-screen card, once per device. Old news
      is remembered silently: it is the Crier's job. Runs when the Crier loads. */
  function detectEvent() {
    const { state, signals, wid } = get();
    if (!state || !wid) return;
    const today = state.world.day;
    const seenKey = `a2_events_${state.player.id}`;
    let seen: string[] = [];
    try { const raw = JSON.parse(ls.get(seenKey) || "[]"); if (Array.isArray(raw)) seen = raw; } catch { /* corrupt: start over */ }
    const before = seen.length;
    const lead = headlineOf(state, signals);
    const fresh: Moment[] = [];
    const card = (stamp: string, art: string, title: string, body?: string): Moment => ({
      kind: "event", key: `event:${stamp}`, title, body, means: EVENT_MEANS[art], art, variant: variantForEvent(art),
    });

    for (const c of state.world.conditions ?? []) {
      const art = artSlug(c.art);
      if (!art) continue;
      const stamp = `${wid}:${c.kind}:${c.since_day ?? ""}`;
      if (seen.includes(stamp)) continue;
      seen.push(stamp);
      if (c.since_day != null && c.since_day < today - 1) continue;
      const told = lead && lead.art === art ? lead : null;
      fresh.push(card(stamp, art, told?.title || c.title || "News from the Crier", told?.body));
    }

    if (lead?.art && lead.kind !== "market_report" && lead.kind !== "report") {
      const stamp = `${wid}:${lead.day ?? ""}:${lead.title}`;
      if (!seen.includes(stamp)) {
        seen.push(stamp);
        const old = lead.day != null && lead.day < today - 1;
        if (!old && !fresh.some((m) => m.kind === "event" && m.art === lead.art)) fresh.push(card(stamp, lead.art, lead.title, lead.body));
      }
    }

    if (seen.length !== before) ls.set(seenKey, JSON.stringify(seen.slice(-60)));
    if (fresh.length) get().pushMoment(fresh);
  }

  return {
    wid: null,
    status: "idle",
    state: null,
    signals: { loadedAt: 0 },
    place: "town",
    from: null,
    params: {},
    placeKey: 0,
    instructorView: false,
    toasts: [],
    moments: [],
    pip: { open: false, mode: "chat" },
    socket: "off",
    crierSeenDay: null,
    streakCache: null,
    devOpen: false,
    profileOpen: false,
    offline: false,
    devVariant: null,

    enter(wid) {
      const { view, params: q } = parseHash();
      const place = view === "god" ? "town" : resolvePlace(view);
      const params = place === "town" ? {} : q;
      set({
        wid, status: "loading", state: null, signals: { loadedAt: 0 }, place, from: null, params, placeKey: 0,
        instructorView: view === "god", moments: [], pip: { open: false, mode: "chat" }, devOpen: false, profileOpen: false,
        crierSeenDay: null, streakCache: null,
      });
      // Seed history so Back from a deep-linked place lands on the town.
      if (place !== "town" && view !== "god" && depth() === 0) {
        history.replaceState({ a2: 0 }, "", hashFor(wid, "town"));
        history.pushState({ a2: 1 }, "", hashFor(wid, place, params));
      } else if (view && view !== "god" && resolvePlace(view) !== view) {
        history.replaceState({ a2: depth() }, "", hashFor(wid, place, params));   // canonicalise v1 ids
      }
      window.addEventListener("popstate", applyUrl);
      window.addEventListener("hashchange", applyUrl);
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("offline", onOffline);
      window.addEventListener("online", onOnline);
      get().refresh().then((st) => {
        if (get().wid !== wid) return;
        if (st) { startPolling(); connect(wid); get().refreshSignals(true); }
      });
    },

    leave() {
      stopPolling();
      disconnect();
      window.removeEventListener("popstate", applyUrl);
      window.removeEventListener("hashchange", applyUrl);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      set({ wid: null, status: "idle", state: null, moments: [], toasts: [], place: "town", from: null, params: {}, instructorView: false, pip: { open: false, mode: "chat" } });
    },

    refresh() {
      const wid = get().wid;
      if (!wid) return Promise.resolve(null);
      if (refreshing) return refreshing;
      refreshing = (async () => {
        try {
          const next: GameState = await api.get(`/worlds/${wid}/state`);
          if (get().wid !== wid) return null;
          const prev = get().state;
          const pid = next.player.id;
          const patch: Partial<GameStore> = { state: next, status: "ready" };
          if (!prev) {
            patch.crierSeenDay = ls.num(`a2_crier_${pid}`);
            try {
              const c = JSON.parse(ls.get(`a2_streak_${pid}`) || "null");
              if (c && typeof c.n === "number" && typeof c.day === "number" && next.world.day - c.day <= 1) {
                patch.streakCache = c.n + (next.world.day - c.day);
              }
            } catch { /* ignore */ }
          }
          set(patch);
          if (staleToast) { staleToast = false; get().notify({ message: "The town is answering again.", tone: "good", sound: false }); }
          pollFails = 0;
          detectMoments(prev, next);
          return next;
        } catch (e) {
          if (get().wid !== wid) return null;
          // The numbers on screen are getting old: say so once, plainly, instead of failing silently.
          if (!(e instanceof ApiError) && get().state && ++pollFails === 2 && !staleToast) {
            staleToast = true;
            get().notify({ message: "The town has stopped answering. The numbers on screen may be a little old.", tone: "error", sound: false });
          }
          if (e instanceof ApiError && e.status === 403) set({ status: "forbidden" });
          else if (!get().state) set({ status: "error" });
          return null;
        } finally {
          refreshing = null;
        }
      })();
      return refreshing;
    },

    async refreshSignals(force = false) {
      const { wid, signals, status, state } = get();
      if (!wid || status !== "ready" || !state) return;
      if (!force && Date.now() - signals.loadedAt < SIGNALS_TTL) return;
      set({ signals: { ...signals, loadedAt: Date.now() } });
      const base = `/worlds/${wid}`;
      // v2 sends its own hub flags and errands; v1 needs two extra light reads.
      // (Only ask for endpoints this server has: a 404 is noise in the console.)
      const v2 = state.badges != null;
      const [crier, boards, puzzle, shop, errands] = await Promise.all([
        api.get(`${base}/crier`).catch(() => null),
        api.get(`${base}/leaderboards`).catch(() => null),
        v2 ? null : api.get(`${base}/puzzle`).catch(() => null),
        api.get(`${base}/shop`).catch(() => null),
        state.errands != null ? api.maybe("GET", `${base}/errands`).catch(() => null) : null,
      ]);
      if (get().wid !== wid) return;
      const next: Signals = { loadedAt: Date.now() };
      if (puzzle && typeof puzzle === "object") {
        next.puzzle = { solved: !!puzzle.solved, finished: !!(puzzle.finished || puzzle.solved), streak: Number(puzzle.streak) || 0 };
      }
      if (Array.isArray(crier)) {
        next.crier = { latestDay: crier.reduce((m: number, p: any) => Math.max(m, Number(p.day) || 0), 0), posts: crier };
      }
      const listings = Array.isArray(shop) ? shop : Array.isArray(shop?.listings) ? shop.listings : null;
      if (listings) {
        next.shop = {
          listings: listings.length,
          stocked: listings.filter((l: any) => (l.qty ?? 0) > 0).length,
          soldYesterday: listings.reduce((n: number, l: any) => n + (Number(l.sold_yesterday) || 0), 0),
        };
      }
      if (boards && Array.isArray(boards.wealth)) next.boards = { wealth: boards.wealth };
      if (errands && Array.isArray(errands.items)) {
        next.errands = {
          items: errands.items.map(errandFrom),
          allDone: !!errands.all_done,
          chest: { claimable: !!errands.chest?.claimable, claimed: !!errands.chest?.claimed },
        };
      }
      set({ signals: next });
      detectEvent();
    },

    go(target, opts) {
      const s = get();
      if (!s.wid) return;
      const place = resolvePlace(target);
      // A link to a lane: tell the Market where to open before it mounts. Its
      // data module is tiny (api + store), so this does not drag the screen in.
      if (place === "market" && opts?.params?.good && !primed) {
        const { good, side } = opts.params;
        import("./places/market/data").then((m) => {
          m.primeLane(good, side === "buy" || side === "sell" ? side : undefined);
          primed = true;
          try { get().go(place, opts); } finally { primed = false; }
        });
        return;
      }
      const params = place === "town" ? {} : opts?.params ?? {};
      if (place === s.place && !s.instructorView) {
        // Same place, new address (a deep link while you are already there): update in place.
        if (opts?.params) { get().setParams(params); set({ placeKey: s.placeKey + 1 }); }
        return;
      }
      sfx.play(place === "town" ? "page" : "whoosh");
      if (place === "town") {
        // Prefer a real Back so the browser's stack stays one deep.
        if (depth() > 0 && !opts?.replace) { history.back(); return; }
        history.replaceState({ a2: 0 }, "", hashFor(s.wid, "town"));
      } else if (s.place === "town" && !s.instructorView && !opts?.replace) {
        history.pushState({ a2: 1 }, "", hashFor(s.wid, place, params));
      } else {
        history.replaceState({ a2: depth() }, "", hashFor(s.wid, place, params));
      }
      set({ from: s.place, place, params, instructorView: false });
      if (place === "town") get().refreshSignals();
    },

    setParams(params) {
      const s = get();
      if (!s.wid || s.place === "town") return;
      const clean: PlaceParams = {};
      for (const [k, v] of Object.entries(params)) if (k && v != null && v !== "") clean[k] = String(v);
      try { history.replaceState(history.state, "", hashFor(s.wid, s.place, clean)); } catch { /* sandboxed frame: the link is a nicety */ }
      set({ params: clean });
    },

    resetPlace() {
      const s = get();
      if (!s.wid || s.place === "town") return;
      sfx.play("page");
      try { history.replaceState(history.state, "", hashFor(s.wid, s.place)); } catch { /* ignore */ }
      set({ params: {}, placeKey: s.placeKey + 1 });
    },

    setInstructorView(on) {
      const s = get();
      if (!s.wid) return;
      history.replaceState({ a2: depth() }, "", hashFor(s.wid, on ? "god" : s.place));
      set({ instructorView: on });
    },

    notify(input, error) {
      const raw = typeof input === "string" ? input : input.message;
      const message = sentence(plainMessage(raw));
      const t: Toast = typeof input === "string"
        ? { id: toastSeq++, message, tone: error ? "error" : "info" }
        : { id: toastSeq++, message, tone: input.tone ?? (error ? "error" : "info") };
      const cue = typeof input === "object" && input.sound !== undefined ? input.sound : (t.tone === "error" ? "deny" : t.tone === "good" ? "chime" : "pop");
      if (cue) sfx.play(cue);
      if (t.tone === "error") haptic("error");
      // Newest last; never more than three on screen; an identical message replaces itself.
      set({ toasts: [...get().toasts.filter((x) => x.message !== t.message), t].slice(-3) });
    },

    dismissToast(id) { set({ toasts: get().toasts.filter((t) => t.id !== id) }); },

    pushMoment(m, opts) {
      const incoming = (Array.isArray(m) ? m : [m]).filter((x) => !x.key || !get().moments.some((q) => q.key === x.key));
      if (!incoming.length) return;
      const cur = get().moments;
      if (opts?.front && cur.length) set({ moments: [cur[0], ...incoming, ...cur.slice(1)] });
      else if (opts?.front) set({ moments: [...incoming, ...cur] });
      else set({ moments: [...cur, ...incoming] });
    },

    nextMoment() { set({ moments: get().moments.slice(1) }); },

    openPip(mode = "chat") { sfx.play("coo"); set({ pip: { open: true, mode } }); },
    closePip() { set({ pip: { ...get().pip, open: false } }); },

    markCrierRead() {
      const s = get();
      if (!s.state || !s.wid) return;
      const day = Math.max(s.signals.crier?.latestDay ?? 0, s.state.world.day);
      ls.set(`a2_crier_${s.state.player.id}`, String(day));
      set({ crierSeenDay: day });
      // v2 keeps the read cursor on the server (it drives badges.crier_unread).
      if (!s.offline && s.state.badges != null && (s.state.badges.crier_unread ?? 0) > 0) {
        api.maybe("POST", `/worlds/${s.wid}/crier/read`).then((ok) => { if (ok != null) get().refresh(); }).catch(() => {});
      }
    },

    async checkDawn(force = false) {
      const s = get();
      if (!s.wid || !s.state) return false;
      const pid = s.state.player.id, day = s.state.world.day, wid = s.wid;
      const key = `a2_dawn_${pid}`;
      const stamp = `${wid}:${day}`;
      if (!force) {
        // v1 has no dawn report (state.dawn is absent): never probe for it.
        if (!s.state.dawn?.pending) return false;
        if (ls.get(key) === stamp) return false;       // already played on this device today
      }
      let raw: any = null;
      try { raw = await api.maybe("GET", `/worlds/${wid}/dawn`); }
      catch { return false; }
      if (get().wid !== wid || raw == null) return false;
      const report = normalizeDawn(raw, day);
      ls.set(key, stamp);
      if (!report) return false;
      get().pushMoment({ kind: "dawn", key: `dawn:${stamp}${force ? `:${Date.now()}` : ""}`, report }, { front: true });
      return true;
    },

    setDevOpen(on) { set({ devOpen: on }); },
    setProfileOpen(on) { set({ profileOpen: on }); },
  };
});

/** The painting the town is wearing right now (server, then clock; the dev
    drawer can force one). Use this, not variantOf, inside components. */
export function useVariant(): TownVariant {
  const state = useGame((s) => s.state);
  const forced = useGame((s) => s.devVariant);
  return forced ?? variantOf(state);
}

/** Actions and a state snapshot outside React: `game().notify("...")`. */
export const game = () => useGame.getState();

/** The v1 summon: legacy screens call openPip("check") through a window event. */
if (typeof window !== "undefined") {
  window.addEventListener("agora-pip", (e) => {
    const mode = (e as CustomEvent).detail?.mode === "check" ? "check" : "chat";
    if (useGame.getState().wid) useGame.getState().openPip(mode);
  });
}

/** Dev builds only: `__a2.getState()` in the console, for poking at the store. */
if (typeof window !== "undefined" && import.meta.env.DEV) (window as any).__a2 = useGame;
