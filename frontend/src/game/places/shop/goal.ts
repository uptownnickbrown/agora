/* The one next thing for the shop, said honestly. A piece is only pitched when
   it could actually be put out (a free spot, or a piece in the same spot to
   trade for); when every spot is dressed the goal is whatever opens the next
   spot: a finer front, or the next rank. The Dress room and the shop home
   both read this, so they never disagree. */
import { RANKS, RankView } from "../../model";
import { frontArt, pieceArt } from "./kit";
import type { Front, FrontId, Kit, Piece, Reveal } from "./types";
import { FRONT_NAME, perkLine } from "./words";

export type Goal =
  | { kind: "piece" | "front" | "spot"; id: string; name: string; art: string; price: number; line: string; reach: boolean; /** 0..1 of the price in the purse */ progress: number; togo: number;
      /** a piece already owned, raised to this grade (1 Fine, 2 Gilded) */ grade?: number; /** why this one, from how the last rush went */ why?: string | null }
  | { kind: "rank"; name: string; art: string; line: string; progress: number; togo: number }
  | { kind: "done"; owned: number; total: number };

/** Pieces that are bought (not earned keepsakes): the collection. */
export const collectable = (kit: Kit) => kit.pieces.filter((p) => !p.earned_by);

export function collection(kit: Kit): { owned: number; total: number; fronts: number; frontsTotal: number } {
  const all = collectable(kit);
  return { owned: all.filter((p) => p.owned).length, total: all.length, fronts: kit.fronts.filter((f) => f.owned).length, frontsTotal: kit.fronts.length };
}

/** The piece (if any) already out in the spot `p` would take. */
export const clashOf = (kit: Kit, p: Piece) => kit.pieces.find((e) => e.equipped && e.id !== p.id && e.slot === p.slot) ?? null;

const FRONT_ORDER = ["front_base", "front_fine", "front_grand"];
/** Fronts that would be a step UP from where the shop stands (a smaller one is a lease to weigh, never a thing to save for). */
export const finerFronts = (kit: Kit) => {
  const have = Math.max(FRONT_ORDER.indexOf(kit.front), ...kit.fronts.filter((f) => f.owned).map((f) => FRONT_ORDER.indexOf(f.id)));
  return kit.fronts.filter((f) => !f.owned && f.price > 0 && FRONT_ORDER.indexOf(f.id) > have);
};
/* ───────── what a purchase really adds, against the town's caps ───────── */

/** What one rung adds to the shop as it stands: `adds` of the `of` its perk carries. `why` says why it adds nothing (or less):
    "cap" when the shop already has all of that perk it can use, "same" when it trades places with a piece that does the same. */
export interface Gain { kind: string; adds: number; of: number; cap: number | null; why: "cap" | "same" | null; vs: string | null; note: string | null }
/** pieces whose finer grades also carry a small second perk: never called empty, the second perk still grows */
const TWO_PERKS = new Set(["bunting", "weather_vane"]);
const KIND_WORD: Record<string, string> = {
  walk_ins: "walk-ins", flush: "big spenders", regulars: "regulars", caravan: "caravan traders", patience: "patience", duration: "seconds on the clock",
  stretch_pct: "stretch", tip_pct: "tips", overnight_pct: "overnight shoppers", charm: "charm",
};
const PCT = new Set(["stretch_pct", "tip_pct", "overnight_pct", "charm"]);
/** the perk words that take a singular verb ("charm is", "stretch tops out") */
const ONE = new Set(["patience", "stretch_pct", "charm"]);

/** What taking `drop` down (and putting `inn` up in its spot) really costs the shop, after the caps: "+2% stretch" when only 2 of its 4
    counted. null when the perk has no cap or word to judge by (the plain perk line is then the truth). */
export function lossOf(kit: Kit, inn: Piece | null, drop: Piece): { lost: number; of: number; line: string; /** said of a piece that is out now */ over: string | null } | null {
  const k = drop.perk?.kind;
  if (!k || !KIND_WORD[k] || TWO_PERKS.has(drop.id)) return null;
  const raw = rawPerks(kit), cap = kit.perk_caps?.[k] ?? null;
  const seen = (v: number) => (cap == null ? v : Math.min(cap, v));
  const of = drop.perk!.value + (drop.grade_perk?.kind === k ? drop.grade_perk.value : 0);
  const back = inn?.perk?.kind === k ? inn.perk.value : 0;
  const lost = Math.max(0, seen(raw[k] ?? 0) - seen((raw[k] ?? 0) - of + back));
  const unit = PCT.has(k) ? "%" : "", word = KIND_WORD[k];
  const line = lost >= of ? "" : lost <= 0 ? (back > 0 ? `nothing you would notice: the new piece gives the ${word} back` : `nothing you would notice: ${word} ${ONE.has(k) ? "stays" : "stay"} at the cap of ${cap}${unit}`)
    : `+${lost}${unit} ${word}: only that much of its +${of}${unit} counts under the cap of ${cap}${unit}`;
  const over = lost >= of ? null : lost <= 0 ? `Adds nothing right now: ${word} would still be at the cap of ${cap}${unit} without it`
    : `Only +${lost}${unit} of its +${of}${unit} counts right now: ${word} ${ONE.has(k) ? "tops" : "top"} out at ${cap}${unit}`;
  return { lost, of, line, over };
}
/** "Gilded Merchant's Scales" raised to Gilded stays "Gilded Merchant's Scales", never "Gilded Gilded ..." */
export function gradedName(grade: string, name: string): string {
  const bare = name.replace(/^The /, "");
  return bare.toLowerCase().startsWith(grade.toLowerCase() + " ") ? bare : `${grade} ${bare}`;
}

/** The shop's perks before the caps: every piece out (at its grade, with any second perk) and the building's walk-ins.
    The server's own totals are clamped to the caps, so they are a floor, never the whole story. */
export function rawPerks(kit: Kit): Record<string, number> {
  const raw: Record<string, number> = {};
  const add = (k?: string | null, v?: number | null) => { if (k && typeof v === "number") raw[k] = (raw[k] ?? 0) + v; };
  for (const p of kit.pieces) if (p.equipped) { add(p.perk?.kind, p.perk?.value); add(p.grade_perk?.kind, p.grade_perk?.value); }
  add("walk_ins", Number(/\+(\d+) walk-in/.exec(kit.fronts.find((f) => f.id === kit.front)?.perk_text ?? "")?.[1] ?? 0));
  for (const [k, v] of Object.entries(kit.perks ?? {})) if (typeof v === "number") raw[k] = Math.max(raw[k] ?? 0, v);
  return raw;
}

/** What buying a piece (or raising one a grade) would add, or null when the town's caps do not touch it. */
export function gainOf(kit: Kit, kind: "piece" | "grade", id: string, raw: Record<string, number> = rawPerks(kit)): Gain | null {
  const p = kit.pieces.find((x) => x.id === id);
  if (!p || TWO_PERKS.has(p.id)) return null;
  const perk = kind === "grade" ? p.next_grade?.perk : p.perk;
  const k = perk?.kind;
  if (!perk || !k || !KIND_WORD[k]) return null;
  const cap = kit.perk_caps?.[k] ?? null;
  let take = 0, vs: Kit["pieces"][number] | null = null;
  if (kind === "grade") {
    // a piece in the chest adds nothing until it is out; the ladder already says "(in your chest)"
    if (!p.equipped) return null;
    take = p.perk?.kind === k ? p.perk.value : 0;
  } else {
    vs = clashOf(kit, p);
    take = vs?.perk?.kind === k ? vs.perk.value : 0;
  }
  const before = raw[k] ?? 0, after = before - take + perk.value;
  const seen = (v: number) => (cap == null ? v : Math.min(cap, v));
  const adds = seen(after) - seen(before), of = perk.value - take;
  const unit = PCT.has(k) ? "%" : "", word = KIND_WORD[k];
  const why: Gain["why"] = adds > 0 && adds >= of ? null : vs && take > 0 && perk.value <= take ? "same" : cap != null && adds < of ? "cap" : adds <= 0 ? "same" : null;
  const note = why === "same" ? (vs ? (perk.value < take ? `Does less than your ${vs.name}, which it would replace` : `A new look: the same perk as your ${vs.name}, which it would replace`) : "Adds nothing your shop does not already have")
    : why === "cap" ? (adds <= 0 ? `Adds nothing: ${word} ${ONE.has(k) ? "is" : "are"} already at the cap of ${cap}${unit}` : `Only +${adds}${unit} of its +${of}${unit} counts: ${word} ${ONE.has(k) ? "tops" : "top"} out at ${cap}${unit}`)
      : null;
  return { kind: k, adds, of, cap, why, vs: vs?.name ?? null, note };
}
/** true when a rung would add nothing at all to this shop */
export const addsNothing = (g: Gain | null | undefined) => !!g && g.adds <= 0;

const WALKS = new Set(["walk_ins", "flush", "regulars", "returning", "caravan"]);
const nth =["", "", "", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
export const spotName = (n: number) => (nth[n] ? `${/^[aeiou]/.test(nth[n]) ? "An" : "A"} ${nth[n]} spot to dress` : "One more spot to dress");

export function nextGoal(kit: Kit | null, coins: number, rank: RankView, last?: { /** seconds left on the clock when the street ran out of customers */ idle?: number; stage5?: boolean; /** customers still outside when the last bell rang */ outside?: number } | null): Goal | null {
  if (!kit) return null;
  type G = Extract<Goal, { kind: "piece" | "front" | "spot" }>;
  const free = kit.slots.open - kit.slots.used;
  const mk = (kind: G["kind"], id: string, name: string, art: string, price: number, line: string, grade?: number): G =>
    ({ kind, id, name, art, price, line, grade, reach: price <= coins, progress: Math.max(0, Math.min(1, coins / Math.max(1, price))), togo: Math.max(0, price - coins) });
  const perkOf = (id: string) => kit.pieces.find((p) => p.id === id)?.perk?.kind ?? "";
  const raw = rawPerks(kit);
  // nothing that adds nothing is pitched: a piece past a cap, or a recolour of what is already out
  const buyable = kit.pieces.filter((p) => !p.owned && !p.locked && (p.price ?? 0) > 0 && (free > 0 || clashOf(kit, p)) && !addsNothing(gainOf(kit, "piece", p.id, raw)));
  // with a spot standing empty, a piece that fills it comes before one that would take another's place
  const fills = free > 0 ? buyable.filter((p) => !clashOf(kit, p)) : [];
  const pieces = (fills.length ? fills : buyable)
    .map((p) => ({ ...mk("piece", p.id, p.name, pieceArt(p.id, p.asset), p.price ?? 0, perkLine(p.perk, p.perk_text)), why: free > 0 && !clashOf(kit, p) ? "Goes in your empty spot." : null }));
  const fronts = finerFronts(kit).filter((f) => !f.locked)
    .map((f) => mk("front", f.id, f.name ?? FRONT_NAME[f.id], frontArt(f.id), f.price, f.perk_text ? `${f.perk_text.charAt(0).toUpperCase()}${f.perk_text.slice(1)}` : "One more spot to dress"));
  // a spot bought with coppers, and a finer grade on something already out: what a full shop climbs next
  const spot = kit.slots.next_spot ? [mk("spot", "spot", spotName(kit.slots.open + 1), "/assets/ui/coin.png", kit.slots.next_spot.price, "One more piece out front, for good")] : [];
  const grades = kit.pieces.filter((p) => p.owned && p.equipped && p.next_grade && !addsNothing(gainOf(kit, "grade", p.id, raw)))
    .map((p) => mk("piece", p.id, gradedName(p.next_grade!.name, p.name), pieceArt(p.id, p.asset), p.next_grade!.price, perkLine(p.next_grade!.perk, p.next_grade!.perk_text), p.next_grade!.grade));
  // with every spot dressed, what opens a spot or sharpens what is out comes first
  const pool = free > 0 ? [...pieces, ...fronts] : [...fronts, ...spot, ...grades].length ? [...fronts, ...spot, ...grades] : pieces;
  /* what the last rush showed would pay off: when the street ran dry with seconds to spare, more feet through the door beat
     more seconds (on a town where seconds bring no customers of their own) */
  const idle = last?.idle ?? 0, dry = idle >= 8;
  const walks = (x: G) => x.kind === "piece" && WALKS.has(perkOf(x.id));
  const clock = (x: G) => x.kind === "piece" && perkOf(x.id) === "duration" && !last?.stage5;
  const reach = pool.filter((x) => x.reach);
  // and the other way about: with people still outside at the bell, more feet through the door sell nothing
  const crowded = !dry && (last?.outside ?? 0) >= 2;
  const pickNear = dry && reach.some(walks) ? reach.filter(walks) : dry && reach.some((x) => !clock(x)) ? reach.filter((x) => !clock(x)) : crowded && reach.some((x) => !walks(x)) ? reach.filter((x) => !walks(x)) : reach;
  const near0 = pickNear.sort((a, b) => b.price - a.price)[0];
  const near = near0 && dry && walks(near0) ? { ...near0, why: `Your last rush ran out of customers with ${idle} seconds left. This brings more of them.` } : near0;
  const far = pool.filter((x) => !x.reach).sort((a, b) => a.price - b.price)[0];
  if (near) return near;
  if (free <= 0 && rank.known && rank.next && !far) {
    const idx = RANKS.findIndex((r) => r.name === rank.next!.name);
    // each rank opens one more spot (the last opens two), on top of whatever the building adds
    const more = idx === RANKS.length - 1 ? 2 : 1, spots = kit.slots.open + more;
    return {
      kind: "rank", name: rank.next.name, art: `/assets/rank/${RANKS[idx]?.id ?? "trader"}.webp`,
      line: more === 2 ? "Two more spots to dress" : nth[spots] ? spotName(spots) : "One more spot to dress",
      progress: rank.progress, togo: Math.max(0, rank.next.at - rank.renown),
    };
  }
  if (far) return far;
  // nothing out front can be bettered: the chest still has grades to climb
  const chest = kit.pieces.filter((p) => p.owned && p.next_grade).sort((a, b) => a.next_grade!.price - b.next_grade!.price)[0];
  if (chest) return mk("piece", chest.id, gradedName(chest.next_grade!.name, chest.name), pieceArt(chest.id, chest.asset), chest.next_grade!.price, perkLine(chest.next_grade!.perk, chest.next_grade!.perk_text), chest.next_grade!.grade);
  const c = collection(kit);
  const anyLeft = kit.pieces.some((p) => !p.owned && !p.earned_by) || finerFronts(kit).length > 0;
  return anyLeft ? null : { kind: "done", owned: c.owned, total: c.total };
}

/* ───────── the price ladder ───────── */

/** One thing still for sale at the kit maker's: a piece or a finer building. */
export interface Rung {
  kind: "piece" | "front" | "grade" | "spot"; id: string; name: string; art: string; price: number; line: string;
  /** grade rungs: the grade this would raise the piece to (1 Fine, 2 Gilded) */
  grade?: number;
  /** why it cannot be bought yet even with the coppers (a rank), or null */
  locked: string | null;
  where: Piece["where"] | "building";
  reach: boolean; togo: number; /** 0..1 of the price in the purse */ progress: number;
  /** what it would really add to this shop (null when no cap or swap touches it) */
  gain?: Gain | null;
}

/** Everything still for sale, cheapest first: the ladder a purse climbs. Earned pieces are not on it. */
export function ladder(kit: Kit, coins: number): Rung[] {
  const raw = rawPerks(kit);
  const mk = (kind: Rung["kind"], id: string, name: string, art: string, price: number, line: string, locked: string | null, where: Rung["where"]): Rung =>
    ({ kind, id, name, art, price, line, locked, where, reach: price <= coins && !locked, togo: Math.max(0, price - coins), progress: Math.max(0, Math.min(1, coins / Math.max(1, price))) });
  return [
    ...kit.pieces.filter((p) => !p.owned && !p.earned_by && (p.price ?? 0) > 0).map((p) => mk("piece", p.id, p.name, pieceArt(p.id, p.asset), p.price ?? 0, perkLine(p.perk, p.perk_text), p.locked, p.where)),
    ...finerFronts(kit).map((f) => mk("front", f.id, f.name ?? FRONT_NAME[f.id], frontArt(f.id), f.price, f.perk_text ? `${f.perk_text.charAt(0).toUpperCase()}${f.perk_text.slice(1)}` : "More spots to dress", f.locked ?? null, "building")),
    // every owned piece has a finer grade to climb to: the ladder has no top rung
    ...kit.pieces.filter((p) => p.owned && p.next_grade).map((p) => ({
      ...mk("grade", p.id, gradedName(p.next_grade!.name, p.name), pieceArt(p.id, p.asset), p.next_grade!.price, `${perkLine(p.next_grade!.perk, p.next_grade!.perk_text)}${p.equipped ? "" : " (in your chest)"}`, null, p.where), grade: p.next_grade!.grade,
    })),
    ...(kit.slots.next_spot ? [mk("spot", "spot", spotName(kit.slots.open + 1), "/assets/ui/coin.png", kit.slots.next_spot.price, "One more piece out front, for good", null, "front")] : []),
  ].map((r) => (r.kind === "piece" || r.kind === "grade" ? { ...r, gain: gainOf(kit, r.kind, r.id, raw) } : r))
    .sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
}

/** The thing to dream about, past the next purchase: the next building if there is one, else a showpiece well up the ladder. */
export function farGoal(kit: Kit, coins: number, near: Goal | null): Rung | null {
  const rungs = ladder(kit, coins).filter((r) => !addsNothing(r.gain));
  const nearId = near && near.kind !== "rank" && near.kind !== "done" ? near.id : null;
  const nearPrice = near && near.kind !== "rank" && near.kind !== "done" ? near.price : 0;
  const rest = rungs.filter((r) => r.id !== nearId && r.price > Math.max(coins, nearPrice));
  const front = rest.find((r) => r.kind === "front");
  const far = rest.find((r) => r.price >= Math.max(nearPrice * 1.8, coins * 1.5));
  // the building is the milestone unless a showpiece sits closer to "a week or two away"
  if (front && (!far || front.price <= far.price * 2.5)) return front;
  return far ?? rest[rest.length - 1] ?? null;
}

/* ───────── tonight's rent, as the bill stands right now ───────── */

/** The landlord's bill for tonight on what the shop has taken so far today (the share grows with every sale until the close). */
export interface RentNow {
  fixed: number; sharePct: number;
  /** today's takings so far, from the shop's own day book */
  takings: number; share: number; due: number;
  /** the figures are the server's own bill (the one the close charges), not worked out here */
  exact?: boolean;
  /** last night's bill, when there was one */
  last: number | null;
  /** what tonight would cost on each of the other fronts, on the same takings */
  others: { front: FrontId; name: string; due: number }[];
}

/** What the shelves and the counter have taken so far today: the day book's rows for today, sold times the tag they sold at. */
export function takingsToday(front: Front, today?: number | null): number {
  if (today == null) return 0;
  let n = 0;
  for (const rows of Object.values(front.history)) for (const r of rows) if (r.day === today) n += Math.max(0, r.sold) * Math.max(0, r.price);
  // the till never took less today than its last rush rang up (a rush today that the day book has not caught up with)
  const rung = front.rush.used_today > 0 ? front.rush.last?.revenue ?? 0 : 0;
  return Math.round(Math.max(n, rung));
}

export function rentTonight(front: Front, today?: number | null): RentNow | null {
  const r = front.rent;
  if (!r) return null;
  const t = r.tonight ?? null;
  const fixed = t?.fixed ?? r.fixed ?? r.per_day ?? 0, sharePct = t?.share_pct ?? r.share_pct ?? 0;
  // the server's one running bill is THE figure (the dawn bills the same): its takings base, its share, its total. The day book is the
  // fallback for an older server only, and then the line says "about".
  const takings = sharePct > 0 ? (t ? t.takings : takingsToday(front, today)) : 0;
  const bill = (f: number, pct: number) => f + Math.round((takings * pct) / 100);
  return {
    fixed, sharePct, takings, share: t ? t.share : bill(0, sharePct), due: t ? t.due : bill(fixed, sharePct), last: r.last?.coins ?? null, exact: !!t,
    others: (r.compare ?? []).filter((c) => !c.current && c.front !== front.front).map((c) => ({ front: c.front, name: c.name, due: bill(c.fixed, c.share_pct) })),
  };
}

/** "35 + 4% of today's 3,504 = about 175 so far", or the plain figure when the lease has no share. */
export function rentLine(n: RentNow): string {
  const f = (v: number) => v.toLocaleString("en-US");
  if (n.sharePct <= 0) return `${f(n.fixed)}`;
  if (n.takings <= 0) return `${f(n.fixed)}, and ${n.sharePct}% of whatever today takes`;
  return `${f(n.fixed)} + ${n.sharePct}% of today's ${f(n.takings)} = ${n.exact ? "" : "about "}${f(n.due)} so far`;
}

/* ───────── how fast the purse fills: for "about N days" under a goal ───────── */

/** What a day of trade has left in the purse lately: takings less rent over the last closed days (steadier than one rush, and a
    crate's borrowed goods do not make one lucky day the yardstick), never less than what the last rush alone kept, since a slow
    shelf-only day should not make a goal look further off than one good rush. `rush` is that last rush's keep, for "one good rush away". */
export interface Pace { per: number; unit: "day" | "rush"; rush?: number | null }
export function pace(front: Front): Pace | null {
  const mine = front.rent?.compare?.find((c) => c.current) ?? null;
  const days = mine?.days.filter((d) => d.takings > 0) ?? [];
  const l = front.rush.last;
  const rush = l ? Math.max(0, l.kept ?? l.revenue ?? 0) : 0;
  if (days.length > 0) {
    const kept = days.reduce((n, d) => n + d.takings - d.rent, 0) / days.length;
    if (kept > 0 || rush > 0) return { per: Math.max(kept, rush), unit: "day", rush: rush || null };
  }
  return rush > 0 ? { per: rush, unit: "rush", rush } : null;
}
/** "about 3 days of trade" for a sum still to save ("one good rush away" when the last rush alone would cover it), or null when it is too far off to say. */
export function awayLine(togo: number, p: Pace | null, cap = 30): string | null {
  if (!p || togo <= 0) return null;
  if (p.rush && togo <= p.rush) return "one good rush away";
  const n = Math.ceil(togo / p.per);
  if (n > cap) return null;
  return p.unit === "day" ? `about ${n} ${n === 1 ? "day" : "days"} of trade` : `about ${n} ${n === 1 ? "rush" : "rushes"}`;
}

/* ───────── how many of the street the last rush actually reached ───────── */

/** `served`: everyone who reached the counter; of them `walked` left over the price and `bare` found the shelf empty (absent on an older note) */
export interface Served { served: number; outside: number; day: number; walked?: number; bare?: number }
/** the counts from one rush's till, all from its own customer list */
export function servedOf(r: Pick<Reveal, "customers" | "unmet">): Omit<Served, "day"> {
  const c = r.customers ?? [];
  return { served: c.length, outside: Math.max(0, r.unmet ?? 0), walked: c.filter((x) => x.outcome === "walked").length, bare: c.filter((x) => x.outcome === "bare").length };
}
const servedKey = (player: string) => `a2_shopserved_${player || "anon"}`;
export function noteServed(player: string, s: Served) { try { localStorage.setItem(servedKey(player), JSON.stringify(s)); } catch { /* a private window: the note is a nicety */ } }
export function lastServed(player: string): Served | null {
  try { const v = JSON.parse(localStorage.getItem(servedKey(player)) ?? "null"); return v && typeof v.served === "number" && typeof v.outside === "number" ? v : null; } catch { return null; }
}

/* ───────── "Stock like last time": the last rush's shelves again, at today's tags ───────── */

export interface RestockLine { good_id: string; /** on the shelf when that bell rang */ want: number; /** what shelf + pack can fill */ qty: number; tag: number; /** the tag is today's one tag (else last time's) */ pip: boolean }
export interface RestockPlan { sid: string; lines: RestockLine[]; short: { good_id: string; want: number; have: number }[]; /** shelves this would actually change */ changes: number }

/** The plan from the last rush's own till: each good it rang with, as many as the shelf and pack can fill now, at today's tag
    (the server's one tag for the good; last time's tag only when the town names none). A crate rush is not a shelf to copy. */
export function restockPlan(front: Front, last: Reveal, sid: string): RestockPlan | null {
  if (last.consignment) return null;
  const lines: RestockLine[] = [], short: RestockPlan["short"] = [];
  let changes = 0;
  for (const [g, c] of Object.entries(last.curves)) {
    const want = Math.max(0, c.shelf_qty ?? 0);
    if (want <= 0) continue;
    const shelf = front.shelves.find((s) => s.good_id === g), pack = front.stockable.find((s) => s.good_id === g);
    const have = Math.max(0, shelf?.qty ?? 0) + Math.max(0, pack?.held ?? 0);
    // never takes a shelf down: one that already holds more than last time keeps it
    const qty = Math.max(Math.max(0, shelf?.qty ?? 0), Math.min(want, have));
    const pipTag = shelf?.suggest?.tag ?? pack?.suggest?.tag ?? null;
    const tag = pipTag && pipTag > 0 ? pipTag : shelf?.price || c.your_tag;
    if (have < want) short.push({ good_id: g, want, have });
    if (qty <= 0 || tag <= 0) continue;
    lines.push({ good_id: g, want, qty, tag, pip: !!pipTag && pipTag > 0 });
    if (!shelf || shelf.qty !== qty || shelf.price !== tag) changes++;
  }
  return lines.length || short.length ? { sid, lines, short, changes } : null;
}
