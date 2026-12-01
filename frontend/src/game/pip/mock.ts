/* A Pip who lives in memory, for the Lab: the forecast can be sealed, the
   letter answered, written answers refined and the chat talked to, with no
   backend. Everything goes through the same normalisers as live data. */
import { normDeal, normForecast, normResult, normSkills } from "./api";
import { fixtureHistory, fixtureMine, fixtureQuestions, fixtureReplies, fixtureSkills, fixtureToday, fixtureYesterday, Life } from "./fixtures";
import type { ChatMsg, PipApi } from "./types";

export interface MockPipOptions {
  life?: Life;
  /** today's call is already sealed */
  called?: boolean;
  yesterday?: "right" | "wrong" | "sat" | "bold" | "none";
  /** no forecasts on this server at all */
  noForecast?: boolean;
  letter?: "mcq" | "diagram" | "free";
  chat?: "empty" | "history" | "spent" | "down";
  /** ms each call takes */
  delay?: number;
}

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

export function createMockPip(o: MockPipOptions = {}): PipApi {
  const delay = o.delay ?? 350;
  const life = o.life ?? "mid";
  let mine = o.called ? { ...fixtureMine } : null;
  const skills = fixtureSkills(life);
  let dealt = 0, replies = 0, rounds = 2;
  const order: (keyof typeof fixtureQuestions)[] = o.letter === "free" ? ["free", "mcq", "diagram"] : o.letter === "diagram" ? ["diagram", "free", "mcq"] : ["mcq", "diagram", "free"];
  const history: ChatMsg[] = o.chat === "history" || o.chat === "spent" ? fixtureHistory.map((m) => ({ role: m.role as ChatMsg["role"], content: m.content })) : [];

  const forecast = () => (o.noForecast ? null : normForecast({
    today: { ...fixtureToday, mine },
    yesterday: o.yesterday === "none" || life === "fresh" ? null : fixtureYesterday[o.yesterday ?? "right"],
    streak: { days: life === "late" ? 31 : life === "fresh" ? 0 : 3, right: o.yesterday === "wrong" ? 0 : life === "late" ? 6 : 3 },
  }));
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

  return {
    async forecast() { await wait(delay); return forecast(); },
    async call(body) {
      await wait(delay + 250);
      mine = { pick: body.pick, confidence: body.confidence, reason: body.reason ?? "r1", because: body.because ?? "" };
      return forecast();
    },
    async pastCalls() {
      await wait(Math.min(delay, 150));
      if (life === "fresh") return [];
      // a merchant who says Certain more often than the record supports
      const rows: [boolean, number][] = [[o.yesterday !== "wrong", o.yesterday === "wrong" || o.yesterday === "bold" ? 3 : 2], [true, 3], [false, 3], [true, 1], [false, 3], [true, 2], [true, 3], [false, 1], [false, 3], [true, 2]];
      return rows.slice(o.yesterday === "none" || o.yesterday === "sat" ? 1 : 0).map(([correct, confidence], i) => ({ day: 24 - i, correct, confidence, kicker: null }));
    },
    async deal(lo) {
      await wait(delay);
      const key = order[dealt % order.length];
      dealt += 1; rounds = 2;
      const q: any = fixtureQuestions[key];
      const s = lo ? skills.find((x) => x.lo_id === lo) : null;
      return normDeal(s ? { ...q, lo_ids: [s.lo_id], shorts: [s.short] } : q);
    },
    async answer(q, a) {
      await wait(delay + 500);
      const raw: any = Object.values(fixtureQuestions).find((x) => x.question_id === q.id);
      if (q.kind === "mcq") {
        const correct = a.choice === raw._answer;
        bump(q.lo_ids[0], correct);
        const total = 23;
        return normResult({
          correct, score: correct ? 100 : 0, feedback: raw._why, correct_choice: raw._answer, effort_gained: correct && dealt === 1 ? 2 : 0, counted: true,
          class_split: { n: total, options: Object.keys(raw._split).map((k) => ({ choice_id: +k, pct: raw._split[k], n: Math.round((raw._split[k] / 100) * total), correct: +k === raw._answer })) },
        });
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
      const good = /cost|give up|cheap|less effort|opportunity/i.test(text) || text.length > 70;
      return normResult({
        correct: good, score: good ? 91 : 58, rounds_left: rounds, mastery: (bump(q.lo_ids[0], good), undefined),
        feedback: good ? "That is it: you named the opportunity cost. Lowest cost makes it, everyone trades, the same effort buys the town more."
          : "Closer. Name what you give up when you make bread instead of wool, and compare it with what a baker gives up.",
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
