/* How each of the five travellers is staged. The server decides everything
   that matters (who, what, the hidden limit, every answer and every line);
   this is only the body language: the colour of their corner, the thing on
   the table that shows their patience, how long they take to answer, and the
   stage direction that goes with each mood. The stage directions are the
   tells: the same mood always gets the same gesture, so a player who watches
   learns what "leans in" means for the price. */
import type { Mood, PersonaId, Side, StanceId } from "./types";

export type Toy = "hourglass" | "mug" | "sun" | "yarn" | "candle";

export interface Sheet {
  id: PersonaId;
  /** the object on the table that runs down with their patience */
  toy: Toy;
  toyName: string;
  /** what the object does when the patience is gone */
  toyGone: string;
  /** the same thing as a warning, while there is still time */
  toyWarn: string;
  /** their corner's colours */
  ink: string; tint: string;
  /** how they wait: the idle sway's period in seconds when calm, and when nearly out of patience */
  calm: number; edgy: number;
  /** how long they take to answer, in ms (theatre: the server has already answered) */
  think: number;
  tells: Record<Mood, string>;
}

const SHEETS: Record<PersonaId, Sheet> = {
  mirela: {
    id: "mirela", toy: "hourglass", toyName: "Mirela's sandglass", toyGone: "The last grain falls.", toyWarn: "When the sand in her glass runs out, Mirela sweeps off.",
    ink: "#8E4226", tint: "#F8E4D6", calm: 4.6, edgy: 1.5, think: 900,
    tells: {
      opening: "Arms folded, one eyebrow up", insulted: "Turns her face to the dunes", firm: "Chin up, arms folded tight",
      conceding: "Unfolds one arm", tempted: "Leans in, a hand on her purse", delighted: "Throws her head back and laughs",
      walking: "Sweeps out of the camp", waved_off: "Shrugs with her whole shawl",
    },
  },
  tam: {
    id: "tam", toy: "mug", toyName: "Old Tam's mug of tea", toyGone: "He drains the last of it.", toyWarn: "When his mug of tea is empty, Old Tam ambles on.",
    ink: "#4C6339", tint: "#E6EEDB", calm: 5.4, edgy: 2.2, think: 1150,
    tells: {
      opening: "Thumbs in his belt, in no hurry", insulted: "Scratches his beard and chuckles", firm: "Sucks his teeth",
      conceding: "Nods along slowly", tempted: "Rubs his hands together", delighted: "Slaps his knee",
      walking: "Whistles for the mule", waved_off: "Tips his jangling hat",
    },
  },
  sable: {
    id: "sable", toy: "sun", toyName: "The sun Sable keeps checking", toyGone: "The sun touches the hills.", toyWarn: "When the sun reaches the hills, Sable is gone.",
    ink: "#2D4A3A", tint: "#DFEADF", calm: 2.6, edgy: 0.8, think: 480,
    tells: {
      opening: "Glances up at the sun", insulted: "Already half turned to go", firm: "Drums her fingers on her pouches",
      conceding: "One quick nod", tempted: "Stops looking at the sun", delighted: "A flash of a grin",
      walking: "Gone between two blinks", waved_off: "Is already walking",
    },
  },
  vex: {
    id: "vex", toy: "yarn", toyName: "Grandmother Vex's ball of yarn", toyGone: "She knits the last stitch.", toyWarn: "When her ball of yarn is knitted up, Grandmother Vex packs her needles and goes.",
    ink: "#3B3023", tint: "#ECE6DA", calm: 5.0, edgy: 1.7, think: 1000,
    tells: {
      opening: "Peers at you over her spectacles", insulted: "Raps her cane on the cobbles", firm: "Purses her lips",
      conceding: "Sniffs, and gives a little", tempted: "Takes off her spectacles to polish them", delighted: "Pats your cheek",
      walking: "Hobbles off, briskly", waved_off: "Tucks her needles away",
    },
  },
  alms: {
    id: "alms", toy: "candle", toyName: "Brother Alms's candle", toyGone: "The candle gutters out.", toyWarn: "When his candle burns down, Brother Alms leaves for evening prayer.",
    ink: "#6B4A2A", tint: "#F3E7D2", calm: 6.0, edgy: 2.6, think: 1050,
    tells: {
      opening: "Smiles and holds out the bowl", insulted: "Looks gently wounded", firm: "Sighs, very softly",
      conceding: "Bows his head", tempted: "Beams at you", delighted: "Clasps both your hands",
      walking: "Rings the bell for evening prayer", waved_off: "Blesses your stall anyway",
    },
  },
};

export const sheetOf = (portrait: string): Sheet => SHEETS[(portrait as PersonaId)] ?? SHEETS.tam;
export const PERSONA_ORDER: PersonaId[] = ["mirela", "tam", "sable", "vex", "alms"];
export const PERSONA_NAME: Record<PersonaId, string> = { mirela: "Mirela", tam: "Old Tam", sable: "Sable", vex: "Grandmother Vex", alms: "Brother Alms" };

/** How the portrait moves for a mood (a CSS class on the figure). */
export const POSE: Record<Mood, string> = {
  opening: "idle", insulted: "recoil", firm: "shake", conceding: "nod", tempted: "lean", delighted: "hop", walking: "gone", waved_off: "gone",
};

/** One word for the mood, for the chip beside the stage direction. */
export const MOOD_WORD: Record<Mood, string> = {
  opening: "Opening offer", insulted: "Insulted", firm: "Digging in", conceding: "Giving ground", tempted: "Tempted",
  delighted: "Delighted", walking: "Out of patience", waved_off: "Waved off",
};

/* ───────── what YOU say ───────── */
/** The player's side of an exchange, short enough for a speech bubble. */
export function youSay(kind: StanceId | "open" | "price", ask: number, side: Side, first: boolean): string {
  const buying = side === "npc_buys";
  if (first || kind === "open") return buying ? `${ask} each, and they are worth it.` : `I could go to ${ask} each.`;
  if (kind === "hold") return `Still ${ask}.`;
  if (kind === "sweeten") return buying ? `For you, ${ask}.` : `I can stretch to ${ask}.`;
  if (kind === "middle") return `Meet me at ${ask}?`;
  return `How about ${ask}?`;
}

/** The three reply buttons. Before the first ask there is nothing to hold yet, so the words change. */
export function stanceCopy(id: StanceId, first: boolean, side: Side): { label: string; sub: string } {
  const buying = side === "npc_buys";
  if (first) {
    if (id === "hold") return { label: buying ? "Aim high" : "Aim low", sub: "a bold start" };
    if (id === "sweeten") return { label: "Open friendly", sub: "a warmer start" };
    return { label: "Meet in the middle", sub: "halfway already" };
  }
  if (id === "hold") return { label: "Hold firm", sub: "not a copper" };
  if (id === "sweeten") return { label: "Sweeten", sub: "give a little" };
  return { label: "Meet in the middle", sub: "split the gap" };
}

/* ───────── the reveal ───────── */
export function verdictLine(v: string | null, side: Side, name: string): string {
  const buying = side === "npc_buys";
  if (v === "silver_tongue") return `Silver tongue. ${name} gave up most of the room there was.`;
  if (v === "fair") return buying ? `A fair split. ${name} would still have paid a little more.` : `A fair split. ${name} would still have gone a little lower.`;
  if (v === "soft") return buying ? `${name} got the better of this one and would gladly have paid more.` : `${name} got the better of this one and would have sold for a good deal less.`;
  if (v === "below_market") return buying ? "The Market would have paid you more than this." : "The Market would have sold it to you for less than this.";
  return "";
}
export const starsFor = (v: string | null): number => (v === "silver_tongue" ? 3 : v === "fair" ? 2 : v === "soft" ? 1 : 0);

export const MEMORY_TAG: Record<string, string> = {
  hard: "Remembers your hard bargain", soft: "Remembers you folding fast", fair: "Remembers a fair deal",
  you_walked: "Remembers you walking out", they_walked: "Remembers storming off",
};
