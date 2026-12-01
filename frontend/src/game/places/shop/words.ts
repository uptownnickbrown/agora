/* Plain words for goods, customers and perks. No jargon lives here. */
import type { CustomerType, Perks, Perk } from "./types";

const GOODS: Record<string, [name: string, one: string, many: string]> = {
  bread: ["Bread", "loaf", "loaves"],
  flour: ["Flour", "sack", "sacks"],
  grain: ["Grain", "sheaf", "sheaves"],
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
  medicine: ["Medicine", "bottle", "bottles"],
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

export const TYPE_LABEL: Record<CustomerType, string> = {
  regular: "Regular",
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

export interface PerkChip { key: keyof Perks; value: string; label: string; plus: boolean }

/** The four headline chips of the wardrobe (walk-ins, patience, rush length, charm). */
export function perkChips(p: Perks, base?: Perks | null): PerkChip[] {
  const up = (k: keyof Perks) => !!base && p[k] > base[k];
  return [
    { key: "walk_ins", value: `${10 + p.walk_ins}`, label: "walk-ins", plus: up("walk_ins") },
    { key: "patience", value: p.patience ? `+${p.patience}s` : "steady", label: "patience", plus: up("patience") },
    { key: "duration", value: `${60 + p.duration}s`, label: "open for", plus: up("duration") },
    { key: "charm", value: p.charm ? `+${p.charm}` : "plain", label: "charm", plus: up("charm") },
  ];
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
