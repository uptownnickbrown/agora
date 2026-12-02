/* Pip's mood: the pose he is striking and the line he last said. The Roost
   paints him at his desk from this; the cards (Call It, the letter, the chat)
   nudge it as you play so he visibly reacts to what you do. Canned lines only:
   the LLM lives in the chat. */
import { create } from "zustand";

export type Pose = "idle" | "talking" | "thinking" | "celebrating" | "concerned" | "wink" | "pointing" | "astonished" | "ledger" | "asleep";

export const poseSrc = (p: Pose) => `/assets/pip/pip_${p}.png`;

interface Mood {
  pose: Pose;
  line: string | null;
  /** bumps on every reaction, so the figure can hop even when the pose repeats */
  seq: number;
  react: (pose: Pose, line?: string | null, holdMs?: number) => void;
  rest: () => void;
}

let timer = 0;

export const usePipMood = create<Mood>((set, get) => ({
  pose: "idle", line: null, seq: 0,
  react(pose, line, holdMs = 3800) {
    window.clearTimeout(timer);
    set({ pose, line: line === undefined ? get().line : line, seq: get().seq + 1 });
    if (pose !== "idle" && holdMs > 0) timer = window.setTimeout(() => set({ pose: "idle" }), holdMs);
  },
  rest() { window.clearTimeout(timer); set({ pose: "idle" }); },
}));

/** Pip strikes a pose and, when given one, says a line. Call from anywhere. */
export function pipReact(pose: Pose, line?: string | null, holdMs?: number) {
  usePipMood.getState().react(pose, line, holdMs);
}

/** A stable pick from a bank: the same key gets the same line, a new key a new one. */
export function pickLine(bank: readonly string[], key: string | number): string {
  const s = String(key);
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return bank[h % bank.length];
}

export const LINES = {
  right: [
    "That is exactly it. I would frame this answer if I had thumbs.",
    "Spot on. You saw the whole chain, not just the first link.",
    "Correct, and for the right reason, which is the part I care about.",
    "Yes. Somewhere an economist just felt a warm breeze.",
  ],
  wrong: [
    "Not this time. The idea is close by, so read my note.",
    "A fair guess, and a common one. Here is the catch.",
    "Missed, but usefully. This is the one most people trip on.",
  ],
  /** a wrong pick with a note on it: he points at the exact slip, the answer still hidden */
  mistake: [
    "Ah. I know exactly why that one tempts. Read my note, then have another go.",
    "Close to a good idea, but it trips on one thing. Look under your answer.",
    "Most people fall into that one. Here is the trap, and the way out.",
  ],
  secondRight: [
    "There it is. A second go that sticks is worth having.",
    "Yes. You found it once you saw the trap.",
  ],
  secondWrong: [
    "Not that one either. Here is the whole picture.",
    "Still not it. Let me lay it out properly.",
  ],
  appealUp: [
    "Fair point, well argued. I have changed my mind about you.",
    "You have convinced me. That reading holds up.",
  ],
  appealDown: [
    "A good try, and I read every word. It does not quite hold.",
    "I see the argument. Here is where it slips.",
  ],
  nearly: [
    "Most of the way there. One more sentence would nail it.",
    "Good bones. Tighten the reasoning and it is yours.",
  ],
  picked: [
    "Interesting. Are you sure, or just fond of it?",
    "A side is chosen. Now, how many feathers is it worth?",
    "Noted. I have my own view, and I am not telling.",
  ],
  /** a side picked on a call that asks for a reason next */
  pickedWhy: [
    "Noted. Now tell me why.",
    "A side is chosen. Now, the part I actually mark: why?",
    "Interesting. Are you sure, or just fond of it? Tell me why.",
  ],
  feathers: [
    "One feather. A cautious merchant lives to trade another day.",
    "Two feathers. Confident, with an exit.",
    "Three feathers. Bold. I respect it and I am slightly worried.",
  ],
  reasoned: [
    "Written down, in ink. I will hold you to it.",
    "A reason, not a guess. That is the part I mark.",
    "I have heard that one before. Sometimes it was even right.",
    "Hm. I am keeping my beak shut until dawn.",
  ],
  sealed: [
    "Sealed in wax. We will see at dawn which of us is cleverer.",
    "It is in the ledger now. Two minutes to take it back, then the wax sets.",
    "Done. I shall try not to look smug either way.",
  ],
  calledIt: [
    "You called it. I am writing your name somewhere flattering.",
    "Right on the money. Reasoning like that is worth more than luck.",
  ],
  missedIt: [
    "The market had other ideas. Good reasons still count with me.",
    "Wrong side of it this time. Markets humble everyone, me included.",
  ],
  againstCrowd: [
    "Most of the class went the other way, and you were right. Insufferable. Well done.",
    "You stood apart from the crowd and the market agreed with you. I am taking notes.",
  ],
  greet: [
    "Pull up the armchair. What shall we work out today?",
    "There you are. The desk is yours, the biscuits are mine.",
    "Good timing. I have a question, a letter and several opinions.",
  ],
} as const;
