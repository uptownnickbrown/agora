/* Today: what is worth doing right now. A compact tray under the map on
   phones, the left-hand panel on desktop. Pure component (data in), so the
   Lab can render it from fixtures. */
import React from "react";
import { Art, Btn, cx, Eyebrow, GoodIcon, Icon, Meter, Paper, Tag } from "../../ui";
import type { OpenThing, RankView, TonightLine } from "../model";
import { RANKS } from "../model";
import { resolvePlace, PlaceId } from "../places";
import type { LiveLine } from "../store";
import type { Errand, Headline } from "../types";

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
};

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
function LiveNow({ lines, onGoTo }: { lines: LiveLine[]; onGoTo: (p: PlaceId, params?: Record<string, string>) => void }) {
  const shown = [...lines].sort((a, b) => Number(!!b.mine && !!b.sold) - Number(!!a.mine && !!a.sold) || b.at - a.at).slice(0, 3);
  if (!shown.length) return null;
  return (
    <Paper pad="tight">
      <div className="a2-row" style={{ justifyContent: "space-between", marginBottom: 2 }}>
        <Eyebrow>In town right now</Eyebrow>
        <span className="a2-live__dot" aria-hidden />
      </div>
      <div className="a2-live">
        {shown.map((l) => (
          <button key={l.id} type="button" className={cx("a2-live__row", l.mine && l.sold && "is-mine")} onClick={() => onGoTo("market", { good: l.good })}>
            <GoodIcon good={l.good} size={30} />
            <span className="a2-live__text">
              {l.mine && l.sold
                ? <>Your {l.good} sold{l.to ? <> to <b>{l.to}</b></> : ""} at {l.price.toLocaleString()}</>
                : l.mine
                  ? <>You bought {l.qty} {l.good} at {l.price.toLocaleString()}</>
                  : <><b>{l.who ?? "Somebody"}</b> sold {l.qty} {l.good}{l.to ? ` to ${l.to}` : ""} at {l.price.toLocaleString()}</>}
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
                        claimed, live = [], open = [], tonight = [], rank, onGoTo, onDawn }: TodayProps) {
  const left = errands.filter((e) => !e.done).length;
  const goTo = onGoTo ?? ((p: PlaceId) => onGo(p));
  // The list is done: the card turns to what is left before the bell, and what the night will bring.
  const dayDone = errands.length > 0 && left === 0 && !chestReady;
  const nextPerk = rank?.next ? RANKS.find((r) => r.name === rank.next!.name)?.perk : null;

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
          {chestReady && (
            <Btn variant="gold" block shine onClick={onChest}>Open the Guild's chest</Btn>
          )}
        </Paper>
      )}

      <LiveNow lines={live} onGoTo={goTo} />
      {roomy ? <>{effortCard}{pipLine && <PipLine line={pipLine} onPip={onPip} />}</> : <>{lead}{effortCard}{pipLine && <PipLine line={pipLine} onPip={onPip} />}</>}
      {rankCard}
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
