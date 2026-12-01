/* The docks' client. Every read is normalised here so a screen never touches a
   field the server might not have sent. In the Lab (store.offline) the same
   interface is answered by mock.ts. */
import { api, ApiError } from "../../../api";
import { game } from "../../store";
import type { MockOptions } from "./mock";
import type {
  Band, Bite, CastResult, DocksApi, DocksState, FishRow, Harbour, Haul, LogEntry, MealResult, ReleaseResult, SizeClass,
  Steward, StewardView, Trophy, Water, WaterInfo, Who,
} from "./types";

const num = (v: unknown, d = 0): number => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && isFinite(+v) ? +v : d);
const arr = <T = any>(v: unknown): T[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : v == null ? d : String(v));
const BANDS: Band[] = ["teeming", "steady", "thinning", "scarce", "bare"];
const band = (v: unknown): Band => (BANDS.includes(v as Band) ? (v as Band) : "steady");
const water = (v: unknown): Water => (v === "deep" ? "deep" : "shallows");
const sizeOf = (v: unknown): SizeClass => (v === "minnow" || v === "prize" ? v : "keeper");
const biteOf = (v: unknown): Bite => (v === "light" || v === "heavy" ? v : "firm");

export function normFish(f: any, i = 0): FishRow {
  const id = str(f?.species_id, "copper_minnow");
  return {
    index: num(f?.index, i), species: str(f?.species, "A fish"), species_id: id, weight: num(f?.weight),
    size_class: sizeOf(f?.size_class), art: str(f?.art, `fish/${id}`), trophy: f?.trophy ? str(f.trophy) : null,
    released: !!f?.released, new_species: !!f?.new_species,
  };
}

export function normHarbour(h: any): Harbour {
  const share = Math.max(0, Math.min(1, num(h?.share, 0.6)));
  return {
    stock: num(h?.stock), capacity: Math.max(1, num(h?.capacity, 1)), share, band: band(h?.band),
    direction: h?.direction === "rising" || h?.direction === "falling" ? h.direction : "steady",
    since_dawn: num(h?.since_dawn),
    trend: arr(h?.trend).map((p) => ({ day: num(p?.day), share: num(p?.share), low: num(p?.low, num(p?.share)), live: !!p?.live })),
    shadows: Math.max(0, Math.min(12, Math.round(num(h?.shadows, Math.round(share * 14))))), hint: str(h?.hint),
  };
}

const who = (p: any): Who => ({ player_id: p?.player_id ?? null, merchant: str(p?.merchant, "A merchant"), shop_name: str(p?.shop_name, str(p?.merchant, "A shop")), portrait: p?.portrait ?? null });
const steward = (s: any): StewardView => ({
  released: num(s?.released),
  tier: s?.tier ? { name: str(s.tier.name), floor: num(s.tier.floor) } : null,
  next: s?.next ? { name: str(s.next.name), at: num(s.next.at), to_go: num(s.next.to_go) } : null,
});
const haul = (h: any): Haul => ({
  day: num(h?.day), qty: num(h?.qty), weight: num(h?.weight), water: water(h?.water), trophy: h?.trophy ? str(h.trophy) : null,
  released: num(h?.released), species: arr<string>(h?.species).map(String), mine: !!h?.mine, player: who(h?.player),
});

function waterInfo(w: any): WaterInfo {
  return {
    id: water(w?.id), name: str(w?.name), blurb: str(w?.blurb), cost: num(w?.cost, 3), hit_pct: num(w?.hit_pct), expected_fish: num(w?.expected_fish),
    most: num(w?.most, 3), trophy_pct: num(w?.trophy_pct), species: arr<string>(w?.species).map(String),
  };
}

export function normState(r: any): DocksState {
  const m = r?.mine ?? {};
  const q = r?.quota;
  const waters = arr(r?.waters).map(waterInfo);
  return {
    day: num(r?.day), week: num(r?.week), closed: !!r?.closed,
    quota: q ? { per_player_per_day: num(q.per_player_per_day), kept_today: num(q.kept_today), left: num(q.left) } : null,
    harbour: normHarbour(r?.harbour),
    waters,
    effort: { have: num(r?.effort?.have), cost: num(r?.effort?.cost, 3), casts: num(r?.effort?.casts) },
    class_today: {
      casts: num(r?.class_today?.casts), anglers: num(r?.class_today?.anglers), caught: num(r?.class_today?.caught),
      released: num(r?.class_today?.released), kept: num(r?.class_today?.kept),
    },
    hauls: arr(r?.hauls).map(haul), hauls_yesterday: arr(r?.hauls_yesterday).map(haul),
    stewards: arr(r?.stewards).map((s): Steward => ({ released: num(s?.released), tier: steward(s).tier, mine: !!s?.mine, player: who(s?.player) })),
    mine: {
      casts_today: num(m.casts_today), kept_today: num(m.kept_today), caught_today: num(m.caught_today), released_today: num(m.released_today),
      fish_in_pack: num(m.fish_in_pack), lifetime_fish: num(m.lifetime_fish), lifetime_casts: num(m.lifetime_casts), best_weight: num(m.best_weight),
      steward: steward(m.steward),
      trophies: arr(m.trophies).map((t): Trophy => ({ name: str(t?.name), art: str(t?.art), species_id: str(t?.species_id), weight: num(t?.weight), day: num(t?.day), water: water(t?.water), released: !!t?.released })),
      collection: arr(m.collection).map((c): LogEntry => ({
        species_id: str(c?.species_id), name: str(c?.name), art: str(c?.art, `fish/${str(c?.species_id)}`), note: str(c?.note), discovered: !!c?.discovered,
        count: num(c?.count), best_weight: num(c?.best_weight), first_day: c?.first_day == null ? null : num(c.first_day), waters: arr(c?.waters).map(water),
      })),
      species_found: num(m.species_found), species_total: num(m.species_total, 8),
    },
    meal: { effort_per_meal: num(r?.meal?.effort_per_meal, 5), meals_per_day: num(r?.meal?.meals_per_day, 2) },
  };
}

export function normCast(r: any): CastResult {
  const fish = arr(r?.fish).map(normFish);
  const hb = r?.harbour ?? {};
  return {
    catch_id: str(r?.catch_id), water: water(r?.water), qty: num(r?.qty, fish.length), weight: num(r?.weight), fish,
    trophy: r?.trophy ? str(r.trophy) : null, new_species: arr<string>(r?.new_species).map(String),
    bite_ms: Math.max(300, num(r?.bite_ms, 1500)), nibbles: Math.max(0, Math.min(3, num(r?.nibbles))), strike_ms: Math.max(400, num(r?.strike_ms, 750)),
    bite: biteOf(r?.bite), personal_best: !!r?.personal_best, miss_flavor: r?.miss_flavor ? str(r.miss_flavor) : null,
    stock_hint: str(r?.stock_hint), harbour: { share: num(hb.share, 0.6), band: band(hb.band), shadows: num(hb.shadows, 8) },
    effort: num(r?.effort), casts_today: num(r?.casts_today),
  };
}

export function normRelease(r: any): ReleaseResult {
  return {
    released: num(r?.released), indices: arr<number>(r?.indices).map(Number), fish: arr(r?.fish).map(normFish), steward: steward(r?.steward),
    achievement: r?.achievement ? { id: str(r.achievement.id), name: str(r.achievement.name) } : null,
    harbour: normHarbour(r?.harbour), fish_in_pack: num(r?.fish_in_pack),
  };
}

export function errorLine(e: unknown, fallback = "That did not go through. Try again."): string {
  if (e instanceof ApiError) return e.status >= 500 ? "The harbourmaster dropped the ledger. Try again in a moment." : e.message || fallback;
  if (e instanceof TypeError) return "The line to town dropped. Check your connection.";
  const m = (e as any)?.message;
  return typeof m === "string" && m && m.length < 140 ? m : fallback;
}

function live(wid: string): DocksApi {
  const base = `/worlds/${wid}`;
  return {
    state: async () => normState(await api.get(`${base}/docks`)),
    cast: async (w) => normCast(await api.post(`${base}/fishing/cast`, { water: w })),
    release: async (id, indices) => normRelease(await api.post(`${base}/fishing/release`, indices ? { catch_id: id, indices } : { catch_id: id })),
    eat: async () => {
      const r: any = await api.post(`${base}/meal`, { good_id: "fish" });
      return { effort_gained: num(r?.effort_gained, 5), effort: num(r?.effort), meals_left: num(r?.meals_left) } as MealResult;
    },
  };
}

/** True when this server has no /docks (the frozen v1 API): the place falls back to the old screen. */
export async function hasDocks(wid: string): Promise<boolean> {
  const r = await api.maybe("GET", `/worlds/${wid}/docks`);
  return r != null;
}

let cached: { key: string; api: DocksApi } | null = null;
let mockOptions: MockOptions = {};
let lazyMockApi: DocksApi | null = null;

/** The Lab sets what the mock should start as (and resets it). */
export function useMockDocks(opts: MockOptions) { mockOptions = opts; cached = null; lazyMockApi = null; }

function lazyMock(): DocksApi {
  if (lazyMockApi) return lazyMockApi;
  let real: Promise<DocksApi> | null = null;
  const get = () => (real ??= import("./mock").then((m) => m.makeMock(mockOptions)));
  lazyMockApi = {
    state: async () => (await get()).state(),
    cast: async (w) => (await get()).cast(w),
    release: async (id, i) => (await get()).release(id, i),
    eat: async () => (await get()).eat(),
  };
  return lazyMockApi;
}

export function docksApi(): DocksApi {
  const s = game();
  const key = s.offline ? "mock" : `live:${s.wid}`;
  if (!cached || cached.key !== key) cached = { key, api: s.offline ? lazyMock() : live(s.wid ?? "") };
  return cached.api;
}
