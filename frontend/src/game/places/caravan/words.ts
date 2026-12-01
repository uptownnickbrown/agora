import type { Visit } from "./../guild/types";
import { goodName } from "../guild/words";

const BUY: Record<string, string> = {
  mirela: "Long road, thirsty camels. I will take {n} {g} off you, if the price is fair.",
  tam: "Back again, am I? I need {n} {g}. Name a fair price, and mind how you say it.",
  alms: "The abbey is short of {g}. I will take {n}, and I will pay what is honest.",
  sable: "Spice for the road, {g} for the table. I want {n}. What do you ask, per piece?",
  vex: "Hmph. {n} {g}. I know what it is worth, so do not waste my afternoon.",
};
const SELL: Record<string, string> = {
  mirela: "I carry {n} {g} I would rather not haul any further. What will you give me, per piece?",
  tam: "Got {n} {g} going cheap, for a friend. How cheap is your friend feeling?",
  alms: "The abbey can spare {n} {g}. What would you offer, per piece?",
  sable: "{n} {g}, fresh off the wagon. Make me an offer, per piece.",
  vex: "{n} {g}. I have turned down better offers than yours, and I have not heard yours yet.",
};
const OK = ["Done. A pleasure to deal with you.", "Hah! You drive a fair bargain. Done.", "Agreed. My camels will gossip about this."];
const WALK = ["I have heard enough. Good day.", "We are done here. The road is calling.", "That is the last of my patience. Farewell."];
const WAVED = ["Your loss. Another wagon comes tomorrow.", "As you wish. The road is long, and my purse is full.", "Hm. Remember my face."];

const pick = (a: string[], k: number) => a[Math.abs(k) % a.length];
export function openingLine(v: Visit): string {
  const t = (v.side === "npc_buys" ? BUY : SELL)[v.portrait] ?? (v.side === "npc_buys" ? BUY.mirela : SELL.mirela);
  return t.replace("{n}", String(v.qty)).replace("{g}", goodName(v.good));
}
export const okLine = (k: number) => pick(OK, k);
export const walkLine = (k: number) => pick(WALK, k);
export const wavedLine = (k: number) => pick(WAVED, k);
export const closeEnough = (left: number, whole: number) => left <= 0 ? 0 : left / Math.max(1, whole);

/** One line on how the bargain went, in the Caravan's voice. */
export function verdict(side: Visit["side"], left: number, whole: number): string {
  const r = whole > 0 ? left / whole : 0;
  if (left <= 0) return "Not a copper left behind. The visitor quietly asks if you are hiring.";
  if (r <= 0.05) return "Silver tongue. You took very nearly everything on offer.";
  if (r <= 0.2) return side === "npc_buys" ? "A good deal, with a little left behind." : "A good deal, though you could have paid a little less.";
  return side === "npc_buys" ? "They would gladly have paid more. Next time, test the ceiling." : "You paid well over their floor. Next time, start lower.";
}
