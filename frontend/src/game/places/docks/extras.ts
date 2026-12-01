/* The small extras that make a cast worth repeating:

   - Things that are not fish. A miss either lets the fish swim off or hauls up
     a painted piece of junk for the shelf in the catch book. Which one is
     picked here from the server's flavour line, never the same twice running.
   - Weight stars. One star for landing a species, a second and a third for a
     heavy one, so the book has a chase after the eighth fish.
   - Form. A clean cast and a clean strike make a "textbook" catch. It changes
     the splash and the stamp on the card; the harbour still picks the fish.

   The shelf and the form tally live on this device until the server keeps them
   (see the backend requests in the docks progress log). */
import type { CastResult } from "./types";

export interface JunkItem { id: string; name: string; art: string; line: string; /** said the second time, the third, and so on round */ again: string[]; /** how often the harbour gives it up: 5 common, 1 rare */ odds?: number }

export const JUNK: JunkItem[] = [
  { id: "old_boot", name: "A Remarkably Old Boot", art: "/assets/fish/old_boot.webp",
    line: "A boot. A remarkably old boot. It has seen things.",
    again: ["Another boot. Somewhere a one-legged sailor is doing well.", "This one has a tenant. You apologise and evict a crab.", "A left boot again. The harbour is keeping the right ones."] },
  { id: "seaweed", name: "Philosophically Interesting Seaweed", art: "/assets/fish/seaweed.webp",
    line: "Seaweed. It raises questions and answers none.",
    again: ["More seaweed. The questions remain.", "This clump has opinions about your knots.", "Seaweed again. It is starting to feel personal."] },
  { id: "soggy_crate", name: "A Soggy Crate", art: "/assets/ui/crate_1.png", odds: 5,
    line: "Somebody's shipment never arrived. Now you know why.", again: ["Empty again. The rope is nice, though."] },
  { id: "lost_letter", name: "A Letter That Never Arrived", art: "/assets/ui/letter_sealed.png", odds: 4,
    line: "The seal held. The ink did not.", again: ["Another one. The harbour post is not to be trusted."] },
  { id: "damp_feather", name: "A Suspicious Feather", art: "/assets/ui/feather_1.png", odds: 4,
    line: "Grey, smug and slightly damp. Pip denies everything.", again: ["Pip continues to deny everything."] },
  { id: "life_ring", name: "A Lost Life Ring", art: "/assets/ui/icon_lifering.png", odds: 3,
    line: "It floated all this way just to be caught by you.", again: ["Somebody on that ship should be counting these."] },
  { id: "bottle", name: "A Bottle With No Message", art: "/assets/ui/icon_flask.png", odds: 3,
    line: "Corked tight, and nothing inside worth reading.", again: ["Still no message. Somebody out there is very shy."] },
  { id: "shop_bell", name: "A Slightly Drowned Shop Bell", art: "/assets/ui/bell.png", odds: 2,
    line: "It still rings. Down there, nobody came.", again: ["Another bell. Somewhere a shop is very quiet."] },
  { id: "festival_mask", name: "A Festival Mask, Still Smiling", art: "/assets/ui/icon_mask.png", odds: 1,
    line: "It has been smiling at the fish since the last festival.", again: ["It is still smiling. It knows something."] },
];

/** The odd finds past the boot and the weed: common ones turn up first, the mask hardly ever. */
function oddFind(h: number, not = ""): JunkItem {
  const pool = JUNK.slice(2).filter((j) => `junk:${j.id}` !== not).flatMap((j) => Array<JunkItem>(j.odds ?? 1).fill(j));
  return pool[h % pool.length];
}

const AWAY = [
  "Something enormous inspects your bait, and declines.",
  "A single indignant bubble surfaces. Nothing else.",
  "It took the bait and left the hook. Professional work.",
  "A nibble, a think, a polite no.",
  "It looked you in the eye, and it was not impressed.",
  "The hook comes back bare. The fish send their regards.",
];
const EMPTY = [
  "Not so much as a ripple. Where did they all go?",
  "The line comes up dry. The gulls look away politely.",
  "You can see the bottom. That is not a good sign.",
];

export type MissPlan =
  | { kind: "junk"; junk: JunkItem; line: string; fresh: boolean; count: number; found: number }
  | { kind: "away"; line: string }
  | { kind: "empty"; line: string };

/* ───────── what this device remembers ───────── */

interface Memory { junk: Record<string, number>; last: string; textbook: number; run: number; best: number }
const blank = (): Memory => ({ junk: {}, last: "", textbook: 0, run: 0, best: 0 });
const keyOf = (pid: string) => `a2_dk_${pid || "me"}`;

export function recall(pid: string): Memory {
  try {
    const raw = JSON.parse(localStorage.getItem(keyOf(pid)) || "null");
    if (!raw || typeof raw !== "object") return blank();
    const junk: Record<string, number> = {};
    for (const j of JUNK) { const n = Number(raw.junk?.[j.id]); if (n > 0) junk[j.id] = Math.floor(n); }
    return { junk, last: typeof raw.last === "string" ? raw.last : "", textbook: Number(raw.textbook) || 0, run: Number(raw.run) || 0, best: Number(raw.best) || 0 };
  } catch { return blank(); }
}
function keep(pid: string, m: Memory) {
  try { localStorage.setItem(keyOf(pid), JSON.stringify(m)); } catch { /* a private window: the shelf lasts for the visit */ }
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Decide what an empty cast looks like, and remember it so the next one differs. */
export function planMiss(c: CastResult, pid: string): MissPlan {
  const mem = recall(pid);
  const h = hash(c.catch_id || String(c.casts_today));
  const said = c.miss_flavor ?? "";
  let plan: MissPlan;
  const junkPlan = (j: JunkItem): MissPlan => {
    const had = mem.junk[j.id] ?? 0;
    return { kind: "junk", junk: j, line: had ? j.again[(had - 1) % j.again.length] : j.line, fresh: !had, count: had + 1, found: 0 };
  };
  const awayPlan = (skip: string): MissPlan => {
    const pool = AWAY.filter((l) => `away:${l}` !== skip);
    return { kind: "away", line: pool[h % pool.length] };
  };
  if (c.harbour.band === "bare" || EMPTY.includes(said)) {
    const pool = EMPTY.filter((l) => `empty:${l}` !== mem.last);
    plan = { kind: "empty", line: EMPTY.includes(said) && `empty:${said}` !== mem.last ? said : pool[h % pool.length] };
  } else if (/boot/i.test(said)) plan = junkPlan(JUNK[0]);
  else if (/seaweed/i.test(said)) plan = junkPlan(JUNK[1]);
  else plan = AWAY.includes(said) ? { kind: "away", line: said } : awayPlan(mem.last);
  // Never the same thing twice running: a second boot becomes a fish that swam
  // off, and a second fish that swam off becomes something hauled up instead.
  const keyFor = (p: MissPlan) => (p.kind === "junk" ? `junk:${p.junk.id}` : `${p.kind}:${p.line}`);
  if (plan.kind === "junk" && keyFor(plan) === mem.last) plan = awayPlan(mem.last);
  else if (plan.kind === "away" && mem.last.startsWith("away:")) plan = junkPlan(oddFind(h));
  mem.last = keyFor(plan);
  if (plan.kind === "junk") {
    mem.junk[plan.junk.id] = plan.count;
    plan.found = Object.keys(mem.junk).length;
  }
  keep(pid, mem);
  return plan;
}

/* ───────── form ───────── */

export type Form = "textbook" | "clean" | null;

/** Count a landed catch toward the textbook run. Returns the run it is now on. */
export function noteForm(pid: string, form: Form): { run: number; textbook: number; best: number } {
  const mem = recall(pid);
  if (form === "textbook") { mem.textbook += 1; mem.run += 1; mem.best = Math.max(mem.best, mem.run); }
  else mem.run = 0;
  keep(pid, mem);
  return { run: mem.run, textbook: mem.textbook, best: mem.best };
}

/* ───────── weight stars ───────── */

/** The weight range of each species (services/fun.SPECIES). Unknown fish still get their first star. */
const RANGE: Record<string, [number, number]> = {
  copper_minnow: [50, 250], reedgill: [200, 450], marketday_perch: [300, 650], ledger_carp: [500, 900],
  saltharbor_bream: [600, 1000], moonlit_pike: [800, 1300], dowager_flounder: [700, 1200], audit_eel: [900, 1500],
};
const round10 = (n: number) => Math.round(n / 10) * 10;
export function starMarks(id: string): { silver: number; gold: number } | null {
  const r = RANGE[id];
  if (!r) return null;
  return { silver: round10(r[0] + (r[1] - r[0]) * 0.6), gold: round10(r[0] + (r[1] - r[0]) * 0.9) };
}
/** 0 not landed, 1 landed, 2 a heavy one, 3 a whopper. */
export function starsOf(id: string, best: number): 0 | 1 | 2 | 3 {
  if (best <= 0) return 0;
  const m = starMarks(id);
  if (!m) return 1;
  return best >= m.gold ? 3 : best >= m.silver ? 2 : 1;
}
export const STAR_WORD = ["", "First star", "Second star", "Third star"] as const;
