/* The front page and the inside page.

   Testers read the first screen of the paper (because their shop was in it)
   and flicked past everything else. So the paper is now two pages:

   - the FRONT carries the lead, your own line (where you stand, and any story
     about you), one piece of the town's news, the Tavern's count and tomorrow's
     notice when something is really coming; it ends on "Turn the page", which
     says what is inside so there is a reason to turn it;
   - the INSIDE carries the rest of the stories and the tables.

   Also here: the lead is cleaned of what a story below already says (the
   server adds "Meanwhile wool closed at 12..." to a scripted beat while the
   Market story says the same), and a scripted beat with no words of its own
   ("A quiet spell falls over the market.") is told from the town's own
   conditions and that edition's prices.

   Pure: no store, no fetch. */
import { kindOfTitle, meansFor, type Cond, type EventKind } from "../../moments/events";
import type { GameState } from "../../types";
import type { Edition, Item, ItemKind, PriceRow } from "./types";
import { fmt } from "./words";

/** Which stories earn the front page, best first, after any story about you. */
const FRONT_RANK: ItemKind[] = ["wars", "project", "patron", "prize", "order", "rush", "sellout", "rank", "undercut", "window", "ring", "houses", "works", "busy", "plain", "mover", "fishery"];
const rankOf = (k: ItemKind) => { const i = FRONT_RANK.indexOf(k); return i < 0 ? FRONT_RANK.length : i; };

export type Split = {
  /** the stories on the front page (a story about you first) */
  front: Item[];
  /** the rest, in the server's order */
  inside: Item[];
  /** ids of the stories about you */
  mine: Set<string>;
};

/** Split the stories between the pages. `room` is how many stories the front page holds. */
export function splitStories(e: Edition, meId: string | null | undefined, room = 2): Split {
  const mine = new Set(e.items.filter((it) => !!meId && it.who?.player_id === meId).map((it) => it.id));
  const yours = e.items.filter((it) => mine.has(it.id)).slice(0, 1);
  const rest = e.items
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => !yours.includes(it))
    .sort((a, b) => rankOf(a.it.kind) - rankOf(b.it.kind) || a.i - b.i)
    .map(({ it }) => it);
  const front = [...yours, ...rest.slice(0, Math.max(0, room - yours.length))];
  const onFront = new Set(front.map((it) => it.id));
  return { front, inside: e.items.filter((it) => !onFront.has(it.id)), mine };
}

/* ───────── the lead, said once ───────── */

const lower = (s: string) => s.toLowerCase();

/** Drop what a story below already says, and give a wordless scripted beat its words. */
export function tidyLead(e: Edition, state: GameState | null): Edition {
  if (e.special) return e;
  const movers = e.items.filter((it) => it.kind === "mover" && it.good);
  const moverNames = movers.map((it) => lower(e.prices.find((p) => p.good === it.good)?.name ?? it.good ?? "")).filter(Boolean);
  let body = e.lead.body.filter((p) => {
    // "Meanwhile wool closed at 12 coppers, up 4 coppers on the day." when the Market story says it already
    if (!/closed at [\d,]+/i.test(p)) return true;
    return !moverNames.some((n) => lower(p).includes(n));
  });
  // a mover lead and a Market story about the same good: the story is the echo
  let items = e.items;
  if (e.lead.kind === "mover" && e.lead.good) items = items.filter((it) => !(it.kind === "mover" && it.good === e.lead.good));
  body = body.map((p) => p.replace(/^Meanwhile,?\s+(\w)/, (_m, c: string) => c.toUpperCase()));

  let means: string | null = e.eventMeans ?? null;
  if (e.lead.kind === "beat") {
    const kind = kindOfTitle(e.lead.headline);
    const cond = condOn(kind, e.day, e.lead.headline, state);
    if (!body.length) {
      const told = tellBeat(kind, cond, e.prices, state);
      if (told) body = [told];
    }
    // "what this means for you" is about now: only for last night's paper, while the thing is still in force
    const fresh = state?.world?.day != null && e.day >= state.world.day - 1;
    const inForce = !!cond && (cond.until_day == null || (state?.world?.day ?? 0) <= cond.until_day) && isLive(cond, state);
    if (fresh && inForce && TOLD_KINDS.includes(kind as EventKind)) means = meansFor(kind, cond, state) ?? null;
  }
  return { ...e, items, lead: { ...e.lead, body }, eventMeans: means };
}

const TOLD_KINDS: EventKind[] = ["slump", "boom", "drought", "glut", "tax", "subsidy", "soot_levy", "ceiling", "floor", "fishing_quota", "fishery_closed", "festival"];

const isLive = (c: Cond, state: GameState | null) => ((state?.world?.conditions ?? []) as Cond[]).includes(c);

/** The condition a beat on `day` is about: one that began that day, else the one in force of that kind. */
function condOn(kind: EventKind | null, day: number, title: string, state: GameState | null): Cond | null {
  if (!kind) return null;
  const live = ((state?.world?.conditions ?? []) as Cond[]).filter((c) => c.kind === kind);
  const ended = (((state?.world as any)?.ended_conditions ?? []) as Cond[]).filter((c) => c?.kind === kind);
  const all = [...live, ...ended];
  const t = lower(title);
  return all.find((c) => c.since_day === day)
    ?? all.find((c) => c.title && lower(c.title).replace(/[.!]+$/, "") === t.replace(/[.!]+$/, ""))
    ?? (live.length === 1 ? live[0] : null);
}

const goodNames = (goods: string[], prices: PriceRow[], state: GameState | null) =>
  goods.map((g) => prices.find((p) => p.good === g)?.name ?? state?.goods?.find((x) => x.id === g)?.name ?? g);

const andList = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** "Tools closed at 284, down 12, and garments at 184, up 16." */
export function closeLine(rows: PriceRow[]): string | null {
  if (!rows.length) return null;
  const bit = (p: PriceRow, i: number) => {
    const move = p.delta === 0 ? "level with the day before" : `${p.delta > 0 ? "up" : "down"} ${fmt(Math.abs(p.delta))}`;
    return `${i ? lower(p.name) : p.name} ${i ? "at" : "closed at"} ${fmt(p.close)}, ${move}`;
  };
  const bits = rows.map(bit);
  // "Tools closed at 284, down 96, and garments at 184, down 62." (each part has its own comma, so the list needs one too)
  return `${bits.length <= 1 ? bits.join("") : `${bits.slice(0, -1).join(", ")}, and ${bits[bits.length - 1]}`}.`;
}

/** One plain paragraph for a scripted beat that came with none: what it is, and what the prices did. */
function tellBeat(kind: EventKind | null, cond: Cond | null, prices: PriceRow[], state: GameState | null): string | null {
  const goods = cond?.goods ?? [];
  const names = goodNames(goods, prices, state).map(lower);
  const what = andList(names);
  const rows = goods.map((g) => prices.find((p) => p.good === g)).filter((p): p is PriceRow => !!p);
  const closes = closeLine(rows);
  const tail = closes ? ` ${closes}` : "";
  switch (kind) {
    case "slump":
      return what ? `Fewer folk came looking for ${what}, and the shops that make them felt it first: thinner queues, and tags cut to keep things moving.${tail}` : null;
    case "boom":
      return what ? `Visiting buyers came looking for ${what} and paid over the usual price. Anyone with a full shelf had a good day.${tail}` : null;
    case "drought":
      return what ? `${what.charAt(0).toUpperCase()}${what.slice(1)} is scarce, so everything made from it costs more to make.${tail}` : null;
    case "glut":
      return what ? `There is more ${what} about than the town can use, so it is cheap while it lasts.${tail}` : null;
    default:
      return null;
  }
}

/* ───────── what is inside ───────── */

export type Contents = { key: string; icon: { good?: string; art?: string }; text: string }[];

/** The list on the "Turn the page" button: each line a reason to turn it. */
export function contentsOf(e: Edition, inside: Item[], youPos: { pos: number; of: number; move: number } | null): Contents {
  const out: Contents = [];
  const n = inside.length;
  if (n) {
    const lead = inside[0];
    out.push({ key: "stories", icon: { art: "/assets/ui/icon_book.png" }, text: n === 1 ? `One more story: ${lead.headline}` : `${n} more stories, starting with ${lead.headline}` });
  }
  // the move worth turning for: big in coppers AND in share (wood 3 -> 4 is a third, and nobody cares), and not the lead's own good
  const weight = (p: PriceRow) => Math.abs(p.delta) * Math.abs(p.pct || (p.prev ? (p.delta / p.prev) * 100 : 0));
  const leadGood = e.lead.kind === "mover" ? e.lead.good : null;
  const big = [...e.prices].filter((p) => p.delta !== 0 && p.prev && p.good !== leadGood).sort((a, b) => weight(b) - weight(a))[0];
  if (big) out.push({ key: "prices", icon: { good: big.good }, text: `The Price Table: ${lower(big.name)} ${big.delta > 0 ? "up" : "down"} ${fmt(Math.abs(big.delta))}, and ${Math.max(0, e.prices.length - 1)} more` });
  else if (e.prices.length) out.push({ key: "prices", icon: { art: "/assets/ui/icon_scale.png" }, text: `The Price Table: ${e.prices.length} goods at the close` });
  if (e.wars) {
    const me = e.wars.rows.findIndex((r) => r.you);
    out.push({ key: "wars", icon: { art: "/assets/ui/icon_wars.png" }, text: me >= 0 ? `The Market Wars: ${e.wars.rows[me].house.short} ${ordinal(me + 1)} of ${e.wars.rows.length}` : "The Market Wars, in points" });
  }
  if (youPos) out.push({ key: "table", icon: { art: "/assets/ui/icon_medal_gold.png" }, text: `The Merchants' Table: you are ${ordinal(youPos.pos)} of ${youPos.of}${youPos.move > 0 ? `, up ${youPos.move}` : youPos.move < 0 ? `, down ${-youPos.move}` : ""}` });
  if (e.fishery) out.push({ key: "harbour", icon: { good: "fish" }, text: `The Harbour: ${e.fishery.pct}% full` });
  return out;
}

export const ordinal = (n: number) => {
  const v = n % 100;
  return `${n}${v >= 11 && v <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`;
};

/** Where you stand in this edition's table: your row, or the "you" line under the top five. */
export function standingOf(e: Edition): { pos: number; of: number; move: number; worth: number } | null {
  const row = e.standings.merchants.find((m) => m.you);
  const of = e.standings.of || e.standings.you?.of || e.standings.merchants.length;
  if (row) return { pos: row.pos, of, move: row.move, worth: row.net_worth };
  if (e.standings.you) return { pos: e.standings.you.pos, of: e.standings.you.of || of, move: 0, worth: e.standings.you.net_worth };
  return null;
}
