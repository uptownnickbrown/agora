/* Tells: the small visible cues a customer gives off. The server deals them
   (services/rushfolk.py) and they are noisy on purpose; this file only knows
   how to SHOW one (which prop sits by the customer's hand, how they stand) and
   what to say when a push goes wrong. Nothing here knows a purse: every
   function reads the public tell and nothing else.

   The banks are kept here too, for the two places that deal customers on this
   device: the Lab's mock shop and the dry run (where the reveal has already
   shown every budget, so the cues can be honest). */
import type { Customer, Tell } from "./types";

export const ROOM = ["tight", "some", "plenty", "deep"] as const;
export type Room = (typeof ROOM)[number] | "blank";

export const PURSE_TELLS: Record<Room, [string, string][]> = {
  tight: [["counting_coins", "Counts the coppers out one at a time."], ["fist_of_coins", "Has the exact coins ready in one fist."], ["purse_clutched", "Holds the purse shut with both hands."]],
  some: [["weighing_purse", "Weighs the purse in one hand, thinking."], ["second_look", "Looks at the tag, then at the purse, then at the tag."]],
  plenty: [["jingling_purse", "The purse jingles with every step."], ["eyes_wandering", "Is already eyeing what else you have."], ["purse_open", "Has the purse open before you say a word."]],
  deep: [["fat_purse", "A fat purse, worn where everyone can see it."], ["no_glance", "Did not so much as glance at the tag."], ["coins_spilling", "Coins spill onto the counter. They do not pick them all up."]],
  blank: [["poker_face", "Gives nothing away."], ["hands_hidden", "Hands behind the back, purse out of sight."]],
};
export const HAGGLE_TELLS: Record<"firm" | "middle" | "floor", [string, string][]> = {
  firm: [["still_reaching", "Still has a hand on the goods."], ["has_not_left", "Talks about leaving. Has not moved an inch."]],
  middle: [["half_reaching", "Half reaching for the purse already."], ["chewing_lip", "Chews a lip, doing sums."]],
  floor: [["arms_folded", "Arms folded. That offer is close to all they have."], ["purse_away", "Has put the purse away while they wait."]],
};
export const TEMPER_TELLS: Record<"touchy" | "easy", [string, string][]> = {
  touchy: [["foot_tapping", "Taps a foot. In no mood for games."], ["one_eye_on_door", "Keeps one eye on the door."], ["chin_up", "Chin up, daring you to try something."]],
  easy: [["easy_smile", "Easy smile. In no hurry at all."], ["leaning_on_counter", "Leans on the counter for a chat."], ["humming", "Hums a tune while they wait."]],
};

/** How far a limit sits above the tag, as one of four words (rushfolk.room_bucket). */
export function roomOf(tag: number, cap: number): Room {
  const room = (cap - tag) / Math.max(1, tag);
  return room < 0.05 ? "tight" : room < 0.15 ? "some" : room < 0.35 ? "plenty" : "deep";
}

/** The prices a shopkeeper can name above the tag (rushfolk.push_prices): from the tag alone. */
export function pushPrices(tag: number): { nudge: number; bold: number; max: number } {
  const t = Math.max(1, Math.round(tag));
  const nudge = Math.max(t + 1, Math.ceil(t * 1.06)), bold = Math.max(nudge + 1, Math.ceil(t * 1.18));
  return { nudge, bold, max: Math.max(bold, Math.floor(t * 1.5)) };
}
/** "Two for a little less", per unit (rushfolk.upsell_price). */
export function upsellPrice(tag: number): number | null {
  const each = Math.floor(tag * 0.9);
  return each >= 1 && each < tag ? each : null;
}

/* ───────── showing a tell ───────── */

/** The prop by the customer's hand: what the purse is doing. */
export type PurseCue = "count" | "weigh" | "jingle" | "spill" | "hidden" | null;
/** How they stand. */
export type Stance = "tense" | "easy" | null;

const PURSE_CUE: Record<string, PurseCue> = {
  counting_coins: "count", fist_of_coins: "count", purse_clutched: "count", purse_knot: "count", ledger_frown: "count",
  weighing_purse: "weigh", second_look: "weigh", half_reaching: "weigh", chewing_lip: "weigh",
  jingling_purse: "jingle", eyes_wandering: "jingle", purse_open: "jingle", ledger_out: "jingle", still_reaching: "jingle", has_not_left: "jingle",
  fat_purse: "spill", no_glance: "spill", coins_spilling: "spill",
  poker_face: "hidden", hands_hidden: "hidden", arms_folded: "hidden", purse_away: "hidden",
};
const STANCE: Record<string, Stance> = {
  foot_tapping: "tense", one_eye_on_door: "tense", chin_up: "tense", easy_smile: "easy", leaning_on_counter: "easy", humming: "easy",
};

export const purseCue = (c: Pick<Customer, "tells">): PurseCue => { const t = c.tells.find((x) => x.about === "purse"); return t ? PURSE_CUE[t.id] ?? null : null; };
export const stanceOf = (c: Pick<Customer, "tells">): Stance => { const t = c.tells.find((x) => x.about === "temper"); return t ? STANCE[t.id] ?? null : null; };

/* ───────── when a push goes wrong ───────── */

/** The cue that was there to read, quoted back, so a failed push teaches the read. Only what was shown is ever quoted. */
export function pushLesson(how: "missed" | "walked", tells: Tell[], /** a face the shop knows, and how they feel about it */ standing?: string | null): string {
  const purse = tells.find((t) => t.about === "purse"), temper = tells.find((t) => t.about === "temper");
  const quote = (t: Tell) => `"${t.text.replace(/\.$/, "")}"`;
  if (how === "walked") {
    if (standing === "wary") return "They remembered the last ask. A wary regular walks the moment the price climbs again.";
    if (temper && STANCE[temper.id] === "tense") return `${quote(temper)} was the warning. The prickly ones walk when the price climbs.`;
    return temper ? "They looked easy enough, and were not. A read is a guess, never a promise." : "Their mood was hard to read, so that ask was a gamble. Some walk when the price climbs.";
  }
  const cue = purse ? PURSE_CUE[purse.id] : null;
  if (purse && cue === "count") return `${quote(purse)} was the hint: that purse had nothing spare.`;
  // the temper tell reads how far an ask can go: the prickly ones give less for being pushed, whatever the purse
  if (temper && STANCE[temper.id] === "tense") return `${quote(temper)} was the hint: a prickly customer gives less when pushed, however full the purse.`;
  if (purse && cue === "weigh") return `${quote(purse)} meant a little room, just not that much.`;
  if (purse && cue === "hidden") return "They gave nothing away, so that ask was a coin toss.";
  if (purse && cue === "spill") return "A full purse, and still a no. Some folk will not be pushed today. A read is a guess, never a promise.";
  return purse ? "The purse looked fuller than it was. Cues are right most of the time, never always." : "With nothing to read, an ask over the tag is a coin toss.";
}

/** The same, for a push that landed: one short line that names what was read right. */
export function pushPraise(tells: Tell[]): string {
  const purse = tells.find((t) => t.about === "purse"), cue = purse ? PURSE_CUE[purse.id] : null;
  const temper = tells.find((t) => t.about === "temper"), easy = temper ? STANCE[temper.id] === "easy" : false;
  return cue === "spill" ? "A deep purse, well read." : cue === "jingle" ? "Room in that purse, and you saw it." : easy && (cue === "count" || cue === "weigh") ? "That easy smile was worth more than the purse said." : cue === "hidden" ? "A blind ask, and it landed." : "Nicely judged.";
}
