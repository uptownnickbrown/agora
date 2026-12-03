/* The Opening Day Extra. Before the first market close the server has no
   edition to hand over, so the Crier prints one here from what the town
   already knows: the opening notice, who has arrived (and what they called
   their shops), the prices chalked on the board, the harbour, and whatever
   gossip the first few hours have produced. Pure: reads in, an Edition out.
   Every number is one the server sent; nothing is invented here. */
import type { Arrival, Edition, Fishery, House, HouseRow, Item, MerchantRow, PriceRow, Who } from "./types";
import { bandOf, DEFAULT_KINDS, fmt, untilPress } from "./words";

const num = (v: unknown, d = 0): number => (typeof v === "number" && isFinite(v) ? v : d);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : v == null ? d : String(v));
const arr = <T = any>(v: unknown): T[] => (Array.isArray(v) ? v : []);

export type OpeningReads = {
  /** /state */
  state: any;
  /** GET /crier (the opening notice lives here) */
  posts: any;
  /** GET /leaderboards */
  boards: any;
  /** GET /shops */
  shops: any;
  /** GET /market/board */
  board: any;
  /** GET /docks */
  docks: any;
};

const COUNT = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen", "Twenty"];
const countWord = (n: number) => COUNT[n] ?? String(n);

const house = (h: any): House | null => (h && h.name ? { id: str(h.id), key: str(h.key), name: str(h.name), short: str(h.short, str(h.name)), color: str(h.color, "#8A6A48") } : null);
const first = (name: string) => name.split(/\s+/)[0] || name;
const title = (id: string) => id.split("_").map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");

/** "A, B and C" */
function list(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Split the notice into sentences, keeping the punctuation. */
function sentences(text: string): string[] {
  return (text.match(/[^.!?]+[.!?]+(\s+|$)/g) ?? (text ? [text] : [])).map((s) => s.trim()).filter(Boolean);
}

export function composeOpening(r: OpeningReads): Edition | null {
  const state = r.state;
  if (!state?.world || !state?.player) return null;
  const me = state.player;
  const meId = str(me.id);
  const day = num(state.world.day);
  const week = num(state.world.week, 1);

  const post = arr(r.posts).find((p) => p && p.kind !== "market_report" && p.kind !== "report" && p.title) ?? null;
  const wealth = arr(r.boards?.wealth);
  const shops = arr(r.shops);

  /* who arrived: Shop Row order, the reader first */
  const seen = new Set<string>();
  const arrivals: Arrival[] = [];
  const add = (x: any, you: boolean) => {
    const id = str(x?.player_id);
    if (!id || seen.has(id)) return;
    seen.add(id);
    const name = str(x.name ?? x.merchant);
    arrivals.push({ player_id: id, name, shop_name: str(x.shop_name, `${first(name)}'s`), portrait: x.portrait ?? null, house: house(x.house), you });
  };
  const mineRow = shops.find((s) => s?.me || str(s?.player_id) === meId) ?? wealth.find((w) => w?.you || str(w?.player_id) === meId);
  add(mineRow ?? { player_id: meId, name: me.merchant, shop_name: me.shop_name, portrait: me.portrait, house: me.house }, true);
  for (const s of shops) add(s, false);
  for (const w of wealth) add(w, false);
  if (arrivals.length === 0) return null;

  const you = arrivals[0];
  const named = me.profile_set?.shop_name !== false;
  const whoOf = (a: Arrival): Who => ({ player_id: a.player_id, name: a.name, shop_name: a.shop_name, shop: a.shop_name, portrait: a.portrait, rank: null, house: a.house });
  const byId = new Map(arrivals.map((a) => [a.player_id, a]));

  /* the lead: the opening notice, with the reader's own sign in it */
  const n = arrivals.length;
  const body = sentences(str(post?.body));
  const lede = named
    ? `${countWord(n)} merchant${n === 1 ? "" : "s"} rolled through the gate this morning. One of them hung a sign that reads ${you.shop_name}.`
    : `${countWord(n)} merchant${n === 1 ? "" : "s"} rolled through the gate this morning. One of them has not yet told the sign-painter what to write.`;
  const half = Math.ceil(body.length / 2);
  const paras = body.length > 2 ? [body.slice(0, half).join(" "), body.slice(half).join(" ")] : body.length ? [body.join(" ")] : [];

  /* the stories */
  const items: Item[] = [];
  // Named for what the story is about, so ink pressed on one stays on it as the day's gossip changes.
  const push = (it: Omit<Item, "id">) => { if (items.length < 5) items.push({ ...it, id: `o-${it.kind}` }); };

  const myShelves = arr(mineRow?.shelves).filter((s) => num(s?.qty) > 0);
  if (!named) {
    push({
      kind: "arrival", headline: "One shop on the Row has no name yet", who: whoOf(you), good: null, art: null,
      text: `${you.name} has a door, a counter and a blank board over both. The sign-painter is standing by with a wet brush.`,
      cta: { label: "Hang your sign", go: "town" },
    });
  } else if (myShelves.length) {
    const s = myShelves[0];
    push({
      kind: "arrival", headline: `${you.shop_name} opens on Shop Row`, who: whoOf(you), good: null, art: null,
      text: `${you.name} hung the sign this morning and put ${str(s.name, "goods").toLowerCase()} on the shelf at ${fmt(num(s.price))}. The neighbours pretended not to look.`,
      cta: null,
    });
  } else {
    push({
      kind: "arrival", headline: `${you.shop_name} opens on Shop Row`, who: whoOf(you), good: null, art: null,
      text: `${you.name} hung the sign this morning. The shelves are bare so far, which the neighbours have been kind enough to mention.`,
      cta: { label: "Stock a shelf", go: "shop" },
    });
  }

  /* gossip: the first fish out of the harbour */
  const harbour = r.docks?.harbour;
  const hauls = arr(r.docks?.hauls).filter((h) => num(h?.qty) > 0 && h?.player?.player_id);
  const haul = hauls.find((h) => !h.mine) ?? hauls[0];
  if (haul) {
    const a = byId.get(str(haul.player.player_id));
    const who: Who = a ? whoOf(a) : { player_id: str(haul.player.player_id), name: str(haul.player.merchant), shop_name: str(haul.player.shop_name), shop: str(haul.player.shop_name), portrait: haul.player.portrait ?? null, rank: null, house: null };
    const fish = arr<string>(haul.species)[0];
    const what = num(haul.qty) > 1 ? `${num(haul.qty)} fish` : fish ? `a ${title(fish)}` : "a fish";
    const where = haul.water === "deep" ? "the Deep" : "the Shallows";
    const lbs = num(haul.weight) > 0 ? `, ${(num(haul.weight) / 100).toFixed(1)} lb` : "";
    const left = harbour && num(harbour.stock) > 0 ? ` The harbour is thought to hold ${fmt(num(harbour.stock))} more.` : "";
    push({
      kind: "fishery", headline: haul.mine ? "The first fish of the season is yours" : `First fish of the season goes to ${who.shop || who.name}`, who, good: "fish", art: null,
      text: `${haul.mine ? "You" : who.name} pulled ${what} out of ${where}${lbs}.${left}`,
      cta: haul.mine ? null : { label: "Cast a line", go: "docks" },
    });
  }

  /* gossip: the first neighbour with something on a shelf */
  const stocked = shops.find((s) => !(s?.me || str(s?.player_id) === meId) && arr(s?.shelves).some((x) => num(x?.qty) > 0));
  if (stocked) {
    const a = byId.get(str(stocked.player_id));
    const s = arr(stocked.shelves).find((x) => num(x?.qty) > 0);
    if (a && s) {
      push({
        kind: "busy", headline: `${a.shop_name} is first to fill a shelf`, who: whoOf(a), good: null, art: null,
        text: `${str(s.name, "Goods")} at ${fmt(num(s.price))} coppers, ${fmt(num(s.qty))} of them. The rest of the Row is still unpacking.`,
        cta: null,
      });
    }
  }

  /* the board: whatever has moved most since the caravans left */
  const goods = arr(r.board?.goods);
  const moved = goods
    .map((g) => ({ g, d: num(g?.going) - num(g?.last_close, num(g?.going)) }))
    .filter((x) => Math.abs(x.d) >= 2 && Math.abs(num(x.g.change_pct)) >= 10)
    .sort((a, b) => Math.abs(num(b.g.change_pct)) - Math.abs(num(a.g.change_pct)))[0];
  if (moved) {
    const g = moved.g, name = str(g.name, str(g.id));
    push(moved.d < 0 ? {
      kind: "mover", headline: `${name} is going cheap: ${fmt(num(g.going))}, from ${fmt(num(g.last_close))}`, who: null, good: str(g.id), art: null,
      text: "Somebody sold a great deal of it in a hurry. Buyers are pleased and growers are doing sums.", cta: { label: "See the market", go: "market" },
    } : {
      kind: "mover", headline: `${name} is dearer already: ${fmt(num(g.going))}, from ${fmt(num(g.last_close))}`, who: null, good: str(g.id), art: null,
      text: "The buyers got there before the sellers did. Anyone holding some is looking thoughtful.", cta: { label: "See the market", go: "market" },
    });
  }

  /* the houses: who you ride with */
  if (you.house) {
    const mates = arrivals.filter((a) => !a.you && a.house?.id === you.house!.id).map((a) => a.name);
    push({
      kind: "houses", headline: `You ride with ${you.house.name}`, who: null, good: null, art: null,
      text: mates.length
        ? `So ${mates.length === 1 ? "does" : "do"} ${list(mates.slice(0, 4))}${mates.length > 4 ? ` and ${mates.length - 4} more` : ""}. Every copper any of you earns goes on the house's tally.`
        : "You are its only merchant so far, which also makes you its finest.",
      cta: null,
    });
  }

  /* the heaviest purse through the gate */
  const lead = wealth[0], second = wealth[1];
  if (lead && second && num(lead.net_worth) - num(second.net_worth) >= 30) {
    const a = byId.get(str(lead.player_id));
    const mine = !!lead.you || str(lead.player_id) === meId;
    if (a) {
      push({
        kind: "purse", headline: mine ? "You arrive with the heaviest purse" : `${a.name} arrives with the heaviest purse`, who: whoOf(a), good: null, art: null,
        text: mine
          ? `${fmt(num(lead.net_worth))} coppers to your name before a single day has closed. ${str(second.merchant, "The next merchant")} is ${fmt(num(lead.net_worth) - num(second.net_worth))} behind and has noticed.`
          : `${fmt(num(lead.net_worth))} coppers to the name before a single day has closed. Nobody knows how. Everybody has a theory.`,
        cta: null,
      });
    }
  }

  /* the price table: what is chalked on the board right now */
  const tier: Record<string, number> = { raw: 0, processed: 1, intermediate: 1, finished: 2, final: 2 };
  const prices: PriceRow[] = goods.map((g) => {
    const close = num(g?.going), prev = g?.last_close == null ? null : num(g.last_close);
    const delta = prev == null ? 0 : close - prev;
    return {
      good: str(g?.id), name: str(g?.name, str(g?.id)), tier: str(g?.tier), close, prev, delta, pct: num(g?.change_pct), day_price: null,
      dir: delta > 0 ? "up" as const : delta < 0 ? "down" as const : "flat" as const, volume: num(g?.volume_today), trail: [...arr(g?.spark).map((v) => num(v)), close],
    };
  }).filter((p) => p.good && p.close > 0).sort((a, b) => (tier[a.tier] ?? 9) - (tier[b.tier] ?? 9));

  /* the merchants' table */
  const row = (w: any): MerchantRow => ({
    player_id: str(w.player_id), name: str(w.merchant ?? w.name), shop_name: str(w.shop_name), shop: byId.get(str(w.player_id))?.shop_name ?? str(w.shop_name),
    portrait: w.portrait ?? null, rank: null, house: house(w.house), pos: num(w.pos), prev_pos: null, move: 0, net_worth: num(w.net_worth), you: !!w.you || str(w.player_id) === meId,
  });
  const ranked = wealth.map((w, i) => row({ ...w, pos: w?.pos ?? i + 1 }));
  const top = ranked.slice(0, 5);
  const mine = ranked.find((m) => m.you);
  const houses: HouseRow[] = [];
  for (const m of ranked) {
    if (!m.house) continue;
    const h = houses.find((x) => x.id === m.house!.id);
    if (h) h.net_worth += m.net_worth; else houses.push({ ...m.house, pos: 0, prev_pos: null, net_worth: m.net_worth });
  }
  houses.sort((a, b) => b.net_worth - a.net_worth).forEach((h, i) => { h.pos = i + 1; });

  const fishery: Fishery | null = harbour && num(harbour.capacity) > 0
    ? { stock: num(harbour.stock), capacity: num(harbour.capacity), pct: Math.round(num(harbour.share, num(harbour.stock) / num(harbour.capacity)) * 100), delta_pct: 0, band: bandOf(num(harbour.share, num(harbour.stock) / num(harbour.capacity))) }
    : null;

  const until = untilPress(state.world.secs_to_close);
  return {
    day, week, no: 0, dateline: `Opening Day, Week ${week}`,
    masthead: { title: "The Agora Crier", motto: "Opening Day Extra, printed while the paint is still wet", price_line: "Free today, like all first tastes" },
    lead: { kind: "beat", headline: str(post?.title, "The Agora opens its gates!"), lede, body: paras, art: "scenes/shop_row", good: null, scripted: true, polished: true },
    items, prices, fishery,
    standings: { merchants: top, of: ranked.length, houses, you: mine && !top.includes(mine) ? { pos: mine.pos, of: ranked.length, net_worth: mine.net_worth } : null },
    teaser: {
      kind: "press", in_days: 1, art: null,
      title: until ? `The first full edition goes to press in ${until}` : "The first full edition goes to press when the day closes",
      detail: "Sell out a shelf, run a busy rush or land a big fish before then, and tomorrow's paper will spell your shop's name right.",
    },
    stamps: { kinds: DEFAULT_KINDS as any, by_item: {} },
    nav: { prev: null, next: null, latest: day }, polished: true,
    special: "opening", arrivals,
  };
}
