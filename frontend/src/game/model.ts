/* Pure selectors over /state and the town signals. This is the ONE seam where
   "the server may or may not send this yet" is handled: every function reads
   the v2 field when present (design/GAME_API.md) and otherwise derives a
   truthful fallback from what v1 already gives us. Screens never poke at
   optional fields directly. */
import { artForKind, kindOfTitle, tidyTitle } from "./moments/events";
import { PlaceId, resolvePlace, TOWN_VARIANTS, TownVariant } from "./places";
import type { DawnCart, DawnHouse, DawnOrder, DawnPrize, DawnProject, DawnReport, DawnSale, DawnWars, Errand, FeedItem, GameState, Headline, PatronBrief, RankName, Signals, Standing } from "./types";

const num = (v: unknown, d = 0): number => (typeof v === "number" && isFinite(v) ? v : d);
const optNum = (v: unknown): number | undefined => (typeof v === "number" && isFinite(v) ? v : undefined);
const arr = <T = any>(v: unknown): T[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/* ───────── art slots ───────── */

/** "events/festival" or "festival" -> "festival". */
export function artSlug(art: string | null | undefined): string | null {
  if (!art) return null;
  return art.replace(/^\/?(assets\/)?events\//, "").replace(/\.(png|webp)$/, "");
}

/** A portrait slot from the server ("avatars/a07") -> an image URL. */
export function portraitUrl(slot: string | null | undefined): string | undefined {
  if (!slot) return undefined;
  if (/^(https?:)?\//.test(slot)) return slot;
  if (/\.(png|webp|jpe?g)$/.test(slot)) return `/assets/${slot}`;
  return `/assets/${slot}.${slot.startsWith("npc/") || slot.startsWith("pip/") ? "png" : "webp"}`;
}

/* ───────── rank ───────── */

/** The rank ladder, mirrored from services/renown.RANKS (balance v3: floors for a seven-week term). `perk` is the one
    line the Guild prints; `opens` is what a rank-up hands over, shown on the rank-up moment. Every rank-up also rings
    a bell token for an extra rush (rush.grant_bell_token, key rank:<id>). Carts to call at the Ring each day: 3, one
    more at Trader and one more at Magnate (ring.BELL_RANKS). The game says "bell" only for the shop: the rush bell and
    bell tokens. The Ring's allowance is "carts to call", so the two are never confused. */
export const RANKS: { name: RankName; id: string; at: number; perk: string; opens: string[] }[] = [
  { name: "Peddler", id: "peddler", at: 0, perk: "A pack, a patch of cobbles and two spots to dress your shop.",
    opens: ["A shopfront on Shop Row", "Two spots to dress your shop", "Three carts a day at the Auction Ring"] },
  { name: "Hawker", id: "hawker", at: 80, perk: "One more dressing spot, and the Fine Front and the showpieces go on sale.",
    opens: ["One more spot to dress your shop", "The Fine Front and the showpieces go on sale"] },
  { name: "Shopkeeper", id: "shopkeeper", at: 250, perk: "One more dressing spot, and the Grand Front goes on sale.",
    opens: ["One more spot to dress your shop", "The Grand Front goes on sale"] },
  { name: "Trader", id: "trader", at: 600, perk: "One more dressing spot and a second rush each day.",
    opens: ["A second rush every day", "A fourth cart a day at the Auction Ring", "A second caravan visitor each day", "One more spot to dress your shop"] },
  { name: "Merchant", id: "merchant", at: 950, perk: "One more dressing spot. The Row measures itself against your window.",
    opens: ["One more spot to dress your shop", "The Row measures itself against your window"] },
  { name: "Magnate", id: "magnate", at: 1500, perk: "Two more dressing spots. The town sets its clocks by your shutters.",
    opens: ["Two more spots to dress your shop", "A fifth cart a day at the Auction Ring", "Prestige stars from here: one every 250 renown"] },
];

/** Prestige past the top rank (renown.PRESTIGE_STEP and PRESTIGE_TITLES). */
export const PRESTIGE_STEP = 250;
export const PRESTIGE_TITLES = ["Magnate of the Row", "Magnate of the Square", "Magnate of the Harbour", "Magnate of All Agora"];

/** How much bigger a week's rewards are than week one's (template.REWARD_SCALE_PCT). */
export function rewardScale(week: number | null | undefined): number {
  const pct: Record<number, number> = { 1: 100, 2: 150, 3: 175, 4: 200, 5: 200, 6: 200, 7: 250 };
  return (pct[Math.max(1, Math.min(7, Math.round(week || 1)))] ?? 100) / 100;
}

export interface RankView {
  name: string;
  /** the art slot: /assets/rank/{id}.webp */
  id: string;
  index: number;
  renown: number;
  /** 0..1 toward the next rank (1 at the top rank) */
  progress: number;
  next: { name: string; at: number } | null;
  /** false when the server has not told us (v1): render quietly */
  known: boolean;
  /** past the top rank: prestige stars, a title, and how far the next star is */
  prestige?: { stars: number; title: string | null; progress: number; toNext: number; nextTitle?: string | null } | null;
}

export function rankFromRenown(renown: number): RankView {
  let index = 0;
  for (let i = 0; i < RANKS.length; i++) if (renown >= RANKS[i].at) index = i;
  const here = RANKS[index], next = RANKS[index + 1] ?? null;
  const progress = next ? (renown - here.at) / (next.at - here.at) : 1;
  let prestige: RankView["prestige"] = null;
  if (!next) {
    const over = Math.max(0, renown - here.at), stars = Math.floor(over / PRESTIGE_STEP), into = over % PRESTIGE_STEP;
    prestige = { stars, title: stars > 0 ? PRESTIGE_TITLES[Math.min(stars, PRESTIGE_TITLES.length) - 1] : null,
                 progress: into / PRESTIGE_STEP, toNext: PRESTIGE_STEP - into, nextTitle: PRESTIGE_TITLES[Math.min(stars + 1, PRESTIGE_TITLES.length) - 1] };
  }
  return { name: here.name, id: here.id, index, renown, progress: Math.max(0, Math.min(1, progress)), next, known: true, prestige };
}

export function rankOf(state: GameState | null): RankView {
  const p = state?.player;
  const r = p?.rank;
  if (typeof p?.renown === "number") {
    const view = rankFromRenown(p.renown);
    if (r && typeof r === "object") {
      if (r.name) view.name = r.name;
      if (r.id) view.id = r.id;
      if (typeof r.index === "number") view.index = r.index;
      if (typeof r.progress === "number") view.progress = Math.max(0, Math.min(1, r.progress));
      const nextName = typeof r.next === "string" ? r.next : r.next?.name;
      const nextAt = r.next_at ?? (typeof r.next === "object" && r.next ? r.next.at : undefined);
      if (r.next === null || r.next_at === null) view.next = null;
      else if (typeof nextAt === "number") view.next = { name: nextName ?? view.next?.name ?? "the next rank", at: nextAt };
      const pr = (r as any).prestige;
      if (pr && typeof pr === "object" && typeof pr.stars === "number") {
        view.prestige = { stars: pr.stars, title: typeof pr.title === "string" ? pr.title : null, progress: Math.max(0, Math.min(1, Number(pr.progress) || 0)),
                          toNext: Number(pr.to_next) || 0, nextTitle: typeof pr.next_title === "string" ? pr.next_title : null };
      }
    } else if (typeof r === "string" && r) view.name = r;
    return view;
  }
  const view = rankFromRenown(0);
  if (typeof r === "string" && r) { view.name = r; view.index = Math.max(0, RANKS.findIndex((x) => x.name === r)); }
  view.known = false;
  return view;
}

export function houseOf(state: GameState | null): { name: string; short: string; color?: string } | null {
  const h = state?.player.house;
  if (!h) return null;
  if (typeof h === "string") return { name: h, short: h.replace(/^House\s+/, "") };
  if (!h.name) return null;
  return { name: h.name, short: h.short ?? h.name.replace(/^House\s+/, ""), color: h.color };
}

/* ───────── streak ───────── */

export function streakOf(state: GameState | null, cached?: number | null): number {
  const s = state?.streaks;
  if (s && typeof s.login === "number") return s.login;
  if (state?.daily_bonus?.streak) return state.daily_bonus.streak;
  // v1 only reveals the streak on the one response that pays the bonus; the
  // store caches it per day. Being here at all is day one.
  return cached ?? 1;
}

/* ───────── town repaint ───────── */

export function isVariant(v: unknown): v is TownVariant {
  return typeof v === "string" && (TOWN_VARIANTS as readonly string[]).includes(v);
}

/** Which painting of the town to show. A world event wins (the server names
    it); otherwise the town follows the player's own clock: dusk in the early
    evening, night late. On v1, heavy week-6 smog stands in for the event. */
export function variantOf(state: GameState | null, now: Date = new Date()): TownVariant {
  const v = state?.world.variant;
  if (isVariant(v)) return v;
  if (v === undefined && (state?.world.smog ?? 0) >= 80) return "smog";
  const h = now.getHours() + now.getMinutes() / 60;
  if (h >= 20.5 || h < 5.5) return "night";
  if (h >= 17) return "dusk";
  return "day";
}

/* ───────── the Crier ───────── */

/** Pick the event painting for a headline: by the KIND of news it is (moments/events.ts), never by a stray word. */
export function eventArt(title: string): string | null {
  return artForKind(kindOfTitle(title), title);
}

/** The repaint that goes with an event painting, if any. */
export function variantForEvent(art: string | null | undefined): TownVariant | null {
  switch (artSlug(art)) {
    case "festival": return "festival";
    case "drought": return "drought";
    case "gray_skies": return "smog";
    case "market_wars": return "tournament";
    default: return null;
  }
}

const isReport = (kind: string | undefined) => kind === "market_report" || kind === "report";

export function headlineOf(state: GameState | null, signals: Signals): Headline | null {
  const posts = signals.crier?.posts ?? [];
  const h = state?.world.headline;
  if (h?.title) {
    // /state carries the lead without its body; borrow it from the paper.
    // (A market report's body is the price table: the title says enough.)
    const body = isReport(h.kind) ? undefined
      : h.body ?? posts.find((p) => p.title === h.title || p.title.endsWith(h.title))?.body;
    const event = isReport(h.kind) ? null : kindOfTitle(h.title);
    // The painting follows the kind of news. (The server paints by keyword, and a goods levy came out as smog.)
    return { ...h, title: tidyTitle(h.title), body, event, art: event ? artForKind(event, h.title) : null };
  }
  const news = posts.find((p) => !isReport(p.kind)) ?? posts[0];
  if (!news) return null;
  const event = isReport(news.kind) ? null : kindOfTitle(news.title);
  return { title: tidyTitle(news.title), body: isReport(news.kind) ? undefined : news.body, kind: news.kind, day: news.day, event, art: artForKind(event, news.title) };
}

export function crierUnread(state: GameState | null, signals: Signals, seenDay: number | null): number {
  if (typeof state?.badges?.crier_unread === "number") return state.badges.crier_unread;
  const posts = signals.crier?.posts ?? [];
  if (!posts.length) return 0;
  if (seenDay == null) return 1;
  return new Set(posts.filter((p) => p.day > seenDay).map((p) => p.day)).size;
}

/* ───────── errands ───────── */

/** One errand as GET /errands sends it -> the shell's Errand. */
export function errandFrom(x: any, i = 0): Errand {
  const renown = optNum(x?.renown);
  return {
    id: String(x?.id ?? i),
    title: String(x?.title ?? x?.text ?? "An errand"),
    detail: str(x?.detail ?? x?.blurb),
    done: !!x?.done,
    progress: optNum(x?.progress),
    goal: optNum(x?.target ?? x?.goal),
    reward: x?.reward ?? (renown ? `+${renown} renown` : null),
    place: x?.go ?? x?.place ?? null,
    collected: !!x?.collected,
    swapped: !!x?.swapped_from,
  };
}

export interface ErrandsView {
  items: Errand[];
  /** false: derived on the client from v1 reads */
  fromServer: boolean;
  done: number; of: number;
  /** all three done and the Guild's chest not yet claimed */
  chestReady: boolean;
  claimed: boolean;
}

export function errandsOf(state: GameState | null, signals: Signals, crierSeenDay: number | null): ErrandsView {
  const sum = state?.errands;
  const list = signals.errands?.items;
  if (list && list.length) {
    const done = list.filter((e) => e.done).length;
    return {
      items: list, fromServer: true, done, of: list.length,
      chestReady: sum?.claimable ?? signals.errands!.chest.claimable,
      claimed: sum?.claimed ?? signals.errands!.chest.claimed,
    };
  }
  if (sum && typeof sum.of === "number") {
    // v2 server, items not loaded yet: the counts are still true.
    return { items: [], fromServer: true, done: sum.done ?? 0, of: sum.of, chestReady: !!sum.claimable, claimed: !!sum.claimed };
  }
  if (!state) return { items: [], fromServer: false, done: 0, of: 0, chestReady: false, claimed: false };
  // v1 fallback: three things the old API can already vouch for.
  const items: Errand[] = [];
  if (signals.puzzle) items.push({ id: "threads", title: "Solve today's Common Threads", done: signals.puzzle.finished, place: "tavern" });
  if (signals.shop) items.push({ id: "stock", title: "Put something on your shelves", done: signals.shop.stocked > 0, place: "shop" });
  if (signals.crier) items.push({ id: "news", title: "Read the Crier", done: crierUnread(state, signals, crierSeenDay) === 0, place: "crier" });
  return { items, fromServer: false, done: items.filter((e) => e.done).length, of: items.length, chestReady: false, claimed: false };
}

/* ───────── map badges ───────── */

export type BadgeView = { count?: number; tone: "terra" | "gold" | "forest"; hint: string };

export function badgesOf(state: GameState | null, signals: Signals, crierSeenDay: number | null, shopSeenDay: number | null = null): Partial<Record<PlaceId, BadgeView>> {
  const out: Partial<Record<PlaceId, BadgeView>> = {};
  if (!state) return out;
  const b = state.badges ?? null;
  const cap = state.effort_cap || 40, perDay = state.effort_per_day || 20;

  const unread = crierUnread(state, signals, crierSeenDay);
  // The server counts posts, not editions, and a merchant who has never opened the paper would see "36": a dot says it.
  if (unread > 0) out.crier = { tone: "terra", hint: "A fresh edition of the Crier" };

  const pip = b ? !!b.check_ready || !!state.nudge : !!(state.nudge || state.check_available);
  const callOpen = !!b?.forecast_open;
  if (callOpen) out.roost = { tone: "gold", hint: pip ? "Today's call and a letter are waiting" : "Today's call is open" };
  else if (pip) out.roost = { tone: "gold", hint: "Pip has something for you" };

  const shopEmpty = b ? !!b.shop_empty : signals.shop ? signals.shop.stocked === 0 : false;
  if (shopEmpty) out.shop = { tone: "terra", hint: "Your shelves are bare" };
  // Yesterday's sales are news until the shop has been visited today, not all day long.
  else if (signals.shop && signals.shop.soldYesterday > 0 && shopSeenDay !== state.world.day) out.shop = { count: signals.shop.soldYesterday, tone: "gold", hint: `${signals.shop.soldYesterday} sold yesterday` };   // GET /shop counts the rush too, so not "overnight"

  const stalls = b?.open_stalls ?? state.open_orders.filter((o) => o.side === "sell").length;
  if (stalls > 0) out.market = { count: stalls, tone: "forest", hint: `${stalls} stall${stalls === 1 ? "" : "s"} open` };

  const puzzleOpen = b ? !!b.puzzle_open : signals.puzzle ? !signals.puzzle.finished : false;
  if (puzzleOpen) out.tavern = { tone: "gold", hint: "Today's board is waiting" };

  const brimming = b ? !!b.effort_brimming : state.player.effort > cap - perDay;
  if (brimming) out.workshop = { tone: "terra", hint: "Effort will spill over at dawn" };

  const caravan = b ? !!b.haggle_open : state.world.week === 1 || state.world.state === "onboarding";
  // Stage 5: the weekly grand order outranks an ordinary visitor.
  if (b?.grand_order === "offered") out.caravan = { tone: "terra", hint: "A grand order is waiting for your answer" };
  else if (b?.grand_order === "accepted") out.caravan = { tone: "terra", hint: "Your grand order is due" };
  else if (caravan) out.caravan = { tone: "gold", hint: b ? "A traveller wants a word" : "A trade route is leaving" };

  // The Auction Ring: a cart of yours on the clock outranks everything; otherwise the carts you may still call today.
  if (b?.ring_cart_open) out.ring = { tone: "terra", hint: "Your cart is on the clock" };
  else if (typeof b?.ring === "number" && b.ring > 0) out.ring = { count: b.ring, tone: "gold", hint: `${b.ring} cart${b.ring === 1 ? "" : "s"} left to call today` };

  const errands = errandsOf(state, signals, crierSeenDay);
  if (errands.chestReady) out.guild = { tone: "gold", hint: "The Guild's chest is waiting" };
  else if ((b?.errands_collectable ?? 0) > 0) out.guild = { count: b!.errands_collectable, tone: "gold", hint: "Renown to collect" };
  else if (errands.fromServer && errands.of > 0 && errands.done < errands.of) {
    const left = errands.of - errands.done;
    out.guild = { count: left, tone: "forest", hint: `${left} errand${left === 1 ? "" : "s"} left today` };
  }
  return out;
}

/* ───────── still open today, and tonight ───────── */

export interface OpenThing { id: string; text: string; place: PlaceId; params?: Record<string, string>; icon: string }

/** Where a Market Wars source or objective is earned (the server names a place id). */
export function warsPlace(where: string | null | undefined): PlaceId {
  const p = resolvePlace(where ?? "");
  return p === "town" ? "guild" : p;
}

/** The Market Wars rank, from the scores alone: one rank and one gap for every screen. Ties share a place; the gap is
    always to the leader (or, when you lead, your lead over the house just below). A server `pos`
    can be a snapshot from the dawn while the scores are live, so it is never trusted over the scores. `ahead` is the
    leading house and `gap` the distance to it. */
export function rankByScore(score: number, all: number[]): number { return 1 + all.filter((x) => x > score).length; }
export function warsStand<T extends { score?: number; you?: boolean; name?: string }>(race0: T[], mineIn?: T | null) {
  let race = race0;
  let mine = race.find((h) => h.you) ?? (mineIn?.name ? race.find((h) => h.name === mineIn.name) : undefined) ?? null;
  // A short list (the leaders) that leaves your house out: put it in, so the place is still counted from the scores.
  let partial = false;
  if (!mine && mineIn && mineIn.score != null) { mine = mineIn; race = [...race, mineIn]; partial = true; }
  const scores = race.map((h) => h.score ?? 0);
  if (!mine) return { mine: null as T | null, pos: null as number | null, of: race.length, ahead: null as T | null, gap: null as number | null, below: null as T | null, lead: null as number | null };
  const me = mine.score ?? 0;
  // The gap is always to the LEADER (the server's `behind`, and what the Guild and the shop banner print), so every
  // screen names the same house and the same number.
  const above = race.filter((h) => h !== mine && (h.score ?? 0) > me).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const under = race.filter((h) => h !== mine && (h.score ?? 0) <= me).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const ahead = above[0] ?? null, below = under[0] ?? null;
  const told = (mine as { pos?: number }).pos;
  // Houses missing from a short list can only be below the leaders shown, so the server's place is the floor there.
  return { mine, pos: partial && told != null ? Math.max(told, rankByScore(me, scores)) : rankByScore(me, scores), of: race.length, ahead, gap: ahead ? (ahead.score ?? 0) - me : null, below, lead: !ahead && below ? me - (below.score ?? 0) : null };
}

/** What the day still has in it, besides the errands: the things a "day well spent" should not skip past. */
export function stillOpen(state: GameState | null, signals: Signals): OpenThing[] {
  if (!state) return [];
  const b = state.badges ?? null;
  const out: OpenThing[] = [];
  const rush = signals.shop?.rush;
  if (rush?.open) out.push({ id: "rush", text: "Your doors are open and the rush clock is running", place: "shop", icon: "/assets/ui/bell.png" });
  else if (rush?.available) {
    const left = Math.max(1, rush.limit - rush.used);
    out.push({ id: "rush", text: left > 1 ? `${left} rushes left at your shop` : "One rush left at your shop", place: "shop", icon: "/assets/ui/bell.png" });
  }
  if (b?.forecast_open) out.push({ id: "call", text: signals.call?.good ? `Pip's call on ${signals.call.good.toLowerCase()} is not sealed yet` : "Pip's call for today is not sealed yet", place: "roost", params: { view: "call" }, icon: "/assets/ui/feather_2.png" });
  if (state.player.effort >= 5) out.push({ id: "effort", text: `${state.player.effort} effort still to spend`, place: "workshop", icon: "/assets/ui/effort_token.png" });
  const wars = signals.wars;
  if (wars?.status === "active" && wars.objective && !wars.objective.met) {
    const o = wars.objective;
    const left = o.target != null && o.progress != null ? Math.max(0, o.target - o.progress) : null;
    out.unshift({ id: "wars", text: left != null ? `Your house needs ${left} more ${o.unit ?? ""} for today's objective`.replace(/\s+for/, " for") : `Today's house objective: ${o.title}`,
                  place: warsPlace(o.where), icon: "/assets/ui/icon_banner_wars.png" });
  }
  const proj = signals.project;
  if (proj?.exists && proj.state === "open" && proj.me?.can_give && !proj.me.given) {
    out.push({ id: "project", text: `The ${proj.name.replace(/^The\s+/i, "").toLowerCase()} fund still needs ${proj.remaining.toLocaleString()} coppers`, place: "guild", params: { room: "lighthouse" }, icon: "/assets/ui/icon_subsidy.png" });
  }
  if (b?.ring_cart_open) out.push({ id: "ring", text: "Your cart is still on the clock at the Ring", place: "ring", icon: "/assets/ui/icon_mallet.png" });
  else if (typeof b?.ring === "number" && b.ring > 0) out.push({ id: "ring", text: b.ring === 1 ? "One cart left to call at the Auction Ring" : `${b.ring} carts left to call at the Auction Ring`, place: "ring", icon: "/assets/ui/icon_mallet.png" });
  if (b?.grand_order === "offered") out.unshift({ id: "order", text: "A caravan has a grand order for you, and wants an answer today", place: "caravan", icon: "/assets/ui/icon_camel.png" });
  else if (b?.grand_order === "accepted") out.unshift({ id: "order", text: "Your grand order for the caravan is still to deliver", place: "caravan", icon: "/assets/ui/icon_camel.png" });
  if (b?.haggle_open) out.push({ id: "caravan", text: "The caravan visitor is still in camp", place: "caravan", icon: "/assets/ui/icon_camel.png" });
  if (b?.puzzle_open) out.push({ id: "threads", text: "Today's Common Threads board", place: "tavern", icon: "/assets/ui/icon_book.png" });
  if (b?.check_ready) out.push({ id: "letter", text: "A letter from Pip is on the desk", place: "roost", params: { view: "letter" }, icon: "/assets/ui/letter_sealed.png" });
  return out;
}

export interface TonightLine { id: string; text: string; warn?: boolean; place?: PlaceId; params?: Record<string, string>; icon: string }

/** What happens between the bell and the next dawn: the reason to come back, spelled out. */
export function tonightOf(state: GameState | null, signals: Signals, streak: number): TonightLine[] {
  if (!state) return [];
  const out: TonightLine[] = [];
  const shelves = signals.shop?.shelves?.filter((x) => x.qty > 0) ?? [];
  if (signals.shop?.shelves) {
    if (!shelves.length) out.push({ id: "shelf", warn: true, text: "Your shelves are bare, so nothing sells while you sleep. Put something out.", place: "shop", params: { room: "stock" }, icon: "/assets/places/shop.png" });
    else {
      const units = shelves.reduce((n, x) => n + x.qty, 0);
      // The tag furthest above what the street is paying: the one most likely to sit there all night.
      // Against the live stalls only (a shopper's real other choice): with no live number there is no claim to make.
      const dear = shelves.filter((x) => x.asks != null && x.asks > 0 && x.price > x.asks * 1.25)
        .sort((a, b) => b.price / (b.asks || 1) - a.price / (a.asks || 1))[0];
      if (dear) out.push({ id: "shelf", warn: true, text: `${dear.qty} ${dear.name.toLowerCase()} on your shelf at ${dear.price}, and stalls sell at ${dear.asks}. Retag before the bell?`, place: "shop", icon: "/assets/places/shop.png" });
      else out.push({ id: "shelf", text: `${units} ${units === 1 ? "thing" : "goods"} on your shelves for tonight's shoppers.`, place: "shop", icon: "/assets/places/shop.png" });
    }
  }
  // The landlord's bill for tonight, exactly as the shop's own rent card states it (the same server figure).
  const rt = signals.shop?.rentTonight;
  if (rt && rt.due > 0) out.push({ id: "rent", place: "shop", icon: "/assets/ui/coin.png",
    text: rt.line ? `${rt.line.replace(/\.$/, "")}.` : `Rent tonight: ${rt.due.toLocaleString()}${rt.soFar ? " so far" : ""}.` });
  const call = signals.call;
  if (call?.called && call.now != null && call.pick && call.goodId && call.upAt != null && call.downAt != null) {
    // The tape so far: where the called good stands today against the line the call needs. It can still turn before the bell.
    const good = (call.good ?? "the price").toLowerCase();
    const sofar = call.now >= call.upAt ? "up" : call.now <= call.downAt ? "down" : "same";
    const said = `${call.pickLabel ?? "your call"}${call.pickDetail ? ` (${call.pickDetail.replace(/ coppers/i, "")})` : ""}`;
    out.push({ id: "call", warn: sofar !== call.pick, place: "market", params: { good: call.goodId }, icon: "/assets/ui/letter_sealed.png",
               text: sofar === call.pick ? `Your call on ${good}, ${said}: the day price is ${call.now.toLocaleString()} so far today. On course, and the bell settles it.`
                 : `Your call on ${good}, ${said}: the day price is ${call.now.toLocaleString()} so far today. Against you, with trading left before the bell.` });
  } else if (signals.call?.called) out.push({ id: "call", text: `Your call${signals.call.good ? ` on ${signals.call.good.toLowerCase()}` : ""} is sealed. The answer comes with the dawn.`, icon: "/assets/ui/letter_sealed.png" });
  else if (state.badges?.forecast_open) out.push({ id: "call", warn: true, text: "Pip's call is still open. Seal one before the bell and it is read at dawn.", place: "roost", params: { view: "call" }, icon: "/assets/ui/feather_2.png" });
  const wars = signals.wars;
  if (wars?.status === "active" && wars.day != null && wars.of != null) {
    out.push({ id: "wars", text: wars.day >= wars.of ? "Tonight the Guild tallies the last day of the Market Wars and names the champions."
      : `Tonight the Guild tallies day ${wars.day} of ${wars.of} of the Market Wars.`, icon: "/assets/ui/icon_banner_wars.png", place: "guild" });
  }
  const proj = signals.project;
  if (proj?.exists && proj.state === "open" && proj.days_left != null && proj.days_left <= 2) {
    out.push({ id: "project", warn: !proj.me?.given, text: proj.days_left <= 1 ? `The ${proj.name.replace(/^The\s+/i, "").toLowerCase()} fund closes tonight, ${proj.remaining.toLocaleString()} short. Short at the bell, and every copper goes home.`
      : `The ${proj.name.replace(/^The\s+/i, "").toLowerCase()} fund closes ${proj.days_left === 2 ? "tomorrow night" : `in ${proj.days_left - 1} nights`}, ${proj.remaining.toLocaleString()} short.`, icon: "/assets/ui/icon_subsidy.png" });
  }
  out.push({ id: "fresh", text: "Three new errands and a fresh Tavern board at dawn.", icon: "/assets/ui/sundial.png" });
  out.push({ id: "streak", text: streak >= 1 ? `Come back tomorrow for day ${streak + 1} of your streak. The Guild's purse grows with it.` : "Come back tomorrow and a streak begins.", icon: "/assets/ui/icon_flame.png" });
  return out;
}

/* ───────── what touches your shop right now ───────── */

export interface NearLine { id: string; text: string; place: PlaceId; params?: Record<string, string>; good?: string; portrait?: string | null; who?: string }

/** Rows about the reader for the town's live card: a neighbour undercutting a tag of theirs, a shelf that sells
    running low, a cart of theirs on the clock. Every row is read off the shop front; nobody is invented. */
export function nearYou(state: GameState | null, signals: Signals): NearLine[] {
  if (!state) return [];
  const out: NearLine[] = [];
  const shelves = signals.shop?.shelves ?? [];
  // The neighbour furthest under one of your tags (only where you have stock to lose the sale on).
  let worst: { s: (typeof shelves)[number]; r: { name: string; price: number; portrait?: string | null } } | null = null;
  for (const s of shelves) {
    if (s.qty <= 0) continue;
    for (const r of s.rivals ?? []) if (r.price < s.price && (!worst || s.price - r.price > worst.s.price - worst.r.price)) worst = { s, r };
  }
  if (worst) {
    out.push({ id: `under:${worst.s.good}`, good: worst.s.good, who: worst.r.name, portrait: worst.r.portrait,
               text: `${worst.r.name} has ${worst.s.name.toLowerCase()} at ${worst.r.price}, ${worst.s.price - worst.r.price} under yours`, place: "shop", params: { room: "row" } });
  }
  const low = shelves.filter((s) => (s.soldTotal ?? 0) > 0 && s.qty <= 1).sort((a, b) => (b.soldTotal ?? 0) - (a.soldTotal ?? 0))[0];
  if (low) {
    out.push({ id: `low:${low.good}`, good: low.good, place: "shop", params: { room: "stock" },
               text: low.qty === 0 ? `Your ${low.name.toLowerCase()} shelf is bare, and it has sold ${low.soldTotal} so far` : `Your shop is down to its last ${low.name.toLowerCase()}` });
  }
  if (state.badges?.ring_cart_open) out.push({ id: "cart", text: "Your cart at the Auction Ring is still on the clock", place: "ring" });
  return out.slice(0, 2);
}

/* ───────── town feed and standings ───────── */

export function feedOf(state: GameState | null, signals: Signals): FeedItem[] {
  if (state?.feed?.length) return state.feed;
  const out: FeedItem[] = [];
  for (const p of signals.crier?.posts ?? []) {
    if (out.length >= 6) break;
    const id = `c${p.day}-${p.title}`;
    if (out.some((o) => o.id === id)) continue;     // a headline posted twice in a day (a title that changed hands twice) shows once
    out.push({ id, kind: p.kind, text: tidyTitle(p.title.replace(/^Day \d+ Market Close:\s*/i, "")), day: p.day, place: "crier" });
  }
  return out;
}

export function standingsOf(signals: Signals): Standing[] {
  return (signals.boards?.wealth ?? []).map((r, i) => ({ ...r, pos: r.pos ?? i + 1 }));
}

/* ───────── dawn ───────── */

function sale(x: any, whoKey: "to" | "from"): DawnSale {
  return {
    good: String(x?.good ?? x?.good_id ?? "goods"),
    qty: num(x?.qty ?? x?.quantity, 1),
    price: num(x?.price ?? x?.unit_price),
    who: str(x?.[whoKey] ?? x?.who ?? x?.buyer ?? x?.buyer_name ?? x?.seller ?? x?.seller_name) ?? null,
    portrait: str(x?.portrait) ?? null,
    via: str(x?.via) ?? null,
  };
}

/** GET /dawn (services/dawn.report) -> the card model the Dawn sequence
    renders. Sections with nothing to say are left out, so the sequence only
    shows cards that earn their tap. Returns null when there is no closed day
    or nothing at all to report. */
export function normalizeDawn(raw: any, today = 0): DawnReport | null {
  if (!raw || typeof raw !== "object") return null;
  const src = raw.report && typeof raw.report === "object" ? raw.report : raw;
  if (src.day == null && src.today == null) return null;
  const closed = optNum(src.day);
  const out: DawnReport = {
    day: num(src.today, closed != null ? closed + 1 : today),
    closedDay: closed,
    week: optNum(src.week),
  };

  const eff = src.effort;
  if (eff && typeof eff === "object") {
    const gained = num(eff.gained ?? eff.regen ?? eff.per_day);
    if (gained > 0 || num(eff.now) > 0) out.effort = { gained, now: num(eff.now ?? eff.effort), cap: num(eff.cap, 40), wasted: optNum(eff.wasted ?? eff.spilled) };
  }

  const till = src.till ?? src.shop;
  if (till && typeof till === "object") {
    const sales = arr(till.sales ?? till.items).map((x) => sale(x, "to"));
    const total = num(till.total ?? till.coins, sales.reduce((s, x) => s + x.qty * x.price, 0));
    const w = till.walked ?? till.walkouts;
    const walkedList = Array.isArray(w)
      ? w.map((x: any) => ({ who: str(x?.who ?? x?.name) ?? null, good: str(x?.good) ?? null, why: str(x?.why ?? x?.reason ?? x?.line) ?? null, n: optNum(x?.n ?? x?.qty),
                             price: optNum(x?.price ?? x?.tag), portrait: str(x?.portrait) ?? null, went: str(x?.went ?? x?.went_to) ?? null }))
      : typeof w === "number" && w > 0 ? [{ who: null, good: null, why: null, n: w }] : [];
    const turnedAway = optNum(till.turned_away ?? till.turnedAway);
    // Stage 4 tells the rush apart on the server: `till.rush` is an object and `till.total` is what sold after dark
    // only. The rush was banked on the spot and watched landing, so it is never counted into the morning twice.
    const rushObj = till.rush && typeof till.rush === "object" ? till.rush : null;
    const rentRaw = till.rent && typeof till.rent === "object" ? till.rent : null;
    const rent = rentRaw && (num(rentRaw.coins) > 0 || num(rentRaw.due) > 0)
      ? { coins: num(rentRaw.coins), due: num(rentRaw.due), front: str(rentRaw.front_name) ?? null, short: optNum(rentRaw.short) || undefined,
          base: optNum(rentRaw.fixed), sharePct: optNum(rentRaw.share_pct), shareOf: optNum(rentRaw.takings), share: optNum(rentRaw.share) } : undefined;
    const levy = optNum(till.levy?.coins) || undefined;
    const levyRush = optNum(till.levy?.rush) || undefined;
    const rushTotal = rushObj ? num(rushObj.total) : 0;
    // A consignment crate: the supplier's share left the till sale by sale. It is shown as its own line and never as takings.
    // The server sends it as `till.rush.supplier` (coins) and `till.rush.supplier_name`.
    const cg = till.consigned ?? till.consignment;
    const rushSupplier = rushObj && typeof rushObj.supplier === "number" ? rushObj.supplier : rushObj?.supplier_cut;
    const cPaid = cg && typeof cg === "object" ? num(cg.paid ?? cg.owed ?? cg.coins) : num(rushSupplier ?? till.supplier_cut);
    const supplierName = typeof rushObj?.supplier === "string" ? rushObj.supplier : rushObj?.supplier_name;
    const consigned = cPaid > 0 ? { paid: cPaid, supplier: str(cg?.supplier?.name ?? cg?.supplier ?? supplierName) ?? null,
                                    good: str(cg?.good ?? cg?.good_id ?? rushObj?.supplier_good) ?? null, sold: optNum(cg?.sold ?? rushObj?.supplier_units) } : undefined;
    const takings = optNum(till.takings);
    // The night's ledger, when the server writes one: every line once, and a net the purse agrees with.
    const lg = till.ledger ?? src.ledger;
    const ledgerLines = lg && typeof lg === "object" ? arr<any>(lg.lines ?? lg.items ?? lg.rows) : [];
    const ledger = ledgerLines.length && typeof (lg.net ?? lg.total) === "number"
      // the server signs each line as `amount` (dawn._ledger); `coins` is accepted too
      ? { lines: ledgerLines.filter((l) => l && typeof (l.coins ?? l.amount) === "number" && l.label)
            .map((l) => ({ key: String(l.key ?? l.kind ?? l.label), label: String(l.label), coins: Number(l.coins ?? l.amount), note: str(l.note ?? l.detail ?? l.line) ?? null })),
          net: Number(lg.net ?? lg.total), netLabel: str(lg.net_label) ?? null }
      : undefined;
    if (sales.length || total > 0 || walkedList.length || turnedAway || rushTotal > 0 || rent || ledger) {
      if (rushObj) {
        out.till = { total: total + rushTotal, sales, walked: walkedList, turnedAway, rush: rushTotal, overnight: total,
                     rushUnits: optNum(rushObj.units), rushTips: optNum(rushObj.tips) || undefined, rent, levy, consigned, takings, levyRush, ledger };
      } else {
        out.till = { total, sales, walked: walkedList, turnedAway, rent, levy, consigned, takings, levyRush, ledger };
        // How the money was made, when the server says: the rush was watched landing, the overnight shelf was not.
        const tagged = sales.filter((x) => x.via);
        const rush = optNum(till.rush_total) ?? (tagged.length === sales.length && sales.length
          ? sales.filter((x) => x.via === "rush").reduce((n, x) => n + x.qty * x.price, 0) : undefined);
        if (rush != null) { out.till.rush = Math.min(total, rush); out.till.overnight = Math.max(0, total - rush); }
      }
    }
  }

  const works = src.works ?? src.production;
  if (works && typeof works === "object") {
    const made = arr(works.produced ?? works.items ?? (Array.isArray(works) ? works : [])).map((w: any) => ({
      name: String(w?.name ?? w?.facility ?? w?.kind ?? "Works"), kind: str(w?.facility ?? w?.kind),
      good: str(w?.good ?? w?.output) ?? null, made: num(w?.qty ?? w?.made), upkeep: optNum(w?.upkeep), idle: null as string | null,
    }));
    const idle = arr(works.idle).map((w: any) => ({
      name: String(w?.name ?? w?.facility ?? "Works"), kind: str(w?.facility ?? w?.kind),
      good: null, made: 0, upkeep: undefined, idle: str(w?.detail ?? w?.reason) ?? "Nothing to work with.",
    }));
    const items = [...made, ...idle];
    if (items.length) out.works = { items, upkeep: optNum(works.upkeep) || undefined, smogTax: optNum(works.smog_tax ?? works.soot_levy) || undefined };
  }

  const stalls = src.stalls ?? src.market;
  const purchases = src.purchases;
  if ((stalls && typeof stalls === "object") || (purchases && typeof purchases === "object")) {
    const sold = arr(stalls?.sold ?? stalls?.sales).map((x) => sale(x, "to"));
    const bought = arr(purchases?.bought ?? stalls?.bought).map((x) => sale(x, "from"));
    const returned = arr(stalls?.returned ?? stalls?.unsold).map((r: any) => ({ good: String(r?.good ?? "goods"), qty: num(r?.qty, 1) }));
    const earned = num(stalls?.total ?? stalls?.earned, sold.reduce((s, x) => s + x.qty * x.price, 0));
    if (sold.length || bought.length || returned.length || earned) {
      out.stalls = { earned, spent: optNum(purchases?.total), sold, bought: bought.length ? bought : undefined, returned: returned.length ? returned : undefined };
    }
  }

  // One price of record: when the server sends the day's settled price (what forecasts are judged on) the movers
  // quote that, and the last trade rides along only where it differs.
  const movers = arr(Array.isArray(src.movers) ? src.movers : src.movers?.items).map((m: any) => {
    const dp = optNum(m?.day_price), dpy = optNum(m?.day_price_yesterday);
    const close = num(m?.close ?? m?.to), prev = num(m?.prev ?? m?.from);
    const settled = dp != null && dpy != null && dp > 0 && dpy > 0;
    return {
      good: String(m?.good ?? "goods"), name: str(m?.name),
      from: settled ? dpy! : prev, to: settled ? dp! : close,
      holding: optNum(m?.held ?? m?.holding), effect: optNum(m?.value_change ?? m?.effect),
      settled: settled || undefined, last: settled && close > 0 && close !== dp ? close : undefined,
    };
  }).filter((m) => m.from > 0 && m.to > 0 && m.from !== m.to);
  if (movers.length) out.movers = { items: movers };

  const worth = src.worth, st = src.standing, rn = src.renown, house = src.house;
  if (worth && typeof worth === "object" && typeof worth.now === "number") {
    const pos = optNum(st?.pos), prevPos = optNum(st?.prev_pos);
    out.standing = {
      netWorth: worth.now, delta: optNum(worth.delta),
      place: pos, placeDelta: pos != null && prevPos != null ? prevPos - pos : undefined, of: optNum(st?.of),
      renown: optNum(rn?.total), renownGained: optNum(rn?.earned) || undefined,
      rank: str(rn?.rank?.name),
      passed: arr<string>(st?.passed).filter((x) => typeof x === "string"),
      passedBy: arr<string>(st?.passed_by).filter((x) => typeof x === "string"),
      // The neighbours as the close saw them (one snapshot with the rank and the passed list), when the server says.
      rivals: [st?.ahead, st?.behind].map((x: any, i) => (x && typeof x === "object" && (x.merchant || x.name) && typeof x.gap === "number"
        ? { name: String(x.merchant ?? x.name), netWorth: num(x.net_worth, worth.now + (i === 0 ? x.gap : -x.gap)), ahead: i === 0, gap: Math.abs(x.gap), portrait: portraitUrl(str(x.portrait)) ?? null } : null))
        .filter(Boolean) as NonNullable<NonNullable<DawnReport["standing"]>["rivals"]>,
      house: house && typeof house === "object" && house.name
        ? { name: String(house.name), color: str(house.color), place: optNum(house.pos), placeDelta: house.pos != null && house.prev_pos != null ? house.prev_pos - house.pos : undefined, of: optNum(house.of) }
        : undefined,
      honours: arr(src.achievements).map((a: any) => ({ name: String(a?.name ?? "An honour"), trophy: !!a?.trophy })),
    };
  }

  const hl = src.headline;
  if (hl && typeof hl === "object" && hl.title) {
    // A market report's body is the Crier's price table: the movers card has
    // already told that story, so the headline stands alone.
    const kind = str(hl.kind);
    const body = kind === "market_report" || kind === "report" ? undefined : str(hl.body);
    const event = body === undefined && (kind === "market_report" || kind === "report") ? null : kindOfTitle(String(hl.title));
    out.headline = { title: tidyTitle(String(hl.title)), body, kind, day: optNum(hl.day), event, art: artForKind(event, String(hl.title)) };
  }

  // The Crier's edition for the day that closed: its lead is the morning's headline.
  const ed = src.edition;
  if (ed && typeof ed === "object" && ed.headline) {
    const event = kindOfTitle(String(ed.headline));
    // The edition's painting is the Crier's own choice (a front-page illustration), kept unless the lead is an event.
    out.headline = { title: tidyTitle(String(ed.headline)), body: str(ed.lede), kind: "edition", day: optNum(ed.day), event,
                     art: event ? artForKind(event, String(ed.headline)) : null };
  }
  const call = src.call, hb = src.harbour;
  if ((call && call.prompt) || (hb && hb.band)) {
    out.today = {
      call: call && call.prompt ? { prompt: String(call.prompt), called: !!call.called } : undefined,
      harbour: hb && hb.band ? { band: String(hb.band), pct: Math.round(num(hb.share) * 100), direction: str(hb.direction), closed: !!hb.closed, quota: optNum(hb.quota) } : undefined,
    };
  }

  const fc = src.forecast;
  if (fc && typeof fc === "object" && (fc.prompt || fc.question)) {
    // Two shapes: the flat v1 sketch, and services/forecast.resolved_view (outcome, mine, class_split...).
    const mine = fc.mine && typeof fc.mine === "object" ? fc.mine : null;
    const outc = fc.outcome && typeof fc.outcome === "object" ? fc.outcome : null;
    const unit = str(fc.unit);
    const actualNum = outc && outc.actual != null && isFinite(Number(outc.actual)) ? Number(outc.actual) : null;
    const actual = outc
      ? [str(outc.label), actualNum != null ? `(${actualNum.toLocaleString()}${unit ? ` ${unit}` : ""})` : null].filter(Boolean).join(" ") || undefined
      : str(fc.actual ?? fc.result ?? (typeof fc.outcome === "string" ? fc.outcome : undefined));
    const cs = fc.class_split && Array.isArray(fc.class_split.options) ? fc.class_split : null;
    const rw = fc.reward && typeof fc.reward === "object" ? fc.reward : null;
    out.forecast = {
      prompt: String(fc.prompt ?? fc.question),
      yours: str(mine?.pick_label ?? fc.yours ?? fc.answer ?? fc.call),
      actual,
      correct: typeof fc.correct === "boolean" ? fc.correct : undefined,
      note: str(fc.explanation ?? fc.note ?? fc.feedback),
      confidence: mine && isFinite(Number(mine.confidence)) ? Number(mine.confidence) : undefined,
      void: !!(outc && outc.void),
      reward: rw ? { coins: optNum(rw.coins), renown: optNum(rw.renown) } : undefined,
      split: cs ? cs.options.map((o: any) => ({ label: String(o.label ?? o.id), pct: Number(o.pct) || 0, mine: !!o.mine, right: outc ? o.id === outc.option : undefined })) : undefined,
      rightPct: cs && outc ? optNum(cs.options.find((o: any) => o.id === outc.option)?.pct) : undefined,
      day: optNum(fc.day),
      splitN: cs ? optNum(cs.n) : undefined,
      good: str(fc.good_name),
      called: "mine" in fc ? !!mine : undefined,
      goodId: str(fc.good_id) ?? null, base: outc ? optNum(outc.base) : undefined, actualNum: actualNum ?? undefined,
      rightN: cs && outc ? optNum(cs.options.find((o: any) => o.id === outc.option)?.n) : undefined,
    };
  }

  const er = src.errands;
  const erList = arr<any>(Array.isArray(er) ? er : er?.items);
  if (erList.length) out.errands = erList.map(errandFrom);

  const up = rn?.rank_up;
  if (up) out.rankUp = str(typeof up === "string" ? up : up?.name ?? up?.to) ?? str(rn?.rank?.name);

  const tz = src.teaser;
  if (tz && typeof tz === "object" && tz.title) out.teaser = { title: String(tz.title), detail: str(tz.detail), art: artSlug(str(tz.art)) };

  const tw = src.tournament;
  if (tw && typeof tw === "object") out.wars = warsFrom(tw);
  const pj = src.project;
  if (pj && typeof pj === "object" && pj.name) out.project = projectFrom(pj);
  const rg = src.ring;
  if (rg && typeof rg === "object") {
    const carts = arr(rg.carts).map(cartFrom).filter(Boolean) as DawnCart[];
    if (carts.length) out.ring = { carts };
  }
  const bt = src.bell_tokens ?? src.tokens;
  if (bt && typeof bt === "object") {
    const granted = arr(bt.granted).map((g: any) => ({ reason: String(g?.reason ?? "gift"), n: num(g?.granted ?? g?.n, 1) })).filter((g) => g.n > 0);
    const converted = arr(bt.granted).map((g: any) => str(g?.converted?.line)).filter(Boolean) as string[];
    if (granted.length || converted.length) out.tokens = { granted, held: optNum(bt.held ?? bt.tokens), cap: optNum(bt.cap), converted: converted.length ? converted : undefined };
  }

  // The good yesterday's call was about has ONE pair of prices this morning: the two it was judged on.
  const f = out.forecast;
  if (f?.goodId && f.base != null && f.actualNum != null && f.base > 0 && f.actualNum > 0 && str(fc?.unit) === "coppers" && out.movers) {
    const items = out.movers.items.map((m) => (m.good === f.goodId && !m.settled
      ? { ...m, from: f.base!, to: f.actualNum!, settled: true, last: m.to !== f.actualNum ? m.to : undefined } : m)).filter((m) => m.from !== m.to);
    out.movers = items.length ? { items } : undefined;
  }

  const pt = src.patrons;
  if (pt && typeof pt === "object") {
    const news = arr(pt.news).map((n: any) => ({ kind: String(n?.kind ?? "endowed"), line: String(n?.line ?? ""), mine: !!n?.mine, tier: str(n?.tier), fixture: str(n?.fixture), shop: str(n?.shop_name) })).filter((n) => n.line);
    const fp = pt.first_patron && typeof pt.first_patron === "object" && (pt.first_patron.shop_name || pt.first_patron.name)
      ? { name: String(pt.first_patron.name ?? pt.first_patron.shop_name), shop: str(pt.first_patron.shop_name) ?? null, total: optNum(pt.first_patron.total), mine: !!pt.first_patron.mine } : null;
    if (news.length) out.patrons = { news, first: fp };
  }
  const order = orderFrom(src.caravan_order);
  if (order) out.order = order;
  const prize = prizeFrom(src.prize ?? src.ring?.prize);
  if (prize) out.prize = prize;
  // A new week opens on its first morning (weeks run seven days, and day 0 is the cold open's).
  if (out.day > 0 && out.day % 7 === 0 && (out.week ?? 1) >= 2) out.newWeek = true;

  nameCartHosts(out);
  const ps = src.purse;
  if (ps && typeof ps === "object" && typeof ps.before === "number" && typeof ps.after === "number") out.night = { before: ps.before, after: ps.after };

  const hasNews = out.till || out.works || out.stalls || out.movers || out.standing || out.headline || out.forecast || out.wars || out.project || out.ring || out.patrons || out.order;
  return hasNews || out.errands ? out : null;
}

/** The Caravan's weekly grand order (`caravan_order` on the dawn, `grand_order` on GET /haggle). Null: none, or over. */
export function orderFrom(o: any): DawnOrder | null {
  if (!o || typeof o !== "object" || !o.status) return null;
  const status = String(o.status);
  if (status === "declined" || status === "filled") return null;
  const who = str(o.visitor?.name);
  const name = str(o.name) ?? str(o.good_id);
  const line = str(o.line) ?? (who && name && o.qty ? `${who} wants ${o.qty} ${name.toLowerCase()}${o.total ? ` for ${Number(o.total).toLocaleString()} coppers` : ""}.` : "");
  if (!line) return null;
  return { status, line, who, portrait: str(o.visitor?.portrait) ?? null, good: str(o.good_id), goodName: name, qty: optNum(o.qty), total: optNum(o.total),
           held: optNum(o.held), daysLeft: optNum(o.days_left), canDeliver: typeof o.can_deliver === "boolean" ? o.can_deliver : undefined };
}

/** This week's prize cart (GET /ring `prize`). Null: none this week, or nothing left to say about it. */
export function prizeFrom(p: any): DawnPrize | null {
  if (!p || typeof p !== "object" || !p.status) return null;
  const status = String(p.status);
  if (status !== "soon" && status !== "open") return null;
  const name = str(p.piece?.name) ?? str(p.trophy?.name);
  const line = str(p.line) ?? (name ? `This week's prize cart: ${name}. The price falls until somebody takes it.` : "");
  if (!line) return null;
  return { status, line, name, icon: str(p.piece?.icon) ?? (str(p.piece?.layer) ? `shopkit/${p.piece.layer}` : null), opensDay: optNum(p.opens_day), closesDay: optNum(p.closes_day), worth: optNum(p.worth) };
}

/** `player.patron` (or `me.patron`) off /state: the reader's plaque, in brief. */
export function patronOf(state: GameState | null): PatronBrief | null {
  const p = (state?.player as any)?.patron ?? (state as any)?.me?.patron;
  if (!p || typeof p !== "object" || !(Number(p.total) > 0)) return null;
  return { total: Number(p.total), plaques: optNum(p.plaques), first_patron: !!p.first_patron,
           best: p.best && typeof p.best === "object" ? { tier: str(p.best.tier), fixture: str(p.best.fixture) } : null };
}

/* ───────── a new week ───────── */

/** What each week opens (template.RECIPES and FACILITIES `unlock_week`, mirrored by hand like places.tsx). Only what
    the calendar itself guarantees is said here: festivals, droughts and decrees are the instructor's to schedule, and
    they arrive as news. */
export const WEEK_OPENS: Record<number, { title: string; line: string; goods: string[]; place: PlaceId; cta: string }> = {
  2: { title: "The finishing benches open", goods: ["bread", "garments"], place: "workshop", cta: "See the new benches",
       line: "Flour becomes bread and cloth becomes garments at your bench. The first works can be built too: fields, mills, looms, bakeries and tailors." },
  3: { title: "Medicine and tapestries", goods: ["medicine", "tapestries"], place: "workshop", cta: "See what is new",
       line: "Two dearer goods join the benches, with herb gardens, apothecaries and ateliers to make them by the cartload." },
  4: { title: "Iron and tools", goods: ["iron", "tools"], place: "workshop", cta: "See what is new",
       line: "Ore can be dug and smelted, and tools forged. Mines, smelters and smithies can be built. They smoke." },
  5: { title: "Glowdye comes to town", goods: ["glowdye"], place: "ring", cta: "See the licences",
       line: "The dearest good in Agora. Only a merchant with the Crown's licence may make it, and the licences go to the best sealed bids." },
  6: { title: "Two weeks to the final bell", goods: [], place: "workshop", cta: "Look over your works",
       line: "Anything you build from here has to earn its keep before the term ends. The Workshop shows what each works would return in the nights left." },
  7: { title: "The last week", goods: [], place: "guild", cta: "To the Guild Hall",
       line: "Seven nights to the final bell. The Houses settle it this week, and what you have built is what the town will remember." },
};

/* ───────── the one thing that changed for me today ───────── */

export type DawnLead =
  | { kind: "wars" } | { kind: "project" } | { kind: "week"; week: number } | { kind: "patron" } | { kind: "order" }
  | { kind: "news" } | { kind: "mover"; good: string } | { kind: "prize" };

/** The phone morning has room for ONE piece of "what changed": the Wars in week seven, the lighthouse when it has
    news, a new week, something the reader did on the Patrons' Wall, a grand order, an event in the Crier, a price move
    on what they hold. Everything else waits in the ledger underneath. */
export function dawnLead(r: DawnReport): DawnLead | null {
  if (r.wars) return { kind: "wars" };
  if (r.project && (r.project.news || r.projectNow || (r.project.daysLeft != null && r.project.daysLeft <= 1 && !r.project.lit) || r.project.refund > 0)) return { kind: "project" };
  if (r.newWeek && r.week && WEEK_OPENS[r.week]) return { kind: "week", week: r.week };
  if (r.order && (r.order.status === "offered" || r.order.status === "accepted" || r.order.status === "missed")) return { kind: "order" };
  if (r.patrons?.news.some((n) => n.mine || n.kind === "title")) return { kind: "patron" };
  if (r.headline?.event) return { kind: "news" };
  if (r.project && r.project.day.mine > 0) return { kind: "project" };
  const held = [...(r.movers?.items ?? [])].filter((m) => m.holding && m.effect).sort((a, b) => Math.abs(b.effect!) - Math.abs(a.effect!))[0];
  if (held && r.forecast?.goodId !== held.good) return { kind: "mover", good: held.good };
  if (r.prize) return { kind: "prize" };
  if (r.patrons) return { kind: "patron" };
  if (r.headline) return { kind: "news" };
  if (r.project) return { kind: "project" };
  return null;
}

/** A cart I rang at the Ring fills against a resting order, and the server names that order's owner ("1 iron from
    Sable"). The person I dealt with was the cart's host, and the cart knows who that was. */
export function nameCartHosts(out: DawnReport) {
  if (!out.stalls?.bought || !out.ring) return;
  for (const b of out.stalls.bought) {
    const cart = out.ring.carts.find((c) => c.rang && c.kind !== "sell" && c.good === b.good && c.took > 0 && c.host?.name && (c.price == null || c.price === b.price));
    if (cart && cart.host!.name !== b.who) { b.who = cart.host!.name; b.portrait = cart.host!.portrait ?? null; b.via = "ring"; }
  }
}

const houseFrom = (h: any, extra: Partial<DawnHouse> = {}): DawnHouse | null => {
  const face = h?.house && typeof h.house === "object" ? h.house : h;
  if (!face || typeof face !== "object" || !face.name) return null;
  return {
    name: String(face.name), short: str(face.short), color: str(face.color), key: str(face.key),
    pos: optNum(h.pos), score: optNum(h.score), dayScore: optNum(h.day_score), you: !!h.you, behind: optNum(h.behind), of: optNum(h.of), ...extra,
  };
};

/** dawn.tournament (services/tournament.dawn_block) -> DawnWars. */
export function warsFrom(t: any): DawnWars {
  const obj = t.objective && typeof t.objective === "object" ? t.objective : null;
  const me = t.me && typeof t.me === "object" ? t.me : null;
  const nx = t.next && typeof t.next === "object" ? t.next : null;
  return {
    opening: !!t.opening, final: !!t.final, index: num(t.index), of: num(t.of, 4),
    objective: obj ? { title: String(obj.title ?? "Today's objective"), blurb: str(obj.blurb), unit: str(obj.unit), where: str(obj.where),
                       met: typeof obj.met === "boolean" ? obj.met : undefined, bonus: optNum(obj.bonus) } : null,
    house: houseFrom(t.house),
    leader: houseFrom(t.leader),
    race: arr(t.race).map((r) => houseFrom(r)).filter(Boolean) as DawnHouse[],
    me: me ? { points: num(me.points), sources: arr(me.sources).map((s: any) => ({ label: String(s?.label ?? s?.key ?? ""), units: num(s?.units), points: num(s?.points) })).filter((s) => s.units > 0) } : null,
    next: nx ? { title: String(nx.title ?? ""), blurb: str(nx.blurb), where: str(nx.where) } : null,
    champion: houseFrom(t.champion),
    champions: arr(t.champions).map((h) => houseFrom(h)).filter(Boolean) as DawnHouse[],
    won: !!t.won,
    title: str(t.title),
    honours: arr(t.honours).map((h: any) => ({
      label: String(h?.label ?? ""), title: str(h?.title), merchant: str(h?.merchant ?? h?.name), portrait: str(h?.portrait) ?? null,
      value: optNum(h?.value), unit: str(h?.unit), you: !!h?.you,
    })).filter((h) => h.label),
  };
}

/** dawn.project (services/project.dawn_block) -> DawnProject. */
export function projectFrom(p: any): DawnProject {
  const day = p.day && typeof p.day === "object" ? p.day : {};
  const news = str(p.news);
  return {
    name: String(p.name), news: news === "announced" || news === "funded" || news === "failed" || news === "lit" ? news : null,
    target: num(p.target), raised: num(p.raised), pct: Math.max(0, Math.min(100, num(p.pct))), daysLeft: optNum(p.days_left),
    day: { coins: num(day.coins), givers: num(day.givers), mine: num(day.mine) },
    given: num(p.given), refund: num(p.refund), lit: !!p.lit, effortBonus: optNum(p.effort_bonus) || undefined,
    effects: arr(p.effects).map((e: any) => (typeof e === "string" ? e : str(e?.text))).filter(Boolean) as string[],
    patron: !!p.patron, founder: !!p.founder,
  };
}

/** One cart, from dawn.ring.carts (summary rows) or from GET /ring (`recent` cart views and `around` rows). */
export function cartFrom(c: any): DawnCart | null {
  if (!c || typeof c !== "object") return null;
  const good = str(c.good_id ?? c.good);
  if (!good) return null;
  const host = c.host && typeof c.host === "object" ? c.host : typeof c.host === "string" ? { name: c.host } : null;
  const who = c.who && typeof c.who === "object" ? c.who : null;
  const rev = c.reveal && typeof c.reveal === "object" ? c.reveal : null;
  const takers = arr(c.takers).map((t: any) => ({
    name: String(t?.who?.name ?? t?.name ?? "someone"), qty: num(t?.qty, 1), price: num(t?.price), mine: !!t?.mine,
    portrait: str(t?.who?.portrait ?? t?.portrait) ?? null,
  }));
  const mine = c.mine && typeof c.mine === "object" ? c.mine : null;
  const rang = typeof c.rang === "boolean" ? c.rang : !who;
  const took = mine ? num(mine.qty) : optNum(c.mine_qty) ?? optNum(c.took) ?? 0;
  const coins = mine ? num(mine.coins) : optNum(c.mine_coins);
  return {
    id: str(c.id ?? c.cart), kind: String(c.kind ?? "buy"), good, goodName: str(c.good_name),
    host: host?.name ? { name: String(host.name), portrait: str(host.portrait) ?? null } : null,
    rang, ringer: who?.name ? { name: String(who.name), portrait: str(who.portrait) ?? null } : null,
    units: optNum(c.units), took, coins,
    price: optNum(c.price) ?? (took > 0 && coins ? Math.round(coins / took) : null),
    stars: num(c.stars ?? rev?.stars), verdict: str(c.verdict ?? rev?.verdict) ?? null, takers,
  };
}

/** Yesterday's carts out of GET /ring (my reveals in `recent`, classmates' in `around`), for a dawn whose server does
    not send its own `ring` block yet. Mine first; no more than four. */
export function ringCartsFrom(view: any, day: number | undefined): DawnCart[] {
  if (!view || typeof view !== "object" || day == null) return [];
  const mine = arr(view.recent).filter((c: any) => c?.day === day && c?.status !== "open").map((c: any) => cartFrom({ ...c, rang: true }));
  const theirs = arr(view.around).filter((c: any) => c?.day === day).map((c: any) => cartFrom({ ...c, rang: false }));
  return ([...mine, ...theirs].filter(Boolean) as DawnCart[]).slice(0, 4);
}

/** How much a card is worth the player's tap, for pruning a crowded report. */
function cardWeight(r: DawnReport, card: string): number {
  switch (card) {
    // A night with no shelf sales still has the rent (a fixed cost the stage wants seen every morning) and the rush banked.
    case "till": return r.till && r.till.sales.length ? 9 : r.till && (r.till.rent?.due || r.till.rush) ? 7.5 : 3;
    case "stalls": return r.stalls && r.stalls.sold.length ? 8 : 3;
    case "standing": return 10;
    // Yesterday's call is the day's learning payoff: your own result all but always makes the cut.
    case "forecast": return r.forecast?.correct != null || r.forecast?.yours ? 9.5 : 6.5;
    case "movers": return r.movers?.items.some((m) => m.holding) ? 6 : 4;
    case "works": return r.works?.items.some((w) => w.idle || !w.made) ? 7 : 4;
    case "headline": return r.headline?.art ? 5 : 3;
    // The finale is the story of week seven: the race, and above all the final tally, always make the cut.
    case "wars": return r.wars?.final ? 12 : 9.8;
    case "project": return r.project?.news || r.project?.day.mine || r.project?.refund ? 8.5 : 5;
    case "ring": return r.ring?.carts.some((c) => c.rang || c.takers.some((t) => t.mine)) ? 7 : 4;
    default: return 5;
  }
}

/** The cards a report will show, in order. Never more than seven: the open
    (one tap on the shutters, which is also what lets the sound play) and the
    closing "start here" always stay, the rest compete on how much there is to
    say. `short` (demo visitors) is the money, the standing, yesterday's call
    and where to begin. */
export function dawnCards(r: DawnReport, opts: { short?: boolean; room?: number } = {}): string[] {
  if (opts.short) {
    const money = r.till && r.till.sales.length ? "till" : r.stalls && r.stalls.sold.length ? "stalls" : r.till ? "till" : r.stalls ? "stalls" : r.movers ? "movers" : null;
    return ["open", r.wars ? "wars" : null, money, r.standing ? "standing" : null, r.forecast ? "forecast" : null, "first"].filter(Boolean) as string[];
  }
  const middle: string[] = [];
  if (r.wars) middle.push("wars");
  if (r.till) middle.push("till");
  if (r.works) middle.push("works");
  if (r.stalls) middle.push("stalls");
  if (r.ring) middle.push("ring");
  if (r.movers) middle.push("movers");
  if (r.standing) middle.push("standing");
  if (r.project) middle.push("project");
  if (r.headline) middle.push("headline");
  if (r.forecast) middle.push("forecast");
  const room = opts.room ?? 3; // five cards in all: the open, three that earn their tap, and where to start
  // Crowded morning: thin cards ride along on the till card instead of taking a tap of their own.
  const merged = middle.length > room ? thinCards(r) : [];
  const rest = middle.filter((c) => !merged.includes(c));
  const keep = rest.length <= room ? rest
    : [...rest].sort((x, y) => cardWeight(r, y) - cardWeight(r, x)).slice(0, room);
  return ["open", ...rest.filter((c) => keep.includes(c)), "first"];
}

/** How many cards a morning would need if every section had its own: past four, the morning is one page instead
    (the card-by-card ceremony is for quiet mornings, never ten taps before play). */
export function dawnSections(r: DawnReport): number {
  return [r.wars, r.till, r.works, r.stalls, r.ring, r.movers, r.standing, r.project, r.headline, r.forecast].filter(Boolean).length - thinCards(r).length;
}

/** Cards with so little in them that a line on the till card says it all. */
function thinCards(r: DawnReport): string[] {
  const out: string[] = [];
  if (r.till && r.works && r.works.items.length <= 2) out.push("works");
  if (r.till && r.stalls && r.stalls.sold.length <= 1 && !(r.stalls.returned ?? []).length) out.push("stalls");
  return out;
}

/** The one-line summaries of the thin cards that were folded into the till card (see `dawnCards`). */
export function mergedLines(r: DawnReport, cards: string[]): string[] {
  if (!cards.includes("till")) return [];
  const lines: string[] = [];
  if (r.works && !cards.includes("works") && thinCards(r).includes("works")) {
    const made = r.works.items.reduce((n, w) => n + (w.made ?? 0), 0);
    const idle = r.works.items.filter((w) => w.idle || !w.made).length;
    const what = r.works.items.filter((w) => w.made && w.good).map((w) => `${w.made} ${w.good}`);
    lines.push(made > 0 ? `Your works made ${what.length && what.length <= 3 ? what.join(" and ") : `${made} goods`} overnight${idle ? `, and ${idle} sat idle` : ""}.` : "Your works stood still.");
  }
  if (r.stalls && !cards.includes("stalls") && thinCards(r).includes("stalls")) {
    lines.push(r.stalls.sold.length ? `Your market stall sold ${r.stalls.earned.toLocaleString()} coppers' worth.` : "Nothing sold at your market stall.");
  }
  return lines;
}

export interface FirstMove { place: PlaceId; label: string; why: string;
  /** what the big button says, when "Go to <place>" would undersell it */
  cta?: string;
  /** the room or lane inside the place */
  params?: Record<string, string> }

/** A class fund that closes within a day and is still short: how much is missing, and when the box shuts. */
export function fundLastCall(r: DawnReport): { short: number; when: string } | null {
  const p = r.project, now = r.projectNow;
  if (!p || p.lit || p.news === "funded" || p.news === "failed" || p.news === "lit" || p.daysLeft == null || p.daysLeft > 1) return null;
  if (now && (now.state === "funded" || now.state === "lit" || now.state === "failed")) return null;
  const short = Math.max(0, p.target - Math.max(p.raised, now?.raised ?? 0));
  // The dawn counts the morning's own day: 1 left is today, so the fund closes tonight (the server's teaser agrees).
  return short > 0 ? { short, when: "tonight" } : null;
}

/** The Market Wars morning: which day of the Wars TODAY is (the dawn's block recaps the day that closed). */
export function warsToday(w: DawnWars | undefined | null): { index: number; of: number; last: boolean } | null {
  if (!w || w.final) return null;
  const index = w.opening ? Math.max(1, w.index) : w.index + 1;
  const of = w.of || 4;
  if (index > of) return null;
  return { index, of, last: index === of };
}

/** The one thing worth doing first today, and where it is. */
export function firstMove(r: DawnReport, state: GameState | null): FirstMove {
  // The Market Wars: today's house objective is the day's rallying cry, and it outranks a full effort bar
  // (the last day of the Wars used to open on "Go to Workshop").
  const today = r.wars && !r.wars.final ? (r.wars.opening ? r.wars.objective : r.wars.next) : null;
  if (today?.title) {
    const place = warsPlace(today.where);
    const last = warsToday(r.wars)?.last;
    const verb: Partial<Record<PlaceId, string>> = { shop: "Open your shop", docks: "To the Docks", roost: "To Pip's Roost", market: "To the Market", guild: "To the Guild Hall", ring: "To the Auction Ring", tavern: "To the Tavern", workshop: "To the Workshop", caravan: "To the Caravan" };
    // The objective's own name is the rallying cry ("Ring the Bells"); a long one falls back to where it sends you.
    return { place, label: today.title, cta: today.title.length <= 20 ? today.title : verb[place],
             why: `${last ? "The final day. The bell rings tonight. " : ""}${today.blurb || "Today's house objective. Reach it together and the house earns a bonus."}` };
  }
  // A class fund about to close short is the one thing today that cannot wait for tomorrow.
  const fund = fundLastCall(r);
  if (fund) {
    const name = (r.project!.name || "The fund").replace(/^The\s+/i, "").toLowerCase();
    return { place: "guild", params: { room: "lighthouse" }, label: `The ${name} fund closes ${fund.when}`, cta: `To the ${name} fund`,
             why: `It is ${fund.short.toLocaleString()} coppers short. If the class does not fill it, every copper goes home and the ${name} stays dark.` };
  }
  const effort = r.effort?.now ?? state?.player.effort ?? 0;
  const cap = r.effort?.cap ?? state?.effort_cap ?? 40;
  const spare = r.effort?.gained ?? 0;
  if (effort + spare > cap - 5 && effort >= cap * 0.7) {
    return { place: "workshop", label: "Spend your effort", why: `You wake with ${effort} effort, and it spills over at the next dawn if you sit on it.` };
  }
  const e = (r.errands ?? []).find((x) => !x.done && x.place && resolvePlace(String(x.place)) !== "town");
  if (e) {
    const place = resolvePlace(String(e.place));
    return { place, label: e.title, why: e.detail || "Your first errand of the day, and the easiest renown on offer." };
  }
  if (state?.badges?.shop_empty) return { place: "shop", label: "Stock your shelves", why: "Bare shelves sell nothing overnight." };
  return { place: "market", label: "See what the town is paying", why: "Prices moved while you slept." };
}

