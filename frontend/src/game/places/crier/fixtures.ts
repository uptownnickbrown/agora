/* The paper on fixtures: eight real editions (captured from a seeded class,
   see editions.data.ts) laid out as consecutive days, a few stamps already on
   them, and an in-memory server so the Lab can press stamps, flip pages and
   open the paper with no backend. */
import { RAW_EDITIONS } from "./editions.data";
import type { Cover, CoverList, CrierApi, Edition, StampId, StampResult, Tally } from "./types";
import { STAMP_IDS } from "./types";

export const FIXTURE_LATEST = 24;
/** raw capture -> the fixture day it plays (latest first) */
const ORDER = ["24", "23", "22", "19", "18", "16", "14", "10"];

const weekOf = (day: number) => Math.min(7, Math.floor(day / 7) + 1);
const tally = (counts: Partial<Record<StampId, number>>, mine: StampId | null = null): Tally => {
  const full = { cheer: 0, laugh: 0, gasp: 0, clip: 0, ...counts };
  return { counts: full, total: STAMP_IDS.reduce((n, id) => n + full[id], 0), mine };
};

function build(): Record<number, Edition> {
  const out: Record<number, Edition> = {};
  ORDER.forEach((key, i) => {
    const day = FIXTURE_LATEST - i;
    const raw = JSON.parse(JSON.stringify(RAW_EDITIONS[key]));
    raw.day = day; raw.no = day; raw.week = weekOf(day);
    raw.dateline = `Market Day ${day}, Week ${raw.week}`;
    raw.nav = { prev: i < ORDER.length - 1 ? day - 1 : null, next: i > 0 ? day + 1 : null, latest: FIXTURE_LATEST };
    out[day] = raw as Edition;
  });
  const latest = out[FIXTURE_LATEST];
  (latest as any).teaser = { kind: "festival", title: "The Lantern Festival opens tomorrow", detail: "Revelers will want bread and wool. Stock up before they do.", art: "events/festival", in_days: 1 };
  (out[FIXTURE_LATEST - 1] as any).teaser = { kind: "none", title: "Nothing scheduled for tomorrow", detail: "But the market has been known to surprise people. Check the board before the doors open.", art: null, in_days: 1 };
  latest.stamps.by_item = {
    lead: tally({ cheer: 7, laugh: 3, gasp: 1 }),
    i1: tally({ laugh: 4, gasp: 2 }),
    i2: tally({ cheer: 2, clip: 1 }),
    i4: tally({ gasp: 5 }),
  };
  out[FIXTURE_LATEST - 2].stamps.by_item = { lead: tally({ cheer: 11, laugh: 6, clip: 2 }), i1: tally({ cheer: 3 }) };
  return out;
}

/** A pretend quiet day: the same page with a quiet-day lead (no scripted painting, no mover). */
export function quietEdition(base: Edition): Edition {
  const e: Edition = JSON.parse(JSON.stringify(base));
  e.lead = {
    kind: "quiet", headline: "All calm on the cobbles", scripted: false, polished: false, art: null, good: "bread",
    lede: "22 deals struck, 90 goods moved and not a single scandal. The prices below are ones you could set a clock by.",
    body: ["Bread was the busiest good, with 14 changing hands and a close at 152 coppers.", "The day's prices are in the table below, for those who like their quiet in numbers."],
  };
  e.items = e.items.filter((i) => i.kind !== "mover").slice(0, 3);
  e.prices = e.prices.map((p) => ({ ...p, delta: 0, dir: "flat" as const, pct: 0, prev: p.close, trail: p.trail.map(() => p.close) }));
  return e;
}

/** A pretend first morning: the press has nothing to print yet. */
export const EMPTY_LIST: CoverList = { latest: null, covers: [], kinds: [] };

function cover(e: Edition, stamps: number): Cover {
  return { day: e.day, no: e.no, week: e.week, dateline: e.dateline, headline: e.lead.headline, lede: e.lead.lede, kind: e.lead.kind, art: e.lead.art, good: e.lead.good, items: e.items.length, stamps };
}

let world: Record<number, Edition> | null = null;
let blank = false;
const fresh = () => (world ??= build());

export function resetMockCrier(opts: { empty?: boolean; quiet?: boolean; slow?: number; polish?: boolean } = {}) {
  world = build();
  blank = !!opts.empty;
  polishing = !!opts.polish;
  opened = false;
  if (opts.quiet) world[FIXTURE_LATEST] = quietEdition(world[FIXTURE_LATEST]);
  slowMs = opts.slow ?? 0;
}

let slowMs = 0;
let polishing = false;
let opened = false;
const wait = (ms = slowMs) => new Promise<void>((r) => setTimeout(r, ms));
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

/** The in-memory paper. Stamps behave like the server's: one per item, a different stamp swaps, the same one lifts. */
export function mockCrier(): CrierApi {
  const w = fresh();
  const read = (day: number): Edition => {
    const e = w[day];
    if (!e) throw new Error("no edition for that day");
    return clone(e);
  };
  return {
    list: async (limit) => {
      await wait();
      if (blank) return EMPTY_LIST;
      const days = Object.keys(w).map(Number).sort((a, b) => b - a).slice(0, limit);
      return { latest: days[0] ?? null, covers: days.map((d) => cover(w[d], Object.values(w[d].stamps.by_item).reduce((n, t) => n + t.total, 0))), kinds: w[days[0]]?.stamps.kinds ?? [] };
    },
    get: async (day) => {
      await wait();
      const e = read(day);
      // the optional rewrite lands after the paper has been opened
      if (polishing && opened && day === FIXTURE_LATEST) {
        e.lead = { ...e.lead, polished: true, headline: "Bread climbs past 270, and nobody is blinking", lede: "Up from 154 yesterday, and the whole square suddenly has opinions about loaves." };
        e.polished = true;
      }
      return e;
    },
    open: async (day) => { await wait(); if (day === FIXTURE_LATEST) opened = true; return read(day); },
    stamp: async (day, item, stamp): Promise<StampResult> => {
      await wait(120);
      const e = w[day];
      if (!e) throw new Error("There is no edition for that day.");
      const t = e.stamps.by_item[item] ?? tally({});
      const was = t.mine;
      if (was) t.counts[was] = Math.max(0, t.counts[was] - 1);
      const removed = was === stamp;
      t.mine = removed ? null : stamp;
      if (!removed) t.counts[stamp] += 1;
      t.total = STAMP_IDS.reduce((n, id) => n + t.counts[id], 0);
      e.stamps.by_item[item] = t;
      return { day, item, stamp: removed ? null : stamp, removed, ...clone(t) };
    },
  };
}
