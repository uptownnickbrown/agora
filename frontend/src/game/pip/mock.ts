/* A Pip who lives in memory, for the Lab: the forecast can be sealed, the
   letter answered (wrong picks come with Pip's note on that exact option), a
   second go taken, a case made for a wrong pick, written answers refined and
   the chat talked to, with no backend. Everything goes through the same
   normalisers as live data, in either server contract:
     stage 4 (default): choice_ids 0..n-1, answers by position, why_wrong, appeals, the week's feathers
     stage 3: shuffled bank indices, answers by bank index, no notes, no appeals, no feathers */
import { normAppeal, normDeal, normForecast, normQuestion, normResult, normSkills, normTape } from "./api";
import { fixtureBoard, fixtureHistory, fixtureMine, fixturePouch, fixtureQuestions, fixtureReplies, fixtureSkills, fixtureToday, fixtureTodayQuiet, fixtureTodayRains, fixtureYesterday, Life, oldExplanation } from "./fixtures";
import type { ChatMsg, PipApi } from "./types";

export interface MockPipOptions {
  life?: Life;
  /** today's call is already sealed */
  called?: boolean;
  yesterday?: "right" | "wrong" | "sat" | "bold" | "thin" | "rains" | "jump" | "shaky" | "none";
  /** today's question: the festival call, a quiet-day question the morning the drought broke, or a first quiet morning */
  today?: "festival" | "rains" | "quiet";
  /** the class's leaning is sent before the student seals (a server that shows the crowd first) */
  crowdFirst?: boolean;
  /** no forecasts on this server at all */
  noForecast?: boolean;
  letter?: "mcq" | "diagram" | "free" | "bakery";
  chat?: "empty" | "history" | "spent" | "down";
  /** which server to imitate (default 4) */
  stage?: 3 | 4;
  /** the week's feathers before today's call (stage 4 only) */
  pouch?: "fresh" | "mid" | "low";
  /** how an appeal goes: Pip judges it, or nobody is at the desk */
  appeal?: "judge" | "offline";
  /** ms each call takes */
  delay?: number;
}

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

export function createMockPip(o: MockPipOptions = {}): PipApi {
  const delay = o.delay ?? 350;
  const life = o.life ?? "mid";
  const stage = o.stage ?? 4;
  const pouch = fixturePouch[o.pouch ?? "mid"];
  let mine = o.called ? { ...fixtureMine } : null;
  if (mine && stage === 4) mine.confidence = Math.min(mine.confidence, Math.max(1, pouch.allowance - pouch.spent));
  const skills = fixtureSkills(life);
  let dealt = 0, replies = 0, rounds = 2, appealsLeft = 3;
  const answered = new Set<string>(), appealed = new Set<string>();
  const order: (keyof typeof fixtureQuestions)[] = o.letter === "free" ? ["free", "mcq", "diagram"] : o.letter === "diagram" ? ["diagram", "free", "mcq"] : o.letter === "bakery" ? ["bakery", "mcq", "diagram"] : ["mcq", "diagram", "free"];
  const history: ChatMsg[] = o.chat === "history" || o.chat === "spent" ? fixtureHistory.map((m) => ({ role: m.role as ChatMsg["role"], content: m.content })) : [];

  const feathers = () => {
    const today = mine?.confidence ?? 0, spent = pouch.spent + today, left = pouch.allowance - spent;
    return { ...pouch, spent, left, max_today: Math.max(1, Math.min(3, left + today)) };
  };
  const forecast = () => {
    if (o.noForecast) return null;
    const y: any = o.yesterday === "none" || life === "fresh" ? null : { ...fixtureYesterday[o.yesterday ?? "right"] };
    if (y && stage === 3) { y.explanation = oldExplanation; y.context = { ...y.context }; }
    const base = o.today === "rains" ? fixtureTodayRains : o.today === "quiet" ? fixtureTodayQuiet : fixtureToday;
    const today: any = { ...base, mine };
    // the class's leaning arrives once you have sealed (or before, on a server that shows the crowd first)
    if (mine || o.crowdFirst) {
      const lean = o.today === "quiet" ? [1, 9, 2] : [5, 3, 13];
      const n = lean.reduce((s, x) => s + x, 0);
      today.class_split = { n, options: base.options.map((op, i) => ({ id: op.id, label: op.label, n: lean[i], pct: Math.round((lean[i] / n) * 100), mine: mine?.pick === op.id })) };
    }
    if (stage === 4) today.feathers = feathers();
    else today.context = { ...base.context, how: undefined };
    return normForecast({ today, yesterday: y, streak: { days: life === "late" ? 31 : life === "fresh" ? 0 : 3, right: o.yesterday === "wrong" || o.yesterday === "thin" || o.yesterday === "rains" || o.yesterday === "jump" ? 0 : life === "late" ? 6 : 3 } });
  };
  const bump = (lo: string, up: boolean) => {
    const s = skills.find((x) => x.lo_id === lo);
    if (!s) return null;
    const before = s.pct ?? 0, bandBefore = s.band;
    s.attempts += 1;
    // like the server's running average: a good answer on a nearly full seal can still land a point under it
    s.pct = Math.max(5, Math.min(99, before + (up ? (before >= 90 ? -1 : 14) : -6)));
    s.band = s.pct > 70 ? "gold" : s.pct > 40 ? "silver" : "bronze";
    s.evidence = [{ source: "check", day: 25, correct: up }, ...s.evidence];
    return { before: bandBefore === "unseen" ? 0 : before, after: s.pct, band: s.band, band_before: bandBefore, short: s.short };
  };
  /** The question as this server would send it. */
  const asServed = (q: any) => (stage === 4 && q.choices?.length ? { ...q, choice_ids: q.choices.map((_: string, i: number) => i) } : q);

  return {
    async forecast() { await wait(delay); return forecast(); },
    async call(body) {
      await wait(delay + 250);
      if (stage === 4) {
        const f = feathers();
        if (body.confidence > f.max_today) throw new Error(`You have ${f.max_today} ${f.max_today === 1 ? "feather" : "feathers"} to spend on today's call: the week's ${f.allowance} are spread over the whole week.`);
      }
      mine = { pick: body.pick, confidence: body.confidence, reason: body.reason ?? "r1", because: body.because ?? "" };
      return forecast();
    },
    async pastCalls() {
      await wait(Math.min(delay, 150));
      if (life === "fresh") return [];
      // a merchant who says Certain more often than the record supports
      const rows: [boolean, number][] = [[o.yesterday !== "wrong" && o.yesterday !== "thin" && o.yesterday !== "rains" && o.yesterday !== "jump", o.yesterday === "wrong" || o.yesterday === "bold" ? 3 : 2], [true, 3], [false, 3], [true, 1], [false, 3], [true, 2], [true, 3], [false, 1], [false, 3], [true, 2]];
      return rows.slice(o.yesterday === "none" || o.yesterday === "sat" ? 1 : 0).map(([correct, confidence], i) => ({ day: 24 - i, correct, confidence, kicker: null }));
    },
    async tape(good, metric) { await wait(Math.min(delay, 200)); return stage === 4 ? normTape(fixtureBoard, good, metric) : null; },
    async deal(lo) {
      await wait(delay);
      const key = order[dealt % order.length];
      dealt += 1; rounds = 2;
      const q: any = asServed(fixtureQuestions[key]);
      const s = lo ? skills.find((x) => x.lo_id === lo) : null;
      return normDeal(s ? { ...q, lo_ids: [s.lo_id], shorts: [s.short] } : q);
    },
    async answer(q, a) {
      await wait(delay + 500);
      const raw: any = Object.values(fixtureQuestions).find((x) => x.question_id === q.id);
      if (q.kind === "mcq") {
        const bank: number[] = raw.choice_ids;                         // displayed position -> the bank's own index
        const rightPos = bank.indexOf(raw._answer);
        // a stage-4 server is sent positions; a stage-3 server the bank index it sent
        const pickedPos = stage === 4 ? Number(a.pos ?? a.choice) : bank.indexOf(Number(a.choice));
        const correct = pickedPos === rightPos;
        const again = answered.has(q.id);
        answered.add(q.id);
        const mastery = again ? undefined : (bump(q.lo_ids[0], correct), undefined);
        const total = 23;
        const note: string | null = correct ? null : raw._why_wrong?.[bank[pickedPos]] ?? null;
        const right = raw.choices[rightPos];
        const out: any = {
          correct, score: correct ? 100 : 0, effort_gained: correct && dealt === 1 && !again ? 2 : 0, counted: !again, mastery,
          ...(again ? { not_counted_reason: "same_day" } : {}),
          correct_choice: stage === 4 ? rightPos : raw._answer, correct_pos: rightPos,
          choice_ids: stage === 4 ? bank.map((_, i) => i) : bank,
          class_split: { n: total, options: bank.map((b, pos) => ({ pos, choice_id: stage === 4 ? pos : b, pct: raw._split[b], n: Math.round((raw._split[b] / 100) * total), mine: pos === pickedPos, correct: pos === rightPos })) },
        };
        if (stage === 4) {
          out.why_wrong = note;
          out.feedback = correct ? `Precisely so. ${raw._why}` : `Not quite. ${note ? `${note} ` : ""}The answer: "${right}". ${raw._why}`;
        } else out.feedback = correct ? `Precisely so. ${raw._why}` : `Not quite. The answer: "${right}". ${raw._why}`;
        return normResult(out, normQuestion(asServed(raw)));
      }
      const long = (a.text ?? "").length > 80;
      return normResult({
        correct: long, score: long ? 86 : 52, rounds_left: rounds, effort_gained: long && dealt === 1 ? 2 : 0, mastery: (bump(q.lo_ids[0], long), undefined),
        feedback: long ? "Yes. You gave up less to make wool than anyone else, so the town gets more wool for the same effort, and trade spreads the gain around."
          : "You have the right instinct, but you have only said that trade is good. *Why* is the town richer? Think about what you give up to make each thing.",
      });
    },
    async refine(q, text) {
      await wait(delay + 600);
      rounds = Math.max(0, rounds - 1);
      // a clarifying question gets an answer and no mark, as the server does
      if (/\?\s*$/.test(text.trim())) return normResult({ counted: false, rounds_left: rounds, feedback: "Opportunity cost is what you give up for the next best use of the same effort. Now try the answer again with that in it." });
      const good = /cost|give up|cheap|less effort|opportunity/i.test(text) || text.length > 70;
      return normResult({
        correct: good, score: good ? 91 : 58, rounds_left: rounds, mastery: (bump(q.lo_ids[0], good), undefined),
        feedback: good ? "That is it: you named the opportunity cost. Lowest cost makes it, everyone trades, the same effort buys the town more."
          : "Closer. Name what you give up when you make bread instead of wool, and compare it with what a baker gives up.",
      });
    },
    async appeal(q, text) {
      await wait(delay + 900);
      if (stage === 3) throw new Error("Pip cannot hear appeals on this server yet.");
      if (text.trim().length < 12) throw new Error("Give Pip a sentence or two: what you read in the question, and why your answer follows.");
      if (appealed.has(q.id)) throw new Error("You have already made your case on this one. Pip and your instructor have it.");
      if (appealsLeft <= 0) throw new Error("That is three appeals today. Bring the next one tomorrow.");
      appealed.add(q.id); appealsLeft -= 1;
      if (o.appeal === "offline") return normAppeal({ appeal: true, upheld: null, score: null, feedback: "", picked: null, counted: false, effort_gained: 0, appeals_left: appealsLeft });
      const holds = /depend|if |read|assum|short run|this range/i.test(text) && text.length > 40;
      return normAppeal({
        appeal: true, upheld: holds, score: holds ? 82 : 35, counted: holds, effort_gained: 0, appeals_left: appealsLeft, picked: null,
        feedback: holds
          ? "That is a fair reading. If you take the question to mean only the first day after the change, your answer follows from what you saw. I have counted your reasoning, at a little under a straight right answer."
          : "I follow you, but the numbers in the question do not leave room for it: takings fell when the tag rose, and that only happens when enough buyers walk away.",
      });
    },
    async mastery() { await wait(Math.min(delay, 150)); return normSkills(skills.map((s) => ({ ...s, recent: s.evidence, sources: { check: s.evidence.filter((e) => e.source === "check").length, rush: s.evidence.filter((e) => e.source === "rush").length, forecast: s.evidence.filter((e) => e.source === "forecast").length }, next_band: s.band === "gold" ? null : s.band === "silver" ? "gold" : s.band === "bronze" ? "silver" : "bronze" }))); },
    async history() { await wait(delay); return history; },
    async chat() {
      await wait(delay + 900);
      if (o.chat === "down") throw new Error("offline");
      if (o.chat === "spent") return { reply: "From my notes: when a price rises and takings fall, buyers are sensitive there. Try a lower tag and compare the day's total.", canned: true, budget_spent: true };
      return { reply: fixtureReplies[replies++ % fixtureReplies.length], canned: false, budget_spent: false };
    },
  };
}
