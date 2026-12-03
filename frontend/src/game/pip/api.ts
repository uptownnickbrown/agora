/* Pip's client. One object per world; every read is normalised here so the
   screens never touch a field the server might not have sent, and an older
   backend (no forecast, no bands, no shuffle) still plays. In the Lab
   (store.offline) the same interface is answered by pip/mock.ts. */
import { api } from "../../api";
import { game } from "../store";
import { keyFor } from "./reasons";
import type {
  AppealResult, Band, ChatMsg, ChatReply, CheckDeal, CheckMastery, CheckQuestion, CheckResult, EvidenceRow, Forecast, ForecastFact,
  ForecastMine, ForecastOption, ForecastPast, ForecastReason, ForecastStake, ForecastToday, ForecastYesterday, PipApi, Pouch, Skill, SplitRow, Tape,
} from "./types";

const num = (v: unknown, d = 0): number => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && isFinite(+v) ? +v : d);
const numOrNull = (v: unknown): number | null => (v == null || v === "" || !isFinite(+(v as any)) ? null : +(v as any));
const arr = <T = any>(v: unknown): T[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : v == null ? d : String(v));
const boolOrNull = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const titleCase = (s: string) => s.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/* ───────── Call It ───────── */

/** Ids go back to the server exactly as they came (a number stays a number). */
const rawIds = new Map<string, unknown>();
const keep = (prefix: string, raw: unknown, fallback: string | number): string => {
  const id = str(raw, String(fallback));
  rawIds.set(`${prefix}:${id}`, raw ?? fallback);
  return id;
};
const back = (prefix: string, id: string | null): unknown => (id == null ? null : rawIds.has(`${prefix}:${id}`) ? rawIds.get(`${prefix}:${id}`) : id);

function normOptions(v: unknown): ForecastOption[] {
  return arr(v).map((o, i) => (typeof o === "string" || typeof o === "number"
    ? { id: keep("o", null, i), label: str(o), detail: "" }
    : { id: keep("o", o?.id ?? o?.key ?? o?.pick ?? o?.value, i), label: str(o?.label ?? o?.text ?? o?.title ?? o?.name, titleCase(str(o?.id, `Option ${i + 1}`))), detail: str(o?.detail ?? o?.hint ?? o?.sub ?? o?.range ?? o?.threshold, "") }));
}

function normReasons(v: unknown): ForecastReason[] {
  return arr(v).map((r, i) => (typeof r === "string"
    ? { id: keep("r", null, i), text: r }
    : { id: keep("r", r?.id ?? r?.key, i), text: str(r?.text ?? r?.label ?? r?.reason) })).filter((r) => r.text);
}

const FACT_LABELS: Record<string, string> = {
  base: "Yesterday's close", yesterday_close: "Yesterday's close", last_close: "Yesterday's close", close: "Yesterday's close", prev_close: "Yesterday's close", baseline: "Yesterday's close",
  going: "Going price now", going_price: "Going price now", now: "Right now",
  higher_above: "Higher means above", higher_at: "Higher means above", hi: "Higher means above", upper: "Higher means above",
  lower_below: "Lower means below", lower_at: "Lower means below", lo: "Lower means below", lower: "Lower means below",
  stock: "Fish in the harbour", stock_pct: "Harbour stock", volume: "Traded yesterday", units: "Traded yesterday", quota: "Quota", ceiling: "Price ceiling", floor: "Price floor", tax: "Tax",
};
const COIN_KEYS = /close|going|price|above|below|higher|lower|upper|ceiling|floor|now|baseline|^base$|^hi$|^lo$/;
const BASE_LABEL: Record<string, string> = { close: "Yesterday's close", volume: "Sold yesterday", total_volume: "Traded yesterday", stock: "Fish in the harbour", smog: "Haze this morning" };
const SERIES_KEYS = ["series", "history", "closes", "prices", "recent", "spark"];
const SKIP_KEYS = new Set(["good", "good_id", "good_name", "unit", "kind", "template", "catalyst", "event", "note", "headline", "stakes", "rewards", "skill", "lo", "lo_id", "lo_short", "thresholds", "up_at", "down_at", "condition", "metric", "how"]);

function normContext(ctx: any, metric?: string): { facts: ForecastFact[]; series: number[]; catalyst: string | null } {
  const facts: ForecastFact[] = [];
  let series: number[] = [];
  let catalyst: string | null = null;
  const fact = (f: any): ForecastFact | null => {
    const value = f?.value ?? f?.v;
    if (value == null) return null;
    return { label: str(f?.label ?? f?.name ?? f?.k), value: str(value), coin: f?.coin ?? f?.unit === "coppers", tone: f?.tone === "up" || f?.tone === "down" ? f.tone : null };
  };
  if (Array.isArray(ctx)) {
    for (const f of ctx) { const x = fact(f); if (x) facts.push(x); }
  } else if (ctx && typeof ctx === "object") {
    for (const f of arr(ctx.facts ?? ctx.numbers ?? ctx.rows)) { const x = fact(f); if (x) facts.push(x); }
    for (const k of SERIES_KEYS) if (Array.isArray(ctx[k]) && !series.length) series = ctx[k].map((p: any) => num(typeof p === "object" ? p?.close ?? p?.price ?? p?.v : p)).filter((n: number) => n > 0);
    catalyst = str(ctx.catalyst ?? ctx.event ?? ctx.headline ?? ctx.note, "") || null;
    const coppers = ctx.unit == null || ctx.unit === "coppers";
    // a server that judges on the day's average price says so in `how`; the base is then yesterday's price, not its last print
    const baseLabel = ctx.how && (metric ?? "close") === "close" ? "Yesterday's price" : BASE_LABEL[metric ?? "close"] ?? FACT_LABELS.base;
    if (typeof ctx.base === "number") facts.push({ label: baseLabel, value: str(ctx.base), coin: coppers && (metric ?? "close") === "close" });
    const th = ctx.thresholds;
    if (th && typeof th === "object") {
      if (th.higher ?? th.hi ?? th.upper) facts.push({ label: FACT_LABELS.higher_above, value: str(th.higher ?? th.hi ?? th.upper), coin: true });
      if (th.lower ?? th.lo) facts.push({ label: FACT_LABELS.lower_below, value: str(th.lower ?? th.lo), coin: true });
    }
    if (!facts.length || th) {
      for (const k of Object.keys(ctx)) {
        if (SKIP_KEYS.has(k) || SERIES_KEYS.includes(k) || k === "facts" || k === "numbers" || k === "rows") continue;
        const v = ctx[k];
        if (typeof v !== "number" && typeof v !== "string") continue;
        if (facts.some((f) => f.label === (FACT_LABELS[k] ?? titleCase(k)))) continue;
        facts.push({ label: FACT_LABELS[k] ?? titleCase(k), value: str(v), coin: typeof v === "number" && COIN_KEYS.test(k) });
      }
    }
  }
  return { facts: facts.slice(0, 4), series: series.slice(-10), catalyst };
}

function normStakes(v: any): ForecastStake[] {
  const one = (s: any): ForecastStake => (typeof s === "number" ? { renown: s, coins: 0 } : { renown: num(s?.renown), coins: num(s?.coins ?? s?.coppers) });
  if (Array.isArray(v)) return v.map(one);
  if (v && typeof v === "object" && v.right && typeof v.right === "object") v = v.right;
  if (v && typeof v === "object") return [1, 2, 3].map((n) => one(v[n] ?? v[String(n)])).filter((s) => s.renown || s.coins);
  return [];
}

/** What a wrong call pays in renown at 1, 2 and 3 feathers (negative once the server charges for it). */
function normWrong(rw: any): number[] {
  const v = rw?.wrong ?? rw?.unsure_wrong ?? rw?.miss;
  if (Array.isArray(v)) return v.slice(0, 3).map((x) => num(typeof x === "object" ? x?.renown : x));
  if (v && typeof v === "object") return [1, 2, 3].map((n) => { const x = v[n] ?? v[String(n)]; return num(typeof x === "object" ? x?.renown : x); });
  return [];
}

function normMine(m: any): ForecastMine | null {
  if (!m || (m.pick == null && m.option == null)) return null;
  return { pick: str(m.pick ?? m.option), confidence: Math.max(1, Math.min(3, num(m.confidence ?? m.feathers, 1))), reason: m.reason == null ? null : str(m.reason), because: str(m.because, "") };
}

function normSplit(v: any, options: ForecastOption[]): SplitRow[] {
  let rows: { id: string; pct: number | null; count: number | null }[] = [];
  if (v && !Array.isArray(v) && Array.isArray(v.options)) v = v.options;
  if (Array.isArray(v)) {
    rows = v.map((r, i) => (typeof r === "number"
      ? { id: options[i]?.id ?? String(i), pct: r, count: null }
      : { id: str(r?.id ?? r?.pick ?? r?.option ?? r?.key, options[i]?.id ?? String(i)), pct: numOrNull(r?.pct ?? r?.share ?? r?.percent), count: numOrNull(r?.count ?? r?.n) }));
  } else if (v && typeof v === "object") {
    const src = v.counts && typeof v.counts === "object" ? v.counts : v.pct && typeof v.pct === "object" ? v.pct : v;
    const plain = Object.values(src).filter((x) => typeof x === "number") as number[];
    const sum = plain.reduce((s, x) => s + x, 0);
    // a bare map of whole numbers that does not add up to a hundred is a head count
    const asCounts = src === v.counts || (src === v && plain.length > 0 && plain.every((x) => Number.isInteger(x)) && (sum < 97 || sum > 103));
    rows = Object.keys(src).filter((k) => typeof src[k] === "number" || (src[k] && typeof src[k] === "object")).map((k) => {
      const x = src[k];
      if (typeof x === "number") return asCounts ? { id: k, pct: null, count: x } : { id: k, pct: x, count: null };
      return { id: k, pct: numOrNull(x.pct ?? x.share), count: numOrNull(x.count ?? x.n) };
    }).filter((r) => options.length === 0 || options.some((o) => o.id === r.id));
  }
  if (!rows.length) return [];
  const total = rows.reduce((s, r) => s + (r.count ?? 0), 0);
  const fractions = rows.every((r) => r.pct == null || r.pct <= 1) && rows.some((r) => r.pct != null && r.pct > 0 && r.pct < 1);
  const out = rows.map((r) => ({
    id: r.id, count: r.count,
    label: options.find((o) => o.id === r.id)?.label ?? titleCase(r.id),
    pct: Math.round(r.pct != null ? (fractions ? r.pct * 100 : r.pct) : total > 0 ? ((r.count ?? 0) / total) * 100 : 0),
  }));
  // keep the options' own order, and show an option nobody picked as 0
  const ordered: SplitRow[] = options.length ? options.map((o) => out.find((r) => r.id === o.id) ?? { id: o.id, label: o.label, pct: 0, count: 0 }) : out;
  return ordered.some((r) => r.pct > 0) ? ordered : [];
}

function normToday(t: any): ForecastToday | null {
  if (!t || !t.prompt) return null;
  const ctx = normContext(t.context, str(t.metric, "close"));
  const c = t.context && !Array.isArray(t.context) ? t.context : {};
  return {
    id: str(t.id, `day-${t.day}`), day: num(t.day), prompt: str(t.prompt),
    options: normOptions(t.options), reasons: normReasons(t.reasons),
    good_id: str(t.good_id ?? c.good_id ?? c.good, "") || null,
    facts: ctx.facts, series: ctx.series, catalyst: str(t.kicker ?? t.catalyst, "") || ctx.catalyst,
    closes_in_s: numOrNull(t.closes_in_s), mine: normMine(t.mine),
    stakes: normStakes(t.stakes ?? t.rewards ?? c.stakes ?? c.rewards),
    skill: str(t.lo?.short ?? t.skill ?? t.lo_short ?? c.skill ?? c.lo_short, "") || null,
    wrong: normWrong(t.rewards ?? t.stakes), called_renown: num(t.rewards?.called?.renown ?? t.rewards?.called),
    split: normSplit(t.class_split ?? t.split, normOptions(t.options)),
    how: str(c.how ?? t.how, "") || null,
    good_name: str(t.good_name ?? c.good_name, "") || null,
    metric: str(t.metric, "close"), template: str(t.template, "") || null,
    band: typeof c.base === "number" && typeof c.up_at === "number" && typeof c.down_at === "number" && c.up_at > c.down_at
      ? { base: c.base, up_at: c.up_at, down_at: c.down_at, unit: str(c.unit ?? t.unit, "coppers") } : null,
  };
}

/** Today's figure so far, from one row of the market board. */
export function normTape(board: any, good: string | null, metric: string): Tape | null {
  const goods = arr(board?.goods ?? board);
  if (!goods.length) return null;
  if (metric === "total_volume") {
    const vols = goods.map((g) => numOrNull(g?.volume_today)).filter((v): v is number => v != null);
    return vols.length ? { now: vols.reduce((s, v) => s + v, 0), volume: null, last_close: null } : null;
  }
  const g = good ? goods.find((x) => str(x?.id) === good) : null;
  if (!g) return null;
  const volume = numOrNull(g.volume_today), going = numOrNull(g.going ?? g.price);
  if (metric === "volume") return volume == null ? null : { now: volume, volume, last_close: null };
  // the day price so far is the figure the call is judged on (stage 5 sends it); the going price is the fallback
  const day = numOrNull(g.day_price);
  const now = day != null && day > 0 && (volume ?? 1) > 0 ? day : going;
  if (metric !== "close" || now == null || now <= 0) return null;
  return { now, volume, last_close: numOrNull(g.last_close), judged: now === day };
}

/** The week's feathers (`today.feathers`), or null on a server that does not ration them. */
export function normPouch(v: any): Pouch | null {
  if (!v || typeof v !== "object") return null;
  const allowance = num(v.allowance ?? v.week_allowance ?? v.total, 0);
  if (allowance <= 0) return null;
  const spent = Math.max(0, Math.min(allowance, num(v.spent, 0)));
  const left = Math.max(0, Math.min(allowance, num(v.left, allowance - spent)));
  return { week: numOrNull(v.week), allowance, spent, left, max_today: Math.max(1, Math.min(3, num(v.max_today ?? v.max, 3))) };
}

/** "Grain settled at 9 for the day (the average of the day's trades by units, held inside the town's price band;
    yesterday 8). The price rose. ..." -> the headline, the figure it was judged on, and the rest of the note. */
function splitExplanation(raw: string): { head: string | null; figure: string | null; rest: string } {
  const m = raw.match(/^([^.(]*?\d[^.(]*?)\s*\(([^)]*)\)\.\s*/);
  if (!m) return { head: null, figure: null, rest: raw };
  const bits = m[2].split(/;\s*/).map((b) => b.trim()).filter(Boolean);
  const figure = bits.filter((b) => !/^(yesterday|this morning|the day before)\b/i.test(b)).join("; ") || null;
  return { head: m[1].trim() || null, figure, rest: raw.slice(m[0].length).trim() };
}

function normYesterday(y: any): ForecastYesterday | null {
  if (!y || !y.prompt) return null;
  const options = normOptions(y.options);
  const oc = y.outcome;
  const outcome = oc == null ? null : typeof oc === "object" ? str(oc.option ?? oc.pick ?? oc.id, "") || null : str(oc);
  const n = typeof oc === "object" && oc ? oc.actual : null;
  const ex = splitExplanation(str(y.explanation ?? y.why, ""));
  const how = str(y.context?.how ?? y.how, "") || null;
  // the server's own headline names the figure ("settled at 9 for the day"); an older one says "closed at"
  const actual = ex.head && typeof n === "number" && ex.head.includes(String(n)) ? ex.head
    : typeof n === "number" ? actualLine(str(y.metric, "close"), str(y.good_name, ""), n, !!how)
    : str(y.actual ?? y.result ?? (typeof oc === "object" ? oc?.text ?? oc?.actual ?? oc?.value : null), "") || null;
  const mine = normMine(y.mine);
  const rw = y.reward;
  const rs = y.reason && typeof y.reason === "object" ? y.reason : y.reasoning ?? {};
  const reasons = arr(y.reasons);
  const chosen = mine?.reason != null ? reasons.find((r) => str(r?.id) === mine.reason) : null;
  const sound = reasons.find((r) => r?.sound === true);
  const reasonScore = numOrNull(rw?.reason_score);
  const template = str(y.template, "") || null;
  const note = rw?.reason_note === "sound" || rw?.reason_note === "partial" || rw?.reason_note === "tempting" ? rw.reason_note : null;
  return {
    day: numOrNull(y.day), prompt: str(y.prompt), options, mine, outcome, actual,
    correct: boolOrNull(y.correct) ?? (mine && outcome ? mine.pick === outcome : null),
    reward: typeof rw === "number" ? { renown: rw, coins: 0 } : { renown: num(rw?.renown), coins: num(rw?.coins ?? rw?.coppers) },
    split: normSplit(y.class_split ?? y.split, options),
    // the server opens its note by restating the number; the card already shows it
    explanation: noShrug(ex.head ? ex.rest : ex.rest.replace(/^[^.]*\((yesterday|this morning) [\d,]+\)\.\s*/, "")),
    figure: ex.figure && /average|band|weighted|clamp|trades/i.test(ex.figure) ? ex.figure : how,
    reason_ok: mine?.reason == null ? null : rw?.reason_note === "sound" ? true : rw?.reason_note === "tempting" || rw?.reason_note === "partial" ? false
      : boolOrNull(y.reason_ok ?? y.reason_correct ?? y.reason_sound ?? rs.ok ?? rs.sound ?? rs.correct ?? chosen?.sound) ?? (reasonScore != null ? reasonScore >= 60 : null),
    reason_partial: rw?.reason_note === "partial",
    reason_text: str(y.reason_text ?? rs.text ?? rs.note, "") || null,
    sound_reason: sound && sound !== chosen ? str(sound.text, "") || null : null,
    because_score: mine?.because ? numOrNull(rw?.because_score) : null,
    void: typeof oc === "object" && !!oc?.void,
    good_id: str(y.good_id, "") || null, good_name: str(y.good_name, "") || null, metric: str(y.metric, "close"),
    base: typeof oc === "object" && oc ? numOrNull(oc.base ?? y.context?.base) : numOrNull(y.context?.base),
    value: typeof n === "number" ? n : null,
    reasons: reasons.map((r, i) => { const text = str(r?.text ?? r?.label ?? r); return { id: str(r?.id, `r${i + 1}`), text, key: keyFor(template, text, typeof r === "object" ? r : null) }; }).filter((r) => r.text),
    reason_note: note, template,
  };
}

/** The server's shrug when the tape went against its own key ("The textbook reasoning pointed to ... and the tape
    went the other way. That happens when ..."): the reveal names the reason that fit what happened instead. */
export const noShrug = (s: string) => s.replace(/\s*The textbook reasoning pointed to [^.]*? and the tape went the other way\.(\s*(That happens when other news or a small sample pushes back, and it does not make the reasoning wrong\.|One quiet day does not make the reasoning wrong\.))?/, "").trim();

function actualLine(metric: string, name: string, n: number, settled = false): string {
  if (metric === "close") return settled ? `${name || "It"} settled at ${n} for the day` : `${name || "It"} closed at ${n}`;
  if (metric === "volume") return `${n} ${name.toLowerCase() || "units"} changed hands`;
  if (metric === "total_volume") return `${n} units changed hands`;
  if (metric === "stock") return `${n} fish left in the harbour`;
  if (metric === "smog") return `The haze closed at ${n}`;
  return String(n);
}

export function normPast(raw: any): ForecastPast[] {
  return arr(raw?.items ?? raw).map((r): ForecastPast | null => (typeof r?.correct !== "boolean" ? null
    : { day: num(r?.day), correct: r.correct, confidence: Math.max(1, Math.min(3, num(r?.confidence ?? r?.feathers, 1))), kicker: str(r?.kicker, "") || null }))
    .filter((r): r is ForecastPast => !!r);
}

export function normForecast(raw: any): Forecast | null {
  if (!raw || typeof raw !== "object") return null;
  const today = normToday(raw.today), yesterday = normYesterday(raw.yesterday);
  if (!today && !yesterday && raw.streak == null) return null;
  const st = raw.streak;
  return {
    today, yesterday, streak: num(typeof st === "object" ? st?.days ?? st?.current : st), right_streak: num(typeof st === "object" ? st?.right : 0),
    pouch: normPouch(raw.today?.feathers ?? raw.feathers),
  };
}

/* ───────── checks ───────── */

export function normQuestion(c: any): CheckQuestion {
  const choices = arr<string>(c?.choices).map((x) => str(x));
  const raw = arr(c?.choice_ids).map((x) => num(x));
  const ids = raw.length === choices.length ? raw : choices.map((_, i) => i);
  return {
    id: str(c?.question_id ?? c?.id), kind: c?.kind === "free" || (!choices.length && c?.kind !== "mcq") ? "free" : "mcq",
    prompt: str(c?.prompt), choices, choice_ids: ids,
    // since the hardening pass the server sends 0..n-1 and wants the position tapped; a shuffled list is an older
    // server that wants the bank's own index back
    contract: ids.every((x, i) => x === i) ? "pos" : "bank",
    diagram: c?.diagram && typeof c.diagram === "object" ? c.diagram : null,
    context: str(c?.context, "") || null,
    skills: arr(c?.shorts ?? c?.lo_shorts ?? c?.skills).map((s) => str(s)).filter(Boolean),
    lo_ids: arr(c?.lo_ids).map((s) => str(s)), generated: !!c?.generated,
  };
}

export function normDeal(c: any): CheckDeal {
  if (!c || c.done || !c.prompt) return { question: null, done: true, message: str(c?.message, "That is every question I have for today. A fresh letter arrives at dawn.") };
  return { question: normQuestion(c) };
}

const BANDS: Band[] = ["unseen", "bronze", "silver", "gold"];
const band = (v: unknown): Band | null => (BANDS.includes(v as Band) ? (v as Band) : null);
/** Only for servers that send no band: the same cut-offs the old Study drew its meters with. */
export const bandOf = (pct: number | null, attempts: number): Band => (pct == null || attempts <= 0 ? "unseen" : pct > 70 ? "gold" : pct > 40 ? "silver" : "bronze");

function normMastery(m: any): CheckMastery | null {
  if (m == null) return null;
  if (typeof m === "number") return { before: null, after: m, band: null, band_before: null, short: null };
  const pct = (v: unknown) => { const n = numOrNull(v); return n == null ? null : n <= 1 ? Math.round(n * 100) : Math.round(n); };
  const one = Array.isArray(m) ? m[0] : m;
  if (!one) return null;
  return { before: pct(one.before ?? one.pct_before), after: pct(one.after ?? one.pct ?? one.pct_after), band: band(one.band ?? one.band_after), band_before: band(one.band_before), short: str(one.short, "") || null };
}

/** Take Pip's note on the picked option off the front of the feedback ("Not quite. <note> The answer: ..."). */
export function stripNote(feedback: string, note: string | null): string {
  if (!note) return feedback;
  const at = feedback.indexOf(note);
  if (at < 0 || at > 24) return feedback;
  return feedback.slice(at + note.length).trim();
}

/** A check result, read into the question's own id space (choice_ids) whichever contract the server speaks:
    `correct_pos` and `class_split.options[].pos` are displayed positions on every server, so they win. */
export function normResult(o: any, q?: CheckQuestion | null): CheckResult {
  const sp = o?.class_split ?? o?.split;
  const ids = q?.choice_ids ?? null;
  const atPos = (p: unknown): number | null => { const n = numOrNull(p); return ids && n != null && Number.isInteger(n) && n >= 0 && n < ids.length ? ids[n] : null; };
  let split: { id: number; pct: number }[] = [];
  if (sp && !Array.isArray(sp) && Array.isArray(sp.options)) split = sp.options.map((r: any, i: number) => ({ id: atPos(r?.pos) ?? num(r?.choice_id ?? r?.id, i), pct: num(r?.pct) }));
  else if (Array.isArray(sp)) split = sp.map((r, i) => (typeof r === "number" ? { id: i, pct: r } : { id: num(r?.id ?? r?.choice ?? r?.index, i), pct: num(r?.pct ?? r?.share) }));
  else if (sp && typeof sp === "object") {
    const src = sp.pct && typeof sp.pct === "object" ? sp.pct : sp.counts && typeof sp.counts === "object" ? sp.counts : sp;
    split = Object.keys(src).filter((k) => /^\d+$/.test(k)).map((k) => ({ id: +k, pct: num(typeof src[k] === "object" ? src[k]?.pct ?? src[k]?.count : src[k]) }));
    if (src === sp.counts) { const t = split.reduce((s, r) => s + r.pct, 0); split = split.map((r) => ({ id: r.id, pct: t ? (r.pct / t) * 100 : 0 })); }
  }
  if (split.length && split.every((r) => r.pct <= 1) && split.some((r) => r.pct > 0 && r.pct < 1)) split = split.map((r) => ({ id: r.id, pct: r.pct * 100 }));
  split = split.map((r) => ({ id: r.id, pct: Math.round(r.pct) }));
  // a quoted option that ends in its own full stop gets a second one from the server's template
  const feedback = str(o?.feedback ?? o?.explanation, "").replace(/([.!?])(["”])\./g, "$1$2");
  const why = typeof o?.why_wrong === "string" && o.why_wrong.trim() ? o.why_wrong.trim() : null;
  const counted = o?.counted !== false && !o?.repeat && !o?.cooldown;
  const reason = str(o?.not_counted_reason, "");
  return {
    correct: !!o?.correct, score: numOrNull(o?.score), feedback,
    correct_id: atPos(o?.correct_pos) ?? numOrNull(o?.correct_choice ?? o?.correct_index ?? o?.correct_id ?? o?.answer_index),
    effort_gained: num(o?.effort_gained), renown_gained: num(o?.renown_gained ?? o?.renown),
    rounds_left: num(o?.rounds_left), split: split.some((r) => r.pct > 0) ? split : [],
    mastery: normMastery(o?.mastery), counted,
    not_counted: counted ? null : reason === "cooldown" ? "cooldown" : reason === "same_day" || o?.repeat ? "same_day" : "settled",
    why_wrong: o?.correct ? null : why, explain: stripNote(feedback, why),
    graded: typeof o?.correct === "boolean" || numOrNull(o?.score) != null,
    // `why_wrong` (even null) marks a server that hears appeals; only a wrong, counted pick can be appealed
    appealable: !!o && typeof o === "object" && "why_wrong" in o && o.correct === false && counted && (q?.kind ?? "mcq") === "mcq",
  };
}

export function normAppeal(o: any): AppealResult {
  return {
    upheld: boolOrNull(o?.upheld), score: numOrNull(o?.score), feedback: str(o?.feedback ?? o?.reply, ""),
    picked: str(o?.picked, "") || null, counted: !!o?.counted, effort_gained: num(o?.effort_gained), appeals_left: numOrNull(o?.appeals_left),
  };
}

/* ───────── the ledger ───────── */

function normEvidence(v: any): EvidenceRow[] {
  return arr(v).map((e): EvidenceRow => {
    const src = str(typeof e === "string" ? e : e?.source ?? e?.kind, "other");
    const source = /rush|shop/.test(src) ? "rush" : /forecast|call/.test(src) ? "forecast" : /check|letter|quiz|tutor|refine/.test(src) ? "check" : "other";
    const score = typeof e === "object" ? numOrNull(e?.score) : null;
    return { source, day: typeof e === "object" ? numOrNull(e?.day) : null, correct: typeof e === "object" ? boolOrNull(e?.correct) ?? (score == null ? null : score >= 60) : null, note: typeof e === "object" ? str(e?.note ?? e?.label, "") || null : null };
  });
}

export function normSkills(raw: any): Skill[] {
  return arr(raw?.objectives ?? raw?.mastery ?? raw).map((m): Skill => {
    const pct = numOrNull(m?.pct), attempts = num(m?.attempts);
    return {
      lo_id: str(m?.lo_id ?? m?.id), short: str(m?.short, "") || str(m?.text).split(/[.,;]/)[0].slice(0, 40), text: str(m?.text ?? m?.objective),
      bloom: str(m?.bloom, "") || null, week: num(m?.week, 1), pct, attempts,
      band: band(m?.band) ?? bandOf(pct, attempts), next_band: band(m?.next_band),
      sources: { check: num(m?.sources?.check), rush: num(m?.sources?.rush), forecast: num(m?.sources?.forecast) },
      evidence: normEvidence(m?.recent ?? m?.evidence ?? (Array.isArray(m?.sources) ? m.sources : null)),
    };
  }).filter((s) => s.lo_id);
}

/* ───────── the live client ───────── */

function live(wid: string): PipApi {
  const base = `/worlds/${wid}`;
  return {
    async forecast() { return normForecast(await api.maybe("GET", `${base}/forecast`)); },
    async call(body) {
      const out = await api.post(`${base}/forecast`, { pick: back("o", body.pick), confidence: body.confidence, reason: back("r", body.reason), because: body.because?.trim() || undefined });
      // the server may answer with the whole forecast, with today's question, or with a bare ok
      return normForecast(out?.today || out?.yesterday ? out : out?.forecast) ?? normForecast(await api.maybe("GET", `${base}/forecast`));
    },
    async pastCalls() { return normPast(await api.maybe("GET", `${base}/forecast/history?limit=60`)); },
    async tape(good, metric) {
      if (!["close", "volume", "total_volume"].includes(metric)) return null;
      try { return normTape(await api.maybe("GET", `${base}/market/board`), good, metric); } catch { return null; }
    },
    async deal(lo) { return normDeal(await api.get(`${base}/tutor/check${lo ? `?lo=${encodeURIComponent(lo)}` : ""}`)); },
    async answer(q, a) {
      // a hardened server wants the position tapped; an older one the bank index it sent in choice_ids
      const pick = q.contract === "bank" ? a.choice ?? (a.pos != null ? q.choice_ids[a.pos] : null) : a.pos ?? (a.choice != null ? Math.max(0, q.choice_ids.indexOf(a.choice)) : null);
      return normResult(await api.post(`${base}/tutor/check`, { question_id: q.id, answer: q.kind === "mcq" ? String(pick ?? "") : a.text ?? "" }), q);
    },
    async refine(q, text) { return normResult(await api.post(`${base}/tutor/check/refine`, { question_id: q.id, answer: text }), q); },
    async appeal(q, text) { return normAppeal(await api.post(`${base}/tutor/check/refine`, { question_id: q.id, answer: text })); },
    async mastery() { return normSkills(await api.get(`${base}/tutor/mastery`)); },
    async history() {
      const h = await api.maybe("GET", `${base}/tutor/history`);
      return arr(h?.messages ?? h).map((m): ChatMsg => ({ role: m?.role === "user" ? "user" : "tutor", content: str(m?.content) })).filter((m) => m.content);
    },
    async chat(message): Promise<ChatReply> {
      const out = await api.post(`${base}/tutor/chat`, { message });
      const spent = !!(out?.budget_spent ?? out?.budget_exhausted ?? (out?.budget === "spent"));
      return { reply: str(out?.reply), canned: !!(out?.canned ?? out?.fallback) || spent, budget_spent: spent };
    },
  };
}

const noWorld = () => Promise.reject(new Error("Pip is between towns. Give it a moment."));
const nowhere: PipApi = { forecast: noWorld, call: noWorld, pastCalls: noWorld, tape: async () => null, deal: noWorld, answer: noWorld, refine: noWorld, appeal: noWorld, mastery: noWorld, history: noWorld, chat: noWorld };

let mock: PipApi | null = null;
/** Lab and tests: answer every call from memory. Pass null to go back to the network. */
export function setMockPip(m: PipApi | null) { mock = m; }

const clients = new Map<string, PipApi>();
/** The client for the world you are standing in. */
export function pipApi(): PipApi {
  const g = game();
  if (mock && (g.offline || !g.wid)) return mock;
  // between worlds (or mid hot-reload) there is nobody to ask: fail quietly rather than call /worlds//...
  if (!g.wid) return nowhere;
  const wid = g.wid;
  let c = clients.get(wid);
  if (!c) { c = live(wid); clients.set(wid, c); }
  return c;
}

/** "5h 12m", "38 min", "a few minutes". */
export function untilClose(s: number | null | undefined): string | null {
  if (s == null || s <= 0) return null;
  const m = Math.round(s / 60);
  if (m < 5) return "a few minutes";
  if (m < 90) return `${m} min`;
  // round to five minutes first, so 6h 58m reads "7h" rather than "6h 60m"
  const m5 = Math.round(m / 5) * 5;
  const h = Math.floor(m5 / 60), r = m5 % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}
