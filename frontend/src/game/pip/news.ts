/* The news a forecast should have known about. The server writes each day's
   question from what is in force; the morning a spell ENDS (the drought
   breaks, the caravan leaves) or begins after the question was written, a
   quiet-day question can still say "nothing else is in the news". The world
   says what began (`conditions[].since_day`) and what ended
   (`ended_conditions[].ended_day`), so the Roost reads both, corrects the
   sentence, puts the headline beside the question and has Pip name the real
   cause when the result is opened. Pure functions; nothing here is stored. */

export interface WorldNews {
  day?: number;
  conditions?: { kind: string; title?: string; goods?: string[]; since_day?: number | null; until_day?: number | null; art?: string | null }[];
  ended_conditions?: { kind: string; title?: string; goods?: string[]; ended_day?: number | null }[];
  headline?: { title?: string; kind?: string; day?: number | null; art?: string | null } | null;
}

export interface CallNews {
  kind: string;
  when: "began" | "ended";
  /** the headline, in the Crier's voice */
  title: string;
  /** one more sentence under the headline */
  body: string;
  /** as a clause inside a question: "this morning the drought broke" */
  clause: string;
  goods: string[];
  /** it bears on the good the question is about, directly or through what the good is made from */
  touches: boolean;
  /** which way it pushes that good's price, and why, in plain words (null when it does not touch it) */
  push: "up" | "down" | null;
  why: string | null;
  art: string | null;
}

/** What each good is made into: news about grain is news about flour and bread. */
const MADE_INTO: Record<string, string[]> = {
  grain: ["flour", "bread"], flour: ["bread"], wool: ["cloth", "garments", "tapestries"], cloth: ["garments", "tapestries"],
  wood: ["lumber", "tools"], lumber: ["tools"], ore: ["iron", "tools"], iron: ["tools"], herbs: ["medicine"],
};

const list = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

interface Copy { title: string; body: string; clause: string; push: "up" | "down"; why: (g: string) => string }

/** The Crier's words for each kind of spell, the morning it begins and the morning it ends. */
function copyFor(kind: string, when: "began" | "ended", goods: string[]): Copy | null {
  const gs = list(goods) || "the market";
  const first = goods[0] ?? "it";
  switch (`${kind}:${when}`) {
    case "drought:ended": return { title: "The rains are back", body: `The drought broke this morning, and ${gs} is coming to market again.`, clause: "this morning the drought broke and the rains came back", push: "down", why: (g) => (g === first ? `More ${g} reaches the market again, so supply shifts back to the right and the price comes down.` : `${cap(first)} is cheaper to come by again, so it costs less to make ${g}. Supply shifts right and the price comes down.`) };
    case "drought:began": return { title: "Drought", body: `The fields have cracked and less ${gs} is coming to market.`, clause: `this morning a drought struck the ${first} fields`, push: "up", why: (g) => (g === first ? `Less ${g} reaches the market, so supply shifts left and the price rises.` : `${cap(first)} is scarcer and dearer, so it costs more to make ${g}. Supply shifts left and the price rises.`) };
    case "glut:began": return { title: "A bumper harvest", body: `Far more ${gs} than usual is coming to market.`, clause: `this morning a bumper harvest of ${first} came in`, push: "down", why: (g) => (g === first ? `More ${g} reaches the market, so supply shifts right and the price falls.` : `${cap(first)} is plentiful and cheap, so it costs less to make ${g}. Supply shifts right and the price falls.`) };
    case "glut:ended": return { title: "The bumper harvest is sold", body: `The extra ${gs} is gone and the usual amount is coming to market.`, clause: `the bumper harvest of ${first} ran out this morning`, push: "up", why: (g) => (g === first ? `The extra ${g} is gone, so supply shifts back to the left and the price climbs.` : `${cap(first)} is back to its usual cost, so supply of ${g} shifts back and the price climbs.`) };
    case "festival:began": return { title: "The festival opens", body: `The town is full of visitors looking for ${gs}.`, clause: "the festival opened this morning", push: "up", why: (g) => `More buyers want ${g} at every price, so demand shifts right and the price rises.` };
    case "festival:ended": return { title: "The festival is over", body: `The lanterns are out and the visitors who wanted ${gs} have gone home.`, clause: "the festival ended this morning and the visitors went home", push: "down", why: (g) => `The extra buyers have gone home, so demand for ${g} shifts back to the left and the price falls.` };
    case "boom:began": return { title: "A caravan is in town", body: `Its buyers are hungry for ${gs}.`, clause: `a trade caravan arrived this morning, hungry for ${gs}`, push: "up", why: (g) => `The caravan's buyers want ${g} at every price, so demand shifts right and the price rises.` };
    case "boom:ended": return { title: "The caravan has moved on", body: `The buyers who were hungry for ${gs} left with it.`, clause: "the trade caravan left town this morning", push: "down", why: (g) => `The caravan's buyers have left, so demand for ${g} shifts back to the left and the price falls.` };
    case "slump:began": return { title: "A quiet spell", body: `Fewer townsfolk are out buying ${gs}.`, clause: "a quiet spell settled on the market this morning", push: "down", why: (g) => `Fewer buyers want ${g} at every price, so demand shifts left and the price falls.` };
    case "slump:ended": return { title: "The quiet spell is over", body: `The townsfolk are out buying ${gs} again.`, clause: "the quiet spell lifted this morning and the buyers came back", push: "up", why: (g) => `The buyers are back, so demand for ${g} shifts back to the right and the price recovers.` };
    default: return null;
  }
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Everything that began or ended on `day`, with the news about `good` first. */
export function newsFor(world: WorldNews | null | undefined, day: number | null | undefined, good: string | null | undefined, nameOf: (id: string) => string = (id) => id): CallNews[] {
  if (!world || day == null) return [];
  const out: CallNews[] = [];
  const add = (kind: string, when: "began" | "ended", goods: string[], art: string | null) => {
    if (out.some((n) => n.kind === kind && n.when === when)) return;
    const names = goods.map((g) => nameOf(g).toLowerCase());
    const c = copyFor(kind, when, names);
    if (!c) return;
    const direct = !!good && goods.includes(good);
    const through = !!good && !direct && (kind === "drought" || kind === "glut") && goods.some((g) => (MADE_INTO[g] ?? []).includes(good));
    const touches = direct || through;
    out.push({ kind, when, title: c.title, body: c.body, clause: c.clause, goods, touches, push: touches ? c.push : null, why: touches && good ? c.why(nameOf(good).toLowerCase()) : null, art });
  };
  for (const e of world.ended_conditions ?? []) if (e.ended_day === day) add(e.kind, "ended", e.goods ?? [], null);
  for (const c of world.conditions ?? []) if (c.since_day === day) add(c.kind, "began", c.goods ?? [], c.art ?? null);
  return out.sort((a, b) => Number(b.touches) - Number(a.touches));
}

const QUIET = /\b(Nothing else is in the news|No news today)\.\s*/;

/** True when a question claims a quiet day. */
export const saysQuiet = (prompt: string) => QUIET.test(prompt);

/** The question with its "no news" sentence put right. Untouched when there was no news, or it never claimed any.
    `brief` drops the sentence instead of rewriting it, for where the headline is shown beside the question. */
export function fixPrompt(prompt: string, news: CallNews[], goodName: string | null, brief = false): string {
  if (!news.length || !QUIET.test(prompt)) return prompt;
  const hit = news.find((n) => n.touches);
  if (hit) {
    if (brief) return prompt.replace(QUIET, "");
    const s = `${cap(hit.clause)}.`;
    // "No news today. Wood settled at 7 yesterday." reads best with the news after the number
    if (/^No news today\.\s*/.test(prompt)) return prompt.replace(/^No news today\.\s*([^.]*\.)\s*/, `$1 ${s} `);
    return prompt.replace(QUIET, `${s} `);
  }
  const g = (goodName ?? "this").toLowerCase();
  return prompt.replace(QUIET, `Nothing in this morning's news touches ${g}. `);
}

/** The server's shrug when the tape went against the question's own reasoning. */
const SHRUG = /\s*The textbook reasoning pointed to [^.]*? and the tape went the other way\.\s*(That happens when other news or a small sample pushes back, and it does not make the reasoning wrong\.|One quiet day does not make the reasoning wrong\.)?\s*/;

/** Pip's note on a result, with the real cause named when the morning's news explains the move. `moved` is which way
    the figure actually went. `cause` is the news that explains it (shown as a headline above the note). */
export function fixExplanation(text: string, news: CallNews[], moved: "up" | "down" | "flat" | null): { text: string; cause: CallNews | null } {
  const hit = news.find((n) => n.touches) ?? null;
  if (!hit) return { text, cause: null };
  if (moved != null && hit.push === moved) return { text: `That news is what moved it. ${hit.why ?? ""}`.trim(), cause: hit };
  // the news was real but the tape did something else: name it, and leave the rest of the note alone
  return { text: `${text.replace(SHRUG, " ").trim()} The Crier also had news: ${past(hit.clause)}.`.trim(), cause: null };
}

/** For the dawn report's forecast card (or anyone else who shows a resolved call): the question and Pip's note put
    right against the morning's news. `headline` is the news that moved it, when there was one. */
export function resolvedCallNote(world: WorldNews | null | undefined, call: { day?: number | null; good_id?: string | null; good_name?: string | null; prompt: string; explanation?: string | null; base?: number | null; actual?: number | null }): { prompt: string; note: string; headline: string | null } {
  const name = call.good_name ?? call.good_id ?? null;
  const news = newsFor(world, call.day, call.good_id, (id) => (id === call.good_id && name ? name : id));
  const moved = call.base == null || call.actual == null ? null : call.actual > call.base ? "up" : call.actual < call.base ? "down" : "flat";
  const ex = fixExplanation(call.explanation ?? "", news, moved);
  return { prompt: fixPrompt(call.prompt, news, name), note: ex.text, headline: ex.cause ? `${ex.cause.title}. ${past(ex.cause.body)}` : null };
}

/** A clause written for the morning itself, told the day after. */
export const past = (s: string) => s.replace(/\bthis morning\b/g, "that morning");
