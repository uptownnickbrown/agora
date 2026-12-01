/* Pip and learning: the shapes the screens read. Every one of these comes out
   of a normaliser in pip/api.ts, so a screen never touches a field the server
   might not have sent. */

export type Band = "unseen" | "bronze" | "silver" | "gold";

/* ───────── Call It ───────── */

export interface ForecastOption { id: string; label: string; detail: string }
export interface ForecastReason { id: string; text: string }
export interface ForecastFact { label: string; value: string; coin?: boolean; tone?: "up" | "down" | null }
export interface ForecastMine { pick: string; confidence: number; reason: string | null; because: string }
export interface ForecastStake { renown: number; coins: number }

export interface ForecastToday {
  id: string;
  day: number;
  prompt: string;
  options: ForecastOption[];
  reasons: ForecastReason[];
  good_id: string | null;
  /** the numbers behind the question, ready to show */
  facts: ForecastFact[];
  /** recent closes, oldest first (empty when the question is not about a price) */
  series: number[];
  /** a public catalyst worth a tag ("Festival tomorrow") */
  catalyst: string | null;
  closes_in_s: number | null;
  mine: ForecastMine | null;
  /** what a right call pays at 1, 2 and 3 feathers, when the server says */
  stakes: ForecastStake[];
  /** the skill this call exercises, in plain words */
  skill: string | null;
  /** renown a WRONG call still pays (or costs, when negative) at 1, 2 and 3 feathers; empty when the server does not say */
  wrong: number[];
  /** renown for calling it at all, right or wrong */
  called_renown: number;
  /** how the class is leaning, once you have sealed (empty until the server sends it) */
  split: SplitRow[];
}

export interface SplitRow { id: string; label: string; pct: number; count: number | null }

export interface ForecastYesterday {
  day: number | null;
  prompt: string;
  options: ForecastOption[];
  mine: ForecastMine | null;
  /** the option that came true */
  outcome: string | null;
  /** the real number or fact, in words ("Bread closed at 141") */
  actual: string | null;
  correct: boolean | null;
  reward: ForecastStake;
  split: SplitRow[];
  explanation: string;
  /** how Pip marked the reason chip, independent of luck */
  reason_ok: boolean | null;
  /** fair but not the strongest reason */
  reason_partial: boolean;
  reason_text: string | null;
  /** the reason that did hold, shown when theirs did not */
  sound_reason: string | null;
  /** the mark on the optional line in their own words, 0..100 */
  because_score: number | null;
  /** the market did not trade, so there is nothing to mark */
  void: boolean;
}

/** One resolved call from the student's own record. */
export interface ForecastPast { day: number; correct: boolean; confidence: number; kicker: string | null }

export interface Forecast {
  today: ForecastToday | null; yesterday: ForecastYesterday | null;
  /** days in a row with a call made */
  streak: number;
  /** right calls in a row */
  right_streak: number;
}

/* ───────── checks ───────── */

export interface DiagramSpec {
  xlab?: string; ylab?: string;
  lines?: { pts: number[][]; color?: string; label?: string; dashed?: boolean }[];
  points?: { q: number; p: number; label?: string }[];
  guides?: { q: number; p: number }[];
  hline?: { p: number; label?: string } | null;
}

export interface CheckQuestion {
  id: string;
  kind: "mcq" | "free";
  prompt: string;
  /** as shown (the server shuffles per student) */
  choices: string[];
  /** what to send back for each shown choice: the original index */
  choice_ids: number[];
  diagram: DiagramSpec | null;
  /** a line of the student's own numbers the question is built on */
  context: string | null;
  /** plain skill names this question exercises */
  skills: string[];
  lo_ids: string[];
  generated: boolean;
}

/** GET /tutor/check either deals a question or says there is nothing to ask. */
export type CheckDeal = { question: CheckQuestion; done?: false } | { question: null; done: true; message: string };

export interface CheckMastery { before: number | null; after: number | null; band: Band | null; band_before: Band | null; short: string | null }

export interface CheckResult {
  correct: boolean;
  /** 0..100, or null when the mark is simply right or wrong */
  score: number | null;
  feedback: string;
  /** the original index of the right choice, when the server reveals it */
  correct_id: number | null;
  effort_gained: number;
  renown_gained: number;
  /** follow-up rounds still open on a written answer */
  rounds_left: number;
  /** share of the class on each original choice index */
  split: { id: number; pct: number }[];
  mastery: CheckMastery | null;
  /** false when the answer was marked but the ledger did not move */
  counted: boolean;
  /** why not: the same question again today, or one resting after a miss */
  not_counted: "same_day" | "cooldown" | null;
}

/** What the card needs to run a question; the Roost and the Shop each supply their own. */
export interface CheckDriver {
  submit: (answer: { choice?: number; text?: string }) => Promise<CheckResult>;
  refine?: (text: string) => Promise<CheckResult>;
}

/* ───────── the ledger ───────── */

export interface EvidenceRow { source: "check" | "rush" | "forecast" | "other"; day: number | null; correct: boolean | null; note: string | null }

export interface Skill {
  lo_id: string;
  short: string;
  text: string;
  bloom: string | null;
  week: number;
  pct: number | null;
  attempts: number;
  band: Band;
  next_band: Band | null;
  /** how many pieces of evidence came from each kind of play */
  sources: { check: number; rush: number; forecast: number };
  evidence: EvidenceRow[];
}

/* ───────── chat ───────── */

export interface ChatMsg { role: "user" | "tutor"; content: string; canned?: boolean; failed?: boolean }
export interface ChatReply { reply: string; canned: boolean; budget_spent: boolean }

/* ───────── the client ───────── */

export interface PipApi {
  forecast(): Promise<Forecast | null>;
  call(body: { pick: string; confidence: number; reason: string | null; because?: string }): Promise<Forecast | null>;
  /** the student's resolved calls, newest first (empty on a server with no record) */
  pastCalls(): Promise<ForecastPast[]>;
  deal(lo?: string | null): Promise<CheckDeal>;
  answer(q: CheckQuestion, a: { choice?: number; text?: string }): Promise<CheckResult>;
  refine(q: CheckQuestion, text: string): Promise<CheckResult>;
  mastery(): Promise<Skill[]>;
  history(): Promise<ChatMsg[]>;
  chat(message: string): Promise<ChatReply>;
}
