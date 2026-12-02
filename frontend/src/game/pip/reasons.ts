/* Which way each Call It reason points, and how sound it is. The server keeps a
   hidden key for every reason (forecast.py TEMPLATES: supports, score) and marks
   the student's chip with it at the close. The reveal needs the same key to be
   honest about what happened: to name the reason that FIT the outcome (never
   "the one that held" for a reason the tape just contradicted), and to stamp the
   student's own reason apart from the result ("Right call, shaky reason").
   A server that sends `supports` and `score` on each resolved reason wins; until
   then the key below is a copy of the templates, matched by text. A reason the
   copy does not know is simply left unkeyed and the screens fall back to the
   server's own mark. Pure; nothing here is stored. */

export type Dir = "up" | "same" | "down";
export interface ReasonKey { supports: Dir; score: number }

/** forecast.py TEMPLATES, reason by reason: [supports, score, text]. {gn} / {Gn} stand for the good's name. */
const KEY: Record<string, [Dir, number, string][]> = {
  ceiling_volume: [["down", 100, "Held below its market price, sellers hold back and some buyers find none, so fewer sales happen."], ["same", 60, "The decree has been in force a while, so trade has already settled at its low level."], ["up", 40, "The price is lower, so more people want it, and more gets sold."], ["up", 0, "A lower price is good for everyone, so more trade happens."]],
  ceiling_lifted: [["up", 100, "With the cap gone, sellers who held back return and ask what the scarce stock is worth, so the price jumps toward the market level."], ["same", 60, "If the cap was never really biting, lifting it changes nothing."], ["down", 40, "Sellers rush back with the goods they were holding, and the bigger supply pushes the price down."], ["down", 0, "A repeal is a gift to buyers, so prices come down."]],
  festival_on: [["up", 100, "Revelers want more {gn} at every price, so demand shifts right and the price climbs."], ["same", 60, "Yesterday's close already had the festival in it, so the price holds where buyers and sellers settled."], ["down", 50, "Makers rush to sell into the crowd, and the extra supply takes the edge off the price."], ["down", 0, "When a price has gone up, it has to come back down by tomorrow."]],
  lanterns_out: [["down", 100, "The extra demand is gone and sellers who stocked up are left with too much, so the price slides."], ["same", 60, "Markets take a few days to adjust, so yesterday's price mostly holds."], ["up", 40, "Shelves are bare after the rush, so scarcity keeps the price high."], ["up", 0, "A price that was high yesterday will be high today because prices have momentum."]],
  festival_eve: [["same", 100, "The crowds are not here yet, so today's buyers and sellers are the same as yesterday's."], ["up", 60, "Sharp traders stock up early and bid the price up before the crowds arrive."], ["down", 50, "Makers hurry to finish goods for the festival, and a bigger supply pushes the price down first."], ["up", 0, "Prices always rise the day a festival is announced."]],
  drought_grain: [["up", 100, "Less grain reaches the market, so supply shifts left and the price rises."], ["same", 60, "Millers hold grain in store, so the shortage takes a few days to bite."], ["down", 50, "Anyone with grain in the barn sells early out of worry, which briefly swamps the buyers."], ["down", 0, "A drought hurts farmers, so the price of what they sell must fall."]],
  drought_downstream: [["up", 100, "Costlier, scarcer grain means millers and bakers make less, so supply shrinks and the price rises."], ["same", 60, "Makers have {gn} in store, so the price holds until the stores run low."], ["down", 50, "Buyers cut back when prices climb, and fewer sales can pull the close down."], ["same", 0, "{Gn} is not grain, so a grain shortage cannot touch it."]],
  quiet_spell: [["down", 100, "Demand has shifted left, so at every price fewer people buy, and the price falls."], ["same", 60, "Sellers hold their price and sit on their stock for now."], ["up", 0, "Fewer sales means sellers must charge more to make up the lost income."], ["down", 20, "Prices always fall in quiet weeks."]],
  caravan_rush: [["up", 100, "More buyers means demand shifts right, so the price rises."], ["same", 50, "The caravan only buys so much, and the town's own supply covers it."], ["down", 50, "Merchants who see a caravan pour goods onto the market, and supply swamps the new buyers."], ["down", 0, "A big buyer gets a bulk discount, so the price falls."]],
  licence_auction: [["up", 100, "Only licence holders may make glowdye, so supply stays small and the price stays high or rises."], ["same", 80, "The licences have not changed who is producing today, so today looks like yesterday."], ["down", 50, "New licence holders hurry to sell as much as they can, flooding the market."], ["down", 0, "Auctions are about competition, and competition always drives prices down."]],
  charter_choice: [["same", 100, "A fixed cost does not change what one more tool costs, so it does not change today's price."], ["down", 60, "Factories will make many more tools, and a bigger supply pulls the price down once they open."], ["up", 0, "A big new cost means the price has to go up to cover it."], ["down", 20, "Every seller will cut the price today because each tool will cost so little."]],
  gray_skies: [["up", 100, "Every works adds smoke, and no works pays for the smoke it makes, so it keeps building."], ["same", 60, "The air clears a little each night, which can cancel out what the chimneys add."], ["down", 50, "The soot levy and scrubbers give works a reason to cut their smoke."], ["down", 0, "When the air gets bad, the town naturally stops making smoke."]],
  soot_levy: [["up", 100, "The levy raises what each smelter pays to make iron, so supply shrinks and the price rises."], ["same", 70, "Works adjust slowly, so one day of levy hardly changes the supply."], ["down", 0, "The levy is paid by the smoky maker, so buyers cannot end up paying more."], ["up", 30, "Taxes always make prices go up everywhere."]],
  harbour_quota: [["up", 100, "A quota caps what comes out while the fish keep breeding, so the stock climbs."], ["same", 60, "The fleet still takes about as many as the fish replace."], ["down", 50, "Each merchant still gains by taking their share, so the pond keeps shrinking."], ["same", 0, "Fish come back to the same level overnight, whatever anyone does."]],
  market_wars: [["up", 100, "Each house's best move depends on the others, and nobody can sit still while rivals trade, so activity rises."], ["same", 80, "Everyone has the same limited effort each day, so the amount that can be traded stays about the same."], ["down", 50, "Houses avoid trading with rivals so as not to help them, and trade falls."], ["up", 20, "More competition always means more trade."]],
  lighthouse_fund: [["down", 100, "Everyone gets the light whether or not they paid for it, so each merchant has a reason to wait and let the others pay."], ["up", 70, "Givers are named in the Crier and the deadline is closer, and both push more merchants to give."], ["same", 60, "The same few generous merchants give day after day, while the rest look on."], ["up", 0, "A lighthouse is worth more to the town than it costs, so the town is sure to pay for it."]],
  quiet_jump: [["same", 100, "With no news today, the new price is where buyers and sellers last agreed, so it mostly holds."], ["down", 60, "A jump above the usual price draws in new sellers, and their supply pulls it back."], ["up", 50, "Whatever pushed the price up is still working its way through the market."], ["up", 0, "A price that rose will keep rising because it is rising."]],
  quiet_slide: [["same", 100, "With no news today, the new price is where buyers and sellers last agreed, so it mostly holds."], ["up", 60, "A drop below the usual price draws in bargain hunters, and their demand pulls it back up."], ["down", 50, "Whatever pushed the price down is still working its way through the market."], ["down", 0, "A price that fell will keep falling because it is falling."]],
  quiet_commons: [["down", 100, "Nobody owns the fish, so each angler takes one more thinking it will not matter, and together they take more than grows back."], ["up", 60, "A thin stock breeds fast, so with light fishing it climbs."], ["same", 60, "On a quiet day few lines go in the water, and the stock hardly changes."], ["same", 0, "The sea is endless, so fishing never changes how many are left."]],
  quiet_close: [["same", 100, "With no news, nothing has shifted supply or demand, so the price stays near where buyers and sellers last agreed."], ["up", 50, "Yesterday's close may have been a low print, so ordinary haggling nudges it back up."], ["down", 50, "Yesterday's close may have been a high print, so ordinary haggling nudges it back down."], ["up", 0, "Prices only ever go up."]],
};

const DIRS: Dir[] = ["up", "same", "down"];
export const isDir = (v: unknown): v is Dir => DIRS.includes(v as Dir);

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9{} ]+/g, " ").replace(/\s+/g, " ").trim();
const cache = new Map<string, RegExp>();
function pattern(text: string): RegExp {
  let re = cache.get(text);
  if (!re) {
    const body = squash(text).split(/\{gn\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[a-z ]+?");
    re = new RegExp(`^${body}$`);
    cache.set(text, re);
  }
  return re;
}

/** The key for one reason: the server's when it sends one, else the copy's, else null. */
export function keyFor(template: string | null | undefined, text: string, server?: { supports?: unknown; score?: unknown; sound?: unknown } | null): ReasonKey | null {
  if (server && isDir(server.supports)) {
    const score = typeof server.score === "number" ? server.score : server.sound === true ? 100 : 50;
    return { supports: server.supports, score };
  }
  const t = squash(text);
  const find = (rows: [Dir, number, string][]) => rows.find(([, , x]) => pattern(x).test(t));
  const hit = (template && KEY[template] ? find(KEY[template]) : undefined)
    ?? (() => { const all = Object.values(KEY).flatMap((rows) => rows.filter(([, , x]) => pattern(x).test(t))); return all.length && all.every((r) => r[0] === all[0][0] && r[1] === all[0][1]) ? all[0] : undefined; })();
  return hit ? { supports: hit[0], score: hit[1] } : null;
}

/** A reason that is a trap rather than a way of reading the market. */
export const isTrap = (k: ReasonKey | null) => !!k && k.score < 40;

export interface KeyedReason { id: string; text: string; key: ReasonKey | null }

export interface ReasonVerdict {
  tone: "good" | "near" | "miss";
  /** the reason's own stamp */
  stamp: string;
  /** the result and the reason together, in a few words */
  headline: string;
  /** one or two plain sentences */
  body: string;
  /** the strongest reason that argued for what actually happened (null when none did, or it is the student's own) */
  fit: KeyedReason | null;
}

type Label = (d: string) => string;

/** The strongest reason (not a trap) that argued for what actually happened. */
export function fitReason(reasons: KeyedReason[], outcome: string | null, skip: string | null = null): KeyedReason | null {
  if (!outcome) return null;
  return [...reasons].filter((r) => r.key && r.key.supports === outcome && !isTrap(r.key) && r.id !== skip).sort((a, b) => b.key!.score - a.key!.score)[0] ?? null;
}

/** How the student's reason stood up, told against what happened. `note` is the server's mark (sound | partial |
    tempting) for when the key is unknown. */
export function judgeReason(p: {
  reasons: KeyedReason[]; mine: { pick: string; reason: string | null } | null; outcome: string | null; correct: boolean | null;
  note: "sound" | "partial" | "tempting" | null; label: Label;
}): ReasonVerdict | null {
  const { reasons, mine, outcome, correct, label } = p;
  if (!mine?.reason) return null;
  const own = reasons.find((r) => r.id === mine.reason) ?? null;
  const k = own?.key ?? null;
  const lo = (d: string) => label(d).toLowerCase();
  if (!k) {
    // no key: the server's own mark, said plainly, and no claim about which reason "held"
    if (p.note == null) return null;
    if (p.note === "sound") return { tone: "good", stamp: "Sound", headline: correct ? "Right call, sound reason" : "Sound reason, other result", body: correct ? "That is the part that goes on your ledger, luck or no luck." : "It is a sound way to read the day, and it still goes on your ledger.", fit: null };
    if (p.note === "partial") return { tone: "near", stamp: "Fair", headline: correct ? "Right call, fair reason" : "A fair reason", body: "Fair, though not the strongest of the four.", fit: null };
    return { tone: "miss", stamp: "A trap", headline: correct ? "Right call, shaky reason" : "The reason was the trap", body: "It sounds right and is not. Pip's note says why.", fit: null };
  }
  const fit = fitReason(reasons, outcome, mine.reason);
  if (isTrap(k)) {
    return { tone: "miss", stamp: "A trap", headline: correct ? "Right call, shaky reason" : "Missed, and the reason was a trap",
      body: `${trapNote(own!.text)}${correct ? " You were right, but not for that reason." : ""}`, fit };
  }
  if (k.supports !== mine.pick) {
    return { tone: "miss", stamp: "Shaky", headline: correct ? "Right call, shaky reason" : "Missed, and the reason pointed elsewhere",
      body: `Your reason argues for ${lo(k.supports)}, and you called ${lo(mine.pick)}. A reason has to point the same way as the call.`, fit };
  }
  if (outcome && k.supports === outcome) {
    const sound = k.score >= 60;
    const better = fit && fit.key!.score > k.score ? fit : null;
    return { tone: sound ? "good" : "near", stamp: sound ? "Sound" : "Fair", headline: sound ? "Right call, sound reason" : "Right call, fair reason",
      body: sound ? "That is what happened, and why. It goes on your ledger, luck or no luck." : "It fits what happened, though a stronger reason was on offer.", fit: better };
  }
  // a fair way to read the day, and the market went another way: say so, and name the reason that fit
  return { tone: "near", stamp: "Fair", headline: "Missed, with a fair reason",
    body: `A reasonable way to read the day, and the market went ${outcome ? lo(outcome) : "the other way"} instead.${p.note === "sound" ? " It still counts as sound reasoning on your ledger." : ""}`, fit };
}

/** Why a trap is a trap, in one line, from the shape of the sentence. */
export function trapNote(text: string): string {
  const s = text.toLowerCase();
  if (/because it is (rising|falling)|momentum|keep (rising|falling)|due to come/.test(s)) return "A price that moved is not a reason for it to move again. Something has to shift supply or demand.";
  if (/\balways\b|only ever|never changes|naturally|endless|whatever anyone does/.test(s)) return "A rule with \"always\" in it skips the market. Prices move when supply or demand shifts, not by habit.";
  if (/must|has to|have to|cannot/.test(s)) return "Wanting a price is not the same as getting it. Buyers and sellers together set it.";
  if (/sure to|good for everyone|a gift to/.test(s)) return "It sounds kind, and it is not how buyers and sellers behave.";
  return "It sounds right and is not. Pip's note says why.";
}
