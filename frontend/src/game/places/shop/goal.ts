/* The one next thing for the shop, said honestly. A piece is only pitched when
   it could actually be put out (a free spot, or a piece in the same spot to
   trade for); when every spot is dressed the goal is whatever opens the next
   spot: a finer front, or the next rank. The Dress room and the shop home
   both read this, so they never disagree. */
import { RANKS, RankView } from "../../model";
import { frontArt, pieceArt } from "./kit";
import type { Kit, Piece } from "./types";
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
const WALKS = new Set(["walk_ins", "flush", "regulars", "returning", "caravan"]);
const nth = ["", "", "", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
export const spotName = (n: number) => (nth[n] ? `A ${nth[n]} spot to dress` : "One more spot to dress");

export function nextGoal(kit: Kit | null, coins: number, rank: RankView, last?: { /** seconds left on the clock when the street ran out of customers */ idle?: number; stage5?: boolean } | null): Goal | null {
  if (!kit) return null;
  type G = Extract<Goal, { kind: "piece" | "front" | "spot" }>;
  const free = kit.slots.open - kit.slots.used;
  const mk = (kind: G["kind"], id: string, name: string, art: string, price: number, line: string, grade?: number): G =>
    ({ kind, id, name, art, price, line, grade, reach: price <= coins, progress: Math.max(0, Math.min(1, coins / Math.max(1, price))), togo: Math.max(0, price - coins) });
  const perkOf = (id: string) => kit.pieces.find((p) => p.id === id)?.perk?.kind ?? "";
  const pieces = kit.pieces.filter((p) => !p.owned && !p.locked && (p.price ?? 0) > 0 && (free > 0 || clashOf(kit, p)))
    .map((p) => mk("piece", p.id, p.name, pieceArt(p.id, p.asset), p.price ?? 0, perkLine(p.perk, p.perk_text)));
  const fronts = finerFronts(kit).filter((f) => !f.locked)
    .map((f) => mk("front", f.id, f.name ?? FRONT_NAME[f.id], frontArt(f.id), f.price, f.perk_text ? `${f.perk_text.charAt(0).toUpperCase()}${f.perk_text.slice(1)}` : "One more spot to dress"));
  // a spot bought with coppers, and a finer grade on something already out: what a full shop climbs next
  const spot = kit.slots.next_spot ? [mk("spot", "spot", spotName(kit.slots.open + 1), "/assets/ui/coin.png", kit.slots.next_spot.price, "One more piece out front, for good")] : [];
  const grades = kit.pieces.filter((p) => p.owned && p.equipped && p.next_grade)
    .map((p) => mk("piece", p.id, `${p.next_grade!.name} ${p.name}`, pieceArt(p.id, p.asset), p.next_grade!.price, perkLine(p.next_grade!.perk, p.next_grade!.perk_text), p.next_grade!.grade));
  // with every spot dressed, what opens a spot or sharpens what is out comes first
  const pool = free > 0 ? [...pieces, ...fronts] : [...fronts, ...spot, ...grades].length ? [...fronts, ...spot, ...grades] : pieces;
  /* what the last rush showed would pay off: when the street ran dry with seconds to spare, more feet through the door beat
     more seconds (on a town where seconds bring no customers of their own) */
  const idle = last?.idle ?? 0, dry = idle >= 8;
  const walks = (x: G) => x.kind === "piece" && WALKS.has(perkOf(x.id));
  const clock = (x: G) => x.kind === "piece" && perkOf(x.id) === "duration" && !last?.stage5;
  const reach = pool.filter((x) => x.reach);
  const pickNear = dry && reach.some(walks) ? reach.filter(walks) : dry && reach.some((x) => !clock(x)) ? reach.filter((x) => !clock(x)) : reach;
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
      line: more === 2 ? "Two more spots to dress" : nth[spots] ? `A ${nth[spots]} spot to dress` : "One more spot to dress",
      progress: rank.progress, togo: Math.max(0, rank.next.at - rank.renown),
    };
  }
  if (far) return far;
  // nothing out front can be bettered: the chest still has grades to climb
  const chest = kit.pieces.filter((p) => p.owned && p.next_grade).sort((a, b) => a.next_grade!.price - b.next_grade!.price)[0];
  if (chest) return mk("piece", chest.id, `${chest.next_grade!.name} ${chest.name}`, pieceArt(chest.id, chest.asset), chest.next_grade!.price, perkLine(chest.next_grade!.perk, chest.next_grade!.perk_text), chest.next_grade!.grade);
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
}

/** Everything still for sale, cheapest first: the ladder a purse climbs. Earned pieces are not on it. */
export function ladder(kit: Kit, coins: number): Rung[] {
  const mk = (kind: Rung["kind"], id: string, name: string, art: string, price: number, line: string, locked: string | null, where: Rung["where"]): Rung =>
    ({ kind, id, name, art, price, line, locked, where, reach: price <= coins && !locked, togo: Math.max(0, price - coins), progress: Math.max(0, Math.min(1, coins / Math.max(1, price))) });
  return [
    ...kit.pieces.filter((p) => !p.owned && !p.earned_by && (p.price ?? 0) > 0).map((p) => mk("piece", p.id, p.name, pieceArt(p.id, p.asset), p.price ?? 0, perkLine(p.perk, p.perk_text), p.locked, p.where)),
    ...finerFronts(kit).map((f) => mk("front", f.id, f.name ?? FRONT_NAME[f.id], frontArt(f.id), f.price, f.perk_text ? `${f.perk_text.charAt(0).toUpperCase()}${f.perk_text.slice(1)}` : "More spots to dress", f.locked ?? null, "building")),
    // every owned piece has a finer grade to climb to: the ladder has no top rung
    ...kit.pieces.filter((p) => p.owned && p.next_grade).map((p) => ({
      ...mk("grade", p.id, `${p.next_grade!.name} ${p.name}`, pieceArt(p.id, p.asset), p.next_grade!.price, `${perkLine(p.next_grade!.perk, p.next_grade!.perk_text)}${p.equipped ? "" : " (in your chest)"}`, null, p.where), grade: p.next_grade!.grade,
    })),
    ...(kit.slots.next_spot ? [mk("spot", "spot", spotName(kit.slots.open + 1), "/assets/ui/coin.png", kit.slots.next_spot.price, "One more piece out front, for good", null, "front")] : []),
  ].sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
}

/** The thing to dream about, past the next purchase: the next building if there is one, else a showpiece well up the ladder. */
export function farGoal(kit: Kit, coins: number, near: Goal | null): Rung | null {
  const rungs = ladder(kit, coins);
  const nearId = near && near.kind !== "rank" && near.kind !== "done" ? near.id : null;
  const nearPrice = near && near.kind !== "rank" && near.kind !== "done" ? near.price : 0;
  const rest = rungs.filter((r) => r.id !== nearId && r.price > Math.max(coins, nearPrice));
  const front = rest.find((r) => r.kind === "front");
  const far = rest.find((r) => r.price >= Math.max(nearPrice * 1.8, coins * 1.5));
  // the building is the milestone unless a showpiece sits closer to "a week or two away"
  if (front && (!far || front.price <= far.price * 2.5)) return front;
  return far ?? rest[rest.length - 1] ?? null;
}
