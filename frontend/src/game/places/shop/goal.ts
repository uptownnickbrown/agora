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
  | { kind: "piece" | "front"; id: string; name: string; art: string; price: number; line: string; reach: boolean; /** 0..1 of the price in the purse */ progress: number; togo: number }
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

export function nextGoal(kit: Kit | null, coins: number, rank: RankView): Goal | null {
  if (!kit) return null;
  type G = Extract<Goal, { kind: "piece" | "front" }>;
  const free = kit.slots.open - kit.slots.used;
  const mk = (kind: "piece" | "front", id: string, name: string, art: string, price: number, line: string): G =>
    ({ kind, id, name, art, price, line, reach: price <= coins, progress: Math.max(0, Math.min(1, coins / Math.max(1, price))), togo: Math.max(0, price - coins) });
  const pieces = kit.pieces.filter((p) => !p.owned && !p.locked && (p.price ?? 0) > 0 && (free > 0 || clashOf(kit, p)))
    .map((p) => mk("piece", p.id, p.name, pieceArt(p.id, p.asset), p.price ?? 0, perkLine(p.perk, p.perk_text)));
  const fronts = kit.fronts.filter((f) => !f.owned && !f.locked && f.price > 0)
    .map((f) => mk("front", f.id, f.name ?? FRONT_NAME[f.id], frontArt(f.id), f.price, f.perk_text ? `${f.perk_text.charAt(0).toUpperCase()}${f.perk_text.slice(1)}` : "One more spot to dress"));
  // with every spot dressed, what opens a spot comes first
  const pool = free > 0 ? [...pieces, ...fronts] : fronts.length ? fronts : pieces;
  const near = pool.filter((g) => g.reach).sort((a, b) => b.price - a.price)[0];
  const far = pool.filter((g) => !g.reach).sort((a, b) => a.price - b.price)[0];
  if (free > 0 && near) return near;
  if (free <= 0 && rank.known && rank.next && !fronts.length) {
    const nth = ["", "", "", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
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
  if (near) return near;
  const c = collection(kit);
  const anyLeft = kit.pieces.some((p) => !p.owned && !p.earned_by) || kit.fronts.some((f) => !f.owned);
  return anyLeft ? null : { kind: "done", owned: c.owned, total: c.total };
}

/* ───────── the price ladder ───────── */

/** One thing still for sale at the kit maker's: a piece or a finer building. */
export interface Rung {
  kind: "piece" | "front"; id: string; name: string; art: string; price: number; line: string;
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
    ...kit.fronts.filter((f) => !f.owned && f.price > 0).map((f) => mk("front", f.id, f.name ?? FRONT_NAME[f.id], frontArt(f.id), f.price, f.perk_text ? `${f.perk_text.charAt(0).toUpperCase()}${f.perk_text.slice(1)}` : "More spots to dress", f.locked ?? null, "building")),
  ].sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
}

/** The thing to dream about, past the next purchase: the next building if there is one, else a showpiece well up the ladder. */
export function farGoal(kit: Kit, coins: number, near: Goal | null): Rung | null {
  const rungs = ladder(kit, coins);
  const nearId = near && (near.kind === "piece" || near.kind === "front") ? near.id : null;
  const nearPrice = near && (near.kind === "piece" || near.kind === "front") ? near.price : 0;
  const rest = rungs.filter((r) => r.id !== nearId && r.price > Math.max(coins, nearPrice));
  const front = rest.find((r) => r.kind === "front");
  const far = rest.find((r) => r.price >= Math.max(nearPrice * 1.8, coins * 1.5));
  // the building is the milestone unless a showpiece sits closer to "a week or two away"
  if (front && (!far || front.price <= far.price * 2.5)) return front;
  return far ?? rest[rest.length - 1] ?? null;
}
