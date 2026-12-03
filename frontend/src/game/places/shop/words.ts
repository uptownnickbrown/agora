/* Plain words for goods, customers and perks. No jargon lives here. */
import type { CustomerType, Perks, Perk } from "./types";

const GOODS: Record<string, [name: string, one: string, many: string]> = {
  bread: ["Bread", "loaf", "loaves"],
  flour: ["Flour", "sack", "sacks"],
  // one unit word per good, the same one the Market lane and the Workshop use
  grain: ["Grain", "sack", "sacks"],
  wool: ["Wool", "fleece", "fleeces"],
  cloth: ["Cloth", "bolt", "bolts"],
  garments: ["Garments", "garment", "garments"],
  fish: ["Fish", "fish", "fish"],
  wood: ["Wood", "bundle", "bundles"],
  lumber: ["Lumber", "plank", "planks"],
  ore: ["Ore", "lump", "lumps"],
  iron: ["Iron", "bar", "bars"],
  tools: ["Tools", "tool", "tools"],
  herbs: ["Herbs", "bunch", "bunches"],
  medicine: ["Medicine", "vial", "vials"],
  glowdye: ["Glowdye", "jar", "jars"],
  tapestries: ["Tapestries", "tapestry", "tapestries"],
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const goodName = (id: string) => GOODS[id]?.[0] ?? cap(id.replace(/_/g, " "));
export const unit = (id: string, n = 1) => (GOODS[id] ? GOODS[id][n === 1 ? 1 : 2] : n === 1 ? "one" : "of them");
/** "3 loaves", "1 fleece" */
export const count = (id: string, n: number) => `${n} ${GOODS[id] ? unit(id, n) : goodName(id).toLowerCase()}`;
export const goodIcon = (id: string) => `/assets/goods/${id}.png`;

export const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
const TITLES = new Set(["mother", "father", "brother", "sister", "big", "old", "little", "young", "dusty", "mrs.", "mr.", "miss", "master", "mistress", "lord", "lady", "sir", "dame", "professor", "captain", "nan", "aunt", "uncle", "the"]);
/** What to call a townsperson in a sentence: "Marta", but "Mother Brioche" and "Big Osk" keep both words. */
export const folkName = (name: string) => (TITLES.has(firstName(name).toLowerCase()) ? name.trim() : firstName(name));

/** A customer's line, tidied: the Market stalls are plural and proper, and a sentence never starts lower-case. */
export function tidyLine(line: string): string {
  if (!line) return line;
  return line
    .replace(/\bthe market stalls (has|says|asks)\b/gi, (_m, v: string) => `the Market stalls ${v.toLowerCase() === "has" ? "have" : v.toLowerCase() === "says" ? "say" : "ask"}`)
    .replace(/\bthe market stalls\b/gi, "the Market stalls")
    .replace(/(^|[.!?]\s+)([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase());
}

/** Pip's question, tidied: the shopkeeper asked the price, the customer walked. */
export function tidyPrompt(prompt: string, names: string[]): string {
  const m = prompt.match(/^(.+?) asked ([\d,]+) for (.+?) and walked off to (.+?), who had it/);
  if (m && names.includes(m[1])) prompt = prompt.replace(m[0], `You asked ${m[2]} for ${m[3]} and ${m[1]} walked off to ${m[4]}, who had it`);
  return tidyLine(prompt);
}

export const TYPE_LABEL: Record<CustomerType, string> = {
  // "a regular" now means a face who comes back and remembers; an ordinary townsperson is a local
  regular: "Local",
  thrifty: "Penny-pincher",
  flush: "Big spender",
  shopper: "Shopping around",
  caravan: "Caravan trader",
};

/** The price step for a tag near `price`: small goods move by 1, dear ones by 5. */
export function stepFor(price: number): number {
  if (price < 30) return 1;
  if (price < 80) return 2;
  return 5;
}
export const snap = (v: number, step: number) => Math.max(step, Math.round(v / step) * step);

/* ───────── perks ───────── */

/** The most customers one rush can hold (18 on the older town; 24 once clock seconds bring closing-time customers). */
export let WALK_IN_CAP = 18;
export function setSeats(n: number) { WALK_IN_CAP = n; }
/** How many customers a rush will bring: ten, the walk-in perks, and one closing-time face for every five extra seconds. */
export const seatsFor = (p: Perks, stage5: boolean) => Math.min(stage5 ? 24 : 18, 10 + p.walk_ins + (stage5 ? Math.floor(Math.max(0, p.duration) / 5) : 0));
export const GRADE_NAME = ["Plain", "Fine", "Gilded"];

export interface PerkChip { key: keyof Perks; value: string; label: string; plus: boolean; minus: boolean }

/** Which headline number a piece's perk moves. */
export const PERK_KEY: Record<string, keyof Perks> = {
  walk_ins: "walk_ins", flush: "walk_ins", regulars: "walk_ins", returning: "walk_ins", caravan: "walk_ins", patience: "patience", duration: "duration",
  tip_pct: "tip_pct", tips: "tip_pct", streak_start: "streak_start", overnight_pct: "overnight_pct", overnight: "overnight_pct", charm: "charm", stretch_pct: "charm",
};

/** The headline chips: walk-ins, patience, rush length and charm always; with `all`, tips, overnight and streak when the shop has them.
    Against a `base`, a chip that moved is marked (a piece being tried on). */
export function perkChips(p: Perks, base?: Perks | null, all = false): PerkChip[] {
  // walk-ins are judged as the street will count them (never past the cap), so a wasted piece does not light the tile
  const seen = (q: Perks, key: keyof Perks) => (key === "walk_ins" ? Math.min(WALK_IN_CAP - 10, q.walk_ins) : q[key]);
  const mk = (key: keyof Perks, value: string, label: string): PerkChip => ({ key, value, label, plus: !!base && seen(p, key) > seen(base, key), minus: !!base && seen(p, key) < seen(base, key) });
  const chips = [
    // the street only holds so many: past the cap, another walk-in piece adds nobody
    mk("walk_ins", `${Math.min(WALK_IN_CAP, 10 + p.walk_ins)}`, 10 + p.walk_ins >= WALK_IN_CAP ? "full house" : "walk-ins"),
    mk("patience", p.patience ? `+${p.patience}s` : "steady", "patience"),
    mk("duration", `${60 + p.duration}s`, "open for"),
    mk("charm", p.charm ? `+${p.charm}%` : "plain", "charm"),
  ];
  if (all) {
    if (p.tip_pct || base?.tip_pct) chips.push(mk("tip_pct", `${p.tip_pct}%`, "tips"));
    if (p.overnight_pct || base?.overnight_pct) chips.push(mk("overnight_pct", `+${p.overnight_pct}%`, "overnight"));
    if (p.streak_start || base?.streak_start) chips.push(mk("streak_start", `${p.streak_start}`, "streak at"));
  }
  return chips;
}

/** What one piece does, in a short plain line. The server's own words win when it sends them. */
export function perkLine(perk: Perk | null | undefined, text?: string | null): string {
  if (text) return cap(text);
  if (!perk) return "For the look of it";
  const v = perk.value;
  switch (perk.kind) {
    case "walk_ins": return `+${v} walk-in${v === 1 ? "" : "s"} each rush`;
    case "flush": return `+${v} big spender${v === 1 ? "" : "s"}`;
    case "patience": return `Folks wait ${v}s longer`;
    case "duration": return `Open ${v}s longer`;
    case "charm": case "stretch_pct": return `Shoppers stretch ${v}% further`;
    case "caravan": return `+${v} caravan trader${v === 1 ? "" : "s"}`;
    case "streak_start": return `Streaks start at ${v}`;
    case "tip_pct": case "tips": return `Happy folk tip ${v}%`;
    case "overnight_pct": case "overnight": return `+${v}% sold overnight`;
    case "regulars": case "returning": return `+${v} returning regular${v === 1 ? "" : "s"}`;
    case "forecast": case "mood": return "Shows tomorrow's mood";
    default: return `${cap(perk.kind.replace(/_/g, " "))} +${v}`;
  }
}

export const FRONT_NAME: Record<string, string> = {
  front_base: "The humble front",
  front_fine: "The fine front",
  front_grand: "The grand front",
};
