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
import { plainMessage } from "../ui/plain";
import { dropSheetHistory } from "../ui/Sheet";
import { artSlug, errandFrom, headlineOf, normalizeDawn, PRESTIGE_STEP, rankOf, ringCartsFrom, variantForEvent, variantOf, RANKS } from "./model";
import { useMomentHold } from "./moments/hold";
import { PlaceId, resolvePlace, TownVariant } from "./places";
import type { GameState, Moment, Signals, Toast, ToastTone, WorldEvent } from "./types";

/** Server refusals arrive lower-case ("not enough coins"); toasts read as sentences. */
export function sentence(m: string): string {
  const t = (m ?? "").trim();
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

export { plainMessage };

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
  /** Back was pressed while the shop rush is running: ask before leaving the counter */
  leaveAsk: { to: PlaceId; params: PlaceParams } | null;
  /** the honours wall (every achievement and trophy, earned or not) */
  honoursOpen: boolean;
  /** what the town is doing right now: live trades off the world socket, newest first */
  live: LiveLine[];
  /** Coppers the purse is holding back so a moment can count them in (the streak purse, the overnight till). The
      server has already banked them; every purse on screen shows `coins - purseHeld` until they land. */
  purseHeld: number;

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
  checkDawn: (force?: boolean, mode?: "cards" | "page") => Promise<boolean>;
  /** The dawn for this world day has been watched to the end (or skipped) on this device. */
  dawnPlayed: () => void;
  /** How many dawns this device has watched (the first two get the full card-by-card ceremony). */
  dawnsSeen: () => number;
  setDevOpen: (on: boolean) => void;
  setProfileOpen: (on: boolean) => void;
  setHonoursOpen: (on: boolean) => void;
  /** Answer the "leave the counter?" question. */
  answerLeave: (leave: boolean) => void;
  /** Hold `n` more coppers back from the purse readouts until a moment lands them. */
  holdPurse: (n: number) => void;
  /** Let `n` held coppers land in the purse (all of them when omitted). */
  landPurse: (n?: number) => void;
}

/** One line of the town's live ticker. */
export interface LiveLine { id: number; at: number; good: string; qty: number; price: number; who?: string | null; to?: string | null; mine?: boolean; sold?: boolean; town?: boolean }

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
let liveSeq = 1;
/** a place-to-place hop made from inside a sub-view: finished when the browser has stepped back */
let pendingHop: { place: PlaceId; params: PlaceParams } | null = null;
let leaveOk = false;
/** coppers that arrived since this device last looked (first read of a new day); null when it cannot know */
let awayGain: number | null = null;
const worldListeners = new Set<(e: WorldEvent) => void>();

const ls = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  num(k: string): number | null { const v = ls.get(k); const n = v == null ? NaN : Number(v); return isFinite(n) ? n : null; },
};

/** What each rush took today, remembered on this device (the shop front names today's latest finished rush).
    At the next dawn this is how the till tells "you watched this land" from "this sold while you slept". */
function noteRush(pid: string, wid: string, day: number, last: any) {
  if (!last || !last.session_id || !(Number(last.revenue) > 0)) return;
  const key = `a2_rush_${pid}`;
  let mem: Record<string, Record<string, number>> = {};
  try { const raw = JSON.parse(ls.get(key) || "{}"); if (raw && typeof raw === "object") mem = raw; } catch { /* corrupt: start over */ }
  const stamp = `${wid}:${day}`;
  if (mem[stamp]?.[last.session_id] === Number(last.revenue)) return;
  mem[stamp] = { ...(mem[stamp] ?? {}), [String(last.session_id)]: Number(last.revenue) };
  for (const k of Object.keys(mem)) { const d = Number(k.split(":")[1]); if (!k.startsWith(wid) || d < day - 3) delete mem[k]; }
  ls.set(key, JSON.stringify(mem));
}
function rushTaken(pid: string, wid: string, day: number): number {
  try {
    const mem = JSON.parse(ls.get(`a2_rush_${pid}`) || "{}");
    return Object.values((mem?.[`${wid}:${day}`] ?? {}) as Record<string, number>).reduce((n, v) => n + (Number(v) || 0), 0);
  } catch { return 0; }
}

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

/** History depth we created inside the game: 0 at town, 1 inside a place, 2 inside one of its rooms or lanes. */
function depth(): number {
  return (history.state && typeof history.state.a2 === "number") ? history.state.a2 : 0;
}
/** Open sheets each add one entry on top of that (ui/Sheet.tsx). */
function sheets(): number {
  return Number(history.state?.a2s) || 0;
}
/** Write a place into the address: its own entry, and one more for a room or lane, so Back steps lane, place, town. */
function writePlace(wid: string, place: PlaceId, params: PlaceParams, how: "push" | "replace") {
  const deep = Object.keys(params).length > 0;
  if (how === "push") history.pushState({ a2: 1 }, "", hashFor(wid, place));
  else history.replaceState({ a2: 1 }, "", hashFor(wid, place));
  if (deep) history.pushState({ a2: 2 }, "", hashFor(wid, place, params));
}

/* ───────── the store ───────── */

export const useGame = create<GameStore>((set, get) => {
  function applyUrl() {
    const { wid, view, params } = parseHash();
    const s = get();
    if (!s.wid) return;
    if (pendingHop) {
      // We stepped back out of a sub-view so that the hop replaces the place's own entry (Back still lands on town).
      const hop = pendingHop; pendingHop = null;
      if (hop.place === "town") history.replaceState({ a2: 0 }, "", hashFor(s.wid, "town"));
      else writePlace(s.wid, hop.place, hop.params, depth() === 0 ? "push" : "replace");
      return;
    }
    if (wid !== s.wid) {
      // A hand-edited address. Another world is the app shell's business (App.tsx); gibberish goes back to what is on screen.
      if (!wid) history.replaceState({ a2: depth() }, "", hashFor(s.wid, s.place, s.params));
      return;
    }
    const god = view === "god";
    const place = god ? s.place : resolvePlace(view);
    // Tidy the address: an old id (study) or a path that goes nowhere (nonsense) shows what is really on screen.
    if (!god && view && view !== place) {
      history.replaceState({ a2: place === "town" ? 0 : Math.max(1, depth()) }, "", hashFor(s.wid, place, params));
    }
    // Back, mid-rush: the clock would keep running behind a closed door. Stay, and ask.
    if (!god && s.place === "shop" && place !== "shop" && !leaveOk && useMomentHold.getState().keys.includes("rush")) {
      history.pushState({ a2: 1 }, "", hashFor(s.wid, "shop", s.params));
      set({ leaveAsk: { to: place, params } });
      return;
    }
    if (place !== s.place || god !== s.instructorView) {
      set({ from: s.place, place, instructorView: god, params });
      if (place === "town") { get().refresh(); get().refreshSignals(true); }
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
      if (msg.type === "trade" && msg.good_id && Number(msg.qty) > 0) {
        const me = get().state?.player;
        const sold = !!me && msg.seller === me.id, bought = !!me && msg.buyer === me.id;
        const line: LiveLine = {
          id: liveSeq++, at: Date.now(), good: String(msg.good_id), qty: Number(msg.qty), price: Number(msg.price) || 0,
          who: typeof msg.seller_name === "string" ? msg.seller_name : null,
          to: typeof msg.buyer_name === "string" ? msg.buyer_name : null,
          mine: sold || bought, sold, town: !!msg.town,
        };
        set({ live: [line, ...get().live].slice(0, 12) });
      }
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
        const tok = next.daily_bonus.bell_token;
        queue.push({ kind: "chest", key: `chest:${stamp}`, streak: next.daily_bonus.streak, coins: next.daily_bonus.coins, held: next.daily_bonus.coins > 0,
                     week: next.world.week, token: tok && typeof tok === "object" && Number(tok.granted) > 0 ? tok : null,
                     askRope: !tok && next.badges?.ring != null && streakRingsBell(next.daily_bonus.streak) });
        // The purse arrives when the chest is opened, not before.
        if (next.daily_bonus.coins > 0) { get().holdPurse(next.daily_bonus.coins); if (awayGain != null) awayGain -= next.daily_bonus.coins; }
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
        for (const a of staged) queue.push({ kind: "achievement", key: `ach:${a.id}`, id: a.id, name: a.name, trophy: a.trophy });
        const rest = ordered.slice(staged.length);
        if (rest.length) {
          queue.push({
            kind: "card", key: `ach:more:${rest.map((a) => a.id).join(",")}`,
            eyebrow: "The honours wall", title: `And ${rest.length} more honours`,
            body: `${rest.map((a) => a.name).join(", ")}. They are all on your honours wall: tap your portrait, then Honours.`,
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
        // Every rank climbed in one go is listed (a big errand chest can jump two), and each rings a bell token.
        const opens = RANKS.slice(was + 1, rank.index + 1).flatMap((r) => r.opens);
        queue.push({ kind: "rankup", key: `rank:${rank.index}`, from: RANKS[was]?.name ?? "Peddler", to: rank.name, index: rank.index,
                     perks: opens.length ? opens : undefined, token: next.badges?.ring != null });
      } else if (rank.index < was) ls.set(rkKey, String(rank.index));
      // Past the top rank, prestige stars: a title, a bell token, and the first one hangs the Trophy Shelf.
      const stars = rank.prestige?.stars ?? 0;
      const psKey = `a2_prestige_${pid}`;
      const seenStars = ls.num(psKey);
      if (seenStars == null) ls.set(psKey, String(stars));
      else if (stars > seenStars) {
        ls.set(psKey, String(stars));
        queue.push({ kind: "rankup", key: `prestige:${stars}`, from: rank.name, to: rank.prestige?.title ?? rank.name, index: rank.index,
                     prestige: { stars, title: rank.prestige?.title }, token: true,
                     perks: [stars === 1 ? "The Trophy Shelf for your shop, earned and never sold" : `Prestige star ${stars}`, `The next star in ${PRESTIGE_STEP} renown`] });
      }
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
    // A dawn on stage (or waiting) already tells this story on its own page.
    const told = new Set(get().moments.map((m) => (m.kind === "dawn" ? m.report.headline?.art : null)).filter(Boolean));
    const play = fresh.filter((m) => !(m.kind === "event" && m.art && told.has(m.art)));
    if (play.length) get().pushMoment(play);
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
    leaveAsk: null,
    honoursOpen: false,
    live: [],
    purseHeld: 0,

    enter(wid) {
      const { view, params: q } = parseHash();
      const place = view === "god" ? "town" : resolvePlace(view);
      const params = place === "town" ? {} : q;
      set({
        wid, status: "loading", state: null, signals: { loadedAt: 0 }, place, from: null, params, placeKey: 0,
        instructorView: view === "god", moments: [], pip: { open: false, mode: "chat" }, devOpen: false, profileOpen: false,
        crierSeenDay: null, streakCache: null, leaveAsk: null, honoursOpen: false, live: [], purseHeld: 0,
      });
      awayGain = null;
      const deep = Object.keys(params).length > 0;
      // Seed history so Back from a deep-linked lane lands on its place, and Back from a place lands on the town.
      if (place !== "town" && view !== "god" && depth() === 0) {
        history.replaceState({ a2: 0 }, "", hashFor(wid, "town"));
        history.pushState({ a2: 1 }, "", hashFor(wid, place));
        if (deep) history.pushState({ a2: 2 }, "", hashFor(wid, place, params));
      } else if (view && view !== "god" && resolvePlace(view) !== view) {
        // An old id (study) or a path that goes nowhere: show the address of what is really on screen.
        history.replaceState({ a2: place === "town" ? 0 : Math.max(1, depth()) }, "", hashFor(wid, place, params));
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
          // What the purse held the last time this device looked: at the next dawn, the difference is the money
          // that arrived unseen, which is what the morning counts in.
          {
            const key = `a2_purse_${pid}`;
            if (!prev || prev.world.day !== next.world.day) {
              awayGain = null;
              try {
                const was = JSON.parse(ls.get(key) || "null");
                if (was && was.wid === wid && typeof was.coins === "number" && was.day < next.world.day) awayGain = next.player.coins - was.coins;
              } catch { /* corrupt: unknown */ }
            }
            ls.set(key, JSON.stringify({ wid, day: next.world.day, coins: next.player.coins }));
          }
          set(patch);
          if (staleToast) { staleToast = false; get().notify({ message: "The town is answering again.", tone: "good", sound: false }); }
          pollFails = 0;
          // An errand ticked (or the chest came ready) since the last look: fetch the list now, not at the next lazy read.
          if (prev && (prev.errands?.done !== next.errands?.done || prev.errands?.claimable !== next.errands?.claimable || prev.errands?.claimed !== next.errands?.claimed)) {
            void get().refreshSignals(true);
          }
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
      // Stage 4 (the Ring's badge is the tell): the finale's reads, from the weeks they can say something.
      const s4 = v2 && state.badges?.ring != null;
      const week = state.world.week ?? 1;
      const wantWars = s4 && (week >= 6 || state.world.state === "tournament");
      const wantProject = s4 && week >= 5;
      const [crier, boards, puzzle, shop, errands, front, forecast, wars, project] = await Promise.all([
        api.get(`${base}/crier`).catch(() => null),
        api.get(`${base}/leaderboards`).catch(() => null),
        v2 ? null : api.get(`${base}/puzzle`).catch(() => null),
        api.get(`${base}/shop`).catch(() => null),
        state.errands != null ? api.maybe("GET", `${base}/errands`).catch(() => null) : null,
        v2 ? api.maybe("GET", `${base}/shop/front`).catch(() => null) : null,
        v2 && state.badges?.forecast_open != null ? api.maybe("GET", `${base}/forecast`).catch(() => null) : null,
        wantWars ? api.maybe("GET", `${base}/tournament`).catch(() => null) : null,
        wantProject ? api.maybe("GET", `${base}/project`).catch(() => null) : null,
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
      if (front && typeof front === "object" && Array.isArray(front.shelves)) {
        const shelves = front.shelves.map((x: any) => ({
          good: String(x.good_id), name: String(x.name ?? x.good_id), qty: Number(x.qty) || 0, price: Number(x.price) || 0,
          going: typeof x.going === "number" ? x.going : null,
        }));
        const r = front.rush;
        next.shop = {
          listings: shelves.length,
          stocked: shelves.filter((x: any) => x.qty > 0).length,
          soldYesterday: next.shop?.soldYesterday ?? front.shelves.reduce((n: number, x: any) => n + (Number(x.yesterday?.sold) || 0), 0),
          shelves,
          rush: r && typeof r === "object"
            ? { used: Number(r.used_today) || 0, limit: Number(r.limit) || 1, available: !!r.available, open: !!r.open_session_id,
                freeLeft: typeof r.free_left === "number" ? r.free_left : undefined,
                tokens: typeof r.tokens?.held === "number" ? r.tokens.held : undefined } : undefined,
        };
        noteRush(state.player.id, wid, state.world.day, r?.last);
      }
      if (forecast && typeof forecast === "object" && forecast.today) {
        const t = forecast.today;
        next.call = { open: !!t.id && !t.mine, called: !!t.mine, good: typeof t.good_name === "string" ? t.good_name : null };
      }
      if (boards && Array.isArray(boards.wealth)) next.boards = { wealth: boards.wealth };
      if (errands && Array.isArray(errands.items)) {
        next.errands = {
          items: errands.items.map(errandFrom),
          allDone: !!errands.all_done,
          chest: { claimable: !!errands.chest?.claimable, claimed: !!errands.chest?.claimed },
        };
      }
      if (wars && typeof wars === "object" && typeof wars.status === "string") next.wars = { ...wars, race: Array.isArray(wars.race) ? wars.race : [] };
      if (project && typeof project === "object" && project.exists) {
        next.project = { ...project, givers: Array.isArray(project.givers) ? project.givers : [], effects: Array.isArray(project.effects) ? project.effects : [],
                         me: project.me ?? { given: 0, can_give: false, min: 0, max: 0 } };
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
      leaveOk = true; window.setTimeout(() => { leaveOk = false; }, 400);   // a tap in the app is a decision, not a slip
      const over = sheets();   // an open sheet (the menu, an errand list) sits on top of the stack: step out of it first
      if (place === "town") {
        // Prefer a real Back so the browser's stack unwinds to the town's own entry.
        if (depth() + over > 0 && !opts?.replace) { if (over) dropSheetHistory(); history.go(-(depth() + over)); return; }
        history.replaceState({ a2: 0 }, "", hashFor(s.wid, "town"));
      } else if (depth() >= 2 || over > 0) {
        // Hopping out of a lane, a room or a sheet: step back to the entry underneath first, then write the new place there.
        pendingHop = { place, params };
        if (over) dropSheetHistory();
        history.go(-(over + (depth() >= 2 ? 1 : 0)));
      } else if (s.place === "town" && !s.instructorView && !opts?.replace) {
        writePlace(s.wid, place, params, "push");
      } else {
        writePlace(s.wid, place, params, "replace");
      }
      set({ from: s.place, place, params, instructorView: false });
      if (place === "town") { get().refresh(); get().refreshSignals(true); }
    },

    setParams(params) {
      const s = get();
      if (!s.wid || s.place === "town") return;
      const clean: PlaceParams = {};
      for (const [k, v] of Object.entries(params)) if (k && v != null && v !== "") clean[k] = String(v);
      if (JSON.stringify(clean) === JSON.stringify(s.params)) return;
      const had = Object.keys(s.params).length > 0, has = Object.keys(clean).length > 0;
      const d = depth();
      try {
        // Walking into a lane or a room is a step Back can undo; walking out of it is that step undone.
        if (!had && has && d === 1 && !s.instructorView && !sheets()) history.pushState({ a2: 2 }, "", hashFor(s.wid, s.place, clean));
        else if (had && !has && d >= 2 && !sheets()) history.back();
        else history.replaceState(history.state, "", hashFor(s.wid, s.place, clean));
      } catch { /* sandboxed frame: the link is a nicety */ }
      set({ params: clean });
    },

    resetPlace() {
      const s = get();
      if (!s.wid || s.place === "town") return;
      sfx.play("page");
      try {
        if (depth() >= 2) history.back();
        else history.replaceState(history.state, "", hashFor(s.wid, s.place));
      } catch { /* ignore */ }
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

    nextMoment() {
      const rest = get().moments.slice(1);
      // Nothing left on stage: whatever was still held back is simply in the purse.
      set(rest.length ? { moments: rest } : { moments: rest, purseHeld: 0 });
    },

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

    async checkDawn(force = false, mode) {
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
      let raw: any = null, ring: any = null;
      // Yesterday's carts at the Ring: the dawn names them when it can; until then the Ring's own front page has them.
      const s4 = s.state.badges?.ring != null;
      try {
        [raw, ring] = await Promise.all([
          api.maybe("GET", `/worlds/${wid}/dawn`),
          s4 ? api.maybe("GET", `/worlds/${wid}/ring`).catch(() => null) : null,
        ]);
      }
      catch { return false; }
      if (get().wid !== wid || raw == null) return false;
      const report = normalizeDawn(raw, day);
      if (report && !report.ring && ring) {
        const carts = ringCartsFrom(ring, report.closedDay);
        if (carts.length) report.ring = { carts };
      }
      // Nothing to show: remember that, so we do not ask again all day. A real report is only
      // marked as seen when it has been watched to the end (see dawnPlayed), so closing the
      // app half way through brings it back.
      if (!report) { ls.set(key, stamp); return false; }
      // What the rush took was watched landing in the purse yesterday: tell it apart from what the shelves sold after dark.
      if (report.till && report.till.rush == null && report.closedDay != null) {
        const rush = rushTaken(pid, wid, report.closedDay);
        if (rush > 0) { report.till.rush = Math.min(report.till.total, rush); report.till.overnight = Math.max(0, report.till.total - rush); }
      }
      // The Crier's lead with a painting is told on the morning page, with what it means: it does not also
      // arrive as an event card a moment later.
      if (report.headline?.art) {
        const art = report.headline.art;
        report.headline.means = EVENT_MEANS[art];
        const st = get().state!;
        const seenKey = `a2_events_${pid}`;
        let seen: string[] = [];
        try { const rawSeen = JSON.parse(ls.get(seenKey) || "[]"); if (Array.isArray(rawSeen)) seen = rawSeen; } catch { /* start over */ }
        for (const c of st.world.conditions ?? []) if (artSlug(c.art) === art) seen.push(`${wid}:${c.kind}:${c.since_day ?? ""}`);
        const lead = headlineOf(st, get().signals);
        if (lead?.art === art) seen.push(`${wid}:${lead.day ?? ""}:${lead.title}`);
        if (st.world.headline?.title) seen.push(`${wid}:${st.world.headline.day ?? ""}:${st.world.headline.title}`);
        ls.set(seenKey, JSON.stringify(Array.from(new Set(seen)).slice(-60)));
        set({ moments: get().moments.filter((m) => !(m.kind === "event" && m.art === art)) });
      }
      // Money that arrived while the player was away is counted in on the page, not before it. A replay
      // (or a second look on the same day) moves nothing.
      const fresh = !force && ls.get(key) !== stamp;
      if (fresh && report.till) {
        const overnight = report.till.overnight ?? report.till.total;
        const stalls = report.stalls?.earned ?? 0;
        // Never stage more than actually arrived unseen, when this device knows what it last saw.
        const room = Math.max(0, Math.min(get().state!.player.coins - get().purseHeld, awayGain != null ? awayGain : overnight + stalls));
        const till = Math.min(overnight, room);
        const st2 = Math.min(stalls, room - till);
        report.purse = { till, stalls: st2 };
        if (till + st2 > 0) get().holdPurse(till + st2);
      } else if (fresh && report.stalls?.earned) {
        const room = Math.max(0, Math.min(get().state!.player.coins - get().purseHeld, awayGain != null ? awayGain : report.stalls.earned));
        report.purse = { till: 0, stalls: Math.min(report.stalls.earned, room) };
        if (report.purse.stalls > 0) get().holdPurse(report.purse.stalls);
      }
      get().pushMoment({ kind: "dawn", key: `dawn:${stamp}${force ? `:${Date.now()}` : ""}`, report, replay: !fresh, mode }, { front: true });
      return true;
    },

    dawnPlayed() {
      const s = get();
      if (!s.wid || !s.state) return;
      const pid = s.state.player.id;
      const stamp = `${s.wid}:${s.state.world.day}`;
      if (ls.get(`a2_dawn_${pid}`) !== stamp) {
        ls.set(`a2_dawn_${pid}`, stamp);
        ls.set(`a2_dawns_${pid}`, String((ls.num(`a2_dawns_${pid}`) ?? 0) + 1));
      }
    },
    dawnsSeen() {
      const pid = get().state?.player.id;
      return pid ? ls.num(`a2_dawns_${pid}`) ?? 0 : 0;
    },

    setDevOpen(on) { set({ devOpen: on }); },
    setProfileOpen(on) { set({ profileOpen: on }); },
    setHonoursOpen(on) { set({ honoursOpen: on }); },
    holdPurse(n) { if (n > 0) set({ purseHeld: get().purseHeld + Math.round(n) }); },
    landPurse(n) { set({ purseHeld: n == null ? 0 : Math.max(0, get().purseHeld - Math.round(n)) }); },
    answerLeave(leave) {
      const ask = get().leaveAsk;
      set({ leaveAsk: null });
      if (leave && ask) get().go(ask.to, { params: ask.params });
    },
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

/** The merchant's bell rope as the shop sees it (GET /shop/front `rush.tokens`): tokens held, the cap, and which of them
    are still waiting at the shop door (`"chest"`, `"streak"`): stage 4 hands the chest's and the streak's tokens over
    lazily, at the next rush. Null on a server without bell tokens, or in the Lab. */
export async function bellRope(): Promise<{ held: number; cap: number; waiting: string[] } | null> {
  const { wid, offline, state } = useGame.getState();
  if (!wid || offline || state?.badges?.ring == null) return null;
  try {
    const front = await api.maybe<any>("GET", `/worlds/${wid}/shop/front`);
    const t = front?.rush?.tokens;
    if (!t || typeof t !== "object" || typeof t.held !== "number") return null;
    return { held: t.held, cap: Number(t.cap) || 3, waiting: Array.isArray(t.waiting) ? t.waiting.map(String) : [] };
  } catch { return null; }
}

/** A login streak of `n` days rings a bell token on day 3 and every 7th day (rush.streak_milestone). */
export const streakRingsBell = (n: number) => n === 3 || (n >= 7 && n % 7 === 0);
