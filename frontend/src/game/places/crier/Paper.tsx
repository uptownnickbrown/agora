/* One edition, laid out as a front page: masthead, dateline, the lead with its
   painting, the day's stories in a column, the price table, the merchants'
   table, the harbour, and tomorrow's notice. The Opening Day Extra adds the
   roll of shops that arrived. Pure: it renders an Edition and reports presses;
   Crier.tsx owns the data. */
import React from "react";
import { motion } from "motion/react";
import { reducedMotion } from "../../../juice";
import { Art, Btn, cx, GoodIcon, Icon, Meter, Portrait } from "../../../ui";
import { portraitUrl } from "../../model";
import { InkMark, Stamps } from "./Stamps";
import { ordinal, standingOf, type Contents } from "./front";
import type { Arrival, Edition, House, HouseRow, Item, ItemKind, MerchantRow, NearMiss, PriceRow, PrizeNotice, StampId, StopPress as StopPressT, Tally, TavernCount, WarsDay } from "./types";
import { artUrl, bandName, countWord, fmt, harbourDrift, KICKER, KIND_GO, KIND_ICON, KIND_SCENE, leadArt } from "./words";

type Press = (item: string, stamp: StampId, at: Element) => void;

/** A house's painted crest, small enough to sit beside a name. */
function Crest({ house, size = 18 }: { house: Pick<House, "key" | "name"> | null; size?: number }) {
  if (!house?.key) return null;
  return <Art className="a2-cr-crest" src={`/assets/rank/house_${house.key}.webp`} alt="" title={house.name} style={{ width: size, height: size }} />;
}

/* ───────── masthead and dateline ───────── */

export function Masthead({ e }: { e: Edition }) {
  return (
    <header className="a2-cr-mast">
      <img className="a2-cr-mast__orn" src="/assets/crier/masthead.png" alt="" draggable={false} />
      <h2 className="a2-cr-mast__title">{e.masthead.title}</h2>
      {e.special && <span className="a2-cr-mast__extra" aria-hidden>Extra!</span>}
      {e.masthead.motto && <p className="a2-cr-mast__motto">{e.masthead.motto}</p>}
    </header>
  );
}

export function Dateline({ e, onFlip, today }: { e: Edition; onFlip: (day: number, dir: 1 | -1) => void; today?: number | null }) {
  const { prev, next } = e.nav;
  if (e.special) {
    return (
      <div className="a2-cr-date is-solo">
        <div className="a2-cr-date__mid">
          <b>{e.dateline}</b>
          {e.masthead.price_line && <small>{e.masthead.price_line}</small>}
        </div>
      </div>
    );
  }
  // one day number per edition: the arrows say which way, never another day's number beside this one
  const fresh = today != null && e.day === today - 1;
  return (
    <nav className="a2-cr-date" aria-label="Editions">
      <button type="button" className="a2-cr-flip" disabled={prev == null} onClick={() => prev != null && onFlip(prev, 1)} aria-label={prev != null ? `Earlier edition, day ${prev}` : "No earlier edition"}>
        <Icon.chevron className="a2-cr-flip__ic is-left" /><span>Earlier</span>
      </button>
      <div className="a2-cr-date__mid">
        <b>{e.dateline.split(/(?<=,)\s+/).map((part, i) => <span key={i}>{i ? " " : ""}{part}</span>)}</b>
        {fresh ? <small className="is-fresh">Last night's paper</small> : e.masthead.price_line && <small>{e.masthead.price_line}</small>}
      </div>
      <button type="button" className="a2-cr-flip is-next" disabled={next == null} onClick={() => next != null && onFlip(next, -1)} aria-label={next != null ? `Later edition, day ${next}` : "This is the latest edition"}>
        <span>{next != null ? "Later" : "Latest"}</span><Icon.chevron className="a2-cr-flip__ic" />
      </button>
    </nav>
  );
}

/* ───────── the lead ───────── */

function words(text: string) {
  return text.split(/(\s+)/);
}

/** Headline words rise into place one after another, like type being set. */
function SetType({ text, className }: { text: string; className?: string }) {
  const still = reducedMotion();
  let n = 0;
  return (
    <h3 className={className} aria-label={text}>
      {words(text).map((w, i) => (/^\s+$/.test(w) ? w : (
        <motion.span key={i} aria-hidden className="a2-cr-word" initial={still ? false : { y: "0.5em", opacity: 0 }} animate={{ y: 0, opacity: 1 }}
                     transition={{ delay: 0.12 + n++ * 0.045, duration: 0.42, ease: [0.22, 1, 0.36, 1] }}>{w}</motion.span>
      )))}
    </h3>
  );
}

export function Lead({ e, tally, onPress, busy, fresh }: { e: Edition; tally?: Tally; onPress: Press; busy: boolean; fresh: boolean }) {
  const l = e.lead;
  const row = l.kind === "mover" && l.good ? e.prices.find((p) => p.good === l.good) : null;
  return (
    <article className={cx("a2-cr-lead", e.nearMiss && "is-miss")} data-kind={l.kind}>
      <figure className="a2-cr-lead__art">
        <Art src={leadArt(l.kind, l.art)} alt="" />
        {row && (
          <span className="a2-cr-lead__chip" data-dir={row.dir}>
            <GoodIcon good={row.good} size={30} />
            <span><b>{row.name}</b><em className="a2-num">{fmt(row.close)}</em></span>
            {row.delta !== 0 && <i className="a2-num">{row.delta > 0 ? "+" : ""}{fmt(row.delta)}</i>}
          </span>
        )}
      </figure>
      <div className="a2-cr-lead__text">
        <SetType key={`${e.day}:${l.headline}`} text={l.headline} className="a2-cr-lead__h" />
        {l.lede && <p className={cx("a2-cr-lead__lede", fresh && "is-fresh")} key={l.lede}>{l.lede}</p>}
        {e.nearMiss && <MissGauge m={e.nearMiss} />}
        <Stamps item="lead" tally={tally} kinds={e.stamps.kinds} onStamp={onPress} labels busy={busy} />
        <InkMark stamp={tally?.mine ?? null} />
        {l.body.length > 0 && (
          <div className="a2-cr-lead__body">
            {l.body.map((p, i) => <p key={i}>{p}</p>)}
          </div>
        )}
      </div>
    </article>
  );
}

/** Gold almost to the end, and the gap that is left inked in red stripes, never too thin to see. */
function GapBar({ share, delay = 0 }: { share: number; delay?: number }) {
  return (
    <div className="a2-cr-miss__track" aria-hidden>
      <motion.i className="a2-cr-miss__fill" style={{ width: `${Math.min(1, share) * 100}%` }} initial={reducedMotion() ? false : { scaleX: 0 }} animate={{ scaleX: 1 }}
                transition={{ delay, duration: 1.4, ease: [0.16, 1, 0.3, 1] }} />
      <span className="a2-cr-miss__gap" />
    </div>
  );
}

/** The fund, nearly full: the gold runs almost to the end and the gap is inked in red, with how much it was. */
function MissGauge({ m }: { m: NearMiss }) {
  const share = Math.min(1, m.raised / Math.max(1, m.target));
  const still = reducedMotion();
  return (
    <figure className="a2-cr-miss" aria-label={`${fmt(m.raised)} of ${fmt(m.target)} coppers. ${fmt(m.remaining)} short.`}>
      <GapBar share={share} delay={0.5} />
      <figcaption>
        <span className="a2-num">{fmt(m.raised)}</span>
        <b><motion.span initial={still ? false : { opacity: 0, scale: 1.6, rotate: -8 }} animate={{ opacity: 1, scale: 1, rotate: -3 }}
                        transition={{ delay: 1.9, duration: 0.35, ease: [0.22, 1.4, 0.36, 1] }}>{fmt(m.remaining)} short</motion.span></b>
        <span className="a2-num">{fmt(m.target)}</span>
      </figcaption>
    </figure>
  );
}

/* ───────── stop press and the Wars ───────── */

/** The fund closes tonight and is not full: red ink above the fold, with the way to finish it. */
export function StopPress({ s, onGo }: { s: StopPressT; onGo: () => void }) {
  const when = s.daysLeft <= 0 ? "closes tonight" : "closes tomorrow night";
  const share = Math.min(1, s.raised / Math.max(1, s.target));
  const small = s.remaining <= 99;
  return (
    <aside className="a2-cr-stop" role="status" aria-label={`Stop press. ${s.name} fund: ${fmt(s.remaining)} coppers to go, ${when}.`}>
      <span className="a2-cr-stop__flag" aria-hidden>Stop press</span>
      <div className="a2-cr-stop__row">
        <Art className="a2-cr-stop__art" src="/assets/ui/lighthouse_building.png" alt="" />
        <div className="a2-cr-stop__txt">
          <b>{small ? `${countWord(s.remaining).replace(/^./, (c) => c.toUpperCase())} coppers to go` : `${fmt(s.remaining)} coppers to go`}</b>
          <p>The lighthouse fund {when}. {fmt(s.raised)} of {fmt(s.target)} is in. Fall short and every copper goes home, and the point stays dark.</p>
          <GapBar share={share} delay={0.3} />
        </div>
      </div>
      <Btn variant="gold" block className="a2-cr-stop__go" onClick={onGo}>
        {s.canGive ? "Finish it" : "See the fund"}<Icon.chevron size={16} />
      </Btn>
      {!s.canGive && s.given > 0 && <small className="a2-cr-stop__note">You have put in {fmt(s.given)}. A word to a neighbour might do the rest.</small>}
    </aside>
  );
}

/** "What this means for you" under Wars news: said for where the Wars stand now, never "every trade counts". */
export function WarsMeans({ text, onGo, go = "See the race" }: { text: string; onGo?: () => void; go?: string }) {
  return (
    <aside className="a2-cr-means" aria-label="What this means for you">
      <img src="/assets/pip/pip_talking.png" alt="" />
      <div>
        <b>What this means for you</b>
        <p>{text}</p>
        {onGo && <button type="button" className="a2-cr-means__go" onClick={onGo}>{go}<Icon.chevron size={14} /></button>}
      </div>
    </aside>
  );
}

/* ───────── the day's stories ───────── */

function Face({ it }: { it: Item }) {
  if (it.who) return <Portrait name={it.who.name} src={portraitUrl(it.who.portrait)} size={46} />;
  if (it.good && it.kind !== "fishery") return <span className="a2-cr-item__good"><GoodIcon good={it.good} size={40} /></span>;
  if (it.kind === "ring") return <Portrait name="Madam Gavel" src={portraitUrl("folk/auctioneer")} size={46} />;
  const icon = KIND_ICON[it.kind];
  return icon ? <span className="a2-cr-item__good"><Art src={icon} alt="" /></span> : <span className="a2-cr-item__good" />;
}

/** The stories that are about the town's big occasions wear a painting of their own. */
const SCENIC: ItemKind[] = ["wars", "project", "window", "ring", "prize", "order"];

export function Story({ e, it, tally, onPress, busy, onGo, yours }: { e: Edition; it: Item; tally?: Tally; onPress: Press; busy: boolean; onGo?: (place: string) => void; yours?: boolean }) {
  const art = artUrl(it.art);
  // a painting the lead already wears is not hung twice on the same page
  const scenic = SCENIC.includes(it.kind) && !(it.kind === "wars" && artUrl(e.lead.art) === KIND_SCENE.wars?.src) ? KIND_SCENE[it.kind] : undefined;
  const cta = it.cta ?? KIND_GO[it.kind];
  return (
    <article className={cx("a2-cr-item", (yours || (it.who?.player_id && e.arrivals?.[0]?.you && e.arrivals[0].player_id === it.who.player_id)) && "is-yours")} data-kind={it.kind}>
      <div className="a2-cr-item__top">
        <Face it={it} />
        <div className="a2-cr-item__txt">
          <span className="a2-cr-kick">{yours && <em className="a2-cr-kick__you">That's you</em>}{KICKER[it.kind]}{it.kind === "wars" && <Crest house={it.who?.house ?? null} size={16} />}</span>
          <h4>{it.headline}</h4>
        </div>
      </div>
      {scenic && (
        <figure className="a2-cr-item__frame">
          <Art className="a2-cr-item__scene" src={art && it.kind !== "window" ? art : scenic.src} alt="" style={{ objectPosition: scenic.at }} />
          {it.kind === "window" && <Art className="a2-cr-item__orn" src="/assets/shopkit/window_box.webp" alt="" />}
        </figure>
      )}
      {art && it.kind === "fishery" && <Art className="a2-cr-item__scene" src={art} alt="" />}
      <p>{it.text}</p>
      <div className="a2-cr-foot">
        <Stamps item={it.id} tally={tally} kinds={e.stamps.kinds} onStamp={onPress} busy={busy} />
        <InkMark stamp={tally?.mine ?? null} />
      </div>
      {cta && onGo && <Btn size="sm" variant="paper" className="a2-cr-item__cta" onClick={() => onGo(cta.go)}>{cta.label}<Icon.chevron size={14} /></Btn>}
    </article>
  );
}

/* ───────── the price table ───────── */

function Spark({ trail, dir }: { trail: number[]; dir: PriceRow["dir"] }) {
  if (trail.length < 2) return <span className="a2-cr-spark" />;
  const lo = Math.min(...trail), hi = Math.max(...trail), span = Math.max(1, hi - lo);
  const pts = trail.map((v, i) => `${(i / (trail.length - 1)) * 56},${16 - ((v - lo) / span) * 14 - 1}`).join(" ");
  const [lx, ly] = pts.split(" ").pop()!.split(",");
  return (
    <svg className="a2-cr-spark" data-dir={dir} width="56" height="18" viewBox="0 0 56 18" aria-hidden>
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r="2.2" fill="currentColor" />
    </svg>
  );
}

export function PriceTable({ rows, lead, live }: { rows: PriceRow[]; lead: string | null; live?: boolean }) {
  if (!rows.length) return null;
  // stage 5: the day's price (the one forecasts are judged on) is the price of record when the server sends it
  const dayPrice = !live && rows.some((p) => p.day_price != null);
  return (
    <section className="a2-cr-box a2-cr-prices" aria-label="The price table" id="a2-cr-prices">
      <h4 className="a2-cr-box__h">The Price Table<small>{live ? "coppers, right now" : dayPrice ? "coppers, the day's price" : "coppers, at the close"}</small></h4>
      <ul>
        {rows.map((p) => (
          <li key={p.good} className={cx(p.good === lead && "is-lead")} data-dir={p.dir}>
            <GoodIcon good={p.good} size={26} />
            <span className="a2-cr-prices__name">{p.name}</span>
            <Spark trail={p.trail} dir={p.dir} />
            <b className="a2-cr-prices__close a2-num">{fmt(dayPrice ? p.day_price ?? p.close : p.close)}</b>
            <span className="a2-cr-prices__d a2-num" aria-label={p.delta === 0 ? "unchanged" : `${p.delta > 0 ? "up" : "down"} ${Math.abs(p.delta)}`}>
              {p.delta === 0 ? "" : <>{p.delta > 0 ? <Icon.up size={11} /> : <Icon.down size={11} />}{fmt(Math.abs(p.delta))}</>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ───────── the merchants' table ───────── */

function Move({ n }: { n: number }) {
  if (!n) return <span className="a2-cr-move" aria-hidden />;
  return <span className={cx("a2-cr-move", n > 0 ? "is-up" : "is-down")} aria-label={n > 0 ? `up ${n}` : `down ${-n}`}>{n > 0 ? <Icon.up size={10} /> : <Icon.down size={10} />}{Math.abs(n)}</span>;
}

function MerchantLine({ m }: { m: MerchantRow }) {
  return (
    <li className={cx("a2-cr-who", m.you && "is-you")}>
      <b className="a2-cr-who__pos a2-num">{m.pos}</b>
      <Portrait name={m.name} src={portraitUrl(m.portrait)} size={36} />
      <span className="a2-cr-who__name"><b>{m.you ? "You" : m.name}<Crest house={m.house} size={16} /></b><small>{m.shop}</small></span>
      <Move n={m.move} />
      <span className="a2-cr-who__w a2-num">{fmt(m.net_worth)}</span>
    </li>
  );
}

export function Standings({ e }: { e: Edition }) {
  const s = e.standings;
  if (!s.merchants.length && !s.houses.length) return null;
  const top = Math.max(1, ...s.houses.map((h) => h.net_worth));
  return (
    <section className="a2-cr-box a2-cr-stand" aria-label="The merchants' table" id="a2-cr-table">
      <h4 className="a2-cr-box__h">The Merchants' Table<small>{e.special ? "as they arrived" : "by worth at the close"}</small></h4>
      <ol>
        {s.merchants.map((m) => <MerchantLine key={m.player_id} m={m} />)}
        {s.you && (
          <>
            <li className="a2-cr-gap" aria-hidden>...</li>
            <li className="a2-cr-who is-you">
              <b className="a2-cr-who__pos a2-num">{s.you.pos}</b>
              <span className="a2-cr-who__ph"><Icon.eye size={16} /></span>
              <span className="a2-cr-who__name"><b>You</b><small>of {s.you.of} merchants</small></span>
              <span className="a2-cr-move" />
              <span className="a2-cr-who__w a2-num">{fmt(s.you.net_worth)}</span>
            </li>
          </>
        )}
      </ol>
      {e.wars ? <WarsHouses w={e.wars} /> : s.houses.length > 1 && <Houses rows={s.houses} top={top} note={e.warsMeans ? "The houses by coppers and goods. The Wars do not count these." : null} />}
    </section>
  );
}

/** During the Wars the houses race in points, not coppers. */
function WarsHouses({ w }: { w: WarsDay }) {
  const top = Math.max(1, ...w.rows.map((r) => r.points));
  return (
    <div className="a2-cr-houses is-wars" aria-label="The Market Wars">
      <span className="a2-cr-houses__h">{w.final ? "The Market Wars, final points" : `The Market Wars, points after day ${w.index} of ${w.of}`}</span>
      {w.rows.map((r) => (
        <div key={r.house.id || r.house.key} className={cx("a2-cr-house", r.you && "is-you")} style={{ "--c": r.house.color } as React.CSSProperties}>
          <span className="a2-cr-house__n"><b><Crest house={r.house} size={18} />{r.house.short}{r.you && <small>your house</small>}</b><em className="a2-num">{fmt(r.points)}</em></span>
          <span className="a2-cr-house__bar"><motion.i initial={reducedMotion() ? false : { scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }} style={{ width: `${Math.max(4, (r.points / top) * 100)}%` }} /></span>
        </div>
      ))}
    </div>
  );
}

function Houses({ rows, top, note }: { rows: HouseRow[]; top: number; note?: string | null }) {
  return (
    <div className="a2-cr-houses" aria-label="The houses">
      {note && <span className="a2-cr-houses__h is-quiet">{note}</span>}
      {rows.map((h) => (
        <div key={h.id} className="a2-cr-house" style={{ "--c": h.color } as React.CSSProperties}>
          <span className="a2-cr-house__n"><b><Crest house={h} size={18} />{h.short}</b><em className="a2-num">{fmt(h.net_worth)}</em></span>
          <span className="a2-cr-house__bar"><motion.i initial={reducedMotion() ? false : { scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }} style={{ width: `${Math.max(6, (h.net_worth / top) * 100)}%` }} /></span>
        </div>
      ))}
    </div>
  );
}

/* ───────── the harbour and tomorrow ───────── */

/** The harbour, in the Docks' own words: the same name, the same band, the same "% full". */
export function Harbour({ e, onGo }: { e: Edition; onGo?: (place: string) => void }) {
  const f = e.fishery;
  if (!f) return null;
  const mood = f.band === "teeming" || f.band === "steady" ? "ok" : f.band === "thinning" ? "warn" : "bad";
  const drift = harbourDrift(f);
  const row = (
    <>
      <Art src="/assets/goods/fish.png" alt="" />
      <div className="a2-grow">
        <Meter value={f.pct} max={100} tone={mood === "ok" ? "forest" : mood === "warn" ? "gold" : "terra"} />
        <p><b className="a2-num">{f.pct}%</b> full {e.special ? "this morning" : <>at the close · <span data-drift={drift}>{drift}</span></>}</p>
      </div>
    </>
  );
  return (
    <section className="a2-cr-box a2-cr-pond" aria-label="The harbour">
      <h4 className="a2-cr-box__h">The Harbour<span className="a2-cr-band" data-mood={mood}>{bandName(f)}</span></h4>
      {onGo
        ? <button type="button" className="a2-cr-pond__row is-link" aria-label={`The harbour is ${bandName(f)}, ${f.pct} percent full. Go to the Docks.`} onClick={() => onGo("docks")}>{row}<Icon.chevron className="a2-cr-pond__go" size={18} /></button>
        : <div className="a2-cr-pond__row">{row}</div>}
    </section>
  );
}

/* ───────── opening day: who set up shop ───────── */

/** Laid out twice, like the harbour box: under the stories on a phone, beside them on a wide page. */
export function Arrivals({ rows, where }: { rows: Arrival[]; where: "wide" | "narrow" }) {
  if (!rows.length) return null;
  const still = reducedMotion();
  return (
    <section className={cx("a2-cr-box a2-cr-row", `a2-cr-row--${where}`)} aria-label="Now open on Shop Row">
      <h4 className="a2-cr-box__h">Now Open on Shop Row<small>{rows.length} {rows.length === 1 ? "sign" : "signs"} hung today</small></h4>
      <ul>
        {rows.map((a, i) => (
          <motion.li key={a.player_id} className={cx("a2-cr-sign", a.you && "is-you")}
                     initial={still ? false : { opacity: 0, y: 10 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "0px 0px -8% 0px" }}
                     transition={{ delay: Math.min(i, 8) * 0.04, duration: 0.3, ease: [0.22, 1, 0.36, 1] }}>
            <Portrait name={a.name} src={portraitUrl(a.portrait)} size={40} />
            <span className="a2-cr-sign__txt">
              <b>{a.shop_name}</b>
              <small>{a.you ? "That is you" : a.name}<Crest house={a.house} size={15} /></small>
            </span>
          </motion.li>
        ))}
      </ul>
    </section>
  );
}

export function Tomorrow({ e }: { e: Edition }) {
  const t = e.teaser;
  if (!t) return null;
  const art = artUrl(t.art);
  return (
    <aside className={cx("a2-cr-notice", t.kind === "none" && "is-calm")} aria-label="Tomorrow">
      <span className="a2-cr-notice__pin" aria-hidden />
      <h4 className="a2-cr-box__h">{t.kind === "press" ? "Stop Press" : "Tomorrow in the Square"}</h4>
      {art && <Art className="a2-cr-notice__art" src={art} alt="" />}
      <b>{t.title}</b>
      {t.detail && <p>{t.detail}</p>}
    </aside>
  );
}

/* ───────── stage 5 round: the front page and the inside page ───────── */

/** Where you stand, on the front page: the line a reader looks for first. */
export function YourLine({ e, me, onTable }: { e: Edition; me: { name: string; portrait: string | null } | null; onTable: () => void }) {
  const s = standingOf(e);
  if (!s) return null;
  const myHouse = e.wars?.rows.findIndex((r) => r.you) ?? -1;
  const house = myHouse >= 0 ? e.wars!.rows[myHouse] : null;
  return (
    <section className="a2-cr-you" aria-label="Your line in the paper">
      <span className="a2-cr-you__kick">Your line in the paper</span>
      <div className="a2-cr-you__row">
        <Portrait name={me?.name ?? "You"} src={portraitUrl(me?.portrait ?? null)} size={52} />
        <div className="a2-cr-you__txt">
          <b><span className="a2-cr-you__pos a2-num">{ordinal(s.pos)}</span> of {s.of} on the Merchants' Table</b>
          <small>
            {s.move > 0 ? <em className="is-up">Up {s.move} {s.move === 1 ? "place" : "places"}.</em> : s.move < 0 ? <em className="is-down">Down {-s.move} {s.move === -1 ? "place" : "places"}.</em> : null}
            {" "}{fmt(s.worth)} in coppers and goods at the close.
          </small>
          {house && <small className="a2-cr-you__wars"><Crest house={house.house} size={16} />{house.house.short} {ordinal(myHouse + 1)} in the Market Wars, {fmt(house.points)} points</small>}
        </div>
      </div>
      <button type="button" className="a2-cr-you__go" onClick={onTable}>See the whole table<Icon.chevron size={14} /></button>
    </section>
  );
}

/** The Tavern board's class count: who has cracked today's board, so a classmate's go is felt from the paper. */
export function TavernBox({ t, onGo }: { t: TavernCount; onGo: () => void }) {
  const head = t.solved > 0
    ? `${t.solved === 1 ? "One" : countWord(t.solved).replace(/^./, (c) => c.toUpperCase())} of ${t.of} ${t.solved === 1 ? "has" : "have"} cracked today's board`
    : t.finished > 0 ? "Today's board has beaten everyone so far" : "Nobody has cracked today's board yet";
  const line = t.mine === "solved" ? "You are one of them. Tomorrow's board goes up at dawn."
    : t.mine === "missed" ? "It beat you today. Tomorrow's board goes up at dawn."
    : t.solved > 0 ? "Your go is waiting, with four mistakes to spare." : "Be the first name on the slate.";
  return (
    <section className={cx("a2-cr-tav", t.mine === "open" && "is-open")} aria-label="At the Tavern">
      <Art className="a2-cr-tav__art" src="/assets/scenes/tavern.webp" alt="" />
      <div className="a2-cr-tav__txt">
        <span className="a2-cr-kick">At the Tavern</span>
        <b>{head}</b>
        <small>{line}</small>
        {t.of > 0 && (
          <span className="a2-cr-tav__slate" aria-hidden>
            {Array.from({ length: Math.min(t.of, 24) }, (_, i) => <i key={i} className={i < t.solved ? "is-in" : i < t.finished ? "is-out" : ""} />)}
          </span>
        )}
      </div>
      {t.mine === "open" && <Btn size="sm" variant="paper" className="a2-cr-tav__go" onClick={onGo}>Try the board<Icon.chevron size={14} /></Btn>}
    </section>
  );
}

/** This week's prize cart at the Ring, announced: the one cart worth waking up for. */
export function PrizeBox({ p, today, onGo }: { p: PrizeNotice; today: number | null; onGo: () => void }) {
  const when = p.status === "soon"
    ? (p.opensDay != null && today != null ? (p.opensDay - today <= 1 ? "It rolls in tomorrow." : `It rolls in on day ${p.opensDay}.`) : "It rolls in soon.")
    : (p.closesDay != null && today != null ? (p.closesDay <= today ? "Last day to ring for it." : `Open until day ${p.closesDay}, unless somebody takes it first.`) : "Open now, until somebody takes it.");
  return (
    <section className="a2-cr-tav a2-cr-prize" aria-label="The prize cart">
      <Art className="a2-cr-tav__art" src="/assets/scenes/auction_ring.webp" alt="" />
      <div className="a2-cr-tav__txt">
        <span className="a2-cr-kick">The Auction Ring</span>
        <b>A prize cart: {p.name}</b>
        <small>{p.line} {when}{p.worth > 0 ? ` Worth about ${fmt(p.worth)} coppers.` : ""}</small>
      </div>
      {p.status === "open" && <Btn size="sm" variant="paper" className="a2-cr-tav__go" onClick={onGo}>To the Ring<Icon.chevron size={14} /></Btn>}
    </section>
  );
}

/** "Turn the page": what is inside, each line a reason to turn it. */
export function TurnPage({ contents, onTurn }: { contents: Contents; onTurn: () => void }) {
  if (!contents.length) return null;
  return (
    <button type="button" className="a2-cr-turn" onClick={onTurn} aria-label={`Turn the page. Inside: ${contents.map((c) => c.text).join(". ")}`}>
      <span className="a2-cr-turn__h"><span>Inside the paper</span><b>Turn the page<Icon.chevron size={18} /></b></span>
      <ul aria-hidden>
        {contents.map((c) => (
          <li key={c.key}>
            {c.icon.good ? <GoodIcon good={c.icon.good} size={24} /> : <Art src={c.icon.art ?? ""} alt="" />}
            <span>{c.text}</span>
          </li>
        ))}
      </ul>
      <span className="a2-cr-turn__curl" aria-hidden />
    </button>
  );
}

/** The top of the inside page: back to the front, and which paper this is. */
export function InsideHead({ e, onFront }: { e: Edition; onFront: () => void }) {
  return (
    <div className="a2-cr-inhead">
      <button type="button" className="a2-cr-flip" onClick={onFront}><Icon.chevron className="a2-cr-flip__ic is-left" /><span>Front page</span></button>
      <div className="a2-cr-inhead__mid"><b>{e.masthead.title}</b><small>{e.dateline}, page two</small></div>
      <span className="a2-cr-inhead__pad" aria-hidden />
    </div>
  );
}
