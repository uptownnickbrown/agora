/* Plain words and painted pictures for the paper. No jargon, no emoji. */
import type { ItemKind, LeadKind, StampId } from "./types";

/** The little line above a story, the way a paper sections itself. */
export const KICKER: Record<ItemKind, string> = {
  rush: "The Rush",
  sellout: "Sold out",
  rank: "New rank",
  undercut: "Sharp pencil",
  fishery: "The Docks",
  houses: "The Houses",
  mover: "The Market",
  works: "The Workshops",
  busy: "The Square",
  plain: "Around Town",
};

/** A painted icon for stories that are about a thing, not a person. */
export const KIND_ICON: Partial<Record<ItemKind, string>> = {
  rank: "/assets/ui/icon_medal_gold.png",
  fishery: "/assets/ui/icon_lifering.png",
  houses: "/assets/ui/icon_banner.png",
  works: "/assets/ui/icon_mallet.png",
  busy: "/assets/ui/icon_scale.png",
  plain: "/assets/ui/icon_book.png",
  mover: "/assets/ui/icon_scale.png",
};

/** Resolve a server art slot ("events/festival", "scenes/docks_water") to a file. */
export function artUrl(slot: string | null | undefined): string | null {
  if (!slot) return null;
  if (/^(https?:)?\//.test(slot)) return slot;
  if (/\.(png|webp|jpe?g)$/.test(slot)) return `/assets/${slot}`;
  return `/assets/${slot}.${slot.startsWith("events/") ? "png" : "webp"}`;
}

/** The painting a lead wears when the story has none of its own. */
export function leadArt(kind: LeadKind, slot: string | null): string {
  return artUrl(slot) ?? (kind === "quiet" ? "/assets/scenes/fields.webp" : kind === "mover" ? "/assets/scenes/market_lane.webp" : "/assets/scenes/guild_hall.webp");
}

export const STAMP_TONE: Record<StampId, string> = {
  cheer: "var(--forest)",
  laugh: "var(--gold-d)",
  gasp: "var(--rose)",
  clip: "var(--sky-d)",
};

/** What the rubber stamp says when it lands on a story. */
export const STAMP_MARK: Record<StampId, string> = {
  cheer: "Hear, hear",
  laugh: "Ha!",
  gasp: "Well I never",
  clip: "Worth keeping",
};

export const DEFAULT_KINDS = [
  { id: "cheer", label: "Hear, hear", hint: "I am glad of it" },
  { id: "laugh", label: "Ha!", hint: "That made me smile" },
  { id: "gasp", label: "Well I never", hint: "I did not see that coming" },
  { id: "clip", label: "Worth keeping", hint: "Clip this for later" },
] as const;

export const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

/** "Day 21" for the arrows either side of the dateline. */
export const dayLabel = (day: number | null | undefined) => (day == null ? "" : `Day ${day}`);
