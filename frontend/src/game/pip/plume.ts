/* Feathers in your cap: Pip's own tally of how well a merchant calls the
   market AND how well they know what they know. It is worked out from the
   student's resolved calls (GET /forecast/history), so it is the same on every
   device and nothing here is stored. A right call puts the feathers you staked
   in your cap. With the week's pouch (a server that sends today.feathers) the
   stake is already spent whether right or wrong, so the cap only ever grows.
   On an older server with no pouch, a wrong "fairly sure" costs one and a
   wrong "certain" three, so Certain only pays when you are right about two
   times in three. It is game-only pride; it never touches a grade, the purse
   or renown. */
import type { ForecastPast } from "./types";

/** Feathers lost on a wrong call at 1, 2 and 3 feathers. */
export const FEATHER_LOSS = [0, 1, 3] as const;
export const featherGain = (n: number) => Math.max(1, Math.min(3, Math.round(n)));
export const featherLoss = (n: number) => FEATHER_LOSS[featherGain(n) - 1];

export interface Calib { said: number; right: number }
export interface Plume {
  feathers: number;
  /** how many calls are in the tally */
  calls: number;
  title: string;
  /** the next title and how many feathers away it is (null at the top) */
  next: { title: string; need: number } | null;
  /** index 0..2 is a hunch, fairly sure, certain */
  calib: [Calib, Calib, Calib];
}

const TITLES: [number, string][] = [[0, "Fledgling"], [5, "Sharp eye"], [12, "Weather-wise"], [24, "Oracle of the Roost"]];

/** A forecast that has loaded without a pouch is an older server, where the cap is the price of confidence. */
export const capIsLossy = (f: { pouch: unknown } | null | undefined) => !!f && !f.pouch;

/** Pip's word when feathers come out of the pouch: scarcity first, then the record. */
export function pouchTease(n: number, left: number, p: Plume | null): string {
  const after = left - n;
  if (n === 3 && after <= 2) return after <= 0 ? "Three feathers, and that empties the pouch for the week. Only if you are very sure." : `Three of your ${left}. That leaves ${after} for the rest of the week.`;
  const rec = p ? calibTease(n, p) : null;
  if (rec) return rec;
  if (n === 1) return "One feather. The rest stay in the pouch for a call you are surer of.";
  if (n === 2) return `Two in, ${after} left for the rest of the week.`;
  return "Three feathers. Bold, and the pouch can bear it this week.";
}

/** With the week's pouch (a server that rations feathers) a wrong call has already spent its feathers, so the cap
    never loses any: it holds every feather that came home on a right call. Without one (an older server) the cap
    is the only price of confidence, and a wrong call takes FEATHER_LOSS back out. */
export function plumeOf(past: ForecastPast[] | null | undefined, lossy = false): Plume {
  const calib: [Calib, Calib, Calib] = [{ said: 0, right: 0 }, { said: 0, right: 0 }, { said: 0, right: 0 }];
  let feathers = 0;
  const rows = [...(past ?? [])].sort((a, b) => a.day - b.day);
  for (const r of rows) {
    const n = featherGain(r.confidence);
    calib[n - 1].said += 1;
    if (r.correct) { calib[n - 1].right += 1; feathers += n; }
    else if (lossy) feathers = Math.max(0, feathers - featherLoss(n));
  }
  let at = 0;
  for (let i = 0; i < TITLES.length; i++) if (feathers >= TITLES[i][0]) at = i;
  const up = TITLES[at + 1];
  return { feathers, calls: rows.length, title: TITLES[at][1], next: up ? { title: up[1], need: up[0] - feathers } : null, calib };
}

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const WORD = ["a hunch", "fairly sure", "certain"];

/** "You have said certain 5 times and been right twice." Null until there is a record worth quoting. */
export function calibLine(level: number, p: Plume): string | null {
  const c = p.calib[featherGain(level) - 1];
  if (c.said < 2) return null;
  return `You have said ${WORD[featherGain(level) - 1]} ${times(c.said)} and been right ${c.right === 0 ? "never" : c.right === c.said ? "every time" : times(c.right)}.`;
}

/** Pip's tease when a feather count is picked: the record first, his opinion second. */
export function calibTease(level: number, p: Plume): string | null {
  const n = featherGain(level), c = p.calib[n - 1], line = calibLine(n, p);
  if (!line) return null;
  const rate = c.right / c.said;
  if (n === 3) return `${line} ${rate >= 0.67 ? "Carry on. You have earned the swagger." : rate >= 0.5 ? "Brave. Not yet wise." : "I only mention it."}`;
  if (n === 1) return `${line} ${rate >= 0.67 ? "You know more than you let on. Stake another." : "A hunch is the honest stake, then."}`;
  return `${line} ${rate >= 0.6 ? "Fairly sure suits you." : "Fairly unsure might be nearer the mark."}`;
}
