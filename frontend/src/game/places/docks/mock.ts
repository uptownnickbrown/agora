/* An in-memory harbour for the Lab: a small port of the server's rules (one
   stock, two waters, species, trophies, let-go fish, the gauge), so the docks
   can be played with no backend. Seeded; `forced` picks the next outcomes. */
import { labWarsRelease } from "./house";
import type {
  Band, CastResult, DocksApi, DocksState, FishRow, Harbour, Haul, LogEntry, ReleaseResult, Trophy, Water, WaterInfo,
} from "./types";

export type MockPreset = "fresh" | "mid" | "late";
export interface MockOptions {
  preset?: MockPreset;
  /** harbour stock as a share of capacity (0..1) */
  share?: number;
  seed?: number;
  /** quick bites for screenshots and tests */
  fast?: boolean;
  quota?: number | null;
  closed?: boolean;
  effort?: number;
  /** outcomes for the next casts, in order: "haul" | "trophy" | "miss" | "single" */
  forced?: ("haul" | "trophy" | "miss" | "single")[];
}

export const SPECIES = [
  { id: "copper_minnow", name: "Copper Minnow", range: [50, 250], odds: { shallows: 30, deep: 0 }, note: "Permanently startled. Small change with fins." },
  { id: "reedgill", name: "Reedgill", range: [200, 450], odds: { shallows: 28, deep: 0 }, note: "Dreamy, and not paying attention to the market." },
  { id: "marketday_perch", name: "Marketday Perch", range: [300, 650], odds: { shallows: 24, deep: 6 }, note: "Striped, bustling, has somewhere to be." },
  { id: "ledger_carp", name: "Ledger Carp", range: [500, 900], odds: { shallows: 12, deep: 10 }, note: "Wears spectacles. Has seen your books and has notes." },
  { id: "saltharbor_bream", name: "Saltharbor Bream", range: [600, 1000], odds: { shallows: 6, deep: 22 }, note: "Weather-beaten scowl. Remembers when the harbour was full." },
  { id: "moonlit_pike", name: "Moonlit Pike", range: [800, 1300], odds: { shallows: 0, deep: 24 }, note: "All teeth and sideways glances. Negotiates at night." },
  { id: "dowager_flounder", name: "Dowager Flounder", range: [700, 1200], odds: { shallows: 0, deep: 20 }, note: "Flat, speckled and gravely unimpressed by your bait." },
  { id: "audit_eel", name: "The Auditing Eel", range: [900, 1500], odds: { shallows: 0, deep: 10 }, note: "Narrow-eyed and slippery. Always finds the discrepancy." },
] as const;

export const TROPHIES: { name: string; art: string }[] = [
  { name: "The Gilded Leviathan", art: "moonlit_pike" },
  { name: "Old Whiskerjaw", art: "saltharbor_bream" },
  { name: "A Remarkably Smug Trout", art: "ledger_carp" },
];

const MISS = [
  "The hook comes back bare. The fish send their regards.",
  "A boot. A remarkably old boot. You throw it back.",
  "Seaweed. Philosophically interesting seaweed.",
  "Something enormous inspects your bait, and declines.",
  "A single indignant bubble surfaces. Nothing else.",
];
const BARE = ["Not so much as a ripple. Where did they all go?", "The line comes up dry. The gulls look away politely.", "You can see the bottom. That is not a good sign."];

function rngOf(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const bandOf = (r: number): Band => (r >= 0.7 ? "teeming" : r >= 0.45 ? "steady" : r >= 0.25 ? "thinning" : r >= 0.1 ? "scarce" : "bare");
const hit = (w: Water, r: number) => (w === "deep" ? Math.min(0.85, 1.05 * r ** 1.3) : Math.min(0.9, 1.25 * r));
const shadows = (stock: number, share: number) => (stock <= 0 ? 0 : Math.max(1, Math.min(12, Math.round(share * 14))));

const sizeOf = (w: number) => (w < 300 ? "minnow" : w < 700 ? "keeper" : "prize") as FishRow["size_class"];

const NAMES = [
  { merchant: "Priya N.", shop_name: "The Painted Awning", portrait: "avatars/a10" },
  { merchant: "Diego R.", shop_name: "Diego's Dry Goods", portrait: "avatars/a03" },
  { merchant: "Amara O.", shop_name: "Amara's", portrait: "avatars/a14" },
  { merchant: "Jonas K.", shop_name: "Knot & Net", portrait: "avatars/a05" },
];

export function makeMock(o: MockOptions): DocksApi {
  const preset = o.preset ?? "mid";
  const cap = 480;
  let stock = Math.round(cap * (o.share ?? (preset === "fresh" ? 0.74 : preset === "mid" ? 0.62 : 0.34)));
  let effort = o.effort ?? 34;
  let day = 24;
  const rnd = rngOf(o.seed ?? 7);
  const forced = [...(o.forced ?? [])];
  const collection = new Map<string, { count: number; best: number; first: number }>();
  const trophies: Trophy[] = [];
  const casts: { id: string; water: Water; fish: FishRow[]; trophy: string | null }[] = [];
  let released = preset === "late" ? 22 : preset === "mid" ? 3 : 0;
  let held = preset === "fresh" ? 0 : 4;
  let mealsLeft = 2;
  const seeded = (id: string, count: number, best: number, first: number) => collection.set(id, { count, best, first });
  if (preset !== "fresh") {
    seeded("copper_minnow", 5, 180, 3); seeded("reedgill", 4, 410, 4); seeded("marketday_perch", 3, 590, 9);
  }
  if (preset === "late") {
    seeded("ledger_carp", 6, 880, 11); seeded("saltharbor_bream", 4, 990, 15); seeded("moonlit_pike", 2, 1210, 20); seeded("dowager_flounder", 1, 1090, 31);
    trophies.push({ name: "A Remarkably Smug Trout", art: "fish/ledger_carp", species_id: "ledger_carp", weight: 1820, day: 17, water: "deep", released: true });
    trophies.push({ name: "Old Whiskerjaw", art: "fish/saltharbor_bream", species_id: "saltharbor_bream", weight: 2310, day: 26, water: "deep", released: false });
  }
  const log: Harbour["trend"] = Array.from({ length: 7 }, (_, i) => {
    const base = (o.share ?? (preset === "late" ? 0.34 : 0.62)) + (6 - i) * (preset === "late" ? 0.035 : 0.004);
    return { day: day - 7 + i, share: Math.min(1, base + 0.01), low: Math.min(1, base - 0.012) };
  });

  const harbour = (): Harbour => {
    const share = stock / cap;
    const ref = log[Math.max(0, log.length - 3)].share;
    return {
      stock, capacity: cap, share, band: bandOf(share), direction: share - ref > 0.03 ? "rising" : share - ref < -0.03 ? "falling" : "steady",
      since_dawn: stock - Math.round(cap * log[log.length - 1].share),
      trend: [...log, { day, share, low: share, live: true }], shadows: shadows(stock, share),
      hint: share > 0.7 ? "The water boils with fish." : share > 0.4 ? "A decent day on the water." : share > 0.15 ? "The casts come back light. Something is wrong out there." : "The water is quiet. Too quiet.",
    };
  };

  const waters = (): WaterInfo[] => {
    const r = stock / cap;
    return (["shallows", "deep"] as Water[]).map((w) => {
      const h = hit(w, r);
      const scale = Math.min(1, r * 1.4);
      const extra = w === "deep" ? 1.6 * scale : 0.7 * r;
      return {
        id: w, name: w === "deep" ? "The Deep" : "The Shallows",
        blurb: w === "deep" ? "Past the buoys. Long waits, big hauls, and the odd legend." : "Calm water by the pier. Small fish, steady luck.",
        cost: 3, hit_pct: Math.round(h * 100), expected_fish: Math.round(h * (1 + extra) * 100) / 100, most: w === "deep" ? 4 : 3,
        trophy_pct: Math.round(h * (w === "deep" ? 15 : 5.5) * 10) / 10, species: SPECIES.filter((s) => s.odds[w] > 0).map((s) => s.id),
      };
    });
  };

  const pickSpecies = (w: Water) => {
    const pool = SPECIES.filter((s) => s.odds[w] > 0);
    let p = rnd() * pool.reduce((n, s) => n + s.odds[w], 0);
    for (const s of pool) { p -= s.odds[w]; if (p <= 0) return s; }
    return pool[pool.length - 1];
  };
  const mkFish = (sp: (typeof SPECIES)[number], weight: number, trophy: string | null = null): FishRow => ({
    index: 0, species: sp.name, species_id: sp.id, weight, size_class: sizeOf(weight), art: `fish/${sp.id}`, trophy, released: false, new_species: false,
  });

  const classToday = () => ({ casts: 13 + casts.length, anglers: 4, caught: 23 + casts.reduce((n, c) => n + c.fish.length, 0), released: 1, kept: 22 });

  const hauls = (): Haul[] => {
    const mine = casts.filter((c) => c.fish.length).map((c): Haul => ({
      day, qty: c.fish.length, weight: c.fish.reduce((n, f) => n + f.weight, 0), water: c.water, trophy: c.trophy, released: c.fish.filter((f) => f.released).length,
      species: c.fish.map((f) => f.species_id), mine: true, player: { player_id: "me", merchant: "Maya O.", shop_name: "The Woolly Ledger", portrait: "avatars/a07" },
    }));
    const others: Haul[] = [
      { day, qty: 3, weight: 3260, water: "deep", trophy: null, released: 0, species: ["dowager_flounder", "audit_eel", "ledger_carp"], mine: false, player: { player_id: "a", ...NAMES[0] } },
      { day, qty: 3, weight: 1180, water: "shallows", trophy: null, released: 1, species: ["reedgill", "copper_minnow", "reedgill"], mine: false, player: { player_id: "b", ...NAMES[1] } },
      { day, qty: 2, weight: 940, water: "shallows", trophy: null, released: 0, species: ["marketday_perch", "ledger_carp"], mine: false, player: { player_id: "c", ...NAMES[2] } },
    ];
    return [...mine, ...others].sort((a, b) => b.qty - a.qty || b.weight - a.weight).slice(0, 5);
  };

  const stewardView = () => {
    const tiers: [number, string][] = [[1, "Tide Watcher"], [5, "Pier Friend"], [15, "Harbour Warden"], [40, "Keeper of the Deep"]];
    const t = [...tiers].reverse().find(([f]) => released >= f);
    const nx = tiers.find(([f]) => released < f);
    return { released, tier: t ? { name: t[1], floor: t[0] } : null, next: nx ? { name: nx[1], at: nx[0], to_go: nx[0] - released } : null };
  };

  const state = (): DocksState => {
    const today = casts;
    const kept = today.reduce((n, c) => n + c.fish.filter((f) => !f.released).length, 0);
    const col: LogEntry[] = SPECIES.map((s) => {
      const e = collection.get(s.id);
      return { species_id: s.id, name: s.name, art: `fish/${s.id}`, note: s.note, discovered: !!e, count: e?.count ?? 0, best_weight: e?.best ?? 0, first_day: e?.first ?? null, waters: (["shallows", "deep"] as Water[]).filter((w) => s.odds[w] > 0) };
    });
    return {
      day, week: 4, closed: !!o.closed,
      quota: o.quota != null ? { per_player_per_day: o.quota, kept_today: kept, left: Math.max(0, o.quota - kept) } : null,
      harbour: harbour(), waters: waters(), effort: { have: effort, cost: 3, casts: Math.floor(effort / 3) },
      class_today: classToday(), hauls: hauls(), hauls_yesterday: hauls().slice(0, 2).map((h) => ({ ...h, day: day - 1, mine: false })),
      stewards: [
        { released: Math.max(released, 1) + 6, tier: { name: "Pier Friend", floor: 5 }, mine: false, player: { player_id: "a", ...NAMES[2] } },
        { released, tier: stewardView().tier, mine: true, player: { player_id: "me", merchant: "Maya O.", shop_name: "The Woolly Ledger", portrait: "avatars/a07" } },
      ].filter((s) => s.released > 0),
      mine: {
        casts_today: today.length, kept_today: kept, caught_today: today.reduce((n, c) => n + c.fish.length, 0), released_today: today.reduce((n, c) => n + c.fish.filter((f) => f.released).length, 0),
        fish_in_pack: held, lifetime_fish: [...collection.values()].reduce((n, c) => n + c.count, 0), lifetime_casts: 30 + today.length,
        best_weight: Math.max(0, ...[...collection.values()].map((c) => c.best)), steward: stewardView(), trophies: [...trophies], collection: col,
        species_found: col.filter((c) => c.discovered).length, species_total: col.length,
      },
      meal: { effort_per_meal: 5, meals_per_day: 2 },
    };
  };

  return {
    state: async () => structuredClone(state()),
    cast: async (water) => {
      if (o.closed) throw Object.assign(new Error("the fishery is closed by royal order"), { status: 400 });
      if (o.quota != null && state().quota!.left <= 0) throw Object.assign(new Error(`royal quota reached (${o.quota}/day)`), { status: 400 });
      if (effort < 3) throw Object.assign(new Error("not enough effort (have " + effort + ", need 3)"), { status: 400 });
      effort -= 3;
      const r = stock / cap;
      const f = forced.shift();
      let qty = 0;
      if (f === "miss") qty = 0;
      else if (f === "haul") qty = water === "deep" ? 3 : 2;
      else if (f === "single" || f === "trophy") qty = 1;
      else if (rnd() < hit(water, r)) {
        const scale = Math.min(1, r * 1.4);
        qty = water === "deep" ? 1 + (rnd() < 0.75 * scale ? 1 : 0) + (rnd() < 0.55 * scale ? 1 : 0) + (rnd() < 0.3 * scale ? 1 : 0)
          : 1 + (rnd() < r * 0.5 ? 1 : 0) + (rnd() < r * 0.2 ? 1 : 0);
      }
      qty = Math.min(qty, stock);
      const fish: FishRow[] = [];
      for (let i = 0; i < qty; i++) {
        const sp = pickSpecies(water);
        fish.push(mkFish(sp, Math.round((sp.range[0] + rnd() * (sp.range[1] - sp.range[0])) / 10) * 10));
      }
      let trophy: string | null = null;
      if (qty && (f === "trophy" || (rnd() * 10000 >= (water === "deep" ? 8500 : 9450) && !f))) {
        const t = f === "trophy" ? TROPHIES[water === "deep" ? 0 : 2] : TROPHIES[water === "deep" ? Math.floor(rnd() * 3) : 2];
        trophy = t.name;
        const big = fish.reduce((bi, x, i) => (x.weight > fish[bi].weight ? i : bi), 0);
        fish[big] = mkFish(SPECIES.find((s) => s.id === t.art)!, 1500 + Math.round(rnd() * 1300 / 10) * 10, trophy);
      }
      fish.forEach((x, i) => { x.index = i; });
      const seen = new Set([...collection.keys()]);
      const fresh: string[] = [];
      for (const x of fish) {
        x.new_species = !seen.has(x.species_id) && !fresh.includes(x.species_id);
        if (x.new_species) fresh.push(x.species_id);
      }
      const weight = fish.reduce((n, x) => n + x.weight, 0);
      const best = Math.max(0, ...[...collection.values()].map((c) => c.best));
      for (const x of fish) {
        const e = collection.get(x.species_id) ?? { count: 0, best: 0, first: day };
        collection.set(x.species_id, { count: e.count + 1, best: Math.max(e.best, x.weight), first: e.first });
        if (x.trophy) trophies.push({ name: x.trophy, art: x.art, species_id: x.species_id, weight: x.weight, day, water, released: false });
      }
      stock -= qty; held += qty;
      const id = `mock-${casts.length + 1}`;
      casts.push({ id, water, fish, trophy });
      const share = stock / cap;
      const fast = o.fast ? 0.3 : 1;
      return {
        catch_id: id, water, qty, weight, fish: structuredClone(fish), trophy, new_species: fresh,
        bite_ms: Math.round((water === "deep" ? 1400 + rnd() * 1200 : 900 + rnd() * 1100) * fast), nibbles: Math.floor(rnd() * 3), strike_ms: Math.round(650 + rnd() * 250),
        bite: qty === 0 ? "light" : trophy || qty >= 3 ? "heavy" : "firm", personal_best: !!qty && weight > best && best > 0,
        miss_flavor: qty ? null : share < 0.1 ? BARE[Math.floor(rnd() * BARE.length)] : MISS[Math.floor(rnd() * MISS.length)],
        stock_hint: harbour().hint, harbour: { share, band: bandOf(share), shadows: shadows(stock, share) }, effort, casts_today: casts.length,
      } satisfies CastResult;
    },
    release: async (catchId, indices) => {
      const c = casts.find((x) => x.id === catchId);
      if (!c) throw Object.assign(new Error("that catch could not be found"), { status: 400 });
      const pick = (indices ?? c.fish.map((x) => x.index)).filter((i) => c.fish[i] && !c.fish[i].released);
      if (!pick.length) throw Object.assign(new Error("those fish are already back in the water"), { status: 400 });
      pick.forEach((i) => { c.fish[i].released = true; });
      stock = Math.min(cap, stock + pick.length); held = Math.max(0, held - pick.length); released += pick.length;
      labWarsRelease(pick.length);
      const ach = released >= 10 && released - pick.length < 10 ? { id: "harbour_steward", name: "Friend of the Harbour" } : null;
      return { released: pick.length, indices: pick, fish: structuredClone(c.fish), steward: stewardView(), achievement: ach, harbour: harbour(), fish_in_pack: held } satisfies ReleaseResult;
    },
    eat: async () => {
      if (!held) throw Object.assign(new Error("you have no fish to eat"), { status: 400 });
      if (!mealsLeft) throw Object.assign(new Error("you have eaten twice today; the next sitting is at dawn"), { status: 400 });
      held -= 1; mealsLeft -= 1; effort = Math.min(40, effort + 5);
      return { effort_gained: 5, effort, meals_left: mealsLeft };
    },
  };
}
