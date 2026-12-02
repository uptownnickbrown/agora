/* DAWN: the reveal of what happened overnight, one card per tap. It renders
   whatever sections the report carries (see model.normalizeDawn): the till,
   the works, your stalls, price movers, worth and standing, the headline,
   yesterday's forecast, and today's errands. Counts roll, rows arrive one at
   a time, and money earned overnight flies to the purse. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../../api";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../juice";
import { Art, Btn, cx, Eyebrow, GoodIcon, Icon, Portrait, Tag } from "../../ui";

import { dawnCards, dawnSections, firstMove, mergedLines, FirstMove, portraitUrl, standingsOf } from "../model";
import { placeDef } from "../places";
import { useGame } from "../store";
import { Lighthouse } from "../town/Lighthouse";
import type { DawnCart, DawnHouse, DawnProject, DawnReport, DawnSale, DawnWars, Moment } from "../types";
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

/** A big total that rolls up. When some of it is new to the purse (`onLand`), the coins fly there and the purse
    counts them in; money the player already watched arrive just stands as a figure. */
function Total({ label, value, rows, onLand, quiet }: { label: string; value: number; rows: number; onLand?: (from: Element | null) => void; quiet?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [go, setGo] = useState(false);
  const land = useRef(onLand);
  land.current = onLand;
  useEffect(() => {
    const wait = reducedMotion() ? 0 : 350 + rows * 140;
    let tick = 0, done = 0;
    const t = window.setTimeout(() => {
      setGo(true);
      if (value <= 0) return;
      // Counting up: a tick per beat, climbing in pitch, then the ching and the coins fly.
      if (!reducedMotion() && !quiet) {
        let n = 0;
        tick = window.setInterval(() => { sfx.play("coin", { n: Math.min(9, n++) }); if (n > 9) window.clearInterval(tick); }, 90);
      }
      done = window.setTimeout(() => { land.current?.(ref.current); }, reducedMotion() ? 0 : 950);
    }, wait);
    return () => { window.clearTimeout(t); window.clearInterval(tick); window.clearTimeout(done); };
  }, [value, rows, quiet]);
  return (
    <div className={cx("a2-d-total", quiet && "is-quiet")} ref={ref}>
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
      <motion.div className="a2-dawn-open__eyebrow" initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 }}>
        {r.week != null ? `Week ${r.week} · ` : ""}a new morning
      </motion.div>
      <motion.h1 className="a2-dawn-open__title" initial={still ? false : { opacity: 0, y: 24, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                 transition={{ delay: 0.7, type: "spring", stiffness: 220, damping: 20 }}>
        Day {r.day}
      </motion.h1>
      <motion.p className="a2-dawn-open__sub" initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.1 }}>
        {r.effort
          ? <>You wake with <b>{r.effort.now} effort</b>{r.effort.gained ? ` (+${r.effort.gained} at dawn)` : ""}{r.effort.wasted ? `. ${r.effort.wasted} spilled over the cap overnight.` : "."}</>
          : "The town was busy while you slept."}
      </motion.p>
    </div>
  );
}

type Pay = (kind: "till" | "stalls", from: Element | null) => void;

/** Yesterday at the shop. The rush was watched landing in the purse, so it is named and left alone; what the
    shelves sold after dark is the new money, and that is what rolls in. */
/** What the night did to the purse, line by line: the shelves in, the rent, the works' upkeep and the soot levy out,
    and one figure for the lot. A morning that only shows the gains reads as a purse that leaks. */
function NightLedger({ rep }: { rep: DawnReport }) {
  const sootRule = useGame((s) => (s.state?.world.conditions ?? []).find((c) => c.kind === "soot_levy") as { per_unit?: number } | undefined);
  const till = rep.till, works = rep.works;
  const overnight = till ? till.overnight ?? till.total : 0;
  const rent = till?.rent?.coins ?? 0;
  const upkeep = works?.upkeep ?? 0;
  const soot = works?.smogTax ?? 0;
  const ran = !!works?.items.some((w) => (w.made ?? 0) > 0);
  // The levy was taken but this server does not say how much: name it, and do not pretend the sum is exact.
  const sootUnknown = !soot && ran && !!sootRule;
  if (!rent && !upkeep && !soot && !sootUnknown) return null;
  const made = (works?.items ?? []).filter((w) => w.made && w.good).map((w) => `${w.made} ${w.good}`);
  const net = rep.night ? rep.night.after - rep.night.before : overnight - rent - upkeep - soot;
  const exact = !!rep.night || !sootUnknown;
  return (
    <div className="a2-d-ledger" aria-label="What the night did to your purse">
      <span className="a2-d-ledger__eyebrow">The night, all told</span>
      <div className="a2-d-ledger__row"><span>The shelves sold while you slept</span><b className="is-up">+{overnight.toLocaleString()}</b></div>
      {rent > 0 && <div className="a2-d-ledger__row"><span>Rent{till?.rent?.front ? ` for the ${till.rent.front}` : ""}</span><b className="is-down">−{rent.toLocaleString()}</b></div>}
      {upkeep > 0 && (
        <div className="a2-d-ledger__row">
          <span>Upkeep and wages at your works{made.length ? <small>They made {made.slice(0, 4).join(", ")}{made.length > 4 ? " and more" : ""}.</small> : null}</span>
          <b className="is-down">−{upkeep.toLocaleString()}</b>
        </div>
      )}
      {soot > 0 && <div className="a2-d-ledger__row"><span>Soot levy on your smoke</span><b className="is-down">−{soot.toLocaleString()}</b></div>}
      {sootUnknown && <div className="a2-d-ledger__row"><span>Soot levy on your smoke<small>{sootRule?.per_unit ? `${sootRule.per_unit} coppers a measure, taken with the upkeep.` : "Taken with the upkeep."}</small></span><b className="is-down">paid</b></div>}
      <div className="a2-d-ledger__row is-net">
        <span>{exact ? "Your purse since the bell" : "Your purse since the bell, before the soot levy"}</span>
        <b className={net >= 0 ? "is-up" : "is-down"}>{signed(net)}</b>
      </div>
    </div>
  );
}

function TillCard({ r, rep, also = [], pay, fresh, onShop, max = 5 }: { r: NonNullable<DawnReport["till"]>; rep?: DawnReport; also?: string[]; pay: Pay; fresh: number; onShop?: () => void; max?: number }) {
  // Bare shelves this morning: whoever came by after the last sale found nothing to buy. A dear tag is not why.
  const bare = useGame((s) => (s.signals.shop?.shelves ? s.signals.shop.shelves.every((x) => x.qty <= 0) : !!s.state?.badges?.shop_empty));
  const walked = r.walked ?? [];
  const lost = walked.reduce((n, w) => n + (w.n ?? 1), 0);
  const named = walked.filter((w) => w.who).slice(0, 2);
  const quote = walked.find((w) => w.why && !w.who)?.why;
  const split = r.rush != null && r.rush > 0;
  const overnight = r.overnight ?? r.total;
  const [all, setAll] = useState(false);
  const rows = all ? r.sales : r.sales.slice(0, max);
  return (
    <>
      <Eyebrow>Your shop</Eyebrow>
      <h2>{split ? (overnight > 0 ? "The shelves kept selling" : "A quiet night after the rush") : r.sales.length ? "The till was ringing" : "A quiet night at the shop"}</h2>
      {rows.length > 0 && (
        <div className="a2-d-rows">{rows.map((s, i) => <SaleRow key={i} s={s} i={i} verb="to" />)}</div>
      )}
      {r.sales.length > rows.length && <More n={r.sales.length - rows.length} onClick={() => setAll(true)} what="sales" />}
      {split && (
        <div className="a2-d-rush">
          <img src="/assets/ui/bell.png" alt="" />
          <span>Yesterday's rush took <b>{r.rush!.toLocaleString()}</b>{r.rushTips ? <> ({r.rushTips} in tips)</> : null} at the counter. That was banked on the spot, so it is not counted again here.</span>
        </div>
      )}
      <Total label={split ? "While you slept" : "Your shop took, since yesterday morning"} value={split ? overnight : r.total}
             rows={Math.min(max, r.sales.length)} quiet={fresh <= 0} onLand={(el) => pay("till", el)} />
      {rep ? <NightLedger rep={rep} /> : r.rent && (
        <div className="a2-d-rent">
          <img src="/assets/places/shop.png" alt="" />
          <span>Rent{r.rent.front ? ` for the ${r.rent.front}` : ""}, taken at the close</span>
          <b>−{r.rent.coins.toLocaleString()}</b>
        </div>
      )}
      {r.rent?.short ? <p className="a2-d-note">Your purse came up {r.rent.short} short of the {r.rent.due} rent, and the landlord let the rest go.</p> : null}
      {named.map((w, i) => (
        <div key={i} className="a2-d-walker">
          <Portrait name={w.who!} src={portraitUrl(w.portrait)} size={34} />
          <span><b>{w.who}</b> looked at your {w.good ?? "shelf"}{w.price ? ` at ${w.price}` : ""} and {w.went ? `went to ${w.went}` : "walked on"}.{w.why ? ` "${w.why}"` : ""}</span>
        </div>
      ))}
      {(lost > 0 || r.turnedAway) && (
        <p className="a2-d-note">
          {lost > 0 && (bare && !r.turnedAway && !quote
            ? <><b>{lost} came by and found {r.sales.length ? "the shelf bare after that" : "the shelf bare"}.</b> Nothing was left to sell them. Stock up before the bell. </>
            : <><b>{lost} looked and walked on.</b>{quote ? ` "${quote}" ` : " "}{!r.turnedAway && "There was still stock on the shelf, so a tag that is too dear is the likely reason. "}</>)}
          {r.turnedAway ? <><b>{r.turnedAway} found bare shelves.</b> Stock up before you sleep. </> : null}
          {onShop && <button type="button" className="a2-d-link" onClick={onShop}>{bare ? "Stock your shelves" : "Look over your shelves"}</button>}
        </p>
      )}
      {also.length > 0 && <p className="a2-d-note">{also.join(" ")}</p>}
    </>
  );
}

function More({ n, onClick, what }: { n: number; onClick: () => void; what: string }) {
  return <button type="button" className="a2-d-more" onClick={(e) => { e.stopPropagation(); sfx.play("tap"); onClick(); }}>Show {n} more {what}</button>;
}

function WorksCard({ r, max = 6 }: { r: NonNullable<DawnReport["works"]>; max?: number }) {
  const idle = r.items.filter((w) => w.idle || !w.made).length;
  return (
    <>
      <Eyebrow>Your works</Eyebrow>
      <h2>{idle === r.items.length ? "The works stood still" : "The works kept working"}</h2>
      <div className="a2-d-rows">
        {r.items.slice(0, max).map((w, i) => {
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
      {r.upkeep ? <p className="a2-d-note">Upkeep and wages came to <b>{r.upkeep.toLocaleString()} coppers</b>{r.smogTax ? <>, and the soot levy to <b>{r.smogTax.toLocaleString()}</b></> : null}, taken from your purse at the close.</p> : null}
    </>
  );
}

function StallsCard({ r, pay, fresh, max = 4 }: { r: NonNullable<DawnReport["stalls"]>; pay: Pay; fresh: number; max?: number }) {
  const returned = r.returned ?? [];
  const bought = r.bought ?? [];
  const [all, setAll] = useState(false);
  const sold = all ? r.sold : r.sold.slice(0, max);
  const spent = r.spent ?? bought.reduce((n, x) => n + x.qty * x.price, 0);
  return (
    <>
      <Eyebrow>Yesterday at the Market, during the day</Eyebrow>
      <h2>{r.sold.length ? "Your goods found buyers" : bought.length ? "What you brought home" : "The stalls came home"}</h2>
      <div className="a2-d-rows">
        {sold.map((s, i) => <SaleRow key={`s${i}`} s={s} i={i} verb="to" />)}
        {bought.slice(0, all ? 99 : 2).map((s, i) => <SaleRow key={`b${i}`} s={s} i={sold.length + i} verb="from" />)}
        {returned.slice(0, 3).map((x, i) => (
          <Row key={`r${i}`} i={sold.length + bought.length + i} className="is-idle"
               icon={<GoodIcon good={x.good} size={34} />}
               main={`${x.qty} ${x.good} came back unsold`} sub="Back in your pack"
               val={<Tag>Unsold</Tag>} />
        ))}
      </div>
      {r.sold.length > sold.length && <More n={r.sold.length - sold.length} onClick={() => setAll(true)} what="sales" />}
      {r.earned > 0 && <Total label={fresh > 0 ? "Sold at the Market since you last looked" : "Sold at the Market during the day"} value={r.earned} rows={Math.min(max, r.sold.length)} quiet={fresh <= 0} onLand={(el) => pay("stalls", el)} />}
      {r.earned > 0 && fresh <= 0 && <p className="a2-d-note">These were yesterday's trades, during the day. The coppers were in your purse before the bell.</p>}
      {spent > 0 && r.earned > 0 && <p className="a2-d-note">You also spent <b>{spent.toLocaleString()}</b> buying, so the day's trading came to {signed(r.earned - spent)}.</p>}
    </>
  );
}

/** A move in coppers and in percent. A 7-copper good moving by 1 is 14%, which
    sounds wild and means little: for cheap goods the coppers lead. */
function Move({ from, to }: { from: number; to: number }) {
  const up = to >= from;
  const diff = Math.abs(to - from);
  const pct = from > 0 ? Math.round((diff / from) * 100) : 0;
  const cheap = Math.max(from, to) < 40;
  return (
    <span className="a2-d-move">
      {up ? <Icon.up /> : <Icon.down />}
      <b>{cheap ? `${diff} ${diff === 1 ? "copper" : "coppers"}` : `${pct}%`}</b>
      {cheap && pct >= 5 && <small>{pct}%</small>}
    </span>
  );
}

function MoversCard({ r, max = 5 }: { r: NonNullable<DawnReport["movers"]>; max?: number }) {
  const [all, setAll] = useState(false);
  // What you hold comes first: those are the moves that changed your worth.
  const items = [...r.items].sort((a, b) => Math.abs(b.effect ?? 0) - Math.abs(a.effect ?? 0));
  const shown = all ? items : items.slice(0, max);
  return (
    <>
      <Eyebrow>At the close</Eyebrow>
      <h2>Prices on the move</h2>
      <div className="a2-d-rows">
        {shown.map((m, i) => {
          const up = m.to >= m.from;
          return (
            <Row key={i} i={i} icon={<GoodIcon good={m.good} size={34} />}
                 main={<>{m.name ?? cap(m.good)} {m.from} to {m.to}</>}
                 sub={m.holding ? `You hold ${m.holding}${m.effect ? `: ${signed(m.effect)} to your worth` : ""}` : "None in your pack"}
                 val={<Move from={m.from} to={m.to} />} tone={up ? "up" : "down"} />
          );
        })}
      </div>
      {items.length > shown.length && <More n={items.length - shown.length} onClick={() => setAll(true)} what="prices" />}
    </>
  );
}

/** Who you passed and who passed you, as a ladder that reshuffles in front of
    you: the order it was yesterday, then everyone slides to where they are now. */
function Race({ r, who }: { r: NonNullable<DawnReport["standing"]>; who: string }) {
  const signals = useGame((s) => s.signals);
  const myFace = useGame((s) => s.state?.player.portrait);
  const faces = React.useMemo(() => new Map(standingsOf(signals).map((x) => [x.merchant, x.portrait])), [signals]);
  const passed = (r.passed ?? []).slice(0, 2), passedBy = (r.passedBy ?? []).slice(0, 2);
  const [after, setAfter] = useState(reducedMotion());
  useEffect(() => {
    if (reducedMotion()) return;
    const t = window.setTimeout(() => {
      setAfter(true);
      sfx.play("whoosh");
      haptic(passed.length >= passedBy.length ? "success" : "tick");
    }, 1100);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  type Seat = { id: string; name: string; you?: boolean; dir?: "up" | "down" };
  const before: Seat[] = [...passed.map((n) => ({ id: n, name: n })), { id: "you", name: who, you: true }, ...passedBy.map((n) => ({ id: n, name: n }))];
  const now: Seat[] = [...passedBy.map((n) => ({ id: n, name: n, dir: "up" as const })), { id: "you", name: who, you: true }, ...passed.map((n) => ({ id: n, name: n, dir: "down" as const }))];
  const seats = after ? now : before;
  const base = (r.place ?? seats.length) - (after ? passedBy.length : passed.length);
  return (
    <div className="a2-d-rows a2-d-race" role="list">
      {seats.map((x, i) => (
        <motion.div key={x.id} layout role="listitem" className={cx("a2-d-row", x.you && "is-you")}
                    transition={{ type: "spring", stiffness: 260, damping: 26 }}>
          <span className="a2-d-race__pos">{ordinal(Math.max(1, base + i))}</span>
          <Portrait name={x.name} src={portraitUrl(x.you ? myFace : faces.get(x.name))} size={34} />
          <div className="a2-d-row__main">{x.you ? `${x.name} (you)` : x.name}
            {after && !x.you && <small>{x.dir === "up" ? "Passed you in the night" : "You passed them"}</small>}
          </div>
          {after && !x.you && <div className={cx("a2-d-row__val", x.dir === "up" ? "is-down" : "is-up")}>{x.dir === "up" ? <Icon.down /> : <Icon.up />}</div>}
        </motion.div>
      ))}
    </div>
  );
}

function StandingCard({ r, who }: { r: NonNullable<DawnReport["standing"]>; who: string }) {
  const rivals = r.rivals ?? [];
  const ahead = rivals.filter((x) => x.ahead), behind = rivals.filter((x) => !x.ahead);
  const passed = r.passed ?? [], passedBy = r.passedBy ?? [];
  const honours = r.honours ?? [];
  useEffect(() => { const t = window.setTimeout(() => sfx.play((r.placeDelta ?? 0) > 0 ? "success" : "chime"), 500); return () => window.clearTimeout(t); }, [r.placeDelta]);
  const near = useGame((s) => s.state?.player.standing);
  let i = 0;
  return (
    <>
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
      {(passed.length > 0 || passedBy.length > 0) && <Race r={r} who={who} />}
      <div className="a2-d-rows">
        {ahead.slice(-1).map((x) => (
          <Row key={`a${x.name}`} i={i++} icon={<Portrait name={x.name} src={x.portrait || undefined} size={34} />}
               main={x.name} sub={x.gap != null ? `${x.gap.toLocaleString()} ahead of you` : "Just ahead"} val={x.netWorth.toLocaleString()} />
        ))}
        {rivals.length > 0 && passed.length === 0 && passedBy.length === 0 && <Row i={i++} className="is-you" icon={<Portrait name={who} size={34} />} main={who} sub="That's you" val={r.netWorth.toLocaleString()} />}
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
      {rivals.length === 0 && (near?.ahead || near?.behind) && (
        <p className="a2-d-note a2-d-near">
          {near.ahead && <span><Icon.up /><b>{near.ahead.merchant}</b> is {near.ahead.gap.toLocaleString()} ahead of you.</span>}
          {near.behind && <span><Icon.down /><b>{near.behind.merchant}</b> is {near.behind.gap.toLocaleString()} behind.</span>}
        </p>
      )}
      {(r.renownGained || honours.length > 0) && (
        <p className="a2-d-note">
          {r.renownGained ? <>+{r.renownGained} renown yesterday{r.rank ? `, ${r.rank}` : ""}. </> : null}
          {honours.length > 0 && <>Honours: {honours.map((h) => h.name).join(", ")}.</>}
        </p>
      )}
    </>
  );
}

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

function HeadlineCard({ r, compact }: { r: NonNullable<DawnReport["headline"]>; compact?: boolean }) {
  useEffect(() => { if (!compact) sfx.play("page"); }, [compact]);
  return (
    <>
      {r.art && <Art className={compact ? "a2-lg-art" : "a2-m-card__art"} src={`/assets/events/${r.art}.png`} />}
      <div className={compact ? "a2-lg-pad" : "a2-m-card__pad"}>
        <Eyebrow>The Crier</Eyebrow>
        <h2>{r.title}</h2>
        {r.body && <p>{r.body}</p>}
        {r.means && (
          <div className="a2-m-means"><img src="/assets/pip/pip_talking.png" alt="" /><div><b>What this means for you</b><span>{r.means}</span></div></div>
        )}
        {r.over && r.over.length > 0 && <p className="a2-d-force"><b>Over since yesterday:</b> {r.over.join(", ")}. Prices will drift back.</p>}
        {r.still && r.still.length > 0 && <p className="a2-d-force"><b>Still in force:</b> {r.still.join(" · ")}</p>}
      </div>
    </>
  );
}

/** A house crest in its colour, with the house's first letter. */
function Crest({ h, size = 30 }: { h: DawnHouse; size?: number }) {
  return <span className="a2-d-crest a2-d-crest--lettered" style={{ background: h.color, width: size, height: size * 1.13 }}>{(h.short ?? h.name.replace(/^House\s+/, "")).charAt(0)}</span>;
}

/** The Market Wars, the morning after a tournament day: the race as bars that grow, the house objective, what you
    scored, and today's objective. The last morning crowns the champion. */
function WarsCard({ r, compact }: { r: DawnWars; compact?: boolean }) {
  const won = r.final && r.won;
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (r.final) { sfx.play(won ? "fanfare" : "chime"); if (won && !compact) fx.confetti(); }
      else sfx.play("bell");
    }, 420);
    return () => window.clearTimeout(t);
  }, [r.final, won, compact]);
  const max = Math.max(1, ...r.race.map((h) => h.score ?? 0));
  const mine = r.house ?? r.race.find((h) => h.you) ?? null;
  const title = r.opening ? "The Market Wars begin today"
    : r.final ? ((r.champions?.length ?? 0) > 1 ? `${r.champions!.map((h) => h.name).join(" and ")} share the crown` : r.champion ? `${r.champion.name} wins the Market Wars` : "The Market Wars are over")
    : mine?.pos === 1 ? `${mine.name} leads the Wars`
    : mine ? `${mine.name}: ${ordinal(mine.pos ?? 1)} after day ${r.index}` : `Day ${r.index} of the Market Wars`;
  const today = r.opening ? r.objective : r.next;
  return (
    <>
      <Eyebrow>{r.opening ? "The Guild posts the rules" : r.final ? "The final bell" : r.of > 0 && r.of <= 7 ? `The Market Wars · day ${r.index} of ${r.of}` : `The Market Wars · day ${r.index}`}</Eyebrow>
      <h2>{title}</h2>
      {won && <p className="a2-d-won"><img src="/assets/ui/icon_banner.png" alt="" />Your house takes the Market Wars Banner{r.title ? ` and the title ${r.title}` : ""}.</p>}
      {r.race.length > 0 && (
        <div className="a2-d-race2" role="list" aria-label="The race between the houses">
          {r.race.slice(0, compact ? 6 : 6).map((h, i) => (
            <div key={h.name} role="listitem" className={cx("a2-d-race2__row", h.you && "is-you", r.final && i === 0 && "is-champ")} style={{ "--i": i } as React.CSSProperties}>
              <span className="a2-d-race2__pos">{h.pos ?? i + 1}</span>
              <Crest h={h} size={24} />
              <span className="a2-d-race2__name" aria-label={h.you ? `${h.short ?? h.name}, your house` : undefined}>{h.short ?? h.name}</span>
              <span className="a2-d-race2__bar"><i style={{ width: `${Math.max(4, ((h.score ?? 0) / max) * 100)}%`, background: h.color }} /></span>
              <span className="a2-d-race2__score">{(h.score ?? 0).toLocaleString()}{h.dayScore ? <small>+{h.dayScore}</small> : null}</span>
            </div>
          ))}
        </div>
      )}
      {!r.opening && !r.final && r.objective && (
        <div className={cx("a2-d-obj", r.objective.met ? "is-met" : "is-missed")}>
          <span className="a2-d-obj__stamp">{r.objective.met ? "Objective met" : "Objective missed"}</span>
          <span><b>{r.objective.title}</b>{r.objective.met && r.objective.bonus ? ` earned your house +${r.objective.bonus}.` : r.objective.met ? "." : ". The bonus went begging."}</span>
        </div>
      )}
      {r.me && r.me.points > 0 && !r.final && (
        <p className="a2-d-note">You scored <b>{r.me.points} points</b> for your house{r.me.sources.length ? `: ${r.me.sources.map((s) => `${s.units} ${s.label.toLowerCase()}`).join(", ")}` : ""}.</p>
      )}
      {r.me && r.me.points === 0 && !r.opening && !r.final && <p className="a2-d-note">Nothing of yours scored yesterday. Renown, rush stars, errands, good calls and fish put back all count.</p>}
      {r.final && r.honours.length > 0 && (
        <div className="a2-d-rows">
          {r.honours.slice(0, 3).map((h, i) => (
            <Row key={h.label} i={i} className={h.you ? "is-you" : undefined}
                 icon={<Portrait name={h.merchant ?? h.label} src={portraitUrl(h.portrait)} size={34} />}
                 main={<>{h.merchant ?? "Nobody"}{h.you ? " (you)" : ""}</>}
                 sub={`${h.label}${h.title ? `: ${h.title}` : ""}`} val={h.value != null ? `${h.value} ${h.unit ?? ""}`.trim() : undefined} />
          ))}
        </div>
      )}
      {today && !r.final && (
        <div className="a2-m-means">
          <img src="/assets/ui/icon_banner.png" alt="" />
          <div><b>Today: {today.title}</b><span>{today.blurb ?? "Reach it together and your house earns a bonus."}</span></div>
        </div>
      )}
    </>
  );
}

/** The lighthouse fund: the drawing fills to where the fund stands, and the morning's news about it. */
function ProjectCard({ r, onGive }: { r: DawnProject; onGive?: () => void }) {
  const [shown, setShown] = useState(reducedMotion() ? r.pct : Math.max(0, r.pct - (r.day.coins / Math.max(1, r.target)) * 100));
  useEffect(() => {
    if (reducedMotion()) return;
    const t = window.setTimeout(() => { setShown(r.pct); if (r.day.coins > 0) sfx.play("coins"); if (r.news === "lit") sfx.play("fanfare"); }, 600);
    return () => window.clearTimeout(t);
  }, [r.pct, r.day.coins, r.news]);
  const short = r.name.replace(/^The\s+/i, "").toLowerCase();
  const title = r.news === "announced" ? `The town wants a ${short}`
    : r.news === "funded" ? "The fund is full!"
    : r.news === "lit" ? `The ${short} is lit`
    : r.news === "failed" ? "The fund fell short"
    : `The ${short} fund: ${r.pct}%`;
  const open = !r.lit && r.news !== "failed" && r.news !== "funded" && r.pct < 100;
  return (
    <>
      <Eyebrow>{r.name}</Eyebrow>
      <div className="a2-d-proj">
        <Lighthouse pct={shown} lit={r.lit} size={78} />
        <div className="a2-d-proj__txt">
          <h2>{title}</h2>
          <p className="a2-d-proj__sum"><b>{r.raised.toLocaleString()}</b> of {r.target.toLocaleString()} coppers{open && r.daysLeft != null ? `, ${r.daysLeft === 0 ? "closing tonight" : `${r.daysLeft} ${r.daysLeft === 1 ? "day" : "days"} left`}` : ""}</p>
          <span className="a2-d-proj__meter"><i style={{ width: `${shown}%` }} /></span>
        </div>
      </div>
      <p className="a2-d-note">
        {r.day.coins > 0 ? <><b>{r.day.givers} {r.day.givers === 1 ? "merchant" : "merchants"} gave {r.day.coins.toLocaleString()}</b> yesterday{r.day.mine ? `, ${r.day.mine.toLocaleString()} of it yours` : ""}. </> : r.news ? null : <>Nobody gave yesterday. </>}
        {r.refund > 0 && <><b>{r.refund.toLocaleString()} coppers came home</b> to your purse. </>}
        {r.given > 0 && !r.refund ? <>You have given {r.given.toLocaleString()} in all.{r.founder ? " The largest gift in town." : r.patron ? " A fair share and then some." : ""} </> : null}
        {r.given === 0 && open && "Anyone may give, nobody has to, and the light shines on every shop alike."}
      </p>
      {(r.news === "announced" || r.lit) && r.effects.length > 0 && (
        <ul className="a2-d-proj__fx">{r.effects.map((e) => <li key={e}><Icon.check />{e}</li>)}</ul>
      )}
      {open && onGive && <Btn variant="paper" block onClick={(e: React.MouseEvent) => { e.stopPropagation(); onGive(); }}>Give to the fund</Btn>}
    </>
  );
}

const VERDICT: Record<string, string> = { steel: "Nerves of steel", judged: "Well judged", early: "A touch early", snatched: "Snatched away", nobody: "Nobody bit" };

function Stars({ n }: { n: number }) {
  return <span className="a2-d-stars" aria-label={`${n} of 3 stars`}>{[0, 1, 2].map((i) => <img key={i} src="/assets/ui/icon_star.png" alt="" className={i < n ? "is-on" : undefined} />)}</span>;
}

/** Yesterday at the Auction Ring: your carts with their stars, and who won the others. */
function RingCard({ r }: { r: { carts: DawnCart[] } }) {
  const mine = r.carts.filter((c) => c.rang);
  const best = [...mine].sort((a, b) => b.stars - a.stars)[0];
  const title = best && best.took > 0 ? `You ${best.kind === "sell" ? "sold" : "grabbed"} ${best.took} ${best.goodName?.toLowerCase() ?? best.good}${best.host ? ` ${best.kind === "sell" ? "to" : "off"} ${best.host.name}` : ""}`
    : mine.length ? "Your carts got away" : "Who won the carts";
  return (
    <>
      <Eyebrow>Yesterday at the Auction Ring</Eyebrow>
      <h2>{title}</h2>
      <div className="a2-d-rows">
        {r.carts.map((c, i) => {
          const who = c.rang ? "You" : c.ringer?.name ?? "A classmate";
          const verb = c.kind === "sell" ? "sold" : "took";
          const others = c.takers.filter((t) => !t.mine).slice(0, 2);
          // the server says "nobody" when the ringer took nothing, even if a rival dealt: that was holding back
          const verdict = c.took === 0 && c.verdict === "nobody" && others.length ? "Held back" : VERDICT[c.verdict ?? ""];
          const main = c.took > 0
            ? <>{who} {verb} {c.took} {(c.goodName ?? c.good).toLowerCase()}{c.price ? ` at ${c.price}` : ""}</>
            : <>{who}: {verdict?.toLowerCase() ?? "no deal"} on {(c.goodName ?? c.good).toLowerCase()}</>;
          const sub = [c.host ? `${c.kind === "sell" ? "Called by" : "Cart of"} ${c.host.name}` : null,
                       others.length ? `${others.map((t) => `${t.name} at ${t.price}`).join(", ")}` : null].filter(Boolean).join(" · ");
          return (
            <Row key={c.id ?? i} i={i} className={c.rang ? "is-you" : undefined}
                 icon={c.rang ? <GoodIcon good={c.good} size={34} /> : <Portrait name={who} src={portraitUrl(c.ringer?.portrait)} size={34} />}
                 main={main} sub={sub || undefined}
                 val={c.took > 0 ? <Stars n={c.stars} /> : <Tag>{verdict ?? "Gone"}</Tag>} />
          );
        })}
      </div>
    </>
  );
}

/** Bell tokens handed over yesterday: each one rings an extra rush. */
function TokenLine({ t }: { t: NonNullable<DawnReport["tokens"]> }) {
  const n = t.granted.reduce((s, g) => s + g.n, 0);
  const why: Record<string, string> = { streak: "your streak", rank_up: "a new rank", chest: "the Guild's chest", dev: "the playtest kit" };
  const from = Array.from(new Set(t.granted.map((g) => why[g.reason] ?? "the town"))).join(" and ");
  return (
    <div className="a2-d-also__row a2-d-tokenrow">
      <img src="/assets/ui/bell.png" alt="" />
      <div><b>{n === 1 ? "A bell token" : `${n} bell tokens`} from {from}</b>
        <span>Each rings one extra rush at your shop.{t.held != null ? ` You hold ${t.held}${t.cap ? ` of ${t.cap}` : ""}.` : ""}</span></div>
    </div>
  );
}

/** Tell the Roost this result has been opened, so it does not put a second seal on it. */
function markCallSeen(day: number | undefined) {
  const pid = useGame.getState().state?.player.id;
  if (!pid || day == null) return;
  try {
    const k = `a2_call_seen_${pid}`;
    if ((Number(localStorage.getItem(k)) || 0) < day) localStorage.setItem(k, String(day));
  } catch { /* private mode */ }
}

/** Yesterday's forecast. Your own call arrives sealed: break the wax to see whether it held. A day you did
    not call shows how the class did instead, with a way to call today's. */
function ForecastCard({ r, opened, onOpen, onCallToday }: { r: NonNullable<DawnReport["forecast"]>; opened: boolean; onOpen: () => void; onCallToday?: () => void }) {
  const satOut = r.called === false || (r.called == null && !r.yours);
  const seal = useRef<HTMLButtonElement>(null);
  const show = satOut || opened;
  useEffect(() => {
    if (!show || satOut || r.correct == null) return;
    const t = window.setTimeout(() => sfx.play(r.correct ? "success" : "sad"), 450);
    return () => window.clearTimeout(t);
  }, [show, satOut, r.correct]);
  useEffect(() => { if (show) markCallSeen(r.day); }, [show, r.day]);
  const paid = r.reward && ((r.reward.coins ?? 0) > 0 || (r.reward.renown ?? 0) > 0);
  const breakIt = (e: React.MouseEvent) => {
    e.stopPropagation();
    sfx.play("stamp"); haptic("heavy");
    fx.burst({ at: seal.current, n: 14, dist: 70 });
    onOpen();
  };
  const split = r.split && r.split.length > 0 && (
    <div className="a2-d-split" aria-label="How the class called it">
      {r.split.map((o, i) => (
        <div key={i} className={cx("a2-d-split__row", o.mine && "is-mine", o.right && "is-right")} style={{ "--i": i } as React.CSSProperties}>
          <span className="a2-d-split__label">{o.label}{o.mine ? " (you)" : ""}</span>
          <span className="a2-d-split__bar"><i style={{ width: `${Math.max(3, o.pct)}%` }} /></span>
          <span className="a2-d-split__pct">{o.pct}%</span>
        </div>
      ))}
    </div>
  );
  const why = r.note && (
    <div className="a2-m-means"><img src="/assets/pip/pip_talking.png" alt="" /><div><b>Pip says</b><span>{r.note}</span></div></div>
  );

  if (satOut) {
    const n = r.splitN ?? 0;
    return (
      <>
        <Eyebrow>Yesterday's call</Eyebrow>
        <h2>You sat this one out</h2>
        <p className="a2-d-prompt">{r.prompt}</p>
        <div className="a2-d-rows">
          {r.actual && <Row i={0} className="is-words" main="What happened" val={r.actual} />}
        </div>
        {n > 0 && (
          <p className="a2-d-note">
            <b>{n} {n === 1 ? "classmate" : "classmates"} called it</b>
            {r.rightN != null ? `, and ${r.rightN === 0 ? "nobody was" : r.rightN === 1 ? "one was" : `${r.rightN} were`} right.` : "."}
          </p>
        )}
        {split}
        {why}
        {onCallToday && <Btn variant="paper" block onClick={(e: React.MouseEvent) => { e.stopPropagation(); onCallToday(); }}>Call today's</Btn>}
      </>
    );
  }

  if (!opened) {
    return (
      <>
        <Eyebrow>Yesterday's call</Eyebrow>
        <h2>Your call is in</h2>
        <p className="a2-d-prompt">{r.prompt}</p>
        <button type="button" ref={seal} className="a2-d-seal" onClick={breakIt} aria-label="Break the seal on yesterday's call">
          <img src="/assets/ui/letter_sealed.png" alt="" />
          <span>
            <b>You said {r.yours}</b>
            {r.confidence ? <small>{r.confidence} {r.confidence === 1 ? "feather" : "feathers"} on it</small> : null}
            <em>Break the seal</em>
          </span>
        </button>
      </>
    );
  }

  return (
    <>
      <Eyebrow>Yesterday's call</Eyebrow>
      <div className="a2-d-verdictrow">
        <motion.span className={cx("a2-d-stamp", r.void ? "is-void" : r.correct ? "is-right" : "is-wrong")}
                     initial={reducedMotion() ? false : { scale: 2.4, rotate: -18, opacity: 0 }} animate={{ scale: 1, rotate: -5, opacity: 1 }}
                     transition={{ type: "spring", stiffness: 420, damping: 16 }}>
          {r.void ? "No clear answer" : r.correct ? "Called it" : "Not this time"}
        </motion.span>
        {paid && (
          <span className="a2-d-paid">
            {(r.reward!.coins ?? 0) > 0 && <b><img src="/assets/ui/coin.png" alt="" />+{r.reward!.coins}</b>}
            {(r.reward!.renown ?? 0) > 0 && <b><img src="/assets/ui/icon_star.png" alt="" />+{r.reward!.renown}</b>}
          </span>
        )}
      </div>
      <p className="a2-d-prompt">{r.prompt}</p>
      <div className="a2-d-rows">
        {r.yours && <Row i={0} className="is-words" main="Your call" sub={r.confidence ? `${r.confidence} ${r.confidence === 1 ? "feather" : "feathers"} on it` : undefined} val={r.yours} />}
        {r.actual && <Row i={1} className="is-words" main="What happened" val={r.actual} tone={r.correct == null ? undefined : r.correct ? "up" : "down"} />}
      </div>
      {split}
      {why}
    </>
  );
}

/** The last beat: the one thing worth doing first, with the day's errands under it. */
function FirstCard({ r, move }: { r: DawnReport; move: FirstMove }) {
  const items = r.errands ?? [];
  const teaser = r.teaser;
  useEffect(() => { const t = window.setTimeout(() => sfx.play("coo"), 300); return () => window.clearTimeout(t); }, []);
  return (
    <>
      <Eyebrow>Start here</Eyebrow>
      <div className="a2-d-first">
        <img src="/assets/pip/pip_pointing.png" alt="" />
        <div>
          <h2>{move.label}</h2>
          <p>{move.why}</p>
        </div>
      </div>
      {items.length > 0 && (
        <div className="a2-d-rows">
          {items.slice(0, 3).map((e, i) => (
            <Row key={e.id} i={i}
                 icon={<span className={cx("a2-errand", e.done && "is-done")} style={{ width: "auto", minHeight: 0, padding: 0 }}><span className="a2-errand__tick"><Icon.check /></span></span>}
                 main={e.title}
                 val={e.reward != null ? <Tag tone="gold">{typeof e.reward === "number" ? `+${e.reward}` : e.reward}</Tag> : undefined} />
          ))}
        </div>
      )}
      {items.length > 0 && <p className="a2-d-note">Tick all three and the Guild leaves a chest.</p>}
      {(r.today?.call || r.today?.harbour || r.tokens) && (
        <div className="a2-d-also">
          {r.tokens && <TokenLine t={r.tokens} />}
          {r.today?.call && (
            <div className="a2-d-also__row">
              <img src="/assets/ui/feather_2.png" alt="" />
              <div><b>{r.today.call.called ? "Your call is sealed" : "Pip's question today"}</b><span>{r.today.call.prompt}</span></div>
            </div>
          )}
          {r.today?.harbour && (
            <div className="a2-d-also__row">
              <img src="/assets/goods/fish.png" alt="" />
              <div>
                <b>The harbour is {r.today.harbour.band}</b>
                <span>{r.today.harbour.closed ? "The Crown has closed the water for now."
                  : `${r.today.harbour.pct}% full${r.today.harbour.direction ? ` and ${r.today.harbour.direction}` : ""}.${r.today.harbour.quota != null ? ` Quota: ${r.today.harbour.quota} fish each.` : ""}`}</span>
              </div>
            </div>
          )}
        </div>
      )}
      {teaser && (
        <div className="a2-m-means">
          <img src="/assets/pip/pip_wink.png" alt="" />
          <div><b>Word around town</b><span>{teaser.title}{teaser.detail ? `. ${teaser.detail}` : ""}</span></div>
        </div>
      )}
    </>
  );
}

/** One tile of the morning page. */
function Tile({ i, kind, flush, children }: { i: number; kind: string; flush?: boolean; children: React.ReactNode }) {
  return (
    <section className={cx("a2-lg-tile", `a2-lg-tile--${kind}`, flush && "is-flush")} style={{ "--t": i } as React.CSSProperties}
             onClick={(e) => e.stopPropagation()}>
      {children}
    </section>
  );
}

export function DawnMoment({ m, ctx }: { m: Extract<Moment, { kind: "dawn" }>; ctx: MomentCtx }) {
  const r = m.report;
  const state = useGame((s) => s.state);
  const short = !!state?.world.demo;
  // The first couple of mornings get the card-by-card ceremony. After that the morning is one page: everything
  // that happened, laid out together, so day twenty is two taps instead of eight.
  const mode = useMemo<"cards" | "page">(
    () => m.mode ?? (!short && useGame.getState().dawnsSeen() < 2 && dawnSections(r) <= 4 ? "cards" : "page"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  // Asked for by hand (the dev drawer), the ceremony may run long; by itself it never passes five cards.
  const cards = useMemo(() => (mode === "cards" ? dawnCards(r, { short, room: m.mode === "cards" ? 5 : 3 }) : ["open", "page"]), [mode, r, short, m.mode]);
  const move = firstMove(r, state);
  const [at, setAt] = useState(0);
  const [sealOpen, setSealOpen] = useState(false);
  const last = at >= cards.length - 1;
  const still = reducedMotion();
  const card = cards[at];

  // Money that arrived unseen is held back from the purse (store.checkDawn) until its total has rolled.
  const left = useRef({ till: m.replay ? 0 : r.purse?.till ?? 0, stalls: m.replay ? 0 : r.purse?.stalls ?? 0 });
  const pay: Pay = (kind, from) => {
    const share = left.current[kind];
    left.current[kind] = 0;
    if (share <= 0) return;
    sfx.play("ching"); haptic("success");
    // Coins land in whatever order their arcs finish: count landings, not indexes.
    let landed = 0, k = 0;
    fx.coins({
      from, amount: share, to: "purse", quiet: true,
      onLand: (_i, n) => { const upto = Math.round((share * ++k) / n); ctx.release(upto - landed); landed = upto; },
    });
  };

  const finish = (dest?: string, params?: Record<string, string>) => {
    const g = useGame.getState();
    const rest = left.current.till + left.current.stalls;
    left.current = { till: 0, stalls: 0 };
    if (rest > 0) g.landPurse(rest);
    // Seen to the end (or skipped on purpose): only now is the morning marked as read, here and on the server.
    g.dawnPlayed();
    if (g.wid && g.state?.dawn != null && !g.offline) {
      api.maybe("POST", `/worlds/${g.wid}/dawn/seen`, r.closedDay != null ? { day: r.closedDay } : undefined)
        .then(() => g.refresh()).catch(() => {});
    }
    ctx.done();
    if (dest) useGame.getState().go(dest, params ? { params } : undefined);
  };
  const sealed = card === "forecast" && !!r.forecast && !sealOpen && !(r.forecast.called === false || (r.forecast.called == null && !r.forecast.yours));
  // The money cards hold Next for a beat, so the total is seen landing instead of being tapped past.
  const [ready, setReady] = useState(true);
  useEffect(() => {
    const money = card === "till" || card === "stalls";
    if (!money || reducedMotion()) { setReady(true); return; }
    setReady(false);
    const t = window.setTimeout(() => setReady(true), 1500);
    return () => window.clearTimeout(t);
  }, [card]);
  const next = () => {
    if (card === "page") return;                       // the page ends on its button, not on a stray tap
    if (!ready) return;
    if (sealed) { sfx.play("stamp"); haptic("heavy"); setSealOpen(true); return; }
    if (last) { finish(move.place); return; }
    haptic("tap");
    sfx.play("page");
    setAt((n) => n + 1);
  };
  useEffect(() => { ctx.bind(next); ctx.skip(() => finish()); });

  const toShop = () => finish("shop");
  const give = () => finish("guild", { room: "lighthouse" });
  const callToday = () => finish("roost", { view: "call" });
  const fresh = left.current;

  const cta = card === "open" ? "Lift the shutters"
    : sealed ? "Break the seal"
    : last ? `Go to ${placeDef(move.place).short}` : "Next";

  return (
    <MomentFrame ctx={{ ...ctx, done: () => finish() }} dots={mode === "cards" ? cards.length : undefined} at={at}
                 skip={mode === "cards" && !last && card !== "open"} wide={card === "page"}
                 hint={card === "open" ? "Tap anywhere" : card === "page" ? null : "Tap to continue"}
                 foot={<>
                   <Btn variant="gold" size="lg" shine={last || card === "open"} disabled={!ready} onClick={card === "page" ? () => finish(move.place) : next}>{cta}</Btn>
                   {last && <button type="button" className="a2-d-later" onClick={() => finish()}>I will look around first</button>}
                 </>}>
      <div className="a2-dawn-bg" data-dim={card === "open" ? undefined : ""} />
      <AnimatePresence mode="wait">
        {card === "open" ? (
          <motion.div key="open" className="a2-dawn-open-wrap" exit={{ opacity: 0, transition: { duration: 0.2 } }}>
            <OpenCard r={r} />
          </motion.div>
        ) : card === "page" ? (
          <motion.div key="page" className="a2-ledger" initial={still ? false : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} onClick={(e) => e.stopPropagation()}>
            <header className="a2-ledger__head">
              <h1>Day {r.day}</h1>
              <p>
                {r.week != null ? `Week ${r.week}. ` : ""}
                {r.effort ? <>You wake with <b>{r.effort.now} effort</b>{r.effort.wasted ? `, and ${r.effort.wasted} spilled over the cap overnight.` : "."}</> : "The town was busy while you slept."}
              </p>
            </header>
            <div className="a2-ledger__grid">
              {(() => {
                let i = 0;
                const tiles: React.ReactNode[] = [];
                if (r.wars) tiles.push(<Tile key="wars" i={i++} kind="wars"><WarsCard r={r.wars} compact /></Tile>);
                if (r.till) tiles.push(<Tile key="till" i={i++} kind="till"><TillCard r={r.till} rep={r} pay={pay} fresh={fresh.till} onShop={toShop} max={3} /></Tile>);
                if (r.standing) tiles.push(<Tile key="standing" i={i++} kind="standing"><StandingCard r={r.standing} who={ctx.who} /></Tile>);
                if (r.forecast) tiles.push(<Tile key="call" i={i++} kind="call"><ForecastCard r={r.forecast} opened={sealOpen} onOpen={() => setSealOpen(true)} onCallToday={callToday} /></Tile>);
                if (r.stalls) tiles.push(<Tile key="stalls" i={i++} kind="stalls"><StallsCard r={r.stalls} pay={pay} fresh={fresh.stalls} max={3} /></Tile>);
                if (r.project) tiles.push(<Tile key="project" i={i++} kind="project"><ProjectCard r={r.project} onGive={give} /></Tile>);
                if (r.ring) tiles.push(<Tile key="ring" i={i++} kind="ring"><RingCard r={r.ring} /></Tile>);
                if (r.movers) tiles.push(<Tile key="movers" i={i++} kind="movers"><MoversCard r={r.movers} max={3} /></Tile>);
                if (r.works) tiles.push(<Tile key="works" i={i++} kind="works"><WorksCard r={r.works} max={3} /></Tile>);
                if (r.headline) tiles.push(<Tile key="news" i={i++} kind="news" flush><HeadlineCard r={r.headline} compact /></Tile>);
                tiles.push(<Tile key="first" i={i++} kind="first"><FirstCard r={r} move={move} /></Tile>);
                return tiles;
              })()}
            </div>
          </motion.div>
        ) : (
          <motion.div key={card} className="a2-m-card" onClick={(e) => e.stopPropagation()}
                      initial={still ? false : { opacity: 0, x: 60, rotate: 2 }}
                      animate={{ opacity: 1, x: 0, rotate: 0 }}
                      exit={still ? { opacity: 0 } : { opacity: 0, x: -60, rotate: -2, transition: { duration: 0.16 } }}
                      transition={{ type: "spring", stiffness: 320, damping: 28 }}>
            {card === "headline" && r.headline ? <HeadlineCard r={r.headline} /> : (
              <div className="a2-m-card__pad">
                {card === "till" && r.till && <TillCard r={r.till} rep={r} also={mergedLines(r, cards)} pay={pay} fresh={fresh.till} />}
                {card === "works" && r.works && <WorksCard r={r.works} />}
                {card === "stalls" && r.stalls && <StallsCard r={r.stalls} pay={pay} fresh={fresh.stalls} />}
                {card === "movers" && r.movers && <MoversCard r={r.movers} />}
                {card === "standing" && r.standing && <StandingCard r={r.standing} who={ctx.who} />}
                {card === "forecast" && r.forecast && <ForecastCard r={r.forecast} opened={sealOpen} onOpen={() => setSealOpen(true)} />}
                {card === "wars" && r.wars && <WarsCard r={r.wars} />}
                {card === "project" && r.project && <ProjectCard r={r.project} onGive={give} />}
                {card === "ring" && r.ring && <RingCard r={r.ring} />}
                {card === "first" && <FirstCard r={r} move={move} />}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </MomentFrame>
  );
}
