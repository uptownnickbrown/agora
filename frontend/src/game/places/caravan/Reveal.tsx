/* When the table clears: the visitor's limit comes out from under its seal,
   and the room between the Market and that limit is drawn as one bar, split
   at the price you shook on: yours, and what was left on the table. Under it
   the haggle is read back with every tell decoded (how far past their limit
   each ask really was), which is how a player learns to read the next one.
   Then the book of travellers: your best share with each of the five. */
import React, { useEffect, useMemo, useState } from "react";
import { Art, Btn, Coin, Sheet, cx } from "../../../ui";
import { reducedMotion, RollNumber, sfx } from "../../../juice";
import { useGame } from "../../store";
import { ErrandCollect } from "../guild/Collect";
import { Book, record } from "./book";
import { MOOD_WORD, PERSONA_NAME, PERSONA_ORDER, sheetOf, starsFor, verdictLine } from "./personas";
import type { Mood, Parley, PersonaId, RevealData, TalkRow } from "./types";
import { marketSays, theOtherWay } from "./words";
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

const n = (x: number) => x.toLocaleString();

export function Reveal({ v, live, busy, onNext, liveGoing }: { v: Parley; live: boolean; busy: boolean; onNext: () => void;
  /** the Market's number on the board right now; when it has moved since the traveller pitched up, the reveal says which is which */
  liveGoing?: number | null }) {
  const r = v.reveal!;
  const wid = useGame((s) => s.wid);
  const who = useGame((s) => s.state?.player.merchant ?? "you");
  const still = reducedMotion();
  const name = v.persona.name;
  const buying = v.side === "npc_buys";
  const deal = r.outcome === "deal" && r.price != null;
  const stars = deal ? starsFor(r.verdict) : 0;
  // Written once per haggle; reading it again (a reload, a re-render) changes nothing.
  const [rec] = useState(() => record(wid, who, v));
  const share = r.surplus.sharePct;
  const [unsealed, setUnsealed] = useState(!live || still);
  const [lit, setLit] = useState(live && !still ? 0 : stars);

  useEffect(() => {
    if (!live || still) return;
    const timers: number[] = [];
    timers.push(window.setTimeout(() => { setUnsealed(true); sfx.play("stamp"); }, 900));
    for (let i = 1; i <= stars; i++) timers.push(window.setTimeout(() => { setLit(i); sfx.play("star"); }, 1250 + i * 260));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const best = rec.before;
  // The deal is measured against the Market as it stood when the traveller pitched up; if the board has moved since, say so.
  const stale = liveGoing != null && liveGoing !== r.going;
  const thenSays = buying ? `the Market paid ${n(r.going)} when ${name} pitched up` : `stalls sold at ${n(r.going)} when ${name} pitched up`;
  // A walk-away (or the last visitor) is not the end of the camp: the trade route is still on the page in week one.
  const route = useGame((s) => s.state?.world.week === 1 || s.state?.world.state === "onboarding");   // the same rule that shows the route (index.tsx)
  const toRoute = () => { sfx.play("tap"); document.querySelector(".a2-cv-route")?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" }); };
  const bestLine = !deal || share == null || share < 0 ? null
    : rec.fresh && (best == null) ? `You kept ${share}% of the room. That is the mark to beat the next time ${name} comes by.`
    : rec.fresh && share > (best ?? -999) ? `You kept ${share}% of the room. Your best yet with ${name}, up from ${best}%.`
    : `You kept ${share}% of the room. Your best with ${name} is ${Math.max(best ?? share, share)}%.`;

  return (
    <div className="a2-cvp-reveal">
      <div className="a2-cvp-reveal__head">
        {deal ? (
          <>
            <div className="a2-cvp-stars" role="img" aria-label={`${stars} of 3 stars`}>
              {[1, 2, 3].map((i) => <img key={i} src="/assets/fx/star.webp" alt="" className={i <= lit ? "is-lit" : ""} />)}
            </div>
            <b>{buying ? "Sold" : "Bought"} {v.qty} {v.goodName.toLowerCase()} for <span className="a2-cvp-reveal__sum"><Coin size={22} /><RollNumber value={Math.abs(r.total ?? r.price! * v.qty)} from={live ? 0 : undefined} duration={900} /></span></b>
            <small>{r.price} each, and {stale ? `${thenSays} (${n(liveGoing!)} now)` : marketSays(buying, r.going)}.</small>
          </>
        ) : (
          <>
            <b>{r.outcome === "they_walked" ? `${name} walked away.` : `You waved ${name} off.`}</b>
            <small>No deal today, so nothing changed hands.</small>
          </>
        )}
      </div>

      <SurplusBar r={r} v={v} unsealed={unsealed} then={stale} />

      {deal ? <p className="a2-cvp-verdict">{share != null && share >= 100 && r.verdict === "silver_tongue" ? `Silver tongue. ${name} gave up every copper of the room there was.` : verdictLine(r.verdict, v.side, name)}</p> : <p className="a2-cvp-verdict">{walkLine(r, v)}</p>}
      {deal && r.roomLeft != null && r.roomLeft > 0 && <p className="a2-cvp-roomleft">{name} had more to give: <b>{r.roomLeft} more a unit</b>, {(r.roomLeft * v.qty).toLocaleString()} on the lot. The first number a traveller takes is rarely the last.</p>}
      {bestLine && <p className="a2-cvp-best"><img src="/assets/fx/star.webp" alt="" />{bestLine}</p>}

      <ErrandCollect />

      <ReadBack v={v} r={r} />

      {v.visitors.more && <p className="a2-cvp-tomorrow is-more">Somebody else is waiting at the gate.</p>}
      {v.visitors.more ? (
        <Btn variant="gold" size="lg" block shine busy={busy} onClick={onNext}>Meet the next traveller</Btn>
      ) : (
        <>
          <p className="a2-cvp-tomorrow">A new traveller pitches up at dawn.</p>
          {route && <Btn variant="gold" size="lg" block onClick={toRoute}>Still here: ride the trade route</Btn>}
        </>
      )}

      <BookRow book={rec.book} now={v.portrait as PersonaId} />
    </div>
  );
}

function walkLine(r: RevealData, v: Parley): string {
  const buying = v.side === "npc_buys";
  const name = v.persona.name;
  const room = r.surplus.lost || r.surplus.total;
  const head = `There was ${n(room)} of room between ${buying ? "what the Market pays" : "what stalls sell at"} and ${name}'s limit, and nobody got any of it.`;
  if (!r.declined) return head;
  const d = r.declined.vsMarket;
  if (d > 0) return `${head} The last offer on the table, ${r.declined.price} each, was already ${n(d)} better than ${theOtherWay(buying)} for the lot.`;
  if (d < 0) return `${head} The last offer on the table, ${r.declined.price} each, was ${n(-d)} worse than ${theOtherWay(buying)} for the lot, so ${theOtherWay(buying)} still beats it.`;
  return `${head} The last offer on the table, ${r.declined.price} each, only matched ${theOtherWay(buying)}.`;
}

/* ───────── the bar ───────── */
function SurplusBar({ r, v, unsealed, then }: { r: RevealData; v: Parley; unsealed: boolean; then?: boolean }) {
  const buying = v.side === "npc_buys";
  const deal = r.outcome === "deal" && r.price != null;
  const room = Math.abs(r.reservation - r.going);
  if (room <= 0) return null;
  type Seg = { kind: "yours" | "left" | "gone" | "under"; size: number; value: number; label: string };
  let segs: Seg[];
  let dealAt: number | null = null;       // where the deal flag stands, as a share of the bar from the left
  const under = deal && r.surplus.belowMarket;
  if (!deal) {
    segs = [{ kind: "gone", size: 1, value: r.surplus.lost || r.surplus.total, label: `Left with ${v.persona.name}` }];
  } else if (under) {
    const gap = Math.abs(r.price! - r.going);
    const a: Seg = { kind: "under", size: gap, value: gap * r.qty, label: buying ? "Under the Market" : "Over the Market" };
    const b: Seg = { kind: "left", size: room, value: room * r.qty, label: "Left on the table" };
    segs = buying ? [a, b] : [b, a];
  } else {
    const mine: Seg = { kind: "yours", size: Math.abs(r.price! - r.going), value: r.surplus.yours, label: "Yours" };
    const left: Seg = { kind: "left", size: Math.abs(r.reservation - r.price!), value: r.surplus.theirs, label: "Left on the table" };
    segs = (buying ? [mine, left] : [left, mine]).filter((s) => s.size > 0);
  }
  // Widths: true proportions, but no slice so thin its number cannot be read.
  const total = segs.reduce((s, x) => s + x.size, 0) || 1;
  let widths = segs.map((s) => s.size / total);
  if (segs.length === 2) { const a = Math.max(0.3, Math.min(0.7, widths[0])); widths = [a, 1 - a]; }
  if (deal && segs.length === 2) dealAt = under ? (buying ? 0 : 1) : widths[0];
  if (deal && segs.length === 1) dealAt = (segs[0].kind === "yours") === buying ? 1 : 0;
  const marketAt = !under ? (buying ? 0 : 1) : widths[0];
  const limitAt = buying ? 1 : 0;
  const end = (at: number) => (at <= 0.02 ? "is-start" : at >= 0.98 ? "is-end" : "is-mid");
  const pos = (at: number): React.CSSProperties => ({ left: `${at * 100}%` });
  const aria = deal
    ? `${cap(marketSays(buying, r.going))}, your deal ${r.price}, their limit ${r.reservation}. Yours ${r.surplus.yours}, left on the table ${r.surplus.theirs}.`
    : `${cap(marketSays(buying, r.going))}, their limit ${r.reservation}. ${r.surplus.lost || r.surplus.total} walked away.`;

  return (
    <div className={cx("a2-cvp-bar", !deal && "is-nodeal")} role="img" aria-label={aria}>
      <div className="a2-cvp-bar__top">
        {deal && dealAt != null && <span className={cx("a2-cvp-bar__flag is-deal", end(dealAt))} style={pos(dealAt)}><b>Your deal {r.price}</b></span>}
      </div>
      <div className="a2-cvp-bar__track">
        {segs.map((s, i) => (
          <i key={s.kind} className={`is-${s.kind}`} style={{ width: `${widths[i] * 100}%`, animationDelay: `${0.15 + i * 0.25}s` }}>
            <b>{s.kind === "yours" ? "+" : ""}{n(s.value)}</b><em>{s.label}</em>
          </i>
        ))}
      </div>
      <div className="a2-cvp-bar__ends">
        <span className={cx("a2-cvp-bar__mark is-market", end(marketAt))} style={pos(marketAt)}><em>{then ? (buying ? "Market paid then" : "Stalls sold at, then") : buying ? "Market pays" : "Stalls sell at"}</em><b>{r.going}</b></span>
        <span className={cx("a2-cvp-bar__mark is-limit", end(limitAt), unsealed && "is-open")} style={pos(limitAt)}>
          <em>{v.persona.name.split(" ").slice(-1)[0]}'s limit</em>
          <b className="a2-cvp-seal"><span className="a2-cvp-seal__wax" aria-hidden="true">?</span><span className="a2-cvp-seal__num">{r.reservation}</span></b>
        </span>
      </div>
    </div>
  );
}

/* ───────── the haggle, read back ───────── */
const DECODE: Record<string, (past: number, who: string) => string> = {
  tempted: (past) => (past < 0 ? `${-past} inside the limit` : "right on the limit"),
  conceding: (past) => `only ${past} past the limit`,
  firm: (past) => `${past} past the limit`,
  insulted: (past) => `${past} past the limit`,
};

function ReadBack({ v, r }: { v: Parley; r: RevealData }) {
  const rows = v.talk.filter((t) => t.ask != null || t.action != null);
  const sheet = sheetOf(v.portrait);
  const buying = v.side === "npc_buys";
  const name = v.persona.name;
  const first = v.talk[0];
  // what the standing offer was before each row, to say how far they moved
  const before = useMemo(() => {
    const out: (number | null)[] = []; let cur: number | null = first?.offer ?? v.opening;
    for (const t of v.talk) { out.push(cur); if (t.offer != null) cur = t.offer; }
    return out;
  }, [v.talk]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows.length) return null;
  const lineFor = (t: TalkRow, i: number) => {
    const prev = before[v.talk.indexOf(t)];
    if (t.action === "accept") return `You shook on ${t.offer}.`;
    if (t.action === "walk") return "You walked away.";
    if (t.mood === "delighted") return t.offer === t.ask ? `${name} came all the way to ${t.ask}. Deal.` : `${name} had already offered ${t.offer}. Deal.`;
    if (t.mood === "walking") return `${sheet.toyGone} ${name} left.`;
    const moved = t.moved ?? (prev != null && t.offer != null ? Math.abs(t.offer - prev) : 0);
    if (moved <= 0) return `${name} did not move from ${t.offer}.`;
    return `${name} came ${buying ? "up" : "down"} ${moved} to ${t.offer}.`;
  };
  return (
    <div className="a2-cvp-back">
      <h4>How it went</h4>
      <p className="a2-cvp-back__open">{name} opened at {first?.offer ?? v.opening}. The limit was {r.reservation} all along.</p>
      <ol>
        {rows.map((t, i) => {
          const past = t.ask == null ? null : buying ? t.ask - r.reservation : r.reservation - t.ask;
          const felt: Mood = t.mood;
          const how = felt === "delighted" || felt === "walking" ? (past != null && past <= 0 ? "tempted" : past != null && past > 0 ? "firm" : "") : felt;
          const decode = t.ask != null && DECODE[how] && past != null ? DECODE[how](past, name) : null;
          return (
            <li key={i} className={`is-${felt}`}>
              <span className="a2-cvp-back__n">{t.action ? "" : i + 1}</span>
              <div>
                {t.ask != null && <b>You {buying ? "asked" : "offered"} {t.ask}{decode && <small> ({decode})</small>}</b>}
                <span>{lineFor(t, i)}</span>
              </div>
              {t.ask != null && felt !== "delighted" && <em className={`a2-cvp-moodchip is-${felt}`}>{MOOD_WORD[felt]}</em>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* ───────── the book of travellers ───────── */
function BookRow({ book, now }: { book: Book; now: PersonaId }) {
  const [open, setOpen] = useState<PersonaId | null>(null);
  const page = open ? book[open] : null;
  const met = PERSONA_ORDER.filter((id) => book[id]).length;
  return (
    <div className="a2-cvp-book">
      <h4>Your book of travellers <small>{met} of 5 met</small></h4>
      <div className="a2-cvp-book__row">
        {PERSONA_ORDER.map((id) => {
          const p = book[id];
          return (
            <button key={id} type="button" className={cx("a2-cvp-face", !p && "is-unmet", id === now && "is-now")} disabled={!p}
                    onClick={() => { sfx.play("tap"); setOpen(id); }} aria-label={p ? `${PERSONA_NAME[id]}: ${p.best != null ? `best share ${p.best}%` : "no deal yet"}` : "A traveller you have not met"}>
              <span className="a2-cvp-face__img"><Art src={`/assets/folk/${id}.webp`} alt="" /></span>
              <b>{p ? (p.best != null ? `${p.best}%` : "no deal") : "?"}</b>
            </button>
          );
        })}
      </div>
      <Sheet open={!!open && !!page} onClose={() => setOpen(null)} title={open ? (page?.name ?? PERSONA_NAME[open]) : ""}
             icon={open ? <span className="a2-cvp-face__img is-lg"><Art src={`/assets/folk/${open}.webp`} alt="" /></span> : undefined}>
        {page && open && (
          <div className="a2-cvp-page">
            {page.blurb && <p className="a2-body">{page.blurb}</p>}
            <dl>
              <div><dt>Met</dt><dd>{page.met} {page.met === 1 ? "time" : "times"}</dd></div>
              <div><dt>Deals struck</dt><dd>{page.deals}</dd></div>
              <div><dt>Best share kept</dt><dd>{page.best != null ? `${page.best}%` : "none yet"}</dd></div>
            </dl>
            <p className="a2-small">Keep 70% or more of the room and you have earned the Silver Tongue with {page.name ?? PERSONA_NAME[open]}. Watch {sheetOf(open).toyName.replace(/^.*?'s |^The /, "the ")}: when it runs out, so does the haggle.</p>
          </div>
        )}
      </Sheet>
    </div>
  );
}
