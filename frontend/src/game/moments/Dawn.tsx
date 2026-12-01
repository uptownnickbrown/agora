/* DAWN: the reveal of what happened overnight, one card per tap. It renders
   whatever sections the report carries (see model.normalizeDawn): the till,
   the works, your stalls, price movers, worth and standing, the headline,
   yesterday's forecast, and today's errands. Counts roll, rows arrive one at
   a time, and money earned overnight flies to the purse. */
import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../../api";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../juice";
import { Art, Btn, cx, Eyebrow, GoodIcon, Icon, Portrait, Tag } from "../../ui";

import { dawnCards, portraitUrl } from "../model";
import { useGame } from "../store";
import type { DawnReport, DawnSale, Moment } from "../types";
import { MomentCtx, MomentFrame } from "./MomentStage";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toLocaleString()}`;

function Row({ i, icon, main, sub, val, tone, className }: {
  i: number; icon?: React.ReactNode; main: React.ReactNode; sub?: React.ReactNode;
  val?: React.ReactNode; tone?: "up" | "down"; className?: string;
}) {
  return (
    <div className={cx("a2-d-row", className)} style={{ "--i": i } as React.CSSProperties}>
      {icon}
      <div className="a2-d-row__main">{main}{sub && <small>{sub}</small>}</div>
      {val != null && <div className={cx("a2-d-row__val", tone && `is-${tone}`)}>{val}</div>}
    </div>
  );
}

function SaleRow({ s, i, verb }: { s: DawnSale; i: number; verb: "to" | "from" }) {
  return (
    <Row i={i} icon={s.portrait && s.who
           ? <Portrait name={s.who} src={portraitUrl(s.portrait)} size={34} />
           : <GoodIcon good={s.good} size={34} />}
         main={<>{s.qty} {s.good}{s.who ? ` ${verb} ${s.who}` : ""}</>}
         sub={`${s.price.toLocaleString()} each`}
         val={<>{verb === "to" ? "+" : "−"}{(s.qty * s.price).toLocaleString()}</>}
         tone={verb === "to" ? "up" : "down"} />
  );
}

/** A big total that rolls up, then throws its coins at the purse. */
function Total({ label, value, rows }: { label: string; value: number; rows: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [go, setGo] = useState(false);
  useEffect(() => {
    const wait = reducedMotion() ? 0 : 350 + rows * 140;
    const t = window.setTimeout(() => {
      setGo(true);
      if (value > 0) { sfx.play("ching"); fx.coins({ from: ref.current, amount: value, to: "purse", quiet: true }); }
    }, wait);
    return () => window.clearTimeout(t);
  }, [value, rows]);
  return (
    <div className="a2-d-total" ref={ref}>
      <span>{label}</span>
      <b><img src="/assets/ui/coin.png" alt="" /><RollNumber value={go ? value : 0} from={0} duration={900} /></b>
    </div>
  );
}

function OpenCard({ r }: { r: DawnReport }) {
  useEffect(() => { sfx.play("dawn"); }, []);
  const still = reducedMotion();
  return (
    <div className="a2-dawn-open">
      <motion.div className="a2-dawn-open__eyebrow" initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.7 }}>
        {r.week != null ? `Week ${r.week} · ` : ""}a new morning
      </motion.div>
      <motion.h1 className="a2-dawn-open__title" initial={still ? false : { opacity: 0, y: 24, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                 transition={{ delay: 0.9, type: "spring", stiffness: 220, damping: 20 }}>
        Day {r.day}
      </motion.h1>
      <motion.p className="a2-dawn-open__sub" initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.5 }}>
        {r.effort
          ? <>You wake with <b>{r.effort.now} effort</b>{r.effort.gained ? ` (+${r.effort.gained} at dawn)` : ""}{r.effort.wasted ? `. ${r.effort.wasted} spilled over the cap overnight.` : "."}</>
          : "The town was busy while you slept."}
      </motion.p>
    </div>
  );
}

function TillCard({ r }: { r: NonNullable<DawnReport["till"]> }) {
  const walked = r.walked ?? [];
  const lost = walked.reduce((n, w) => n + (w.n ?? 1), 0);
  const quote = walked.find((w) => w.why)?.why;
  return (
    <div className="a2-m-card__pad">
      <Eyebrow>Your shop, overnight</Eyebrow>
      <h2>{r.sales.length ? "The till was ringing" : "A quiet night at the shop"}</h2>
      {r.sales.length > 0 && (
        <div className="a2-d-rows">{r.sales.slice(0, 5).map((s, i) => <SaleRow key={i} s={s} i={i} verb="to" />)}</div>
      )}
      <Total label="In the till this morning" value={r.total} rows={Math.min(5, r.sales.length)} />
      {(lost > 0 || r.turnedAway) && (
        <p className="a2-d-note">
          {lost > 0 && <><b>{lost} walked away.</b>{quote ? ` "${quote}" ` : " "}</>}
          {r.turnedAway ? <><b>{r.turnedAway} found bare shelves.</b> Stock up before you sleep.</> : null}
        </p>
      )}
    </div>
  );
}

function WorksCard({ r }: { r: NonNullable<DawnReport["works"]> }) {
  const idle = r.items.filter((w) => w.idle || !w.made).length;
  return (
    <div className="a2-m-card__pad">
      <Eyebrow>Your works</Eyebrow>
      <h2>{idle === r.items.length ? "The works stood still" : "The works kept working"}</h2>
      <div className="a2-d-rows">
        {r.items.slice(0, 6).map((w, i) => {
          const isIdle = !!w.idle || !w.made;
          return (
            <Row key={i} i={i} className={isIdle ? "is-idle" : undefined}
                 icon={w.good ? <GoodIcon good={w.good} size={34} /> : undefined}
                 main={isIdle ? `${w.name} sat idle` : `${w.name} made ${w.made} ${w.good ?? ""}`}
                 sub={isIdle ? (w.idle ?? "Nothing to work with") : w.upkeep ? `Upkeep ${w.upkeep}` : undefined}
                 val={isIdle ? <Tag tone="terra">Idle</Tag> : <>+{w.made}</>} tone={isIdle ? undefined : "up"} />
          );
        })}
      </div>
      {r.upkeep ? <p className="a2-d-note">Upkeep and wages came to <b>{r.upkeep.toLocaleString()} coppers</b>.</p> : null}
    </div>
  );
}

function StallsCard({ r }: { r: NonNullable<DawnReport["stalls"]> }) {
  const returned = r.returned ?? [];
  const bought = r.bought ?? [];
  return (
    <div className="a2-m-card__pad">
      <Eyebrow>Yesterday at the Market</Eyebrow>
      <h2>{r.sold.length ? "Your goods found buyers" : bought.length ? "What you brought home" : "The stalls came home"}</h2>
      <div className="a2-d-rows">
        {r.sold.slice(0, 4).map((s, i) => <SaleRow key={`s${i}`} s={s} i={i} verb="to" />)}
        {bought.slice(0, 3).map((s, i) => <SaleRow key={`b${i}`} s={s} i={r.sold.length + i} verb="from" />)}
        {returned.slice(0, 3).map((x, i) => (
          <Row key={`r${i}`} i={r.sold.length + bought.length + i} className="is-idle"
               icon={<GoodIcon good={x.good} size={34} />}
               main={`${x.qty} ${x.good} came back unsold`} sub="Back in your pack"
               val={<Tag>Unsold</Tag>} />
        ))}
      </div>
      {r.earned > 0 && <Total label="Earned at the Market" value={r.earned} rows={Math.min(4, r.sold.length)} />}
    </div>
  );
}

function MoversCard({ r }: { r: NonNullable<DawnReport["movers"]> }) {
  return (
    <div className="a2-m-card__pad">
      <Eyebrow>At the close</Eyebrow>
      <h2>Prices on the move</h2>
      <div className="a2-d-rows">
        {r.items.slice(0, 5).map((m, i) => {
          const up = m.to >= m.from;
          const pct = m.from > 0 ? Math.round(((m.to - m.from) / m.from) * 100) : 0;
          return (
            <Row key={i} i={i} icon={<GoodIcon good={m.good} size={34} />}
                 main={<>{m.name ?? cap(m.good)} {m.from} to {m.to}</>}
                 sub={m.holding ? `You hold ${m.holding}${m.effect ? `: ${signed(m.effect)} to your worth` : ""}` : "None in your pack"}
                 val={<>{up ? <Icon.up /> : <Icon.down />}{Math.abs(pct)}%</>} tone={up ? "up" : "down"} />
          );
        })}
      </div>
    </div>
  );
}

function StandingCard({ r, who }: { r: NonNullable<DawnReport["standing"]>; who: string }) {
  const rivals = r.rivals ?? [];
  const ahead = rivals.filter((x) => x.ahead), behind = rivals.filter((x) => !x.ahead);
  const passed = r.passed ?? [], passedBy = r.passedBy ?? [];
  const honours = r.honours ?? [];
  useEffect(() => { const t = window.setTimeout(() => sfx.play((r.placeDelta ?? 0) > 0 ? "success" : "chime"), 500); return () => window.clearTimeout(t); }, [r.placeDelta]);
  let i = 0;
  return (
    <div className="a2-m-card__pad">
      <Eyebrow>Worth and standing</Eyebrow>
      <div className="a2-d-worth">
        <div className="a2-d-worth__main">
          <b><img src="/assets/ui/coin.png" alt="" /><RollNumber value={r.netWorth} from={r.netWorth - (r.delta ?? 0)} duration={1100} /></b>
          <span>
            Net worth
            {r.delta != null && <>{" · "}<em className={r.delta >= 0 ? "a2-up" : "a2-down"}>{signed(r.delta)}</em>{" since yesterday"}</>}
          </span>
        </div>
        {r.place != null && (
          <div className="a2-d-worth__place">
            <div className="a2-d-place">{ordinal(r.place)}</div>
            {r.of != null && <small>of {r.of}</small>}
            {r.placeDelta ? <Tag tone={r.placeDelta > 0 ? "sage" : "terra"}>{r.placeDelta > 0 ? `Up ${r.placeDelta}` : `Down ${Math.abs(r.placeDelta)}`}</Tag> : null}
          </div>
        )}
      </div>
      <div className="a2-d-rows">
        {passed.slice(0, 2).map((name) => (
          <Row key={`p${name}`} i={i++} icon={<Portrait name={name} size={34} />} main={`You passed ${name}`} val={<Icon.up />} tone="up" />
        ))}
        {passedBy.slice(0, 2).map((name) => (
          <Row key={`q${name}`} i={i++} icon={<Portrait name={name} size={34} />} main={`${name} passed you`} sub="Worth a visit to their shop" val={<Icon.down />} tone="down" />
        ))}
        {ahead.slice(-1).map((x) => (
          <Row key={`a${x.name}`} i={i++} icon={<Portrait name={x.name} src={x.portrait || undefined} size={34} />}
               main={x.name} sub={x.gap != null ? `${x.gap.toLocaleString()} ahead of you` : "Just ahead"} val={x.netWorth.toLocaleString()} />
        ))}
        {rivals.length > 0 && <Row i={i++} className="is-you" icon={<Portrait name={who} size={34} />} main={who} sub="That's you" val={r.netWorth.toLocaleString()} />}
        {behind.slice(0, 1).map((x) => (
          <Row key={`b${x.name}`} i={i++} icon={<Portrait name={x.name} src={x.portrait || undefined} size={34} />}
               main={x.name} sub={x.gap != null ? `${x.gap.toLocaleString()} behind you` : "On your heels"} val={x.netWorth.toLocaleString()} />
        ))}
        {r.house && (
          <Row i={i++} icon={<span className="a2-d-crest" style={{ background: r.house.color }} />}
               main={r.house.name} sub={r.house.place != null ? `${ordinal(r.house.place)}${r.house.of ? ` of ${r.house.of}` : ""} among the Houses` : undefined}
               val={r.house.placeDelta ? (r.house.placeDelta > 0 ? <Icon.up /> : <Icon.down />) : undefined}
               tone={r.house.placeDelta ? (r.house.placeDelta > 0 ? "up" : "down") : undefined} />
        )}
      </div>
      {(r.renownGained || honours.length > 0) && (
        <p className="a2-d-note">
          {r.renownGained ? <>+{r.renownGained} renown yesterday{r.rank ? `, ${r.rank}` : ""}. </> : null}
          {honours.length > 0 && <>Honours: {honours.map((h) => h.name).join(", ")}.</>}
        </p>
      )}
    </div>
  );
}

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

function HeadlineCard({ r }: { r: NonNullable<DawnReport["headline"]> }) {
  useEffect(() => { sfx.play("page"); }, []);
  return (
    <>
      {r.art && <Art className="a2-m-card__art" src={`/assets/events/${r.art}.png`} />}
      <div className="a2-m-card__pad">
        <Eyebrow>The Crier</Eyebrow>
        <h2>{r.title}</h2>
        {r.body && <p>{r.body}</p>}
      </div>
    </>
  );
}

function ForecastCard({ r }: { r: NonNullable<DawnReport["forecast"]> }) {
  useEffect(() => { if (r.correct != null) { const t = window.setTimeout(() => sfx.play(r.correct ? "success" : "sad"), 450); return () => window.clearTimeout(t); } }, [r.correct]);
  return (
    <div className="a2-m-card__pad">
      <Eyebrow>You called it yesterday</Eyebrow>
      <h2 className="is-sm">{r.prompt}</h2>
      <div className="a2-d-rows">
        {r.yours && <Row i={0} main="Your call" val={r.yours} />}
        {r.actual && <Row i={1} main="What happened" val={r.actual} tone={r.correct == null ? undefined : r.correct ? "up" : "down"} />}
      </div>
      {r.correct != null && <Tag tone={r.correct ? "sage" : "terra"} className="a2-d-verdict">{r.correct ? "Called it" : "Not this time"}</Tag>}
      {r.note && (
        <div className="a2-m-means"><img src="/assets/pip/pip_talking.png" alt="" /><div><b>Pip says</b><span>{r.note}</span></div></div>
      )}
    </div>
  );
}

function ErrandsCard({ r, teaser }: { r: DawnReport["errands"]; teaser: DawnReport["teaser"] }) {
  const items = r ?? [];
  return (
    <div className="a2-m-card__pad">
      <Eyebrow>Today</Eyebrow>
      <h2>{items.length ? `${items.length === 3 ? "Three" : items.length} errands` : "Coming up"}</h2>
      {items.length > 0 && (
        <div className="a2-d-rows">
          {items.slice(0, 3).map((e, i) => (
            <Row key={e.id} i={i}
                 icon={<span className={cx("a2-errand", e.done && "is-done")} style={{ width: "auto", minHeight: 0, padding: 0 }}><span className="a2-errand__tick"><Icon.check /></span></span>}
                 main={e.title} sub={e.detail}
                 val={e.reward != null ? <Tag tone="gold">{typeof e.reward === "number" ? `+${e.reward}` : e.reward}</Tag> : undefined} />
          ))}
        </div>
      )}
      {items.length > 0 && <p className="a2-d-note">Tick all of them and the Guild leaves a chest.</p>}
      {teaser && (
        <div className="a2-m-means">
          <img src="/assets/pip/pip_wink.png" alt="" onError={(e) => { (e.target as HTMLImageElement).src = "/assets/pip/pip_talking.png"; }} />
          <div><b>Word around town</b><span>{teaser.title}{teaser.detail ? `. ${teaser.detail}` : ""}</span></div>
        </div>
      )}
    </div>
  );
}

export function DawnMoment({ m, ctx }: { m: Extract<Moment, { kind: "dawn" }>; ctx: MomentCtx }) {
  const r = m.report;
  const cards = dawnCards(r);
  const [at, setAt] = useState(0);
  const last = at >= cards.length - 1;
  const still = reducedMotion();

  const finish = () => {
    // Tell the server the report has been seen, when it keeps track (v2).
    const { wid, state, refresh, offline } = useGame.getState();
    if (wid && state?.dawn != null && !offline) {
      api.maybe("POST", `/worlds/${wid}/dawn/seen`, r.closedDay != null ? { day: r.closedDay } : undefined)
        .then(() => refresh()).catch(() => {});
    }
    ctx.done();
  };
  const next = () => {
    if (last) { finish(); return; }
    haptic("tap");
    sfx.play("page");
    setAt((n) => n + 1);
  };
  useEffect(() => { ctx.bind(next); });

  const card = cards[at];
  return (
    <MomentFrame ctx={{ ...ctx, done: finish }} dots={cards.length} at={at} skip={!last}
                 foot={<Btn variant="gold" size="lg" shine={last} onClick={next}>{last ? "Start the day" : at === 0 ? "See the night's news" : "Next"}</Btn>}>
      <div className="a2-dawn-bg" data-dim={card === "open" ? undefined : ""} />
      <AnimatePresence mode="wait">
        {card === "open" ? (
          <motion.div key="open" className="a2-dawn-open-wrap" exit={{ opacity: 0, transition: { duration: 0.2 } }}>
            <OpenCard r={r} />
          </motion.div>
        ) : (
          <motion.div key={card} className="a2-m-card" onClick={(e) => e.stopPropagation()}
                      initial={still ? false : { opacity: 0, x: 60, rotate: 2 }}
                      animate={{ opacity: 1, x: 0, rotate: 0 }}
                      exit={still ? { opacity: 0 } : { opacity: 0, x: -60, rotate: -2, transition: { duration: 0.16 } }}
                      transition={{ type: "spring", stiffness: 320, damping: 28 }}>
            {card === "till" && r.till && <TillCard r={r.till} />}
            {card === "works" && r.works && <WorksCard r={r.works} />}
            {card === "stalls" && r.stalls && <StallsCard r={r.stalls} />}
            {card === "movers" && r.movers && <MoversCard r={r.movers} />}
            {card === "standing" && r.standing && <StandingCard r={r.standing} who={ctx.who} />}
            {card === "headline" && r.headline && <HeadlineCard r={r.headline} />}
            {card === "forecast" && r.forecast && <ForecastCard r={r.forecast} />}
            {card === "errands" && <ErrandsCard r={r.errands} teaser={r.teaser} />}
          </motion.div>
        )}
      </AnimatePresence>
    </MomentFrame>
  );
}
