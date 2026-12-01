/* The commons, made visible: the harbour gauge with its week of tides, what the
   class has landed today, and the biggest hauls with the names on them. */
import React from "react";
import { Art, cx, Eyebrow, Paper, Portrait, Tag } from "../../../ui";
import { RollNumber } from "../../../juice";
import { portraitUrl } from "../../model";
import type { DocksState, Haul, Harbour as HarbourT, Steward } from "./types";
import { ago, BAND_NAME, lb, plural } from "./words";

const SPECIES_NAME: Record<string, string> = {};

const TICKS = [
  { at: 0.1, label: "Bare" }, { at: 0.25, label: "Scarce" }, { at: 0.45, label: "Thinning" }, { at: 0.7, label: "Steady" },
];

function Sparkline({ h }: { h: HarbourT }) {
  const pts = h.trend;
  if (pts.length < 2) return null;
  const w = 280, ht = 56, pad = 4;
  const x = (i: number) => pad + (i / (pts.length - 1)) * (w - pad * 2);
  const y = (v: number) => ht - pad - Math.max(0, Math.min(1, v)) * (ht - pad * 2);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.share).toFixed(1)}`).join(" ");
  const low = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.low).toFixed(1)}`).join(" ");
  const area = `${line} L${x(pts.length - 1)},${ht - pad} L${x(0)},${ht - pad} Z`;
  const last = pts[pts.length - 1];
  return (
    <figure className="a2-dkh__spark">
      <svg viewBox={`0 0 ${w} ${ht}`} role="img" aria-label={`The harbour over the last ${pts.length - 1} days`}>
        <line x1={pad} x2={w - pad} y1={y(0.25)} y2={y(0.25)} className="warn" />
        <path d={area} className="area" />
        <path d={low} className="low" />
        <path d={line} className="line" />
        <circle cx={x(pts.length - 1)} cy={y(last.share)} r="4.5" className="dot" />
      </svg>
      <figcaption><span>{pts.length - 1} days ago</span><span>now</span></figcaption>
    </figure>
  );
}

const TREND_LINE: Record<HarbourT["direction"], string> = {
  falling: "More are being taken than the harbour can grow back.",
  rising: "The harbour is filling back up.",
  steady: "What is taken and what grows back are about even.",
};

export function Gauge({ s }: { s: DocksState }) {
  const h = s.harbour;
  const pct = Math.round(h.share * 100);
  const tone = h.band === "teeming" || h.band === "steady" ? "ok" : h.band === "thinning" ? "warn" : "bad";
  return (
    <Paper className={cx("a2-dkh", `is-${tone}`)} aria-label="The harbour gauge">
      <div className="a2-dkh__top">
        <div>
          <Eyebrow>The harbour</Eyebrow>
          <div className="a2-dkh__big"><RollNumber value={pct} /><small>% full</small></div>
        </div>
        <div className="a2-dkh__side">
          <Tag tone={tone === "ok" ? "sage" : tone === "warn" ? "gold" : "terra"}>{BAND_NAME[h.band]}</Tag>
          <span className={cx("a2-dkh__dir", h.direction === "falling" && "a2-down", h.direction === "rising" && "a2-up")}>
            {h.direction === "falling" ? "Falling" : h.direction === "rising" ? "Rising" : "Holding"}
            {h.since_dawn !== 0 && <> · {h.since_dawn > 0 ? "+" : "−"}{Math.abs(h.since_dawn)} since dawn</>}
          </span>
        </div>
      </div>
      <div className="a2-dkh__bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Fish in the harbour">
        <i style={{ width: `${pct}%` }} />
        {TICKS.map((t) => <b key={t.at} style={{ left: `${t.at * 100}%` }} />)}
      </div>
      <div className="a2-dkh__ticks" aria-hidden>
        {TICKS.map((t) => <span key={t.at} style={{ left: `${t.at * 100}%` }}>{t.label}</span>)}
      </div>
      <p className="a2-dkh__count a2-small"><b className="a2-num"><RollNumber value={h.stock} /></b> of {h.capacity} fish are left in the water. {TREND_LINE[h.direction]}</p>
      <Sparkline h={h} />
      {h.share < 0.25 && <p className="a2-dkh__warn">Below a quarter, the fish that remain are too few to grow back quickly. Every one you let go helps.</p>}
    </Paper>
  );
}

export function Today({ s }: { s: DocksState }) {
  const c = s.class_today;
  const q = s.quota;
  return (
    <Paper className="a2-dkt" aria-label="Today on the water">
      {q && (
        <div className="a2-dkt__quota"><Tag tone="rose">Royal quota</Tag>
          <span>{plural(q.per_player_per_day, "fish", "fish")} a day for each merchant. You have kept {q.kept_today}.</span></div>
      )}
      {s.closed && <div className="a2-dkt__quota"><Tag tone="rose">Closed</Tag><span>The fishery is closed by royal order until the stocks recover.</span></div>}
      <Eyebrow>The class today</Eyebrow>
      <div className="a2-dkt__stats">
        <div><b className="a2-num"><RollNumber value={c.caught} /></b><span>fish landed</span></div>
        <div><b className="a2-num"><RollNumber value={c.casts} /></b><span>casts</span></div>
        <div><b className="a2-num"><RollNumber value={c.released} /></b><span>let go</span></div>
      </div>
      <p className="a2-small a2-dkt__you">
        {s.mine.casts_today === 0
          ? "You have not cast yet today."
          : `You: ${plural(s.mine.casts_today, "cast")}, ${s.mine.caught_today} landed, ${s.mine.released_today} let go.`}
      </p>
    </Paper>
  );
}

function HaulRow({ h, today }: { h: Haul; today: number }) {
  return (
    <li className={cx("a2-dkh__haul", h.mine && "is-mine", h.trophy && "is-trophy")}>
      <Portrait name={h.player.merchant} src={portraitUrl(h.player.portrait ?? undefined)} size={38} />
      <div className="a2-dkh__who">
        <b>{h.mine ? "You" : h.player.shop_name}</b>
        <span>{h.trophy ? h.trophy : `${plural(h.qty, "fish", "fish")}, ${lb(h.weight)}`} · {h.water === "deep" ? "the Deep" : "the Shallows"}{h.day !== today ? ` · ${ago(h.day, today)}` : ""}</span>
      </div>
      <div className="a2-dkh__thumbs" aria-hidden>
        {h.species.slice(0, 3).map((id, i) => <Art key={i} src={`/assets/fish/${id}.webp`} alt={SPECIES_NAME[id] ?? ""} />)}
      </div>
    </li>
  );
}

export function Hauls({ s }: { s: DocksState }) {
  const rows = s.hauls;
  const prev = s.hauls_yesterday;
  return (
    <Paper className="a2-dkh__hauls" aria-label="The biggest hauls">
      <Eyebrow>The biggest hauls today</Eyebrow>
      {rows.length ? (
        <ul>{rows.map((h, i) => <HaulRow key={i} h={h} today={s.day} />)}</ul>
      ) : (
        <p className="a2-small a2-dkh__none">Nobody has landed a thing yet. The first name on the board is yours for the taking.</p>
      )}
      {!!prev.length && (
        <>
          <Eyebrow className="a2-dkh__prev">Yesterday</Eyebrow>
          <ul>{prev.map((h, i) => <HaulRow key={i} h={h} today={s.day} />)}</ul>
        </>
      )}
    </Paper>
  );
}

export function Stewards({ rows }: { rows: Steward[] }) {
  if (!rows.length) return null;
  return (
    <Paper className="a2-dkh__stew" aria-label="Friends of the harbour">
      <Eyebrow>Friends of the harbour</Eyebrow>
      <p className="a2-small">Fish let go go back in the water. These merchants have let the most go.</p>
      <ul>
        {rows.map((r, i) => (
          <li key={i} className={cx(r.mine && "is-mine")}>
            <Portrait name={r.player.merchant} src={portraitUrl(r.player.portrait ?? undefined)} size={32} />
            <b>{r.mine ? "You" : r.player.shop_name}</b>
            <span>{r.tier?.name ?? "Newcomer"}</span>
            <em className="a2-num">{r.released}</em>
          </li>
        ))}
      </ul>
    </Paper>
  );
}
