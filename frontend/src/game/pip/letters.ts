/* Who wrote today's letter. The question itself comes from Pip's bank; the
   townsperson who "sends" it is picked here from what the question is about,
   so a bread question arrives from the baker and a fishing one from the
   fishwife. They open with the merchant's own numbers, sign off in their own
   voice, and write back once the answer is marked. The postbag (which days
   were answered, and by whom) is remembered on this device. */
import type { GameState } from "../types";
import type { CheckQuestion, CheckSnapshot, Skill } from "./types";

export interface Sender {
  id: string;
  name: string;
  role: string;
  /** painted bust: /assets/folk/{art}.webp */
  art: string;
  /** what makes them write: matched against the question's words */
  about: RegExp | null;
  sign: string;
  right: string;
  wrong: string;
}

const SENDERS: Sender[] = [
  { id: "baker", name: "Mother Brioche", role: "baker", art: "baker", about: /bread|loaf|loaves|flour|bak(e|er|ing)|oven|grain|wheat/i, sign: "Yours, with flour on everything", right: "That settles it. I shall tell the whole lane you said so.", wrong: "Hm. I tried it your way and the loaves sulked. Pip's note, I think." },
  { id: "fishwife", name: "Bess Brine", role: "fishwife", art: "fishwife", about: /fish|cast|harbou?r|catch|net|boat|tide|quota/i, sign: "Loudly yours", right: "HA! Knew you had a head on you. Fish supper on me.", wrong: "Not how the tide runs, love. Have a squint at what the pigeon wrote." },
  { id: "weaver", name: "Master Thrum", role: "weaver", art: "weaver", about: /wool|cloth|loom|weav|garment|thread|yarn|tailor/i, sign: "Measured twice, yours once", right: "Precisely cut. I could not have reasoned it finer myself.", wrong: "A dropped stitch, I fear. The professor has marked where." },
  { id: "blacksmith", name: "Hilde Anvil", role: "blacksmith", art: "blacksmith", about: /tool|ore|iron|forge|smith|anvil|hammer|factory|charter|fixed cost/i, sign: "Hammer down", right: "Good. Straight as a new nail. Thank you.", wrong: "Bent, that one. Pip says how to true it up." },
  { id: "carpenter", name: "Jun", role: "carpenter", art: "carpenter", about: /wood|lumber|plank|timber|saw|bench/i, sign: "Yours, pencil behind ear", right: "That fits like a dovetail. Cheers!", wrong: "Bit of a gap in that joint. Pip has the measurements." },
  { id: "captain", name: "Captain Marrow", role: "sea captain", art: "captain", about: /trade|caravan|import|export|cargo|ship|port|abroad|speciali[sz]|comparative|absolute advantage/i, sign: "Fair winds", right: "Sound as a bell. I will set my course by it.", wrong: "That heading puts me on the rocks. See the professor's chart." },
  { id: "guildmaster", name: "Guildmaster Orla", role: "head of the Guild", art: "guildmaster", about: /tax|ceiling|floor|rule|law|subsid|licen[cs]e|permit|guild|ration|ban\b|smog|pollut|commons/i, sign: "For the Guild", right: "Clearly put. The council will hear it in your words.", wrong: "The council would have questions. So does Pip, below." },
  { id: "innkeeper", name: "Gus Tapper", role: "innkeeper", art: "innkeeper", about: /cost|profit|revenue|takings|marginal|one more|extra|worth it|hire|wage|effort/i, sign: "Next round is on the house", right: "That is the sum I could not do. Bless you!", wrong: "I ran those numbers past the till and it laughed. Pip explains." },
  { id: "thrifty", name: "Old Fennick", role: "pensioner", art: "thrifty", about: /afford|budget|coppers and|spend|income|purse|saving|bundle|cheap|dear\b/i, sign: "Counting every copper", right: "Just so. And not a copper wasted on the asking.", wrong: "That would cost me, young merchant. The pigeon agrees." },
  { id: "farmer", name: "Marta", role: "farmer", art: "farmer", about: /price|demand|supply|buyer|seller|market|shortage|surplus|harvest|drought/i, sign: "Mud on my boots, yours", right: "That is how it went at market, to the copper. Clever you.", wrong: "Market went the other way, pet. Pip wrote down why." },
  { id: "apprentice", name: "Wren", role: "apprentice", art: "apprentice", about: null, sign: "Ink on my fingers, yours", right: "I am copying that into my notebook word for word.", wrong: "Oh. I wrote that down and Pip crossed it out. See below?" },
  { id: "scholar", name: "Professor Inkwell", role: "scholar", art: "scholar", about: null, sign: "Distractedly yours", right: "Quite right! I have been arguing the opposite all week. How refreshing.", wrong: "A popular answer! Alas, also what I said, and Pip corrected us both." },
  { id: "minstrel", name: "Finch", role: "minstrel", art: "minstrel", about: null, sign: "Yours in three verses", right: "That rhymes with the truth. I will put it in a song.", wrong: "A fine tune, wrong key. The pigeon hums the right one below." },
];

const hash = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };

/** The townsperson who writes this question: the first whose trade the question touches, else one of the idlers. */
export function senderFor(q: Pick<CheckQuestion, "id" | "prompt" | "skills" | "lo_ids"> | null): Sender {
  if (!q) return SENDERS[SENDERS.length - 3];
  const text = `${q.prompt} ${q.skills.join(" ")}`;
  const hit = SENDERS.filter((s) => s.about && s.about.test(text));
  // the trade named earliest in the question is the one writing
  if (hit.length) return hit.map((s) => ({ s, at: text.search(s.about!) })).sort((a, b) => a.at - b.at)[0].s;
  const idle = SENDERS.filter((s) => !s.about);
  return idle[hash(q.id) % idle.length];
}
export const senderById = (id: string | null | undefined): Sender | null => SENDERS.find((s) => s.id === id) ?? null;
export const senderArt = (s: Sender) => `/assets/folk/${s.art}.webp`;

/** The sender's opening lines, built on what the merchant really has. */
export function openerFor(s: Sender, state: GameState | null | undefined): string {
  const p = state?.player;
  if (!p) return "Pip says you are the one to ask, so I am asking.";
  const goods = state?.goods ?? [], inv = state?.inventory ?? {};
  const top = Object.entries(inv).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0];
  const good = top ? (goods.find((g) => g.id === top[0])?.name ?? top[0]).toLowerCase() : null;
  const coins = (p.coins ?? 0).toLocaleString();
  const shop = p.shop_name ? p.shop_name : "your shop";
  const have = top && good ? `${coins} coppers in the till and ${top[1]} ${good} in the pack` : `${coins} coppers in the till`;
  const lines = [
    `Word on Shop Row is that ${shop} has ${have}. You will know, then.`,
    `They tell me ${shop} is sitting on ${have}. So I am asking you, not the pigeon.`,
    `Anyone with ${have} can settle this for me.`,
  ];
  return lines[hash(s.id + (state?.world.day ?? 0)) % lines.length];
}

/* ───────── the postbag: which days you wrote back, on this device ───────── */

export interface Posted { sender: string; ok: boolean }
const bagKey = (pid: string) => `a2_postbag_${pid}`;

export function readPostbag(pid: string | undefined): Record<number, Posted> {
  if (!pid) return {};
  try { const v = JSON.parse(localStorage.getItem(bagKey(pid)) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}
export function markPosted(pid: string | undefined, day: number, p: Posted) {
  if (!pid) return;
  try {
    const bag = readPostbag(pid);
    bag[day] = p;
    // a term is seven weeks; keep the last sixty days
    for (const k of Object.keys(bag)) if (+k < day - 60) delete bag[+k];
    localStorage.setItem(bagKey(pid), JSON.stringify(bag));
  } catch { /* private mode */ }
}

/* ───────── today's letter, as you left it (this device) ───────── */

/** The letter on the desk and where the reply stands: so a reload, or a walk round the town after a wrong answer,
    comes back to Pip's note and the second go instead of "answered". One letter is kept; a new day replaces it. */
export interface LetterDraft { day: number; question: CheckQuestion; snap: CheckSnapshot }
const letterKey = (pid: string) => `a2_letter_${pid}`;

export function readLetter(pid: string | undefined, day: number): LetterDraft | null {
  if (!pid) return null;
  try {
    const v = JSON.parse(localStorage.getItem(letterKey(pid)) || "null");
    return v && v.day === day && v.question?.id && Array.isArray(v.question.choices) && v.snap ? (v as LetterDraft) : null;
  } catch { return null; }
}
export function saveLetter(pid: string | undefined, d: LetterDraft) {
  if (!pid) return;
  try { localStorage.setItem(letterKey(pid), JSON.stringify(d)); } catch { /* private mode: the letter simply forgets */ }
}

/** True when today's letter was answered wrong and the second go has not been taken or waved off. */
export function secondGoWaiting(pid: string | undefined, day: number): boolean {
  const d = readLetter(pid, day);
  return !!d && (d.snap.phase === "missed" || d.snap.phase === "retry");
}

/** The last seven days of post, oldest first. Days answered on another device show from the ledger's own record. */
export function postWeek(pid: string | undefined, today: number, skills: Skill[] | null, answeredToday: boolean): { day: number; posted: Posted | null; today: boolean; ahead: boolean }[] {
  const bag = readPostbag(pid);
  const seen = new Set<number>();
  for (const s of skills ?? []) for (const e of s.evidence) if (e.source === "check" && e.day != null) seen.add(e.day);
  // always a row of seven: early in the term the empty days ahead are part of the row to fill
  const start = Math.max(0, today - 6);
  const out = [];
  for (let d = start; d < start + 7; d++) {
    const posted = d > today ? null : bag[d] ?? (seen.has(d) || (d === today && answeredToday) ? { sender: "", ok: true } : null);
    out.push({ day: d, posted, today: d === today, ahead: d > today });
  }
  return out;
}

/** Letters answered in a row, counting back from today (or yesterday while today's is still sealed). */
export function postRun(week: { posted: Posted | null; today: boolean; ahead?: boolean }[]): number {
  let n = 0;
  for (let i = week.length - 1; i >= 0; i--) {
    if (week[i].ahead) continue;
    if (week[i].posted) n += 1;
    else if (week[i].today) continue;
    else break;
  }
  return n;
}

/** The seal most in need of a question: this week's thinnest, else the thinnest so far. */
export function weakestSkill(skills: Skill[] | null, week: number): Skill | null {
  const open = (skills ?? []).filter((s) => s.week <= week);
  if (!open.length) return null;
  const rank = (s: Skill) => (s.band === "unseen" ? -1 : s.pct ?? 0);
  const now = open.filter((s) => s.week === week);
  const pool = now.some((s) => rank(s) < 85) ? now : open;
  return [...pool].sort((a, b) => rank(a) - rank(b) || b.week - a.week)[0];
}
