/* Today: what is worth doing right now. A compact tray under the map on
   phones, the left-hand panel on desktop. Pure component (data in), so the
   Lab can render it from fixtures. */
import React from "react";
import { Art, Btn, cx, Eyebrow, GoodIcon, Icon, Meter, Paper, Portrait, Tag } from "../../ui";
import type { NearLine, OpenThing, RankView, TonightLine } from "../model";
import { portraitUrl, RANKS, warsPlace, warsStand } from "../model";
import type { InForce } from "../moments/events";
import { resolvePlace, PlaceId } from "../places";
import type { LiveLine } from "../store";
import type { Errand, Headline, ProjectView, WarsView } from "../types";
import { Lighthouse } from "./Lighthouse";

export type TodayProps = {
  week: number; day: number;
  errands: Errand[];
  /** all errands ticked and the Guild's chest unclaimed */
  chestReady?: boolean;
  /** seconds until the market closes for the night (v2) */
  secsToClose?: number | null;
  headline: Headline | null;
  effort: number; effortCap: number; effortPerDay: number;
  /** a line from Pip (the server's nudge), if he has one */
  pipLine?: string | null;
  crierUnread?: number;
  onGo: (place: PlaceId) => void;
  onPip: () => void;
  /** open the crates moment (all errands done) */
  onChest?: () => void;
  /** collect the renown for finished errands; gets the tapped element for fx */
  onCollect?: (el: HTMLElement) => void;
  /** set while the merchant has not named the shop: opens the sign painter */
  onName?: () => void;
  /** desktop panel: roomier cards, the lead story with its painting on top */
  roomy?: boolean;
  /** the chest has been opened today */
  claimed?: boolean;
  /** what the town is doing this minute (live trades), newest first */
  live?: LiveLine[];
  /** what the day still has in it besides the errands */
  open?: OpenThing[];
  /** what happens between the bell and dawn (shown once the errands are done) */
  tonight?: TonightLine[];
  /** the rank being worked toward */
  rank?: RankView | null;
  onGoTo?: (place: PlaceId, params?: Record<string, string>) => void;
  /** read this morning's report again */
  onDawn?: () => void;
  /** the Market Wars (GET /tournament), when the town has them */
  wars?: WarsView | null;
  /** the town project (GET /project), when there is one */
  project?: ProjectView | null;
  /** open the project's sheet */
  onProject?: () => void;
  /** rules and spells carried over from earlier days: one quiet line, never a card each morning */
  force?: InForce[];
  /** rows about the reader's own shop for the live card (a neighbour's lower tag, a shelf running low) */
  near?: NearLine[];
};

/** The Market Wars on the hub: the race in one strip, and today's house objective with its progress. */
export function WarsHub({ w, onGo, onWars }: { w: WarsView; onGo: (p: PlaceId) => void; onWars?: () => void }) {
  const toWars = onWars ?? (() => onGo("guild"));
  if (w.status === "idle") {
    if (!w.starts) return null;
    return (
      <Paper pad="tight" onClick={toWars}>
        <span className="a2-wars__soon">
          <img src="/assets/ui/icon_banner_wars.png" alt="" />
          <span className="a2-grow">
            <Eyebrow>The Market Wars</Eyebrow>
            <b>{w.starts.in_days <= 1 ? "Begin tomorrow" : `Begin in ${w.starts.in_days} days`}</b>
            <span>The houses race on what members do: renown, rush stars, errands, good calls, fish put back. Coppers do not score.</span>
          </span>
          <Icon.chevron />
        </span>
      </Paper>
    );
  }
  const max = Math.max(1, ...w.race.map((r) => r.score));
  const mine = w.race.find((r) => r.you);
  const stand = warsStand(w.race.map((r) => ({ ...r, name: r.house.name })));
  const champ = w.final?.champion;
  const o = w.objective;
  return (
    <Paper pad="tight" className="a2-wars">
      <button type="button" className="a2-wars__racebtn" onClick={toWars} aria-label="The Market Wars at the Guild Hall">
      <span className="a2-wars__head">
        <Eyebrow>{w.status === "over" ? "The Market Wars are over" : w.of != null && w.of <= 7 ? `Market Wars · day ${w.day ?? 1} of ${w.of}` : `Market Wars · day ${w.day ?? 1}`}</Eyebrow>
        {mine && stand.pos != null && <Tag tone={stand.pos === 1 ? "gold" : undefined}>{stand.pos === 1 ? `${mine.house.short ?? mine.house.name} leads` : `${mine.house.short ?? mine.house.name} is ${ordinalOf(stand.pos)}`}</Tag>}
      </span>
      {w.status === "over" && champ && <b className="a2-wars__champ">{(w.final?.champions?.length ?? 0) > 1
        ? `${w.final!.champions!.map((h) => h.name).join(" and ")} share the crown${w.final?.won ? ", yours among them" : ""}`
        : `${champ.name} ${w.final?.won ? "won, and that is your house" : "took the banner"}`}</b>}
      <span className="a2-wars__race" role="list" aria-label="The race between the houses">
        {w.race.slice(0, 6).map((r, i) => (
          <span key={r.house.name} role="listitem" className={cx("a2-wars__row", r.you && "is-you")} style={{ "--i": i } as React.CSSProperties}>
            <span className="a2-wars__crest" style={{ background: r.house.color }}>{(r.house.short ?? r.house.name.replace(/^House\s+/, "")).charAt(0)}</span>
            <span className="a2-wars__name">{r.house.short ?? r.house.name}</span>
            <span className="a2-wars__bar"><i style={{ width: `${Math.max(4, (r.score / max) * 100)}%`, background: r.house.color }} /></span>
            <span className="a2-wars__score">{r.score.toLocaleString()}</span>
          </span>
        ))}
      </span>
      </button>
      {o && w.status === "active" && (
        <div className={cx("a2-wars__obj", o.met && "is-met")}>
          <span className="a2-grow">
            <b>{o.met ? `${o.title}: met` : `Today: ${o.title}`}</b>
            <span>{o.met ? `Your house has earned the day's bonus${o.bonus ? ` of ${o.bonus}` : ""}.` : o.blurb}</span>
            {o.target != null && <Meter value={Math.min(o.target, o.progress ?? 0)} max={o.target} tone={o.met ? "forest" : "gold"} label={`${o.progress ?? 0} of ${o.target} ${o.unit ?? ""}`} />}
          </span>
          {!o.met && o.where && <Btn size="sm" variant="gold" onClick={() => onGo(warsPlace(o.where))}>Go</Btn>}
        </div>
      )}
    </Paper>
  );
}

/** The Wars in one line, above the map on a phone: your house's place and the gap to the house ahead (or behind,
    when you lead). The full race is one tap away, and further down the Today tray. */
export function WarsRibbon({ w, onOpen }: { w: WarsView; onOpen: () => void }) {
  const mine = w.race.find((r) => r.you);
  const stand = warsStand(w.race.map((r) => ({ ...r, name: r.house.name })));
  const champ = w.final?.champion;
  let text: React.ReactNode;
  if (w.status === "over") {
    text = champ ? (w.final?.won ? <>Your house won the Market Wars</> : <>{champ.short ?? champ.name} took the banner{mine ? <>. {mine.house.short ?? mine.house.name} finished {ordinalOf(mine.pos)}</> : null}</>) : <>The Market Wars are over</>;
  } else if (!mine) {
    text = <>Day {w.day ?? 1}{w.of ? ` of ${w.of}` : ""} of the Market Wars</>;
  } else if (!stand.ahead) {
    const next = stand.below;
    text = <><b>{mine.house.short ?? mine.house.name}</b> leads{next && stand.lead ? <> by {stand.lead.toLocaleString()}</> : null}</>;
  } else {
    const ahead = stand.ahead;
    text = <><b>{mine.house.short ?? mine.house.name}</b> is {ordinalOf(stand.pos ?? mine.pos)}, {(stand.gap ?? 0).toLocaleString()} behind {ahead.house.short ?? ahead.house.name}</>;
  }
  return (
    <button type="button" className="a2-warsrib" onClick={onOpen} aria-label="The Market Wars at the Guild Hall">
      <img src="/assets/ui/icon_wars.png" alt="" />
      <span className="a2-warsrib__txt">{text}</span>
      {w.status === "active" && w.day != null && w.of != null && <span className="a2-warsrib__day">Day {w.day} of {w.of}</span>}
      <Icon.chevron />
    </button>
  );
}

function ordinalOf(n: number) {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

/** The town project on the hub: the drawing, the fund, and a way in. */
export function ProjectHub({ p, onOpen }: { p: ProjectView; onOpen: () => void }) {
  if (p.state === "failed") return null;
  const short = p.name.replace(/^The\s+/i, "").toLowerCase();
  // GET /project counts today in `days_left`: 1 closes tonight, 2 tomorrow night.
  const closes = p.days_left == null ? "" : p.days_left <= 1 ? "Closes tonight." : p.days_left === 2 ? "Closes tomorrow night." : `Closes in ${p.days_left - 1} nights.`;
  // The match is named only on the day it is on: told the day before, it reads as a reason to wait.
  const matchNow = !!p.match?.active && (p.match.cap_left ?? 1) > 0 && p.remaining > 0;
  return (
    <Paper pad="tight" onClick={onOpen} className="a2-projhub">
      <span className="a2-projhub__in">
        <Lighthouse pct={p.pct} lit={p.state === "lit"} size={44} />
        <span className="a2-grow">
          <Eyebrow>{p.state === "lit" ? `The ${short} is lit` : p.state === "funded" ? "Fully funded" : `The ${short} fund`}</Eyebrow>
          <b>{p.state === "lit" ? "It shines on every shop" : `${p.raised.toLocaleString()} of ${p.target.toLocaleString()} raised`}</b>
          <span>{p.state === "open"
            ? (matchNow ? `Today the Guild ${p.match!.pct === 100 || p.match!.pct == null ? "doubles every gift" : `adds ${p.match!.pct} to every hundred given`}. ${p.remaining.toLocaleString()} to go: you could be the one who finishes it.`
              : p.me.given ? `You gave ${p.me.given.toLocaleString()}. ${closes}` : `Anyone may give, nobody has to. ${closes}`).trim()
            : p.effects[0]?.text ?? ""}</span>
          {p.state === "open" && <Meter value={p.pct} max={100} tone="gold" label={`${p.pct}% raised`} />}
        </span>
        <Icon.chevron />
      </span>
    </Paper>
  );
}

function ErrandRow({ e, onGo, onCollect }: { e: Errand; onGo: (p: PlaceId) => void; onCollect?: (el: HTMLElement) => void }) {
  const place = e.place ? resolvePlace(String(e.place)) : null;
  const showProgress = !e.done && typeof e.progress === "number" && typeof e.goal === "number" && e.goal > 1;
  // Done but not yet collected: the tick is waiting to be claimed.
  const ripe = e.done && e.collected === false && e.reward != null && !!onCollect;
  return (
    <button type="button" className={cx("a2-errand", e.done && "is-done", ripe && "is-ripe")}
            onClick={(ev) => {
              if (ripe) onCollect!(ev.currentTarget);
              else if (!e.done && place && place !== "town") onGo(place);
            }}>
      <span className="a2-errand__tick"><Icon.check /></span>
      <span className="a2-errand__title">
        {e.title}
        {showProgress && <small>{e.progress} of {e.goal}</small>}
        {!showProgress && e.detail && !e.done && <small className="a2-errand__detail">{e.detail}</small>}
        {e.swapped && !e.done && <small className="a2-errand__detail">Swapped in for one that could not be done today.</small>}
      </span>
      {ripe && <Tag tone="gold">Collect {typeof e.reward === "number" ? `+${e.reward}` : e.reward}</Tag>}
      {e.reward != null && !e.done && <Tag tone="gold">{typeof e.reward === "number" ? `+${e.reward}` : e.reward}</Tag>}
      {!e.done && place && place !== "town" && <Icon.chevron className="a2-errand__go" />}
    </button>
  );
}

function untilDawn(secs: number): string {
  if (secs < 90) return "The bell is about to ring";
  const m = Math.floor(secs / 60);
  if (m < 60) return `The bell rings in ${m} min`;
  const h = Math.floor(m / 60), rest = m % 60;
  return rest >= 5 && h < 6 ? `The bell rings in ${h}h ${rest}m` : `The bell rings in ${h}h`;
}

function ago(at: number): string {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 50) return "just now";
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : "earlier";
}

/** What the town is doing this minute: trades as they land on the socket. Your own sales lead. */
function LiveNow({ lines, near = [], onGoTo }: { lines: LiveLine[]; near?: NearLine[]; onGoTo: (p: PlaceId, params?: Record<string, string>) => void }) {
  const shown = [...lines].sort((a, b) => Number(!!b.mine && !!b.sold) - Number(!!a.mine && !!a.sold) || b.at - a.at).slice(0, near.length ? 2 : 3);
  if (!shown.length && !near.length) return null;
  return (
    <Paper pad="tight">
      <div className="a2-row" style={{ justifyContent: "space-between", marginBottom: 2 }}>
        <Eyebrow>In town right now</Eyebrow>
        <span className="a2-live__dot" aria-hidden />
      </div>
      <div className="a2-live">
        {near.map((n) => (
          <button key={n.id} type="button" className="a2-live__row is-near" onClick={() => onGoTo(n.place, n.params)}>
            {n.who ? <Portrait name={n.who} src={portraitUrl(n.portrait)} size={30} /> : n.good ? <GoodIcon good={n.good} size={30} /> : <img src="/assets/ui/icon_mallet.png" alt="" width={30} height={30} />}
            <span className="a2-live__text">{n.text}</span>
            <Icon.chevron className="a2-errand__go" />
          </button>
        ))}
        {shown.map((l) => (
          <button key={l.id} type="button" className={cx("a2-live__row", l.mine && l.sold && "is-mine")} onClick={() => onGoTo("market", { good: l.good })}>
            <GoodIcon good={l.good} size={30} />
            <span className="a2-live__text">
              {l.mine && l.sold
                ? <>Your {l.good} sold{l.to ? <> to <b>{l.to}</b></> : ""} at {l.price.toLocaleString()}</>
                : l.mine
                  ? <>You bought {l.qty} {l.good} at {l.price.toLocaleString()}</>
                  : l.who
                    ? <><b>{l.who}</b> sold {l.qty} {l.good}{l.to ? <> to <b>{l.to}</b></> : ""} at {l.price.toLocaleString()}</>
                    : l.to
                      ? <><b>{l.to}</b> bought {l.qty} {l.good} at {l.price.toLocaleString()}</>
                      : <>{l.qty} {l.good} just went for {l.price.toLocaleString()}{l.qty > 1 ? " each" : ""} at the Market</>}
              <small>{ago(l.at)}</small>
            </span>
            <Icon.chevron className="a2-errand__go" />
          </button>
        ))}
      </div>
    </Paper>
  );
}

function closesIn(secs: number): string {
  if (secs < 90) return "Closing any moment";
  const m = Math.round(secs / 60);
  if (m < 60) return `Closes in ${m} min`;
  const h = Math.floor(m / 60), rest = m % 60;
  return rest >= 10 && h < 6 ? `Closes in ${h}h ${rest}m` : `Closes in ${h}h`;
}

/** A little sun walks along a track toward the lantern at the close. The lamplighter lights it in the last hours.
    The day is 24 hours unless the server says it is closing later than that. */
export function DayArc({ secs }: { secs: number }) {
  const span = Math.max(86_400, secs);
  const frac = Math.min(1, Math.max(0, 1 - secs / span));
  const lit = secs < 2 * 3600;
  const soon = secs < 15 * 60;
  return (
    <div className={cx("a2-dayarc", lit && "is-lit", soon && "is-soon")} role="img" aria-label={closesIn(secs)}>
      <span className="a2-dayarc__track" />
      <span className="a2-dayarc__fill" style={{ width: `${frac * 100}%` }} />
      <span className="a2-dayarc__sun" style={{ left: `${frac * 100}%` }} />
      <span className="a2-dayarc__lamp"><i /></span>
    </div>
  );
}

export function Today({ week, day, errands, chestReady, secsToClose, headline, effort, effortCap, effortPerDay, pipLine, crierUnread = 0, onGo, onPip, onChest, onCollect, onName, roomy,
                        claimed, live = [], open = [], tonight = [], rank, onGoTo, onDawn, wars, project, onProject, force = [], near = [] }: TodayProps) {
  const left = errands.filter((e) => !e.done).length;
  const goRaw = onGoTo ?? ((p: PlaceId) => onGo(p));
  // The lighthouse fund lives in a sheet, not a place: its rows open it.
  const goTo = goRaw;
  // The list is done: the card turns to what is left before the bell, and what the night will bring.
  const dayDone = errands.length > 0 && left === 0 && !chestReady;
  // Worded so it is true for any shop: a front or a bought spot may already have taken it past the rank's own count.
  const nextPerk = rank?.next ? RANKS.find((r) => r.name === rank.next!.name)?.perk
    ?.replace(/^An? (third|fourth|fifth|sixth|seventh|eighth) dressing spot/i, "One more dressing spot").replace(/^Eight dressing spots/i, "Two more dressing spots") : null;

  const tonightCard = dayDone && tonight.length > 0 && (
    <Paper pad="tight" tone="forest" className="a2-tonight">
      <div className="a2-tonight__head">
        <img src="/assets/pip/pip_asleep.png" alt="" />
        <div>
          <Eyebrow>Tonight</Eyebrow>
          <b>{open.length ? "Errands done. Still open before the bell" : claimed ? "A day well spent" : "Errands done"}</b>
          {secsToClose != null && secsToClose > 0 && <span>{untilDawn(secsToClose)}, then the night's news at dawn.</span>}
        </div>
      </div>
      {open.length > 0 && (
        <div className="a2-tonight__rows">
          {open.slice(0, 4).map((o) => (
            <button key={o.id} type="button" className="a2-tonight__row is-open" onClick={() => goTo(o.place, o.params)}>
              <img src={o.icon} alt="" /><span>{o.text}</span><Icon.chevron />
            </button>
          ))}
        </div>
      )}
      <div className="a2-tonight__rows">
        {tonight.filter((t) => !open.some((o) => o.id === t.id)).map((t) => t.place
          ? (
            <button key={t.id} type="button" className={cx("a2-tonight__row", t.warn && "is-warn")} onClick={() => goTo(t.place!, t.params)}>
              <img src={t.icon} alt="" /><span>{t.text}</span><Icon.chevron />
            </button>
          )
          : <div key={t.id} className="a2-tonight__row"><img src={t.icon} alt="" /><span>{t.text}</span></div>)}
      </div>
    </Paper>
  );

  const rankCard = rank?.known && rank.next && (
    <Paper pad="tight" onClick={() => onGo("guild")}>
      <span className="a2-goal">
        <Art src={`/assets/rank/${rank.next.name.toLowerCase()}.webp`} fallback={<img src="/assets/ui/icon_star.png" alt="" />} />
        <span className="a2-grow">
          <Eyebrow>Working toward {rank.next.name}</Eyebrow>
          <b>{Math.max(0, rank.next.at - rank.renown).toLocaleString()} renown to go</b>
          {nextPerk && <span>{nextPerk}</span>}
          <Meter value={rank.progress} tone="gold" label={`Progress to ${rank.next.name}`} />
        </span>
      </span>
    </Paper>
  );
  // Past the top rank, the next prestige star is the thing to reach for.
  const starCard = rank?.known && !rank.next && rank.prestige && (
    <Paper pad="tight" onClick={() => onGo("guild")}>
      <span className="a2-goal">
        <Art src="/assets/rank/magnate.webp" fallback={<img src="/assets/ui/icon_star.png" alt="" />} />
        <span className="a2-grow">
          <Eyebrow>{rank.prestige.title ?? "Magnate"}{rank.prestige.stars ? ` · ${rank.prestige.stars} ${rank.prestige.stars === 1 ? "star" : "stars"}` : ""}</Eyebrow>
          <b>{rank.prestige.toNext.toLocaleString()} renown to the next star</b>
          {rank.prestige.nextTitle && <span>It makes you {rank.prestige.nextTitle}, with a bell token for the shop.</span>}
          <Meter value={rank.prestige.progress} tone="gold" label="Progress to the next prestige star" />
        </span>
      </span>
    </Paper>
  );
  const spill = Math.max(0, effort + effortPerDay - effortCap);
  const artSrc = headline?.art ? `/assets/events/${headline.art}.png` : "/assets/crier/masthead.png";

  const effortCard = effort > 0 && (
    <Paper pad="tight" tone={spill > 0 ? "gold" : "card"}>
      <div className="a2-effort">
        <div className="a2-effort__row">
          <img src="/assets/ui/effort_token.png" alt="" />
          <div className="a2-grow">
            <b>{effort} effort to spend</b>
            <span>{spill > 0 ? `${spill} of it spills over at dawn if you sit on it.` : `Dawn brings ${effortPerDay} more, up to ${effortCap}.`}</span>
          </div>
          <Btn size="sm" variant={spill > 0 ? "gold" : "paper"} onClick={() => onGo("workshop")}>Work</Btn>
        </div>
        {roomy && <Meter value={effort} max={effortCap} tone={spill > 0 ? "gold" : undefined} label="Effort" />}
      </div>
    </Paper>
  );

  const lead = headline && (
    <Paper pad="flush" className={cx("a2-lead", roomy && "a2-lead--tall")} onClick={() => onGo("crier")}>
      <span className="a2-lead__art" style={{ backgroundImage: `url(${artSrc})` }} />
      <span className="a2-lead__body">
        <span className="a2-row" style={{ gap: 6 }}>
          <Eyebrow>The Crier</Eyebrow>
          {crierUnread > 0 && <Tag tone="terra">New</Tag>}
        </span>
        <b>{headline.title}</b>
        {headline.body && <span>{headline.body}</span>}
      </span>
    </Paper>
  );

  return (
    <div className={cx("a2-today", roomy && "a2-today--roomy")}>
      <div className="a2-today__head">
        <h2>Today</h2>
        <span className="a2-today__day">
          Week {week} · Day {day}{secsToClose != null && secsToClose > 0 ? ` · ${closesIn(secsToClose)}` : ""}
        </span>
      </div>
      {secsToClose != null && secsToClose > 0 && <DayArc secs={secsToClose} />}

      {chestReady && (
        <button type="button" className="a2-chestcard" onClick={onChest} data-perch-avoid>
          <span className="a2-chestcard__crates" aria-hidden><img src="/assets/ui/crate_1.png" alt="" /><img src="/assets/ui/crate_2.png" alt="" /><img src="/assets/ui/crate_3.png" alt="" /></span>
          <span className="a2-chestcard__txt"><b>All three errands done</b><span>The Guild has set out three crates. One is yours.</span></span>
          <span className="a2-chestcard__cta">Open the Guild's chest</span>
        </button>
      )}

      {force.length > 0 && (
        <button type="button" className="a2-force" onClick={() => onGo("crier")} aria-label={`Still in force: ${force.map((f) => f.label).join(", ")}. Read the Crier.`}>
          <span className="a2-force__eyebrow">Still in force</span>
          <span className="a2-force__chips">
            {force.slice(0, 4).map((f) => <span key={f.id} className="a2-force__chip" title={f.title}><img src={f.icon} alt="" />{f.label}</span>)}
          </span>
        </button>
      )}

      {wars && wars.status !== "idle" && <WarsHub w={wars} onGo={onGo} onWars={() => goRaw("guild", { room: "wars" })} />}

      {onName && (
        <Paper pad="tight" tone="gold" onClick={onName}>
          <span className="a2-signcard">
            <Art src="/assets/places/shop.png" />
            <span className="a2-grow">
              <b>Hang a sign over your door</b>
              <span>Name your shop and pick the face behind the counter.</span>
            </span>
            <Icon.chevron />
          </span>
        </Paper>
      )}

      {tonightCard}

      {errands.length > 0 && !dayDone && (
        <Paper pad="tight">
          <div className="a2-row" style={{ justifyContent: "space-between", marginBottom: 2 }}>
            <Eyebrow>Errands</Eyebrow>
            <Tag tone={left === 0 ? "sage" : undefined}>{left === 0 ? "All done" : `${errands.length - left} of ${errands.length}`}</Tag>
          </div>
          <div className="a2-errands">
            {errands.map((e) => <ErrandRow key={e.id} e={e} onGo={onGo} onCollect={onCollect} />)}
          </div>
        </Paper>
      )}

      <LiveNow lines={live} near={near} onGoTo={goTo} />
      {project && onProject && <ProjectHub p={project} onOpen={onProject} />}
      {wars && wars.status === "idle" && <WarsHub w={wars} onGo={onGo} onWars={() => goRaw("guild", { room: "wars" })} />}
      {roomy ? <>{effortCard}{pipLine && <PipLine line={pipLine} onPip={onPip} />}</> : <>{lead}{effortCard}{pipLine && <PipLine line={pipLine} onPip={onPip} />}</>}
      {rankCard}
      {starCard}
      {onDawn && <button type="button" className="a2-today__link" onClick={onDawn}>Read this morning's report again</button>}
    </div>
  );
}

function PipLine({ line, onPip }: { line: string; onPip: () => void }) {
  return (
    <Paper pad="tight" onClick={onPip}>
      <span className="a2-pipline">
        <Art src="/assets/pip/pip_talking.png" />
        <p>{line}</p>
      </span>
    </Paper>
  );
}

/** The Crier's lead story as a tall card (desktop feed panel). */
export function LeadStory({ headline, unread = 0, onOpen }: { headline: Headline; unread?: number; onOpen: () => void }) {
  const artSrc = headline.art ? `/assets/events/${headline.art}.png` : "/assets/crier/masthead.png";
  return (
    <Paper pad="flush" className="a2-lead a2-lead--tall" onClick={onOpen}>
      <span className="a2-lead__art" style={{ backgroundImage: `url(${artSrc})` }} />
      <span className="a2-lead__body">
        <span className="a2-row" style={{ gap: 6 }}>
          <Eyebrow>The Crier{headline.day != null ? ` · Day ${headline.day}` : ""}</Eyebrow>
          {unread > 0 && <Tag tone="terra">New</Tag>}
        </span>
        <b>{headline.title}</b>
        {headline.body && <span>{headline.body}</span>}
      </span>
    </Paper>
  );
}
