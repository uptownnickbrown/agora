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
import { errandFrom, headlineOf, nameCartHosts, normalizeDawn, PRESTIGE_STEP, prizeFrom, rankByScore, rankOf, ringCartsFrom, variantForEvent, variantOf, RANKS } from "./model";
import { resolvedCallNote } from "./pip/news";
import { warsMeans } from "./places/crier/words";
import { artForKind, Cond, condFor, endedSince, EventKind, inForce, isEventKind, meansFor, tidyTitle } from "./moments/events";
import { useMomentHold } from "./moments/hold";
import { PlaceId, resolvePlace, TownVariant } from "./places";
import type { GameState, Moment, Signals, Toast, ToastTone, WarsView, WorldEvent } from "./types";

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
  /** the world day on which this device last stood in its own shop (yesterday's-sales badge goes once seen) */
  shopSeenDay: number | null;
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
  /** Re-read /state. Resolves to the new state (or null on failure). `fresh`: never settle for a read that was
      already on its way (after something that changed the world, such as a night passing). */
  refresh: (fresh?: boolean) => Promise<GameState | null>;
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
  /** Stage the errands chest (three crates, pick one), from wherever the player is. */
  openChest: () => void;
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
let hopTimer = 0;
let leaveOk = false;
/** coppers that arrived since this device last looked (first read of a new day); null when it cannot know */
let awayGain: number | null = null;
/** event kinds this morning's dawn page has already told (so no Crier Extra repeats them) */
const toldToday: { wid: string | null; day: number; kinds: string[] } = { wid: null, day: -1, kinds: [] };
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

/** Moments that wait for the morning: nothing (a Crier Extra, a card from a place) may play before the Day card.
    Resolves once the dawn for this look has been staged, or there is none. */
let dawnGate: Promise<unknown> = Promise.resolve();

/** Keyed cards that have played on this device (a place's "the drought is over" card must not play twice). */
function cardsPlayed(pid: string): string[] {
  try { const raw = JSON.parse(ls.get(`a2_cards_${pid}`) || "[]"); return Array.isArray(raw) ? raw : []; } catch { return []; }
}
function markCards(pid: string, keys: string[]) {
  if (!keys.length) return;
  ls.set(`a2_cards_${pid}`, JSON.stringify(Array.from(new Set([...cardsPlayed(pid), ...keys])).slice(-80)));
}

/** A rank-up that jumps two ranks merges their lists: of the "N spots to dress your shop" lines only the last is true. */
function mergePerks(lists: string[][]): string[] {
  const flat = lists.flat();
  const lastSpot = flat.map((p) => /spots? to dress/i.test(p)).lastIndexOf(true);
  const lastCart = flat.map((p) => /at the Auction Ring/i.test(p)).lastIndexOf(true);
  return flat.filter((p, i) => (!/spots? to dress/i.test(p) || i === lastSpot) && (!/at the Auction Ring/i.test(p) || i === lastCart));
}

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
      const hop = pendingHop; pendingHop = null; window.clearTimeout(hopTimer);
      if (hop.place === "town") history.replaceState({ a2: 0 }, "", hashFor(s.wid, "town"));
      else writePlace(s.wid, hop.place, hop.params, depth() === 0 ? "push" : "replace");
      return;
    }
    if (leaveOk && wid === s.wid && !s.instructorView) {
      // A second step of the same walk (a sheet that was closing took its own step back as the tap landed).
      // The tap already said where to go: write that over whatever entry this is, and never follow its address.
      const at = hashFor(s.wid, s.place, s.params);
      if (location.hash !== at) history.replaceState({ a2: s.place === "town" ? 0 : Math.max(1, depth()) }, "", at);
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

  /** A walk back through the history is about to happen, and `place` is to be written where it lands. If the walk
      never comes (there was nothing to step over after all), write the place where we stand, so no later Back
      is mistaken for it. */
  function armHop(place: PlaceId, params: PlaceParams) {
    pendingHop = { place, params };
    window.clearTimeout(hopTimer);
    hopTimer = window.setTimeout(() => {
      const hop = pendingHop, wid = get().wid;
      pendingHop = null;
      if (!hop || !wid || get().place !== hop.place) return;
      try {
        if (hop.place === "town") history.replaceState({ a2: 0 }, "", hashFor(wid, "town"));
        else history.replaceState({ a2: Math.max(1, depth()) }, "", hashFor(wid, hop.place, hop.params));
      } catch { /* sandboxed frame */ }
    }, 350);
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
        // The server names nobody on a trade yet: classmates are named from the standings roster (id -> merchant).
        const roster = get().signals.boards?.wealth ?? [];
        const nameOf = (id: unknown) => (typeof id === "string" ? roster.find((r) => (r as any).player_id === id)?.merchant ?? null : null);
        const line: LiveLine = {
          id: liveSeq++, at: Date.now(), good: String(msg.good_id), qty: Number(msg.qty), price: Number(msg.price) || 0,
          who: typeof msg.seller_name === "string" ? msg.seller_name : nameOf(msg.seller),
          to: typeof msg.buyer_name === "string" ? msg.buyer_name : nameOf(msg.buyer),
          mine: sold || bought, sold, town: !!msg.town,
        };
        set({ live: [line, ...get().live].slice(0, 12) });
      }
      if (msg.type === "day_closed") {
        get().refresh(true).then(() => { get().refreshSignals(true); });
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
        const gift = tok && typeof tok === "object" && Number(tok.granted) > 0;
        // A purse with nothing in it is not a moment (day one of a streak pays nothing): the Tonight card says a streak has begun.
        if (next.daily_bonus.coins > 0 || gift || (!tok && next.badges?.ring != null && streakRingsBell(next.daily_bonus.streak))) queue.push({ kind: "chest", key: `chest:${stamp}`, streak: next.daily_bonus.streak, coins: next.daily_bonus.coins, held: next.daily_bonus.coins > 0,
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
        const opens = mergePerks(RANKS.slice(was + 1, rank.index + 1).map((r) => r.opens));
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
                     perks: [stars === 1 ? "The Trophy Shelf for your shop, earned and never sold" : `Prestige star ${stars}`, rank.prestige && rank.prestige.toNext > 0 ? `The next star: ${rank.prestige.toNext.toLocaleString()} renown away` : `The next star in ${PRESTIGE_STEP.toLocaleString()} renown`] });
      }
    }

    // A new day since the last look: the dawn report plays first, and the
    // rewards queue behind it (the report is fetched, so they wait for it).
    const newDay = !prev || prev.world.day !== next.world.day;
    const after = () => { if (queue.length) get().pushMoment(queue); };
    if (newDay && next.dawn?.pending) dawnGate = get().checkDawn().then(after, after);
    else { after(); if (newDay) dawnGate = get().checkDawn().catch(() => false); }
  }

  /** Crier Extras. News that is an EVENT (a festival, a levy, a drought: moments/events.ts) arrives as a full-screen
      card once, on the morning it starts, and after the Day card, never before it. Everything already in force is
      the town card's "Still in force" line, not a card: a rule with no start date is old news to a device that is
      seeing this world for the first time. Runs when the Crier loads. */
  function detectEvent() {
    const { state, signals, wid } = get();
    if (!state || !wid) return;
    const today = state.world.day;
    const pid = state.player.id;
    const seenKey = `a2_events_${pid}`;
    let seen: string[] = [];
    try { const raw = JSON.parse(ls.get(seenKey) || "[]"); if (Array.isArray(raw)) seen = raw; } catch { /* corrupt: start over */ }
    const before = seen.length;
    // Has this device looked at this world before? If not, what is in force today started before it arrived.
    const primeStamp = `${wid}:primed`;
    const primed = seen.includes(primeStamp);
    if (!primed) seen.push(primeStamp);
    const lead = headlineOf(state, signals);
    // The morning was already read on another device (the server remembers a seen dawn, this device never played it):
    // its Extras went with it. They are noted as seen here and stay on the town card's "Still in force" line.
    const elsewhere = state.dawn != null && state.dawn.day != null && state.dawn.pending === false && ls.get(`a2_dawn_${pid}`) !== `${wid}:${today}`;
    const fresh: Moment[] = [];
    const card = (stamp: string, kind: EventKind, cond: Cond | null, title: string, body?: string): Moment => {
      const art = artForKind(kind, title);
      return { kind: "event", key: `event:${stamp}`, title: tidyTitle(title), body, means: meansFor(kind, cond, state), art, event: kind, variant: variantForEvent(art) };
    };

    for (const c of (state.world.conditions ?? []) as Cond[]) {
      // The lighthouse and the Wars have their own moments; smog is the painting itself (Pip says why, once).
      if (!isEventKind(c.kind) || c.kind === "lighthouse" || c.kind === "tournament" || c.kind === "smog") continue;
      const stamp = `${wid}:${c.kind}:${(c.goods ?? []).join("+")}:${c.since_day ?? ""}`;
      if (seen.includes(stamp)) continue;
      seen.push(stamp);
      // New this morning. (A device that was here yesterday may also hear of yesterday's, if it somehow missed it; a
      // device on its first look does not get a card for what the morning page lists as already in force.)
      const startedNow = c.since_day != null ? (c.since_day >= today || (primed && c.since_day >= today - 1)) : primed;
      if (!startedNow || elsewhere) continue;
      const told = lead && lead.event === c.kind ? lead : null;
      fresh.push(card(stamp, c.kind, c, told?.title || c.title || "News from the Crier", told?.body));
    }

    if (lead?.event && lead.kind !== "market_report" && lead.kind !== "report") {
      const stamp = `${wid}:${lead.day ?? ""}:${lead.title}`;
      if (!seen.includes(stamp)) {
        seen.push(stamp);
        // Yesterday's lead is a card only for a device that was here yesterday and somehow missed it. A first look
        // (a landing-page visitor in the demo, a second phone) opens on the town, with the news on the town card.
        const old = lead.day != null && (lead.day < today - 1 || (!primed && lead.day < today)) || elsewhere;
        // Told by the dawn and their own moments (the Wars, the lighthouse), or by a tile on the morning page (a
        // plaque hung, a grand order): only a change of First Patron and the prize cart are Extras of their own.
        const finale = lead.event === "tournament" || lead.event === "lighthouse" || lead.event === "order" || (lead.event === "patron" && !/first patron/i.test(lead.title));
        if (!old && !finale && !fresh.some((m) => m.kind === "event" && m.event === lead.event)) {
          fresh.push(card(stamp, lead.event, condFor(lead.event, state, lead.title), lead.title, lead.body));
        }
      }
    }

    if (seen.length !== before) ls.set(seenKey, JSON.stringify(seen.slice(-80)));
    if (!fresh.length) return;
    // After the morning, never before it; and not at all when the morning page has already told the same story.
    const gate = dawnGate;
    const play = () => {
      if (get().wid !== wid) return;
      const dawnTold = new Set<string>();
      for (const m of get().moments) if (m.kind === "dawn" && m.report.headline?.event) dawnTold.add(m.report.headline.event);
      if (toldToday.wid === wid && toldToday.day === today) toldToday.kinds.forEach((k) => dawnTold.add(k));
      const rest = fresh.filter((m) => !(m.kind === "event" && m.event && dawnTold.has(m.event)));
      if (rest.length) get().pushMoment(rest.slice(0, 2));
    };
    gate.then(play, play);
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
    shopSeenDay: null,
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

    refresh(fresh) {
      const wid = get().wid;
      if (!wid) return Promise.resolve(null);
      // A read already in flight may have left before the world changed: wait it out, then read again.
      if (refreshing && fresh) return refreshing.then(() => get().refresh(), () => get().refresh());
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
            try { const seen = JSON.parse(ls.get(`a2_shopseen_${pid}`) || "null"); if (seen && seen.wid === wid && typeof seen.day === "number") patch.shopSeenDay = seen.day; } catch { /* unknown */ }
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
          // Standing in the shop is having seen what it sold overnight.
          if ((get().place === "shop") && get().shopSeenDay !== next.world.day) {
            patch.shopSeenDay = next.world.day;
            ls.set(`a2_shopseen_${pid}`, JSON.stringify({ wid, day: next.world.day }));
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
          // the two live Market numbers (prices.quotes): what a shopper can buy for at a stall, what the Market pays you
          asks: typeof x.market_asks === "number" ? x.market_asks : typeof x.rec?.market_asks === "number" ? x.rec.market_asks : null,
          pays: typeof x.market_pays === "number" ? x.market_pays : typeof x.rec?.market_pays === "number" ? x.rec.market_pays : null,
          rivals: Array.isArray(x.rivals) ? x.rivals.filter((r: any) => r && typeof r.price === "number").map((r: any) => ({ name: String(r.name ?? "A neighbour"), price: Number(r.price), portrait: typeof r.portrait === "string" ? r.portrait : null })) : undefined,
          soldTotal: typeof x.sold_total === "number" ? x.sold_total : undefined,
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
          rentTonight: front.rent?.tonight && typeof front.rent.tonight.due === "number"
            ? { due: front.rent.tonight.due, line: typeof front.rent.tonight.line === "string" ? front.rent.tonight.line : null, soFar: !!front.rent.tonight.so_far } : undefined,
        };
        noteRush(state.player.id, wid, state.world.day, r?.last);
      }
      if (forecast && typeof forecast === "object" && forecast.today) {
        const t = forecast.today;
        next.call = { open: !!t.id && !t.mine, called: !!t.mine, good: typeof t.good_name === "string" ? t.good_name : null };
        // A sealed call on a price: where that price stands so far today, so the day has a tape worth a second look.
        const pick = t.mine?.pick;
        if (t.mine && typeof t.good_id === "string" && (pick === "up" || pick === "same" || pick === "down") && (t.metric == null || t.metric === "close")) {
          const board: any = await api.maybe("GET", `${base}/market/board`).catch(() => null);
          if (get().wid !== wid) return;
          const row = Array.isArray(board?.goods) ? board.goods.find((g: any) => g?.id === t.good_id) : null;
          // The day price the call is judged on, and nothing else: with no day price yet, the line is not shown.
          const now = Number(row?.day_price);
          const opt = Array.isArray(t.options) ? t.options.find((o: any) => o?.id === pick) : null;
          next.call = { ...next.call, goodId: t.good_id, pick, pickLabel: typeof t.mine.pick_label === "string" ? t.mine.pick_label : opt?.label ?? null,
                        pickDetail: typeof opt?.detail === "string" ? opt.detail : null,
                        upAt: typeof t.context?.up_at === "number" ? t.context.up_at : null, downAt: typeof t.context?.down_at === "number" ? t.context.down_at : null,
                        now: now > 0 ? Math.round(now) : null };
        }
      }
      if (boards && Array.isArray(boards.wealth)) next.boards = { wealth: boards.wealth };
      if (errands && Array.isArray(errands.items)) {
        next.errands = {
          items: errands.items.map(errandFrom),
          allDone: !!errands.all_done,
          chest: { claimable: !!errands.chest?.claimable, claimed: !!errands.chest?.claimed,
                   offer: Array.isArray(errands.chest?.offer) && errands.chest.offer.length === 3
                     ? [...errands.chest.offer].sort((a: any, b: any) => (Number(a?.crate) || 0) - (Number(b?.crate) || 0)).map((o: any) => ({
                         kind: String(o?.kind ?? o ?? "coins"), hint: typeof o?.hint === "string" ? o.hint : null,
                         good: typeof o?.good_id === "string" ? o.good_id : typeof o?.good === "string" ? o.good : null,
                         label: typeof o?.label === "string" ? o.label : null, icon: typeof o?.icon === "string" ? o.icon : null })) : undefined },
        };
      }
      if (wars && typeof wars === "object" && typeof wars.status === "string") {
        // One rank for every screen: places come from the live scores, never a stale `pos`, and the rows run in that order.
        const race0: WarsView["race"] = Array.isArray(wars.race) ? wars.race.filter((r: any) => r && r.house) : [];
        const scores = race0.map((r) => Number(r.score) || 0);
        const race = race0.map((r) => ({ ...r, score: Number(r.score) || 0, pos: rankByScore(Number(r.score) || 0, scores) })).sort((a, b) => a.pos - b.pos);
        next.wars = { ...wars, race };
      }
      if (project && typeof project === "object" && project.exists) {
        next.project = { ...project, givers: Array.isArray(project.givers) ? project.givers : [], effects: Array.isArray(project.effects) ? project.effects : [],
                         me: project.me ?? { given: 0, can_give: false, min: 0, max: 0 } };
      }
      set({ signals: next });
      // The errands are stamped with their day. If the town has moved on and the shell has not, catch up at once
      // (new errands under yesterday's date, and no dawn, is what a stale shell looked like).
      if (errands && typeof errands.day === "number" && errands.day > state.world.day && get().state?.world.day === state.world.day) void get().refresh(true);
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
        // The tab tapped is where you go: the place is set here, and the entry the walk lands on is rewritten as the town.
        if (depth() + over > 0 && !opts?.replace) { armHop("town", {}); if (over) dropSheetHistory(); history.go(-(depth() + over)); }
        else history.replaceState({ a2: 0 }, "", hashFor(s.wid, "town"));
      } else if (depth() >= 2 || over > 0) {
        // Hopping out of a lane, a room or a sheet: step back to the entry underneath first, then write the new place there.
        armHop(place, params);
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
      const pid = get().state?.player.id;
      const played = pid ? cardsPlayed(pid) : [];
      const incoming = (Array.isArray(m) ? m : [m]).filter((x) => !x.key || !get().moments.some((q) => q.key === x.key))
        // a keyed card from a place ("the drought is over") plays once per device, however often the place mounts
        .filter((x) => !(x.kind === "card" && x.key && played.includes(x.key)));
      if (!incoming.length) return;
      if (pid) markCards(pid, incoming.filter((x) => x.kind === "card" && x.key).map((x) => x.key!));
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
      let raw: any = null, ring: any = null, fund: any = null;
      // Yesterday's carts at the Ring: the dawn names them when it can; until then the Ring's own front page has them.
      const s4 = s.state.badges?.ring != null;
      try {
        [raw, ring, fund] = await Promise.all([
          api.maybe("GET", `/worlds/${wid}/dawn`),
          s4 ? api.maybe("GET", `/worlds/${wid}/ring`).catch(() => null) : null,
          // The fund as it stands right now: a dawn read late in the day must not say "last call" over a full fund.
          s4 && (s.state.world.week ?? 1) >= 5 ? api.maybe("GET", `/worlds/${wid}/project`).catch(() => null) : null,
        ]);
      }
      catch { return false; }
      if (get().wid !== wid || raw == null) return false;
      const report = normalizeDawn(raw, day);
      if (report && !report.ring && ring) {
        const carts = ringCartsFrom(ring, report.closedDay);
        if (carts.length) { report.ring = { carts }; nameCartHosts(report); }
      }
      if (report && !report.prize && ring) { const prize = prizeFrom(ring.prize); if (prize) report.prize = prize; }
      // The lighthouse fund moved on since the close (the class gave this morning, the Guild matched it).
      if (report?.project && fund && typeof fund === "object" && fund.exists && !report.project.lit && report.project.news !== "funded" && report.project.news !== "failed") {
        const now = String(fund.state ?? "");
        const raised = Number(fund.raised) || 0;
        if ((now === "funded" || now === "lit" || now === "failed") || raised > report.project.raised) {
          const hist: any[] = Array.isArray(fund.history) ? fund.history : [];
          const since = hist.filter((h) => typeof h?.day === "number" && report.closedDay != null && h.day > report.closedDay);
          report.projectNow = {
            state: now, raised, target: Number(fund.target) || report.project.target,
            sinceCoins: Math.max(0, raised - report.project.raised), sinceMatched: since.reduce((n, h) => n + (Number(h?.matched) || 0), 0),
            lightDay: typeof fund.light_day === "number" ? fund.light_day : null,
            inDays: typeof fund.light_day === "number" ? Math.max(0, fund.light_day - day) : null,
          };
        }
      }
      // Yesterday's call, put right against the morning's news (Pip's own helper: a "nothing in the news" that was
      // not true, a shrug where the Crier had the cause).
      if (report?.forecast?.prompt) {
        try {
          const f = report.forecast;
          const fixed = resolvedCallNote(s.state.world as any, { day: f.day, good_id: f.goodId, good_name: f.good, prompt: f.prompt, explanation: f.note, base: f.base, actual: f.actualNum });
          f.prompt = fixed.prompt; if (fixed.note) f.note = fixed.note; f.cause = fixed.headline;
        } catch { /* the server's own words stand */ }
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
      // The Crier's lead, when it is an event, is told on the morning page with what it means for this reader: it does
      // not also arrive as a Crier Extra a moment later. Rules from earlier days ride along as "Still in force".
      const st = get().state!;
      if (report.headline) {
        const h = report.headline;
        const live = headlineOf(st, get().signals);
        if (h.event) {
          // The Wars read differently before, during and after (the day-after recap used to say "the Houses are racing").
          h.means = h.event === "tournament" ? warsMeans(get().signals.wars ?? (report.wars?.final ? { status: "over" } : null), h.title)
            : meansFor(h.event, condFor(h.event, st, h.title), st);
          const seenKey = `a2_events_${pid}`;
          let seen: string[] = [];
          try { const rawSeen = JSON.parse(ls.get(seenKey) || "[]"); if (Array.isArray(rawSeen)) seen = rawSeen; } catch { /* start over */ }
          for (const c of (st.world.conditions ?? []) as Cond[]) if (c.kind === h.event) seen.push(`${wid}:${c.kind}:${(c.goods ?? []).join("+")}:${c.since_day ?? ""}`);
          if (live?.event === h.event) seen.push(`${wid}:${live.day ?? ""}:${live.title}`);
          ls.set(seenKey, JSON.stringify(Array.from(new Set(seen)).slice(-80)));
          toldToday.wid = wid; toldToday.day = day; toldToday.kinds = [h.event];
          set({ moments: get().moments.filter((m) => !(m.kind === "event" && m.event === h.event)) });
        }
        const still = inForce(st).filter((f) => f.kind !== h.event).map((f) => f.label);
        if (still.length) h.still = still;
        const over = endedSince(st, wid, report.closedDay);
        if (over.words.length) { h.over = over.words; markCards(pid, over.keys); }
      }
      // The two nights of the term that are not ordinary mornings play as their own scenes, before the Day card:
      // the final bell of the Market Wars, and the night the lighthouse is lit. The morning then leaves them out.
      const special: Moment[] = [];
      if (report.wars?.final) {
        let view: any = null;
        try { view = await api.maybe("GET", `/worlds/${wid}/tournament`); } catch { /* the dawn block is enough */ }
        if (get().wid !== wid) return false;
        special.push({ kind: "finalbell", key: `finalbell:${stamp}${force ? `:${Date.now()}` : ""}`, wars: report.wars, view: view && typeof view === "object" ? view : null, day: report.closedDay });
        report.wars = undefined;
      }
      if (report.project?.news === "lit") {
        let view: any = null;
        try { view = await api.maybe("GET", `/worlds/${wid}/project`); } catch { /* the dawn block is enough */ }
        if (get().wid !== wid) return false;
        special.push({ kind: "lighthouse", key: `lit:${stamp}${force ? `:${Date.now()}` : ""}`, project: report.project,
                       givers: Array.isArray(view?.givers) ? view.givers.map((g: any) => ({ name: String(g?.merchant ?? "A merchant"), portrait: typeof g?.portrait === "string" ? g.portrait : null, coins: Number(g?.coins) || 0, you: !!g?.you })) : [],
                       silent: typeof view?.silent === "number" ? view.silent : undefined, merchants: typeof view?.merchants === "number" ? view.merchants : undefined });
        report.project = undefined;
      }
      // Money that arrived while the player was away is counted in on the page, not before it. A replay
      // (or a second look on the same day) moves nothing.
      const fresh = !force && ls.get(key) !== stamp;
      if (fresh && report.till) {
        const overnight = report.till.overnight ?? report.till.total;
        const stalls = report.stalls?.earned ?? 0;
        // The purse rose by the night's NET (the shelves' takings less the rent, the levy and the works' bills), so
        // that is all the top bar may hold back: holding the gross would show a purse lower than it ever was (even 0).
        const bills = (report.till.rent?.coins ?? 0) + (report.till.levy ?? 0) + (report.works?.upkeep ?? 0) + (report.works?.smogTax ?? 0);
        const tillNet = Math.max(0, report.night ? report.night.after - report.night.before : overnight - bills);
        // Never stage more than actually arrived unseen, when this device knows what it last saw.
        const room = Math.max(0, Math.min(get().state!.player.coins - get().purseHeld, awayGain != null ? awayGain : tillNet + stalls));
        const till = Math.min(tillNet, room);
        const st2 = Math.min(stalls, room - till);
        report.purse = { till, stalls: st2 };
        if (till + st2 > 0) get().holdPurse(till + st2);
      } else if (fresh && report.stalls?.earned) {
        const room = Math.max(0, Math.min(get().state!.player.coins - get().purseHeld, awayGain != null ? awayGain : report.stalls.earned));
        report.purse = { till: 0, stalls: Math.min(report.stalls.earned, room) };
        if (report.purse.stalls > 0) get().holdPurse(report.purse.stalls);
      }
      // The sealed call pays at the close too. Its coppers stay out of the purse until the seal is broken, or the
      // top bar gives the verdict away before the letter does.
      const fc = report.forecast;
      const callCoins = fresh && fc && fc.yours && fc.called !== false && !fc.void ? Math.round(fc.reward?.coins ?? 0) : 0;
      if (callCoins > 0) {
        const room = Math.max(0, get().state!.player.coins - get().purseHeld);
        const call = Math.min(callCoins, room);
        if (call > 0) { report.purse = { till: report.purse?.till ?? 0, stalls: report.purse?.stalls ?? 0, call }; get().holdPurse(call); }
      }
      get().pushMoment([...special, { kind: "dawn", key: `dawn:${stamp}${force ? `:${Date.now()}` : ""}`, report, replay: !fresh, mode }], { front: true });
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
    openChest() {
      const s = get();
      if (!s.state) return;
      s.pushMoment({ kind: "crates", key: `crates:${s.state.world.day}`, offer: s.signals.errands?.chest.offer });
    },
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
