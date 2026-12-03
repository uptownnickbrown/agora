/* The reveal: what the till took, then the picture the player could not see
   during the rush: every customer's budget as a dot, tallest first. Gold dots
   paid, hollow ones walked; the line they charged, and the line that would
   have taken the most. Pip then asks one question about those very dots. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { Btn, Coin, cx, GoodIcon, Icon, Portrait, Seg } from "../../../ui";
import { portraitUrl } from "../../model";
import { CheckCard, checkQuestion, checkResult } from "../../pip/CheckCard";
import { usePipData } from "../../pip/data";
import type { CheckDriver, CheckMastery } from "../../pip/types";
import "../../pip/pip.css";
import { game, useGame } from "../../store";
import { normWars } from "../guild/finale";
import { shopApi } from "./api";
import { BellRow } from "./Bells";
import { answerFor, askedLately, deferredQuestion, dotsBest, KeptAnswer, lastRush, noteAsked, noteSkipped, rememberAnswer, useShopMemory, wasAsked, wasSkipped } from "./memory";
import { marketFor, suggestFor } from "./verdict";
import { Bars } from "./Pays";
import { PracticeDoor } from "./PracticeDoor";
import { kitArtFallback, pieceArt } from "./kit";
import { Pile } from "./Stock";
import type { Answer, Curve, Front, Kit, Perks, Question, Regular, Reveal as RevealData, RevealCustomer, RushStatus, Suggest } from "./types";
import { ShopWars, standingLine, starsLeft } from "./wars";
import { count, folkName, fmt, goodName, PERK_KEY, stepFor, tidyPrompt } from "./words";

/** The sweet spot the reveal will stand behind, or null. The server's word when it sends one (`sweet`); otherwise none is
    claimed from fewer than five customers who wanted the good, from a shelf of fewer than four, or outside the band from
    what the Market pays to 1.6 times what stalls sell at. Nothing is worked out here: an untrusted number is not shown. */
export function sweetOf(curve: Curve | undefined, people: RevealCustomer[], good: string): { price: number; revenue: number } | null {
  if (!curve) return null;
  if (curve.sweet !== undefined) {
    const sw = curve.sweet;
    if (sw == null) return null;
    return typeof sw === "number" ? { price: sw, revenue: curve.sweet_spot.revenue } : sw.price > 0 ? sw : null;
  }
  // a server that gates the sweet spot itself says so with `sweet_reason` (null when it stands behind one): its word stands
  if (curve.sweet_reason !== undefined) return curve.sweet_reason == null && curve.sweet_spot.price > 0 ? curve.sweet_spot : null;
  if (curve.budgets.length < 5 || curve.sweet_spot.price <= 0) return null;
  const sold = people.filter((p) => p.outcome === "bought").reduce((n, p) => n + Math.max(1, p.qty), 0);
  const shelf = curve.shelf_qty ?? (people.some((p) => p.outcome === "bare") ? sold : null);
  if (shelf != null && shelf < 4) return null;
  const m = marketFor(good), asks = curve.market_asks ?? m?.asks ?? null, pays = curve.market_pays ?? m?.pays ?? null;
  if (asks != null && curve.sweet_spot.price > asks * 1.6) return null;
  if (pays != null && curve.sweet_spot.price < pays) return null;
  return curve.sweet_spot;
}
/** The sweet spot the reveal draws and states: claimed only when `sweetOf` claims one, and then its tag and takings are the ones
    the dots on the chart give (a crate's server figure was the keep after the supplier; the chart and "You took" are the till). */
export function drawnSpot(curve: Curve | undefined, people: RevealCustomer[], good: string): { price: number; revenue: number } | null {
  const s = sweetOf(curve, people, good);
  if (!s || !curve) return null;
  return dotsBest(people, curve.shelf_qty ?? null) ?? s;
}
/** The one recommendation for next time, as the server sent it with this rush (or the shelf's own), when it claims one. */
function nextTag(curve: Curve | undefined, good: string): Suggest | null {
  // the reveal issues no new recommendation: Pip's tag is the shelf's own for today, the one every other screen shows
  const sn = curve?.suggest_next;
  const s: Suggest | null = suggestFor(good) ?? (sn && typeof sn === "object" ? sn : typeof sn === "number" && sn > 0 ? { tag: sn, can_pay_pct: 60, qty: 0, line: "" } : null);
  return s && s.tag > 0 && s.confidence !== "too_few" ? s : null;
}

const W = 340, H = 196, PAD = { l: 30, r: 10, t: 16, b: 22 };

function Chart({ curve, people, good, moved, unmet, spot }: { curve: Curve; people: RevealCustomer[]; good: string; /** the tag was changed while the shop was open */ moved?: boolean; /** customers still outside when the bell rang */ unmet?: number; /** the sweet spot the reveal stands behind (none: no line is drawn) */ spot: { price: number; revenue: number } | null }) {
  const pts = useMemo(() => [...people].sort((a, b) => b.budget - a.budget), [people]);
  const [pick, setPick] = useState<number | null>(null);
  useEffect(() => setPick(null), [good]);
  // those who never reached the counter stand at the end of the row as grey marks: their purses were never seen
  const late = Math.min(unmet ?? 0, 8);
  const n = Math.max(pts.length + late, 1);
  // the counter took more than any one steady tag could have: the line is the best steady tag, not a target that was missed
  const beaten = !!spot && curve.your_revenue >= spot.revenue;
  const sp = spot?.price ?? curve.your_tag;
  // one deep purse must not flatten everybody else: the scale stops a little above the crowd and the outliers ride the top edge
  const sortedB = pts.map((p) => p.budget).sort((a, b) => a - b);
  const crowd = sortedB.length ? sortedB[Math.min(sortedB.length - 1, Math.floor(sortedB.length * 0.8))] : 1;
  const peak = Math.max(...sortedB, curve.your_tag, sp, 1);
  const top = Math.min(peak * 1.08, Math.max(crowd, curve.your_tag, sp) * 1.45);
  const floor = Math.min(...pts.map((p) => p.budget), curve.your_tag, sp) * 0.72;
  const x = (i: number) => PAD.l + ((i + 0.5) / n) * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - ((v - floor) / (top - floor)) * (H - PAD.t - PAD.b);
  // a handful of purses is not a pattern: the line is only drawn when the reveal stands behind it (sweetOf)
  const sweet = spot?.price ?? 0, tag = curve.your_tag;
  const apart = Math.abs(y(sweet) - y(tag)) > 15;
  // each label sits clear of its own line (never on it): above by default, below only when the other line or the top edge is in the way
  const tagBelow = (!apart && sweet > tag) || y(tag) < PAD.t + 16;
  const sweetBelow = (!apart && sweet < tag) || y(sweet) < PAD.t + 16;
  // the tag label sits at whichever end has fewer stems tall enough to run through it (the keenest stand on the left)
  const third = Math.max(1, Math.ceil(pts.length / 3)), tallIn = (list: RevealCustomer[]) => list.filter((p) => p.budget >= tag * 0.97).length;
  const tagRight = pts.length >= 3 && tallIn(pts.slice(-third)) < tallIn(pts.slice(0, third));
  const sel = pick != null ? pts[pick] : null;
  const span = top - floor;
  const unitStep = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((u) => span / u <= 4.5) ?? 1000;
  const ticks: number[] = [];
  for (let t = Math.ceil((floor + span * 0.06) / unitStep) * unitStep; t < top - span * 0.04; t += unitStep) ticks.push(t);
  return (
    <div className="a2-reveal__chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`What each of ${pts.length} customers would have paid for ${goodName(good).toLowerCase()}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className="a2-reveal__grid" />
            <text x={PAD.l - 5} y={y(t) + 3.5} textAnchor="end" className="a2-reveal__axis">{t}</text>
          </g>
        ))}
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} className="a2-reveal__base" />
        {sweet > 0 && sweet !== tag && <g className="a2-reveal__sweet"><line x1={PAD.l} x2={W - PAD.r} y1={y(sweet)} y2={y(sweet)} /></g>}
        <g className="a2-reveal__tagline"><line x1={PAD.l} x2={W - PAD.r} y1={y(tag)} y2={y(tag)} /></g>
        {pts.map((p, i) => {
          const over = p.budget > top;
          const cx0 = x(i), by = over ? PAD.t - 2 : y(p.budget), paid = p.outcome === "bought" && p.paid != null ? y(p.paid) : null;
          return (
            <g key={i} className={cx("a2-reveal__pt", `a2-reveal__pt--${p.outcome}`, pick === i && "is-on")} style={{ animationDelay: `${0.25 + i * 0.07}s` }}
               onClick={() => { setPick(pick === i ? null : i); sfx.play("tick"); }}>
              <rect x={cx0 - (W - PAD.l - PAD.r) / n / 2} y={PAD.t - 8} width={(W - PAD.l - PAD.r) / n} height={H - PAD.t - PAD.b + 8} fill="transparent" />
              <line x1={cx0} x2={cx0} y1={H - PAD.b} y2={by} className="a2-reveal__stem" />
              {paid != null && paid - by > 2 && <line x1={cx0} x2={cx0} y1={paid} y2={by} className="a2-reveal__spare" />}
              {paid != null && <line x1={cx0 - 4} x2={cx0 + 4} y1={paid} y2={paid} className="a2-reveal__paid" />}
              <circle cx={cx0} cy={by} r={p.qty > 1 ? 6 : 4.6} className="a2-reveal__dot" />
              {over && <text x={cx0 + 8} y={by + 3.5} className="a2-reveal__over">{p.budget}</text>}
            </g>
          );
        })}
        {Array.from({ length: late }, (_, k) => {
          const cx0 = x(pts.length + k);
          return <g key={`late${k}`} className="a2-reveal__late"><line x1={cx0} x2={cx0} y1={H - PAD.b} y2={H - PAD.b - 26} /><circle cx={cx0} cy={H - PAD.b - 26} r={4.2} /></g>;
        })}
        {/* the labels go on last, each on a paper halo, so no stem ever runs through the words */}
        {sweet > 0 && sweet !== tag && <g className="a2-reveal__sweet"><text x={W - PAD.r - 2} y={y(sweet) + (sweetBelow ? 15 : -6)} textAnchor="end">{beaten ? "best steady tag" : "best for this crowd"} {sweet}</text></g>}
        <g className="a2-reveal__tagline"><text x={tagRight ? W - PAD.r - 2 : PAD.l + 3} textAnchor={tagRight ? "end" : "start"} y={y(tag) + (tagBelow ? 15 : -6)}>{sweet === tag ? `${moved ? "your last tag" : "your tag"} ${tag}: best for this crowd` : `${moved ? "your last tag" : "your tag"} ${tag}`}</text></g>
        <text x={PAD.l} y={H - 6} className="a2-reveal__axis">keenest first</text>
        <text x={W - PAD.r} y={H - 6} textAnchor="end" className="a2-reveal__axis">least keen</text>
      </svg>
      <div className="a2-reveal__legend">
        {sel ? (
          <span className="a2-reveal__sel">
            <b>{sel.name}</b> would pay <b>{sel.budget}</b>{sel.qty > 1 ? ` each for ${sel.qty}` : ""}:{" "}
            {sel.outcome === "bought" ? (sel.push === "landed" ? (sel.ask != null && sel.ask > sel.budget ? `paid ${sel.paid} when you asked, more than any tag would have got` : `paid ${sel.paid} when you asked`) : sel.push === "missed" ? (sel.ask != null && sel.ask <= sel.budget ? `paid ${sel.paid} after refusing ${sel.ask}: not in the mood to be pushed` : `paid ${sel.paid} after refusing ${sel.ask}`) : sel.upsell === "took" ? `took two at ${sel.paid}` : `paid ${sel.paid}`)
              : sel.outcome === "bare" ? "the shelf was bare" : sel.push === "walked" ? `walked out when you asked ${sel.ask}` : "walked out"}
            {sel.tells && sel.tells.length > 0 && <em className="a2-reveal__told">At the counter: {sel.tells.slice(0, 2).map((t) => t.replace(/\.$/, "")).join(". ")}.</em>}
          </span>
        ) : (
          <>
            <span><i className="a2-reveal__key a2-reveal__key--bought" />paid</span>
            <span><i className="a2-reveal__key a2-reveal__key--walked" />walked</span>
            {pts.some((p) => p.outcome === "bare") && <span><i className="a2-reveal__key a2-reveal__key--bare" />bare shelf</span>}
            {late > 0 && <span><i className="a2-reveal__key a2-reveal__key--late" />still outside</span>}
            <span className="a2-reveal__tap">tap a dot</span>
          </>
        )}
      </div>
    </div>
  );
}

function pipLine(curve: Curve | undefined, good: string, data: RevealData, spot: { price: number; revenue: number } | null, readPct: number | null): string {
  if (!curve || !curve.budgets.length) return data.customers.length === 0 ? "The bell rang before anyone reached the counter. Nothing was sold and nothing was lost: the shelves are as you left them." : "A quiet one for this shelf. The street sends each walk-in for one thing.";
  const { your_tag: t, your_revenue: mine } = curve;
  const nm = goodName(good).toLowerCase();
  if (curve.budgets.length < 5 && !data.grand_opening && data.units > 0) return `Only ${curve.budgets.length === 1 ? "one person" : `${curve.budgets.length} people`} came for ${nm}: too few customers to tell a sweet spot. A fuller shelf and a busier shop draw more dots.`;
  if (data.units === 0) return "Nobody bought this time. Look at where the dots sit against your tag: every dot under the line is someone the tag turned away.";
  if (data.grand_opening) return "Each dot is what one of them would have paid. Nobody tells you that while the doors are open, so you read their hands instead.";
  if (curve.beat_single_tag && (!spot || mine >= spot.revenue)) return `No single tag would have taken ${fmt(mine)} from this crowd. You charged them one at a time, each closer to what they would pay. That is the whole trick of a counter.`;
  const p = data.pushes;
  if (!spot) return `With so few on the shelf, scarcity set the price for ${nm} this time, so there is no sweet spot to copy tomorrow. The dots are still true: each is a purse you met.`;
  const s = spot;
  if (p && p.tried === 0 && leftOf(data) > mine * 0.12 && s.price >= t) return `Nobody was asked for more, and ${fmt(leftOf(data))} coppers stayed in their purses. The tall stems are the ones who would have paid a little more if asked.`;
  if (s.revenue > mine * 1.04 && s.price > t) return `A steady ${s.price} tag would have taken ${fmt(s.revenue)}. Those tall stems are coppers folks were ready to hand over.`;
  if (s.revenue > mine * 1.04 && s.price < t) return `A steady ${s.price} tag would have taken ${fmt(s.revenue)}. The hollow dots are people who wanted ${goodName(good).toLowerCase()} and left without it.`;
  if (s.revenue > mine * 1.04) return `The best this crowd had in it was ${fmt(s.revenue)}. Your tag was right; the haggling gave some back.`;
  return readPct != null && readPct < 70 ? "Your tag sat about where this crowd's best steady tag was. What is left is in the asks: watch their hands." : "You were within a whisker of the most this crowd would pay. That is a well-read room.";
}

function masteryView(m: Answer["mastery"]): { before: number | null; after: number } | null {
  if (m == null) return null;
  const unitize = (v: number) => (v > 1 ? v / 100 : v);
  if (typeof m === "number") return { before: null, after: unitize(m) };
  if (typeof m.score === "number") return { before: null, after: m.score > 1 ? m.score / 1000 : m.score };
  if (typeof m.after === "number") return { before: typeof m.before === "number" ? unitize(m.before) : null, after: unitize(m.after) };
  return null;
}

/** The shape of a rush question, from its id ("rq:<shape>:<session>"). */
const shapeOf = (q: Question) => q.shape ?? (/^rq:([a-z_]+):/.exec(q.id)?.[1] ?? "other");

/** Whether Pip's question for this rush should be put at all. The server writes it; this side declines the ones a student
    should not be marked on: a first-ever question in textbook terms, the same shape again within a few rushes, or a
    "which tag earns more" built from two tags that sell the same number. */
function askable(data: RevealData, sid: string, practice: boolean): { q: Question | null; skip: string | null } {
  const q = practice ? null : data.question;
  if (!q) return { q: null, skip: null };
  if (data.answered) return { q, skip: null };
  if (wasSkipped(sid)) return { q: null, skip: "before" };
  // put once and set aside with "Answer later": it is still there when the player comes back for it
  if (wasAsked(sid)) return { q, skip: null };
  const shape = shapeOf(q);
  // the grand opening is for the counter; Pip's first question waits for the encore, where it is about a choice just made
  if (data.grand_opening) return { q: null, skip: "grand" };
  // a first week at the counter is not marked in textbook terms nobody has taught yet: those wait for a seasoned shop
  if (((game().state?.world.day ?? 99) < 7 || (lastRush()?.rushes ?? 0) < 4) && /elastic|midpoint/i.test(`${q.prompt} ${q.choices.join(" ")}`)) return { q: null, skip: "jargon" };
  if (shape === "revenue_test" && q.same_qty) return { q: null, skip: "no_trade_off" };
  // a question is never built on a crowd too thin to read: when no shelf drew a sweet spot the reveal stands behind, Pip waits
  // (a server that sends `sweet` gates its own questions the same way, and its word stands)
  if (!Object.values(data.curves).some((c) => c.sweet !== undefined || c.sweet_reason !== undefined) && !Object.keys(data.curves).some((g) => sweetOf(data.curves[g], data.customers.filter((c) => c.good_id === g), g))) return { q: null, skip: "thin" };
  if (askedLately(sid, 5).shapes.includes(shape)) return { q: null, skip: "repeat" };
  return { q, skip: null };
}

/** How the takings for one good are put: "at 9" only when that is true of the sales. */
function tookLine(curve: Curve, people: RevealCustomer[]): { at: number | null; mostly: boolean; moved: boolean; tags: number[] } {
  const paid = people.filter((c) => c.outcome === "bought" && c.paid != null).map((c) => c.paid as number);
  // the tags plain sales were rung at (no ask, no pair), plus the tag at the bell: "tags of 9 and 15" when it moved
  const tags = [...new Set([...people.filter((c) => c.outcome === "bought" && !c.push && !c.upsell && c.paid != null).map((c) => c.paid as number)
    .filter((v, _i, all) => v >= curve.your_tag || all.filter((w) => w === v).length >= 2), curve.your_tag])].sort((a, b) => a - b);
  if (!paid.length) return { at: null, mostly: false, moved: false, tags };
  const tally = new Map<number, number>();
  for (const v of paid) tally.set(v, (tally.get(v) ?? 0) + 1);
  const [top, n] = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
  // plain sales (no ask, no pair, no haggle) at a price other than the last tag mean the tag itself moved
  // (a lone plain sale under the tag is a callback price, for one face; two at one other price, or any over the bell's tag, is a tag)
  const plain = people.filter((c) => c.outcome === "bought" && !c.push && !c.upsell && c.paid != null).map((c) => c.paid as number);
  const moved = plain.some((v) => v > curve.your_tag || (v < curve.your_tag && plain.filter((w) => w === v).length >= 2));
  const tg = moved && tags.length <= 3 ? tags : [];
  return n === paid.length && !moved ? { at: top, mostly: false, moved, tags: tg } : n / paid.length >= 0.6 && !moved ? { at: top, mostly: true, moved, tags: tg } : { at: null, mostly: false, moved, tags: tg };
}

/** "grain", "grain and bread", "grain, bread and fish" */
const listOf = (goods: string[]) => {
  const names = goods.map((g) => goodName(g).toLowerCase());
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};

const FEELS: Record<string, string> = { fond: "is an old friend now", warm: "will be back", wary: "is wary of you", new: "has met your shop" };

/** How the rush was played: the asks, the pairs, and what stayed in their purses. */
function Played({ data, quiet }: { data: RevealData; /** the purses line is said in full just below */ quiet?: boolean }) {
  const p = data.pushes, u = data.upsells, left = data.surplus_left == null && !data.customers.length ? null : leftOf(data);
  if (!p && !u && left == null) return null;
  const bits: React.ReactNode[] = [];
  if (p && p.tried > 0) {
    bits.push(<span key="p" className={cx("a2-played__chip", p.landed > 0 && "is-good")}><b className="a2-num">{p.landed} of {p.tried}</b> asks landed{p.extra > 0 && <em> +{fmt(p.extra)}</em>}</span>);
    if (p.walked > 0) bits.push(<span key="w" className="a2-played__chip is-bad"><b className="a2-num">{p.walked}</b> walked over an ask</span>);
  }
  if (u && u.tried > 0) bits.push(<span key="u" className={cx("a2-played__chip", u.took > 0 && "is-good")}><b className="a2-num">{u.took} of {u.tried}</b> took the pair</span>);
  if (left != null && left > 0 && !quiet) bits.push(<span key="s" className="a2-played__chip"><b className="a2-num">{fmt(left)}</b> stayed in their purses</span>);
  if (!bits.length) return null;
  return <div className="a2-played" aria-label="How you played it">{bits}</div>;
}

/** Townsfolk whose feelings about the shop moved in this rush. */
function Street({ people }: { people: Regular[] }) {
  if (!people.some((r) => r.change)) return null;
  return (
    <section className="a2-street2" aria-label="The street remembers">
      <span className="a2-shoplabel">The street remembers</span>
      <div className="a2-street2__list">
        {people.filter((r) => r.change).slice(0, 4).map((r) => (
          <span key={r.name} className={cx("a2-street2__who", `is-${r.standing}`, r.change === "down" && "is-down")}>
            <Portrait name={r.name} src={portraitUrl(r.portrait)} size={36} />
            <span><b>{folkName(r.name)} {FEELS[r.standing] ?? FEELS.new}</b>{r.note && <small>{r.note}</small>}</span>
          </span>
        ))}
      </div>
    </section>
  );
}

/** How much of what this crowd would have paid ended up in the till: the rating that points the same way as the coppers. */
function readOf(data: RevealData): { took: number; purse: number; pct: number; word: string } | null {
  // those who found the shelf bare could not have been served at any tag: they are the chart's story, not this one's
  const met = data.customers.filter((c) => c.budget > 0 && c.outcome !== "bare");
  if (met.length < 3) return null;
  const purse = met.reduce((n, c) => n + c.budget * Math.max(1, c.qty), 0);
  if (purse <= 0) return null;
  const pct = Math.max(0, Math.min(100, Math.round((data.revenue * 100) / purse)));
  return { took: data.revenue, purse, pct, word: pct >= 85 ? "Hardly a copper left behind" : pct >= 70 ? "A well-read room" : pct >= 50 ? "A fair read of the room" : pct >= 30 ? "Half the room's coppers went home" : "Most of the room's coppers went home" };
}

/** The coppers that stayed in purses, as ONE figure for every line that says so: the read card's two numbers subtracted when it
    is shown (so "You took 1,335 of the 1,952" sits beside 617), else every buyer's room above what they paid, per unit. */
function leftOf(data: RevealData): number {
  const r = readOf(data);
  if (r) return Math.max(0, r.purse - r.took);
  const fromDots = data.customers.filter((c) => c.outcome === "bought" && c.paid != null && c.budget > 0).reduce((n, c) => n + Math.max(0, c.budget - (c.paid as number)) * Math.max(1, c.qty), 0);
  return data.customers.length ? fromDots : data.surplus_left ?? 0;
}

/** When a cheap shelf took most of the turns at the counter: who came for it, and how little it was worth. */
function crowdedOut(data: RevealData): { good: string; faces: number; of: number; worth: number; dear: string } | null {
  const goods = Object.keys(data.curves);
  if (goods.length < 2 || data.customers.length < 6) return null;
  const rows = goods.map((g) => {
    const mine = data.customers.filter((c) => c.good_id === g);
    return { g, faces: mine.length, worth: mine.reduce((n, c) => n + c.budget * Math.max(1, c.qty), 0) };
  });
  const all = rows.reduce((n, r) => n + r.worth, 0), of = data.customers.length;
  const cheap = rows.filter((r) => r.faces / of >= 0.34 && r.worth / Math.max(1, all) <= 0.12).sort((a, b) => b.faces - a.faces)[0];
  const dear = rows.filter((r) => r.g !== cheap?.g).sort((a, b) => b.worth / Math.max(1, b.faces) - a.worth / Math.max(1, a.faces))[0];
  // a turn the cheap shelf took only cost the dear one when the dear one still had stock to sell: once it ran out, it lost nothing
  if (dear && data.customers.some((c) => c.good_id === dear.g && c.outcome === "bare")) return null;
  return cheap && dear ? { good: cheap.g, faces: cheap.faces, of, worth: cheap.worth, dear: dear.g } : null;
}

/** A question put after an earlier rush and set aside with "Answer later": it waits here, under any later reveal, until answered. */
function Deferred({ sid }: { sid: string }) {
  const [r, setR] = useState<RevealData | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    let live = true;
    shopApi().rushGet(sid).then((x) => { if (live && "reveal" in x && x.reveal) setR(x.reveal); }).catch(() => { /* it stays in the till book */ });
    return () => { live = false; };
  }, [sid]);
  const q = r?.question && !r.answered ? r.question : null;
  const question = useMemo(() => (q ? checkQuestion({ id: `rush:${sid}`, prompt: tidyPrompt(q.prompt, (r?.customers ?? []).map((c) => c.name)), choices: q.choices, lo_ids: q.lo_id ? [q.lo_id] : [] }) : null), [sid, q?.prompt]); // eslint-disable-line react-hooks/exhaustive-deps
  const driver = useMemo<CheckDriver>(() => ({
    submit: async ({ choice }) => {
      const a: Answer = await shopApi().rushAnswer(sid, choice ?? 0);
      rememberAnswer(sid, { choice: choice ?? 0, correct: a.correct, explanation: !a.correct && a.why_wrong ? `${a.why_wrong} ${a.explanation}` : a.explanation, correct_index: a.correct_index ?? null });
      if (a.correct) { sfx.play("star"); haptic("success"); }
      setDone(true);
      void game().refresh();
      return checkResult({ correct: a.correct, feedback: a.explanation, correct_id: a.correct_index ?? null, why_wrong: a.why_wrong ?? null, mastery: null });
    },
  }), [sid]);
  if (!question) return null;
  return (
    <section className="a2-reveal__q a2-reveal__q--earlier is-on">
      <span className="a2-shoplabel">{done ? "Pip's question from an earlier rush" : "Pip's question from an earlier rush is still waiting"}</span>
      <CheckCard compact question={question} driver={driver}
                 signoff={<p className="a2-reveal__stakes">It is about that rush's crowd, not this one's. A miss costs no coppers.</p>} />
    </section>
  );
}

export function Reveal({ data, sessionId, onHome, onDress, shelved, going, tags, practice, onPractice, next, onAgain, onStock, wars, kit, perks }: {
  /** the player's house while the Market Wars run: the stars score for it */
  wars?: ShopWars | null;
  /** the kit as it stood, so what each piece earned can be credited to it */
  kit?: Kit | null;
  perks?: Perks | null;
  /** where today's rushes stand now (read after this one closed), so the till can offer the next one */
  next?: { rush: RushStatus; stocked: boolean; busy?: boolean };
  /** open the shop again: the encore, or a bell token */
  onAgain?: () => void;
  /** the shelves are bare with a rush still to run */
  onStock?: () => void;
  data: RevealData; sessionId: string; onHome: () => void; onDress: () => void;
  /** the goods that were on the shelves when the bell rang, so a shelf nobody came for can say so */
  shelved?: string[];
  going?: Record<string, number>;
  /** the tags a dry run should start from */
  tags?: Record<string, number>;
  /** this was a dry run of `real`: nothing was paid, and the two are set side by side */
  practice?: { real: RevealData; tags: Record<string, number> };
  /** run the same crowd again against these tags */
  onPractice?: (tags: Record<string, number>) => void;
}) {
  const goods = Object.keys(data.curves);
  const [good, setGood] = useState(goods.sort((a, b) => data.curves[b].budgets.length - data.curves[a].budgets.length)[0] ?? "");
  const [stage, setStage] = useState(reducedMotion() ? 3 : 0);
  // how Pip's question stands: answered before this visit (the server says so), or just now
  const [kept, setKept] = useState<KeptAnswer | null>(() => {
    if (!data.answered) return null;
    const mine = answerFor(sessionId);
    // the server keeps Pip's note with the answer now; an older one sends the mark alone, and this device may remember the rest
    const note = [data.answered.correct ? null : data.answered.why_wrong, data.answered.explanation].filter(Boolean).join(" ");
    if (note) return { choice: data.answered.choice, correct: data.answered.correct, explanation: note, correct_index: data.answered.correct_index ?? (data.answered.correct ? data.answered.choice : null) };
    return mine && mine.choice === data.answered.choice ? mine : { choice: data.answered.choice, correct: data.answered.correct, explanation: "", correct_index: data.answered.correct_index ?? (data.answered.correct ? data.answered.choice : null) };
  });
  const [justNow, setJustNow] = useState(false);
  const starsRef = useRef<HTMLDivElement>(null);
  // Escape on a keyboard is "Back to the shop" (or "Later"): the same way out as the paper button, never a sheet's own Escape
  const homeRef = useRef(onHome);
  homeRef.current = onHome;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (document.querySelector(".a2-sheet, .a2-moment, [role='dialog'][aria-modal='true']")) return;
      e.preventDefault();
      homeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (stage >= 3) return;
    sfx.play("coins");
    const ts = [
      setTimeout(() => { setStage(1); if (data.stars > 0) { sfx.play("star"); haptic("success"); fx.burst({ at: starsRef.current, kind: "spark", n: 14 }); } }, 800),
      setTimeout(() => { setStage(2); sfx.play("page"); }, 1500),
      setTimeout(() => { setStage(3); sfx.play("coo"); }, 2700),
    ];
    return () => ts.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const curve = data.curves[good];
  const people = data.customers.filter((c) => c.good_id === good);
  const spot = drawnSpot(curve, people, good);
  // the headline speaks for the good with the most faces, and must agree with that good's chart
  const g0 = goods[0] ?? good, people0 = data.customers.filter((c) => c.good_id === g0), spot0 = drawnSpot(data.curves[g0], people0, g0), tag0 = data.curves[g0]?.your_tag ?? 0;
  const today = game().state?.world.day ?? 0;
  // decided once per visit: which question (if any) Pip puts
  const ask = useMemo(() => askable(data, sessionId, !!practice), [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (practice || !data.question) return;
    if (ask.q && !data.answered) noteAsked(sessionId, shapeOf(ask.q), today);
    else if (ask.skip && ask.skip !== "before") noteSkipped(sessionId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);
  const [shop, setShop] = useState<Front | null>(null);
  // the till sent the player here for this very question: it is put, whatever this side would have declined, so it is never lost
  const sentFor = !practice && !!data.question && !data.answered && shop?.rush.question_waiting?.session_id === sessionId;
  const q = ask.q ?? (sentFor ? data.question : null);
  useShopMemory();   // re-read the till book when an answer lands
  const earlier = practice ? null : deferredQuestion(sessionId, today);
  const qRef = useRef<HTMLElement>(null);
  const took = curve ? tookLine(curve, people) : null;
  // the dry run is a second-day discovery: the first days are for the real counter
  const seasoned = (lastRush()?.rushes ?? 0) >= 3;
  const noShow = (shelved ?? []).filter((g) => !data.curves[g]);
  const real = practice?.real;
  const delta = real ? data.revenue - real.revenue : 0;

  const question = useMemo(
    () => (q ? checkQuestion({ id: `rush:${sessionId}`, prompt: tidyPrompt(q.prompt, data.customers.map((c) => c.name)), choices: q.choices, lo_ids: q.lo_id ? [q.lo_id] : [] }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessionId, q?.prompt],
  );
  const driver = useMemo<CheckDriver>(() => ({
    submit: async ({ choice }) => {
      // where the skill's seal stood before, so the tick can show which way it moved
      const lo = q?.lo_id ?? null, offline = game().offline;
      const skillOf = () => usePipData.getState().skills?.find((k) => k.lo_id === lo) ?? null;
      if (lo && !offline && !usePipData.getState().skills) { try { await usePipData.getState().loadSkills(); } catch { /* the mark stands without it */ } }
      const was = lo ? skillOf() : null;
      const a: Answer = await shopApi().rushAnswer(sessionId, choice ?? 0);
      // a right answer lands like a sale: a stamp, a spark and a star sound
      if (a.correct && !reducedMotion()) { sfx.play("star"); haptic("success"); fx.burst({ at: qRef.current, kind: "spark", n: 18, dist: 90 }); }
      // what is kept for the till book leads with the note on the option that was tapped, then the explanation
      rememberAnswer(sessionId, { choice: choice ?? 0, correct: a.correct, explanation: !a.correct && a.why_wrong ? `${a.why_wrong} ${a.explanation}` : a.explanation, correct_index: a.correct_index ?? null });
      setJustNow(true);
      void game().refresh();
      const m = masteryView(a.mastery ?? null);
      let mastery: CheckMastery | null = m ? { before: m.before != null ? Math.round(m.before * 100) : null, after: Math.round(m.after * 100), band: null, band_before: null, short: null } : null;
      if (lo && !offline) {
        try {
          await usePipData.getState().loadSkills(true);
          const now = skillOf();
          // a first answer starts from the even prior every seal starts at
          if (now && now.pct != null) mastery = { before: was?.pct ?? (was ? null : 50), after: now.pct, band: now.band, band_before: was?.band ?? null, short: now.short };
        } catch { /* keep what the answer itself said */ }
      }
      // the shared card leads a wrong pick with Pip's note on that option and offers another go (marked on this device, never re-sent)
      return checkResult({ correct: a.correct, feedback: a.explanation, correct_id: a.correct_index ?? null, why_wrong: a.why_wrong ?? null, mastery });
    },
  }), [sessionId, q?.lo_id]);
  const pending = !!q && !kept && !justNow;
  // the next rush, if the day has one: on the house (the encore), or on a bell token
  const r = next?.rush, more = !!r && !r.open_session_id && !practice;
  const again = more && r!.available && next!.stocked && onAgain ? (r!.needs_token ? "token" : "free") : null;
  const restock = more && !next!.stocked && ((r!.free_left ?? 0) > 0 || !!r!.tokens?.can_use) && onStock;
  /* Before the next bell: the shelf as it stands now, what is still in the pack, and the tag the dots just argued for.
     One tap each, so "ring it again" opens on a full shelf at a chosen tag and never on the leftovers. */
  const [prep, setPrep] = useState<Record<string, { all: boolean; sweet: boolean }>>({});
  const [prepping, setPrepping] = useState(false);
  // a bare shelf with a free rush still to run and the goods in the pack is one tap from the bell too
  const refill = !!restock && !again && (r!.free_left ?? 0) > 0 && !!onAgain;
  // the shop as it stands now: the shelves for the next bell, and the server's word on which question is still waiting
  useEffect(() => {
    if (practice) return;
    let live = true;
    shopApi().front().then((f) => { if (live) setShop(f); }).catch(() => { /* the bell still rings on the shelf as it stands */ });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again, refill, sessionId]);
  const waiting = shop?.rush.question_waiting;
  const earlierSid = practice ? null : waiting !== undefined ? (waiting?.session_id && waiting.session_id !== sessionId ? waiting.session_id : null) : earlier;
  const encore = (!again && !refill) || !shop ? [] : goods.map((g) => {
    const sh = shop.shelves.find((x) => x.good_id === g), held = shop.stockable.find((x) => x.good_id === g)?.held ?? 0;
    const cv = data.curves[g], out = sh?.qty ?? 0, tag = sh?.price ?? cv.your_tag;
    // onto a bare shelf goes about one rush's worth (the town's own figure), never the whole pack by default
    const worth = shop.stockable.find((x) => x.good_id === g)?.suggest?.qty ?? 0, fetch = out > 0 || worth <= 0 ? held : Math.min(held, worth);
    // Pip's one tag for this shelf (the same object the tag sheet and the shelf card read), when it claims one and it is a different tag
    const rec = sh?.suggest ?? shop.stockable.find((x) => x.good_id === g)?.suggest ?? null;
    const pip = rec && rec.confidence !== "too_few" && rec.tag > 0 ? rec.tag : 0;
    // never two arrows on one screen: when this crowd's chart points one way from the tag and Pip's tag the other, no chip is offered
    const seen = drawnSpot(cv, data.customers.filter((c) => c.good_id === g), g);
    const sweet = pip && seen && (seen.price - tag) * (pip - tag) < 0 ? 0 : pip;
    return { g, out, held, fetch, tag, sweet: sweet > 0 && Math.abs(sweet - tag) > Math.max(stepFor(tag), tag * 0.06) ? sweet : 0, faces: cv.budgets.length, basis: rec?.basis || rec?.line || null };
  }).filter((x) => x.out + x.held > 0 && (x.held > 0 || x.sweet > 0)).sort((a, b) => b.faces - a.faces).slice(0, 2);
  const planOf = (x: typeof encore[number]) => {
    // a shelf with stock on it is topped up from the pack unless told not to; a bare one takes a rush's worth unless told "all"
    const pl = prep[x.g] ?? { all: x.out > 0 && x.held > 0, sweet: false };
    return { qty: x.out > 0 ? (pl.all ? x.out + x.held : x.out) : pl.all ? x.held : x.fetch, price: pl.sweet && x.sweet ? x.sweet : x.tag, all: pl.all, sweet: pl.sweet && !!x.sweet };
  };
  const ringAgain = async () => {
    if (prepping) return;
    sfx.play("bell"); haptic("press");
    setPrepping(true);
    try {
      for (const x of encore) {
        const pl = planOf(x);
        if (pl.qty > 0 && (pl.qty !== x.out || pl.price !== x.tag)) await shopApi().setShelf(x.g, pl.price, pl.qty);
      }
    } catch { /* the shelf stays as it was; the bell still rings */ }
    setPrepping(false);
    onAgain?.();
  };
  const [moreOpen, setMoreOpen] = useState(false);
  const m = practice ? null : data.market;
  const left = leftOf(data);
  // a crate's goods: the takings and the steady tag are both at the till, before the supplier's share
  const crateHere = !practice && !!data.consignment && data.consignment.good_id === good;
  // a slim edge over the Market is not the headline: the coppers that stayed in their purses are (and always on a first day)
  const lead = !practice && (data.units === 0 ? data.walked > 0 : left > 0 && (data.grand_opening || (!!m && (m.edge_pct ?? 0) < 10 && left > m.took - m.would_pay)));
  const one = !!data.grand_opening && !practice;
  const read = readOf(data);
  const crowded = practice ? null : crowdedOut(data);
  // what the kit did in this rush, piece by piece
  const earned = (() => {
    if (practice || !kit) return [];
    const out: { id: string; art: string; name: string; did: string }[] = [];
    for (const p of kit.pieces.filter((x) => x.equipped && x.perk)) {
      const k = PERK_KEY[p.perk!.kind], v = p.perk!.value, art = pieceArt(p.id, p.asset);
      // the tips are shared between the tipping pieces by their part of the tip, so the chips add up to the till's one figure
      if (k === "tip_pct" && data.tips > 0) {
        const tippers = kit.pieces.filter((x) => x.equipped && x.perk && PERK_KEY[x.perk.kind] === "tip_pct");
        const all = tippers.reduce((n, x) => n + Math.max(0, x.perk!.value), 0) || 1;
        const last = tippers[tippers.length - 1]?.id === p.id;
        const share = last ? data.tips - tippers.slice(0, -1).reduce((n, x) => n + Math.round((data.tips * Math.max(0, x.perk!.value)) / all), 0) : Math.round((data.tips * Math.max(0, v)) / all);
        if (share > 0) out.unshift({ id: p.id, art, name: p.name, did: tippers.length > 1 ? `${fmt(share)} of the ${fmt(data.tips)} in tips` : `${fmt(data.tips)} in tips` });
      }
      else if (k === "walk_ins") out.push({ id: p.id, art, name: p.name, did: `${v} more through the door` });
      else if (k === "duration" && v >= 5) out.push({ id: p.id, art, name: p.name, did: `${v} more seconds on the clock` });
    }
    return out.slice(0, 4);
  })();
  // nobody was served at all: the bell rang on an untouched counter
  const nobody = !practice && data.customers.length === 0 && data.units === 0;
  const voided = !practice && (!!data.void || (nobody && !!data.grand_opening));
  const scored = wars && !practice && data.stars > 0 ? Math.min(data.stars, starsLeft(wars) ?? data.stars) : 0;
  /* the rush's whole share for the house: its stars AND its renown, each at the town's own rate. Renown is counted only while
     today's renown is under its cap (the tally already holds this rush), so the line never claims points that did not score. */
  const warsRaw = useGame((st) => st.signals?.wars ?? null);
  const renownPts = useMemo(() => {
    if (!wars || practice || !(data.renown > 0) || !warsRaw) return 0;
    try {
      const w = normWars(warsRaw), rule = w.rules.sources.find((x) => x.key === "renown"), today = w.me?.sources.find((x) => x.key === "renown");
      if (!rule || !(rule.points > 0)) return 0;
      if (rule.cap > 0 && (today?.units ?? 0) >= rule.cap) return 0;
      return data.renown * rule.points;
    } catch { return 0; }
  }, [wars, practice, data.renown, warsRaw]);
  const starPtsAll = wars ? scored * wars.starPts : 0;

  if (voided || nobody) {
    const canAgain = !!again && !!onAgain;
    return (
      <div className="a2-reveal a2-parchment">
        <div className="a2-reveal__inner a2-reveal__inner--void">
          <img className="a2-reveal__voidpip" src="/assets/pip/pip_idle.png" alt="Professor Pip" draggable={false} />
          <h2 className="a2-h">{voided ? "You stepped away, and the doors are still open" : "The bell rang on a quiet counter"}</h2>
          <p>{voided ? "Nobody was served, so this one does not count. Your grand opening is still waiting, with Pip at your elbow and no clock to race while you read."
            : "Nobody reached the counter before the bell, so nothing was sold and nothing was lost. Your shelves are just as you left them."}</p>
          <div className="a2-reveal__foot is-on">
            <Btn variant="paper" onClick={onHome}>Back to the shop</Btn>
            {canAgain && <Btn variant="gold" block shine busy={next?.busy} sound={false} onClick={() => { sfx.play("bell"); haptic("press"); onAgain!(); }}
                              icon={<img src="/assets/ui/bell.png" alt="" style={{ width: 30, height: 30 }} />}>{voided ? "Open the doors again" : again === "token" ? "Ring a bell token" : "Ring it again"}</Btn>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={cx("a2-reveal a2-parchment", practice && "a2-reveal--dry")}>
      <div className="a2-reveal__inner">
        <header className="a2-reveal__head">
          <span className="a2-shoplabel">{practice ? "A dry run, counted" : data.grand_opening ? "Your grand opening, counted" : "The till, counted"}</span>
          <div className="a2-reveal__take">
            <Coin size={38} />
            <b className="a2-num"><RollNumber value={data.revenue} from={0} duration={900} /></b>
          </div>
          {real && (
            <div className={cx("a2-reveal__versus", stage >= 1 && "is-on", delta > 0 ? "is-up" : delta < 0 ? "is-down" : "")}>
              {delta !== 0 && (delta > 0 ? <Icon.up /> : <Icon.down />)}
              <span>
                {delta > 0 ? <><b>{fmt(delta)} more</b> than the real rush took ({fmt(real.revenue)})</>
                  : delta < 0 ? <><b>{fmt(-delta)} less</b> than the real rush took ({fmt(real.revenue)})</>
                    : <>The same as the real rush: <b>{fmt(real.revenue)}</b></>}
              </span>
            </div>
          )}
          <div className={cx("a2-reveal__stars", stage >= 1 && "is-on")} ref={starsRef} aria-label={`${data.stars} stars`}>
            {data.stars > 0
              ? Array.from({ length: Math.min(data.stars, 7) }, (_, i) => <img key={i} src="/assets/ui/icon_star.png" alt="" style={{ animationDelay: `${i * 0.09}s` }} />)
              : data.grand_opening && !practice ? null : <span className="a2-small">No streak stars this time. Three sales in a row earns the first.</span>}
            {data.stars > 0 && <span className="a2-small a2-reveal__starword">streak {data.stars === 1 ? "star" : "stars"}</span>}
            {data.grand_opening && !practice && <span className="a2-reveal__ribbon"><img src="/assets/ui/ribbon.png" alt="" draggable={false} />First day</span>}
          </div>
          <div className={cx("a2-reveal__facts", stage >= 1 && "is-on")}>
            <span><b>{data.units}</b> sold</span>
            <span className={data.walked ? "a2-reveal__fact--bad" : ""}><b>{data.walked}</b> walked</span>
            <span>best streak <b>{data.best_streak}</b></span>
            {data.tips > 0 && <span>tips <b>+{data.tips}</b></span>}
            {data.renown > 0 && <span className="a2-reveal__fact--gold"><b>+{data.renown}</b> renown</span>}
          </div>
          {(scored > 0 || renownPts > 0) && wars && (
            <div className={cx("a2-reveal__house", stage >= 1 && "is-on")} style={{ "--house": wars.tint } as React.CSSProperties}>
              <img src={`/assets/rank/house_${wars.key}.webp`} alt="" draggable={false} />
              <span><b>{renownPts > 0
                ? `+${fmt(starPtsAll + renownPts)} for House ${wars.short}: ${scored > 0 ? `${scored} ${scored === 1 ? "star" : "stars"} (+${fmt(starPtsAll)}) and ` : ""}${fmt(data.renown)} renown (+${fmt(renownPts)})`
                : `${scored} ${scored === 1 ? "star" : "stars"} for House ${wars.short}${wars.starPts > 0 ? `: +${fmt(starPtsAll)}` : ""}`}.</b> {wars.short} is {standingLine(wars)}.</span>
            </div>
          )}
          {read && !one && (
            <div className={cx("a2-reveal__read", stage >= 1 && "is-on")} aria-label={`You took ${read.pct} percent of what this crowd would have paid`}>
              <span className="a2-reveal__readtop"><b>{read.word}</b><em className="a2-num">{read.pct}%</em></span>
              <i aria-hidden><em style={{ width: `${read.pct}%` }} /></i>
              <small>You took <b className="a2-num">{fmt(read.took)}</b> of the <b className="a2-num">{fmt(read.purse)}</b> the people you served or lost would have paid.</small>
            </div>
          )}
          <div className={cx("a2-reveal__played", stage >= 1 && "is-on")}><Played data={data} quiet={lead || (!!read && !one)} /></div>

          {lead && (
            <p className={cx("a2-reveal__lead", stage >= 1 && "is-on")}>
              {data.units === 0 ? <><b>Nobody bought.</b> The dots below show what each of them would have paid. Your tag sat above nearly all of them.</>
                : spot0 && spot0.price > tag0 ? <><b>{fmt(left)} {left === 1 ? "copper" : "coppers"} walked out in their purses.</b> {again ? "Want them? The tall dots below are the ones who would have paid more." : "The tall dots below are the ones who would have paid more if asked."}</>
                : spot0 && spot0.price < tag0 && spot0.revenue > (data.curves[g0]?.your_revenue ?? 0) && !(data.curves[g0]?.beat_single_tag && (data.curves[g0]?.your_revenue ?? 0) >= spot0.revenue) ? <><b>{people0.filter((c) => c.outcome === "walked").length} walked at {fmt(tag0)}. At {fmt(spot0.price)}, more of them buy.</b> That is the tag, for the crowd. The tall dots are the other lever: they would have paid more if you had asked.</>
                : <><b>{fmt(left)} {left === 1 ? "copper" : "coppers"} stayed in their purses.</b> The tall dots below would have paid more if you had asked: that is what the ask buttons are for.</>}
            </p>
          )}
          {data.bell_token && !practice && (
            <div className={cx("a2-reveal__bell", stage >= 1 && "is-on")}>
              <BellRow held={data.bell_token.tokens} cap={data.bell_token.cap} size={26} />
              {data.bell_token.granted > 0 ? <span><b>A bell token for your rope.</b> A new rank rings one in. It opens the shop for one more rush.</span>
                : <span><b>Your rope is full.</b> {data.bell_token.converted?.line || "The token that would not fit was not wasted."}</span>}
            </div>
          )}
          {data.consignment && !practice && (() => {
            const c = data.consignment;
            return (
              <div className={cx("a2-reveal__crate", stage >= 1 && "is-on")}>
                <Portrait name={c.supplier.name} src={portraitUrl(c.supplier.portrait)} size={44} />
                <div className="a2-grow">
                  <b>{folkName(c.supplier.name)}'s crate, settled</b>
                  <p>{c.sold} of {count(c.good_id, c.qty)} sold. {folkName(c.supplier.name)} took <b className="a2-num">{fmt(c.owed)}</b> from the till ({fmt(c.wholesale)} each){c.returned > 0 ? <> and <b>{c.returned}</b> went back on the cart</> : null}.</p>
                  <span className="a2-reveal__kept"><Coin size={18} /><b className="a2-num">{c.kept >= 0 ? "+" : ""}{fmt(c.kept)}</b> yours to keep, from goods you never had to make.</span>
                </div>
                <span className="a2-reveal__crateart" aria-hidden><Pile good={c.good_id} n={Math.max(1, c.returned)} max={4} size={24} /></span>
              </div>
            );
          })()}
          {data.levy && !practice && <p className={cx("a2-reveal__levy", stage >= 1 && "is-on")}>The town's levy took <b className="a2-num">{fmt(data.levy.coins)}</b> of that at the counter.</p>}
          {practice && <p className={cx("a2-reveal__drynote", stage >= 1 && "is-on")}>Nothing went in the till and nothing left the shelf. These were the same faces: tomorrow's street is a new draw, so the richest few may not come back.</p>}
        </header>

        <section className={cx("a2-reveal__card", stage >= 2 && "is-on")}>
          <div className="a2-reveal__cardhead">
            <div>
              <h2 className="a2-h">What each of them would have paid</h2>
              <p className="a2-small">{people.length} {people.length === 1 ? "person" : "people"} wanted {goodName(good).toLowerCase()}. Nobody tells you this while the shop is open.</p>
            </div>
            <GoodIcon good={good} size={40} />
          </div>
          {goods.length > 1 && (
            goods.length <= 3
              ? <Seg value={good} onChange={setGood} options={goods.map((g) => ({ id: g, label: goodName(g), count: data.curves[g].budgets.length }))} />
              : (
                <div className="a2-reveal__goods" role="tablist">
                  {goods.map((g) => (
                    <button type="button" key={g} role="tab" aria-selected={g === good} className={cx("a2-reveal__good", g === good && "is-on")}
                            onClick={() => setGood(g)}>
                      <GoodIcon good={g} size={24} /><span>{goodName(g)}</span><b className="a2-num">{data.curves[g].budgets.length}</b>
                    </button>
                  ))}
                </div>
              )
          )}
          {curve && stage >= 2 && <Chart key={good} curve={curve} people={people} good={good} moved={took?.moved} spot={spot} unmet={good === goods[0] || goods.length === 1 ? data.unmet : 0} />}
          {curve && (
            <div className="a2-reveal__sum">
              <span>You took <b>{fmt(curve.your_revenue)}</b>{took?.at != null ? <>{took.mostly ? ", mostly at " : " at "}<b>{took.at}</b></> : curve.your_revenue > 0 ? (took && took.tags.length >= 2 ? <> on tags of <b>{took.tags.slice(0, -1).join(", ")}</b> and <b>{took.tags[took.tags.length - 1]}</b></> : <>{took?.moved ? ", ending on a tag of " : " on a tag of "}<b>{curve.your_tag}</b></>) : null}{crateHere ? " at the till" : ""}</span>
              {spot ? (spot.revenue > curve.your_revenue
                ? <span className="a2-reveal__sum--sweet">From this crowd, a steady <b>{spot.price}</b> takes <b>{fmt(spot.revenue)}</b>{crateHere ? `, also before ${folkName(data.consignment!.supplier.name)}'s share` : ""}</span>
                : spot.revenue > 0 && curve.your_revenue > 0 ? <span className="a2-reveal__sum--sweet">No steady tag beats that. The best, <b>{spot.price}</b>, takes <b>{fmt(spot.revenue)}</b>{crateHere ? `, also before ${folkName(data.consignment!.supplier.name)}'s share` : ""}</span> : null)
                : people.length > 0 && !practice ? <span className="a2-reveal__sum--sweet">Too few customers to tell a sweet spot{nextTag(curve, good) ? <>. Pip's tag: <b>{fmt(nextTag(curve, good)!.tag)}</b></> : marketFor(good)?.asks ? <>. Stalls sell at <b>{fmt(marketFor(good)!.asks!)}</b></> : null}</span> : null}
              {/* the chart is a fact about this crowd; Pip's tag is the day's one recommendation and does not move on one rush */}
              {spot && !practice && nextTag(curve, good) && nextTag(curve, good)!.tag !== spot.price && (
                <span className="a2-reveal__sum--day">Pip's tag for today stays <b>{fmt(nextTag(curve, good)!.tag)}</b>. One rush is one crowd: tomorrow's tag will count this one.</span>
              )}
            </div>
          )}
          {!!data.unmet && data.unmet > 0 && (
            <p className="a2-reveal__unmet">
              <span aria-hidden>{Array.from({ length: Math.min(6, data.unmet) }, (_, i) => <i key={i} />)}</span>
              <span><b>{data.unmet} {data.unmet === 1 ? "was" : "were"} still outside when the bell rang.</b> {data.unmet === 1 ? "That one" : "They"} never reached the counter, so {data.unmet === 1 ? "that purse is" : "those purses are"} not on the chart. More walk-ins only pay when there are seconds to serve them.</span>
            </p>
          )}
          {crowded && (
            <p className="a2-reveal__noshow a2-reveal__noshow--cheap">
              <span className="a2-reveal__noshowart" aria-hidden><GoodIcon good={crowded.good} size={24} /></span>
              <span>
                <b>{crowded.faces} of your {crowded.of} walk-ins came for {goodName(crowded.good).toLowerCase()}</b>, worth {fmt(crowded.worth)} coppers between them. Each walk-in comes for one thing, so every turn
                the {goodName(crowded.good).toLowerCase()} took at the counter was a turn your {goodName(crowded.dear).toLowerCase()} did not get.
              </span>
            </p>
          )}
          {noShow.length > 0 && goods.length > 0 && (
            <p className="a2-reveal__noshow">
              <span className="a2-reveal__noshowart" aria-hidden>{noShow.slice(0, 3).map((g) => <GoodIcon key={g} good={g} size={24} />)}</span>
              <span>
                Nobody asked for your <b>{listOf(noShow)}</b> this time. Each walk-in comes for one thing, and this crowd wanted {listOf(goods)}.
                It is the luck of the street, not the tag. A busier shop brings more of them by.
              </span>
            </p>
          )}
        </section>

        <section className={cx("a2-reveal__pip", stage >= 3 && "is-on", one && "a2-reveal__pip--brief")}>
          <img className="a2-reveal__pipimg" src={justNow || kept ? "/assets/pip/pip_ledger.png" : "/assets/pip/pip_talking.png"} alt="Professor Pip"
               onError={(e) => { (e.currentTarget as HTMLImageElement).src = "/assets/pip/pip_idle.png"; }} />
          <div className="a2-reveal__bubble">
            <p>{pipLine(curve, good, data, spot, read && !one ? read.pct : null)}</p>
          </div>
        </section>


        {question && q && !kept && (
          <section className={cx("a2-reveal__q", stage >= 3 && "is-on")} ref={qRef}>
            <span className="a2-shoplabel">Pip has one question</span>
            <CheckCard compact question={question} driver={driver}
                       signoff={<p className="a2-reveal__stakes">This one goes in Pip's ledger. A miss costs no coppers, and your later answers count for more than this one.</p>} />
          </section>
        )}
        {q && kept && (
          <section className={cx("a2-reveal__q", stage >= 3 && "is-on")}>
            <span className="a2-shoplabel">Pip asked, you answered</span>
            <p className="a2-reveal__prompt">{tidyPrompt(q.prompt, data.customers.map((c) => c.name))}</p>
            <div className="a2-reveal__choices">
              {q.choices.map((c, i) => {
                const right = kept.correct ? kept.choice === i : kept.correct_index === i;
                const wrong = !kept.correct && kept.choice === i;
                return (
                  <div key={i} className={cx("a2-reveal__choice is-done", right && "is-right", wrong && "is-wrong", kept.choice === i && "is-picked")}>
                    <i>{right ? <Icon.check /> : wrong ? <Icon.close /> : String.fromCharCode(65 + i)}</i>
                    <span>{c}{kept.choice === i && <em> Your answer</em>}</span>
                  </div>
                );
              })}
            </div>
            <div className={cx("a2-reveal__fb", kept.correct ? "is-right" : "is-wrong")}>
              <div className="a2-reveal__seal"><img src={kept.correct ? "/assets/ui/seal_gold.png" : "/assets/ui/seal_bronze.png"} alt="" /></div>
              <div className="a2-grow">
                <b>{kept.correct ? "Called it." : "Not this time."}</b>
                <p>{kept.explanation || (kept.correct ? "Pip marked it in your ledger at the Roost." : "Pip's note on it is in your ledger at the Roost. The next rush brings a fresh question.")}</p>
              </div>
            </div>
          </section>
        )}

        {earlierSid && !(question && q && !kept) && stage >= 3 && <Deferred key={earlierSid} sid={earlierSid} />}

        {earned.length > 0 && (
          <div className={cx("a2-reveal__kit", stage >= 3 && "is-on")} aria-label="What your kit earned">
            <span className="a2-shoplabel">Your kit at work</span>
            <div>{earned.map((e) => <span key={e.id} className="a2-reveal__kitchip"><img src={e.art} alt="" draggable={false} onError={kitArtFallback} /><span><b>{e.did}</b><small>{e.name}</small></span></span>)}</div>
          </div>
        )}

        {(() => {
          const street = !practice && !one && !!data.regulars && data.regulars.some((r) => r.change);
          const bars = !!m && !lead;
          if (!street && !bars) return null;
          const edge = m?.edge_pct ?? 0, moved = (data.regulars ?? []).filter((r) => r.change).length;
          return (
            <section className={cx("a2-reveal__more", stage >= 3 && "is-on", moreOpen && "is-open")}>
              <button type="button" className="a2-reveal__morebtn" aria-expanded={moreOpen} onClick={() => { sfx.play("page"); setMoreOpen((v) => !v); }}>
                <span className="a2-grow"><b>More from this rush</b>
                  <small>{[bars ? (edge > 0 ? `${edge}% over the Market` : edge < 0 ? `${-edge}% under the Market` : "even with the Market") : null, street ? `${moved} ${moved === 1 ? "face" : "faces"} will remember it` : null].filter(Boolean).join(" · ")}</small>
                </span>
                <Icon.down />
              </button>
              {moreOpen && (
                <div className="a2-reveal__morebody">
                  {m && !lead && (
            <div className={cx("a2-reveal__market", "is-on", (m.edge_pct ?? 0) > 0 ? "is-up" : (m.edge_pct ?? 0) < 0 ? "is-down" : "")}>
              <Bars counter={m.took} market={m.would_pay} counterLabel="Over your counter" marketLabel={`The Market's buyers, all ${fmt(m.units)} at once`} />
              <p>
                {/* say what is measured: the bid book walked down, one lot after another, not the board's single "Market pays" */}
                Selling those {fmt(m.units)} to the Market's waiting buyers at once would have fetched <b>{fmt(m.would_pay)}</b>: the first at its best bid, the rest lower down.{" "}
                {(m.edge_pct ?? 0) > 0 ? <>The shop earned you <b>{fmt(m.took - m.would_pay)} more</b> than that: <b>{m.edge_pct}%</b> for selling face to face.</>
                  : (m.edge_pct ?? 0) < 0 ? <>That is <b>{fmt(m.would_pay - m.took)} more</b> than your counter took. A dearer tag, or an ask when a purse looks full, turns that round.</>
                    : <>It came out even with the Market this time. The counter earns its keep when the tag sits above what the Market pays.</>}
              </p>
            </div>
          )}
                  {street && <div className="a2-reveal__street is-on"><Street people={data.regulars!} /></div>}
                </div>
              )}
            </section>
          );
        })()}

        {onPractice && goods.length > 0 && (practice || (seasoned && again !== "free" && !restock)) && (
          <PracticeDoor key={practice ? "again" : "first"} reveal={real ?? data} tags={practice?.tags ?? tags ?? {}} going={going ?? {}} again={!!practice}
                        onGo={onPractice} className={cx("a2-reveal__door", stage >= 3 && "is-on")} />
        )}

        {(again || restock) && (!one || encore.length > 0) && (
          <div className={cx("a2-reveal__again", stage >= 3 && "is-on", encore.length > 0 && "a2-reveal__again--plan")}>
            <img src="/assets/ui/bell.png" alt="" draggable={false} />
            <p>
              {restock && refill && encore.length > 0 ? <><b>{data.grand_opening ? "Your second rush is on the house today" : "One more rush is yours today"}</b>, and there is more in your pack. Pick the tag, then ring it.</>
                : restock ? <><b>{(r!.free_left ?? 0) > 0 ? "One more rush is yours today" : "A bell token would open you again"}</b>, and the shelves are bare. Restock and ring it.</>
                : again === "token" ? <><b>Today's free {r!.limit > 1 ? "rushes are" : "rush is"} spent.</b> A bell token opens the doors again: you hold {r!.tokens?.held ?? 1}.</>
                  : data.grand_opening ? <><b>That was the tutored one.</b> Your second rush is on the house today, and this time the reading is all yours.</>
                    : <><b>One more rush is yours today.</b> Fresh faces are already on the street.</>}
            </p>
            {encore.length > 0 && (
              <div className="a2-encore" aria-label="The shelf for the next bell">
                {encore.map((x) => {
                  const pl = planOf(x);
                  const set = (v: Partial<{ all: boolean; sweet: boolean }>) => { sfx.play("tick"); haptic("tick"); setPrep((p) => ({ ...p, [x.g]: { all: pl.all, sweet: pl.sweet, ...v } })); };
                  return (
                    <div className="a2-encore__row" key={x.g}>
                      <div className="a2-encore__what">
                        <GoodIcon good={x.g} size={34} />
                        <span className="a2-grow">
                          <b key={`${pl.qty}@${pl.price}`}>Next bell: {count(x.g, pl.qty)} at <em className="a2-num">{fmt(pl.price)}</em></b>
                          <small>{x.out > 0 ? `${x.out} left on the shelf${x.held > 0 ? `, ${x.held} more in your pack` : ""}.` : `The shelf is bare, with ${x.held} in your pack.`}</small>
                          {x.sweet > 0 && x.basis && <small className="a2-encore__why">Pip: {x.basis}</small>}
                        </span>
                      </div>
                      <div className="a2-encore__chips">
                        {x.held > 0 && (x.out > 0 || x.fetch < x.held) && (
                          <button type="button" className={cx("a2-encore__chip", pl.all && "is-on")} aria-pressed={pl.all} onClick={() => set({ all: !pl.all })}>
                            <i aria-hidden>{pl.all && <Icon.check />}</i>{x.out > 0 ? `Fetch the ${x.held} from the back` : `Put all ${x.held} out`}
                          </button>
                        )}
                        {x.sweet > 0 && (<>
                          <button type="button" className={cx("a2-encore__chip", !pl.sweet && "is-on")} aria-pressed={!pl.sweet} onClick={() => set({ sweet: false })}><Coin size={15} />Keep {fmt(x.tag)}</button>
                          <button type="button" className={cx("a2-encore__chip a2-encore__chip--sweet", pl.sweet && "is-on")} aria-pressed={pl.sweet} onClick={() => set({ sweet: true })}><Coin size={15} />Try Pip's tag, {fmt(x.sweet)}</button>
                        </>)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
        <div className={cx("a2-reveal__foot", stage >= 3 && "is-on", (again || restock) && "has-again")}>
          {practice ? (
            <Btn variant="gold" block onClick={onHome}>Back to the real till</Btn>
          ) : again || restock ? (
            <>
              <Btn variant="paper" onClick={refill && encore.length > 0 ? onStock as () => void : onHome}>{refill && encore.length > 0 ? "Stock sheet" : pending && stage >= 3 ? "Answer later" : one ? "Later" : "Back to the shop"}</Btn>
              {restock && refill && encore.length > 0 ? <Btn variant="gold" block shine={!pending} busy={next?.busy || prepping} sound={false} onClick={ringAgain} icon={<img src="/assets/ui/bell.png" alt="" style={{ width: 30, height: 30 }} />}>Fill the shelf and ring it</Btn>
                : restock ? <Btn variant="gold" block shine={!pending} onClick={onStock as () => void}>Restock the shelves</Btn>
                : <Btn variant="gold" block shine={!pending} busy={next?.busy || prepping} sound={false} onClick={ringAgain}
                       icon={again === "token" ? <BellRow held={1} cap={1} size={28} spend /> : <img src="/assets/ui/bell.png" alt="" style={{ width: 30, height: 30 }} />}>
                  {again === "token" ? "Ring a bell token" : one ? "Ring it again, on the house" : "Ring it again"}
                </Btn>}
            </>
          ) : (
            <>
              <Btn variant="paper" onClick={onDress} icon={<img src="/assets/shopkit/sign_gilt.webp" alt="" style={{ width: 26, height: 26, objectFit: "contain" }} />}>Dress up</Btn>
              <Btn variant={pending ? "paper" : "gold"} block shine={!pending} onClick={onHome}>{pending && stage >= 3 ? "Answer later" : "Back to the shop"}</Btn>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** A one-line recap for the home screen. */
export function recapLine(last: { revenue: number; units: number; walked: number; stars: number }): string {
  return `${fmt(last.revenue)} from ${last.units} sold${last.walked ? `, ${last.walked} walked` : ""}${last.stars ? `, ${last.stars} star${last.stars === 1 ? "" : "s"}` : ""}`;
}
