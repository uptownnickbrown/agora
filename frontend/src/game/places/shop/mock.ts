/* A stand-in shop server that lives in memory, for the Lab and for working
   offline. It deals a seeded rush, hides budgets until the reveal, settles
   sales and sells the kit, following design/SHOP_SPEC.md closely enough that
   every screen can be played without a backend. The real game never loads
   its numbers: shop/api.ts picks it only when the store is offline. */
import { useGame } from "../../store";
import { PLACEMENTS } from "./kit";
import type {
  ActResponse, Answer, Customer, Mood, CustomerType, Front, FrontId, FrontTier, HistoryDay, Kit, Opening, Perks, Piece,
  Reveal, RevealCustomer, RowShop, RushAction, RushShelf, RushStart, Shelf, ShopApi,
} from "./types";
import { count, fmt, goodName, snap, stepFor, TYPE_LABEL, unit } from "./words";

export type MockPreset = "fresh" | "mid" | "late" | "tycoon";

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

type Def = Pick<Piece, "id" | "name" | "asset" | "price" | "earned_by" | "perk" | "blurb">;
const REGISTRY: Def[] = [
  { id: "awning_striped", name: "Striped awning", asset: "shopkit/awning_terracotta", price: 80, perk: { kind: "walk_ins", value: 2 }, blurb: "Shade pulls people off the street." },
  { id: "sign_plain", name: "Hanging sign", asset: "shopkit/sign_plain", price: 60, perk: { kind: "walk_ins", value: 1 }, blurb: "So they know whose shop it is." },
  { id: "doormat", name: "Wheat doormat", asset: "shopkit/doormat", price: 90, perk: { kind: "regulars", value: 1 }, blurb: "A regular comes back every day." },
  { id: "window_box", name: "Window box", asset: "shopkit/window_box", price: 140, perk: { kind: "charm", value: 3 }, blurb: "Geraniums soften a hard bargain." },
  { id: "bunting", name: "Bunting", asset: "shopkit/bunting", price: 160, perk: { kind: "streak_start", value: 2 }, blurb: "A walk-out no longer wipes your streak." },
  { id: "lantern", name: "Brass lantern", asset: "shopkit/lantern", price: 180, perk: { kind: "duration", value: 10 }, blurb: "Light to trade by after the bell." },
  { id: "cat", name: "Biscuit the cat", asset: "shopkit/cat", price: 220, perk: { kind: "patience", value: 3 }, blurb: "Nobody leaves while Biscuit is purring." },
  { id: "sign_gilt", name: "Gilt sign", asset: "shopkit/sign_gilt", price: 150, perk: { kind: "flush", value: 1 }, blurb: "Gold leaf draws heavy purses." },
  { id: "awning_green", name: "Green awning", asset: "shopkit/awning_green", price: 120, perk: { kind: "walk_ins", value: 2 }, blurb: "The same shade in forest stripes." },
  { id: "awning_gold", name: "Gold awning", asset: "shopkit/awning_gold", price: 260, perk: { kind: "walk_ins", value: 3 }, blurb: "Seen from the far end of the Row." },
  { id: "display_stand", name: "Display stand", asset: "shopkit/display_stand", price: 240, perk: { kind: "overnight_pct", value: 15 }, blurb: "Goods on the pavement sell while you sleep." },
  { id: "olive_tree", name: "Olive tree", asset: "shopkit/olive_tree", price: 300, perk: { kind: "tip_pct", value: 5 }, blurb: "Happy customers leave a little extra." },
  { id: "weather_vane", name: "Pigeon vane", asset: "shopkit/weather_vane", price: 260, perk: { kind: "forecast", value: 1 }, blurb: "Points at tomorrow's mood." },
  { id: "fountain_small", name: "Fountain", asset: "cosmetics/fountain_small", price: 400, perk: { kind: "walk_ins", value: 3 }, blurb: "People linger. Lingerers buy." },
  { id: "peacock", name: "Peacock", asset: "cosmetics/peacock", price: 900, perk: { kind: "tip_pct", value: 10 }, blurb: "Absurd. Irresistible." },
  { id: "cart", name: "Old Tam's cart", asset: "shopkit/cart", earned_by: "Earn 5 stars in one rush", perk: { kind: "overnight_pct", value: 10 }, blurb: "Tam parks where the trade is." },
];
const PIECE_RANK: Record<string, string> = { fountain_small: "Shopkeeper", peacock: "Trader", awning_gold: "Hawker", weather_vane: "Hawker" };
const FRONTS: { id: FrontId; price: number; rank: string }[] = [
  { id: "front_base", price: 0, rank: "Peddler" },
  { id: "front_fine", price: 600, rank: "Shopkeeper" },
  { id: "front_grand", price: 1800, rank: "Merchant" },
];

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

interface Dealt { c: Omit<Customer, "opening" | "i">; budget: number; opening?: Opening; outcome?: "bought" | "walked" | "bare"; paid?: number | null; seen?: number }

interface Session {
  id: string; dealt: Dealt[]; at: number; started: number; duration: number; streak: number; best: number; stars: number;
  revenue: number; units: number; walked: number; tips: number; open: boolean; startStock: Record<string, number>; answered?: boolean;
  question?: { correct: number };
}

export interface MockOptions { preset?: MockPreset; seed?: number; latency?: number; coins?: number; /** the nth act and its automatic retry both lose the line, so the retry panel shows */ dropAt?: number; /** seconds a rush runs before perks (default 60) */ duration?: number; /** stretch every customer's patience (hold a beat for a screenshot) */ patienceX?: number; /** the day's rush already used */ shut?: boolean; /** the right choice when a canned reveal is on screen */ answerIndex?: number; /** multiply the first shelf tag (2 = a tag at double the going price) */ tagX?: number }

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
  const st = {
    coins: opts.coins ?? (preset === "fresh" ? 120 : preset === "mid" ? 640 : 2480),
    rank: preset === "fresh" ? "Peddler" : preset === "mid" ? "Shopkeeper" : preset === "tycoon" ? "Magnate" : "Merchant",
    front: (preset === "late" || preset === "tycoon" ? "front_grand" : "front_base") as FrontId,
    ownedFronts: new Set<FrontId>(preset === "late" || preset === "tycoon" ? ["front_base", "front_fine", "front_grand"] : ["front_base"]),
    owned: new Set<string>(preset === "fresh" ? [] : preset === "mid" ? ["awning_striped", "sign_plain", "cat", "doormat"] : preset === "tycoon" ? REGISTRY.map((d) => d.id) : REGISTRY.filter((d) => d.id !== "peacock" && d.id !== "awning_green").map((d) => d.id)),
    equipped: [] as string[],
    shelves: [] as { good_id: string; price: number; qty: number; sold_total: number }[],
    pack: {} as Record<string, number>,
    rushesUsed: 0,
    lastRush: null as Front["rush"]["last"],
    session: null as Session | null,
    day: 23,
  };
  st.equipped = preset === "mid" ? ["awning_striped", "sign_plain", "cat"]
    : preset === "late" ? ["awning_gold", "sign_gilt", "cat", "lantern", "window_box", "bunting"]
      : preset === "tycoon" ? ["awning_gold", "bunting", "sign_gilt", "lantern", "window_box", "cat", "olive_tree", "weather_vane", "fountain_small", "peacock"] : [];
  if (preset === "fresh") st.pack = { bread: 6, fish: 4 };
  if (preset === "mid") { st.shelves = [{ good_id: "bread", price: 160, qty: 14, sold_total: 61 }, { good_id: "fish", price: 48, qty: 8, sold_total: 22 }]; st.pack = { bread: 5, garments: 3, cloth: 6, fish: 2 }; }
  if (preset === "late" || preset === "tycoon") { st.shelves = [{ good_id: "bread", price: 155, qty: 18, sold_total: 240 }, { good_id: "garments", price: 275, qty: 9, sold_total: 88 }, { good_id: "tools", price: 320, qty: 4, sold_total: 31 }]; st.pack = { bread: 8, garments: 4, tools: 2, cloth: 10, fish: 6 }; }

  if (opts.tagX && st.shelves[0]) st.shelves[0].price = snap(st.shelves[0].price * opts.tagX, stepFor(st.shelves[0].price * opts.tagX));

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

  const perks = (ids = st.equipped): Perks => {
    const p: Perks = { walk_ins: 0, patience: 0, duration: 0, tip_pct: 0, streak_start: 0, overnight_pct: 0, charm: 0 };
    for (const id of ids) {
      const perk = REGISTRY.find((d) => d.id === id)?.perk;
      if (!perk) continue;
      if (perk.kind === "walk_ins" || perk.kind === "flush" || perk.kind === "regulars") p.walk_ins += perk.value;
      else if (perk.kind === "patience") p.patience += perk.value;
      else if (perk.kind === "duration") p.duration += perk.value;
      else if (perk.kind === "tip_pct") p.tip_pct += perk.value;
      else if (perk.kind === "streak_start") p.streak_start = perk.value;
      else if (perk.kind === "overnight_pct") p.overnight_pct += perk.value;
      else if (perk.kind === "charm") p.charm += perk.value;
    }
    return p;
  };

  const rivalsFor = (g: string) => CLASS.flatMap((c) => c.shelves.filter((s) => s[0] === g && s[2] > 0)
    .map((s) => ({ name: c.shop, portrait: c.portrait, price: s[1] }))).sort((a, b) => a.price - b.price).slice(0, 3);

  const history = (g: string): HistoryDay[] => {
    const r = rng(g.length * 977 + 31), base = going(g), step = stepFor(base);
    return Array.from({ length: preset === "fresh" ? 0 : 12 }, (_, k) => {
      const price = snap(base * (0.86 + r() * 0.36), step), n = 10 + Math.floor(r() * 4);
      const share = Math.max(0.08, Math.min(1, 1.08 - (price / base - 0.9) * 2.4 + (r() - 0.5) * 0.14));
      const sold = Math.round(n * share);
      return { day: st.day - 12 + k, price, sold, walked: n - sold };
    });
  };

  const shelfView = (s: (typeof st.shelves)[number]): Shelf => {
    const h = history(s.good_id), y = h[h.length - 1];
    return { ...s, going: going(s.good_id), rivals: rivalsFor(s.good_id), yesterday: y ? { sold: y.sold, walked: y.walked, price: y.price } : null };
  };

  const slotsNow = () => ({ open: (RANK_SLOTS[st.rank] ?? 2) + (st.ownedFronts.has("front_grand") ? 2 : st.ownedFronts.has("front_fine") ? 1 : 0), used: st.equipped.length });
  const rushLimit = () => (RANK_ORDER.indexOf(st.rank) >= 3 ? 2 : 1);

  const front = (): Front => ({
    owner: { ...me, rank: st.rank },
    front: st.front, equipped: [...st.equipped], slots: slotsNow(), perks: perks(),
    shelves: st.shelves.map(shelfView),
    stockable: Object.entries(st.pack).filter(([, n]) => n > 0).map(([good_id, held]) => ({ good_id, held, going: going(good_id) })),
    rush: {
      available: st.rushesUsed < rushLimit() && st.shelves.some((s) => s.qty > 0),
      used_today: st.rushesUsed, limit: rushLimit(), open_session_id: st.session?.open ? st.session.id : null, last: st.lastRush,
    },
    history: Object.fromEntries(st.shelves.map((s) => [s.good_id, history(s.good_id)])),
    forecast: st.equipped.includes("weather_vane") ? st.shelves.map((s, k) => ({ good_id: s.good_id, mood: (["up", "flat", "down"] as const)[k % 3] })) : [],
  });

  /* ───────── the rush ───────── */

  const tagOf = (g: string) => st.shelves.find((s) => s.good_id === g)?.price ?? going(g);
  const stockOf = (g: string) => st.shelves.find((s) => s.good_id === g)?.qty ?? 0;
  const rushShelves = (): RushShelf[] => st.shelves.map(({ good_id, price, qty }) => ({ good_id, price, qty }));

  function deal(): Dealt[] {
    const p = perks(), n = Math.min(18, 10 + p.walk_ins);
    const goods = st.shelves.filter((s) => s.qty > 0).map((s) => s.good_id);
    const pool = [...FOLK].sort(() => rand() - 0.5);
    const caravanOk = RANK_ORDER.indexOf(st.rank) >= 2;
    const picked = pool.filter((f) => f.type !== "caravan" || caravanOk).slice(0, n);
    while (picked.length < n) picked.push(pool[picked.length % pool.length]);
    // an overpriced Lab shop meets the folk who simply walk first (so that state is one click away)
    if (opts.tagX) picked.sort((a, b) => Number(a.type === "shopper" || a.type === "flush") - Number(b.type === "shopper" || b.type === "flush"));
    return picked.map((f) => {
      const good_id = goods[Math.floor(rand() * goods.length)] ?? "bread";
      const base = going(good_id) * 1.1, step = stepFor(base);
      const spread = f.type === "thrifty" ? 0.78 + rand() * 0.2 : f.type === "flush" ? 1.12 + rand() * 0.3
        : f.type === "caravan" ? 0.98 + rand() * 0.22 : f.type === "shopper" ? 0.9 + rand() * 0.16 : 0.86 + rand() * 0.34;
      const budget = snap(base * spread * (1 + p.charm / 100), step);
      const qty = f.type === "caravan" ? 3 + Math.floor(rand() * 3) : f.type === "flush" && rand() < 0.6 ? 2 : 1;
      return {
        c: { name: f.name, portrait: f.portrait, type: f.type, type_label: TYPE_LABEL[f.type], good_id, qty, patience_s: ((f.type === "flush" ? 7 : 9) + p.patience) * (opts.patienceX ?? 1), tag: 0 },
        budget,
      };
    });
  }

  function opening(d: Dealt): Opening {
    const g = d.c.good_id, T = tagOf(g), B = d.budget, step = stepFor(T), u = unit(g);
    const qty = Math.min(d.c.qty, stockOf(g));
    const each = qty > 1 ? " each" : "";
    if (qty <= 0) return { kind: "walk", line: `No ${goodName(g).toLowerCase()} left? Then I am off.` };
    if (T <= B) {
      const steal = B >= T * 1.16;
      return { kind: "buy", mood: steal ? "steal" : "happy", line: steal ? `${T}${each}? That is a gift. Yes please.` : qty > 1 ? `${count(g, qty)} at ${T}. Wrap them up.` : `${T} for a ${u}. Fair enough.` };
    }
    const cheapest = rivalsFor(g)[0];
    if (d.c.type === "shopper" && cheapest && cheapest.price < T && cheapest.price <= B) {
      return { kind: "rival", rival: cheapest, offer: cheapest.price, halfway: snap((cheapest.price + T) / 2, step), line: `${cheapest.name} has ${goodName(g).toLowerCase()} for ${cheapest.price}, friend. Match it?` };
    }
    if (d.c.name === "Lord Pettibone" || T > B * 1.45) return { kind: "walk", line: `${T}? I think not.` };
    const offer = Math.max(step, Math.min(snap(B * 0.93, step), T - step));
    return { kind: "offer", offer, halfway: snap((offer + T) / 2, step), line: `Would you take ${offer}${each}?` };
  }

  const view = (ses: Session): Customer | null => {
    const d = ses.dealt[ses.at];
    if (!d) return null;
    d.opening = d.opening ?? opening(d);
    d.seen = tagOf(d.c.good_id);
    return { i: ses.at, ...d.c, tag: d.seen, qty: Math.max(1, Math.min(d.c.qty, stockOf(d.c.good_id))), opening: d.opening };
  };

  const remaining = (ses: Session) => Math.max(0, ses.duration - (Date.now() - ses.started) / 1000);

  function close(ses: Session) {
    if (!ses.open) return;
    ses.open = false;
    st.rushesUsed += 1;
    st.lastRush = { revenue: ses.revenue, units: ses.units, walked: ses.walked, stars: ses.stars, best_streak: ses.best, renown: 10 + ses.stars * 5, session_id: ses.id, answered: !!ses.answered };
  }

  function act(ses: Session, action: RushAction): ActResponse {
    const d = ses.dealt[ses.at], o = d.opening!, g = d.c.good_id, T = d.seen ?? tagOf(g), B = d.budget;
    const shelf = st.shelves.find((s) => s.good_id === g);
    const qty = Math.min(d.c.qty, shelf?.qty ?? 0);
    let price: number | null = null, line = "";
    if (qty <= 0) { d.outcome = "bare"; line = "Empty shelf. A pity."; }
    else if (action === "ring" && o.kind === "buy") { price = T; line = o.mood === "steal" ? "Bless you. I will tell my sister." : "Much obliged."; }
    else if ((action === "take" && o.kind === "offer") || (action === "match" && o.kind === "rival")) { price = o.offer!; line = "Done. Pleasure doing business."; }
    else if (action === "halfway" && (o.kind === "offer" || o.kind === "rival")) {
      const mid = o.halfway ?? Math.round((o.offer! + T) / 2);
      if (mid <= B) { price = mid; line = `${mid}. We meet in the middle.`; } else line = "Too rich for me. Good day.";
    } else if (action === "firm" && (o.kind === "offer" || o.kind === "rival")) {
      if (T <= B * 1.04) { price = T; line = "You drive a hard bargain. Fine."; } else line = o.kind === "rival" ? "Then I will walk to the other shop." : "Then I will keep my coins.";
    } else line = o.kind === "walk" ? "Good day to you." : "I cannot stand here all day.";

    let coins = 0, tip = 0, mood: Mood = "walk", star = false;
    if (price != null && shelf) {
      tip = perks().tip_pct && B >= price * 1.1 ? Math.round((price * qty * perks().tip_pct) / 100) : 0;
      coins = price * qty + tip;
      shelf.qty -= qty; shelf.sold_total += qty;
      st.coins += coins;
      ses.revenue += coins; ses.units += qty; ses.tips += tip; ses.streak += 1; ses.best = Math.max(ses.best, ses.streak);
      if (ses.streak >= 3 && ses.streak % 2 === 1) { ses.stars += 1; star = true; }
      mood = B >= price * 1.16 ? "steal" : B >= price * 1.04 ? "happy" : "grumble";
      d.outcome = "bought"; d.paid = price;
    } else {
      if (!d.outcome) d.outcome = "walked";
      d.paid = null; ses.walked += 1; ses.streak = Math.min(ses.streak, perks().streak_start ? 1 : 0);
    }
    ses.at += 1;
    const soldOut = st.shelves.every((s) => s.qty <= 0), noMore = ses.at >= ses.dealt.length, bell = remaining(ses) <= 0;
    const done = soldOut || noMore || bell;
    if (done) close(ses);
    sync();
    return {
      result: { sold: price != null, qty: price != null ? qty : 0, price: price ?? 0, coins, mood, line, tip },
      streak: ses.streak, stars: ses.stars, star, shelves: rushShelves(), customer: done ? null : view(ses), done,
      reason: done ? (soldOut ? "sold_out" : noMore ? "no_more" : "bell") : null, remaining_s: remaining(ses),
    };
  }

  function reveal(ses: Session): Reveal {
    const seenAll = ses.dealt.filter((d) => d.outcome);
    const customers: RevealCustomer[] = seenAll.map((d) => ({
      name: d.c.name, portrait: d.c.portrait, type: d.c.type, good_id: d.c.good_id, qty: d.c.qty, budget: d.budget, outcome: d.outcome!, paid: d.paid ?? null,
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
      curves[g] = { budgets, your_tag: tagOf(g), sweet_spot: best, your_revenue: mine.reduce((n, c) => n + (c.paid ?? 0) * (c.outcome === "bought" ? c.qty : 0), 0) };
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
    return { revenue: ses.revenue, units: ses.units, walked: ses.walked, stars: ses.stars, best_streak: ses.best, renown: 10 + ses.stars * 5, tips: ses.tips, customers, curves, question, answered: (ses as any).pick ?? null };
  }

  function start(): Session {
    const dealt = deal();
    const ses: Session = {
      id: `mock-${Math.floor(rand() * 1e9).toString(36)}`, dealt, at: 0, started: Date.now(), duration: (opts.duration ?? 60) + perks().duration,
      streak: 0, best: 0, stars: 0, revenue: 0, units: 0, walked: 0, tips: 0, open: true,
      startStock: Object.fromEntries(st.shelves.map((s) => [s.good_id, s.qty])),
    };
    st.session = ses;
    return ses;
  }

  const startView = (ses: Session, resumed = false): RushStart => ({
    session_id: ses.id, duration_s: ses.duration, remaining_s: remaining(ses), customers_total: ses.dealt.length,
    shelves: rushShelves(), perks: perks(), customer: view(ses), streak: ses.streak, stars: ses.stars, revenue: ses.revenue, resumed,
  });

  /* ───────── the kit ───────── */

  const rankAtLeast = (r?: string) => !r || RANK_ORDER.indexOf(st.rank) >= RANK_ORDER.indexOf(r);

  const kit = (): Kit => ({
    pieces: REGISTRY.map((d): Piece => {
      const owned = st.owned.has(d.id), need = PIECE_RANK[d.id];
      const locked = owned ? null : d.earned_by ? d.earned_by : !rankAtLeast(need) ? `Opens at ${need}` : null;
      return { ...d, onFront: true, slot: PLACEMENTS[d.id]?.spot ?? d.id, owned, equipped: st.equipped.includes(d.id), affordable: !owned && !locked && (d.price ?? 0) <= st.coins, locked };
    }),
    slots: slotsNow(), front: st.front, perks: perks(),
    fronts: FRONTS.map((f): FrontTier => ({
      ...f, owned: st.ownedFronts.has(f.id), locked: st.ownedFronts.has(f.id) || rankAtLeast(f.rank) ? null : `Opens at ${f.rank}`, current: f.id === st.front,
    })),
  });

  let acts = 0;
  adopt();
  /** a whole rush played by rote, so a finished session (and its reveal) exists */
  const playOut = () => {
    const ses = st.session?.open ? st.session : start();
    while (ses.open) {
      view(ses);
      const k = ses.dealt[ses.at].opening!.kind;
      act(ses, k === "buy" ? "ring" : k === "walk" ? "next" : ses.at % 3 === 0 ? "halfway" : ses.at % 3 === 1 ? "firm" : k === "rival" ? "match" : "take");
    }
    return ses;
  };
  if (opts.shut) {
    const ses = playOut(); close(ses); reveal(ses);
    ses.answered = true; (ses as any).pick = { choice: ((ses.question?.correct ?? 0) + 1) % 4, correct: false };
    if (st.lastRush) st.lastRush.answered = true;
    st.rushesUsed = 9;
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
    async rushStart() {
      await wait(0, latency * 1.4);
      if (st.session?.open) return startView(st.session, true);
      if (!st.shelves.some((s) => s.qty > 0)) throw fail("Your shelves are bare. Put something out first.");
      if (st.rushesUsed >= rushLimit()) throw fail("You have had your rush for today. The Row opens again at dawn.");
      return startView(start());
    },
    async rushAct({ session_id, i, action, tag }) {
      acts += 1;
      await wait(0);
      if (opts.dropAt && (acts === opts.dropAt || acts === opts.dropAt + 1)) throw Object.assign(new TypeError("Failed to fetch"), {});
      const ses = st.session;
      if (!ses || ses.id !== session_id || !ses.open) throw fail("That rush is over.", 409);
      if (i !== ses.at) throw fail("That customer has already gone.", 409);
      if (tag) { const s = st.shelves.find((x) => x.good_id === tag.good_id); if (s) s.price = tag.price; }
      return act(ses, action);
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
        mastery: { before: 0.42, after: ok ? 0.58 : 0.46 },
      };
    },
    async rushGet(session_id) {
      await wait(0);
      const ses = st.session;
      if (!ses || ses.id !== session_id) throw fail("No such rush.", 404);
      return ses.open && remaining(ses) > -8 ? { open: startView(ses, true) } : (close(ses), { reveal: reveal(ses) });
    },
    kit: () => wait(kit()),
    async kitBuy(id) {
      await wait(0);
      const p = kit().pieces.find((x) => x.id === id);
      if (!p || p.owned) throw fail("That is already yours.");
      if (p.locked) throw fail(p.locked);
      if ((p.price ?? 0) > st.coins) throw fail("Not enough coppers for that yet.");
      st.coins -= p.price ?? 0; st.owned.add(id); sync();
      const spot = PLACEMENTS[id]?.spot;
      const free = st.equipped.length < slotsNow().open && !st.equipped.some((x) => PLACEMENTS[x]?.spot === spot);
      if (free) st.equipped.push(id);
      return { auto_equipped: free };
    },
    async kitEquip(id, on) {
      await wait(0, latency * 0.6);
      if (!st.owned.has(id)) throw fail("Buy it first.");
      if (!on) { st.equipped = st.equipped.filter((x) => x !== id); return; }
      const spot = PLACEMENTS[id]?.spot;
      st.equipped = st.equipped.filter((x) => x !== id && PLACEMENTS[x]?.spot !== spot);
      if (st.equipped.length >= slotsNow().open) throw fail(`Every spot is taken. ${st.rank}s get ${slotsNow().open}.`);
      st.equipped.push(id);
    },
    async setFront(id) {
      await wait(0);
      const f = FRONTS.find((x) => x.id === id)!;
      if (!st.ownedFronts.has(id)) {
        if (!rankAtLeast(f.rank)) throw fail(`Opens at ${f.rank}.`);
        if (f.price > st.coins) throw fail("Not enough coppers for that yet.");
        st.coins -= f.price; st.ownedFronts.add(id); sync();
      }
      st.front = id;
    },
    shops: () => wait<RowShop[]>([
      { player_id: "me", name: me.name, shop_name: me.shop_name, portrait: me.portrait, rank: st.rank, house: "Heron", front: st.front, equipped: [...st.equipped], shelves: rushShelves(), open: st.shelves.some((s) => s.qty > 0), you: true },
      ...CLASS.map((c): RowShop => ({
        player_id: c.id, name: c.name, shop_name: c.shop, portrait: c.portrait, rank: c.rank, house: null, front: c.front, equipped: c.kit,
        shelves: c.shelves.map(([good_id, price, qty]) => ({ good_id, price, qty })), open: c.shelves.some((s) => s[2] > 0),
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
    async cannedReveal(tag) {
      if (!st.shelves.some((s) => s.qty > 0)) st.shelves = [{ good_id: "bread", price: 150, qty: 14, sold_total: 0 }];
      if (tag) st.shelves[0].price = tag;
      return reveal(playOut());
    },
  };
  return api;
}
