/* The Market Wars: week seven's four-day race, as the Houses room shows it
   while the Wars run and after the final bell. Six painted shields climb six
   poles (their height is the house's score against the leader), today's house
   objective sits under them with a button to go and do it, then what you have
   added, the three individual honours, your house's roll and the rules.
   Scores come from GET /tournament; nothing here is computed on the client
   except the heights. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Art, Btn, Icon, Meter, Paper, Portrait, Tag, cx } from "../../../ui";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { portraitUrl } from "../../model";
import { useGame } from "../../store";
import { Banner, Shield, tintOf } from "./crests";
import { SOURCE_ART, WHERE, standingText, warsStanding, type Wars, type WarsHonour, type WarsHouse } from "./finale";
import { ordinal, useLoad } from "./hooks";
import { getErrands } from "./data";
import { handicapOf } from "./WarsPulse";
import { TitleShelf, titlesOf } from "./Titles";

const keyFor = (wid: string | null, what: string) => `a2_wars_${what}_${wid ?? "w"}`;
const readNum = (k: string) => { try { const v = localStorage.getItem(k); return v == null ? null : Number(v); } catch { return null; } };
const writeNum = (k: string, v: number) => { try { localStorage.setItem(k, String(v)); } catch { /* private window */ } };
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function WarsRoom({ wars, reload }: { wars: Wars; reload: () => void }) {
  const over = wars.status === "over" && !!wars.final;
  const merchant = useGame((s) => s.state?.player.merchant ?? "You");
  const shop = useGame((s) => s.state?.player.shop_name ?? "");
  const titles = useMemo(() => titlesOf(wars, { merchant, shop }), [wars, merchant, shop]);
  useLiveTally(wars.status === "active", reload);
  return (
    <div className="a2-wr">
      {over ? <><Finish wars={wars} /><TitleShelf titles={titles} /></> : <><Head wars={wars} /><PlayFor wars={wars} /></>}
      <div className="a2-gh__grid2">
        <div className="a2-col" style={{ gap: 12, minWidth: 0 }}>
          <Climb wars={wars} />
          {!over && wars.objective && <Objective wars={wars} />}
        </div>
        <div className="a2-col" style={{ gap: 12, minWidth: 0 }}>
          {wars.me && <YourPart wars={wars} reload={reload} />}
          <Honours list={over ? wars.final!.honours : wars.honours} over={over} wars={wars} />
          {wars.mates.length > 0 && <Roll wars={wars} />}
          <Rules wars={wars} />
        </div>
      </div>
    </div>
  );
}

/* While the Wars run the room keeps itself current: it re-reads the tally whenever the game re-reads your state
   (after anything you do, and on its own every 20 seconds), when you come back to the tab, and never more often
   than every 6 seconds. So the number you just earned is on the board when you walk back in. */
function useLiveTally(on: boolean, reload: () => void) {
  const ref = useRef(reload);
  ref.current = reload;
  useEffect(() => {
    if (!on) return;
    let last = Date.now();
    let timer: number | null = null;
    const ask = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (useGame.getState().offline) return;
      const wait = Math.max(600, 6000 - (Date.now() - last));
      if (timer != null) return;
      timer = window.setTimeout(() => { timer = null; last = Date.now(); ref.current(); }, wait);
    };
    let prev = useGame.getState().state;
    const un = useGame.subscribe((s) => { if (s.state !== prev) { prev = s.state; ask(); } });
    window.addEventListener("focus", ask);
    return () => { un(); window.removeEventListener("focus", ask); if (timer != null) window.clearTimeout(timer); };
  }, [on]);
}

/* ───────── the head: which day of four, and the schedule ───────── */
function Head({ wars }: { wars: Wars }) {
  const of = wars.of ?? 4;
  const day = wars.day ?? 1;
  const left = Math.max(0, of - day);
  return (
    <Paper tone="solid" pad="flush" className="a2-wr-head">
      <div className="a2-wr-head__art" style={{ backgroundImage: "url(/assets/events/market_wars.png)" }}>
        <span className="a2-wr-head__day"><b>Day {day}</b><small>of {of}</small></span>
      </div>
      <div className="a2-wr-head__body">
        <h2>{wars.title}</h2>
        <p>{left === 0 ? "The last day. The final bell rings at tonight's close." : `${plural(left, "more day")} after today. Every star, errand and good call counts for your house.`}</p>
        <Schedule wars={wars} />
      </div>
    </Paper>
  );
}

/* ───────── what winning gets you, and when the bell rings ───────── */
function PlayFor({ wars }: { wars: Wars }) {
  const secs = useGame((s) => s.state?.world.secs_to_close ?? null);
  const left = Math.max(0, (wars.of ?? 4) - (wars.day ?? 1));
  const title = wars.rules.prizes.house?.title ?? "Champion of the Market Wars";
  const honours = wars.rules.prizes.honours.length ? wars.rules.prizes.honours : [
    { key: "best_rush", label: "Best rush", title: "Bell of the Wars" }, { key: "best_forecaster", label: "Best forecaster", title: "Oracle of the Wars" },
    { key: "best_steward", label: "Best steward", title: "Keeper of the Harbour" },
  ];
  return (
    <Paper tone="solid" className="a2-wr-prize">
      <div className="a2-wr-prize__art" aria-hidden="true">
        <Art className="a2-wr-prize__banner" src="/assets/shopkit/banner_wars.webp"
             fallback={<img className="a2-wr-prize__banner" src="/assets/ui/icon_banner_wars.png" alt="" />} />
        <Art className="a2-wr-prize__cup" src="/assets/rank/wars_champion.webp" />
      </div>
      <div className="a2-wr-prize__txt">
        <span className="a2-eyebrow">Playing for</span>
        <b>{title}</b>
        <span>Every member of the winning house hangs the Market Wars banner over their shop for the rest of term.</span>
        <ul className="a2-wr-prize__hon" aria-label="Honours for single merchants">
          {honours.map((h) => <li key={h.key}><img src={HONOUR_ART[h.key] ?? "/assets/ui/icon_medal.png"} alt="" /><span>{h.title}</span></li>)}
        </ul>
        <span className="a2-wr-prize__bell"><img src="/assets/ui/bell.png" alt="" />{bellLine(left, secs)}</span>
      </div>
    </Paper>
  );
}
/** When the last bell rings, in words a clock cannot get wrong: "tonight, in 5h 20m", "tomorrow night", "in 3 days". */
export function bellLine(daysAfter: number, secs: number | null): string {
  if (daysAfter <= 0) {
    const hm = secs != null && secs > 0 ? (secs >= 3600 ? `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m` : `${Math.max(1, Math.floor(secs / 60))}m`) : null;
    return hm ? `Final bell tonight, in ${hm}` : "Final bell at tonight's close";
  }
  return daysAfter === 1 ? "Final bell tomorrow night" : `Final bell in ${daysAfter} days, at the close`;
}

function Schedule({ wars }: { wars: Wars }) {
  if (!wars.schedule.length) return null;
  // Four days at most: a longer window (a stage set by hand) shows yesterday, today and the two after.
  let days = wars.schedule;
  if (days.length > 4) {
    const t = Math.max(0, days.findIndex((d) => d.state === "today"));
    const from = Math.max(0, Math.min(days.length - 4, t - 1));
    days = days.slice(from, from + 4);
  }
  return (
    <ol className="a2-wr-sched" aria-label="The days of the Wars">
      {days.map((s) => (
        <li key={s.day} className={cx("a2-wr-sched__d", `is-${s.state}`)}>
          <img src={SOURCE_ART[srcOfObjective(s.objective.key)] ?? "/assets/ui/icon_banner.png"} alt="" />
          <b>{s.state === "today" ? "Today" : `Day ${s.index}`}</b>
          <small>{s.objective.title}</small>
        </li>
      ))}
    </ol>
  );
}
const srcOfObjective = (key: string) => (key === "calls" ? "placed" : key);

/* ───────── the climb: six shields on six poles ───────── */
function Climb({ wars }: { wars: Wars }) {
  const wid = useGame((s) => s.wid);
  const final = wars.status === "over" && wars.final;
  const race: WarsHouse[] = useMemo(() => {
    if (wars.race.length) return wars.race;
    if (final) return final.standings.map((s) => ({ ...s.house, pos: s.pos, score: s.score, members: 0, days: [], met: 0, behind: 0, you: false }));
    return [];
  }, [wars, final]);
  const top = Math.max(1, ...race.map((h) => h.score));
  // Heights from a floor just under the last house, so a close race still looks like one (the numbers say the rest).
  const lo = Math.max(0, Math.min(...race.map((h) => h.score)) * 0.7);
  const heightOf = (score: number) => (top <= lo ? 1 : 0.1 + 0.9 * Math.max(0, score - lo) / (top - lo));
  const mine = race.find((h) => h.you) ?? null;
  const [pick, setPick] = useState<string | null>(null);
  const sel = race.find((h) => h.id === (pick ?? mine?.id)) ?? race[0];
  const [grown, setGrown] = useState(reducedMotion());
  const poleRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // The banners climb in from the ground; each lands with a tick, the leader with a bell.
  useEffect(() => {
    if (reducedMotion()) return;
    const t = window.setTimeout(() => setGrown(true), 80);
    // Sound only once the page has had a tap (the browser would refuse it anyway).
    const heard = (navigator as any).userActivation?.hasBeenActive !== false;
    const ticks = !heard ? [] : race.map((h, i) => window.setTimeout(() => sfx.play(h.pos === 1 ? "bell" : "tick", { n: i }), 380 + (race.length - h.pos) * 110 + 600));
    return () => { window.clearTimeout(t); ticks.forEach(window.clearTimeout); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [race.length]);

  // What your house gained since you last looked (this device remembers).
  const [gain, setGain] = useState(0);
  useEffect(() => {
    if (!mine) return;
    const k = keyFor(wid, `seen_${wars.firstDay ?? 0}`);
    const before = readNum(k);
    if (before != null && mine.score > before) {
      setGain(mine.score - before);
      window.setTimeout(() => {
        const el = poleRefs.current[mine.id];
        if (el) { fx.floatText({ at: el, text: `+${(mine.score - before).toLocaleString()}`, tone: "star" }); haptic("success"); }
      }, reducedMotion() ? 0 : 1700);
    }
    writeNum(k, mine.score);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine?.score]);

  if (!race.length) return null;
  return (
    <Paper tone="solid" className="a2-wr-climbcard">
      <div className="a2-gh__head"><div><h3>{final ? "The final tally" : "The race"}</h3>
        <p className="a2-gh__lede">{raceLine(race, mine)}
          {gain > 0 && <b className="a2-wr-gain"> +{gain.toLocaleString()} since you last looked.</b>}</p></div></div>
      <div className={cx("a2-wr-climb", grown && "is-grown")} role="list">
        {race.map((h) => {
          const frac = h.score > 0 ? heightOf(h.score) : 0;
          return (
            <button key={h.id} ref={(el) => { poleRefs.current[h.id] = el; }} type="button" role="listitem"
                    className={cx("a2-wr-pole", h.you && "is-you", h.id === sel?.id && "is-sel", h.pos === 1 && h.score > 0 && "is-lead")}
                    style={{ "--house": tintOf(h), "--h": grown ? Math.max(0.04, frac) : 0, "--d": `${(race.length - h.pos) * 110}ms` } as React.CSSProperties}
                    onClick={() => { sfx.play("page"); setPick(h.id); }} aria-pressed={h.id === sel?.id}
                    aria-label={`${h.name}, ${ordinal(h.pos)}, ${h.score} points${h.you ? ", your house" : ""}`}>
              <span className="a2-wr-pole__stick" aria-hidden="true" />
              <span className="a2-wr-pole__flag">
                {h.pos === 1 && h.score > 0 && <img className="a2-wr-pole__crown" src="/assets/ui/icon_trophy.png" alt="" />}
                <b className="a2-wr-pole__score">{h.score.toLocaleString()}</b>
                <Shield k={h.key} color={h.color} />
              </span>
              <span className="a2-wr-pole__foot"><em>{ordinal(h.pos)}</em><span>{h.short}</span>{h.you && <i>you</i>}</span>
            </button>
          );
        })}
      </div>
      {sel && (<>
        <div className="a2-wr-sel" key={sel.id} style={{ "--house": tintOf(sel) } as React.CSSProperties}>
          <Banner house={sel} size="sm" bare />
          <div className="a2-grow">
            <b>{sel.name}</b>
            <small>{cap1(standingText(warsStanding({ race }, sel.id)!))}{sel.members ? `, ${plural(sel.members, "merchant")}` : ""}{sel.met ? `, ${plural(sel.met, "objective")} met` : ""}</small>
          </div>
          {sel.days.length > 0 && (
            <span className="a2-wr-days" aria-label="Points each day">
              {sel.days.map((p, i) => <i key={i} style={{ height: `${Math.max(8, (p / Math.max(1, ...race.flatMap((r) => r.days))) * 100)}%` }} title={`Day ${i + 1}: ${p}`} />)}
            </span>
          )}
        </div>
        {sel.you && <Sum wars={wars} house={sel} />}
        {sel.you && wars.status === "active" && <Chase wars={wars} mine={sel} race={race} />}
      </>)}
    </Paper>
  );
}

/* ───────── how your house's score is made ───────── */
function Sum({ wars, house }: { wars: Wars; house: WarsHouse }) {
  if (!wars.mates.length) return null;
  const members = wars.mates.reduce((a, m) => a + m.points, 0);
  const bonus = house.met * wars.rules.bonusPerMember * Math.max(1, house.members);
  const mult = handicapOf(wars, house.members);
  const lift = Math.max(0, house.score - members - bonus);
  const parts = [
    { k: "m", label: wars.mates.length === 1 ? `${wars.mates[0].you ? "You" : wars.mates[0].merchant}` : "What members added", v: members },
    { k: "o", label: house.met === 1 ? "One objective met" : `${house.met} objectives met`, v: bonus },
    ...(lift > 0 ? [{ k: "h", label: "Small-house bonus", v: lift }] : []),
  ];
  return (
    <div className="a2-wr-sum" aria-label={`How ${house.short}'s ${house.score} points are made`}>
      <span className="a2-wr-sum__cap">How {house.short}'s {house.score.toLocaleString()} is made</span>
      <ol>
        {parts.map((p, i) => (
          <li key={p.k} className={`is-${p.k}`}>{i > 0 && <i aria-hidden="true">+</i>}<b>{p.v.toLocaleString()}</b><small>{p.label}</small></li>
        ))}
        <li className="is-eq"><i aria-hidden="true">=</i><b>{house.score.toLocaleString()}</b><small>{house.short}</small></li>
      </ol>
      {wars.mates.length > 1 && <p className="a2-wr-sum__who">{wars.mates.map((m) => `${m.you ? "You" : m.merchant} ${m.points.toLocaleString()}`).join(" + ")}</p>}
      <p className="a2-wr-sum__next">{wars.status === "over" ? "Every point counted until the final bell."
        : mult !== 1 ? `Your house is smaller than the largest, so every point you add counts ${fmtMult(mult)} for ${house.short}.`
          : `Every point you add goes straight onto ${house.short}'s score. Meeting today's objective adds ${(wars.objective?.bonus ?? bonus).toLocaleString()} more.`}</p>
    </div>
  );
}
/* ───────── what it takes: is the house ahead still catchable, and how ───────── */
/** The most one house can add in a day: every member at every cap, plus the day's objective. From the server's own rules. */
function dayMax(wars: Wars, h: WarsHouse): number {
  const each = wars.rules.sources.reduce((a, s) => a + s.points * s.cap, 0);
  const mult = handicapOf(wars, h.members);
  return Math.floor(Math.max(1, h.members) * each * mult) + Math.round(wars.rules.bonusPerMember * Math.max(1, h.members) * mult);
}
function Chase({ wars, mine, race }: { wars: Wars; mine: WarsHouse; race: WarsHouse[] }) {
  const o = wars.objective;
  const daysAfter = Math.max(0, (wars.of ?? 4) - (wars.day ?? 1));
  const when = daysAfter === 0 ? "before tonight's bell" : daysAfter === 1 ? "by tomorrow night" : `in the ${daysAfter + 1} days left`;
  const reach = wars.rules.sources.length ? dayMax(wars, mine) * (daysAfter + 1) : null;
  const mult = handicapOf(wars, mine.members);
  const bonus = o && !o.met ? o.bonus : 0;
  if (mine.pos <= 1) {
    const second = race.find((h) => h.pos === 2) ?? race[1];
    if (!second) return null;
    const lead = mine.score - second.score;
    const theirs = wars.rules.sources.length ? dayMax(wars, second) * (daysAfter + 1) : null;
    return (
      <div className="a2-wr-chase is-lead">
        <span className="a2-wr-chase__cap">A lead to defend</span>
        <p><b>{second.short} is {lead.toLocaleString()} behind.</b> {theirs != null && theirs <= lead ? `That is more than a house their size can add ${when}. Keep scoring and it is yours.` : `One met objective and a good day would close that, so ${bonus ? `take today's objective (+${bonus.toLocaleString()}) before they take theirs.` : "keep adding to it."}`}</p>
      </div>
    );
  }
  const ahead = race.find((h) => h.pos === mine.pos - 1) ?? race[Math.max(0, race.indexOf(mine) - 1)];
  const lead = race[0];
  if (!ahead || ahead.id === mine.id) return null;
  const gap = ahead.score - mine.score;
  const need = gap + 1;
  const rest = Math.max(0, need - bonus);
  const each = Math.ceil(rest / Math.max(0.01, mult) / Math.max(1, mine.members));
  const leadGap = lead.score - mine.score;
  const frac = need > 0 ? Math.min(1, bonus / need) : 0;
  return (
    <div className="a2-wr-chase">
      <span className="a2-wr-chase__cap">What it takes to pass {ahead.short}</span>
      <div className="a2-wr-chase__bar" role="img" aria-label={`${ahead.short} is ${gap} ahead${bonus ? `; today's objective is worth ${bonus}` : ""}`}>
        <i className="is-obj" style={{ width: `${frac * 100}%` }} />
        <b>{gap.toLocaleString()} ahead</b>
      </div>
      <p>{bonus >= need
        ? <><b>Today's objective alone would do it.</b> It is worth +{bonus.toLocaleString()} and {ahead.short} is {gap.toLocaleString()} in front, if they stand still.</>
        : <><b>{bonus ? `Today's objective (+${bonus.toLocaleString()}) and about ${each.toLocaleString()} more points from each of you` : `About ${each.toLocaleString()} more points from each of you`}</b>{mine.members > 1 ? `, all ${mine.members}` : ""}, if {ahead.short} stands still.</>}</p>
      {ahead.id !== lead.id && reach != null && (
        <p className="a2-wr-chase__top">{leadGap > reach
          ? `First place is out of reach now: ${lead.short} is ${leadGap.toLocaleString()} ahead, and the most ${mine.short} can add ${when} is about ${reach.toLocaleString()}.`
          : `First place is still open: ${lead.short} is ${leadGap.toLocaleString()} ahead, and ${mine.short} can add up to about ${reach.toLocaleString()} ${when}.`}</p>
      )}
      {ahead.id === lead.id && reach != null && leadGap > reach && <p className="a2-wr-chase__top">That is more than {mine.short} can add {when} (about {reach.toLocaleString()}), so it needs {lead.short} to stumble.</p>}
    </div>
  );
}

const fmtMult = (m: number) => `${(Math.round(m * 100) / 100).toLocaleString()} times`;

function raceLine(race: WarsHouse[], mine: WarsHouse | null): string {
  if (!race.length || race[0].score === 0) return "Nobody has scored yet. The first star of the Wars could be yours.";
  const level = race.filter((h) => h.score === race[0].score);
  if (!mine) return level.length > 1 ? `${level.map((h) => h.short).join(" and ")} are level at the top.` : `${race[0].short} leads.`;
  const st = warsStanding({ race }, mine.id);
  return st ? `${mine.short} is ${standingText(st)}.` : `${race[0].short} leads.`;
}
const cap1 = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/* ───────── today's house objective ───────── */
function Objective({ wars }: { wars: Wars }) {
  const go = useGame((s) => s.go);
  const setParams = useGame((s) => s.setParams);
  const o = wars.objective!;
  const where = WHERE[o.where];
  const pct = Math.min(1, o.progress / o.target);
  const art = SOURCE_ART[o.source] ?? "/assets/ui/icon_banner.png";
  return (
    <Paper tone={o.met ? "gold" : "solid"} className={cx("a2-wr-obj", o.met && "is-met")}>
      <div className="a2-wr-obj__head">
        <img src={art} alt="" />
        <div className="a2-grow">
          <span className="a2-eyebrow">Today's house objective</span>
          <h3>{o.title}</h3>
        </div>
        {o.met && <span className="a2-wr-stamp" role="img" aria-label="Met"><img src="/assets/ui/seal_gold.png" alt="" /><b>Met</b></span>}
      </div>
      <p className="a2-gh__lede">{o.blurb}</p>
      <div className="a2-wr-obj__meter">
        <Meter value={pct} max={1} tone={o.met ? "forest" : "gold"} size="lg" label={`${o.progress} of ${o.target} ${o.unit}`} />
        <span><b>{Math.min(o.progress, o.target).toLocaleString()}</b> / {o.target.toLocaleString()} {o.unit}</span>
      </div>
      <p className="a2-wr-obj__bonus">{o.met ? `Your house has the day's bonus: +${o.bonus.toLocaleString()} points.` : `Reach it together for a bonus of +${o.bonus.toLocaleString()} points.`}</p>
      {!o.met && where && (where.place === "guild"
        ? <Btn variant="gold" block shine onClick={() => setParams({ room: "errands" })}>To today's errands</Btn>
        : <Btn variant="gold" block shine onClick={() => go(where.place)}>Off to {where.label}</Btn>)}
    </Paper>
  );
}

/* ───────── what you have added ───────── */
function YourPart({ wars, reload }: { wars: Wars; reload: () => void }) {
  const go = useGame((s) => s.go);
  const setParams = useGame((s) => s.setParams);
  const me = wars.me!;
  const over = wars.status === "over";
  // Errands score for the house when they are collected (the chest), not when they are done: say so, with the way there.
  const errs = useLoad(async () => ({ v: over ? null : await getErrands().catch(() => null) }), [me.today, over]);
  const waiting = errs.data?.v ? errs.data.v.items.filter((e) => e.done && !e.collected).length : 0;
  const errPts = wars.rules.sources.find((s) => s.key === "errands")?.points ?? me.sources.find((s) => s.key === "errands")?.points ?? 0;
  const errRow = me.sources.find((s) => s.key === "errands");
  const room = errRow ? Math.max(0, errRow.cap - errRow.units) : waiting;
  const scoreable = Math.min(waiting, room);
  return (
    <Paper tone="solid" className="a2-wr-me">
      <div className="a2-wr-me__head">
        <div className="a2-grow">
          <span className="a2-eyebrow">What you have added</span>
          <div className="a2-wr-me__pts"><RollNumber value={me.points} /><small>points</small></div>
          <p className="a2-small" style={{ margin: 0 }}>
            {!me.counts ? "You are visiting, so your points do not count for a house." : me.houseRank ? `${ordinal(me.houseRank)} of ${me.houseOf} in House ${me.house?.short ?? ""}` : ""}
          </p>
        </div>
        {!over && <div className="a2-wr-me__today"><b>+{me.today.toLocaleString()}</b><small>today</small></div>}
        <button type="button" className="a2-wr-refresh" onClick={() => { sfx.play("tick"); reload(); }} aria-label="Read the tally again"><Icon.refresh size={18} /></button>
      </div>
      {!over && me.counts && <YourShot wars={wars} />}
      {!over && me.sources.length > 0 && (
        <ul className="a2-wr-src">
          {me.sources.map((s) => {
            const full = s.units >= s.cap;
            const w = WHERE[s.where];
            return (
              <li key={s.key} className={cx(full && "is-full")}>
                <img src={SOURCE_ART[s.key] ?? "/assets/fx/star.webp"} alt="" />
                <div className="a2-grow">
                  <b>{s.label}</b>
                  <span className="a2-wr-src__bar"><Meter value={Math.min(1, s.units / Math.max(1, s.cap))} max={1} tone={full ? "forest" : "gold"} label={`${s.units} of ${s.cap} ${s.unit} today`} /><small>{s.units}/{s.cap}</small></span>
                </div>
                {full ? <em className="a2-wr-src__pts is-full">+{s.points}</em>
                  : w ? <button type="button" className="a2-wr-src__go" onClick={() => (w.place === "guild" ? setParams({ room: "errands" }) : go(w.place))} aria-label={`${s.label}: go to ${w.place === "guild" ? "today's errands" : w.label}`}><em>+{s.points}</em><Icon.chevron size={16} /></button>
                    : <em className="a2-wr-src__pts">+{s.points}</em>}
              </li>
            );
          })}
        </ul>
      )}
      {!over && me.counts && scoreable > 0 && (
        <div className="a2-wr-collect" role="status">
          <img src="/assets/ui/seal_gold.png" alt="" />
          <span className="a2-grow"><b>{plural(waiting, "errand")} done, not yet counted.</b> Errands score when you collect them from the notice board{errPts ? `: +${(scoreable * errPts).toLocaleString()} for ${me.house?.short ?? "your house"}` : ""}.</span>
          <Btn variant="gold" size="sm" onClick={() => { sfx.play("page"); setParams({ room: "errands" }); }}>Collect</Btn>
        </div>
      )}
      {!over && <p className="a2-small" style={{ margin: "8px 0 0", color: "var(--ink3)" }}>Each line counts up to its cap a day, so no single trick wins it.</p>}
    </Paper>
  );
}

/* ───────── your shot today: one number to aim at, and a meter that moves as you play ─────────
   The target is your share of what it takes to pass the house in front (the same sum as "What it takes"), counted
   from what you have already added today. When that is more than today still holds for you, it says so and names
   what is open, and who is close behind. */
function YourShot({ wars }: { wars: Wars }) {
  const me = wars.me!;
  const mine = wars.race.find((h) => h.you);
  if (!mine) return null;
  const pts = (key: string) => wars.rules.sources.find((s) => s.key === key)?.points ?? 0;
  // What is still open to you today, leaving renown out (nobody earns 120 renown in a day).
  const open = me.sources.filter((s) => s.key !== "renown" && s.units < s.cap).map((s) => ({ ...s, left: s.cap - s.units, worth: (s.cap - s.units) * pts(s.key) })).filter((s) => s.worth > 0);
  const openPts = open.reduce((a, s) => a + s.worth, 0);
  const best = [...open].sort((a, b) => b.worth - a.worth)[0];
  const mult = handicapOf(wars, mine.members);
  const o = wars.objective;
  const bonus = o && !o.met ? o.bonus : 0;
  const ahead = mine.pos > 1 ? wars.race.find((h) => h.pos === mine.pos - 1) ?? null : null;
  const below = wars.race.find((h) => h.pos === mine.pos + 1) ?? null;
  const last = (wars.of ?? 4) - (wars.day ?? 1) <= 0;
  const mates = mine.members > 2 ? "your housemates do the same" : mine.members === 2 ? "your housemate does the same" : "";
  let need = 0, head: React.ReactNode, sub = "";
  if (!ahead) {
    const lead = below ? mine.score - below.score : 0;
    need = below ? Math.max(5, Math.ceil(Math.min(openPts || 20, 30) / 5) * 5) : 0;
    head = below ? <>Add <b>{need}</b> today to hold {below.short} off. They are {lead.toLocaleString()} behind.</> : <>Every point today widens the lead.</>;
  } else {
    const gap = ahead.score - mine.score + 1;
    need = Math.max(1, Math.ceil(Math.max(0, gap - bonus) / Math.max(0.01, mult) / Math.max(1, mine.members)));
    if (gap <= bonus) { need = Math.max(5, Math.min(openPts || 10, 10)); head = <>Meet today's objective and {mine.short} passes {ahead.short}. Add <b>{need}</b> to make it stick.</>; }
    else if (need <= Math.max(openPts, 10)) head = <>Put <b>{need}</b> more on the board today and {mine.short} passes {ahead.short}{bonus ? ", with today's objective" : ""}{mates ? `, if ${mates}` : ""}.</>;
    else {
      const far = need;
      need = Math.max(5, openPts);
      head = <>{ahead.short} is {(gap - 1).toLocaleString()} ahead, about {far.toLocaleString()} from each of you. {last ? "Tonight" : "Today"} holds <b>{openPts}</b> more for you: take it{last ? "" : ", and tomorrow counts too"}.</>;
    }
    if (below && mine.score - below.score <= Math.max(30, openPts)) sub = `${below.short} is ${(mine.score - below.score).toLocaleString()} behind you.`;
  }
  const goal = me.today + need;
  return (
    <div className="a2-wr-shot" aria-label="Your shot today">
      <span className="a2-wr-shot__cap">Your shot today</span>
      <p className="a2-wr-shot__head">{head}</p>
      <div className="a2-wr-shot__bar">
        <Meter value={Math.min(me.today, goal)} max={Math.max(1, goal)} tone="gold" size="lg" label={`${me.today} of ${goal} points today`} />
        <span><b><RollNumber value={me.today} /></b> / {goal.toLocaleString()}</span>
      </div>
      <p className="a2-wr-shot__sub">
        {best ? <>Still open today: <b>{best.label.toLowerCase()}</b>, up to +{best.worth} ({best.left} more at +{pts(best.key)} each{best.key === "stars" ? "; stars come from happy sales in a row, so one rush earns a few at most" : ""}).</> : <>You have taken everything today holds. Renown still counts, a point each.</>}
        {sub ? ` ${sub}` : ""}
      </p>
    </div>
  );
}

/* ───────── the three individual honours ───────── */
const HONOUR_ART: Record<string, string> = { best_rush: "/assets/ui/bell.png", best_forecaster: "/assets/ui/feather_3.png", best_steward: "/assets/ui/stamp_fish.png" };
const HONOUR_HOW: Record<string, string> = {
  best_rush: "The most stars in a single rush.", best_forecaster: "The most calls right at Pip's Roost.", best_steward: "The most fish put back at the Docks.",
};
/** What would take an honour off whoever leads it: a personal target that does not depend on your house. */
const beatLine = (key: string, v: number) =>
  key === "best_rush" ? `Beat ${v} ${v === 1 ? "star" : "stars"} in one rush and it is yours.`
    : key === "best_forecaster" ? `${v + 1} ${v + 1 === 1 ? "call" : "calls"} right would take it.`
      : key === "best_steward" ? `${v + 1} fish put back would take it.` : `Beat ${v} and it is yours.`;
function Honours({ list, over, wars }: { list: WarsHonour[]; over: boolean; wars: Wars }) {
  const keys = wars.rules.prizes.honours.length ? wars.rules.prizes.honours : [
    { key: "best_rush", label: "Best rush", title: "Bell of the Wars" }, { key: "best_forecaster", label: "Best forecaster", title: "Oracle of the Wars" },
    { key: "best_steward", label: "Best steward", title: "Keeper of the Harbour" },
  ];
  return (
    <Paper tone="solid" className="a2-wr-hon">
      <div className="a2-gh__head"><div><h3>{over ? "Honours of the Wars" : "Honours up for grabs"}</h3>
        <p className="a2-gh__lede">{over ? "Named at the final bell, for the whole class." : "Three titles for single merchants, whatever their house."}</p></div></div>
      <ul>
        {keys.map((k) => {
          const h = list.find((x) => x.key === k.key);
          return (
            <li key={k.key} className={cx("a2-wr-hon__row", h?.you && "is-you")}>
              <span className="a2-wr-hon__art"><img src={HONOUR_ART[k.key] ?? "/assets/ui/icon_medal.png"} alt="" /></span>
              <div className="a2-grow">
                <span className="a2-wr-hon__lbl">{k.label}<i>{k.title}</i></span>
                {h ? (
                  <span className="a2-wr-hon__who"><Portrait name={h.merchant} src={portraitUrl(h.portrait)} size={26} /><b>{h.you ? "You" : h.merchant}</b><small>{h.value.toLocaleString()} {h.value === 1 ? singular(h.unit) : h.unit}</small></span>
                ) : <span className="a2-wr-hon__none">{HONOUR_HOW[k.key] ?? "Nobody yet."} Nobody holds it yet.</span>}
                {h && !over && !h.you && wars.me?.counts && <span className="a2-wr-hon__beat">{beatLine(k.key, h.value)}</span>}
              </div>
              {h && !over && <Tag tone={h.you ? "forest" : "gold"}>{h.you ? "Yours so far" : "Leading"}</Tag>}
            </li>
          );
        })}
      </ul>
    </Paper>
  );
}

/* ───────── your house's roll ───────── */
function Roll({ wars }: { wars: Wars }) {
  const house = wars.me?.house;
  return (
    <Paper tone="solid" className="a2-gh-roll" style={{ "--house": tintOf(house) } as React.CSSProperties}>
      <div className="a2-gh-roll__head">
        {house && <Banner house={house} size="sm" bare />}
        <div className="a2-grow"><h3>{house ? house.name : "Your house"}</h3><p className="a2-small">Who has added what</p></div>
      </div>
      <ul className="a2-gh-people">
        {wars.mates.map((m) => (
          <li key={m.id} className={cx("a2-gh-person", m.you && "is-you")}>
            <Portrait name={m.merchant} src={portraitUrl(m.portrait)} size={40} />
            <div className="a2-gh-person__who"><b><span>{m.merchant}</span>{m.you && <i className="a2-gh-youtag">you</i>}</b><small><span>{m.shop}</span></small></div>
            <div className="a2-gh-person__val">{m.points.toLocaleString()}{wars.status === "active" && <small>+{m.today} today</small>}</div>
          </li>
        ))}
      </ul>
    </Paper>
  );
}

/* ───────── the rules ───────── */
export function Rules({ wars, open }: { wars: Wars | null; open?: boolean }) {
  const lines = wars?.rules.lines ?? [];
  const sources = wars?.rules.sources ?? [];
  return (
    <Paper tone="solid" className="a2-wr-rules">
      <details open={open}>
        <summary onClick={() => sfx.play("page")}><img src="/assets/ui/icon_book.png" alt="" /><span className="a2-grow">How the Wars are scored</span><Icon.chevron size={18} /></summary>
        <ul className="a2-gh-terms" style={{ marginTop: 10 }}>{lines.map((l, i) => <li key={i}><span>{i + 1}</span><span>{l}</span></li>)}</ul>
        {sources.length > 0 && (
          <table className="a2-wr-table">
            <thead><tr><th>What you do</th><th>Points</th><th>Counts a day</th></tr></thead>
            <tbody>{sources.map((s) => <tr key={s.key}><td><img src={SOURCE_ART[s.key] ?? "/assets/fx/star.webp"} alt="" />{s.label}</td><td>{s.points} each</td><td>up to {s.cap}</td></tr>)}</tbody>
          </table>
        )}
        {wars?.handicap?.note && <p className="a2-gh-fine" style={{ marginTop: 10 }}>{wars.handicap.note}</p>}
        <p className="a2-small" style={{ margin: "10px 0 0", color: "var(--ink3)" }}>The Wars are for glory and a banner. They never touch a grade.</p>
      </details>
    </Paper>
  );
}

/* ───────── after the final bell ───────── */
function Finish({ wars }: { wars: Wars }) {
  const wid = useGame((s) => s.wid);
  const f = wars.final!;
  const champ = f.champion;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = keyFor(wid, `final_${f.day}`);
    if (readNum(k)) return;
    writeNum(k, 1);
    const t = window.setTimeout(() => {
      if ((navigator as any).userActivation?.hasBeenActive !== false) { sfx.play("fanfare"); haptic("success"); }
      if (f.won) fx.confetti(); else if (ref.current) fx.burst({ at: ref.current, n: 18, kind: "confetti" });
    }, 500);
    return () => window.clearTimeout(t);
  }, [wid, f.day, f.won]);
  return (
    <Paper tone={f.won ? "gold" : "solid"} className={cx("a2-wr-fin", f.won && "is-won")} style={{ "--house": tintOf(champ) } as React.CSSProperties}>
      <div className="a2-wr-fin__art" ref={ref}>
        <span className="a2-wr-fin__rays" aria-hidden="true" />
        <Art className="a2-wr-fin__cup" src={f.champions.length > 1 ? "/assets/rank/wars_shared.webp" : "/assets/rank/wars_champion.webp"} />
        {(f.champions.length ? f.champions : champ ? [champ] : []).slice(0, 3).map((c) => <span key={c.id || c.key} className="a2-wr-fin__shield"><Shield k={c.key} color={c.color} /></span>)}
      </div>
      <span className="a2-eyebrow">The final bell has rung</span>
      <h2>{f.champions.length > 1 ? `${f.champions.map((c) => c.name).join(" and ")} share the crown` : champ ? `${champ.name} wins the Market Wars` : "The Market Wars are over"}</h2>
      {champ && <p className="a2-wr-fin__score">{champ.score.toLocaleString()} points</p>}
      <p className="a2-gh__lede">{f.won
        ? `You are a ${f.title}. The Market Wars Banner is yours: hang it over your shop in Dress.`
        : f.champions.length > 1 ? `A dead heat. Every member of ${f.champions.map((c) => c.short).join(" and ")} hangs the Market Wars Banner and takes the title ${f.title}.`
          : `Every member of ${champ?.short ?? "the winning house"} hangs the Market Wars Banner and takes the title ${f.title}.`}</p>
      {f.won && <div className="a2-row" style={{ justifyContent: "center", gap: 8, flexWrap: "wrap" }}><Tag tone="gold">{f.title}</Tag><Tag tone="forest">Market Wars Banner</Tag></div>}
      {!f.won && <HouseBest wars={wars} />}
    </Paper>
  );
}

/** For a house that did not win: where it finished, and who carried it. Something to show for fifth place. */
function HouseBest({ wars }: { wars: Wars }) {
  const house = wars.me?.house;
  const f = wars.final;
  if (!house || !f || !wars.mates.length) return null;
  const row = f.standings.find((s) => (s.house.id && s.house.id === house.id) || s.house.key === house.key);
  const top = [...wars.mates].sort((a, b) => b.points - a.points)[0];
  if (!row || !top || top.points <= 0) return null;
  const total = wars.mates.reduce((a, m) => a + m.points, 0);
  return (
    <div className="a2-wr-best" style={{ "--house": tintOf(house) } as React.CSSProperties}>
      <Shield k={house.key} color={house.color} />
      <Portrait name={top.merchant} src={portraitUrl(top.portrait)} size={40} />
      <span className="a2-grow">
        <b>{house.short} finished {ordinal(row.pos)} with {row.score.toLocaleString()}</b>
        <span>{top.you ? `You were ${house.short}'s top scorer: ${top.points.toLocaleString()} of the ${total.toLocaleString()} its members added.` : `${top.merchant} led the house with ${top.points.toLocaleString()}${wars.me ? `, and you added ${wars.me.points.toLocaleString()}` : ""}.`}</span>
      </span>
    </div>
  );
}

/* ───────── before the Wars: a teaser for the Houses room ───────── */
export function WarsTeaser({ wars, week }: { wars: Wars | null; week: number }) {
  const starts = wars?.starts;
  return (
    <Paper tone="solid" pad="flush" className="a2-wr-head is-tease">
      <div className="a2-wr-head__art" style={{ backgroundImage: "url(/assets/events/market_wars.png)" }}>
        {starts && <span className="a2-wr-head__day"><b>{starts.inDays}</b><small>{starts.inDays === 1 ? "day to go" : "days to go"}</small></span>}
      </div>
      <div className="a2-wr-head__body">
        <h2>The Market Wars</h2>
        <p>{starts ? `The houses race for four days from day ${starts.day}.` : week >= 7 ? "Four days of racing between the houses. The Guild rings the start at a close." : "In week 7 the six houses race for four days."} What members do scores: renown, rush stars, errands, forecasts called right and fish put back. Coppers do not score.</p>
      </div>
    </Paper>
  );
}

/** "calls right" -> "call right", "stars" -> "star", "fish" stays: the server's units are plural. */
function singular(unit: string): string {
  const [head, ...rest] = unit.split(" ");
  const one = /(ss|sh|fish)$/.test(head) || !head.endsWith("s") ? head : head.slice(0, -1);
  return [one, ...rest].join(" ");
}
