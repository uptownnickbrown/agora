/* Market Square: spells of weather, crowds and Crown decrees, and above all
   the day one of them ENDS. The server says what is in force today
   (`world.conditions`, and the tags on each good); it does not say what
   stopped being in force this morning, and that is the day prices move with
   "nothing in the news". So the market keeps a small memory of every spell it
   has seen (per device, per world) and reads its ending as news with the same
   weight as its beginning.

   If the server ever sends the ending itself (a condition with `ended_day`,
   or a tag like `drought_over`), that is believed first. */
import { downstreamOf } from "./logic";

export interface Condition {
  kind: string; title?: string; goods?: string[];
  since_day?: number | null; until_day?: number | null;
  /** not sent today; honoured when it is */
  ended_day?: number | null;
}
export interface Tagged { id: string; tags: string[] }

/** One spell that is over: the tag it wore, the goods it sat on, the first day without it. */
export interface Ended { tag: string; goods: string[]; day: number }

/** world.conditions kinds, as the tags the board already speaks. */
const KIND_TAG: Record<string, string> = {
  festival: "festival", boom: "festival", slump: "lull", drought: "drought", glut: "bumper",
  ceiling: "ceiling", floor: "floor", tax: "tax", subsidy: "subsidy",
};
const KNOWN = new Set(Object.values(KIND_TAG));
/** How long an ending stays news: the morning it happens and the day after. */
const NEWS_DAYS = 1;

type Mem = Record<string, { seen: number; until?: number | null }>;
const keyOf = (wid: string) => `a2_mk_spells_${wid}`;
function read(wid: string): Mem {
  try { const m = JSON.parse(localStorage.getItem(keyOf(wid)) ?? "{}"); return m && typeof m === "object" ? m : {}; } catch { return {}; }
}
function write(wid: string, m: Mem) {
  try { localStorage.setItem(keyOf(wid), JSON.stringify(m)); } catch { /* a private window: the market simply forgets */ }
}

/** Every (tag, good) pair in force today, as far as the caller can see. */
function active(conds: Condition[] | undefined, goods: Tagged[] | undefined): Map<string, number | null> {
  const on = new Map<string, number | null>();
  for (const c of conds ?? []) {
    const tag = KIND_TAG[c.kind];
    if (!tag || c.ended_day != null) continue;
    for (const g of c.goods ?? []) on.set(`${tag}|${g}`, c.until_day ?? null);
  }
  for (const g of goods ?? []) {
    for (const t of g.tags) if (KNOWN.has(t) && !on.has(`${t}|${g.id}`)) on.set(`${t}|${g.id}`, null);
  }
  return on;
}

/** Remember what is in force today. Cheap enough to call on every read. */
export function noteSpells(wid: string | null, day: number | null | undefined, conds: Condition[] | undefined, goods?: Tagged[]) {
  if (!wid || day == null) return;
  const on = active(conds, goods);
  const mem = read(wid);
  let dirty = false;
  for (const [k, until] of on) {
    const was = mem[k];
    if (!was || was.seen !== day || (until != null && was.until !== until)) {
      mem[k] = { seen: day, until: until ?? was?.until ?? null };
      dirty = true;
    }
  }
  // forget what ended long ago, and anything from a later day than today (the world was reset)
  for (const k of Object.keys(mem)) {
    if (on.has(k)) continue;
    const m = mem[k];
    if (m.seen > day || day - endDay(m, day) > NEWS_DAYS + 2) { delete mem[k]; dirty = true; }
  }
  if (dirty) write(wid, mem);
}
const endDay = (m: { seen: number; until?: number | null }, day: number) =>
  (m.until != null && m.until >= m.seen && m.until < day ? m.until + 1 : m.seen + 1);

/** The spells that ended this morning or yesterday. `goods` must be everything
    the caller can see today (the whole board, or one lane): a pair only counts
    as over when it is known not to be in force. */
export function endedSpells(wid: string | null, day: number | null | undefined, conds: Condition[] | undefined, goods: Tagged[]): Ended[] {
  if (!wid || day == null) return [];
  const on = active(conds, goods);
  const visible = new Set(goods.map((g) => g.id));
  const by = new Map<string, Ended>();
  const add = (tag: string, good: string, d: number) => {
    if (day - d > NEWS_DAYS || d > day) return;
    const e = by.get(tag);
    if (!e) by.set(tag, { tag, goods: [good], day: d });
    else { if (!e.goods.includes(good)) e.goods.push(good); e.day = Math.max(e.day, d); }
  };
  // the server's own word, when it gives it
  for (const c of conds ?? []) {
    const tag = KIND_TAG[c.kind];
    if (tag && c.ended_day != null) for (const g of c.goods ?? []) if (!on.has(`${tag}|${g}`)) add(tag, g, c.ended_day);
  }
  for (const g of goods) {
    for (const t of g.tags) if (t.endsWith("_over") && KNOWN.has(t.slice(0, -5))) add(t.slice(0, -5), g.id, day);
  }
  // what this device remembers
  const mem = read(wid);
  for (const [k, m] of Object.entries(mem)) {
    if (on.has(k) || m.seen >= day) continue;
    const [tag, good] = k.split("|");
    if (!visible.has(good)) continue;
    add(tag, good, endDay(m, day));
  }
  return Array.from(by.values()).sort((a, b) => b.day - a.day);
}

/** The tags an ending adds to a good's card: on the goods it sat on, and (for
    a spell that changed how much was coming in) on everything made from them. */
export function overTagsFor(good: string, ended: Ended[]): string[] {
  const out: string[] = [];
  for (const e of ended) {
    const reach = e.tag === "drought" || e.tag === "bumper" ? e.goods.concat(e.goods.flatMap(downstreamOf)) : e.goods;
    if (reach.includes(good)) out.push(`over:${e.tag}`);
  }
  return out;
}

/** Everything an ending touches, in chain order: the goods themselves, then what is made from them. */
export function reachOf(e: Ended): string[] {
  const all = e.tag === "drought" || e.tag === "bumper" ? e.goods.concat(e.goods.flatMap(downstreamOf)) : e.goods.slice();
  return all.filter((g, i) => all.indexOf(g) === i);
}

/** Has this device already made a fuss about this ending? (The card stays; the fanfare plays once.) */
export function firstSight(wid: string | null, e: Ended): boolean {
  if (!wid) return false;
  const k = `a2_mk_overseen_${wid}`;
  const id = `${e.tag}:${e.day}`;
  try {
    if (localStorage.getItem(k) === id) return false;
    localStorage.setItem(k, id);
    return true;
  } catch { return false; }
}
