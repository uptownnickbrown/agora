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
  patron: "The Patrons' Wall",
  prize: "Prize cart",
  order: "The Caravan",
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
  wars: "/assets/ui/icon_wars.png",
  project: "/assets/ui/icon_lighthouse.png",
  window: "/assets/shopkit/window_box.webp",
  ring: "/assets/ui/bell.png",
  patron: "/assets/ui/plaque_hub.png",
  prize: "/assets/ui/bell.png",
  order: "/assets/ui/crate_2.png",
};

/** The painting a story wears when the server did not name one. `at` is the focal point (object-position). */
export const KIND_SCENE: Partial<Record<ItemKind, { src: string; at: string }>> = {
  wars: { src: "/assets/events/market_wars.png", at: "50% 40%" },
  project: { src: "/assets/events/lighthouse_fund.png", at: "50% 45%" },
  window: { src: "/assets/scenes/shop_row.webp", at: "50% 45%" },
  ring: { src: "/assets/scenes/auction_ring.webp", at: "60% 45%" },
  prize: { src: "/assets/scenes/auction_ring.webp", at: "60% 45%" },
  order: { src: "/assets/scenes/caravan_camp.webp", at: "50% 50%" },
  patron: { src: "/assets/scenes/guild_hall.webp", at: "50% 50%" },
};

/** Where a story's button takes you when the server sent no button of its own. */
export const KIND_GO: Partial<Record<ItemKind, { label: string; go: string }>> = {
  wars: { label: "See the race", go: "guild?room=houses" },
  project: { label: "See the fund", go: "guild?room=lighthouse" },
  window: { label: "Visit Shop Row", go: "shop" },
  ring: { label: "To the Ring", go: "ring" },
  prize: { label: "To the Ring", go: "ring" },
  order: { label: "To the Caravan", go: "caravan" },
  patron: { label: "See the Wall", go: "guild?room=patrons" },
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
  // a glued proper phrase ("Market Wars") counts as one capitalised word
  const caps = real.slice(1).filter((w) => w.includes(GLUE) || /^[A-Z][a-z'’-]*[,.:;!?]?$/.test(w)).length;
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

/* ───────── tidy type: the last pass over every line the paper prints ─────────
   Big numbers get their commas (1,988, not 1988), a good whose name is plural
   takes a plural verb ("Tools soar", not "Tools soars") and a singular count
   ("1 garment", "every garment sold"), and a stray double full stop is set right. */
const PLURAL_ONE: Record<string, string> = { tools: "tool", garments: "garment", tapestries: "tapestry", herbs: "bunch of herbs" };
const PLURAL_RE = "(tools|garments|tapestries|herbs)";
const VERBS = "soars|climbs|edges|jumps|leaps|slips|falls|drops|tumbles|rises|sinks|crashes|dips|slides|holds|is|has|goes|does|surges|sags|slumps|recovers|rallies|stays|sits|creeps|eases|firms|softens|plunges|spikes|doubles|halves";
const VERB_PLURAL: Record<string, string> = { is: "are", has: "have", goes: "go", does: "do", rallies: "rally" };
const plainVerb = (v: string): string => {
  const low = v.toLowerCase();
  const out = VERB_PLURAL[low] ?? (/(sh|ch|ss|x)es$/.test(low) ? low.slice(0, -2) : low.slice(0, -1));
  return v[0] === v[0].toUpperCase() ? out.charAt(0).toUpperCase() + out.slice(1) : out;
};
export function tidy(text: string): string {
  if (!text) return text;
  return text
    .replace(/(^|[^\d,.])(\d{4,})(?![\d,]|\.\d)/g, (_m, pre, n) => `${pre}${fmt(Number(n))}`)
    .replace(new RegExp(`\\b1 ${PLURAL_RE}\\b`, "gi"), (_m, g) => `1 ${PLURAL_ONE[g.toLowerCase()]}`)
    .replace(new RegExp(`\\b(every|each) ${PLURAL_RE}\\b`, "gi"), (_m, w, g) => `${w} ${PLURAL_ONE[g.toLowerCase()]}`)
    .replace(new RegExp(`\\b${PLURAL_RE} (${VERBS})\\b`, "gi"), (_m, g, v) => `${g} ${plainVerb(v)}`)
    .replace(/([^.])\.\.(?!\.)/g, "$1.")
    .replace(/\s+—\s+/g, ": ");
}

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

/* ───────── the Market Wars, said for the stage they are at ───────── */

/** What scores in the Wars. Coppers never do: say so every time, because the old line said the opposite. */
export const WARS_SCORE = "Renown, rush stars, errands, good calls and fish put back score for your house. Coppers don't.";

/** The Wars' status, from /tournament if it has been read, else from a headline ("...conclude", "...begin"). */
export function warsStage(wars: { status?: string | null } | null | undefined, title?: string | null): "before" | "on" | "over" {
  const t = (title ?? "").toLowerCase();
  if (wars?.status === "over" || /\b(conclude|concluded|are over|ended|end in a dead heat|triumphant|take the wars|takes the wars)\b/.test(t)) return "over";
  if (wars?.status === "active") return "on";
  if (/\bbegin/.test(t)) return "on";
  return wars?.status === "idle" ? "before" : "on";
}

/** "What this means for you" under any Wars news, true at the start, in the middle and after the last bell.
    Pure (no store), so the dawn card and the event card can use it too: pass GET /tournament (or null) and the card's title. */
export function warsMeans(wars: any, title?: string | null): string {
  const stage = warsStage(wars, title);
  const pts = typeof wars?.me?.points === "number" ? wars.me.points : null;
  if (stage === "over") {
    return pts != null && pts > 0
      ? `The Wars are over. Your ${fmt(pts)} points are in the Guild's books.`
      : "The Wars are over, and the Guild has closed its books. Coppers go back to being just coppers.";
  }
  if (stage === "before") {
    const inDays = Number(wars?.starts?.in_days);
    const when = inDays === 1 ? "tomorrow" : inDays > 1 ? `in ${inDays} days` : "soon";
    return `The Market Wars start ${when}. Renown, rush stars, errands, good calls and fish put back will score for your house. Coppers won't.`;
  }
  return pts != null && pts > 0 ? `${WARS_SCORE} You have put ${fmt(pts)} on the board so far.` : WARS_SCORE;
}

/* ───────── the lighthouse that nearly was ───────── */

const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
  "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
/** 20 -> "twenty", 47 -> "forty-seven"; past 99 it stays a number. */
export function countWord(n: number): string {
  const v = Math.round(n);
  if (v < 0 || v > 99) return fmt(v);
  if (v < 20) return SMALL[v];
  return TENS[Math.floor(v / 10)] + (v % 10 ? `-${SMALL[v % 10]}` : "");
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One of each good, the way you would ask for it at a counter. */
const ONE_OF: Record<string, string> = {
  bread: "a loaf of bread", fish: "a fish", grain: "a sack of grain", herbs: "a bunch of herbs", ore: "a lump of ore",
  wood: "an armful of wood", wool: "a fleece", cloth: "a bolt of cloth", flour: "a bag of flour", iron: "a bar of iron",
  lumber: "a plank", medicine: "a bottle of medicine", garments: "a new coat", glowdye: "a pot of glowdye",
  tapestries: "a tapestry", tools: "a hammer",
};

/** How short, said so it stings: "Twenty coppers." and "One more gift the size of a loaf of bread would have lit it."
    The good is the cheapest one on that day's price table that would have covered the gap. Null when the gap was not close. */
export function nearMiss(remaining: number, target: number, prices: { good: string; close: number }[]): { head: string; size: string | null } | null {
  if (!(remaining > 0) || !(target > 0) || remaining / target > 0.1) return null;
  const head = `${cap(countWord(remaining))} ${remaining === 1 ? "copper" : "coppers"}`;
  const fit = prices.filter((p) => ONE_OF[p.good] && p.close >= remaining).sort((a, b) => a.close - b.close)[0];
  return { head, size: fit ? ONE_OF[fit.good] : null };
}
