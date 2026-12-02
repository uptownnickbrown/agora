/* A stand-in shop server that lives in memory, for the Lab and for working
   offline. It deals a seeded rush, hides budgets until the reveal, settles
   sales and sells the kit, following design/SHOP_SPEC.md closely enough that
   every screen can be played without a backend. The real game never loads
   its numbers: shop/api.ts picks it only when the store is offline. */
import { useGame } from "../../store";
import { PLACEMENTS } from "./kit";
import type {
  ActResponse, Answer, Cheers, Consignment, Customer, Mood, CustomerType, Front, FrontId, FrontTier, HistoryDay, Kit, Opening, Pays, Perk, Perks, Piece, Regular, Rent, Slots,
  Reveal, RevealCustomer, RowShop, RushAction, RushShelf, RushStart, Shelf, ShopApi, Standing, Tell,
} from "./types";
import { HAGGLE_TELLS, PURSE_TELLS, pushPrices, ROOM, TEMPER_TELLS } from "./tells";
import { count, fmt, goodName, snap, stepFor, TYPE_LABEL, unit } from "./words";

export type MockPreset = "fresh" | "mid" | "late" | "tycoon";

const hashOf = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h | 0; };

function rng(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GOING: Record<string, number> = { bread: 150, garments: 262, fish: 46, cloth: 118, flour: 72, wool: 38, tools: 310, herbs: 24, grain: 12 };
const RANK_SLOTS: Record<string, number> = { Peddler: 2, Hawker: 3, Shopkeeper: 4, Trader: 5, Merchant: 6, Magnate: 8 };
const RANK_ORDER = ["Peddler", "Hawker", "Shopkeeper", "Trader", "Merchant", "Magnate"];

type Def = Pick<Piece, "id" | "name" | "asset" | "price" | "earned_by" | "perk" | "blurb"> & { slot: string; where?: Piece["where"]; rank?: string; earn_hint?: string };
const D = (id: string, name: string, slot: string, kind: string, value: number, price: number | null, blurb: string, x: Partial<Def> = {}): Def =>
  ({ id, name, slot, asset: `shopkit/${id}`, price, perk: { kind, value }, blurb, ...x });
/* The price ladder, as services/shopkit.py has it: cheap early pieces, four-figure showpieces late, and a few that are earned, never sold. */
const REGISTRY: Def[] = [
  D("basket", "Wicker Bread Basket", "counter", "stretch_pct", 2, 90, "A heaped basket on the counter makes a firm price sound fair.", { where: "counter" }),
  D("sign_plain", "Painted Sign", "sign", "charm", 2, 120, "Your name over the door. Shoppers trust a shop with a name."),
  D("doormat", "Wheat-Sheaf Doormat", "step", "regulars", 1, 160, "A regular who remembers you pops in every day."),
  D("easel", "Chalkboard Easel", "pavement_left", "walk_ins", 1, 200, "Today's specials in chalk. One more passer-by stops to read."),
  D("stall_terracotta", "Terracotta Market Stall", "stall", "overnight_pct", 5, 220, "A proper canopy in the lane. People ask where your shop is.", { where: "lane" }),
  D("awning_striped", "Striped Awning", "awning", "walk_ins", 2, 280, "Stripes catch the eye from the far end of the street.", { asset: "shopkit/awning_terracotta" }),
  D("window_box", "Geranium Window Box", "sill", "stretch_pct", 3, 300, "Pretty enough that shoppers forgive a few coppers."),
  D("lantern", "Brass Lantern", "doorside", "duration", 10, 360, "Ten more seconds of light, and trade."),
  D("stall_green", "Green Market Stall", "stall", "overnight_pct", 5, 350, "The same stall under a forest canopy.", { where: "lane" }),
  D("awning_green", "Green Awning", "awning", "walk_ins", 2, 400, "Forest stripes. The same pull, a calmer look."),
  D("awning_blue", "Slate Awning", "awning", "walk_ins", 2, 400, "Harbour blue and cream."),
  D("shelf", "Stockroom Shelf", "wall", "overnight_pct", 10, 480, "Three more shelves of goods on show after dark.", { where: "counter" }),
  D("bench", "Customers' Bench", "pavement", "patience", 4, 520, "Somewhere to sit while they make up their minds."),
  D("bunting", "Festival Bunting", "eaves", "streak_start", 2, 640, "Pennants make a crowd feel like a party. Stars come sooner."),
  D("cat", "Biscuit the Shop Cat", "pet", "patience", 3, 720, "Nobody walks out while the cat is being stroked."),
  D("weather_vane", "Pigeon Weather Vane", "roof", "forecast", 1, 850, "Points toward tomorrow's mood in town."),
  D("olive_tree", "Olive Tree", "corner", "tip_pct", 8, 1000, "Cheerful customers leave a little extra."),
  D("display_stand", "Pavement Display Stand", "pavement", "overnight_pct", 15, 1150, "Goods on show sell while you sleep."),
  D("scales", "Gilded Merchant's Scales", "counter", "charm", 6, 1250, "Honest weights in plain view. Shoppers trust the tag.", { where: "counter", rank: "Hawker" }),
  D("sign_gilt", "Gilt Sign", "sign", "flush", 1, 1400, "Gold leaf draws a big spender every rush.", { rank: "Hawker" }),
  D("awning_gold", "Gilded Awning", "awning", "walk_ins", 3, 1600, "Gold stripes. Three more people wander in.", { rank: "Hawker" }),
  D("cart", "Old Tam's Supplier Cart", "yard", "caravan", 1, 2000, "The caravans park here. One more big buyer every rush.", { rank: "Shopkeeper" }),
  D("stall_gold", "Gilded Market Stall", "stall", "overnight_pct", 12, 2400, "The stall the whole lane notices. They follow it home to your shop.", { where: "lane", rank: "Shopkeeper" }),
  D("fountain_small", "Courtyard Fountain", "yard", "walk_ins", 3, 3000, "Water music and a place to rest. Three more walk-ins.", { asset: "shopkit/fountain", rank: "Shopkeeper" }),
  D("peacock", "Strutting Peacock", "pet", "tip_pct", 15, 4200, "Customers adore it and pay for the privilege.", { rank: "Trader" }),
  D("trophy_shelf", "Trophy Shelf", "wall", "regulars", 2, null, "Three brass cups on the wall. People come back to a shop like that.", { where: "counter", earned_by: "prestige:1", earn_hint: "Earn your first prestige star" }),
  D("hat_wayfarer", "Wayfarer's Hat", "hat", "patience", 2, null, "Earned on the road. Customers wait a little longer for a well-travelled face.", { where: "owner", asset: "cosmetics/hat_wayfarer", earned_by: "traveling_merchant", earn_hint: "Finish a run with the Traveling Merchant" }),
  D("banner_wars", "Market Wars Banner", "banner", "regulars", 1, null, "Your house's colours over the door. The street remembers a winner.", { earned_by: "wars_champion", earn_hint: "Win the Market Wars with your house" }),
  D("rod_gilded", "Gilded Rod", "rod", "tip_pct", 5, null, "A master angler's keepsake. Tips come easier.", { where: "owner", asset: "cosmetics/rod_gilded", earned_by: "master_angler", earn_hint: "Land fifty fish at the Docks" }),
];
const FRONTS: { id: FrontId; price: number; rank: string; rent: number; name: string; perk_text: string; blurb: string }[] = [
  { id: "front_base", price: 0, rank: "Peddler", rent: 10, name: "Humble Front", perk_text: "where everyone starts", blurb: "Plank door, one good window and a lot of promise." },
  { id: "front_fine", price: 1800, rank: "Hawker", rent: 35, name: "Fine Front", perk_text: "+1 dressing slot, +1 walk-in", blurb: "Fresh paint, a proper cornice and room for one more piece." },
  { id: "front_grand", price: 7500, rank: "Shopkeeper", rent: 80, name: "Grand Front", perk_text: "+2 dressing slots, +2 walk-ins", blurb: "Carved stone and brass. The whole street looks up." },
];

const TOUCHY_P: Record<CustomerType, number> = { regular: 0.2, thrifty: 0.55, flush: 0.1, shopper: 0.6, caravan: 0.35 };
const UPSELL_P: Record<CustomerType, number> = { regular: 0.4, thrifty: 0.3, flush: 0.45, shopper: 0.3, caravan: 0 };
const MEMORY_NOTE: Record<string, string> = {
  fair: "You rang them up at the tag.", treat: "They got a bargain and knew it.", pushed: "They paid a little over the tag.", soured: "You asked for more than they had.",
  stormed: "They walked out over a push.", haggled: "You settled after a haggle.", pair: "They took two for a little less.", too_dear: "Your tag was over their purse.",
};
const MEMORY_LINE: Record<Standing, string[]> = {
  fond: ["Back again! You have always been fair with me.", "My favourite shop. You never try anything clever."],
  warm: ["You were fair with me last time, so here I am again.", "Me again. The price was honest, so the walk is worth it."],
  wary: ["I remember last time. You asked for more than the tag.", "Back, against my better judgement. The tag is the price today, yes?"],
  new: [],
};
const COACH: Record<string, string> = {
  welcome: "Your grand opening! I will stand at your elbow for this one. Watch their hands, not just their words.",
  ring: "Easy one to start. Your tag is inside their purse, so ring it up.",
  push: "See that purse? There is room in it. Try asking for a little more than the tag.",
  upsell: "This one might take two if you shave the price. More sold, a little less on each.",
  offer: "Your tag is over their purse, so they are haggling. Meeting halfway is the safe middle.",
  rival: "They have seen it cheaper elsewhere. Match the price to keep the sale, or let them go.",
  walk: "Too dear for this one, and that is fine. You can nudge the tag for the next customer.",
};
const standingWord = (n: number): Standing => (n >= 2 ? "fond" : n === 1 ? "warm" : n < 0 ? "wary" : "new");

const FOLK: { name: string; portrait: string; type: CustomerType; hello: string }[] = [
  { name: "Big Osk", portrait: "folk/docker", type: "regular", hello: "Morning! Something for the docks." },
  { name: "Old Fennick", portrait: "folk/thrifty", type: "thrifty", hello: "Let me see what a copper buys." },
  { name: "Marta", portrait: "folk/farmer", type: "shopper", hello: "I have been up and down the Row." },
  { name: "Mrs. Plumley", portrait: "folk/tourist", type: "flush", hello: "Oh, what a darling little shop!" },
  { name: "Wren", portrait: "folk/apprentice", type: "regular", hello: "Master sent me. Quick as you can." },
  { name: "Master Aldous", portrait: "folk/merchant", type: "flush", hello: "I shall take the good ones." },
  { name: "Little Pim", portrait: "folk/child", type: "thrifty", hello: "I counted my coins twice." },
  { name: "Finch", portrait: "folk/minstrel", type: "regular", hello: "A song for a discount? No? Worth a try." },
  { name: "Mother Brioche", portrait: "folk/baker", type: "shopper", hello: "I know what things cost, dear." },
  { name: "Dusty Col", portrait: "folk/miner", type: "regular", hello: "Long shift. I am starving." },
  { name: "Nan Sorrel", portrait: "folk/herbalist", type: "thrifty", hello: "Be kind to an old woman's purse." },
  { name: "Lord Pettibone", portrait: "folk/nobleman", type: "flush", hello: "I do not haggle. Name it." },
  { name: "Father Quill", portrait: "folk/monk", type: "thrifty", hello: "The abbey counts every copper." },
  { name: "Bess Brine", portrait: "folk/fishwife", type: "shopper", hello: "HOW much does the next shop want?" },
  { name: "Professor Inkwell", portrait: "folk/scholar", type: "regular", hello: "Ah. Yes. I came in for something." },
  { name: "Master Thrum", portrait: "folk/weaver", type: "regular", hello: "Let me feel the quality first." },
  { name: "Auntie Clover", portrait: "folk/beekeeper", type: "shopper", hello: "Now that is fair, honey." },
  { name: "Old Wick", portrait: "folk/lamplighter", type: "regular", hello: "Evening, or is it morning..." },
  { name: "Meera Swift", portrait: "folk/mother", type: "thrifty", hello: "Shh, he is asleep." },
  { name: "Lin Ochre", portrait: "folk/painter", type: "shopper", hello: "Oh, the colour of that!" },
  { name: "Kit Tolley", portrait: "folk/stable_lad", type: "regular", hello: "Morning, missus!" },
  { name: "Ferris Nip", portrait: "folk/ratcatcher", type: "thrifty", hello: "Between you and me..." },
  { name: "Master Tock", portrait: "folk/clockmaker", type: "flush", hello: "Eleven minutes past." },
  { name: "Sir Percival Fopp", portrait: "folk/dandy", type: "flush", hello: "Divine." },
  { name: "Mirela", portrait: "npc/caravan_mirela", type: "caravan", hello: "The caravan leaves at dusk. I buy in bulk." },
  { name: "Old Tam", portrait: "npc/caravan_tam", type: "caravan", hello: "Fill the cart and I am gone." },
];

const CLASS: { id: string; name: string; shop: string; portrait: string; rank: string; front: FrontId; kit: string[]; shelves: [string, number, number][] }[] = [
  { id: "p-diego", name: "Diego Santos", shop: "Santos Fine Loaves", portrait: "avatars/a04", rank: "Trader", front: "front_fine", kit: ["awning_green", "sign_gilt", "cat", "lantern", "window_box"], shelves: [["bread", 140, 9], ["flour", 76, 4]] },
  { id: "p-priya", name: "Priya Raman", shop: "Raman's Herbs & Thread", portrait: "avatars/a03", rank: "Shopkeeper", front: "front_base", kit: ["awning_striped", "window_box", "olive_tree", "bunting"], shelves: [["bread", 155, 6], ["garments", 258, 3], ["herbs", 26, 12]] },
  { id: "p-aisha", name: "Aisha Bello", shop: "Bello & Daughters", portrait: "avatars/a05", rank: "Merchant", front: "front_grand", kit: ["awning_gold", "sign_gilt", "peacock", "fountain_small", "bunting", "weather_vane"], shelves: [["garments", 270, 5], ["cloth", 121, 8], ["tools", 318, 2]] },
  { id: "p-sam", name: "Sam Whitfield", shop: "The Floury Thumb", portrait: "avatars/a02", rank: "Hawker", front: "front_base", kit: ["sign_plain", "doormat"], shelves: [["bread", 165, 4], ["fish", 44, 10]] },
  { id: "p-zoe", name: "Zoe Lindqvist", shop: "Catch of the Day", portrait: "avatars/a06", rank: "Peddler", front: "front_base", kit: [], shelves: [] },
  { id: "p-jonah", name: "Jonah Okoro", shop: "Okoro Ironmongers", portrait: "avatars/a11", rank: "Trader", front: "front_fine", kit: ["awning_blue", "lantern", "display_stand", "cart"], shelves: [["tools", 305, 3], ["fish", 48, 0]] },
];

interface Dealt {
  c: Omit<Customer, "opening" | "i" | "tells">; budget: number; opening?: Opening; outcome?: "bought" | "walked" | "bare"; paid?: number | null; seen?: number;
  /** walks out over a failed push */
  touchy: boolean;
  /** what a second unit is worth to them, as a share of the first */
  second: number;
  upsell: boolean;
  /** honest tells (the grand opening, and the Lab's scripted cast) */
  plain?: boolean;
  script?: "ring" | "push" | "upsell";
  memory?: { visits: number; standing: number; note: string } | null;
  tells?: Tell[]; coach?: string | null; closing?: boolean; lowered?: boolean;
  ask?: number | null; push?: "landed" | "missed" | "walked" | null; ups?: "took" | "declined" | null; soldQty?: number;
}

interface Session {
  id: string; dealt: Dealt[]; at: number; started: number; duration: number; streak: number; best: number; stars: number;
  revenue: number; units: number; walked: number; tips: number; open: boolean; startStock: Record<string, number>; answered?: boolean;
  question?: { correct: number };
  grand: boolean; token: boolean;
  /** the clock is held for a coached customer: when the hold began, and how long holds have lasted in all */
  heldAt?: number; heldMs?: number;
  consign?: (Consignment & { startQty: number }) | null;
}

/** A scripted first customer for the Lab: `cast=deep,tight,touchy,upsell,fond,wary,blank,offer,rival`. */
export type CastRole = "deep" | "plenty" | "some" | "tight" | "touchy" | "upsell" | "fond" | "warm" | "wary" | "blank" | "offer" | "rival" | "pair";

export interface MockOptions {
  preset?: MockPreset; seed?: number; latency?: number; coins?: number;
  /** the nth act and its automatic retry both lose the line, so the retry panel shows */ dropAt?: number;
  /** seconds a rush runs before perks (default 60) */ duration?: number;
  /** stretch every customer's patience (hold a beat for a screenshot) */ patienceX?: number;
  /** the day's rush already used */ shut?: boolean;
  /** the right choice when a canned reveal is on screen */ answerIndex?: number;
  /** multiply the first shelf tag (2 = a tag at double the going price) */ tagX?: number;
  /** bell tokens held (default by preset) */ tokens?: number;
  /** the merchant has never run a rush: the next one is the grand opening */ grand?: boolean;
  /** free rushes already used today (the token door) */ spent?: boolean;
  /** the first customers, scripted */ cast?: CastRole[];
  /** the stamp for today already given */ cheered?: boolean;
  /** stage 5: bare shelves with a token on the rope (a supplier offers a crate) */ bare?: boolean;
  /** with `bare`: the pack still holds goods, so stocking them comes before the crate */ pack?: boolean;
  /** trust round: nearly bare shelves (two goods out for a full street) and a bell token on the rope */ thin?: boolean;
  /** stage 5: the first customers of a grand opening are never answered (a void opening) */ idle?: boolean;
  /** numbers round: a rush already rung today and the shelves run down since, so "Stock like last time" has something to do */ restock?: boolean;
}

export interface MockShop extends ShopApi {
  /** peek and poke for the Lab */
  state: { coins: number; rank: string };
  /** a finished reveal on demand (plays a whole rush with a fixed strategy) */
  cannedReveal(tag?: number): Promise<Reveal>;
}

export function createMockShop(opts: MockOptions = {}): MockShop {
  const preset = opts.preset ?? "mid";
  const rand = rng(opts.seed ?? 20261201);
  const latency = opts.latency ?? 220;
  const wait = <T,>(v: T, ms = latency) => new Promise<T>((r) => setTimeout(() => r(v), ms ? ms * (0.6 + rand() * 0.8) : 0));
  const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

  const me = { name: "Maya Okafor", shop_name: "The Woolly Ledger", portrait: "avatars/a07" };
  const ownedBy: Record<MockPreset, string[]> = {
    fresh: [],
    mid: ["awning_striped", "sign_plain", "cat", "doormat", "basket"],
    late: ["banner_wars", "basket", "sign_plain", "doormat", "easel", "stall_terracotta", "awning_striped", "window_box", "lantern", "shelf", "bench", "bunting", "cat", "weather_vane", "olive_tree", "scales", "sign_gilt", "awning_gold", "rod_gilded"],
    tycoon: REGISTRY.map((d) => d.id),
  };
  const st = {
    coins: opts.coins ?? (preset === "fresh" ? 120 : preset === "mid" ? 640 : 2480),
    rank: preset === "fresh" ? "Peddler" : preset === "mid" ? "Shopkeeper" : preset === "tycoon" ? "Magnate" : "Merchant",
    front: (preset === "late" || preset === "tycoon" ? "front_grand" : "front_base") as FrontId,
    ownedFronts: new Set<FrontId>(preset === "late" || preset === "tycoon" ? ["front_base", "front_fine", "front_grand"] : ["front_base"]),
    owned: new Set<string>(ownedBy[preset]),
    equipped: [] as string[],
    shelves: [] as { good_id: string; price: number; qty: number; sold_total: number }[],
    pack: {} as Record<string, number>,
    rushesUsed: opts.spent ? 9 : 0,
    tokenRushes: 0,
    tokens: opts.tokens ?? (preset === "fresh" ? 0 : preset === "mid" ? 1 : 2),
    everRushed: !(opts.grand ?? preset === "fresh"),
    openingDay: false,
    lastRush: null as Front["rush"]["last"],
    session: null as Session | null,
    day: preset === "fresh" ? 1 : 23,
    /** the book of regulars: standing by name */
    book: {} as Record<string, { visits: number; standing: number; note: string; good: string; units: number }>,
    cheers: { "p-aisha": { today: 3, week: 11 }, "p-diego": { today: 1, week: 6 }, "p-priya": { today: 0, week: 2 }, me: { today: preset === "fresh" ? 0 : 2, week: preset === "fresh" ? 0 : 5 } } as Record<string, { today: number; week: number }>,
    gave: (opts.cheered ? { to: "p-aisha", stamp: "window" } : null) as { to: string; stamp: string } | null,
    /** stage 5: pieces above Plain, and dressing spots bought with coppers */
    grades: (preset === "tycoon" ? { awning_gold: 2, olive_tree: 1, lantern: 1, peacock: 1 } : preset === "late" ? { awning_gold: 1, lantern: 1 } : {}) as Record<string, number>,
    spots: preset === "tycoon" ? 1 : 0,
  };
  st.equipped = preset === "mid" ? ["awning_striped", "sign_plain", "cat"]
    : preset === "late" ? ["awning_gold", "sign_gilt", "cat", "lantern", "window_box", "bunting", "scales", "banner_wars"]
      : preset === "tycoon" ? ["awning_gold", "bunting", "sign_gilt", "lantern", "window_box", "olive_tree", "weather_vane", "fountain_small", "peacock", "trophy_shelf"] : [];
  if (preset === "fresh") st.pack = { bread: 6, fish: 4 };
  if (preset === "mid") { st.shelves = [{ good_id: "bread", price: 160, qty: 14, sold_total: 61 }, { good_id: "fish", price: 48, qty: 8, sold_total: 22 }]; st.pack = { bread: 5, garments: 3, cloth: 6, fish: 2 }; }
  if (preset === "late" || preset === "tycoon") { st.shelves = [{ good_id: "bread", price: 175, qty: 18, sold_total: 240 }, { good_id: "garments", price: 310, qty: 9, sold_total: 88 }, { good_id: "tools", price: 365, qty: 4, sold_total: 31 }]; st.pack = { bread: 8, garments: 4, tools: 2, cloth: 10, fish: 6 }; }
  if (preset !== "fresh") {
    st.book = {
      "Big Osk": { visits: 5, standing: 2, note: "fair", good: "bread", units: 6 }, "Wren": { visits: 3, standing: 1, note: "pair", good: "bread", units: 5 },
      "Mrs. Plumley": { visits: 2, standing: 1, note: "pushed", good: "bread", units: 3 }, "Old Fennick": { visits: 2, standing: -1, note: "soured", good: "fish", units: 1 },
      "Dusty Col": { visits: 1, standing: 0, note: "haggled", good: "bread", units: 1 },
    };
  }
  /* the Lab's "restock" life: this morning's rush rang with 14 bread and 8 fish out; the shelves have run down since */
  let labLast: Reveal | null = null;
  if (opts.restock) {
    st.shelves = [{ good_id: "bread", price: 160, qty: 3, sold_total: 72 }, { good_id: "fish", price: 48, qty: 0, sold_total: 30 }];
    st.pack = { bread: 5, fish: 2, cloth: 6 };
    st.rushesUsed = 1;
    const curve = (budgets: number[], tag: number, shelf: number) => {
      const sold = budgets.filter((b) => b >= tag).slice(0, shelf).length;
      return { budgets, your_tag: tag, sweet_spot: { price: 0, revenue: 0 }, sweet: null, your_revenue: sold * tag, shelf_qty: shelf };
    };
    const bread = curve([236, 214, 198, 190, 184, 176, 172, 166, 161, 160, 148, 131], 160, 14), fish = curve([71, 66, 58, 52, 50, 48, 41], 48, 8);
    labLast = { revenue: bread.your_revenue + fish.your_revenue, units: 16, walked: 3, stars: 2, best_streak: 5, renown: 9, tips: 12, customers: [], curves: { bread, fish }, question: null, answered: null } as unknown as Reveal;
    st.lastRush = { session_id: "lab-last", revenue: labLast.revenue, units: 16, walked: 3, stars: 2, best_streak: 5, renown: 9, answered: true, grand_opening: false, edge_pct: null };
  }

  if (opts.thin) { st.shelves = st.shelves.map((s, i) => ({ ...s, qty: i === 0 ? 2 : 0 })); st.pack = { ...st.pack, [st.shelves[0]?.good_id ?? "bread"]: 9 }; st.rushesUsed = 9; st.tokens = Math.max(1, st.tokens); }
  if (opts.bare) { const kept = opts.pack ? { ...st.pack, [st.shelves[0]?.good_id ?? "bread"]: 12 } : {}; st.shelves = st.shelves.map((s) => ({ ...s, qty: 0 })); st.pack = kept; st.rushesUsed = 9; st.tokens = Math.max(1, st.tokens); }
  if (opts.tagX) for (const s of st.shelves) s.price = snap(s.price * opts.tagX, stepFor(s.price * opts.tagX));
  // a true first day: no book of regulars, nothing sold, no history
  if (opts.grand) { st.book = {}; for (const s of st.shelves) s.sold_total = 0; }

  const going = (g: string) => GOING[g] ?? 100;

  /* Push what changed into the fixture store so the HUD purse and pack follow. */
  const sync = () => {
    const s = useGame.getState();
    if (!s.state || !s.offline) return;
    useGame.setState({ state: { ...s.state, player: { ...s.state.player, coins: st.coins }, inventory: { ...s.state.inventory, ...st.pack } } });
  };
  const adopt = () => {
    const s = useGame.getState();
    if (s.state && s.offline && opts.coins == null) st.coins = s.state.player.coins;
  };

  /** a piece's perk at a grade: about half as much again at Fine, double at Gilded, always at least one more a grade */
  const perkAt = (id: string, grade: number): Perk | null => {
    const perk = REGISTRY.find((d) => d.id === id)?.perk;
    if (!perk || perk.kind === "forecast" || perk.kind === "streak_start") return perk ?? null;
    const v = perk.value;
    return { kind: perk.kind, value: grade <= 0 ? v : Math.max(v + grade, Math.round(v * (grade === 1 ? 1.5 : 2))) };
  };
  const perkWords = (p: Perk | null): string | null => {
    if (!p) return null;
    const v = p.value;
    return p.kind === "walk_ins" ? `+${v} walk-in${v === 1 ? "" : "s"} every rush` : p.kind === "duration" ? `+${v} seconds, and ${Math.floor(v / 5)} closing-time customer${Math.floor(v / 5) === 1 ? "" : "s"}`
      : p.kind === "tip_pct" ? `happy customers tip ${v}%` : p.kind === "overnight_pct" ? `+${v}% more sales overnight` : p.kind === "patience" ? `customers wait ${v} seconds longer`
        : p.kind === "regulars" ? `+${v} returning regular${v === 1 ? "" : "s"} every rush` : p.kind === "flush" ? `+${v} big spender${v === 1 ? "" : "s"} every rush` : p.kind === "caravan" ? `+${v} caravan trader${v === 1 ? "" : "s"} every rush`
          : p.kind === "charm" || p.kind === "stretch_pct" ? `shoppers stretch ${v}% further` : null;
  };
  const perks = (ids = st.equipped): Perks => {
    const p: Perks = { walk_ins: st.front === "front_grand" ? 2 : st.front === "front_fine" ? 1 : 0, patience: 0, duration: 0, tip_pct: 0, streak_start: 0, overnight_pct: 0, charm: 0 };
    for (const id of ids) {
      const perk = perkAt(id, st.grades[id] ?? 0);
      if (!perk) continue;
      if (perk.kind === "walk_ins" || perk.kind === "flush" || perk.kind === "regulars" || perk.kind === "caravan") p.walk_ins += perk.value;
      else if (perk.kind === "patience") p.patience += perk.value;
      else if (perk.kind === "duration") p.duration += perk.value;
      else if (perk.kind === "tip_pct") p.tip_pct += perk.value;
      else if (perk.kind === "streak_start") p.streak_start = perk.value;
      else if (perk.kind === "overnight_pct") p.overnight_pct += perk.value;
      else if (perk.kind === "charm" || perk.kind === "stretch_pct") p.charm += perk.value;
    }
    p.walk_ins = Math.min(14, p.walk_ins); p.tip_pct = Math.min(31, p.tip_pct); p.duration = Math.min(20, p.duration);
    return p;
  };

  const rivalsFor = (g: string) => CLASS.flatMap((c) => c.shelves.filter((s) => s[0] === g && s[2] > 0)
    .map((s) => ({ name: c.shop, portrait: c.portrait, price: s[1] }))).sort((a, b) => a.price - b.price).slice(0, 3);

  const history = (g: string): HistoryDay[] => {
    const r = rng(g.length * 977 + 31), base = going(g) * 1.12, step = stepFor(base);
    return Array.from({ length: preset === "fresh" || opts.grand ? 0 : 12 }, (_, k) => {
      const price = snap(base * (0.86 + r() * 0.36), step), n = 10 + Math.floor(r() * 4);
      const share = Math.max(0.08, Math.min(1, 1.08 - (price / base - 0.9) * 2.4 + (r() - 0.5) * 0.14));
      const sold = Math.round(n * share);
      return { day: st.day - 12 + k, price, tag: price, sold, walked: n - sold, rush: true };
    });
  };

  /** the two live Market numbers, as prices.quotes names them: the best standing bid and the cheapest stall */
  const quote = (g: string) => ({ market_pays: Math.max(1, Math.round(going(g) * 0.92)), market_asks: Math.max(1, Math.round(going(g) * 1.06)) });
  /** the town's one recommendation, by the server's rules: no sweet spot from a shelf under four, held inside [the Market pays, 1.6 x stalls sell at] */
  /* the numbers round's one tag: a property of (player, good, day), never of how many are on the shelf; the walk-in fallback is never
     under what the stalls sell at */
  const suggestFor = (g: string, _qty?: number) => {
    const q = quote(g);
    const tag = Math.max(q.market_asks, Math.min(Math.round(q.market_asks * 1.6), snap(going(g) * 1.2, stepFor(going(g) * 1.2))));
    const mine = preset !== "fresh" && !opts.grand;
    const line = mine ? `From your last three rushes: ${tag} would have taken the most from the people who wanted ${goodName(g).toLowerCase()}.`
      : `Walk-ins usually pay more than the ${q.market_asks} stalls sell at: about 6 in 10 can pay ${tag}.`;
    return { tag, can_pay_pct: 60, qty: 8, line, basis: line, confidence: (mine ? "steady" : "rough") as "steady" | "rough", source: mine ? "your_crowd" : "walk_ins", day: st.day };
  };
  const shelfView = (s: (typeof st.shelves)[number]): Shelf => {
    const h = history(s.good_id), y = h[h.length - 1];
    return { ...s, going: going(s.good_id), ...quote(s.good_id), rivals: rivalsFor(s.good_id), yesterday: y ? { sold: y.sold, walked: y.walked, price: y.price, tag: y.tag } : null, suggest: suggestFor(s.good_id, s.qty) };
  };

  const SPOT_PRICES = [2000, 5000];
  const slotsNow = (): Slots => {
    const rank = RANK_SLOTS[st.rank] ?? 2, fr = st.front === "front_grand" ? 2 : st.front === "front_fine" ? 1 : 0;
    const open = Math.min(10, rank + fr + st.spots), price = SPOT_PRICES[st.spots];
    return { open, used: st.equipped.length, rank, front: fr, bought: st.spots, max: 10, next_spot: price && open < 10 ? { n: st.spots + 1, price, affordable: st.coins >= price, short: Math.max(0, price - st.coins) } : null };
  };
  const SHARE: Record<FrontId, number> = { front_base: 0, front_fine: 4, front_grand: 8 };
  const rentView = (): Rent => {
    const cur = FRONTS.find((f) => f.id === st.front)!;
    const days = preset === "fresh" ? [] : [{ day: st.day - 3, takings: preset === "mid" ? 1240 : 1810 }, { day: st.day - 2, takings: 0 }, { day: st.day - 1, takings: preset === "mid" ? 1575 : 2329 }];
    const rentOn = (f: (typeof FRONTS)[number], t: number) => f.rent + Math.floor((t * SHARE[f.id]) / 100);
    const last = days[days.length - 1];
    return {
      per_day: cur.rent, starts: "when the shop first has goods on a shelf", fixed: cur.rent, share_pct: SHARE[cur.id],
      text: SHARE[cur.id] ? `${cur.rent} a night, plus ${SHARE[cur.id]}% of the day's takings` : `${cur.rent} a night`,
      last: last ? { day: last.day, coins: rentOn(cur, last.takings), fixed: cur.rent, share: rentOn(cur, last.takings) - cur.rent, takings: last.takings } : null,
      // the server's one running bill: today's till so far at this front's share
      tonight: (() => { const t = st.rushesUsed > 0 && st.lastRush ? st.lastRush.revenue : 0; return { fixed: cur.rent, share_pct: SHARE[cur.id], takings: t, share: rentOn(cur, t) - cur.rent, due: rentOn(cur, t), so_far: true, line: null }; })(),
      compare: FRONTS.map((f) => { const d = days.map((x) => ({ ...x, rent: rentOn(f, x.takings) })); return { front: f.id, name: f.name, fixed: f.rent, share_pct: SHARE[f.id], owned: st.ownedFronts.has(f.id), current: f.id === st.front, days: d, total: d.reduce((n, x) => n + x.rent, 0) }; }),
      can_move: st.ownedFronts.size > 1,
    };
  };
  const consignment = (): Consignment | null => {
    if (st.shelves.some((s) => s.qty > 0) || !canToken()) return null;
    const g = st.shelves[0]?.good_id ?? "bread", wholesale = Math.round(going(g) * 0.62), tag = snap(going(g) * 1.2, stepFor(going(g) * 1.2));
    return { supplier: { name: "Old Tam", portrait: "npc/caravan_tam" }, good_id: g, qty: 12, wholesale, suggest_tag: tag, owed_if_all_sell: 12 * wholesale,
      line: `Old Tam will leave a crate of 12 ${goodName(g).toLowerCase()} at ${wholesale} each. Sell what you can; the rest goes back.` };
  };
  const baseLimit = () => (RANK_ORDER.indexOf(st.rank) >= 3 ? 2 : 1);
  /** free rushes today: the base, or two on the day of the grand opening */
  const freeLimit = () => (!st.everRushed || st.openingDay ? Math.max(2, baseLimit()) : baseLimit());
  const freeLeft = () => Math.max(0, freeLimit() - (st.rushesUsed - st.tokenRushes));
  const canToken = () => st.tokens > 0 && st.tokenRushes < 2;

  const regularsView = (): Regular[] => Object.entries(st.book).sort((a, b) => b[1].standing - a[1].standing || b[1].visits - a[1].visits).map(([name, b]) => ({
    name, portrait: FOLK.find((f) => f.name === name)?.portrait ?? null, visits: b.visits, units: b.units, standing: standingWord(b.standing), last_good: b.good,
    last_day: st.day - 1, note: MEMORY_NOTE[b.note] ?? null,
  }));

  const front = (): Front => {
    const stocked = st.shelves.some((s) => s.qty > 0), left = freeLeft(), tok = canToken();
    const spentOut = left <= 0 && !tok;
    const crate = consignment();
    return {
      owner: { ...me, rank: st.rank, patron: preset === "tycoon" ? { total: 3700, plaques: 2, first_patron: false, best: { tier: "bench", fixture: "The Woolly Ledger Bench" } } : null },
      front: st.front, equipped: [...st.equipped], grades: { ...st.grades }, stage5: true, slots: slotsNow(), perks: perks(),
      shelves: st.shelves.map(shelfView),
      stockable: Object.entries(st.pack).filter(([, n]) => n > 0).map(([good_id, held]) => ({ good_id, held, going: going(good_id), ...quote(good_id), suggest: suggestFor(good_id, held) })),
      rush: {
        consignment: crate,
        available: !spentOut && (stocked || !!crate),
        reason: crate ? null : spentOut ? (st.tokens > 0 ? "You have had your rush for today and rung two bell tokens. The rope rests until tomorrow." : "You have had your rush for today. Tomorrow brings fresh faces, and a bell token from the errands chest rings an extra one.") : !stocked ? "Your shelves are bare. Stock a good and set its tag, then open the shop." : null,
        used_today: st.rushesUsed, limit: freeLimit(), open_session_id: st.session?.open ? st.session.id : null, last: st.lastRush,
        free_left: left, needs_token: (stocked || !!crate) && left <= 0 && tok,
        tokens: { held: st.tokens, cap: 3, per_day: 2, used_today: st.tokenRushes, can_use: tok, waiting: st.tokens > 0 && preset === "mid" && st.rushesUsed === 0 ? ["chest"] : [] },
        grand_opening: !st.everRushed, encore: st.rushesUsed > 0 && left > 0, regulars: regularsView(),
      },
      rent: rentView(),
      history: Object.fromEntries(st.shelves.map((s) => [s.good_id, history(s.good_id)])),
      forecast: st.equipped.includes("weather_vane") ? st.shelves.map((s, k) => ({ good_id: s.good_id, mood: (["up", "flat", "down"] as const)[k % 3] })) : [],
    };
  };

  /* ───────── the rush ───────── */

  const tagOf = (g: string) => st.shelves.find((s) => s.good_id === g)?.price ?? going(g);
  const stockOf = (g: string) => st.shelves.find((s) => s.good_id === g)?.qty ?? 0;
  const rushShelves = (): RushShelf[] => st.shelves.map(({ good_id, price, qty }) => ({ good_id, price, qty }));

  function deal(grand: boolean): Dealt[] {
    const p = perks(), closing = Math.floor(p.duration / 5), n = Math.min(24, 10 + p.walk_ins + closing);
    const goods = st.shelves.filter((s) => s.qty > 0).map((s) => s.good_id);
    const pool = [...FOLK].sort(() => rand() - 0.5);
    const caravanOk = RANK_ORDER.indexOf(st.rank) >= 2 && !grand;
    const picked = pool.filter((f) => f.type !== "caravan" || caravanOk).slice(0, n);
    while (picked.length < n) picked.push(pool[picked.length % pool.length]);
    // an overpriced Lab shop meets the folk who simply walk first (so that state is one click away)
    if (opts.tagX) picked.sort((a, b) => Number(a.type === "shopper" || a.type === "flush") - Number(b.type === "shopper" || b.type === "flush"));
    if (grand) {
      // the tutorial leans on three friendly faces: a local, a deep purse, a local who might take two
      const order = ["regular", "flush", "regular"] as const;
      order.forEach((t, k) => { const j = picked.findIndex((f, idx) => idx >= k && f.type === t); if (j > k) [picked[k], picked[j]] = [picked[j], picked[k]]; });
    }
    const out = picked.map((f): Dealt => {
      const good_id = goods[Math.floor(rand() * goods.length)] ?? "bread";
      // the rush crowd pays a clear premium over the Market (services/rushfolk.py RETAIL_PREMIUM)
      const base = going(good_id) * 1.3, step = stepFor(base);
      const spread = f.type === "thrifty" ? 0.7 + rand() * 0.24 : f.type === "flush" ? 1.08 + rand() * 0.36
        : f.type === "caravan" ? 0.94 + rand() * 0.26 : f.type === "shopper" ? 0.84 + rand() * 0.2 : 0.8 + rand() * 0.42;
      const known = st.book[f.name];
      const memory = known && known.standing !== 0 && f.type !== "caravan" && !grand ? { visits: known.visits, standing: known.standing, note: known.note } : null;
      const budget = snap(base * spread * (1 + p.charm / 100) * (memory ? (memory.standing > 0 ? 1 + 0.04 * memory.standing : 0.95) : 1), step);
      const qty = f.type === "caravan" ? 3 + Math.floor(rand() * 3) : f.type === "flush" && rand() < 0.6 ? 2 : 1;
      return {
        c: { name: f.name, portrait: f.portrait, type: f.type, type_label: TYPE_LABEL[f.type], good_id, qty, patience_s: ((f.type === "flush" ? 8 : 10) + p.patience) * (opts.patienceX ?? 1), tag: 0, returning: !!memory },
        budget, touchy: memory ? memory.standing < 0 : rand() < TOUCHY_P[f.type], second: 0.5 + rand() * 0.45, upsell: qty === 1 && rand() < UPSELL_P[f.type], memory,
      };
    });
    // every five seconds of extra clock brings one more face at closing time
    out.slice(out.length - closing).forEach((d) => { d.closing = true; });
    if (grand) {
      (["ring", "push", "upsell"] as const).forEach((script, k) => {
        const d = out[k]; if (!d) return;
        const tag = tagOf(d.c.good_id), fair = Math.ceil(going(d.c.good_id) * 1.3 * 1.15);
        d.budget = Math.max(d.budget, Math.ceil(Math.min(tag, fair) * [1.1, 1.45, 1.22][k]));
        d.touchy = false; d.plain = true; d.script = script; d.c.qty = 1; d.upsell = script === "upsell";
        if (script === "upsell") d.second = 0.98;
      });
    }
    // the Lab's scripted cast: each role bends one of the first customers
    (opts.cast ?? []).forEach((role, k) => {
      const d = out[k]; if (!d) return;
      const tag = tagOf(d.c.good_id);
      d.plain = true; d.c.qty = 1; d.memory = null; d.c.returning = false; d.upsell = false; d.touchy = false;
      const who = (t: CustomerType) => { const f = FOLK.find((x) => x.type === t && !out.slice(0, k).some((o) => o.c.name === x.name)) ?? FOLK[0]; d.c.name = f.name; d.c.portrait = f.portrait; d.c.type = f.type; d.c.type_label = TYPE_LABEL[f.type]; };
      if (role === "deep") { who("flush"); d.budget = Math.ceil(tag * 1.5); }
      else if (role === "plenty") { who("regular"); d.budget = Math.ceil(tag * 1.24); }
      else if (role === "some") { who("regular"); d.budget = Math.ceil(tag * 1.09); }
      else if (role === "tight") { who("thrifty"); d.budget = Math.ceil(tag * 1.01); }
      else if (role === "touchy") { who("thrifty"); d.budget = Math.ceil(tag * 1.03); d.touchy = true; }
      else if (role === "blank") { who("regular"); d.budget = Math.ceil(tag * 1.2); d.plain = false; (d as any).blank = true; }
      else if (role === "upsell" || role === "pair") { who("regular"); d.budget = Math.ceil(tag * 1.2); d.upsell = true; d.second = role === "pair" ? 0.98 : 0.3; }
      else if (role === "fond" || role === "warm" || role === "wary") {
        const name = role === "fond" ? "Big Osk" : role === "warm" ? "Wren" : "Old Fennick", f = FOLK.find((x) => x.name === name)!;
        d.c.name = f.name; d.c.portrait = f.portrait; d.c.type = f.type; d.c.type_label = TYPE_LABEL[f.type]; d.c.returning = true;
        d.memory = { visits: role === "fond" ? 5 : role === "warm" ? 3 : 2, standing: role === "fond" ? 2 : role === "warm" ? 1 : -1, note: role === "fond" ? "fair" : role === "warm" ? "pair" : "soured" };
        d.budget = Math.ceil(tag * (role === "wary" ? 1.04 : 1.22)); d.touchy = role === "wary";
      } else if (role === "offer") { who("thrifty"); d.budget = Math.floor(tag * 0.93); }
      else if (role === "rival") { who("shopper"); d.budget = Math.floor(tag * 0.99); }
    });
    return out;
  }

  const pickOf = <T,>(list: T[], key: string): T => list[Math.abs(hashOf(key)) % list.length];

  function tellsFor(d: Dealt, o: Opening, T: number, i: number): Tell[] {
    const out: Tell[] = [];
    if (d.memory) {
      const word = standingWord(d.memory.standing), note = MEMORY_NOTE[d.memory.note] ?? "";
      out.push({ id: `regular_${word}`, about: "memory", text: note ? `Visit ${d.memory.visits + 1}. Last time: ${note}` : `Visit ${d.memory.visits + 1}.` });
    }
    const key = `${d.c.name}:${i}`;
    if (o.kind === "buy") {
      const room = (d.budget - T) / Math.max(1, T);
      let k = room < 0.05 ? 0 : room < 0.15 ? 1 : room < 0.35 ? 2 : 3;
      let bucket: keyof typeof PURSE_TELLS = ROOM[k];
      const u = d.plain ? 0 : Math.abs(hashOf(key + "u") % 100) / 100;
      // tells are honest most of the time, one step off now and then, and sometimes there is nothing to read
      if ((d as any).blank || u > 0.9) bucket = "blank";
      else if (u > 0.78) { k = Math.max(0, Math.min(3, k + (hashOf(key + "s") % 2 ? 1 : -1))); bucket = ROOM[k]; }
      if (d.c.name === "Little Pim") bucket = "tight";
      const [id, text] = pickOf(PURSE_TELLS[bucket], key + "p");
      out.push({ id, about: "purse", text });
      if (d.plain || Math.abs(hashOf(key + "t") % 100) < 75) {
        const [tid, ttext] = pickOf(TEMPER_TELLS[d.touchy ? "touchy" : "easy"], key + "m");
        if (!(d as any).blank) out.push({ id: tid, about: "temper", text: ttext });
      }
    } else if (o.kind === "offer" || o.kind === "rival") {
      const low = o.offer ?? T, mid = Math.ceil((T + low) / 2);
      const bucket = T <= d.budget * 1.04 ? "firm" : mid <= d.budget ? "middle" : "floor";
      const [id, text] = pickOf(HAGGLE_TELLS[bucket], key + "h");
      out.push({ id, about: "purse", text });
    }
    return out;
  }

  function opening(d: Dealt, i: number): Opening {
    const g = d.c.good_id, T = tagOf(g), B = d.budget, step = stepFor(T), u = unit(g);
    const qty = Math.min(d.c.qty, stockOf(g));
    const each = qty > 1 ? " each" : "";
    let o: Opening;
    if (qty <= 0) o = { kind: "walk", line: `No ${goodName(g).toLowerCase()} left? Then I am off.` };
    else if (T <= B) {
      const steal = T <= B * 0.75;
      const mem = d.memory ? pickOf(MEMORY_LINE[standingWord(d.memory.standing)], d.c.name) : null;
      o = {
        kind: "buy", mood: steal ? "steal" : null, push: pushPrices(T),
        upsell: d.upsell && qty === 1 && stockOf(g) >= 2 && Math.floor(T * 0.9) < T ? { qty: 2, price: Math.floor(T * 0.9), total: 2 * Math.floor(T * 0.9) } : null,
        line: mem ?? (steal ? `${T}${each}? That is a gift. Yes please.` : qty > 1 ? `${count(g, qty)} at ${T}. Wrap them up.` : pickOf([`${T} for a ${u}. Fair enough.`, `Just the ${goodName(g).toLowerCase()}, thanks. ${T}, is it?`, d.c.type === "thrifty" ? `Hm. ${T}? ...Fine. I counted twice.` : d.c.type === "flush" ? "Money is for spending. Ring me up." : `One ${u}, please.`], d.c.name + i)),
      };
    } else {
      const cheapest = rivalsFor(g)[0];
      if (d.c.type === "shopper" && cheapest && cheapest.price < T && cheapest.price <= B) {
        o = { kind: "rival", rival: cheapest, offer: cheapest.price, halfway: snap((cheapest.price + T) / 2, step), line: `${cheapest.name} has ${goodName(g).toLowerCase()} for ${cheapest.price}, friend. Match it?` };
      } else if (d.c.name === "Lord Pettibone" || T > B * 1.45) o = { kind: "walk", line: `${T}? I think not.` };
      else {
        const offer = Math.max(step, Math.min(snap(B * 0.93, step), T - step));
        o = { kind: "offer", offer, halfway: snap((offer + T) / 2, step), line: `Would you take ${offer}${each}?` };
      }
    }
    d.tells = tellsFor(d, o, T, i);
    const ses = st.session;
    d.coach = ses?.grand ? (d.script ? (o.kind === "buy" ? COACH[d.script === "upsell" && !o.upsell ? "ring" : d.script] : COACH.walk)
      : (o.kind !== "buy" && !ses.dealt.slice(0, i).some((x) => x.opening?.kind === o.kind) ? COACH[o.kind] : null)) : null;
    return o;
  }

  const view = (ses: Session): Customer | null => {
    const d = ses.dealt[ses.at];
    if (!d) return null;
    d.opening = d.opening ?? opening(d, ses.at);
    d.seen = tagOf(d.c.good_id);
    // the grand opening's three coached customers hold the clock while they are on the counter
    const hold = ses.grand && !!d.script;
    if (hold && !ses.heldAt) ses.heldAt = Date.now();
    const bare = stockOf(d.c.good_id) <= 0;
    const canLower = d.opening.kind === "walk" && !bare && !d.lowered;
    if (canLower) d.opening.lower = { suggest: Math.max(1, Math.min(d.seen - stepFor(d.seen), snap(d.budget * 0.98, stepFor(d.budget)))), min: 1 };
    return {
      hold_clock: hold, closing: !!d.closing,
      i: ses.at, ...d.c, tag: d.seen, qty: Math.max(1, d.c.qty), opening: d.opening, tells: d.tells ?? [], coach: d.coach ?? null,
      regular: d.memory ? { visits: d.memory.visits, standing: standingWord(d.memory.standing), note: MEMORY_NOTE[d.memory.note] ?? null } : null,
      actions: d.opening.kind === "buy" ? ["ring", "push", ...(d.opening.upsell ? ["upsell"] : []), "next"] : d.opening.kind === "walk" ? (canLower ? ["lower", "next"] : ["next"]) : [d.opening.kind === "rival" ? "match" : "take", "halfway", "firm", "next"],
    };
  };

  const remaining = (ses: Session) => Math.max(0, ses.duration - (Date.now() - ses.started - (ses.heldMs ?? 0) - (ses.heldAt ? Date.now() - ses.heldAt : 0)) / 1000);

  function close(ses: Session) {
    if (!ses.open) return;
    ses.open = false;
    // a grand opening nobody was served at is void: it uses up nothing
    const nobody = ses.grand && !ses.dealt.some((d) => d.outcome);
    if (nobody) { (ses as any).void = true; return; }
    st.rushesUsed += 1;
    if (ses.token) st.tokenRushes += 1;
    if (ses.grand) { st.everRushed = true; st.openingDay = true; }
    if (ses.consign) {
      // the supplier is paid for what sold, from the till, and takes the rest back
      const shelf = st.shelves.find((s) => s.good_id === ses.consign!.good_id);
      const returned = shelf?.qty ?? 0, sold = ses.consign.startQty - returned, owed = sold * ses.consign.wholesale;
      const took = ses.dealt.filter((d) => d.c.good_id === ses.consign!.good_id && d.outcome === "bought").reduce((n, d) => n + (d.paid ?? 0) * (d.soldQty ?? 0), 0);
      if (shelf) shelf.qty = 0;
      st.coins -= owed;
      (ses as any).settled = { supplier: ses.consign.supplier, good_id: ses.consign.good_id, qty: ses.consign.startQty, sold, returned, wholesale: ses.consign.wholesale, owed, paid: owed, kept: took - owed,
        line: `${sold} sold. ${ses.consign.supplier.name} took ${fmt(owed)} for them and ${returned} went back on the cart. You kept ${fmt(took - owed)}.` };
    }
    // the book remembers how each face was treated
    for (const d of ses.dealt) {
      if (!d.outcome || d.c.type === "caravan") continue;
      const was = st.book[d.c.name];
      let note = "", delta = 0;
      if (d.outcome === "bought") {
        if (d.push === "landed") note = "pushed"; else if (d.push === "missed") { note = "soured"; delta = -1; } else if (d.ups === "took") { note = "pair"; delta = 1; }
        else if (d.opening?.kind !== "buy") note = "haggled"; else { note = "fair"; delta = 1; }
      } else if (d.outcome === "walked") { if (d.push === "walked") { note = "stormed"; delta = -2; } else if (was) { note = "too_dear"; delta = was.standing > 0 ? -1 : 0; } else continue; }
      else continue;
      st.book[d.c.name] = { visits: (was?.visits ?? 0) + 1, standing: Math.max(-2, Math.min(3, (was?.standing ?? 0) + delta)), note, good: d.c.good_id, units: (was?.units ?? 0) + (d.soldQty ?? 0) };
      (d as any).was = was ? standingWord(was.standing) : null;
    }
    st.lastRush = { revenue: ses.revenue, units: ses.units, walked: ses.walked, stars: ses.stars, best_streak: ses.best, renown: 2 + ses.stars * 3, session_id: ses.id, answered: !!ses.answered, grand_opening: ses.grand, edge_pct: marketOf(ses)?.edge_pct ?? null };
  }

  function act(ses: Session, action: RushAction, ask?: number): ActResponse {
    const d = ses.dealt[ses.at], o = d.opening!, g = d.c.good_id, T = d.seen ?? tagOf(g), B = d.budget;
    const shelf = st.shelves.find((s) => s.good_id === g);
    if (ses.heldAt) { ses.heldMs = (ses.heldMs ?? 0) + (Date.now() - ses.heldAt); ses.heldAt = undefined; }
    // a too-dear customer called back at a lower tag: the tag is saved and the same face decides again
    if (action === "lower" && o.kind === "walk" && shelf && shelf.qty > 0 && !d.lowered && ask != null && ask > 0) {
      shelf.price = ask; d.lowered = true; d.opening = undefined;
      return { result: null, streak: ses.streak, stars: ses.stars, shelves: rushShelves(), customer: view(ses), done: false, reason: null, remaining_s: remaining(ses), relowered: true };
    }
    let qty = Math.min(d.c.qty, shelf?.qty ?? 0);
    let price: number | null = null, line = "", mood: Mood = "walk";
    let push: "landed" | "missed" | "walked" | null = null, ups: "took" | "declined" | null = null, asked: number | null = null;
    if (qty <= 0) { d.outcome = "bare"; line = "Empty shelf. A pity."; }
    else if (action === "ring" && o.kind === "buy") { price = T; mood = o.mood === "steal" ? "steal" : "happy"; line = o.mood === "steal" ? "Bless you. I will tell my sister." : pickOf(["Much obliged.", "Lovely. See you tomorrow!", "A pleasure doing business."], d.c.name); }
    else if (action === "push" && o.kind === "buy") {
      asked = ask ?? o.push?.nudge ?? T + 1;
      if (asked <= T || asked > (o.push?.max ?? T * 1.5)) throw fail(`Name a price between ${T + 1} and ${o.push?.max ?? Math.floor(T * 1.5)} coppers.`);
      if (asked <= B && d.c.name !== "Little Pim") { push = "landed"; price = asked; mood = "happy"; line = pickOf([`${asked}? Oh, go on then.`, "A touch more than the tag says. Fine, it is worth it.", d.c.type === "flush" ? `${asked}? Of course. I was not counting.` : `Cheeky. But yes, ${asked}.`], d.c.name + "pl"); }
      else if (d.touchy) { push = "walked"; line = pickOf([`${asked}? When the tag says ${T}? Good day to you.`, "I do not shop where the price climbs while I stand here.", `${asked}?! The cheek. I am leaving, and I am telling the neighbours.`], d.c.name + "pw"); }
      else { push = "missed"; price = T; mood = "grumble"; line = pickOf([`${asked}? The tag says ${T}, and ${T} is what you get.`, `No, no. ${T}, like it says. And I will remember that.`, `The tag says ${T}. I will pay ${T}, and I will sulk about it.`], d.c.name + "pm"); }
    } else if (action === "upsell" && o.kind === "buy" && o.upsell) {
      const each = o.upsell.price;
      if (B * d.second >= 2 * each - T && (shelf?.qty ?? 0) >= 2) { ups = "took"; price = each; qty = 2; mood = "happy"; line = pickOf([`Two at ${each}? You have talked me into it.`, "Go on, I will take the pair."], d.c.name + "ut"); }
      else { ups = "declined"; price = T; mood = "happy"; line = pickOf(["Just the one, thanks. One is plenty.", "Kind of you, but one will do me."], d.c.name + "ud"); }
    }
    else if ((action === "take" && o.kind === "offer") || (action === "match" && o.kind === "rival")) { price = o.offer!; mood = "grumble"; line = "Done. Pleasure doing business."; }
    else if (action === "halfway" && (o.kind === "offer" || o.kind === "rival")) {
      const mid = o.halfway ?? Math.round((o.offer! + T) / 2);
      if (mid <= B) { price = mid; mood = "grumble"; line = `${mid}. We meet in the middle.`; } else line = "Too rich for me. Good day.";
    } else if (action === "firm" && (o.kind === "offer" || o.kind === "rival")) {
      if (T <= B * 1.04) { price = T; mood = "grumble"; line = "You drive a hard bargain. Fine."; } else line = o.kind === "rival" ? "Then I will walk to the other shop." : "Then I will keep my coins.";
    } else line = o.kind === "walk" ? "Good day to you." : "I cannot stand here all day.";

    let coins = 0, tip = 0, star = false;
    const before = ses.streak;
    if (price != null && shelf) {
      const tipPct = perks().tip_pct + ((d.memory?.standing ?? 0) >= 2 ? 5 : 0);
      tip = tipPct && (mood === "happy" || mood === "steal") && !push ? Math.max(1, Math.round((price * qty * tipPct) / 100)) : 0;
      coins = price * qty;
      shelf.qty -= qty; shelf.sold_total += qty;
      st.coins += coins + tip;
      ses.revenue += coins; ses.units += qty; ses.tips += tip;
      if (push === "missed") ses.streak = 0;
      else {
        ses.streak += 1; ses.best = Math.max(ses.best, ses.streak);
        const from = perks().streak_start || 3;
        if (ses.streak >= from && (ses.streak - from) % 2 === 0) { ses.stars += 1; star = true; }
      }
      d.outcome = "bought"; d.paid = price; d.soldQty = qty;
    } else {
      if (!d.outcome) d.outcome = "walked";
      d.paid = null; ses.walked += 1; ses.streak = 0; mood = "walk";
    }
    d.ask = asked; d.push = push; d.ups = ups;
    ses.at += 1;
    const soldOut = st.shelves.every((s) => s.qty <= 0), noMore = ses.at >= ses.dealt.length, bell = remaining(ses) <= 0;
    const done = soldOut || noMore || bell;
    if (done) close(ses);
    sync();
    return {
      result: {
        sold: price != null, qty: price != null ? qty : 0, price: price ?? 0, coins, mood, line, tip, push, asked,
        extra: push === "landed" && price != null ? (price - T) * qty : 0, upsell: ups, streak_broken: (push === "missed" || push === "walked") && before > 0,
      },
      streak: ses.streak, stars: ses.stars, star, shelves: rushShelves(), customer: done ? null : view(ses), done,
      reason: done ? (soldOut ? "sold_out" : noMore ? "no_more" : "bell") : null, remaining_s: remaining(ses),
    };
  }

  /** what the Market's waiting buyers would have paid for the units this rush sold */
  function marketOf(ses: Session): Reveal["market"] {
    let would = 0, took = 0, units = 0;
    for (const d of ses.dealt) {
      if (d.outcome !== "bought" || !d.soldQty) continue;
      would += Math.round(going(d.c.good_id) * 0.97) * d.soldQty; took += (d.paid ?? 0) * d.soldQty; units += d.soldQty;
    }
    return would > 0 ? { would_pay: would, took, units, edge: took - would, edge_pct: Math.round(((took - would) * 100) / would) } : null;
  }

  function reveal(ses: Session): Reveal {
    const seenAll = ses.dealt.filter((d) => d.outcome);
    const customers: RevealCustomer[] = seenAll.map((d) => ({
      name: d.c.name, portrait: d.c.portrait, type: d.c.type, good_id: d.c.good_id, qty: d.c.qty, budget: d.budget, outcome: d.outcome!, paid: d.paid ?? null,
      room: d.outcome === "bought" && d.paid != null ? d.budget - d.paid : null, ask: d.ask ?? null, push: d.push ?? null, upsell: d.ups ?? null,
      returning: !!d.memory, touchy: d.touchy, tells: (d.tells ?? []).map((t) => t.text),
    }));
    const curves: Reveal["curves"] = {};
    for (const g of new Set(customers.map((c) => c.good_id))) {
      const mine = customers.filter((c) => c.good_id === g);
      const budgets = mine.map((c) => c.budget).sort((a, b) => b - a);
      const stock = ses.startStock[g] ?? 99;
      let best = { price: 0, revenue: 0 };
      for (const p of new Set(budgets)) {
        const q = Math.min(stock, mine.filter((c) => c.budget >= p).reduce((n, c) => n + c.qty, 0));
        if (p * q > best.revenue) best = { price: p, revenue: p * q };
      }
      const took = seenAll.filter((d) => d.c.good_id === g && d.outcome === "bought").reduce((n, d) => n + (d.paid ?? 0) * (d.soldQty ?? 0), 0);
      curves[g] = { shelf_qty: ses.startStock[g] ?? null, suggest_next: suggestFor(g, stockOf(g) || stock).tag, budgets, your_tag: tagOf(g), sweet_spot: best, your_revenue: took, beat_single_tag: took > best.revenue && best.revenue > 0, market_unit: Math.round(going(g) * 0.97), going: going(g) };
    }
    const top = Object.entries(curves).sort((a, b) => b[1].budgets.length - a[1].budgets.length)[0];
    let question: Reveal["question"] = null;
    if (top) {
      const [g, c] = top, low = c.your_tag < c.sweet_spot.price, same = c.your_tag === c.sweet_spot.price;
      const walked = customers.filter((x) => x.good_id === g && x.outcome === "walked").length;
      const right = same ? "Hardly any. The tag was already near the best the crowd would bear."
        : low ? `More. Most of them had ${c.sweet_spot.price} to spend, so each sale would have paid better.`
          : `More. A lower tag would have kept ${walked > 1 ? `the ${walked} who walked` : "the one who walked"}, and that adds up.`;
      const wrong = [
        low ? "Less. A higher tag always loses more customers than it gains in coppers." : "Less. A lower tag always gives up more coppers than it wins in customers.",
        "The same. What a shop takes does not depend on the tag.",
        "Nobody can know without running the rush again.",
      ];
      const choices = [right, ...wrong].map((t, i) => ({ t, k: (i * 7 + ses.id.length * 3) % 4 })).sort((a, b) => a.k - b.k).map((x) => x.t);
      ses.question = { correct: choices.indexOf(right) };
      question = {
        id: `q-${ses.id}`, lo_id: "LO-revenue", choices,
        prompt: `Your ${goodName(g).toLowerCase()} tag was ${c.your_tag} and it took ${fmt(c.your_revenue)}. Look at the dots. What would a tag of ${c.sweet_spot.price} have taken?`,
        context: `${c.budgets.length} people wanted ${goodName(g).toLowerCase()}.`,
      };
    }
    const pushed = seenAll.filter((d) => d.push);
    const changed: Regular[] = seenAll.filter((d) => st.book[d.c.name] && (d as any).was !== undefined && (d as any).was !== standingWord(st.book[d.c.name].standing) && !((d as any).was == null && st.book[d.c.name].standing === 0)).map((d) => {
      const b = st.book[d.c.name], was = (d as any).was as Standing | null;
      const order: Record<string, number> = { wary: -1, new: 0, warm: 1, fond: 2 };
      return { name: d.c.name, portrait: d.c.portrait, visits: b.visits, standing: standingWord(b.standing), note: MEMORY_NOTE[b.note] ?? null, last_good: b.good, change: was == null ? "new" : order[standingWord(b.standing)] > order[was] ? "up" : "down" };
    });
    return {
      revenue: ses.revenue, units: ses.units, walked: ses.walked, stars: ses.stars, best_streak: ses.best, renown: 2 + ses.stars * 3, tips: ses.tips, customers, curves, question, answered: (ses as any).pick ?? null,
      pushes: { tried: pushed.length, landed: pushed.filter((d) => d.push === "landed").length, missed: pushed.filter((d) => d.push === "missed").length, walked: pushed.filter((d) => d.push === "walked").length,
                extra: pushed.filter((d) => d.push === "landed").reduce((n, d) => n + ((d.paid ?? 0) - (d.seen ?? 0)) * (d.soldQty ?? 1), 0) },
      upsells: { offered: seenAll.filter((d) => d.opening?.upsell).length, tried: seenAll.filter((d) => d.ups).length, took: seenAll.filter((d) => d.ups === "took").length },
      surplus_left: customers.reduce((n, c) => n + (c.outcome === "bought" && c.paid != null ? Math.max(0, c.budget - c.paid) : 0), 0),
      market: marketOf(ses), regulars: changed, grand_opening: ses.grand, encore: freeLeft() > 0,
      bell_token: (ses as any).bell ?? (preset === "tycoon" && !ses.grand ? { granted: 0, tokens: st.tokens, cap: 3, converted: { kind: "effort", amount: 5, line: "Your rope is full, so the token became 5 effort." } } : null),
      unmet: Math.max(0, ses.dealt.length - seenAll.length),
      consignment: (ses as any).settled ?? null, void: !!(ses as any).void,
    };
  }

  function start(token = false): Session {
    const grand = !st.everRushed;
    const ses: Session = {
      id: `mock-${Math.floor(rand() * 1e9).toString(36)}`, dealt: [], at: 0, started: Date.now(), duration: (opts.duration ?? 60) + perks().duration,
      streak: 0, best: 0, stars: 0, revenue: 0, units: 0, walked: 0, tips: 0, open: true,
      startStock: Object.fromEntries(st.shelves.map((s) => [s.good_id, s.qty])), grand, token,
    };
    st.session = ses;
    ses.dealt = deal(grand);
    if (token) st.tokens -= 1;
    return ses;
  }

  const startView = (ses: Session, resumed = false): RushStart => ({
    session_id: ses.id, duration_s: ses.duration, remaining_s: remaining(ses), customers_total: ses.dealt.length,
    shelves: rushShelves(), perks: perks(), customer: view(ses), streak: ses.streak, stars: ses.stars, revenue: ses.revenue, resumed,
    grand_opening: ses.grand, token_spent: ses.token, coach: ses.grand ? COACH.welcome : null,
    consignment: ses.consign ? { ...ses.consign, tag: tagOf(ses.consign.good_id) } : null, closing_customers: ses.dealt.filter((d) => d.closing).length,
  });

  /* ───────── the kit ───────── */

  const rankAtLeast = (r?: string | null) => !r || RANK_ORDER.indexOf(st.rank) >= RANK_ORDER.indexOf(r);

  const kit = (): Kit => ({
    pieces: REGISTRY.map((d): Piece => {
      const owned = st.owned.has(d.id);
      const locked = owned ? null : d.earned_by ? d.earn_hint ?? "Earned, not bought" : !rankAtLeast(d.rank) ? `Needs rank ${d.rank}` : null;
      const where = d.where ?? "front";
      const grade = owned ? st.grades[d.id] ?? 0 : 0, max = d.earned_by || d.price == null ? 0 : 2, list = d.price ?? 0;
      const cost = (g: number) => (g === 1 ? list * 2 : g === 2 ? list * 5 : list);
      const at = (g: number) => perkAt(d.id, g);
      return {
        ...d, where, onFront: where === "front", rank: d.rank ?? null, earn_hint: d.earn_hint ?? null, owned, equipped: st.equipped.includes(d.id), affordable: d.price != null && d.price <= st.coins, locked,
        grade, grade_name: ["Plain", "Fine", "Gilded"][grade], max_grade: max, base_perk: d.perk ?? null, perk: at(grade), perk_text: perkWords(at(grade)),
        next_grade: owned && grade < max ? { grade: grade + 1, name: ["Plain", "Fine", "Gilded"][grade + 1], price: cost(grade + 1), affordable: st.coins >= cost(grade + 1), short: Math.max(0, cost(grade + 1) - st.coins), perk: at(grade + 1), perk_text: perkWords(at(grade + 1)) } : null,
        grades: max ? [0, 1, 2].map((g) => ({ grade: g, name: ["Plain", "Fine", "Gilded"][g], price: cost(g), perk_text: perkWords(at(g)) })) : [],
      };
    }),
    slots: slotsNow(), front: st.front, perks: perks(), rent: FRONTS.find((f) => f.id === st.front)?.rent ?? 10,
    perk_caps: { walk_ins: 10, flush: 3, regulars: 4, caravan: 3, patience: 10, duration: 20, stretch_pct: 8, tip_pct: 31, overnight_pct: 50, charm: 10 }, perk_now: null,
    kit_value: { spent: REGISTRY.filter((d) => st.owned.has(d.id)).reduce((n, d) => n + (d.price ?? 0) * [1, 3, 8][st.grades[d.id] ?? 0], 0), full_gilded: REGISTRY.reduce((n, d) => n + (d.price ?? 0) * 8, 0) },
    fronts: FRONTS.map((f): FrontTier => ({
      rent_share_pct: SHARE[f.id], rent_text: SHARE[f.id] ? `${f.rent} a night, plus ${SHARE[f.id]}% of the day's takings` : `${f.rent} a night`,
      id: f.id, name: f.name, price: f.price, rank: f.rank, rent: f.rent, perk_text: f.perk_text, blurb: f.blurb,
      owned: st.ownedFronts.has(f.id), locked: st.ownedFronts.has(f.id) || rankAtLeast(f.rank) ? null : `Needs rank ${f.rank}`, current: f.id === st.front,
    })),
  });
  const slotOf = (id: string) => REGISTRY.find((d) => d.id === id)?.slot ?? id;

  let acts = 0;
  adopt();
  /** a whole rush played by rote, so a finished session (and its reveal) exists */
  const playOut = () => {
    const ses = st.session?.open ? st.session : start();
    while (ses.open) {
      view(ses);
      const o = ses.dealt[ses.at].opening!, k = o.kind;
      // a mixed hand: mostly rung up, a nudge now and then, a bold ask once, and the pair when it is offered
      if (k === "buy") { if (o.upsell && ses.at % 2 === 0) act(ses, "upsell"); else if (ses.at % 4 === 1) act(ses, "push", o.push?.nudge); else if (ses.at % 7 === 3) act(ses, "push", o.push?.bold); else act(ses, "ring"); }
      else act(ses, k === "walk" ? "next" : ses.at % 3 === 0 ? "halfway" : ses.at % 3 === 1 ? "firm" : k === "rival" ? "match" : "take");
    }
    return ses;
  };
  if (opts.shut) {
    const ses = playOut(); close(ses); reveal(ses);
    ses.answered = true; (ses as any).pick = { choice: ((ses.question?.correct ?? 0) + 1) % 4, correct: false };
    if (st.lastRush) st.lastRush.answered = true;
    st.rushesUsed = 9; st.tokens = opts.tokens ?? 0;
  }

  const api: MockShop = {
    mock: true,
    state: st,
    front: () => wait(front()),
    async setShelf(good_id, price, qty) {
      await wait(0);
      const cur = st.shelves.find((s) => s.good_id === good_id);
      const delta = qty - (cur?.qty ?? 0);
      if (delta > (st.pack[good_id] ?? 0)) throw fail(`You only have ${st.pack[good_id] ?? 0} more in your pack.`);
      st.pack[good_id] = (st.pack[good_id] ?? 0) - delta;
      if (cur) { cur.price = price; cur.qty = qty; } else st.shelves.push({ good_id, price, qty, sold_total: 0 });
      st.shelves = st.shelves.filter((s) => s.qty > 0 || s.sold_total > 0);
      sync();
    },
    async rushStart(o) {
      await wait(0, latency * 1.4);
      if (st.session?.open) return startView(st.session, true);
      const crate = o?.use_token && o.consign ? consignment() : null;
      if (crate) {
        // the crate goes on that good's shelf at the suggested tag (or the tag already hanging there)
        const cur = st.shelves.find((s) => s.good_id === crate.good_id);
        if (cur) { cur.qty = crate.qty; if (!cur.price) cur.price = crate.suggest_tag; } else st.shelves.push({ good_id: crate.good_id, price: crate.suggest_tag, qty: crate.qty, sold_total: 0 });
        const ses = start(true); ses.consign = { ...crate, startQty: crate.qty };
        return startView(ses);
      }
      if (!st.shelves.some((s) => s.qty > 0)) throw fail("Your shelves are bare. Put something out first.");
      const left = freeLeft();
      if (left <= 0 && !canToken()) throw fail("You have had your rush for today. Tomorrow brings fresh faces, and a bell token from the errands chest rings an extra one.");
      if (left <= 0 && !o?.use_token) throw fail(`You have had your free rush for today. Ring a bell token to open again: you hold ${st.tokens}.`);
      return startView(start(left <= 0));
    },
    async rushAct({ session_id, i, action, tag, price }) {
      acts += 1;
      await wait(0);
      if (opts.dropAt && (acts === opts.dropAt || acts === opts.dropAt + 1)) throw Object.assign(new TypeError("Failed to fetch"), {});
      const ses = st.session;
      if (!ses || ses.id !== session_id || !ses.open) throw fail("That rush is over.", 409);
      if (i !== ses.at) throw fail("That customer has already gone.", 409);
      if (tag) { const s = st.shelves.find((x) => x.good_id === tag.good_id); if (s) s.price = tag.price; }
      // the purse in the Lab's HUD follows the mock at once: hold a named price back so it cannot give the answer away
      if (action === "push" || action === "upsell") await new Promise((r) => setTimeout(r, 420));
      return act(ses, action, price);
    },
    async rushFinish(session_id) {
      await wait(0, latency * 1.5);
      const ses = st.session;
      if (!ses || ses.id !== session_id) throw fail("No such rush.", 404);
      close(ses);
      sync();
      return reveal(ses);
    },
    async rushAnswer(_session_id, choice): Promise<Answer> {
      await wait(0, latency * 1.6);
      const right = st.session?.question?.correct ?? opts.answerIndex ?? null;
      const ok = choice === right;
      if (st.session) { st.session.answered = true; (st.session as any).pick = { choice, correct: ok }; if (st.lastRush) st.lastRush.answered = true; }
      return {
        correct: ok, correct_index: right,
        explanation: ok ? "That is it. What you take is the tag times the number who pay it, and the dots show both at once."
          : "Count the dots at or above each line. What you take is the tag times the number who would still pay it.",
        why_wrong: ok ? null : "That would hold if every buyer had the same purse. The dots show they do not.",
        mastery: { before: 0.42, after: ok ? 0.58 : 0.46 },
      };
    },
    async rushGet(session_id) {
      await wait(0);
      if (session_id === "lab-last" && labLast) return { reveal: labLast };
      const ses = st.session;
      if (!ses || ses.id !== session_id) throw fail("No such rush.", 404);
      return ses.open && remaining(ses) > -8 ? { open: startView(ses, true) } : (close(ses), { reveal: reveal(ses) });
    },
    kit: () => wait(kit()),
    async kitBuy(id) {
      await wait(0);
      const p = kit().pieces.find((x) => x.id === id);
      if (!p || p.owned) throw fail("That is already yours.");
      if (p.locked) throw fail(`${p.locked} first.`);
      if ((p.price ?? 0) > st.coins) throw fail("Not enough coppers for that yet.");
      st.coins -= p.price ?? 0; st.owned.add(id); sync();
      const free = st.equipped.length < slotsNow().open && !st.equipped.some((x) => slotOf(x) === p.slot);
      if (free) st.equipped.push(id);
      return { auto_equipped: free };
    },
    async kitEquip(id, on) {
      await wait(0, latency * 0.6);
      if (!st.owned.has(id)) throw fail("Buy it first.");
      if (!on) { st.equipped = st.equipped.filter((x) => x !== id); return; }
      const spot = slotOf(id);
      st.equipped = st.equipped.filter((x) => x !== id && slotOf(x) !== spot);
      if (st.equipped.length >= slotsNow().open) throw fail("All your dressing slots are full. Take something down first.");
      st.equipped.push(id);
    },
    async setFront(id) {
      await wait(0);
      const f = FRONTS.find((x) => x.id === id)!;
      if (!st.ownedFronts.has(id)) {
        if (!rankAtLeast(f.rank)) throw fail(`Needs rank ${f.rank} first.`);
        if (f.price > st.coins) throw fail("Not enough coppers for that yet.");
        st.coins -= f.price; st.ownedFronts.add(id); sync();
      }
      st.front = id;
    },
    async frontMove(id) {
      await wait(0);
      if (!st.ownedFronts.has(id)) throw fail("That front is not yours yet.");
      const was = st.front; st.front = id;
      if (st.equipped.length > slotsNow().open) { const room = slotsNow().open; st.front = was; throw fail(`Take a piece down first: the ${FRONTS.find((f) => f.id === id)!.name} has room for ${room}.`); }
    },
    async kitGrade(id) {
      await wait(0);
      const p = kit().pieces.find((x) => x.id === id);
      if (!p?.owned) throw fail("You do not own that yet.");
      if (!p.max_grade) throw fail("That one is earned, and stays as it is.");
      if (!p.next_grade) throw fail("It is already gilded. There is no finer.");
      if (p.next_grade.price > st.coins) throw fail("Not enough coppers for that yet.");
      st.coins -= p.next_grade.price; st.grades[id] = p.next_grade.grade; sync();
      return { grade: p.next_grade.grade, grade_name: p.next_grade.name, paid: p.next_grade.price };
    },
    async kitSpot() {
      await wait(0);
      const n = slotsNow().next_spot;
      if (!n) throw fail("Your shop has every spot the street allows.");
      if (n.price > st.coins) throw fail("Not enough coppers for that yet.");
      st.coins -= n.price; st.spots += 1; sync();
      return { paid: n.price };
    },
    shops: () => wait<RowShop[]>([
      { player_id: "me", name: me.name, shop_name: me.shop_name, portrait: me.portrait, rank: st.rank, house: "Heron", front: st.front, equipped: [...st.equipped], grades: { ...st.grades }, shelves: rushShelves(), open: st.shelves.some((s) => s.qty > 0), you: true, limits: { left_today: 0, per_day: 8, bands: {} } },
      ...CLASS.map((c, k): RowShop => ({
        player_id: c.id, name: c.name, shop_name: c.shop, portrait: c.portrait, rank: c.rank, house: null, front: c.front, equipped: c.kit,
        grades: c.id === "p-aisha" ? { awning_gold: 2, peacock: 1, fountain_small: 1 } : c.id === "p-diego" ? { sign_gilt: 1 } : {}, patron: c.id === "p-aisha" ? { total: 8700, plaques: 3, first_patron: true, best: { tier: "well", fixture: "The Bello & Daughters Well" } } : null,
        shelves: c.shelves.map(([good_id, price, qty]) => ({ good_id, price, qty })), open: c.shelves.some((s) => s[2] > 0),
        // one pair has traded up to the Guild's limit today, and one tag sits over the band
        limits: { left_today: c.id === "p-jonah" ? 0 : k === 1 ? 3 : 8, per_day: 8, bands: Object.fromEntries(c.shelves.map(([g]) => [g, [Math.ceil(going(g) * 0.56), Math.floor(going(g) * (c.id === "p-sam" && g === "bread" ? 1.05 : 1.79))] as [number, number]])) },
      })),
    ]),
    async buyFrom(player_id, good_id, qty) {
      await wait(0);
      const shelf = CLASS.find((c) => c.id === player_id)?.shelves.find((s) => s[0] === good_id);
      if (!shelf || shelf[2] < qty) throw fail("They have sold out of that.");
      const cost = shelf[1] * qty;
      if (cost > st.coins) throw fail("Not enough coppers for that.");
      shelf[2] -= qty; st.coins -= cost; st.pack[good_id] = (st.pack[good_id] ?? 0) + qty; sync();
      return { coins: -cost, qty, price: shelf[1] };
    },
    async pays(): Promise<Pays> {
      await wait(0);
      const ids = [...new Set([...st.shelves.map((s) => s.good_id), ...Object.keys(st.pack).filter((g) => st.pack[g] > 0)])];
      const last = st.session && !st.session.open ? marketOf(st.session) : null;
      const yours = last ? { rushes: 1, units: last.units, took: last.took, market_would_pay: last.would_pay, edge_pct: last.edge_pct }
        : preset === "fresh" ? null : { rushes: 3, units: 31, took: preset === "mid" ? 4460 : 6890, market_would_pay: preset === "mid" ? 3790 : 5650, edge_pct: preset === "mid" ? 18 : 22 };
      return {
        goods: ids.map((g) => {
          const ref = going(g), one = Math.round(ref * 0.97), suggest = snap(ref * 1.2, stepFor(ref * 1.2)), shelf = st.shelves.find((s) => s.good_id === g);
          const edge = Math.round(((suggest - one) * 100) / one), tag = shelf?.price ?? null;
          const share = (p: number) => Math.max(4, Math.min(97, Math.round(60 - ((p - suggest) / suggest) * 190)));
          return {
            good_id: g, going: ref, tag, on_shelf: shelf?.qty ?? 0, held: st.pack[g] ?? 0, suggest, can_pay_pct: 60, tag_can_pay_pct: tag ? share(tag) : null, market_one: one, edge_pct: edge,
            line: `The Market pays ${one} for ${goodName(g).toLowerCase()} right now. About 6 in 10 of your walk-ins can pay ${suggest}: ${edge}% more on every one you sell here.`,
          };
        }),
        yours: yours ? {
          ...yours,
          line: `Your last ${yours.units} units over the counter took ${fmt(yours.took)} coppers. The Market would have paid ${fmt(yours.market_would_pay)} for them: ${(yours.edge_pct ?? 0) > 0 ? `the shop earned you ${yours.edge_pct}% more.` : (yours.edge_pct ?? 0) < 0 ? `the Market would have paid ${Math.abs(yours.edge_pct ?? 0)}% more. Try a dearer tag.` : "it came out even."}`,
        } : null,
        note: "Walk-ins pay more than the Market because they want it now and from you. The Market takes any amount at once; the shop sells to the people who walk in.",
      };
    },
    async cheers(): Promise<Cheers> {
      await wait(0);
      return {
        day: st.day, stamps: [{ id: "window", label: "Lovely window" }, { id: "fair", label: "Fair prices" }, { id: "cheer", label: "Cheering you on" }],
        // the Lab's own window is keyed by the fixture player, as the server keys it by player id
        shops: Object.fromEntries(Object.entries(st.cheers).filter(([, v]) => v.week > 0).map(([k, v]) => [k === "me" ? useGame.getState().state?.player.id ?? "me" : k, v])), mine: { left_today: st.gave ? 0 : 1, gave: st.gave },
      };
    },
    async cheer(player_id, stamp) {
      await wait(0, latency * 1.2);
      if (player_id === "me") throw fail("A stamp for your own window? The Guild clerk is looking at you.");
      if (st.gave) throw fail("You have used today's stamp. The Guild gives out a fresh one at dawn.");
      st.gave = { to: player_id, stamp };
      const c = (st.cheers[player_id] ??= { today: 0, week: 0 }); c.today += 1; c.week += 1;
      return { today: c.today, left_today: 0 };
    },
    async cannedReveal(tag) {
      if (!st.shelves.some((s) => s.qty > 0)) st.shelves = [{ good_id: "bread", price: 150, qty: 14, sold_total: 0 }];
      if (tag) st.shelves[0].price = tag;
      return reveal(playOut());
    },
  };
  return api;
}
