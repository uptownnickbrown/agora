/* Fixtures for Pip's screens, in the SERVER's shapes (they go through the same
   normalisers as live data), so the Lab exercises the real adapter. */
import type { DiagramSpec } from "./types";

export type Life = "fresh" | "mid" | "late";

/* ───────── Call It (GET /forecast) ───────── */

const OPTIONS = (up: string, same: string, down: string) => [
  { id: "up", label: "Higher", detail: up }, { id: "same", label: "About the same", detail: same }, { id: "down", label: "Lower", detail: down },
];

export const fixtureToday = {
  id: "fc-day-25", day: 25, template: "festival_eve", kicker: "Festival tomorrow", good_id: "bread", good_name: "Bread", metric: "close", unit: "coppers",
  prompt: "The Lantern Festival opens tomorrow. Bread settled at 132 yesterday. Where will it settle today?",
  options: OPTIONS("139 coppers or more", "126 to 138 coppers", "125 coppers or less"),
  reasons: [
    { id: "r1", text: "Sharp traders stock up early and bid the price up before the crowds arrive." },
    { id: "r2", text: "Makers hurry to finish goods for the festival, and a bigger supply pushes the price down first." },
    { id: "r3", text: "Prices always rise the day a festival is announced." },
    { id: "r4", text: "The crowds are not here yet, so today's buyers and sellers are the same as yesterday's." },
  ],
  context: {
    series: [118, 121, 119, 124, 127, 131, 132], condition: null, base: 132, up_at: 139, down_at: 125, unit: "coppers",
    how: "A day's price is the average of the day's trades, weighted by units and held inside the town's price band, so one odd trade cannot decide it.",
  },
  lo: { id: "ch3-shift-vs-movement", short: "Shift vs. movement" },
  state: "open", closes_in_s: 18_720,
  mine: null as null | { pick: string; confidence: number; reason: string; because: string | null },
  rewards: { right: { 1: { coins: 5, renown: 4 }, 2: { coins: 10, renown: 8 }, 3: { coins: 18, renown: 12 } }, called: { renown: 2 }, unsure_wrong: { 1: 2, 2: 1, 3: 0 } },
};

/** A quiet-day question the morning the drought broke: the server's sentence is wrong, and the world says so. */
export const fixtureTodayRains = {
  ...fixtureToday, id: "fc-day-25-rains", template: "quiet_jump", kicker: "A price jumped", good_id: "grain", good_name: "Grain",
  prompt: "Grain jumped 56% yesterday and settled at 14. Nothing else is in the news. Where will it settle today?",
  options: OPTIONS("16 coppers or more", "13 to 15 coppers", "12 coppers or less"),
  reasons: [
    { id: "r1", text: "A price that rose will keep rising because it is rising." },
    { id: "r2", text: "A jump above the usual price draws in new sellers, and their supply pulls it back." },
    { id: "r3", text: "With no news today, the new price is where buyers and sellers last agreed, so it mostly holds." },
    { id: "r4", text: "Whatever pushed the price up is still working its way through the market." },
  ],
  context: { ...fixtureToday.context, series: [6, 5, 5, 6, 8, 9, 14], base: 14, up_at: 16, down_at: 12 },
  lo: { id: "ch3-equilibrium", short: "Equilibrium" },
};

/** A first morning: no news, a price that has not moved, and a market already trading. */
export const fixtureTodayQuiet = {
  ...fixtureToday, id: "fc-day-1", day: 1, template: "quiet_close", kicker: "A quiet day", good_id: "wood", good_name: "Wood",
  prompt: "No news today. Wood settled at 7 yesterday. Where will it settle today?",
  options: OPTIONS("9 coppers or more", "6 to 8 coppers", "5 coppers or less"),
  reasons: [
    { id: "r1", text: "Prices only ever go up." },
    { id: "r2", text: "Yesterday's close may have been a high print, so ordinary haggling nudges it back down." },
    { id: "r3", text: "Yesterday's close may have been a low print, so ordinary haggling nudges it back up." },
    { id: "r4", text: "With no news, nothing has shifted supply or demand, so the price stays near where buyers and sellers last agreed." },
  ],
  context: { ...fixtureToday.context, series: [7, 7, 7, 7], base: 7, up_at: 9, down_at: 5 },
  lo: { id: "ch3-equilibrium", short: "Equilibrium" },
};

/** The market board's row for each fixture question's good, as GET /market/board sends it. */
export const fixtureBoard = {
  goods: [
    { id: "bread", name: "Bread", going: 141, last_close: 136, volume_today: 9 },
    { id: "grain", name: "Grain", going: 9, last_close: 8, volume_today: 48 },
    { id: "wood", name: "Wood", going: 8, last_close: 7, volume_today: 12 },
  ],
};

export const fixtureMine = { pick: "up", confidence: 3, reason: "r1", because: "More buyers tomorrow and the same number of ovens." };

const yesterdayBase = {
  id: "fc-day-24", day: 24, template: "drought_grain", kicker: "The drought", good_id: "grain", good_name: "Grain", metric: "close", unit: "coppers",
  prompt: "The drought is in its third day, so less grain is coming to market. Grain closed at 21 yesterday. Where will it close today?",
  options: OPTIONS("24 coppers or more", "19 to 23 coppers", "18 coppers or less"),
  reasons: [
    { id: "r1", text: "A drought hurts farmers, so the price of what they sell must fall.", sound: false },
    { id: "r2", text: "Anyone with grain in the barn sells early out of worry, which briefly swamps the buyers.", sound: false },
    { id: "r3", text: "Millers hold grain in store, so the shortage takes a few days to bite.", sound: false },
    { id: "r4", text: "Less grain reaches the market, so supply shifts left and the price rises.", sound: true },
  ],
  context: { series: [17, 18, 18, 19, 20, 21, 21], condition: { kind: "drought", title: "Drought!", art: "events/drought" }, base: 21, up_at: 24, down_at: 18, unit: "coppers" },
  state: "resolved", outcome: { option: "up", label: "Higher", actual: 29, base: 21, void: false },
  class_split: { n: 23, options: [{ id: "up", label: "Higher", n: 14, pct: 61, mine: false }, { id: "same", label: "About the same", n: 6, pct: 26, mine: false }, { id: "down", label: "Lower", n: 3, pct: 13, mine: false }] },
  explanation: "Grain settled at 29 for the day (the average of the day's trades by units, held inside the town's price band; yesterday 21). The price rose. A drought is a shift of supply to the left: less grain at every price, so buyers who still wanted it bid the price up.",
};

/** The same day as an older server tells it: the last print, no figure named. */
export const oldExplanation = "Grain closed at 29 (yesterday 21). The price rose. A drought is a shift of supply to the left: less grain at every price, so buyers who still wanted it bid the price up.";

/** The week's feathers as `today.feathers` carries them, before today's call is counted. */
export const fixturePouch = {
  fresh: { week: 4, allowance: 12, spent: 0 },
  mid: { week: 4, allowance: 12, spent: 5 },
  low: { week: 4, allowance: 12, spent: 11 },
} as const;

export const fixtureYesterday = {
  right: { ...yesterdayBase, mine: { pick: "up", confidence: 2, reason: "r4", because: "Fewer sacks, same hungry millers." }, correct: true, reward: { coins: 10, renown: 10, reason_score: 100, reason_note: "sound", because_score: 85, streak: 3, right_streak: 3 } },
  wrong: { ...yesterdayBase, mine: { pick: "down", confidence: 3, reason: "r1", because: null }, correct: false, reward: { coins: 0, renown: 2, reason_score: 0, reason_note: "tempting", because_score: null, streak: 3, right_streak: 0 } },
  sat: { ...yesterdayBase, mine: null, correct: null, reward: null },
  /** right when most of the class was wrong */
  bold: {
    ...yesterdayBase, mine: { pick: "up", confidence: 3, reason: "r4", because: null }, correct: true,
    class_split: { n: 23, options: [{ id: "up", label: "Higher", n: 4, pct: 17, mine: true }, { id: "same", label: "About the same", n: 6, pct: 26, mine: false }, { id: "down", label: "Lower", n: 13, pct: 57, mine: false }] },
    reward: { coins: 18, renown: 14, reason_score: 100, reason_note: "sound", because_score: null, streak: 3, right_streak: 3 },
  },
  /** the quiet-day question asked the morning the drought broke: the tape went the other way, and the news is why */
  rains: {
    ...yesterdayBase, template: "quiet_jump", kicker: "A price jumped",
    prompt: "Grain jumped 56% yesterday and settled at 14. Nothing else is in the news. Where will it settle today?",
    options: OPTIONS("16 coppers or more", "13 to 15 coppers", "12 coppers or less"),
    reasons: [
      { id: "r1", text: "A price that rose will keep rising because it is rising.", sound: false },
      { id: "r2", text: "A jump above the usual price draws in new sellers, and their supply pulls it back.", sound: false },
      { id: "r3", text: "With no news today, the new price is where buyers and sellers last agreed, so it mostly holds.", sound: true },
      { id: "r4", text: "Whatever pushed the price up is still working its way through the market.", sound: false },
    ],
    context: { series: [6, 5, 5, 6, 8, 9, 14], condition: null, base: 14, up_at: 16, down_at: 12, unit: "coppers" },
    outcome: { option: "down", label: "Lower", actual: 9, base: 14, void: false },
    mine: { pick: "same", confidence: 2, reason: "r3", because: null }, correct: false,
    class_split: { n: 9, options: [{ id: "up", label: "Higher", n: 1, pct: 11, mine: false }, { id: "same", label: "About the same", n: 6, pct: 67, mine: true }, { id: "down", label: "Lower", n: 2, pct: 22, mine: false }] },
    reward: { coins: 0, renown: 3, reason_score: 100, reason_note: "sound", because_score: null, streak: 3, right_streak: 0 },
    explanation: "Grain settled at 9 for the day (the average of the day's trades by units, held inside the town's price band; yesterday 14). The price came back. A price above where sellers would happily offer draws new supply that pulls it down. The textbook reasoning pointed to \"about the same\" and the tape went the other way. That happens when other news or a small sample pushes back, and it does not make the reasoning wrong.",
  },
  /** the professor's day: fish jumped with no news and came back; "mostly holds" was the server's sound chip */
  jump: {
    ...yesterdayBase, template: "quiet_jump", kicker: "A price jumped", good_id: "fish", good_name: "Fish",
    prompt: "Fish jumped 26% yesterday and settled at 58. Nothing else is in the news. Where will it settle today?",
    options: OPTIONS("64 coppers or more", "53 to 63 coppers", "52 coppers or less"),
    reasons: [
      { id: "r1", text: "With no news today, the new price is where buyers and sellers last agreed, so it mostly holds.", sound: true },
      { id: "r2", text: "A jump above the usual price draws in new sellers, and their supply pulls it back.", sound: false },
      { id: "r3", text: "Whatever pushed the price up is still working its way through the market.", sound: false },
      { id: "r4", text: "A price that rose will keep rising because it is rising.", sound: false },
    ],
    context: { series: [54, 49, 55, 55, 55, 46, 58], condition: null, base: 58, up_at: 64, down_at: 52, unit: "coppers" },
    outcome: { option: "down", label: "Lower", actual: 52, base: 58, void: false },
    mine: { pick: "same", confidence: 3, reason: "r1", because: null }, correct: false,
    class_split: { n: 8, options: [{ id: "up", label: "Higher", n: 2, pct: 25, mine: false }, { id: "same", label: "About the same", n: 6, pct: 75, mine: true }, { id: "down", label: "Lower", n: 0, pct: 0, mine: false }] },
    reward: { coins: 0, renown: 5, reason_score: 100, reason_note: "sound", because_score: null, streak: 5, right_streak: 0 },
    explanation: "Fish settled at 52 for the day (the average of the day's trades by units, held inside the town's price band; yesterday 58). The price came back. A price above where sellers would happily offer draws new supply that pulls it down. The textbook reasoning pointed to \"about the same\" and the tape went the other way. That happens when other news or a small sample pushes back, and it does not make the reasoning wrong.",
  },
  /** the regular's day 28: right on Higher, with a reason that argues the opposite */
  shaky: {
    ...yesterdayBase, template: "caravan_rush", kicker: "A caravan has come to town", good_id: "garments", good_name: "Garments",
    prompt: "A trade caravan has arrived, hungry for garments. Garments settled at 154 yesterday. Where will it settle today?",
    options: OPTIONS("173 coppers or more", "136 to 172 coppers", "135 coppers or less"),
    reasons: [
      { id: "r1", text: "The caravan only buys so much, and the town's own supply covers it.", sound: false },
      { id: "r2", text: "A big buyer gets a bulk discount, so the price falls.", sound: false },
      { id: "r3", text: "More buyers means demand shifts right, so the price rises.", sound: true },
      { id: "r4", text: "Merchants who see a caravan pour goods onto the market, and supply swamps the new buyers.", sound: false },
    ],
    context: { series: [150, 158, 169, 154], condition: null, base: 154, up_at: 173, down_at: 135, unit: "coppers" },
    outcome: { option: "up", label: "Higher", actual: 181, base: 154, void: false },
    mine: { pick: "up", confidence: 2, reason: "r1", because: null }, correct: true,
    reward: { coins: 60, renown: 8, reason_score: 30, reason_note: "tempting", because_score: null, streak: 4, right_streak: 1 },
    explanation: "Garments settled at 181 for the day (the average of the day's trades by units, held inside the town's price band; yesterday 154). The price rose. A caravan is a burst of extra buyers, which shifts demand right.",
  },
  /** a thin day: one sale set the price, and the textbook reasoning lost to the tape */
  thin: {
    ...yesterdayBase, outcome: { option: "same", label: "About the same", actual: 21, base: 21, void: false },
    mine: { pick: "up", confidence: 2, reason: "r4", because: null }, correct: false,
    reward: { coins: 0, renown: 3, reason_score: 100, reason_note: "sound", because_score: null, streak: 3, right_streak: 0 },
    explanation: "Grain settled at 21 for the day (the average of the day's trades by units, held inside the town's price band; yesterday 21). Only 1 unit changed hands, so one keen buyer or seller set the day's price. The shift may be real; the sample was tiny. The textbook reasoning pointed to \"higher\" and the tape went the other way. One quiet day does not make the reasoning wrong.",
  },
};

/* ───────── checks ───────── */

const ceiling: DiagramSpec = {
  xlab: "Loaves", ylab: "Price",
  lines: [{ pts: [[8, 92], [92, 8]], color: "terracotta", label: "D" }, { pts: [[8, 8], [92, 92]], color: "sage", label: "S" }],
  points: [{ q: 50, p: 50, label: "E" }], guides: [{ q: 50, p: 50 }, { q: 30, p: 30 }, { q: 70, p: 30 }],
  hline: { p: 30, label: "ceiling" },
};

export const fixtureQuestions = {
  /** the professor's letter: a bank question about "your bakery" for a student who owns none */
  bakery: {
    question_id: "w5-cost-types", kind: "mcq", lo_ids: ["ch7-fixed-variable"], shorts: ["Cost types"], bloom: "Understand", generated: false, diagram: null, context: null,
    prompt: "Your bakery's build cost vs the flour it consumes daily are, respectively:",
    choices: ["Fixed cost and variable cost", "Variable cost and fixed cost", "Both variable costs", "Both sunk costs"],
    choice_ids: [0, 1, 2, 3],
    _answer: 0,
    _why: "The bakery is paid for once whatever you bake (**fixed**); the flour rises and falls with every loaf (**variable**).",
    _split: { 0: 61, 1: 18, 2: 14, 3: 7 },
    _why_wrong: { 1: "The labels are swapped: flour comes and goes with each batch, the building does not.", 2: "Both feel like running costs, but the building does not change with how much you bake.", 3: "Sunk means already spent and gone. The flour you buy tomorrow is not spent yet." } as Record<number, string>,
  },
  mcq: {
    question_id: "w3-revenue-own", kind: "mcq", lo_ids: ["ch5-total-revenue"], shorts: ["Revenue test"], bloom: "Apply", generated: false, diagram: null,
    context: "Yesterday you tagged bread at 150 and sold 4 loaves. The day before, at 130, you sold 7.",
    prompt: "You raised your bread tag from 130 to 150 and your takings fell from 910 to 600. What does that tell you about your customers?",
    choices: [
      "They barely notice price, so the tag should go higher still.",
      "Nothing. Takings always fall when a price rises.",
      "They are price sensitive here: the higher tag lost them more sales than it gained.",
      "Supply shifted left, so fewer loaves were available.",
    ],
    /** an older server sends the bank's own indices, shuffled; a hardened one sends 0..n-1 (mock.ts picks) */
    choice_ids: [0, 3, 2, 1],
    _answer: 2,
    _why: "Price went up and total takings went down, so demand in that range is **elastic**: buyers walked faster than the tag climbed. Between 130 and 150 the lower tag earns more.",
    _split: { 0: 22, 1: 9, 2: 57, 3: 12 },
    /** Pip's note on each wrong option, by the bank's own index */
    _why_wrong: {
      0: "If they barely noticed the price, nearly as many would have bought at 150 and your takings would have gone up. They went down, so the extra 20 a loaf cost you more customers than it was worth.",
      3: "A higher price can lift takings or sink them, depending on how many buyers walk away. If only a few leave, the dearer loaf earns more. So a fall is telling you something about these particular customers.",
      1: "Nothing changed on your side of the counter: you had the loaves to sell. This is buyers answering a price you chose, a move along their demand, so look at how many of them stayed.",
    } as Record<number, string>,
  },
  diagram: {
    question_id: "w3-ceiling-diagram", kind: "mcq", lo_ids: ["ch3-price-ceiling"], shorts: ["Price controls"], bloom: "Analyze", generated: true, diagram: ceiling, context: null,
    prompt: "The Crown caps bread at 30. Using the diagram, what happens at the cap?",
    choices: ["A shortage of 40 loaves: buyers want 70, bakers bring 30.", "A surplus of 40 loaves.", "Nothing changes; the market still clears at E.", "The price rises above 50."],
    choice_ids: [0, 1, 2, 3],
    _answer: 0,
    _why: "Below the price where the curves cross, buyers want more (70) than sellers bring (30). The gap of **40** is the shortage, and somebody goes home without bread.",
    _split: { 0: 48, 1: 27, 2: 15, 3: 10 },
    _why_wrong: {
      1: "A surplus is what a price floor makes, with the price held above where the curves cross. This cap sits below that point, so check which curve reaches further at 30.",
      2: "A cap above E would change nothing. At 30 it sits below E, so the market cannot get there. Read off what buyers want and what bakers bring at 30.",
      3: "The cap is the most anyone may charge, so the price cannot climb past 30. The pressure that would push it up turns into a queue at the counter instead.",
    } as Record<number, string>,
  },
  free: {
    question_id: "w1-trade-free", kind: "free", lo_ids: ["ch2-comparative-advantage"], shorts: ["Comparative advantage"], bloom: "Analyze", generated: false, diagram: null, context: null, choices: [],
    prompt: "Your aptitude gives you triple yield in wool. In a sentence or two: why does the whole town end up richer when you gather wool and trade, instead of making a little of everything yourself?",
  },
};

/* ───────── the ledger ───────── */

const LOS: [number, string, string, string, string][] = [
  [1, "ch2-scarcity", "Scarcity & choice", "Understand", "Explain why scarcity, wanting more than the available resources can provide, forces every chooser to give something up, and distinguish scarcity from a shortage."],
  [1, "ch2-opportunity-cost", "Opportunity cost", "Apply", "Given two competing uses for the same scarce resource (effort, coins, or cargo space), identify the opportunity cost of a choice as the value of the next-best alternative forgone."],
  [1, "ch2-budget-constraint", "Budget constraints", "Apply", "Given goods prices and a coin budget, determine which bundles are affordable and describe how a price change re-tilts the tradeoff between goods."],
  [1, "ch2-comparative-advantage", "Comparative advantage", "Analyze", "Using two producers' opportunity costs, determine who should specialize in which good and explain why voluntary trade leaves both sides better off."],
  [1, "ch2-marginal-thinking", "Marginal thinking", "Evaluate", "Decide whether to take one more unit of an action by comparing its marginal benefit to its marginal cost, setting sunk costs aside."],
  [2, "ch3-demand-vs-qd", "Demand vs. quantity", "Understand", "Distinguish a change in demand from a change in quantity demanded, and name the events that cause each."],
  [2, "ch3-shift-vs-movement", "Shift vs. movement", "Analyze", "Given a market event, determine whether it shifts the supply or demand curve or moves the market along one."],
  [2, "ch3-equilibrium", "Equilibrium", "Apply", "Read equilibrium price and quantity from supply and demand, and explain the pressure that returns a market to it."],
  [2, "ch3-shortage-surplus", "Shortage & surplus", "Apply", "Given a price above or below equilibrium, predict whether a shortage or a surplus results and how large it is."],
  [3, "ch5-elasticity-def", "Price elasticity", "Apply", "Compute the price elasticity of demand from a price and quantity change, and classify demand as elastic or inelastic."],
  [3, "ch5-determinants", "Elasticity drivers", "Analyze", "Predict whether a good's demand is relatively elastic or inelastic from its substitutes, necessity and budget share."],
  [3, "ch5-total-revenue", "Revenue test", "Apply", "Use the total revenue test to infer elasticity from how sellers' revenue moves when price changes."],
  [3, "ch3-price-ceiling", "Price controls", "Analyze", "Predict the consequences of a binding price ceiling or floor: the change in quantity traded and who gains and loses."],
  [3, "ch3-deadweight", "Deadweight loss", "Understand", "Explain why trades blocked by a price control destroy value for both buyers and sellers."],
  [4, "ch7-fixed-variable", "Cost types", "Apply", "Classify a producer's costs as fixed, variable, or marginal, and compute each from a simple schedule."],
  [4, "ch7-diminishing-returns", "Diminishing returns", "Analyze", "Explain why each added worker raises output by less when some input is fixed."],
  [4, "ch7-average-cost", "Marginal vs. average", "Understand", "Explain how marginal cost pulls average cost up or down, and locate the output level where average cost is lowest."],
  [4, "ch7-breakeven-shutdown", "Shutdown logic", "Evaluate", "Given prices and costs, judge whether a producer should keep operating at a loss, shut down, or exit."],
  [5, "ch9-market-power", "Market power", "Analyze", "Explain how a seller with few rivals chooses price, and why that price sits above marginal cost."],
  [5, "ch10-collusion", "Cartels", "Evaluate", "Explain why agreements to hold price up are tempting to break, and what keeps them together."],
  [6, "ch12-externalities", "Spillover costs", "Analyze", "Identify an externality and predict how a tax or permit changes the quantity produced."],
  [6, "ch13-commons", "The commons", "Analyze", "Explain why a shared, unpriced resource gets overused, and compare the fixes."],
  [7, "ch19-growth", "Gains over time", "Understand", "Explain how investment and specialisation raise what a town can produce."],
];

const BANDS_MID = ["gold", "gold", "silver", "gold", "silver", "bronze", "bronze", "gold", "bronze", "silver", "silver", "gold", "bronze", "unseen", "bronze", "unseen", "unseen", "unseen"];
const PCT: Record<string, number> = { gold: 88, silver: 63, bronze: 34 };

export function fixtureSkills(life: Life) {
  return LOS.map(([week, lo_id, short, bloom, text], i) => {
    const band = life === "fresh" ? (i === 0 ? "bronze" : "unseen") : life === "late" ? (i < 16 ? "gold" : i < 20 ? "silver" : i < 22 ? "bronze" : "unseen") : BANDS_MID[i] ?? "unseen";
    const attempts = band === "unseen" ? 0 : band === "gold" ? 6 + (i % 4) : band === "silver" ? 4 : 2;
    const evidence = band === "unseen" ? [] : [
      { source: "check", day: week * 5 + 2, correct: band !== "bronze" },
      ...(i % 3 === 0 ? [{ source: "rush", day: week * 5 + 3, correct: true }] : []),
      ...(i % 4 === 1 ? [{ source: "forecast", day: week * 5 + 4, correct: band === "gold" }] : []),
      ...(band === "gold" ? [{ source: "check", day: week * 5 + 6, correct: true }] : []),
    ];
    return { lo_id, short, bloom, text, week, band, pct: band === "unseen" ? null : PCT[band] + ((i * 7) % 9) - 4, attempts, evidence };
  });
}

/* ───────── chat ───────── */

export const fixtureHistory = [
  { role: "user", content: "Why did bread jump today?" },
  { role: "tutor", content: "Because the festival was announced and people are buying ahead. Yesterday's close was **132**, up from 119 at the start of the week. More buyers at every price, the same ovens: that is demand shifting right." },
  { role: "user", content: "So should I hold my 12 loaves?" },
  { role: "tutor", content: "Your call, but here is how I would think about it. Tomorrow's buyers will likely pay more, and loaves do not keep forever. What does waiting cost you if the price only holds?" },
];

export const fixtureReplies = [
  "Short answer: yes, a little. Your tag sits **18 above** the going price, and yesterday four of nine customers walked. Try a step down and watch your takings, not your price.",
  "It comes down to opportunity cost. An hour at the bench is an hour not gathering, so compare what each earns you today, with today's prices.",
  "Good question. When more people want a thing and no more of it exists, the price does the rationing. That is all a festival spike is.",
];
