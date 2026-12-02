/* Your Shop: the dressed shopfront as home, the shelves as planks with a tag
   hanging off each, and the doors to everything a shopkeeper does: stock and
   price, dress the shop, walk the Row, open up for the rush. This file owns
   which room you are in; each room is its own file. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Btn, cx, Icon, IconBtn, Loading, Portrait, PriceTag, Sheet } from "../../../ui";
import { ApiError } from "../../../api";
import { errandsOf, portraitUrl, rankOf } from "../../model";
import { game, useGame, useVariant } from "../../store";
import { errorLine, shopApi } from "./api";
import { BellRope, BellRow, BellSheet } from "./Bells";
import { Dress } from "./Dress";
import { awayLine, Goal, lastServed, nextGoal, noteServed, pace, rentLine, rentTonight, RestockPlan, restockPlan, servedOf } from "./goal";
import { GoodDots, lastRush, noteRush, remember, useShopMemory, wasSkipped } from "./memory";
import { PaysCard } from "./Pays";
import { practiceRush, RushDriver } from "./practice";
import { PracticeDoor } from "./PracticeDoor";
import { lookOver, Preflight } from "./Preflight";
import { Regulars } from "./Regulars";
import { recapLine, Reveal } from "./Reveal";
import { Row } from "./Row";
import { Rush } from "./Rush";
import { Plot, Shopfront, Street } from "./Shopfront";
import { Pile, StockSheet } from "./Stock";
import type { Front, HistoryDay, Kit, Pays, Reveal as RevealData, Rival, RushShelf, RushStart, Shelf } from "./types";
import { marketFor, marketWords, noteSensible, noteSuggest, recommend, shelfVerdict } from "./verdict";
import { Noticed, pieceWord } from "./voice";
import { standingLine, useShopWars } from "./wars";
import { frontArt, pieceArt } from "./kit";
import { count, fmt, folkName, goodName, PERK_KEY, perkChips, seatsFor, setSeats } from "./words";
import "./shop.css";

export type ShopView = "home" | "stock" | "rush" | "reveal" | "dress" | "row";

const LegacyShop = React.lazy(() => import("../legacy").then((m) => ({ default: m.ShopPlace })));

/** The starkest thing yesterday taught: a tag that sold nothing against a lower one that did (or the other way about). */
function lessonOf(shelves: Shelf[], history: Record<string, HistoryDay[]>, today?: number): string | null {
  if (today == null) return null;
  let best: { line: string; weight: number } | null = null;
  for (const s of shelves) {
    const rows = history[s.good_id] ?? [];
    const y = rows.find((r) => r.day === today - 1), was = rows.filter((r) => r.day < today - 1 && r.sold + r.walked > 0).sort((a, b) => b.day - a.day)[0];
    // a day's `price` is what units averaged (pushes and callbacks in it), so only the shelf TAG makes a test of the tag; no tag sent, no lesson
    if (!y || !was || y.tag == null || was.tag == null || y.tag === was.tag || y.sold + y.walked === 0) continue;
    const name = goodName(s.good_id), when = was.day === today - 2 ? "the day before" : `${today - 1 - was.day} days earlier`;
    const say = (n: number) => (n === 0 ? "none sold" : `${n} sold`);
    // two days are only a fair test of the tag when about the same number of people came by; otherwise say so, and point at what holds the crowd still
    const came = y.sold + y.walked, cameThen = was.sold + was.walked;
    const fair = (y.rush == null || was.rush == null || y.rush === was.rush) && Math.abs(came - cameThen) <= Math.max(1, Math.round(Math.max(came, cameThen) * 0.1));
    const caveat = fair ? "" : ` Different crowds on those two days, so this is not a clean comparison. The reveal and a practice rush keep the crowd the same.`;
    const yt = y.tag, wt = was.tag;
    if (yt > wt && y.sold < was.sold) best = pick(best, { line: `${name} tagged ${fmt(yt)}: ${say(y.sold)}. Tagged ${fmt(wt)} ${when}: ${say(was.sold)}.${caveat}`, weight: (was.sold - y.sold) * wt * (fair ? 2 : 1) });
    else if (yt < wt && y.sold * y.price < was.sold * was.price) best = pick(best, { line: `${name} tagged ${fmt(yt)} took ${fmt(y.sold * y.price)}, less than the ${fmt(was.sold * was.price)} it took tagged ${fmt(wt)} ${when}.${caveat}`, weight: (was.sold * was.price - y.sold * y.price) * (fair ? 2 : 1) });
  }
  return best?.line ?? null;
}
const pick = <T extends { weight: number }>(a: T | null, b: T): T => (!a || b.weight > a.weight ? b : a);

/** "Yesterday: 14 sold, 5 walked": the whole day in one line (the rush and the night together; the dawn card has the coppers). */
function Yesterday({ shelves, history, today }: { shelves: Shelf[]; history: Record<string, HistoryDay[]>; today?: number }) {
  const rows = shelves.filter((s) => s.yesterday && s.yesterday.sold + s.yesterday.walked > 0);
  if (!rows.length) return null;
  const sold = rows.reduce((n, s) => n + s.yesterday!.sold, 0), walked = rows.reduce((n, s) => n + s.yesterday!.walked, 0);
  const lesson = lessonOf(shelves, history, today);
  return (
    <section className="a2-night" aria-label="Yesterday">
      <span className="a2-night__text">
        <b>Yesterday:</b> {sold} sold{walked > 0 && <>, <em>{walked} walked</em></>}
      </span>
      {lesson && <span className="a2-night__lesson">{lesson}</span>}
    </section>
  );
}

/** The one thing being saved for, pinned to the shop home. */
function SavingFor({ goal, onTap, away }: { goal: Goal; onTap: () => void; /** how long the purse takes to get there, at the shop's recent pace */ away?: string | null }) {
  if (goal.kind === "done") {
    return (
      <button type="button" className="a2-save is-done" onClick={onTap}>
        <img className="a2-save__art" src="/assets/ui/icon_trophy.png" alt="" draggable={false} />
        <span className="a2-save__words"><small>The whole kit</small><b>Collection complete: {goal.owned} of {goal.total}</b></span>
        <Icon.chevron />
      </button>
    );
  }
  const rank = goal.kind === "rank";
  return (
    <button type="button" className={cx("a2-save", !rank && goal.reach && "is-reach", rank && "is-rank")} onClick={onTap}
            aria-label={rank ? `Your next spot opens at ${goal.name}, ${fmt(goal.togo)} renown to go` : `${goal.reach ? "Within reach" : "Saving for"}: ${goal.name}`}>
      <img className="a2-save__art" src={goal.art} alt="" draggable={false} />
      <span className="a2-save__words">
        <small>{rank ? "Every spot is dressed. The next one opens at" : goal.reach ? "Within reach right now" : "Saving for"}</small>
        <b>{goal.name}</b>
        <span className="a2-save__meter" aria-hidden><i style={{ width: `${Math.round(goal.progress * 100)}%` }} /></span>
      </span>
      <span className="a2-save__togo">
        {rank ? <><b className="a2-num">{fmt(goal.togo)}</b><small>renown to go</small></>
          : goal.reach ? <><b className="a2-num">{fmt(goal.price)}</b><small>{goal.grade ? "raise it" : goal.kind === "spot" ? "open it" : "try it on"}</small></>
            : <><b className="a2-num">{fmt(goal.togo)}</b><small>{away ? `to go, ${away}` : "to go"}</small></>}
      </span>
    </button>
  );
}

function ShelfRow({ s, front, dots, today, mood, fresh, onTap }: { s: Shelf; front: Front; dots?: GoodDots | null; today?: number; mood?: "up" | "down" | "flat"; fresh?: boolean; onTap: () => void }) {
  const bare = s.qty <= 0;
  const y = s.yesterday;
  const v = bare ? null : shelfVerdict(front, s, dots, today);
  return (
    <button type="button" className={cx("a2-shelf", bare && "is-bare", fresh && "is-fresh", v?.tone === "warn" && "is-dear")} onClick={onTap}
            aria-label={`${goodName(s.good_id)}: ${s.qty} on the shelf at ${s.price}. Change it.`}>
      <span className="a2-shelf__goods">
        <Pile good={s.good_id} n={s.qty} max={9} size={34} />
        <span className="a2-shelf__count a2-num">{s.qty}</span>
      </span>
      <span className="a2-shelf__tag"><PriceTag value={s.price} tilt={4} /></span>
      <span className="a2-shelf__plank" aria-hidden />
      <span className="a2-shelf__label">
        <b>{goodName(s.good_id)}</b>
        <small>
          {!v ? "Bare. Tap to put more out." : v.tone === "good" ? v.short : <em className={cx("a2-shelf__under", v.tone === "note" && "a2-shelf__under--note")}>{v.short}</em>}
          {mood && mood !== "flat" && <span className={cx("a2-shelf__mood", `is-${mood}`)}>{mood === "up" ? <Icon.up /> : <Icon.down />} tomorrow</span>}
        </small>
        {y && y.sold + y.walked > 0 && (
          <span className="a2-shelf__night">
            <span className="a2-shelf__pips" aria-hidden>
              {Array.from({ length: Math.min(12, y.sold + y.walked) }, (_, i) => <i key={i} className={i < Math.round((y.sold / (y.sold + y.walked)) * Math.min(12, y.sold + y.walked)) ? "is-on" : ""} />)}
            </span>
            Yesterday: <b>{y.sold}</b> sold{y.walked > 0 && <>, <b className="a2-shelf__walk">{y.walked}</b> walked</>}{y.tag != null ? <> on a <b>{fmt(y.tag)}</b> tag</> : y.sold > 0 ? <>, <b>{fmt(y.price)}</b> each on average</> : <> at <b>{fmt(y.price)}</b></>}
          </span>
        )}
      </span>
    </button>
  );
}

interface Practice { driver: RushDriver; real: RevealData; realSid: string; tags: Record<string, number> }

/** A few goods out for a whole street of customers: most would find nothing to buy, so the bell asks first. */
function thinOf(f: Front): { units: number; coming: number } | null {
  const units = f.shelves.reduce((n, s) => n + Math.max(0, s.qty), 0), coming = seatsFor(f.perks, f.stage5);
  return units > 0 && units * 3 < coming ? { units, coming } : null;
}

export function Shop({ initial, preflight, crateLook }: { initial?: ShopView; /** open on the look-over before the bell (the Lab) */ preflight?: boolean; /** open on the look-over before a crate is taken (the Lab) */ crateLook?: boolean }) {
  const wid = useGame((s) => s.wid);
  const state = useGame((s) => s.state);
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  const signals = useGame((s) => s.signals);
  const variant = useVariant();
  const mem = useShopMemory();
  const wars = useShopWars();
  /** false when the town calls the rush being run a grand opening but the shop had plainly traded before */
  const tutored = useRef(true);
  const [front, setFront] = useState<Front | null>(null);
  const [kit, setKit] = useState<Kit | null>(null);
  const [pays, setPays] = useState<Pays | null>(null);
  /** stamps classmates have left on this window */
  const [stamps, setStamps] = useState<{ today: number; week: number } | null>(null);
  const [bells, setBells] = useState(false);
  /** the look-over before a crate is taken on trust (a bell token is only rung from there) */
  const [crateOpen, setCrateOpen] = useState(!!crateLook);
  /** the bell was reached for over nearly bare shelves: one look before it is rung (the Lab can open on it) */
  const [thin, setThin] = useState(() => typeof location !== "undefined" && game().offline && /[?&]thin=1/.test(location.search));
  /** the Dress room opened on its lease, from the landlord's strip */
  const [dressAt, setDressAt] = useState<"lease" | null>(() => (typeof location !== "undefined" && game().offline && /[?&]lease=1/.test(location.search) ? "lease" : null));
  /** the shop payload has been re-read since the last rush closed, so what it says about the next rush can be trusted */
  const [settled, setSettled] = useState(true);
  /** a last rush this device never saw: whether its till really holds an unanswered question (read once, so the till never flags a rush with none) */
  const [lastAsks, setLastAsks] = useState<{ sid: string; asks: boolean } | null>(null);
  const [failed, setFailed] = useState<{ line: string; old: boolean } | null>(null);
  /** the last rush's till, read once, so "Stock like last time" knows what its shelves held when the bell rang */
  const [lastTill, setLastTill] = useState<{ sid: string; data: RevealData } | null>(null);
  /** what "Stock like last time" just did, said plainly on the home */
  const [restocked, setRestocked] = useState<{ put: RestockPlan["lines"]; short: RestockPlan["short"] } | null>(null);
  const [restocking, setRestocking] = useState(false);
  // `?view=dress` is an older spelling of `?room=dress` that links still carry
  const viewParam = useGame((s) => (s.place === "shop" ? s.params?.view : undefined));
  if (!initial && (viewParam === "dress" || viewParam === "row" || viewParam === "stock")) initial = viewParam;
  const [view, setView] = useState<ShopView>(initial && initial !== "stock" && initial !== "rush" && initial !== "reveal" ? initial : "home");
  /** what the street might remark on in the rush being run */
  const noticed = useRef<Noticed | null>(null);
  const [stock, setStock] = useState<{ open: boolean; focus: string | null }>({ open: initial === "stock", focus: null });
  // A link to another room that arrives while the shop is already open (Shop Row from an errand, Dress from a toast).
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return; }
    if (initial === "home" || initial === "dress" || initial === "row") setView((v) => (v === "rush" || v === "reveal" ? v : initial));
    else if (initial === "stock") setStock({ open: true, focus: null });
    else if (initial == null) setView((v) => (v === "dress" || v === "row" ? "home" : v));
  }, [initial]);
  const [pre, setPre] = useState(!!preflight);
  const [start, setStart] = useState<RushStart | null>(null);
  const [practice, setPractice] = useState<Practice | null>(null);
  const [reveal, setReveal] = useState<{ data: RevealData; sid: string; practice?: Practice; shelved?: string[] } | null>(null);
  /** the dry-run door, opened from the shop home once today's rush is spent */
  const [door, setDoor] = useState<{ real: RevealData; sid: string } | null>(null);
  const [opening, setOpening] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  /** seconds left on a rush that was stepped away from */
  const [openLeft, setOpenLeft] = useState<{ until: number } | null>(null);
  const [, setTick] = useState(0);
  const booted = useRef(false);
  const round = useRef(0);
  const shelved = useRef<string[] | undefined>(undefined);
  const today = state?.world.day;

  const load = useCallback(async () => {
    try {
      const f = await shopApi().front();
      noteSuggest(f); setSeats(f.stage5 ? 24 : 18);
      setFront(f); setFailed(null);
      return f;
    } catch (e) {
      const old = e instanceof ApiError && (e.status === 404 || e.status === 405 || e.status === 501);
      setFailed({ line: errorLine(e, "Your shop door is stuck. Try again."), old });
      return null;
    }
  }, []);
  const loadKit = useCallback(() => { shopApi().kit().then(setKit).catch(() => { /* the home runs without the saving-for chip */ }); }, []);
  // the town's own comparison of the counter and the Market; an older server has none, and the home runs without it
  const loadPays = useCallback(() => { shopApi().pays().then((p) => { noteSensible(p); setPays(p); }).catch(() => {}); }, []);
  const loadStamps = useCallback(() => {
    shopApi().cheers().then((c) => { const me = game().state?.player.id; setStamps(c ? c.shops[me ?? ""] ?? c.shops.me ?? null : null); }).catch(() => {});
  }, []);

  useEffect(() => { setFront(null); setKit(null); setPays(null); noteSensible(null); if (!wid) return; load(); loadKit(); loadPays(); loadStamps(); }, [load, loadKit, loadPays, loadStamps, wid]);
  // the day turned while the shop was open: yesterday's rush, rent and shelves are stale, so read them again (never mid-rush or on a till)
  const dayRef = useRef(today);
  useEffect(() => {
    if (today == null || dayRef.current === today) return;
    const was = dayRef.current; dayRef.current = today;
    if (was == null || view === "rush" || view === "reveal") return;
    load(); loadKit(); loadPays(); loadStamps();
  }, [today, view, load, loadKit, loadPays, loadStamps]);
  // the room is part of the address, so Back steps room, shop, town and a reload keeps the room
  useEffect(() => { game().setParams?.(view === "dress" || view === "row" ? { room: view } : {}); }, [view]);
  // each room starts at its top, whatever the last one was scrolled to
  useEffect(() => { document.querySelector(".a2-main .a2-view")?.scrollTo({ top: 0 }); }, [view]);

  // the server says the last rush is unanswered, but this device never saw its till: look once, so a rush with no question is never flagged
  const lastSid = front?.rush.last?.session_id ?? null, lastUnanswered = front?.rush.last?.answered === false && front?.rush.question_waiting === undefined;
  useEffect(() => {
    if (!lastSid || !lastUnanswered || mem.seen.includes(lastSid) || lastAsks?.sid === lastSid) return;
    let live = true;
    shopApi().rushGet(lastSid).then((r) => { if (live) setLastAsks({ sid: lastSid, asks: "reveal" in r && !!r.reveal.question && !r.reveal.answered }); }).catch(() => {});
    return () => { live = false; };
  }, [lastSid, lastUnanswered]); // eslint-disable-line react-hooks/exhaustive-deps

  // the last rush's shelves, for "Stock like last time" (one read per rush; the till keeps it after)
  const tillSid = front?.rush.last?.session_id ?? null;
  useEffect(() => {
    if (!tillSid || view !== "home" || lastTill?.sid === tillSid) return;
    let live = true;
    shopApi().rushGet(tillSid).then((r) => { if (live && "reveal" in r) setLastTill({ sid: tillSid, data: r.reveal }); }).catch(() => {});
    return () => { live = false; };
  }, [tillSid, view]); // eslint-disable-line react-hooks/exhaustive-deps

  // a rush left running: how long is left on its clock
  const openSid = front?.rush.open_session_id ?? null;
  useEffect(() => {
    if (!openSid || view !== "home") { setOpenLeft(null); return; }
    let live = true;
    shopApi().rushGet(openSid).then((r) => { if (live && "open" in r && r.open.remaining_s != null) setOpenLeft({ until: Date.now() + r.open.remaining_s * 1000 }); }).catch(() => {});
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => { live = false; clearInterval(t); };
  }, [openSid, view]);

  const openShop = useCallback(async (how?: { consign?: boolean }) => {
    if (opening) return;
    setOpening(true);
    try {
      // the free rushes come first; past them the bell rope is rung (the button said so before it was pressed)
      const s = await shopApi().rushStart(how?.consign ? { use_token: true, consign: true } : front?.rush.needs_token && !front.rush.open_session_id ? { use_token: true } : undefined);
      // a shop with a history is not coached through a "first" rush, whatever the town's book says
      tutored.current = !(front && s.grand_opening && (Object.values(front.history).some((h) => h.length > 0) || front.rush.regulars.some((r) => r.visits > 0) || front.shelves.some((x) => (x.sold_total ?? 0) > 0)));
      shelved.current = s.resumed ? undefined : s.shelves.filter((x) => x.qty > 0).map((x) => x.good_id);
      if (!s.resumed && front) {
        // what has changed since the bell last rang, for the one remark a rush that shows the town was looking
        const was = lastRush(), kitNow = front.equipped;
        const fresh = was ? kitNow.filter((id) => !was.kit.includes(id)).map(pieceWord).find(Boolean) ?? null : null;
        // a piece raised a grade since the bell last rang, and a plaque on the Patrons' Wall, are things the street remarks on too
        const raised = was?.grades ? kitNow.find((id) => (front.grades[id] ?? 0) > (was.grades?.[id] ?? 0)) ?? null : null;
        const gilded = raised ? { word: pieceWord(raised) ?? "kit", grade: front.grades[raised] } : null;
        const plaque = front.owner.patron && (front.owner.patron.plaques > (was?.plaques ?? front.owner.patron.plaques)) ? front.owner.patron.best?.fixture ?? null : null;
        const order = ["front_base", "front_fine", "front_grand"];
        const earlier: NonNullable<Noticed["earlier"]> = {};
        for (const f of Object.values(mem.folk)) if (f.last && today != null && f.lastDay === today) earlier[f.name] = f.last;
        noticed.current = { shop: front.owner.shop_name, fresh, newFront: !!was && order.indexOf(front.front) > order.indexOf(was.front), soldOut: !!was?.soldOut, rushes: (was?.rushes ?? 0) + 1, earlier, gilded, plaque };
        noteRush({ kit: kitNow, front: front.front, rushes: (was?.rushes ?? 0) + 1, soldOut: false, grades: { ...front.grades }, plaques: front.owner.patron?.plaques ?? 0 });
      }
      setPre(false); setCrateOpen(false); setRestocked(null);
      setPractice(null);
      setStart(s);
      setView("rush");
    } catch (e) {
      sfx.play("deny"); haptic("error");
      game().notify({ message: errorLine(e, "The shop would not open. Try again."), tone: "error", sound: false });
      load();
    } finally { setOpening(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opening, load, front]);

  const keep = useCallback((sid: string, data: RevealData) => { if (sid && sid !== "mock") remember(sid, data, game().state?.world.day ?? 0); }, []);

  const showTill = useCallback(async (sid: string) => {
    try {
      const r = await shopApi().rushGet(sid);
      if ("reveal" in r) { keep(sid, r.reveal); setReveal({ data: r.reveal, sid }); setView("reveal"); }
      else { setPractice(null); setStart(r.open); setView("rush"); }
    } catch (e) { game().notify({ message: errorLine(e, "The till book is shut. Try again."), tone: "error" }); }
  }, [keep]);

  /** the same crowd again, against new tags: a dry run on this device */
  const goAgain = useCallback((real: RevealData, realSid: string, tags: Record<string, number>) => {
    const f = front;
    if (!f) return;
    const rivals: Record<string, Rival[]> = {}, going: Record<string, number> = {};
    for (const s of f.shelves) { rivals[s.good_id] = s.rivals; going[s.good_id] = s.going; }
    const shelves: RushShelf[] = Object.keys(real.curves).filter((g) => real.curves[g].budgets.length > 0).map((g) => ({
      good_id: g, price: tags[g] ?? real.curves[g].your_tag,
      // the shelf as it stood when the real bell rang: what sold then, plus what is still out
      qty: Math.max(1, real.customers.filter((c) => c.good_id === g && c.outcome === "bought").reduce((n, c) => n + Math.max(1, c.qty), 0) + (f.shelves.find((x) => x.good_id === g)?.qty ?? 0)),
    }));
    const p = practiceRush({ reveal: real, shelves, rivals, going, perks: f.perks, round: round.current++ });
    setDoor(null);
    setPractice({ driver: p.driver, real, realSid, tags });
    setStart(p.start);
    setView("rush");
  }, [front]);

  const openDoor = useCallback(async (sid: string) => {
    try {
      const r = await shopApi().rushGet(sid);
      if ("reveal" in r) { keep(sid, r.reveal); sfx.play("open"); setDoor({ real: r.reveal, sid }); }
      else { setPractice(null); setStart(r.open); setView("rush"); }
    } catch (e) { game().notify({ message: errorLine(e, "Pip could not find the door wedge. Try again."), tone: "error" }); }
  }, [keep]);

  // the Lab can land straight in a room
  useEffect(() => {
    if (!front || booted.current) return;
    booted.current = true;
    if (initial === "rush") openShop();
    if (initial === "reveal") {
      const api = shopApi() as any;
      if (typeof api.cannedReveal === "function") api.cannedReveal().then((data: RevealData) => { remember("lab-canned", data, game().state?.world.day ?? 0); setReveal({ data, sid: "mock" }); setView("reveal"); load(); });
    }
  }, [front, initial, openShop, load]);

  if (failed?.old) return <React.Suspense fallback={null}><LegacyShop /></React.Suspense>;

  if (!front) {
    return (
      <div className="a2-shop a2-shop--wait">
        {failed ? (
          <div className="a2-shop__failed">
            <img src="/assets/pip/pip_idle.png" alt="" width={96} />
            <b>{failed.line}</b>
            <Btn variant="gold" onClick={() => { setFailed(null); load(); }}>Try the door again</Btn>
          </div>
        ) : <Loading label="Unlocking your shop" />}
      </div>
    );
  }

  const equipped = front.equipped.map((id) => ({ id, grade: front.grades[id] ?? 0 }));
  // the piece behind the tips, so the rush and the till can credit it
  const tipPiece = kit?.pieces.find((p) => p.equipped && p.perk && PERK_KEY[p.perk.kind] === "tip_pct") ?? null;
  const credit = { tips: tipPiece ? { name: tipPiece.name, art: pieceArt(tipPiece.id, tipPiece.asset) } : null };
  const goodsOut = front.shelves.filter((s) => s.qty > 0).map((s) => s.good_id);
  const goingNow: Record<string, number> = Object.fromEntries(front.shelves.map((s) => [s.good_id, s.going]));
  const tagsNow: Record<string, number> = Object.fromEntries(front.shelves.map((s) => [s.good_id, s.price]));

  if (view === "rush" && start) {
    const rivals: Record<string, Rival[]> = {}, going: Record<string, number> = {};
    for (const s of front.shelves) { rivals[s.good_id] = s.rivals; going[s.good_id] = s.going; }
    const pr = practice;
    const recs: Record<string, number> = {};
    for (const sh of start.shelves) { const r = recommend({ good: sh.good_id, going: going[sh.good_id] ?? 0, qty: sh.qty, dots: mem.dots[sh.good_id] ?? null, today }); if (r) recs[sh.good_id] = r.price; }
    return (
      <Rush key={start.session_id} start={start} equipped={equipped} rivals={rivals} going={going} driver={pr?.driver} practice={!!pr} noticed={noticed.current} recs={recs}
            tutored={tutored.current} credit={credit} wars={wars}
            onDone={(data, sid) => {
              setStart(null);
              if (pr) { setReveal({ data, sid, practice: pr }); setView("reveal"); return; }
              if (!tutored.current && data.grand_opening) data = { ...data, grand_opening: false };
              // the house tally is read at once, so the Wars say what this rush scored without waiting for the next refresh
              if (wars) void import("../guild/WarsPulse").then((m: any) => m.pulseNow?.()).catch(() => {});
              keep(sid, data); setLastTill({ sid, data });
              noteServed(game().state?.player.id ?? "", { ...servedOf(data), day: game().state?.world.day ?? 0 });
              setSettled(false);
              setReveal({ data, sid, shelved: shelved.current }); setView("reveal");
              load().then((f) => { setSettled(true); if (f) noteRush({ soldOut: f.shelves.length > 0 && f.shelves.every((x) => x.qty <= 0) }); });
              loadKit(); loadPays(); void game().refresh(); void game().refreshSignals(true);
            }}
            onLeave={() => { setView("home"); setStart(null); setPractice(null); load(); }} />
    );
  }
  if (view === "reveal" && reveal) {
    const pr = reveal.practice;
    return (
      <Reveal key={`${reveal.sid}${pr ? round.current : ""}`} data={reveal.data} sessionId={reveal.sid} shelved={reveal.shelved} going={goingNow} wars={wars} kit={kit} perks={front.perks}
              practice={pr ? { real: pr.real, tags: pr.tags } : undefined}
              tags={pr ? pr.tags : Object.fromEntries(Object.keys(reveal.data.curves).map((g) => [g, reveal.data.curves[g].your_tag]))}
              onPractice={(tags) => goAgain(pr ? pr.real : reveal.data, pr ? pr.realSid : reveal.sid, tags)}
              next={pr || !settled ? undefined : { rush: front.rush, stocked: front.shelves.some((x) => x.qty > 0), busy: opening }}
              onAgain={pr ? undefined : () => {
                // a bell rung from the till goes through the same look as one rung from the shop: nearly bare shelves ask first
                if (thinOf(front)) { setView("home"); setThin(true); return; }
                if (!lookOver(front, mem.dots, today).clear) { setView("home"); setPre(true); return; }
                openShop();
              }} onStock={() => { setView("home"); setPractice(null); load(); setStock({ open: true, focus: null }); }}
              onHome={() => {
                // a dry run hands back to the real till it came from, with the day's next rush still on offer there
                if (pr) { setPractice(null); setReveal({ data: pr.real, sid: pr.realSid, shelved: shelved.current }); return; }
                setView("home"); setPractice(null); load();
              }} onDress={() => { setView("dress"); setPractice(null); load(); }} />
    );
  }
  if (view === "dress") {
    return <Dress front={front} focus={dressAt} onBack={() => { setDressAt(null); setView("home"); loadKit(); }} onChanged={() => { load(); }} />;
  }
  if (view === "row") {
    return <Row onBack={() => { setView("home"); load(); }} onHome={() => setView("home")} />;
  }

  const rush = front.rush;
  const rank = rankOf(state);
  const rankName = front.owner.rank ?? (rank.known ? rank.name : null);
  const stocked = front.shelves.filter((s) => s.qty > 0);
  const packCount = front.stockable.reduce((n, s) => n + s.held, 0);
  const bare = stocked.length === 0;
  const mood = (g: string) => front.forecast.find((f) => f.good_id === g)?.mood;
  const chips = perkChips(front.perks);
  const openStock = (focus: string | null = null) => { sfx.play("open"); setStock({ open: true, focus }); };
  const goDress = (e?: React.MouseEvent, at: "lease" | null = null) => {
    sfx.play("open"); haptic("tap");
    if (e) fx.burst({ at: e, kind: "spark", n: 8, dist: 46 });
    setDressAt(at);
    setView("dress");
  };
  const closers = front.stage5 ? Math.floor(Math.max(0, front.perks.duration) / 5) : 0;
  const walkIns = seatsFor(front.perks, front.stage5);
  const dark = variant === "night";
  /** bare shelves and a token on the rope: a supplier will leave a crate on trust */
  const crate = bare && !rush.open_session_id && rush.consignment && rush.tokens?.can_use !== false ? rush.consignment : null;
  const canOpen = !rush.open_session_id && rush.available && !bare;
  const tokens = rush.tokens;
  /** the free rushes are spent and the doors open again on a bell token */
  const onToken = canOpen && rush.needs_token;
  // a shop that has plainly traded before is not offered a "grand opening" (a shopkeeper seeded mid-course)
  const veteran = Object.values(front.history).some((h) => h.length > 0) || rush.regulars.some((r) => r.visits > 0) || front.shelves.some((s) => (s.sold_total ?? 0) > 0);
  const grand = canOpen && rush.grand_opening && !veteran;
  const freeLeft = rush.free_left ?? Math.max(0, rush.limit - rush.used_today);
  const soldSoFar = front.shelves.reduce((n, s) => n + (s.sold_total ?? 0), 0);
  const spotsFree = Math.max(0, front.slots.open - front.slots.used);
  const look = lookOver(front, mem.dots, today);
  const served = lastServed(state?.player.id ?? "");
  const goal = nextGoal(kit, coins, rank, { idle: lastRush()?.idle, stage5: front.stage5, outside: served?.outside });
  const rentNow = rentTonight(front, today);
  const savePace = pace(front);
  /** goods in the pack come before a crate on trust: the crate is the gold button only when there is nothing of your own to sell */
  const crateFirst = !!crate && packCount === 0;
  const packLine = [...front.stockable].filter((p) => p.held > 0).sort((a, b) => b.held - a.held).slice(0, 2).map((p) => `${p.held} ${goodName(p.good_id).toLowerCase()}`).join(" and ");
  // the crate's good against the two live Market numbers (never a midpoint called "the Market price"), and the town's one read of it
  const crateMarket = crate ? marketFor(crate.good_id) : null;
  const crateRead = crate ? recommend({ good: crate.good_id, going: 0, qty: crate.qty, dots: null, today }) : null;
  // shut with no bell on the rope: the day's errands are the way back in, so say which one is next
  const errands = errandsOf(state, signals, null);
  const nextErrand = errands.items.find((e) => !e.done) ?? null;
  const errandsLeft = Math.max(0, errands.of - errands.done);
  const firstEver = !rush.last && rush.used_today === 0 && Object.values(front.history).every((h) => h.length === 0);
  const spent = !rush.open_session_id && !canOpen && !crate && !(bare && (freeLeft > 0 || !!tokens?.can_use));
  const canPractice = spent && !!rush.last?.session_id && (rush.last.units + (rush.last.walked ?? 0)) > 0;
  /* Pip's question waits on the rush it was put after, not on whichever rush rang last. The server's word wins when it sends one;
     otherwise this device's book: the oldest question put today or yesterday and not yet answered, then a last rush never seen here. */
  const waitingOn: string | null = (() => {
    if (rush.question_waiting !== undefined) return rush.question_waiting?.session_id ?? null;
    const open = (mem.asked ?? []).find((a) => (today == null || a.day >= today - 1) && !mem.answers[a.sid]);
    if (open) return open.sid;
    const l = rush.last;
    return l?.session_id && l.answered === false && !l.grand_opening && !wasSkipped(l.session_id) && !mem.seen.includes(l.session_id) && lastAsks?.sid === l.session_id && lastAsks.asks ? l.session_id : null;
  })();
  const toAnswer = !!waitingOn;
  /** the question is on an earlier rush than the one the till shows */
  const askEarlier = !!waitingOn && waitingOn !== rush.last?.session_id;
  /** shut with an empty rope: the chest of errands is the next bell, so the door points at it */
  const chase: { line: React.ReactNode; cta: string; sub: string; place: string } | null = !spent || !tokens || tokens.held > 0 || tokens.used_today >= tokens.per_day || !errands.fromServer || errands.claimed ? null
    : errands.chestReady ? { line: <>Your errands chest is ready to open, and it usually holds a bell token.</>, cta: "Open your chest", sub: "it usually holds a bell", place: "town" }
      : nextErrand ? { line: <>{errandsLeft === 1 ? "One errand" : `${errandsLeft} errands`} from the chest, and the chest usually holds a bell token. Next: <b>{nextErrand.title}</b>.</>, cta: "Earn a bell token", sub: errandsLeft === 1 ? "one errand to go" : `${errandsLeft} errands to go`, place: String(nextErrand.place && nextErrand.place !== "shop" ? nextErrand.place : "town") }
        : null;
  const secsLeft = openLeft ? Math.max(0, Math.ceil((openLeft.until - Date.now()) / 1000)) : null;
  /* "Stock like last time": the last rush's shelves again, as far as the pack allows, at today's tags; one tap, said plainly after */
  const plan = !rush.open_session_id && lastTill && lastTill.sid === rush.last?.session_id ? restockPlan(front, lastTill.data, lastTill.sid) : null;
  const canRestock = !!plan && plan.changes > 0 && plan.lines.length > 0;
  const planWords = (lines: RestockPlan["lines"]) => lines.map((l) => `${l.qty} ${goodName(l.good_id).toLowerCase()} at ${fmt(l.tag)}`).join(", ");
  const shortWords = (sh: RestockPlan["short"]) => sh.map((x) => (x.have <= 0 ? `no ${goodName(x.good_id).toLowerCase()} left (${x.want} went out last time)` : `only ${x.have} ${goodName(x.good_id).toLowerCase()} for last time's ${x.want}`)).join("; ");
  const restock = async (e?: React.MouseEvent) => {
    if (!plan || restocking) return;
    setRestocking(true); sfx.play("press"); haptic("press");
    try {
      // each shelf through the ordinary stocking route (the server checks the pack and moves the goods; nothing is made here)
      let done: { put: RestockPlan["lines"]; short: RestockPlan["short"] } | null = null;
      if (!done) {
        for (const l of plan.lines) {
          const sh = front.shelves.find((x) => x.good_id === l.good_id);
          if (!sh || sh.qty !== l.qty || sh.price !== l.tag) await shopApi().setShelf(l.good_id, l.tag, l.qty);
        }
        done = { put: plan.lines, short: plan.short };
      }
      sfx.play("stamp"); haptic("success");
      if (e) fx.burst({ at: e, kind: "spark", n: 14, dist: 60 });
      setRestocked(done);
      const f = await load();
      const g = done.put[0]?.good_id;
      if (f && g) { setFresh(g); setTimeout(() => setFresh((x) => (x === g ? null : x)), 900); }
      loadPays(); void game().refresh(); void game().refreshSignals(true);
    } catch (err) {
      sfx.play("deny"); haptic("error");
      game().notify({ message: errorLine(err, "The shelves would not take it. Try the Stock sheet."), tone: "error", sound: false });
      load();
    } finally { setRestocking(false); }
  };
  const ringBell = (e: React.MouseEvent) => {
    sfx.play(onToken ? "bell" : "press"); haptic("press"); fx.burst({ at: e, kind: "spark", n: onToken ? 16 : 10, dist: 60 });
    // nearly bare shelves ask first; shelves in order ring straight away; anything worth a second look gets the look-over first
    if (thinOf(front)) setThin(true);
    else if (look.clear) openShop(); else setPre(true);
  };

  return (
    <div className="a2-shop">
      <div className="a2-shop__stage">
        <Street tall night={dark}>
          <Plot owner={front.owner.portrait} ownerName={front.owner.name}>
            <Shopfront front={front.front} pieces={equipped} name={front.owner.shop_name} goods={goodsOut} lit={dark || canOpen}
                       label="Dress your shop" onClick={goDress} />
          </Plot>
        </Street>
        <div className="a2-shop__bar">
          <IconBtn label="Back to town" icon={<Icon.back />} onClick={() => game().go("town")} />
          <span className="a2-spacer" />
          <button type="button" className="a2-shop__rowbtn" onClick={() => { sfx.play("whoosh"); setView("row"); }}>
            Shop Row <Icon.chevron />
          </button>
        </div>
        <div className="a2-shop__side">
          {tokens && <BellRope tokens={tokens} onTap={() => { sfx.play("open"); setBells(true); }} />}
          {stamps && stamps.week > 0 && (
            <button type="button" className={cx("a2-shop__stamps", stamps.today > 0 && "is-today")} onClick={() => { sfx.play("whoosh"); setView("row"); }}
                    aria-label={`${stamps.today} ${stamps.today === 1 ? "stamp" : "stamps"} on your window today, ${stamps.week} this week. Walk the Row.`}>
              <img src="/assets/ui/stamp_lantern.png" alt="" draggable={false} />
              <b className="a2-num">{stamps.today > 0 ? stamps.today : stamps.week}</b>
              <small>{stamps.today > 0 ? "today" : "this week"}</small>
            </button>
          )}
        </div>
        <button type="button" className={cx("a2-shop__dresschip", spotsFree > 0 && "is-free")} onClick={() => goDress()}>
          <span className="a2-shop__hooks" aria-hidden>
            {Array.from({ length: Math.min(10, front.slots.open) }, (_, i) => <i key={i} className={i < front.slots.used ? "is-on" : ""} />)}
          </span>
          <span>{spotsFree > 0 ? `${spotsFree} ${spotsFree === 1 ? "spot" : "spots"} to dress` : "Dress the shop"}</span>
        </button>
      </div>

      <div className="a2-shop__deck a2-parchment">
        <div className="a2-shop__scroll">
          <header className="a2-shop__plate">
            <Portrait name={front.owner.name} src={portraitUrl(front.owner.portrait)} size={46} ring={rank.known ? rank.progress : undefined} />
            <span className="a2-grow">
              <h1 className="a2-h">{front.owner.shop_name}</h1>
              <small>{rankName ? `${rankName}. ` : ""}{front.owner.patron ? (front.owner.patron.first_patron ? "First Patron of the town. " : "A patron of the town. ") : ""}{front.slots.used} of {front.slots.open} spots dressed.</small>
            </span>
            <span className="a2-shop__sold" title="Sold from these shelves so far">
              <b className="a2-num">{fmt(soldSoFar)}</b><small>sold so far</small>
            </span>
          </header>

          {rush.last && (
            <button type="button" className={cx("a2-till", toAnswer && "is-ask")} onClick={() => { const sid = waitingOn ?? rush.last?.session_id; if (sid) showTill(sid); }}
                    disabled={!rush.last.session_id && !waitingOn}>
              <img src={toAnswer ? "/assets/pip/pip_talking.png" : "/assets/ui/bell.png"} alt="" />
              <span className="a2-grow">
                <b>{toAnswer ? (askEarlier ? "Pip's question from an earlier rush is waiting" : "Pip has a question about your rush") : "Today's rush"}</b>
                <small>{askEarlier ? "It is still in Pip's ledger, waiting for you. Tap to answer it." : recapLine({ revenue: rush.last.revenue, units: rush.last.units, walked: rush.last.walked ?? 0, stars: rush.last.stars })}{!askEarlier && rush.last.edge_pct != null && rush.last.edge_pct > 0 ? `. ${rush.last.edge_pct}% more than selling them all to the Market's buyers at once would have fetched.` : ""}</small>
              </span>
              {rush.last.session_id && <Icon.chevron />}
            </button>
          )}

          {rentNow && (() => {
            const cmp = front.rent?.compare ?? [], live = rentNow.sharePct > 0 && rentNow.takings > 0;
            // tonight's bill on the other fronts when there are takings to bill; last night's, side by side, when there are not
            const elsewhere = live ? rentNow.others.map((o) => `${fmt(o.due)} on the ${o.name}`)
              : rentNow.last == null ? [] : cmp.filter((c) => !c.current && c.days.length > 0).map((c) => `${fmt(c.days[c.days.length - 1].rent)} on the ${c.name}`);
            return (
              <button type="button" className="a2-landlord" onClick={(e) => goDress(e, "lease")}
                      aria-label={`Rent tonight: ${rentLine(rentNow)}. See the lease.`}>
                <img src={frontArt(front.front)} alt="" draggable={false} />
                <span className="a2-grow">
                  {firstEver && !live ? <b>Rent tonight: <span className="a2-num">{rentLine(rentNow)}</span>{rentNow.sharePct > 0 ? "" : ", every night"}</b> : <>
                  <b>{live ? <>Rent tonight so far: {rentNow.exact ? "" : "about "}<span className="a2-num">{fmt(rentNow.due)}</span></> : <>Rent tonight: <span className="a2-num">{rentLine(rentNow)}</span></>}</b>
                  <small>
                    {live ? <>{fmt(rentNow.fixed)} a night and {rentNow.sharePct}% of the {fmt(rentNow.takings)} your shop has taken today. Every sale before the close adds to it.</>
                      : rentNow.last != null ? <>Last night it came to {fmt(rentNow.last)}.</> : rentNow.sharePct > 0 ? <>The better the day, the bigger the landlord's share.</> : <>The same every night, whatever the day takes.</>}
                    {elsewhere.length > 0 && <> {live ? "The same day would cost" : "It would have been"} {elsewhere.join(", ")}.</>}
                  </small></>}
                </span>
                <Icon.chevron />
              </button>
            );
          })()}

          {wars && (
            <button type="button" className="a2-shopwars" style={{ "--house": wars.tint } as React.CSSProperties} onClick={() => { sfx.play("page"); game().go("guild", { params: { room: "wars" } }); }}
                    aria-label={`House ${wars.short}, ${standingLine(wars)}. Open the Market Wars.`}>
              <img src={`/assets/rank/house_${wars.key}.webp`} alt="" draggable={false} />
              <span className="a2-grow">
                <b>{wars.bells && !wars.bells.met ? `${wars.bells.title}: ${fmt(wars.bells.progress)} of ${fmt(wars.bells.target)} stars` : `Every rush star scores for House ${wars.short}`}</b>
                <small>{wars.bells && !wars.bells.met ? `Every star you earn at the counter counts. ${wars.short} is ${standingLine(wars)}.` : `${wars.short} is ${standingLine(wars)}${wars.starPts > 0 ? `. A star is worth ${wars.starPts}` : ""}.`}</small>
              </span>
              <Icon.chevron />
            </button>
          )}

          {crate && (
            <section className="a2-crate" aria-label="A crate on consignment">
              <Portrait name={crate.supplier.name} src={portraitUrl(crate.supplier.portrait)} size={52} />
              <div className="a2-grow">
                <span className="a2-shoplabel">{crateFirst ? "Bare shelves, and a bell on your rope" : "Or sell on trust, for a bell token"}</span>
                <b>{folkName(crate.supplier.name)} will leave you a crate</b>
                <p>{count(crate.good_id, crate.qty)}, on trust. You pay <b className="a2-num">{fmt(crate.wholesale)}</b> each for what sells, out of the till, and the rest goes back on the cart.</p>
                <span className="a2-crate__sum">
                  <span className="a2-crate__art" aria-hidden><Pile good={crate.good_id} n={crate.qty} max={4} size={26} /></span>
                  <span>They go out at <b className="a2-num">{fmt(crate.tag ?? crate.suggest_tag)}</b>, so every sale keeps about <b className="a2-num">{fmt(Math.max(0, (crate.tag ?? crate.suggest_tag) - crate.wholesale))}</b>.{crateMarket?.asks != null ? <> Stalls sell {goodName(crate.good_id).toLowerCase()} at <b className="a2-num">{fmt(crateMarket.asks)}</b> right now.</> : null}</span>
                </span>
                {!crateFirst && <Btn variant="paper" size="sm" onClick={() => { sfx.play("open"); setCrateOpen(true); }}>Look at the crate</Btn>}
              </div>
            </section>
          )}

          {pays && pays.goods.length > 0 && !bare && <PaysCard pays={pays} onPick={(g) => openStock(g)} />}

          {firstEver && !bare && !(pays && pays.goods.length > 0) && (
            <div className="a2-shop__pip" role="note">
              <img src="/assets/pip/pip_pointing.png" alt="" draggable={false} />
              <p><b>The Market is quick. The shop is where people pay for convenience.</b> Walk-ins often pay more than the stalls ask. After the bell you see what each would have paid.</p>
            </div>
          )}

          <Yesterday shelves={front.shelves} history={front.history} today={today} />

          <section className="a2-shelves" aria-label="Your shelves">
            <div className="a2-shelves__head">
              <span className="a2-shoplabel">Your shelves</span>
              <span className="a2-small">{bare ? "Nothing out yet" : `${stocked.reduce((n, s) => n + s.qty, 0)} out, ${packCount} more in your pack`}</span>
            </div>
            {restocked && (
              <p className="a2-restock__done" role="status">
                <img src="/assets/ui/stamp_lantern.png" alt="" draggable={false} onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
                <span>
                  {restocked.put.length > 0 ? <><b>Out on your shelves: {planWords(restocked.put)}.</b>{restocked.put.every((l) => l.pip) ? " Each at Pip's tag for today." : ""}</> : <b>Nothing to put out.</b>}
                  {restocked.short.length > 0 && <> Short: {shortWords(restocked.short)}.</>}
                </span>
              </p>
            )}
            {canRestock && !(bare && !spent) && (
              <button type="button" className="a2-restock" disabled={restocking} onClick={restock}>
                <img src="/assets/shopkit/basket.webp" alt="" draggable={false} />
                <span className="a2-grow">
                  <b>Stock like last time</b>
                  <small>{planWords(plan!.lines)}{plan!.lines.every((l) => l.pip) ? ", at Pip's tags" : ""}{plan!.short.length ? `. Short: ${shortWords(plan!.short)}` : ""}</small>
                </span>
                <Icon.chevron />
              </button>
            )}
            {front.shelves.map((s) => <ShelfRow key={s.good_id} s={s} front={front} dots={mem.dots[s.good_id] ?? null} today={today} mood={mood(s.good_id)} fresh={fresh === s.good_id} onTap={() => openStock(s.good_id)} />)}
            {(front.shelves.length < 4 || bare) && (
              <button type="button" className="a2-shelf a2-shelf--empty" onClick={() => openStock(null)}>
                <span className="a2-shelf__plank" aria-hidden />
                <span className="a2-shelf__hint">
                  <Icon.plus />
                  {packCount > 0
                    ? <>Put {front.shelves.length ? "something else" : "something"} out. You are carrying {[...front.stockable].sort((a, b) => b.held - a.held).slice(0, 3).map((p) => count(p.good_id, p.held)).join(", ")}.</>
                    : front.shelves.length ? <>An empty shelf. Make or buy more to fill it.</> : <>Your shelves are bare, and so is your pack. Make something at the Workshop first.</>}
                </span>
              </button>
            )}
          </section>

          {goal && <SavingFor goal={goal} onTap={() => goDress()} away={goal.kind === "piece" || goal.kind === "front" || goal.kind === "spot" ? awayLine(goal.togo, savePace) : null} />}

          {rank.known && !rank.next && rank.prestige && rank.prestige.toNext > 0 && (
            <button type="button" className="a2-save is-rank" onClick={() => { sfx.play("page"); game().go("guild"); }}
                    aria-label={`${fmt(rank.prestige.toNext)} renown to your next prestige star. Open the Guild Hall.`}>
              <img className="a2-save__art" src="/assets/ui/icon_star.png" alt="" draggable={false} />
              <span className="a2-save__words">
                <small>{rank.prestige.nextTitle && rank.prestige.nextTitle !== rank.prestige.title ? `It brings the title ${rank.prestige.nextTitle}` : "The top of the ladder, and still climbing"}</small>
                <b>{rank.prestige.stars > 0 ? "Your next prestige star" : "Your first prestige star"}</b>
                <span className="a2-save__meter" aria-hidden><i style={{ width: `${Math.round(Math.max(0, Math.min(1, rank.prestige.progress)) * 100)}%` }} /></span>
              </span>
              <span className="a2-save__togo"><b className="a2-num">{fmt(rank.prestige.toNext)}</b><small>renown to go</small></span>
            </button>
          )}

          <button type="button" className="a2-shop__perks" aria-label="What your shop does for you. Dress the shop." onClick={() => goDress()}>
            {chips.map((c) => (
              <span key={c.key} className="a2-perk a2-perk--sm"><b className="a2-num">{c.value}</b><small>{c.label}</small></span>
            ))}
          </button>

          <Regulars book={rush.regulars} />
        </div>

        <div className="a2-shop__doors">
          {rush.open_session_id ? <p className="a2-shop__ctanote">Your doors are still open. The clock is running.</p>
            : grand ? <p className="a2-shop__ctanote"><b>Your grand opening.</b> Pip stands at your elbow{firstEver ? "." : ", and a second rush is on the house today."}</p>
              : onToken ? <p className="a2-shop__ctanote">Today's free {rush.limit > 1 ? "rushes are" : "rush is"} spent. <b>A bell token opens the doors again</b>: you hold {tokens?.held ?? 1}.</p>
                : crateFirst && crate ? <p className="a2-shop__ctanote"><b>Nothing to sell? Ring a bell token anyway.</b> {folkName(crate.supplier.name)}'s crate goes on your shelf for this one rush.</p>
                : canOpen ? <p className="a2-shop__ctanote"><b>{walkIns} customers</b> on their way{closers > 0 ? <>, <b>{closers}</b> of them at closing time</> : null}. <b>{60 + front.perks.duration} seconds</b> on the clock{wars ? <>. Stars score for <b>{wars.short}</b></> : null}{rush.encore ? ". This one is on the house too" : rush.limit > 1 ? `, ${freeLeft} of ${rush.limit} rushes left today` : ""}.</p>
                  : bare && !spent ? <p className="a2-shop__ctanote">{packCount > 0 ? <>You are carrying <b>{packLine}</b>. Put {packCount === 1 ? "it" : "them"} out, hang a tag on {packCount === 1 ? "it" : "them"}, {freeLeft > 0 || !tokens ? "then ring the bell" : "and a bell token opens the doors"}.</> : "Bare shelves cannot open. Gather or craft at the Workshop, or buy at the Market."}</p>
                    : chase ? <p className="a2-shop__ctanote"><b>Shut, but not for long.</b> {chase.line} {canPractice && <button type="button" className="a2-linkbtn" onClick={() => openDoor(rush.last!.session_id!)}>Or run a practice rush</button>}</p>
                    : <p className="a2-shop__ctanote"><b>Shut for today.</b> {tokens && tokens.held > 0 ? "Two bells rung is the day's limit." : tokens ? <>A bell token would open it again. <button type="button" className="a2-linkbtn" onClick={() => { sfx.play("open"); setBells(true); }}>Where do bells come from?</button></> : rush.limit > 1 ? "Both rushes are spent. Fresh faces at dawn." : "Today's rush is spent. Fresh faces at dawn, and the shelves sell on overnight."}</p>}
          <div className="a2-shopdock">
            <button type="button" className="a2-shopdoor" onClick={() => openStock(null)}>
              <img src="/assets/shopkit/basket.webp" alt="" /><span>Stock</span>
            </button>
            {rush.open_session_id ? (
              <Btn variant="gold" size="lg" block shine busy={opening} onClick={() => openShop()} sound={false} className="a2-shop__tillbtn"
                   icon={<img className="a2-shop__bell" src="/assets/ui/bell.png" alt="" />}>
                {secsLeft === 0 ? "Count the till" : <>Back to the till{secsLeft != null && <span className="a2-shop__secs a2-num">{secsLeft}s</span>}</>}
              </Btn>
            ) : crate && crateFirst ? (
              <Btn variant="gold" size="lg" block shine busy={opening} sound={false} className="a2-shop__tokenbtn"
                   onClick={() => { sfx.play("open"); haptic("tap"); setCrateOpen(true); }}
                   icon={<BellRow held={1} cap={1} size={34} spend />}><span className="a2-shop__tokenlabel"><b>Take the crate</b><small>a look first, then the bell</small></span></Btn>
            ) : onToken ? (
              <Btn variant="gold" size="lg" block shine busy={opening} sound={false} onClick={ringBell} className="a2-shop__tokenbtn"
                   icon={<BellRow held={1} cap={1} size={34} spend />}><span className="a2-shop__tokenlabel"><b>Open again</b><small>rings a bell token</small></span></Btn>
            ) : canOpen ? (
              <Btn variant="gold" size="lg" block shine busy={opening} sound={false} onClick={ringBell}
                   icon={<img className="a2-shop__bell" src="/assets/ui/bell.png" alt="" />}>{grand ? "Grand opening" : rush.encore ? "Ring it again" : look.clear ? "Ring the bell" : "Open the shop"}</Btn>
            ) : bare && !spent && canRestock ? (
              <Btn variant="gold" size="lg" block shine busy={restocking} sound={false} className="a2-shop__tokenbtn" onClick={restock}>
                <span className="a2-shop__tokenlabel"><b>Stock like last time</b><small>{planWords(plan!.lines)}</small></span>
              </Btn>
            ) : bare && !spent ? (
              <Btn variant="gold" size="lg" block shine={packCount > 0} className={packCount > 0 ? "a2-shop__tokenbtn" : undefined} onClick={() => (packCount > 0 ? openStock(null) : game().go("workshop"))}>
                {packCount > 0 ? <span className="a2-shop__tokenlabel"><b>Stock the shelves</b><small>{packLine.split(" and ")[0]} in your pack</small></span> : "Go and make something"}
              </Btn>
            ) : chase ? (
              <Btn variant="gold" size="lg" block shine sound={false} className="a2-shop__tokenbtn" onClick={() => { sfx.play("page"); game().go(chase.place as any); }}><span className="a2-shop__tokenlabel"><b>{chase.cta}</b><small>{chase.sub}</small></span></Btn>
            ) : canPractice ? (
              <Btn variant="sage" size="lg" block sound={false} onClick={() => openDoor(rush.last!.session_id!)}
                   icon={<img className="a2-shop__bell" src="/assets/ui/bell.png" alt="" />}>Practice rush</Btn>
            ) : (
              <div className="a2-shop__shut">
                <b>Shut for today</b>
                <span>The Row opens again at dawn.</span>
              </div>
            )}
            <button type="button" className="a2-shopdoor" onClick={() => goDress()}>
              <img src="/assets/shopkit/sign_gilt.webp" alt="" /><span>Dress</span>
            </button>
          </div>
        </div>
      </div>

      <StockSheet open={stock.open} focus={stock.focus} front={front} onClose={() => setStock((s) => ({ ...s, open: false }))}
                  onSaved={(g) => { loadPays(); load().then((f) => { if (f) { setFresh(g); setTimeout(() => setFresh((x) => (x === g ? null : x)), 900); } }); void game().refresh(); void game().refreshSignals(true); }} />
      <Preflight open={pre} front={front} busy={opening} onClose={() => setPre(false)} onGo={() => openShop()} onFixed={load} wars={wars} />
      <BellSheet open={bells} onClose={() => setBells(false)} tokens={tokens} />
      {(() => {
        const t = thinOf(front);
        const token = !!rush.needs_token && !rush.open_session_id;
        const ringAnyway = () => { setThin(false); if (look.clear) openShop(); else setPre(true); };
        return (
          <Sheet open={thin && !!t} onClose={() => setThin(false)} title="Nearly bare shelves" label="Nearly bare shelves"
                 sub={t ? `${stocked.length === 1 ? count(stocked[0].good_id, t.units) : `${t.units} goods`} out for ${t.coming} customers` : undefined}
                 icon={<img src="/assets/ui/bell.png" alt="" width={44} height={44} />}
                 footer={t && (
                   <div className="a2-cratelook__foot">
                     {packCount > 0 ? (
                       <>
                         <Btn variant="gold" size="lg" block shine sound={false} onClick={() => { setThin(false); openStock(null); }}>Restock first</Btn>
                         <button type="button" className="a2-linkbtn" disabled={opening} onClick={ringAnyway}>{token ? "Ring a bell token anyway" : "Ring the bell anyway"}</button>
                       </>
                     ) : (
                       <>
                         <Btn variant="gold" size="lg" block busy={opening} sound={false} onClick={ringAnyway}
                              icon={token ? <BellRow held={1} cap={1} size={34} spend /> : <img className="a2-shop__bell" src="/assets/ui/bell.png" alt="" />}>{token ? "Ring a bell token anyway" : "Ring the bell anyway"}</Btn>
                         <button type="button" className="a2-linkbtn" onClick={() => { setThin(false); game().go("workshop"); }}>Make more at the Workshop first</button>
                       </>
                     )}
                   </div>
                 )}>
            {t && (
              <div className="a2-cratelook">
                <p className="a2-cratelook__read is-steep" role="note">
                  <img src="/assets/pip/pip_pointing.png" alt="" draggable={false} />
                  <span>
                    <b>{t.units === 1 ? "One sale" : `${t.units} sales at most`}, and {t.coming - t.units} of the {t.coming} who come would find nothing to buy.</b>{" "}
                    {packCount > 0 ? <>You are carrying <b>{packLine}</b>. Put {packCount === 1 ? "it" : "them"} out first and every customer is a chance at a sale{token ? ", for the same bell token" : ""}.</>
                      : token ? <>A bell token is spent the moment the doors open, however few goods are out.</> : <>Your free rush is spent the moment the doors open, however few goods are out.</>}
                  </span>
                </p>
              </div>
            )}
          </Sheet>
        );
      })()}
      <Sheet open={crateOpen && !!crate} onClose={() => setCrateOpen(false)} title="Before you take the crate" label="Before you take the crate"
             sub={crate ? `${folkName(crate.supplier.name)} leaves ${count(crate.good_id, crate.qty)} on trust` : undefined}
             icon={crate ? <Portrait name={crate.supplier.name} src={portraitUrl(crate.supplier.portrait)} size={44} /> : undefined}
             footer={crate && (
               <div className="a2-cratelook__foot">
                 <Btn variant="gold" size="lg" block shine busy={opening} sound={false} className="a2-shop__tokenbtn"
                      onClick={(e) => { sfx.play("bell"); haptic("press"); fx.burst({ at: e, kind: "spark", n: 16, dist: 60 }); openShop({ consign: true }); }}
                      icon={<BellRow held={1} cap={1} size={34} spend />}><span className="a2-shop__tokenlabel"><b>Take it and ring the bell</b><small>rings a bell token</small></span></Btn>
                 {packCount > 0 && <button type="button" className="a2-linkbtn" disabled={opening} onClick={() => { setCrateOpen(false); openStock(null); }}>Stock my own {packLine} instead</button>}
               </div>
             )}>
        {crate && (() => {
          const tag = crate.tag ?? crate.suggest_tag, keep = Math.max(0, tag - crate.wholesale);
          // a tag past the town's band (1.6 times what the stalls ask), or well over its own read, is worth a second look before a bell is spent
          const asks = crateMarket?.asks ?? null, said = marketWords(crate.good_id, crateMarket);
          const steep = (asks != null && tag > asks * 1.6) || (!!crateRead && crateRead.confidence !== "too_few" && tag > crateRead.price * 1.15);
          return (
            <div className="a2-cratelook">
              <div className="a2-cratelook__row">
                <span className="a2-cratelook__pile" aria-hidden><Pile good={crate.good_id} n={crate.qty} max={8} size={30} /></span>
                <span className="a2-cratelook__tag"><PriceTag value={tag} tilt={-3} /></span>
              </div>
              <ul className="a2-cratelook__facts">
                <li><b className="a2-num">{count(crate.good_id, crate.qty)}</b> go on your shelf for this one rush, tagged at <b className="a2-num">{fmt(tag)}</b>. You can move the tag while the doors are open.</li>
                <li>{folkName(crate.supplier.name)} takes <b className="a2-num">{fmt(crate.wholesale)}</b> for each one that sells, out of the till. You keep about <b className="a2-num">{fmt(keep)}</b> a sale.</li>
                <li>What does not sell goes back on the cart. It costs you the bell token and nothing else.</li>
                <li>Sold from your own stock at that tag, the whole <b className="a2-num">{fmt(tag)}</b> a sale would be yours, against <b className="a2-num">{fmt(keep)}</b> on trust. The crate is the fallback, not the better deal.</li>
              </ul>
              <p className={cx("a2-cratelook__read", steep && "is-steep")} role="note">
                <img src={steep ? "/assets/pip/pip_pointing.png" : "/assets/pip/pip_idle.png"} alt="" draggable={false} />
                <span>
                  {crateRead?.line ? <><b>{crateRead.line}</b> </> : null}
                  {said ? <>Right now {said}. </> : null}
                  {steep ? <>A tag of {fmt(tag)} is well over {crateRead && crateRead.confidence !== "too_few" && tag > crateRead.price * 1.15 ? <>the {fmt(crateRead.price)} Pip reads for it</> : "what the stalls ask"}, so expect some to walk. Turn it down at the counter if the first few balk.</> : <>Walk-ins pay for convenience, so a tag a little over what the stalls ask can hold.</>}
                </span>
              </p>
              {wars && <p className="a2-cratelook__wars"><img src={`/assets/rank/house_${wars.key}.webp`} alt="" draggable={false} />Every sale is a shot at a star for House {wars.short}.</p>}
            </div>
          );
        })()}
      </Sheet>
      <Sheet open={!!door} onClose={() => setDoor(null)} title="A practice rush" label="A practice rush" sub="Today's crowd, one more time"
             icon={<img src="/assets/ui/bell.png" alt="" width={44} height={44} />}>
        {door && <PracticeDoor reveal={door.real} tags={tagsNow} going={goingNow} onGo={(tags) => goAgain(door.real, door.sid, tags)} className="a2-dry--sheet" />}
      </Sheet>
    </div>
  );
}
