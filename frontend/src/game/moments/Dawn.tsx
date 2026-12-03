/* DAWN: the reveal of what happened overnight, one card per tap. It renders
   whatever sections the report carries (see model.normalizeDawn): the till,
   the works, your stalls, price movers, worth and standing, the headline,
   yesterday's forecast, and today's errands. Counts roll, rows arrive one at
   a time, and money earned overnight flies to the purse. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../../api";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../juice";
import { Art, Btn, cx, Eyebrow, GoodIcon, Icon, Portrait, Tag, useMedia } from "../../ui";

import { dawnCards, dawnLead, DawnLead, dawnSections, firstMove, mergedLines, FirstMove, portraitUrl, rankByScore, standingsOf, warsStand, warsToday, WEEK_OPENS } from "../model";
import { placeDef } from "../places";
import { useGame } from "../store";
import { Lighthouse } from "../town/Lighthouse";
import type { DawnCart, DawnHouse, DawnOrder, DawnPatrons, DawnPrize, DawnProject, DawnReport, DawnSale, DawnWars, Moment } from "../types";
import type { PlaceId } from "../places";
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
  const wt = warsToday(r.wars);
  const week = r.newWeek && r.week ? WEEK_OPENS[r.week] : null;
  const mine = r.wars?.house ?? r.wars?.race.find((h) => h.you) ?? null;
  // One rank and one gap, from the scores: the same sum the town ribbon and the race make.
  const ws = r.wars ? warsStand(r.wars.race, mine) : null;
  const short = (h: DawnHouse) => h.short ?? h.name.replace(/^House\s+/, "");
  // The last day of the Wars and the first day of a week are not ordinary mornings, and the card says so.
  const eyebrow = wt?.last ? "The Market Wars · the final day" : week ? "A new week" : `${r.week != null ? `Week ${r.week} · ` : ""}a new morning`;
  const title = week && !wt?.last ? `Week ${r.week}` : `Day ${r.day}`;
  return (
    <div className={cx("a2-dawn-open", wt?.last && "is-final")}>
      <motion.div className="a2-dawn-open__eyebrow" initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 }}>
        {eyebrow}
      </motion.div>
      <motion.h1 className="a2-dawn-open__title" initial={still ? false : { opacity: 0, y: 24, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                 transition={{ delay: 0.7, type: "spring", stiffness: 220, damping: 20 }}>
        {title}
      </motion.h1>
      {(wt?.last || week) && (
        <motion.div className="a2-dawn-open__banner" initial={still ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.0 }}>
          {wt?.last ? (
            <>
              <img src="/assets/ui/icon_banner_wars.png" alt="" />
              <span><b>The bell rings tonight.</b>{mine && ws?.pos != null ? <> {short(mine)} {ws.pos === 1 ? "leads" : `is ${ordinal(ws.pos)}`}{ws.ahead && ws.gap ? `, ${ws.gap.toLocaleString()} behind ${short(ws.ahead)}` : ws.lead ? ` by ${ws.lead.toLocaleString()}` : ""}.</> : null}</span>
            </>
          ) : (
            <>
              {week!.goods.length > 0 ? <span className="a2-dawn-open__goods">{week!.goods.map((g) => <GoodIcon key={g} good={g} size={34} />)}</span> : <img src="/assets/ui/sundial.png" alt="" />}
              <span><b>{week!.title}.</b> Day {r.day}.</span>
            </>
          )}
        </motion.div>
      )}
      <motion.p className="a2-dawn-open__sub" initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.1 }}>
        {r.effort
          ? <>You wake with <b>{r.effort.now} effort</b>{r.effort.gained ? ` (+${r.effort.gained} at dawn)` : ""}{r.effort.wasted ? `. ${r.effort.wasted} spilled over the cap overnight.` : "."}</>
          : "The town was busy while you slept."}
      </motion.p>
    </div>
  );
}

type Pay = (kind: "till" | "stalls", from: Element | null) => void;

type LedgerRow = { key: string; label: string; note?: string | null; coins: number };

/** What the night did to the purse, line by line. When the server writes the ledger (`till.ledger`) it is printed as
    sent and nothing is worked out here. Otherwise the same lines are read off the till's own fields: the rush at the
    counter, its tips (on top of the prices, said once), a crate supplier's share as its own line, the shelves after
    dark, then the levy, the rent, the works' upkeep and the soot levy, and one figure for the lot. */
function nightLedger(rep: DawnReport, sootRule: { per_unit?: number } | undefined, rushLine: boolean): { rows: LedgerRow[]; net: number; netLabel: string; exact: boolean; sootNote?: string } | null {
  const till = rep.till, works = rep.works;
  if (till?.ledger) {
    const lg = till.ledger;
    return { rows: lg.lines, net: lg.net, exact: true,
             // the server's net is the purse at this close minus the purse at the one before: every line above, Market trades included
             netLabel: lg.netLabel ?? "Your purse, close to close" };
  }
  const overnight = till ? till.overnight ?? till.total : 0;
  const rent = till?.rent?.coins ?? 0;
  const levy = till?.levy ?? 0;
  const upkeep = works?.upkeep ?? 0;
  const soot = works?.smogTax ?? 0;
  const ran = !!works?.items.some((w) => (w.made ?? 0) > 0);
  // The levy was taken but this server does not say how much: name it, and do not pretend the sum is exact.
  const sootUnknown = !soot && ran && !!sootRule;
  // On the phone the rush is the first line of the sum, so the column adds up to the figure under it.
  const rush = rushLine ? till?.rush ?? 0 : 0;
  const tips = rush > 0 ? till?.rushTips ?? 0 : 0;
  const levyRush = rush > 0 ? till?.levyRush ?? 0 : 0;
  // A supplier's crate sold at the counter: his wholesale share left the till as it sold. Never the shop's takings.
  const cons = rush > 0 ? till?.consigned : undefined;
  const supplierCut = cons?.paid ?? 0;
  if (!rent && !upkeep && !soot && !sootUnknown && !levy && !rush) return null;
  const made = (works?.items ?? []).filter((w) => w.made && w.good).map((w) => `${w.made} ${w.good}`);
  const lease = till?.rent;
  // The lease (stage 5): a fixed part and a share of the day's takings, printed as the sum it is.
  const leaseLine = lease && lease.base != null && lease.sharePct ? `${lease.base.toLocaleString()} + ${lease.sharePct}% of the ${(lease.shareOf ?? 0).toLocaleString()} your shop took` : null;
  const rows: LedgerRow[] = [];
  if (rush > 0) rows.push({ key: "rush", label: "Yesterday's rush at the counter", coins: rush,
    note: `${till?.rushUnits ? `${till.rushUnits} sold` : "Sold"} over the counter at the prices you asked.` });
  if (tips > 0) rows.push({ key: "tips", label: "Tips at the counter", coins: tips, note: "Paid on top of the prices." });
  if (supplierCut > 0) rows.push({ key: "supplier", label: cons?.supplier ? `${cons.supplier}'s share of the crate` : "The supplier's share of the crate", coins: -supplierCut,
    note: `${cons?.sold || cons?.good ? `Wholesale for the ${cons?.sold ? `${cons.sold} ` : ""}${cons?.good ? `${cons.good} ` : ""}that sold` : "The crate's wholesale"} on consignment, paid out as each one sold. It was never yours.` });
  if (levyRush > 0) rows.push({ key: "levy_rush", label: "The Crown's levy on the rush", coins: -levyRush, note: "Taken at the counter with each taxed sale." });
  rows.push({ key: "overnight", label: "The shelves sold while you slept", coins: overnight });
  if (levy > 0) rows.push({ key: "levy", label: "The Crown's levy on those sales", coins: -levy });
  if (rent > 0) rows.push({ key: "rent", label: `Rent${lease?.front ? ` for the ${lease.front}` : ""}`, coins: -rent, note: leaseLine });
  if (upkeep > 0) rows.push({ key: "upkeep", label: "Upkeep and wages at your works", coins: -upkeep,
    note: made.length ? `They made ${made.slice(0, 4).join(", ")}${made.length > 4 ? " and more" : ""}.` : null });
  if (soot > 0) rows.push({ key: "soot", label: "Soot levy on your smoke", coins: -soot });
  const dayPart = rush + tips - supplierCut - levyRush;
  // The night part is the purse's own movement across the close when the server says it, else the sum of the lines.
  const nightPart = rep.night ? rep.night.after - rep.night.before : overnight - rent - upkeep - soot - levy;
  const exact = !!rep.night || !sootUnknown;
  return { rows, net: dayPart + nightPart, exact,
           netLabel: rush > 0 ? (exact ? "The day's takings, after the night's bills" : "The day's takings, before the soot levy") : exact ? "Your purse since the bell" : "Your purse since the bell, before the soot levy",
           sootNote: sootUnknown ? (sootRule?.per_unit ? `${sootRule.per_unit} coppers a measure, taken with the upkeep.` : "Taken with the upkeep.") : undefined };
}

function useSootRule() {
  return useGame((s) => (s.state?.world.conditions ?? []).find((c) => c.kind === "soot_levy") as { per_unit?: number } | undefined);
}

function NightLedger({ rep, rushLine }: { rep: DawnReport; rushLine?: boolean }) {
  const led = nightLedger(rep, useSootRule(), !!rushLine);
  if (!led) return null;
  return (
    <div className="a2-d-ledger" aria-label="What the night did to your purse">
      {!led.rows.some((x) => x.key === "rush") && <span className="a2-d-ledger__eyebrow">The night, all told</span>}
      {led.rows.map((x) => (
        <div key={x.key} className="a2-d-ledger__row" data-line={x.key}>
          <span>{x.label}{x.note ? <small>{x.note}</small> : null}</span>
          <b className={x.coins >= 0 ? "is-up" : "is-down"}>{x.key === "overnight" && x.coins === 0 ? "0" : signed(x.coins)}</b>
        </div>
      ))}
      {led.sootNote && <div className="a2-d-ledger__row"><span>Soot levy on your smoke<small>{led.sootNote}</small></span><b className="is-down">paid</b></div>}
      <div className="a2-d-ledger__row is-net">
        <span>{led.netLabel}</span>
        <b className={led.net >= 0 ? "is-up" : "is-down"}>{signed(led.net)}</b>
      </div>
    </div>
  );
}

/** Who came by the shop and left without buying, and why. */
function WalkedNote({ r, onShop }: { r: NonNullable<DawnReport["till"]>; onShop?: () => void }) {
  // Bare shelves this morning: whoever came by after the last sale found nothing to buy. A dear tag is not why.
  const bare = useGame((s) => (s.signals.shop?.shelves ? s.signals.shop.shelves.every((x) => x.qty <= 0) : !!s.state?.badges?.shop_empty));
  const walked = r.walked ?? [];
  const lost = walked.reduce((n, w) => n + (w.n ?? 1), 0);
  const quote = walked.find((w) => w.why && !w.who)?.why;
  const away = r.turnedAway ?? 0;
  if (!(lost > 0 || away)) return null;
  // The advice follows the bigger number: most walked past the tag, or most found nothing left to buy.
  const tagWasIt = lost > away;
  const dear = walked.find((w) => w.price && w.good);
  return (
    <p className="a2-d-note">
      {lost > 0 && (bare && !away && !quote
        ? <><b>{lost} came by and found {r.sales.length ? "the shelf bare after that" : "the shelf bare"}.</b> Nothing was left to sell them. Stock up before the bell. </>
        : <><b>{lost} looked{dear ? <> at your {dear.good} at {dear.price!.toLocaleString()}</> : null} and walked on.</b>{quote ? ` "${quote}" ` : " "}{tagWasIt && "There was still stock on the shelf, and overnight shoppers compare your tag with the stalls. Look over your tags. "}</>)}
      {away ? <><b>{away} found bare shelves.</b> {tagWasIt ? "A few more on the shelf would have helped too. " : "Stock up before you sleep. "}</> : null}
      {onShop && <button type="button" className="a2-d-link" onClick={onShop}>{bare && !tagWasIt ? "Stock your shelves" : "Look over your tags"}</button>}
    </p>
  );
}

/** The one takings figure: what the counter and the shelves took, less a supplier's share of a consignment crate
    (the same base the landlord's share is worked out on). */
const takingsOf = (r: NonNullable<DawnReport["till"]>) => {
  if (r.takings != null) return r.takings;
  const split = r.rush != null && r.rush > 0;
  const gross = split ? (r.rush ?? 0) + (r.overnight ?? r.total) : r.total;
  return Math.max(0, gross - (r.consigned?.paid ?? 0));
};

const tillTitle = (r: NonNullable<DawnReport["till"]>) => {
  const split = r.rush != null && r.rush > 0;
  const overnight = r.overnight ?? r.total;
  return split ? (overnight > 0 ? "The shelves kept selling" : "Yesterday at your shop") : r.sales.length ? "The till was ringing" : "A quiet night at the shop";
};

function TillCard({ r, rep, also = [], pay, fresh, onShop, max = 5 }: { r: NonNullable<DawnReport["till"]>; rep?: DawnReport; also?: string[]; pay: Pay; fresh: number; onShop?: () => void; max?: number }) {
  const walked = r.walked ?? [];
  const named = walked.filter((w) => w.who).slice(0, 2);
  const split = r.rush != null && r.rush > 0;
  const overnight = r.overnight ?? r.total;
  const [all, setAll] = useState(false);
  const rows = all ? r.sales : r.sales.slice(0, max);
  return (
    <>
      <Eyebrow>Your shop</Eyebrow>
      <h2>{tillTitle(r)}</h2>
      {rows.length > 0 && (
        <div className="a2-d-rows">{rows.map((s, i) => <SaleRow key={i} s={s} i={i} verb="to" />)}</div>
      )}
      {r.sales.length > rows.length && <More n={r.sales.length - rows.length} onClick={() => setAll(true)} what="sales" />}
      <Total label={split ? "Your shop took yesterday" : "Your shop took, since yesterday morning"} value={takingsOf(r)}
             rows={Math.min(max, r.sales.length)} quiet={fresh <= 0} onLand={(el) => pay("till", el)} />
      {split && !rep && (
        <div className="a2-d-rush">
          <img src="/assets/ui/bell.png" alt="" />
          <span><b>{Math.max(0, r.rush! - (r.consigned?.paid ?? 0)).toLocaleString()}</b> of that came over the counter in yesterday's rush{r.consigned?.paid ? <>, after {r.consigned.supplier ?? "the supplier"}'s share of the crate</> : null}{r.rushTips ? <>, and customers tipped <b>{r.rushTips.toLocaleString()}</b> on top</> : null}.</span>
        </div>
      )}
      {rep ? <NightLedger rep={rep} rushLine /> : r.rent && (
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
      <WalkedNote r={r} onShop={onShop} />
      {also.length > 0 && <p className="a2-d-note">{also.join(" ")}</p>}
    </>
  );
}

/** "2 ore at 31 and 4 grain at 8": what the shelves sold, in a line. */
function soldLine(sales: DawnSale[]): string {
  const by = new Map<string, { qty: number; coins: number }>();
  for (const x of sales) { const g = by.get(x.good) ?? { qty: 0, coins: 0 }; g.qty += x.qty; g.coins += x.qty * x.price; by.set(x.good, g); }
  const parts = [...by.entries()].map(([good, g]) => `${g.qty} ${good} at ${Math.round(g.coins / Math.max(1, g.qty)).toLocaleString()}`);
  if (parts.length <= 3) return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `${parts.slice(0, 2).join(", ")} and ${parts.length - 2} more kinds`;
}

/** The phone's first beat: the night at the shop in one tile. The hero number rolls and flies to the purse, the
    ledger says where the purse went, and one strip says where that leaves you in the class. */
function NightBeat({ rep, pay, fresh, onShop, who }: { rep: DawnReport; pay: Pay; fresh: number; onShop: () => void; who: string }) {
  const r = rep.till;
  const [race, setRace] = useState(false);
  const split = !!r && r.rush != null && r.rush > 0;
  const overnight = r ? r.overnight ?? r.total : 0;
  const worksOnly = !r && rep.works;
  const st = rep.standing;
  const passed = st?.passed ?? [], passedBy = st?.passedBy ?? [];
  const more = (l: string[]) => (l.length > 1 ? ` and ${l.length - 1} more` : "");
  // The whole of yesterday leads: who you passed, or what the day was worth. The night's small sums sit beneath it.
  // The ledger's last line, worked out the same way: when worth and the purse went opposite ways, say why in a clause.
  const led = nightLedger(rep, useSootRule(), true);
  const ledNet = led?.net ?? 0;
  const ledShown = !!led;
  const apart = ledShown && st?.delta != null && st.delta !== 0 && ledNet !== 0 && (st.delta > 0) !== (ledNet > 0);
  const lead = passed.length ? `You passed ${passed[0]}${more(passed)}`
    : passedBy.length ? `${passedBy[0]}${more(passedBy)} passed you in the night`
    : st?.delta != null && st.delta > 0 ? `Worth up ${st.delta.toLocaleString()} on the day`
    : r ? (split ? (overnight > 0 ? "The shelves kept selling" : "Yesterday at your shop") : tillTitle(r))
    : worksOnly ? (rep.works!.items.some((w) => w.made) ? "The works kept working" : "The works stood still") : "While you slept";
  return (
    <>
      <Eyebrow>Yesterday</Eyebrow>
      <h2>{lead}</h2>
      {st && (
        <>
          <StandingStrip r={st} open={race} onToggle={() => setRace((v) => !v)} led />
          {race && <div className="a2-d-fold"><StandingCard r={st} who={who} wars={!!rep.wars} bare /></div>}
        </>
      )}
      {r && (
        <>
          <Total label={split ? "Your shop took yesterday" : "Your shop took, since yesterday morning"} value={takingsOf(r)} rows={0} quiet={fresh <= 0} onLand={(el) => pay("till", el)} />
          {r.sales.length > 0 && <p className="a2-d-sold"><Icon.check />{soldLine(r.sales)}</p>}
        </>
      )}
      <NightLedger rep={rep} rushLine />
      {apart && <p className="a2-d-note">Your worth counts the goods you hold and your works as well as your coppers, so it can {st!.delta! > 0 ? "rise while the purse falls" : "fall while the purse rises"}.</p>}
      {r?.rent?.short ? <p className="a2-d-note">Your purse came up {r.rent.short} short of the {r.rent.due} rent, and the landlord let the rest go.</p> : null}
      {r && <WalkedNote r={r} onShop={onShop} />}
    </>
  );
}

/** The classmate just ahead and just behind, from the standings as they are now. Only told when they agree with the
    place the night left you in, and never about someone the same card says you passed. */
function useNear(r: NonNullable<DawnReport["standing"]>) {
  const live = useGame((s) => s.state?.player.standing);
  const passed = r.passed ?? [], passedBy = r.passedBy ?? [];
  const sameOrder = !!live && (r.place == null || live.pos == null || live.pos === r.place);
  return sameOrder ? {
    ahead: live!.ahead && !passed.includes(live!.ahead.merchant) ? live!.ahead : null,
    behind: live!.behind && !passedBy.includes(live!.behind.merchant) ? live!.behind : null,
  } : null;
}

/** Where the night left you, in one row: place, worth, and the classmate you passed (or who passed you). */
function StandingStrip({ r, open, onToggle, led }: { r: NonNullable<DawnReport["standing"]>; open: boolean; onToggle: () => void;
  /** the tile's own heading already says who passed whom: the strip tells the gap to the next shop up instead */
  led?: boolean }) {
  const passed = r.passed ?? [], passedBy = r.passedBy ?? [];
  const near = useNear(r);
  // One gap: the card is about yesterday, so the neighbours as the close left them (the same figure the fold shows).
  // Only a server that does not send them falls back to this morning's, and says so.
  const closeAhead = (r.rivals ?? []).find((x) => x.ahead && x.gap != null && x.gap > 0);
  const closeBehind = (r.rivals ?? []).find((x) => !x.ahead && x.gap != null && x.gap > 0);
  const chase = !led ? null
    : closeAhead ? `${closeAhead.name} is ${closeAhead.gap!.toLocaleString()} ahead at the close`
    : r.place === 1 && closeBehind ? `${closeBehind.name} is ${closeBehind.gap!.toLocaleString()} behind you at the close`
    : (r.rivals ?? []).length ? null
    : near?.ahead && near.ahead.gap > 0 ? `${near.ahead.merchant} is ${near.ahead.gap.toLocaleString()} ahead this morning`
    : r.place === 1 && near?.behind && near.behind.gap > 0 ? `${near.behind.merchant} is ${near.behind.gap.toLocaleString()} behind you this morning` : null;
  const beat = chase ? chase
    : passed.length ? `You passed ${passed[0]}${passed.length > 1 ? ` and ${passed.length - 1} more` : ""}`
    : passedBy.length ? `${passedBy[0]}${passedBy.length > 1 ? ` and ${passedBy.length - 1} more` : ""} passed you in the night`
    : r.delta != null ? `${signed(r.delta)} since yesterday` : "Net worth";
  const showDelta = r.delta != null && (chase != null || passed.length > 0 || passedBy.length > 0);
  return (
    <button type="button" className={cx("a2-d-strip", passed.length > 0 && "is-up", !passed.length && passedBy.length > 0 && "is-down")} aria-expanded={open}
            onClick={(e) => { e.stopPropagation(); sfx.play("tap"); onToggle(); }}>
      {r.place != null && <span className="a2-d-strip__place"><b>{ordinal(r.place)}</b>{r.of != null && <small>of {r.of}</small>}</span>}
      <span className="a2-d-strip__main">
        <b><img src="/assets/ui/coin.png" alt="" /><RollNumber value={r.netWorth} from={r.netWorth - (r.delta ?? 0)} duration={1100} />{showDelta && <em className={r.delta! >= 0 ? "a2-up" : "a2-down"}>{signed(r.delta!)}</em>}</b>
        <small>{chase ? null : passed.length ? <Icon.up /> : passedBy.length ? <Icon.down /> : null}{beat}</small>
      </span>
      <span className={cx("a2-d-strip__chev", open && "is-open")}><Icon.chevron /></span>
    </button>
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
      <h2>{r.sold.length && bought.length ? "Your day at the Market" : r.sold.length ? "Your goods found buyers" : bought.length ? "What you brought home" : "The stalls came home"}</h2>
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
                 main={m.settled ? <>{m.name ?? cap(m.good)}: the day price settled at {m.to}, from {m.from}</> : <>{m.name ?? cap(m.good)} {m.from} to {m.to}</>}
                 sub={`${m.holding ? `You hold ${m.holding}${m.effect ? `: ${signed(m.effect)} to your worth` : ""}` : "None in your pack"}${m.last != null ? ` · last trade ${m.last}` : ""}`}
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
  // Only true ranks are printed: yours before and after, and a neighbour's when the close names them as the shop
  // directly above or below you. Nobody gets a place worked out from the shape of this little ladder.
  const prevPlace = r.place != null && r.placeDelta != null ? r.place + r.placeDelta : null;
  const aheadName = (r.rivals ?? []).find((x) => x.ahead)?.name, behindName = (r.rivals ?? []).find((x) => !x.ahead)?.name;
  const posOf = (x: Seat): number | null => {
    if (x.you) return after ? r.place ?? null : prevPlace;
    if (!after || r.place == null) return null;
    if (x.name === aheadName) return r.place - 1;
    if (x.name === behindName) return r.place + 1;
    return null;
  };
  return (
    <div className="a2-d-rows a2-d-race" role="list">
      {seats.map((x) => (
        <motion.div key={x.id} layout role="listitem" className={cx("a2-d-row", x.you && "is-you")}
                    transition={{ type: "spring", stiffness: 260, damping: 26 }}>
          <span className="a2-d-race__pos">{(() => { const p = posOf(x); return p != null && p >= 1 ? ordinal(p) : ""; })()}</span>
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

function StandingCard({ r, who, wars, bare }: { r: NonNullable<DawnReport["standing"]>; who: string;
  /** the Market Wars are on: the Houses are told in points on their own card, not by worth here */
  wars?: boolean;
  /** inside the phone's night tile: the worth and the place are already on the strip above */
  bare?: boolean }) {
  const rivals = r.rivals ?? [];
  const ahead = rivals.filter((x) => x.ahead), behind = rivals.filter((x) => !x.ahead);
  const passed = r.passed ?? [], passedBy = r.passedBy ?? [];
  const honours = r.honours ?? [];
  useEffect(() => { if (bare) return; const t = window.setTimeout(() => sfx.play((r.placeDelta ?? 0) > 0 ? "success" : "chime"), 500); return () => window.clearTimeout(t); }, [r.placeDelta, bare]);
  // The gaps below come from the standings as they are RIGHT NOW, the rank and the passed list from the close. They
  // are only printed together when they tell one story: same place, and nobody you passed shown as ahead of you
  // ("You passed them" beside "is 337 ahead of you" was two snapshots arguing).
  const near = useNear(r);
  let i = 0;
  return (
    <>
      {!bare && <Eyebrow>Worth and standing</Eyebrow>}
      {!bare && (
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
      )}
      {/* Top to bottom in the order the close left the class: the shop above you, the ladder you climbed (or slid
          down), the shop below. A neighbour already on the ladder is not listed twice. */}
      {ahead.slice(-1).some((x) => !passedBy.includes(x.name)) && (
        <div className="a2-d-rows">
          {ahead.slice(-1).filter((x) => !passedBy.includes(x.name)).map((x) => (
            <Row key={`a${x.name}`} i={i++} icon={<Portrait name={x.name} src={x.portrait || undefined} size={34} />}
                 main={x.name} sub={`${r.place != null && r.place > 1 ? `${ordinal(r.place - 1)}, ` : ""}${x.gap != null ? `${x.gap.toLocaleString()} ahead of you at the close` : "just ahead"}`} val={x.netWorth.toLocaleString()} />
          ))}
        </div>
      )}
      {(passed.length > 0 || passedBy.length > 0) && <Race r={r} who={who} />}
      <div className="a2-d-rows">
        {rivals.length > 0 && passed.length === 0 && passedBy.length === 0 && <Row i={i++} className="is-you" icon={<Portrait name={who} size={34} />} main={who} sub={r.place != null ? `${ordinal(r.place)}: that's you` : "That's you"} val={r.netWorth.toLocaleString()} />}
        {behind.slice(0, 1).filter((x) => !passed.includes(x.name)).map((x) => (
          <Row key={`b${x.name}`} i={i++} icon={<Portrait name={x.name} src={x.portrait || undefined} size={34} />}
               main={x.name} sub={`${r.place != null ? `${ordinal(r.place + 1)}, ` : ""}${x.gap != null ? `${x.gap.toLocaleString()} behind you at the close` : "on your heels"}`} val={x.netWorth.toLocaleString()} />
        ))}
        {r.house && !wars && (
          <Row i={i++} icon={<span className="a2-d-crest" style={{ background: r.house.color }} />}
               main={r.house.name} sub={r.house.place != null ? `${ordinal(r.house.place)}${r.house.of ? ` of ${r.house.of}` : ""} among the Houses, by coppers and goods` : undefined}
               val={r.house.placeDelta ? (r.house.placeDelta > 0 ? <Icon.up /> : <Icon.down />) : undefined}
               tone={r.house.placeDelta ? (r.house.placeDelta > 0 ? "up" : "down") : undefined} />
        )}
      </div>
      {rivals.length === 0 && near && (near.ahead || near.behind) && (
        <p className="a2-d-note a2-d-near">
          {near.ahead && <span><Icon.up /><b>{near.ahead.merchant}</b> is {near.ahead.gap.toLocaleString()} ahead of you this morning.</span>}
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

function HeadlineCard({ r, compact, stale }: { r: NonNullable<DawnReport["headline"]>; compact?: boolean;
  /** printed before the news moved on (a "last call" for a fund that has since filled): stamped, not repeated as true */
  stale?: string | null }) {
  useEffect(() => { if (!compact) sfx.play("page"); }, [compact]);
  return (
    <>
      {r.art && <Art className={compact ? "a2-lg-art" : "a2-m-card__art"} src={`/assets/events/${r.art}.png`} />}
      <div className={cx(compact ? "a2-lg-pad" : "a2-m-card__pad", stale && "is-stale")}>
        <Eyebrow>The Crier</Eyebrow>
        {stale && <span className="a2-d-stamp is-right a2-d-stoppress">Stop press</span>}
        <h2>{r.title}</h2>
        {stale ? <p className="a2-d-force"><b>Since this was printed:</b> {stale}</p> : r.body && <p>{r.body}</p>}
        {r.means && !stale && (
          <div className="a2-m-means"><img src="/assets/pip/pip_talking.png" alt="" /><div><b>What this means for you</b><span>{r.means}</span></div></div>
        )}
        {r.over && r.over.length > 0 && <p className="a2-d-force"><b>Over since yesterday:</b> {r.over.join(", ")}. Prices will drift back.</p>}
        {r.still && r.still.length > 0 && <p className="a2-d-force"><b>Still in force:</b> {r.still.join(" · ")}</p>}
      </div>
    </>
  );
}

/** What a stale lighthouse headline should say instead, when the fund has moved on since the close. */
function staleFund(r: DawnReport): string | null {
  const now = r.projectNow;
  if (!now || !r.headline || r.headline.event !== "lighthouse") return null;
  if (now.state === "funded" || now.state === "lit") return "the fund is full. Nothing more is needed.";
  if (now.state === "failed") return "the fund closed short, and every copper went home.";
  return null;
}

/** A house crest in its colour, with the house's first letter. */
function Crest({ h, size = 30 }: { h: DawnHouse; size?: number }) {
  return <span className="a2-d-crest a2-d-crest--lettered" style={{ background: h.color, width: size, height: size * 1.13 }}>{(h.short ?? h.name.replace(/^House\s+/, "")).charAt(0)}</span>;
}

/** The Market Wars, the morning after a tournament day: the race as bars that grow, the house objective, what you
    scored, and today's objective. The last morning crowns the champion. */
function WarsCard({ r, compact, rows }: { r: DawnWars; compact?: boolean; rows?: number }) {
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
  const ws = warsStand(r.race, mine);
  const placeOf = (h: DawnHouse, i: number) => (r.race.some((x) => x.score != null) ? rankByScore(h.score ?? 0, r.race.map((x) => x.score ?? 0)) : h.pos ?? i + 1);
  const title = r.opening ? "The Market Wars begin today"
    : r.final ? ((r.champions?.length ?? 0) > 1 ? `${r.champions!.map((h) => h.name).join(" and ")} share the crown` : r.champion ? `${r.champion.name} wins the Market Wars` : "The Market Wars are over")
    : mine && ws.pos === 1 ? `${mine.name} leads the Wars`
    : mine && ws.pos != null ? `${mine.name}: ${ordinal(ws.pos)} after day ${r.index}` : `Day ${r.index} of the Market Wars`;
  const today = r.opening ? r.objective : r.next;
  const wt = warsToday(r);
  // On a phone the race is the leaders and you, not six bars.
  // The rows run in the order of the places printed beside them (the scores), never a stale server order.
  const byScore = r.race.some((x) => x.score != null) ? [...r.race].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)) : r.race;
  const race = rows && byScore.length > rows ? [...byScore.slice(0, rows - 1), ...(byScore.findIndex((h) => h.you) >= rows - 1 ? [byScore.find((h) => h.you)!] : [byScore[rows - 1]])] : byScore.slice(0, 6);
  return (
    <>
      <Eyebrow>{r.opening ? "The Guild posts the rules" : r.final ? "The final bell" : r.of > 0 && r.of <= 7 ? `The Market Wars · after day ${r.index} of ${r.of}` : `The Market Wars · after day ${r.index}`}</Eyebrow>
      <h2>{title}</h2>
      {wt?.last && (
        <div className="a2-d-finalday"><img src="/assets/ui/icon_banner_wars.png" alt="" /><span><b>Today is the final day.</b> The bell rings tonight{mine && ws.ahead && ws.gap ? <>, and {mine.short ?? mine.name} is {ws.gap.toLocaleString()} behind {ws.ahead.short ?? ws.ahead.name}</> : null}.</span></div>
      )}
      {won && <p className="a2-d-won"><img src="/assets/ui/icon_banner_wars.png" alt="" />Your house takes the Market Wars Banner{r.title ? ` and the title ${r.title}` : ""}.</p>}
      {r.race.length > 0 && (
        <div className="a2-d-race2" role="list" aria-label="The race between the houses">
          {race.map((h, i) => (
            <div key={h.name} role="listitem" className={cx("a2-d-race2__row", h.you && "is-you", r.final && i === 0 && "is-champ")} style={{ "--i": i } as React.CSSProperties}>
              <span className="a2-d-race2__pos">{placeOf(h, i)}</span>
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
      {today && !r.final && !rows && (
        <div className="a2-m-means">
          <img src="/assets/ui/icon_banner_wars.png" alt="" />
          <div><b>{wt?.last ? "Today, the final day" : wt ? `Today, day ${wt.index} of ${wt.of}` : "Today"}: {today.title}</b><span>{today.blurb ?? "Reach it together and your house earns a bonus."}</span></div>
        </div>
      )}
    </>
  );
}

/** The lighthouse fund: the drawing fills to where the fund stands, and the morning's news about it. */
function ProjectCard({ r, now, onGive }: { r: DawnProject; now?: DawnReport["projectNow"]; onGive?: () => void }) {
  // The class may have given since the close (a late riser reads this after the morning's gifts and the Guild's match).
  const full = !!now && (now.state === "funded" || now.state === "lit");
  const lost = !!now && now.state === "failed";
  const raised = now ? Math.max(now.raised, r.raised) : r.raised;
  const pct = full ? 100 : r.target > 0 ? Math.max(r.pct, Math.min(100, Math.floor((raised / r.target) * 100))) : r.pct;
  const [shown, setShown] = useState(reducedMotion() ? pct : Math.max(0, r.pct - (r.day.coins / Math.max(1, r.target)) * 100));
  useEffect(() => {
    if (reducedMotion()) { setShown(pct); return; }
    const t = window.setTimeout(() => { setShown(pct); if (r.day.coins > 0 || full) sfx.play("coins"); if (r.news === "lit" || full) sfx.play("fanfare"); }, 600);
    return () => window.clearTimeout(t);
  }, [pct, r.day.coins, r.news, full]);
  const short = r.name.replace(/^The\s+/i, "").toLowerCase();
  const title = full ? "It's full!"
    : lost ? "The fund fell short"
    : r.news === "announced" ? `The town wants a ${short}`
    : r.news === "funded" ? "The fund is full!"
    : r.news === "lit" ? `The ${short} is lit`
    : r.news === "failed" ? "The fund fell short"
    : `The ${short} fund: ${pct}%`;
  const open = !full && !lost && !r.lit && r.news !== "failed" && r.news !== "funded" && pct < 100;
  // Named by the night it happens, as the Guild's fund page does: the lamp is lit at the close of the day before `light_day`.
  const when = now?.lightDay != null ? `at the close of day ${Math.max(0, now.lightDay - 1)}`
    : now?.inDays == null ? null : now.inDays <= 0 ? "tonight" : now.inDays === 1 ? "tomorrow night" : `in ${now.inDays} days`;
  return (
    <>
      <Eyebrow>{r.name}</Eyebrow>
      <div className="a2-d-proj">
        {full || r.lit
          ? <Art className="a2-d-proj__art" src={r.lit || now?.state === "lit" ? "/assets/ui/lighthouse_lit.png" : "/assets/ui/lighthouse_building.png"} fallback={<Lighthouse pct={shown} lit={r.lit} size={78} />} />
          : <Lighthouse pct={shown} lit={r.lit} size={78} />}
        <div className="a2-d-proj__txt">
          <h2>{title}</h2>
          <p className="a2-d-proj__sum"><b>{raised.toLocaleString()}</b> of {r.target.toLocaleString()} coppers{open && r.daysLeft != null ? `, ${r.daysLeft <= 1 ? "closing tonight" : r.daysLeft === 2 ? "closing tomorrow night" : `closing in ${r.daysLeft - 1} nights`}` : ""}</p>
          <span className="a2-d-proj__meter"><i style={{ width: `${shown}%` }} /></span>
        </div>
      </div>
      {full && (
        <p className="a2-d-note">
          <b>The last {(now!.sinceCoins || r.target - r.raised).toLocaleString()} came in since the bell</b>{now!.sinceMatched > 0 ? `, ${now!.sinceMatched.toLocaleString()} of it matched by the Guild` : ""}.
          {now!.state === "lit" ? " The lamp is lit." : when ? ` The lamp is lit ${when}.` : ""}
          {r.given > 0 ? ` Your ${r.given.toLocaleString()} are in it.` : " You gave nothing, and it will light your shop all the same."}
        </p>
      )}
      {lost && <p className="a2-d-note"><b>The fund closed short since the bell.</b> Every copper has gone home{r.given > 0 ? `, your ${r.given.toLocaleString()} among them` : ""}.</p>}
      {!full && !lost && (
        <p className="a2-d-note">
          {r.day.coins > 0 ? <><b>{r.day.givers} {r.day.givers === 1 ? "merchant" : "merchants"} gave {r.day.coins.toLocaleString()}</b> yesterday{r.day.mine ? `, ${r.day.mine.toLocaleString()} of it yours` : ""}. </> : r.news ? null : <>Nobody gave yesterday. </>}
          {now && now.sinceCoins > 0 && <><b>{now.sinceCoins.toLocaleString()} more</b> has come in this morning. </>}
          {r.refund > 0 && <><b>{r.refund.toLocaleString()} coppers came home</b> to your purse. </>}
          {r.given > 0 && !r.refund ? <>You have given {r.given.toLocaleString()} in all.{r.founder ? " The largest gift in town." : r.patron ? " A fair share and then some." : ""} </> : null}
          {r.given === 0 && open && "Anyone may give, nobody has to, and the light shines on every shop alike."}
        </p>
      )}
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
  if (!n && t.converted?.length) {
    return (
      <div className="a2-d-also__row a2-d-tokenrow">
        <img src="/assets/ui/bell.png" alt="" />
        <div><b>A bell token with nowhere to hang</b><span>{t.converted[0]}</span></div>
      </div>
    );
  }
  return (
    <div className="a2-d-also__row a2-d-tokenrow">
      <img src="/assets/ui/bell.png" alt="" />
      <div><b>{n === 1 ? "A bell token" : `${n} bell tokens`} from {from}</b>
        <span>{t.converted?.length ? t.converted[0] : <>Each rings one extra rush at your shop.{t.held != null ? ` You hold ${t.held}${t.cap ? ` of ${t.cap}` : ""}.` : ""}</>}</span></div>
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
function ForecastCard({ r, opened, onOpen, onCallToday, brief }: { r: NonNullable<DawnReport["forecast"]>; opened: boolean; onOpen: () => void; onCallToday?: () => void;
  /** the phone's second beat: once the seal is broken the verdict leads and the question is not printed again */
  brief?: boolean }) {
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
  const why = (r.note || r.cause) && (
    <div className="a2-m-means"><img src="/assets/pip/pip_talking.png" alt="" /><div><b>Pip says</b><span>{r.cause && !(r.note ?? "").includes(r.cause) ? `${r.cause} ` : ""}{r.note}</span></div></div>
  );

  if (satOut) {
    const n = r.splitN ?? 0;
    return (
      <>
        <Eyebrow>Yesterday's call</Eyebrow>
        <h2>You sat this one out</h2>
        <p className="a2-d-prompt"><b>Pip asked yesterday:</b> {r.prompt}</p>
        <div className="a2-d-rows">
          {r.actual && <Row i={0} className="is-words" main="What happened" val={r.actual} />}
        </div>
        {n > 0 && (
          <p className="a2-d-note">
            <b>{n} {n === 1 ? "classmate" : "classmates"} called it</b>
            {r.rightN != null ? `, and ${r.rightN === 0 ? "nobody was" : r.rightN === 1 ? "one was" : `${r.rightN} were`} right.` : "."}
          </p>
        )}
        {!brief && split}
        {!brief && why}
        {onCallToday && <Btn variant="paper" block onClick={(e: React.MouseEvent) => { e.stopPropagation(); onCallToday(); }}>Call today's</Btn>}
      </>
    );
  }

  if (!opened) {
    return (
      <>
        <Eyebrow>Yesterday's call</Eyebrow>
        <h2>Your call is in</h2>
        <p className="a2-d-prompt"><b>Pip asked yesterday:</b> {r.prompt}</p>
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
      {!brief && <p className="a2-d-prompt"><b>Pip asked yesterday:</b> {r.prompt}</p>}
      <div className="a2-d-rows">
        {r.yours && <Row i={0} className="is-words" main="Your call" sub={r.confidence ? `${r.confidence} ${r.confidence === 1 ? "feather" : "feathers"} on it` : undefined} val={r.yours} />}
        {r.actual && <Row i={1} className="is-words" main="What happened" val={r.actual} tone={r.correct == null ? undefined : r.correct ? "up" : "down"} />}
      </div>
      {split}
      {why}
    </>
  );
}

/** A new week's own card: what the calendar opens today. */
function WeekCard({ week, onGo }: { week: number; onGo?: (place: PlaceId) => void }) {
  const w = WEEK_OPENS[week];
  if (!w) return null;
  return (
    <>
      <Eyebrow>Week {week} begins</Eyebrow>
      <div className="a2-d-week">
        {w.goods.length > 0
          ? <span className="a2-d-week__goods">{w.goods.map((g, i) => <GoodIcon key={g} good={g} size={46} className={i ? "is-b" : undefined} />)}</span>
          : <img className="a2-d-week__art" src="/assets/ui/sundial.png" alt="" />}
        <div><h2>{w.title}</h2><p>{w.line}</p></div>
      </div>
      {onGo && <Btn variant="paper" block onClick={(e: React.MouseEvent) => { e.stopPropagation(); onGo(w.place); }}>{w.cta}</Btn>}
    </>
  );
}

const TIER_ICON: Record<string, string> = { lamp: "ui/icon_patron_lamp", bench: "ui/icon_patron_bench", well: "ui/icon_patron_well", clock: "ui/icon_patron_clock", statue: "ui/icon_patron_statue", stone: "ui/icon_patron_statue" };

/** A brass plaque, drawn (the patron icons have no painted art yet): the fixture's name engraved on it. */
export function BrassPlaque({ text, sub, first, small }: { text: string; sub?: string | null; first?: boolean; small?: boolean }) {
  return (
    <span className={cx("a2-brass", first && "is-first", small && "is-sm")}>
      <i aria-hidden="true" /><i aria-hidden="true" />
      <b>{text}</b>
      {sub && <small>{sub}</small>}
    </span>
  );
}

/** The Patrons' Wall this morning: plaques hung yesterday, and the First Patron's title when it moved. */
function PatronCard({ r, onGo }: { r: DawnPatrons; onGo?: () => void }) {
  // The day's news is in order: the LAST title line is who holds it this morning (it can move twice in a day).
  const last = <T,>(xs: T[]) => xs[xs.length - 1];
  const held = last(r.news.filter((n) => n.kind === "title"));
  const title = held ? { ...held, mine: r.first?.mine ?? held.mine } : undefined;
  const mine = last(r.news.filter((n) => n.mine && n.kind !== "title"));
  const lead = title ?? mine ?? r.news[0];
  useEffect(() => { if (!(title?.mine || mine)) return; const t = window.setTimeout(() => sfx.play("stamp"), 450); return () => window.clearTimeout(t); }, [title, mine]);
  return (
    <>
      <Eyebrow>The Patrons' Wall</Eyebrow>
      <h2>{title ? (title.mine ? "You are First Patron of Agora" : "The First Patron's title has moved") : mine ? "Your plaque is on the wall" : "A new plaque on the wall"}</h2>
      {(mine?.fixture || lead.fixture) && <BrassPlaque text={(mine ?? lead).fixture!} sub={title?.mine ? "First Patron of Agora" : undefined} first={!!title?.mine} />}
      <div className="a2-d-rows">
        {r.news.slice(-3).map((n, i) => (
          <Row key={i} i={i} className={n.mine ? "is-you" : undefined}
               icon={<Art className="a2-d-patronicon" src={`/assets/${TIER_ICON[n.tier ?? ""] ?? "ui/icon_medal_gold"}.png`} fallback={<img className="a2-d-patronicon" src={n.kind === "title" ? "/assets/ui/icon_medal_gold.png" : "/assets/ui/icon_lighthouse.png"} alt="" />} />}
               main={n.line} />
        ))}
      </div>
      {r.first && !title && <p className="a2-d-note">First Patron this morning: <b>{r.first.shop ?? r.first.name}</b>{r.first.total ? `, with ${r.first.total.toLocaleString()} endowed` : ""}.</p>}
      <p className="a2-d-note">A plaque buys no customers and no Wars points. It buys standing: a name on the town, for good.</p>
      {onGo && <Btn variant="paper" block onClick={(e: React.MouseEvent) => { e.stopPropagation(); onGo(); }}>See the wall</Btn>}
    </>
  );
}

/** The Caravan's weekly grand order: real money and a deadline. */
function OrderCard({ r, onGo }: { r: DawnOrder; onGo?: () => void }) {
  const missed = r.status === "missed";
  const due = r.daysLeft != null && r.daysLeft <= 0;
  const short = r.qty != null && r.held != null ? Math.max(0, r.qty - r.held) : null;
  return (
    <>
      <Eyebrow>{missed ? "The Caravan · an order missed" : r.status === "accepted" ? (due ? "The Caravan · due at tonight's bell" : "The Caravan · your order") : "The Caravan · a grand order"}</Eyebrow>
      <div className="a2-d-order">
        <Portrait name={r.who ?? "Caravan"} src={portraitUrl(r.portrait)} size={54} />
        <div>
          <h2>{missed ? `${r.who ?? "The visitor"} left without the order` : r.total ? `${r.total.toLocaleString()} coppers for the lot` : "A grand order"}</h2>
          <p>{r.line}</p>
        </div>
      </div>
      {!missed && short != null && (
        <p className="a2-d-note">{short > 0 ? <><b>You hold {r.held} of the {r.qty}.</b> {short} more to make or buy{due ? " before the bell" : r.daysLeft === 1 ? " by tomorrow's close" : ""}. Goods on your shelf do not count until you take them down.</>
          : <><b>You hold all {r.qty}.</b> Hand them over at the Caravan.</>}</p>
      )}
      {missed && <p className="a2-d-note">It cost nothing but the order. Another comes next week.</p>}
      {!missed && onGo && <Btn variant="paper" block onClick={(e: React.MouseEvent) => { e.stopPropagation(); onGo(); }}>{r.status === "offered" ? "Hear the order" : short === 0 ? "Deliver it" : "To the Caravan"}</Btn>}
    </>
  );
}

function PrizeRow({ p }: { p: DawnPrize }) {
  return (
    <div className="a2-d-also__row a2-d-prizerow">
      <Art src={p.icon ? `/assets/${p.icon}.webp` : "/assets/ui/icon_mallet.png"} fallback={<img src="/assets/ui/icon_mallet.png" alt="" />} />
      <div><b>{p.status === "soon" ? "A prize cart is coming to the Ring" : "The prize cart is at the Ring"}</b><span>{p.line}</span></div>
    </div>
  );
}

/** One price that moved on something in the reader's pack. */
function MoverLead({ m }: { m: NonNullable<DawnReport["movers"]>["items"][number] }) {
  const up = m.to >= m.from;
  const name = m.name ?? cap(m.good);
  return (
    <>
      <Eyebrow>In your pack</Eyebrow>
      <div className="a2-d-order">
        <GoodIcon good={m.good} size={54} />
        <div>
          <h2>{m.settled ? `${name}'s day price settled at` : `${name} closed at`} {m.to}, {up ? "up" : "down"} from {m.from}</h2>
          <p>You hold {m.holding}{m.effect ? <>, so that is <b className={m.effect >= 0 ? "a2-up" : "a2-down"}>{signed(m.effect)}</b> to your worth</> : null}. That was yesterday: the Market's board shows what it pays this morning.</p>
        </div>
      </div>
    </>
  );
}

/** Today's errands, as rows. */
function ErrandRows({ items }: { items: NonNullable<DawnReport["errands"]> }) {
  return (
    <div className="a2-d-rows">
      {items.slice(0, 3).map((e, i) => (
        <Row key={e.id} i={i}
             icon={<span className={cx("a2-errand", e.done && "is-done")} style={{ width: "auto", minHeight: 0, padding: 0 }}><span className="a2-errand__tick"><Icon.check /></span></span>}
             main={e.title}
             val={e.reward != null ? <Tag tone="gold">{typeof e.reward === "number" ? `+${e.reward}` : e.reward}</Tag> : undefined} />
      ))}
    </div>
  );
}

/** The last beat: the one thing worth doing first, with the day's errands under it. `also` caps the "what else is on"
    rows (the phone keeps two). */
function FirstCard({ r, move, also = 9 }: { r: DawnReport; move: FirstMove; also?: number }) {
  const items = r.errands ?? [];
  const teaser = r.teaser;
  useEffect(() => { const t = window.setTimeout(() => sfx.play("coo"), 300); return () => window.clearTimeout(t); }, []);
  // Pip's question was written at the close. If it leans on a fund that has since filled, say so instead of repeating it.
  const callStale = !!r.projectNow && r.projectNow.state !== "open" && /lighthouse|fund/i.test(r.today?.call?.prompt ?? "");
  const rows: React.ReactNode[] = [];
  if (r.tokens) rows.push(<TokenLine key="tok" t={r.tokens} />);
  if (r.prize) rows.push(<PrizeRow key="prize" p={r.prize} />);
  if (r.today?.call) rows.push(
    <div className="a2-d-also__row" key="call">
      <img src="/assets/ui/feather_2.png" alt="" />
      <div><b>{r.today.call.called ? "Your call is sealed" : "Pip's question today"}</b><span>{callStale ? "Pip wrote it before the lighthouse fund filled. The call still counts: read it fresh at the Roost." : r.today.call.prompt}</span></div>
    </div>);
  if (r.today?.harbour) rows.push(
    <div className="a2-d-also__row" key="hb">
      <img src="/assets/goods/fish.png" alt="" />
      <div>
        <b>The harbour is {r.today.harbour.band}</b>
        <span>{r.today.harbour.closed ? "The Crown has closed the water for now."
          : `${r.today.harbour.pct}% full${r.today.harbour.direction ? ` and ${r.today.harbour.direction}` : ""}.${r.today.harbour.quota != null ? ` Quota: ${r.today.harbour.quota} fish each.` : ""}`}</span>
      </div>
    </div>);
  // A teaser that the morning has already overtaken (the fund it counts down to has filled or failed) is dropped.
  const teaserOk = teaser && !(r.projectNow && /lighthouse|fund/i.test(`${teaser.title} ${teaser.detail ?? ""}`) && r.projectNow.state === "failed");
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
      {items.length > 0 && <ErrandRows items={items} />}
      {items.length > 0 && <p className="a2-d-note">Tick all three and the Guild leaves a chest.</p>}
      {rows.length > 0 && <div className="a2-d-also">{rows.slice(0, also)}</div>}
      {teaserOk && (
        <div className="a2-m-means">
          <img src="/assets/pip/pip_wink.png" alt="" />
          <div><b>Word around town</b><span>{teaser!.title}{teaser!.detail ? `. ${teaser!.detail}` : ""}</span></div>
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

const MORE_NAMES: Record<string, string> = { standing: "standings", stalls: "your Market trades", ring: "the Ring's carts", movers: "prices", works: "your works", news: "the Crier", project: "the lighthouse fund", patrons: "the Patrons' Wall", order: "the Caravan's order", week: "the new week" };

export function DawnMoment({ m, ctx }: { m: Extract<Moment, { kind: "dawn" }>; ctx: MomentCtx }) {
  const r = m.report;
  const state = useGame((s) => s.state);
  const short = !!state?.world.demo;
  // A phone gets the morning in three beats (the night, the reveal, today); a wide screen has room for the whole ledger.
  const phone = useMedia("(max-width: 759px)");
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
  const lead = useMemo(() => dawnLead(r), [r]);
  const [at, setAt] = useState(0);
  const [sealOpen, setSealOpen] = useState(false);
  const [more, setMore] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const last = at >= cards.length - 1;
  const still = reducedMotion();
  const card = cards[at];

  // Money that arrived unseen is held back from the purse (store.checkDawn) until its total has rolled.
  const left = useRef({ till: m.replay ? 0 : r.purse?.till ?? 0, stalls: m.replay ? 0 : r.purse?.stalls ?? 0, call: m.replay ? 0 : r.purse?.call ?? 0 });
  /** The seal breaks: the verdict shows, and only now do the call's coppers reach the purse. */
  const openSeal = () => {
    setSealOpen(true);
    const call = left.current.call;
    left.current.call = 0;
    if (call > 0) window.setTimeout(() => { sfx.play("ching"); ctx.release(call); }, reducedMotion() ? 0 : 700);
  };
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
    const rest = left.current.till + left.current.stalls + left.current.call;
    left.current = { till: 0, stalls: 0, call: 0 };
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
    if (sealed) { sfx.play("stamp"); haptic("heavy"); openSeal(); return; }
    if (last) { finish(move.place, move.params); return; }
    haptic("tap");
    sfx.play("page");
    setAt((n) => n + 1);
  };
  useEffect(() => { ctx.bind(next); ctx.skip(() => finish()); });

  const toShop = () => finish("shop");
  const give = () => finish("guild", { room: "lighthouse" });
  const callToday = () => finish("roost", { view: "call" });
  const toWall = () => finish("guild", { room: "patrons" });
  const toCaravan = () => finish("caravan");
  const toPlace = (p: PlaceId) => finish(p);
  const fresh = left.current;
  const stale = staleFund(r);
  const heldMover = lead?.kind === "mover" ? r.movers?.items.find((x) => x.good === lead.good) : undefined;

  const cta = card === "open" ? "Lift the shutters"
    : sealed ? "Break the seal"
    : last ? (move.cta ?? `Go to ${placeDef(move.place).short}`) : "Next";

  /** The one thing that changed, as the top of the phone's "today" tile. */
  const leadBlock = (l: DawnLead | null): React.ReactNode => {
    if (!l) return null;
    switch (l.kind) {
      case "wars": return r.wars ? <WarsCard r={r.wars} compact rows={4} /> : null;
      case "project": return r.project ? <ProjectCard r={r.project} now={r.projectNow} onGive={give} /> : null;
      case "week": return <WeekCard week={l.week} onGo={toPlace} />;
      case "order": return r.order ? <OrderCard r={r.order} onGo={toCaravan} /> : null;
      case "patron": return r.patrons ? <PatronCard r={r.patrons} onGo={toWall} /> : null;
      case "news": return r.headline ? <div className="a2-d-newslead"><HeadlineCard r={r.headline} compact stale={stale} /></div> : null;
      case "mover": return heldMover ? <MoverLead m={heldMover} /> : null;
      case "prize": return r.prize ? <PrizeRow p={r.prize} /> : null;
    }
  };

  /** Everything the three beats left out, for the reader who wants the whole ledger. */
  const rest: [string, React.ReactNode][] = [];
  if (phone && card === "page") {
    const lk = lead?.kind;
    if (r.project && lk !== "project") rest.push(["project", <ProjectCard r={r.project} now={r.projectNow} onGive={give} />]);
    if (r.newWeek && r.week && lk !== "week" && WEEK_OPENS[r.week]) rest.push(["week", <WeekCard week={r.week} onGo={toPlace} />]);
    if (r.order && lk !== "order") rest.push(["order", <OrderCard r={r.order} onGo={toCaravan} />]);
    if (r.patrons && lk !== "patron") rest.push(["patrons", <PatronCard r={r.patrons} onGo={toWall} />]);
    if (r.headline && lk !== "news") rest.push(["news", <HeadlineCard r={r.headline} compact stale={stale} />]);
    if (r.movers) rest.push(["movers", <MoversCard r={r.movers} max={4} />]);
    if (r.stalls) rest.push(["stalls", <StallsCard r={r.stalls} pay={pay} fresh={fresh.stalls} max={3} />]);
    if (r.ring) rest.push(["ring", <RingCard r={r.ring} />]);
    if (r.works && r.works.items.some((w) => w.idle || !w.made)) rest.push(["works", <WorksCard r={r.works} max={4} />]);
  }
  const openMore = () => {
    setMore(true);
    sfx.play("page");
    // Stall money that was held back for its own total lands now, with the tile that shows it.
    window.setTimeout(() => moreRef.current?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" }), 60);
  };
  const nightTile = !!(r.till || r.works || r.standing);

  return (
    <MomentFrame ctx={{ ...ctx, done: () => finish() }} dots={mode === "cards" ? cards.length : undefined} at={at}
                 skip={mode === "cards" && !last && card !== "open"} wide={card === "page"}
                 hint={card === "open" ? "Tap anywhere" : card === "page" ? null : "Tap to continue"}
                 foot={<>
                   <Btn variant="gold" size="lg" shine={last || card === "open"} disabled={!ready} onClick={card === "page" ? () => finish(move.place, move.params) : next}>{cta}</Btn>
                   {last && <button type="button" className="a2-d-later" onClick={() => finish()}>I will look around first</button>}
                 </>}>
      <div className="a2-dawn-bg" data-dim={card === "open" ? undefined : ""} />
      <AnimatePresence mode="wait">
        {card === "open" ? (
          <motion.div key="open" className="a2-dawn-open-wrap" exit={{ opacity: 0, transition: { duration: 0.2 } }}>
            <OpenCard r={r} />
          </motion.div>
        ) : card === "page" && phone ? (
          <motion.div key="page" className="a2-dawnpg a2-dawnpg--beats" initial={still ? false : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} onClick={(e) => e.stopPropagation()}>
            <header className="a2-dawnpg__head">
              <h1>Day {r.day}</h1>
              <p>
                {r.week != null ? `Week ${r.week}. ` : ""}
                {r.effort ? <>You wake with <b>{r.effort.now} effort</b>{r.effort.wasted ? `, and ${r.effort.wasted} spilled over the cap overnight.` : "."}</> : "The town was busy while you slept."}
              </p>
            </header>
            <div className="a2-dawnpg__grid">
              {nightTile && <Tile i={0} kind="night"><NightBeat rep={r} pay={pay} fresh={fresh.till} onShop={toShop} who={ctx.who} /></Tile>}
              {r.forecast && <Tile i={1} kind="call"><ForecastCard r={r.forecast} opened={sealOpen} onOpen={openSeal} onCallToday={callToday} brief /></Tile>}
              <Tile i={2} kind="first">
                {lead && <div className="a2-d-lead" data-lead={lead.kind}>{leadBlock(lead)}</div>}
                <FirstCard r={r} move={move} also={1} />
              </Tile>
              {rest.length > 0 && !more && (
                <button type="button" className="a2-d-morebtn" onClick={(e) => { e.stopPropagation(); openMore(); }}>
                  <span><b>The rest of the night</b><small>{rest.map(([k]) => MORE_NAMES[k] ?? k).join(", ")}</small></span>
                  <Icon.chevron />
                </button>
              )}
              {more && <div ref={moreRef} className="a2-d-rest">{rest.map(([k, node], i) => <Tile key={k} i={i} kind={k} flush={k === "news"}>{node}</Tile>)}</div>}
            </div>
          </motion.div>
        ) : card === "page" ? (
          <motion.div key="page" className="a2-dawnpg" initial={still ? false : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} onClick={(e) => e.stopPropagation()}>
            <header className="a2-dawnpg__head">
              <h1>Day {r.day}</h1>
              <p>
                {r.week != null ? `Week ${r.week}. ` : ""}
                {r.effort ? <>You wake with <b>{r.effort.now} effort</b>{r.effort.wasted ? `, and ${r.effort.wasted} spilled over the cap overnight.` : "."}</> : "The town was busy while you slept."}
              </p>
            </header>
            <div className="a2-dawnpg__grid">
              {(() => {
                let i = 0;
                const tiles: React.ReactNode[] = [];
                if (r.wars) tiles.push(<Tile key="wars" i={i++} kind="wars"><WarsCard r={r.wars} compact /></Tile>);
                if (r.till) tiles.push(<Tile key="till" i={i++} kind="till"><TillCard r={r.till} rep={r} pay={pay} fresh={fresh.till} onShop={toShop} max={3} /></Tile>);
                if (r.standing) tiles.push(<Tile key="standing" i={i++} kind="standing"><StandingCard r={r.standing} who={ctx.who} wars={!!r.wars} /></Tile>);
                if (r.forecast) tiles.push(<Tile key="call" i={i++} kind="call"><ForecastCard r={r.forecast} opened={sealOpen} onOpen={openSeal} onCallToday={callToday} /></Tile>);
                if (r.newWeek && r.week && WEEK_OPENS[r.week]) tiles.push(<Tile key="week" i={i++} kind="week"><WeekCard week={r.week} onGo={toPlace} /></Tile>);
                if (r.project) tiles.push(<Tile key="project" i={i++} kind="project"><ProjectCard r={r.project} now={r.projectNow} onGive={give} /></Tile>);
                if (r.order) tiles.push(<Tile key="order" i={i++} kind="order"><OrderCard r={r.order} onGo={toCaravan} /></Tile>);
                if (r.patrons) tiles.push(<Tile key="patrons" i={i++} kind="patrons"><PatronCard r={r.patrons} onGo={toWall} /></Tile>);
                if (r.stalls) tiles.push(<Tile key="stalls" i={i++} kind="stalls"><StallsCard r={r.stalls} pay={pay} fresh={fresh.stalls} max={3} /></Tile>);
                if (r.ring) tiles.push(<Tile key="ring" i={i++} kind="ring"><RingCard r={r.ring} /></Tile>);
                if (r.movers) tiles.push(<Tile key="movers" i={i++} kind="movers"><MoversCard r={r.movers} max={3} /></Tile>);
                if (r.works) tiles.push(<Tile key="works" i={i++} kind="works"><WorksCard r={r.works} max={3} /></Tile>);
                if (r.headline) tiles.push(<Tile key="news" i={i++} kind="news" flush><HeadlineCard r={r.headline} compact stale={stale} /></Tile>);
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
            {card === "headline" && r.headline ? <HeadlineCard r={r.headline} stale={stale} /> : (
              <div className="a2-m-card__pad">
                {card === "till" && r.till && <TillCard r={r.till} rep={r} also={mergedLines(r, cards)} pay={pay} fresh={fresh.till} />}
                {card === "works" && r.works && <WorksCard r={r.works} />}
                {card === "stalls" && r.stalls && <StallsCard r={r.stalls} pay={pay} fresh={fresh.stalls} />}
                {card === "movers" && r.movers && <MoversCard r={r.movers} />}
                {card === "standing" && r.standing && <StandingCard r={r.standing} who={ctx.who} wars={!!r.wars} />}
                {card === "forecast" && r.forecast && <ForecastCard r={r.forecast} opened={sealOpen} onOpen={openSeal} />}
                {card === "wars" && r.wars && <WarsCard r={r.wars} />}
                {card === "project" && r.project && <ProjectCard r={r.project} now={r.projectNow} onGive={give} />}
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
