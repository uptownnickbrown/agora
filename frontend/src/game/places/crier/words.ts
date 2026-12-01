/* Plain words and painted pictures for the paper. No jargon, no emoji. */
import { BAND_NAME } from "../docks/words";
import type { Fishery, HarbourBand, ItemKind, LeadKind, StampId } from "./types";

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
  arrival: "Shop Row",
  purse: "The Guild Hall",
  wars: "The Market Wars",
  project: "The Lighthouse Fund",
  window: "Shop Row",
  ring: "The Auction Ring",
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
  wars: "/assets/ui/icon_banner.png",
  project: "/assets/ui/icon_lifering.png",
  window: "/assets/shopkit/window_box.webp",
  ring: "/assets/ui/bell.png",
};

/** The painting a story wears when the server did not name one. `at` is the focal point (object-position). */
export const KIND_SCENE: Partial<Record<ItemKind, { src: string; at: string }>> = {
  wars: { src: "/assets/events/market_wars.png", at: "50% 40%" },
  project: { src: "/assets/scenes/docks_water.webp", at: "92% 30%" },
  window: { src: "/assets/scenes/shop_row.webp", at: "50% 45%" },
  ring: { src: "/assets/scenes/auction_ring.webp", at: "60% 45%" },
};

/** Where a story's button takes you when the server sent no button of its own. */
export const KIND_GO: Partial<Record<ItemKind, { label: string; go: string }>> = {
  wars: { label: "See the race", go: "guild" },
  project: { label: "See the fund", go: "guild" },
  window: { label: "Visit Shop Row", go: "shop" },
  ring: { label: "To the Ring", go: "ring" },
};

/* A model likes Title Case. The server brings the lead back to sentence case,
   and so do we, in case a stored edition or an older server did not: "Bakers
   Rejoice As Bread Prices Climb" -> "Bakers rejoice as bread prices climb".
   Names (people, shops, houses) and the town's own proper nouns keep their capitals. */
const PROPER = new Set(["crown", "guild", "agora", "crier", "pip", "festival", "lantern", "docks", "i"]);
const PHRASE = /\b(Market Wars|Shop Row|Auction Ring|Market Square|Guild Hall|Lantern Festival)\b/g;
const GLUE = "\uE000";
const STOP = new Set(["the", "of", "and", "an", "at", "in", "on"]);
export function sentenceCase(text: string, names: string[] = []): string {
  const words = text.replace(PHRASE, (m) => m.replace(" ", GLUE)).split(/(\s+)/);
  const real = words.filter((w) => /\S/.test(w));
  if (real.length < 4) return text;
  const caps = real.slice(1).filter((w) => /^[A-Z][a-z'’-]*[,.:;!?]?$/.test(w)).length;
  if (caps < (real.length - 1) * 0.7) return text;
  const keep = new Set(names.flatMap((n) => n.split(/[\s']+/)).map((t) => t.toLowerCase().replace(/[^a-z]/g, "")).filter((t) => t.length > 1 && !STOP.has(t)));
  let first = true;
  return words.map((w) => {
    if (!/\S/.test(w)) return w;
    if (first) { first = false; return w.split(GLUE).join(" "); }
    if (w.includes(GLUE)) return w.split(GLUE).join(" ");
    const bare = w.toLowerCase().replace(/[^a-z]/g, "");
    if (!/^[A-Z][a-z'’-]*[,.:;!?]?$/.test(w) || PROPER.has(bare) || keep.has(bare) || /\d/.test(w)) return w;
    return w.toLowerCase();
  }).join("");
}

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

/* The four stamps are painted ink impressions (assets/ui/stamp_*): a laurel
   for "Hear, hear", a leaping fish for "Ha!", a lantern for "Well I never"
   and a coin for "Worth keeping". The tone is the ink each one is cut in. */
export const STAMP_ART: Record<StampId, string> = {
  cheer: "/assets/ui/stamp_laurel.png",
  laugh: "/assets/ui/stamp_fish.png",
  gasp: "/assets/ui/stamp_lantern.png",
  clip: "/assets/ui/stamp_coin.png",
};

export const STAMP_TONE: Record<StampId, string> = {
  cheer: "var(--forest)",
  laugh: "var(--sky-d)",
  gasp: "var(--rose)",
  clip: "var(--gold-d)",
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

/* ───────── the harbour, in the Docks' own words ───────── */

/** The same bands the harbourmaster uses (services/fun.harbour_band). */
export const bandOf = (share: number): HarbourBand => (share >= 0.7 ? "teeming" : share >= 0.45 ? "steady" : share >= 0.25 ? "thinning" : share >= 0.1 ? "scarce" : "bare");

/** "Teeming", "Steady"...: the label the Docks pill and gauge show. */
export const bandName = (f: Fishery): string => BAND_NAME[f.band];

/** "Rising" / "Falling" / "Holding", as the Docks gauge says it. */
export const harbourDrift = (f: Fishery): string => (f.delta_pct >= 1.5 ? "Rising" : f.delta_pct <= -1.5 ? "Falling" : "Holding");

/** "12 hours", "about 40 minutes": how long until the presses roll. */
export function untilPress(secs: number | null | undefined): string | null {
  if (secs == null || !(secs > 0)) return null;
  const m = Math.round(secs / 60);
  if (m < 5) return "a few minutes";
  if (m < 90) return `about ${Math.round(m / 5) * 5} minutes`;
  // rounded down, so it agrees with "Closes in 9h" on the Today card
  const h = Math.floor(m / 60);
  return `about ${h} hours`;
}
