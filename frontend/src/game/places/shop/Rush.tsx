/* The Shop Rush: sixty seconds behind your own counter. Every beat is the
   server's: it deals the customer, decides the sale and sends the next face.
   This screen only performs it. Budgets are never known here until the
   reveal; a slow answer shows a busy bell, a dropped line offers a retry and
   then catches up with whatever the server settled. */
import { holdMoments } from "../../moments/hold";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { Coin, cx, Icon, IconBtn, Portrait } from "../../../ui";
import { portraitUrl } from "../../model";
import { game } from "../../store";
import { errorLine, isDropped, isStale, shopApi } from "./api";
import { kitArtFallback, pieceArt, spotOf } from "./kit";
import { noteRush } from "./memory";
import { Pile } from "./Stock";
import { useHold } from "./TagRuler";
import { noteBellStock } from "./practice";
import { marketFor, noteMarket, suggestFor } from "./verdict";
import type { RushDriver } from "./practice";
import { purseCue, pushLesson, pushPraise, stanceOf } from "./tells";
import type { ActResponse, Customer, CustomerType, Reveal, Rival, RushAction, RushShelf, RushStart, Standing, Tell } from "./types";
import { makeVoice, Noticed, shownSteal } from "./voice";
import { ShopWars, starsLeft } from "./wars";
import { count, folkName, fmt, goodName, snap, stepFor, tidyLine, TYPE_LABEL, unit } from "./words";

type Phase = "banner" | "enter" | "wait" | "sending" | "result" | "idle" | "closing" | "counting" | "dropped";
type Emote = { kind: "offer" | "steal" | "happy" | "grumble" | "walk" | "rival" | "think"; text: string } | null;

/** How a face the shop knows is greeted. */
const KNOWN: Record<Standing, { chip: string; hail: string } | null> = {
  fond: { chip: "An old friend", hail: "Your regular!" }, warm: { chip: "Back again", hail: "Back again!" }, wary: { chip: "Wary of you", hail: "Remembers last time" }, new: null,
};
/** Which button Pip is pointing at, from his line (the grand opening). */
const coached = (line?: string | null, action?: string | null): "ring" | "push" | "pair" | null =>
  action === "ring" || action === "push" ? action : action === "upsell" ? "pair" : !line ? null : /take two|shave the price/i.test(line) ? "pair" : /little more|room in it/i.test(line) ? "push" : /ring it up/i.test(line) ? "ring" : null;

/** A wait that only exists for an animation: nearly skipped when motion is reduced. */
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? Math.min(ms, 120) : ms));
/** A beat for reading: kept (a little shorter) when motion is reduced, so a result is never swept away unread. */
const hold = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? Math.max(420, ms * 0.8) : ms));

/* How a haggle tends to go, from what is on the counter: the closer their offer sits to the tag, the likelier they stretch.
   (Each kind of customer opens a known share under what they can really pay.) A word, never a number: the purse stays hidden. */
const OPEN_LOW: Record<CustomerType, [number, number]> = { regular: [0.84, 0.94], thrifty: [0.78, 0.9], flush: [0.88, 0.96], shopper: [0.85, 0.95], caravan: [0.76, 0.86] };
const GIVE: Record<CustomerType, number> = { regular: 0.04, thrifty: 0.015, flush: 0.055, shopper: 0.035, caravan: 0.02 };
const share = (v: number, lo: number, hi: number) => Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
function chance(c: Customer, price: number, tag: number, charm = 0): number {
  const o = c.opening;
  if (o.kind === "rival" && o.rival) {
    // a shopper pays a hair over the other shop at most
    const over = price / Math.max(1, o.rival.price) - 1;
    return price >= tag ? 1 - share(over, GIVE.shopper * 0.5, 0.06 + GIVE.shopper) : 1 - share(over, 0, 0.06);
  }
  if (o.offer == null || o.offer <= 0) return 0.5;
  const [lo, hi] = OPEN_LOW[c.type] ?? OPEN_LOW.regular;
  const need = o.offer / price * (price >= tag ? 1 + (GIVE[c.type] ?? 0.03) + charm / 100 : 1);
  return share(need, lo, hi);
}
const oddsWord = (p: number) => (p >= 0.72 ? "likely" : p >= 0.34 ? "coin flip" : "long shot");

/** Text that types itself out, the way a customer talks. */
function useTyped(text: string): string {
  const [n, setN] = useState(text.length);
  useEffect(() => {
    if (reducedMotion() || !text) { setN(text.length); return; }
    setN(0);
    const t = window.setInterval(() => setN((k) => { if (k >= text.length) { clearInterval(t); return k; } return k + 2; }), 22);
    return () => clearInterval(t);
  }, [text]);
  return text.slice(0, n);
}

/** What there is to read about the customer on the counter: what they do, never what they hold. */
function Notice({ tells, known }: { tells: Tell[]; /** a face the shop knows: how they feel is on their ribbon, so the stance line is left out */ known?: boolean }) {
  const list = known ? tells.filter((t) => t.about !== "temper") : tells;
  if (!list.length) return null;
  return (
    <span className="a2-rush__notice" aria-label="What you notice">
      <img src="/assets/ui/icon_eye.png" alt="" draggable={false} />
      <span>
        {list.map((t, i) => (
          <em key={t.id + i} className={`is-${t.about}`} style={{ animationDelay: `${0.18 + i * 0.16}s` }}>{t.about === "memory" ? t.text.replace(/^Visit \d+\.\s*/, "") || t.text : t.text}</em>
        ))}
      </span>
    </span>
  );
}

/** The purse cue as a prop by the customer's hand: coins counted out, weighed, jingling or spilling. Drawn from the public tell alone. */
function PurseProp({ cue }: { cue: NonNullable<ReturnType<typeof purseCue>> }) {
  if (cue === "hidden") return null;
  return (
    <span className={cx("a2-rush__prop", `a2-rush__prop--${cue}`)} aria-hidden>
      {cue === "spill" ? <><img className="a2-rush__heap" src="/assets/fx/coin_pile.webp" alt="" /><img className="a2-rush__drop" src="/assets/ui/coin.png" alt="" /></>
        : Array.from({ length: cue === "weigh" ? 1 : 3 }, (_, i) => <img key={i} src="/assets/ui/coin.png" alt="" style={{ animationDelay: `${i * (cue === "count" ? 0.55 : 0.09)}s` }} />)}
    </span>
  );
}

function HaggleBtn({ tone, label, price, hot, odds, onPress, disabled }: {
  tone: "take" | "meet" | "firm"; label: string; price: number; hot?: string; odds?: string; onPress: () => void; disabled?: boolean;
}) {
  return (
    <button type="button" className={cx("a2-rush__hag", `a2-rush__hag--${tone}`)} disabled={disabled}
            onPointerDown={() => { if (!disabled) { sfx.play("press"); haptic("press"); } }} onClick={onPress}>
      <small>{label}</small>
      <b className="a2-num"><Coin size={20} />{fmt(price)}</b>
      {odds && <em className={cx("a2-rush__odds", /^under the/.test(odds) ? "is-under" : `is-${odds.replace(/\s/g, "")}`)}>{odds}</em>}
      {hot && <kbd>{hot}</kbd>}
    </button>
  );
}

export function Rush({ start, equipped, rivals, going, onDone, onLeave, driver, practice, noticed, recs, tutored, credit, wars }: {
  /** false when the town calls this a grand opening but the shop has plainly traded before (a shopkeeper seeded mid-course): no coaching */
  tutored?: boolean;
  /** the kit piece that earns the tips, so a tip is credited to it */
  credit?: { tips?: { name: string; art: string } | null } | null;
  /** the player's house while the Market Wars run: every star scores for it */
  wars?: ShopWars | null;
  /** the one recommended tag per good (shop/verdict.ts), so a mid-rush fix points where the tag sheet would */
  recs?: Record<string, number>;
  /** what the street might remark on: the shop's name, a new piece, a sell-out */
  noticed?: Noticed | null;
  start: RushStart;
  /** equipped kit pieces, so the cat and the awning are at the counter too */
  equipped: { id: string; asset?: string | null }[];
  /** classmates' tags by good, for the line under the tag */
  rivals: Record<string, Rival[]>;
  /** what the Market pays for each good on the shelves */
  going: Record<string, number>;
  onDone: (reveal: Reveal, sessionId: string) => void;
  /** step away without closing: the session stays open on the server */
  onLeave: () => void;
  /** who deals and settles: the town (default), or a dry run on this device */
  driver?: RushDriver;
  /** a dry run: nothing reaches the purse, so nothing flies to it */
  practice?: boolean;
}) {
  const town: RushDriver = driver ?? shopApi();
  // what they say: written here from who they are, what they show and what the shop's book remembers (shop/voice.ts)
  const voice = useRef(makeVoice(start.session_id, practice ? null : noticed, (g) => rivals[g]?.[0]?.name ?? null)).current;
  const [phase, setPhase] = useState<Phase>("banner");
  // A rank-up or a streak purse waits until the bell: nothing covers the counter mid-rush.
  useEffect(() => holdMoments("rush"), []);
  const [cust, setCust] = useState<Customer | null>(null);
  const [gone, setGone] = useState<"" | "sold" | "walk">("");
  const [line, setLine] = useState("");
  const [emote, setEmote] = useState<Emote>(null);
  const grand = !!start.grand_opening && !practice && tutored !== false;
  const [banner, setBanner] = useState<{ t: string; s?: string } | null>(practice ? { t: "Dry run", s: "Same faces, new tags" }
    : start.resumed ? { t: "Back at the counter", s: "" } : start.consignment ? { t: "On consignment", s: `${folkName(start.consignment.supplier.name)}'s crate of ${count(start.consignment.good_id, start.consignment.qty)}` } : grand ? { t: "Grand opening!", s: "Pip is at your elbow" } : start.token_spent ? { t: "Open again!", s: "One more, on the bell" } : { t: "Open!", s: "Here they come" });
  /** a price named over the tag is in the air: the customer is thinking it over */
  const [asking, setAsking] = useState<{ price: number; pair: boolean } | null>(null);
  const [coach, setCoach] = useState<string | null>(grand && !start.resumed ? start.coach ?? null : null);
  const [shelves, setShelves] = useState<RushShelf[]>(start.shelves);
  const [streak, setStreak] = useState(start.streak ?? 0);
  const [stars, setStars] = useState(start.stars ?? 0);
  const [take, setTake] = useState(start.revenue ?? 0);
  const [left, setLeft] = useState(Math.ceil(start.remaining_s ?? start.duration_s));
  const [trail, setTrail] = useState<{ name: string; portrait?: string | null; ok: boolean }[]>([]);
  const [pending, setPending] = useState<{ good_id: string; price: number } | null>(null);
  const [slow, setSlow] = useState(false);
  const [patience, setPatience] = useState<{ key: number; ms: number } | null>(null);
  const [problem, setProblem] = useState("");
  const [dearRun, setDearRun] = useState(0);
  /** a customer who found the tag too dear is standing there: match the market, or let them go */
  const [dear, setDear] = useState<{ i: number; to: number; label: string; /** the keep-or-lower question was answered "keep" at this tag already */ again?: boolean } | null>(null);
  /** the town is holding the clock for the customer at the counter */
  const [held, setHeld] = useState(false);
  const [lost, setLost] = useState<Record<string, number>>({});
  const [frac, setFrac] = useState(1);
  const [ding, setDing] = useState(0);
  const [lastCall, setLastCall] = useState(false);
  /** short phones: the tag stepper is folded away until the tag on the counter is tapped (or the tag is losing people) */
  const [tagOpen, setTagOpen] = useState(false);
  /** per good, the lowest price somebody walked away from in this rush: no chip suggests asking that much again */
  const [walkedAt, setWalkedAt] = useState<Record<string, number>>({});
  /** Pip has this customer by the sleeve (the grand opening): nobody walks while the choices are being read */
  const [waitsForYou, setWaitsForYou] = useState(false);
  /** the price a walk-out was just answered with ("the new tag greets the next one") */
  const [mended, setMended] = useState<number | null>(null);
  const [last, setLast] = useState<{
    sold: boolean; coins: number; tip: number; qty: number; good: string; timedOut: boolean; tag: number; name: string; mood: string; asked: number | null; rival: { name: string; price: number } | null;
    push: "landed" | "missed" | "walked" | null; extra: number; upsell: "took" | "declined" | null; price: number; note: string | null;
  } | null>(null);
  /** the good the tag row is showing: it stays put while the counter is empty */
  const shownGood = useRef<string | null>(null);

  const refs = {
    scene: useRef<HTMLDivElement>(null), cust: useRef<HTMLImageElement>(null), pile: useRef<HTMLDivElement>(null),
    bell: useRef<HTMLImageElement>(null), streak: useRef<HTMLSpanElement>(null), stars: useRef<HTMLSpanElement>(null),
    tag: useRef<HTMLDivElement>(null), house: useRef<HTMLSpanElement>(null),
  };
  const live = useRef({
    alive: true, phase: "banner" as Phase, cust: null as Customer | null, deadline: Date.now() + (start.remaining_s ?? start.duration_s) * 1000,
    pending: null as { good_id: string; price: number } | null, lastAct: null as { i: number; action: RushAction; price?: number } | null,
    patienceT: 0, lastCall: false, closing: false, streak: start.streak ?? 0, stars: start.stars ?? 0, served: 0, asked: null as number | null,
    matchAndGo: () => {}, shelves: start.shelves, fixFor: (_g: string, _tag: number, _c?: Customer | null): { to: number; label: string } | null => null,
    halfOk: (_c: Customer): boolean => true, greeted: new Set<number>(), ask: (_price: number) => {}, pair: () => {},
    /** when the server holds its clock for a coached customer, the moment the hold began */
    heldAt: 0, lowerOk: (_c: Customer): boolean => false,
    /** a too-dear customer was offered a lower price, for them alone: the tag they balked at, to put back for everyone after */
    lowerFrom: null as { i: number; good: string; tag: number } | null,
    /** the customer (by i) who said yes to a callback price: they ring up at that price, with no ask on top */
    agreed: null as { i: number; price: number } | null,
    /** per good, the tag the keep-or-lower question was last answered "keep" at */
    dearKept: {} as Record<string, number>,
    /** per good, the tag a too-dear customer was let go at BY A TAP (a customer who walked by themselves chose nothing) */
    keptByHand: {} as Record<string, number>,
    /** per good, the tag the "put off" count belongs to: a count never follows the tag to a new number */
    lostTag: {} as Record<string, number>,
    /** what a regular remembers of last time, and who said it first: one memory is one remark a rush */
    memSeen: new Map<string, number>(), starsScored: 0, lastI: -1, closingSaid: false,
  });
  const L = live.current;
  const phaseTo = (p: Phase) => { L.phase = p; setPhase(p); };
  /** one more customer put off by `tag`: the count starts again whenever the tag they balked at is a different one */
  const bumpLost = (g: string, tag: number) => {
    const same = L.lostTag[g] === tag;
    L.lostTag[g] = tag;
    setLost((m) => ({ ...m, [g]: same ? (m[g] ?? 0) + 1 : 1 }));
  };

  const fast = () => L.deadline - Date.now() < 10_000;
  /* Pip's coaching reads the same tell the card shows: "meet halfway" is only his advice when the offer is not already close to
     all they have. A folded-arms haggler is told the truth (take it or let them go), with the Market's own number beside it. */
  const coachLine = (c: Customer): string | null => {
    const line = c.coach ?? null;
    if (!line || c.opening.kind !== "offer" || c.opening.offer == null) return line;
    const floorTell = c.tells.some((t) => t.id === "arms_folded" || t.id === "purse_away");
    const firmTell = c.tells.some((t) => t.id === "still_reaching" || t.id === "has_not_left");
    const pays = marketFor(c.good_id)?.pays ?? null;
    if (floorTell) return `That offer is close to all they have, so meeting halfway will not reach them. Take the ${fmt(c.opening.offer)} or let them go${pays != null ? `: the Market pays ${fmt(pays)}` : ""}.`;
    if (firmTell) return "They still want it. Hold firm, or meet halfway if you would rather be sure of the sale.";
    return line;
  };

  /* ───────── the clock ───────── */

  const finish = useCallback(async (why?: string) => {
    if (L.closing) return;
    L.closing = true;
    // how the street ended: seconds still on the clock when the last customer left, so the kit ladder can say what would pay off
    if (!practice) noteRush({ idle: why === "no_more" ? Math.max(0, Math.round((L.deadline - Date.now()) / 1000)) : 0 });
    clearTimeout(L.patienceT);
    setPatience(null);
    setDear(null);
    phaseTo("closing");
    setEmote(null);
    setBanner(why === "sold_out" ? { t: "Sold out!", s: "Every shelf is bare" } : why === "no_more" ? { t: "That is everyone", s: "The street has gone quiet" } : { t: "Closing bell", s: "Shutters down" });
    sfx.play("bell"); haptic("heavy");
    if (why === "sold_out") fx.confetti();
    setTimeout(() => L.alive && sfx.play("bell"), 320);
    await sleep(1300);
    if (!L.alive) return;
    setBanner(null);
    phaseTo("counting");
    for (let attempt = 0; L.alive; attempt++) {
      try {
        const reveal = await town.rushFinish(start.session_id);
        // the shelves this bell rang on, so a dry run of this crowd opens on the same ones
        if (!practice && !start.resumed) noteBellStock(reveal, start.shelves);
        if (L.alive) onDone(reveal, start.session_id);
        return;
      } catch (e) {
        if (attempt >= 2) { setProblem(errorLine(e, "The till would not add up. Try once more.")); phaseTo("dropped"); L.closing = false; return; }
        await sleep(700 * (attempt + 1));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start.session_id, onDone]);

  useEffect(() => {
    const t = window.setInterval(() => {
      if (L.heldAt) { L.deadline += Date.now() - L.heldAt; L.heldAt = Date.now(); }
      const s = Math.max(0, Math.ceil((L.deadline - Date.now()) / 1000));
      setFrac(Math.max(0, Math.min(1, (L.deadline - Date.now()) / 1000 / Math.max(1, start.duration_s))));
      setLeft((prev) => {
        if (s !== prev && s <= 10 && s > 0 && !L.closing) { sfx.play("tick"); haptic(s <= 5 ? "press" : "tick"); }
        return s;
      });
      if (s <= 10 && !L.lastCall && s > 0 && !L.closing) {
        L.lastCall = true;
        sfx.play("chime"); setTimeout(() => L.alive && sfx.play("bell"), 140); haptic("heavy");
        setLastCall(true);
        setTimeout(() => L.alive && setLastCall(false), 1700);
      }
      if (s <= 0 && !L.closing && (L.phase === "wait" || L.phase === "idle" || L.phase === "enter" || L.phase === "banner")) finish("bell");
    }, 200);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finish]);

  /* ───────── a customer walks in ───────── */

  const enter = useCallback(async (c: Customer) => {
    if (!L.alive || L.closing) return;
    // when a second face in the same rush would remember the very same thing about last time, theirs is left unsaid
    const memo = c.tells.find((t) => t.about === "memory");
    if (memo) {
      const k = memo.text.replace(/^Visit \d+\.\s*/, ""), first = L.memSeen.get(k);
      if (first != null && first !== c.i) c = { ...c, tells: c.tells.filter((t) => t !== memo) }; else L.memSeen.set(k, c.i);
    }
    L.cust = c; L.lastI = c.i;
    setGone("");
    setCust(c);
    setEmote(null);
    const shelfBare = c.opening.kind === "walk" && (L.shelves.find((x) => x.good_id === c.good_id)?.qty ?? 1) <= 0;
    setLine(shelfBare ? `Oh. No ${goodName(c.good_id).toLowerCase()} left? I will come earlier next time.` : tidyLine(voice.opening(c)));
    setDear(null); setMended(null); setAsking(null);
    setCoach(grand ? coachLine(c) : null);
    setWaitsForYou(false);
    L.heldAt = c.hold_clock ? Date.now() : 0;
    setHeld(!!c.hold_clock);
    phaseTo("enter");
    // each kind of customer arrives their own way
    if (c.type === "caravan") { sfx.play("thud"); haptic("heavy"); }
    else if (c.type === "flush") { sfx.play("pop"); setTimeout(() => L.alive && sfx.play("coin"), 150); }
    else if (c.type === "shopper") sfx.play("whoosh");
    else sfx.play("pop");
    await sleep(fast() ? 260 : c.type === "caravan" || c.type === "thrifty" ? 560 : 440);
    if (L.alive && !L.closing && c.type === "caravan") fx.burst({ at: refs.cust.current, n: 10, dist: 70, kind: "dot", colors: ["#CDB88F", "#E2D4B0", "#A6815A"], dur: 520 });
    if (L.alive && !L.closing && c.type === "flush") fx.burst({ at: refs.cust.current, n: 8, dist: 60, kind: "spark" });
    if (!L.alive || L.closing) return;
    const o = c.opening;
    // a face the shop knows gets a hello of their own
    const known = c.regular ? KNOWN[c.regular.standing] : null;
    if (known && !L.greeted.has(c.i)) {
      L.greeted.add(c.i);
      const warm = c.regular!.standing !== "wary";
      if (warm) { sfx.play("chime"); haptic("tick"); fx.burst({ at: refs.cust.current, n: 9, dist: 62, kind: "spark" }); }
      fx.floatText({ at: refs.cust.current, text: known.hail, tone: warm ? "star" : "note", dy: -70, dur: 1100 });
    }
    if (c.closing && !L.closingSaid && !reducedMotion()) { L.closingSaid = true; fx.floatText({ at: refs.cust.current, text: "In before the bell", tone: "note", dy: -70, dur: 1100 }); }
    if (o.kind === "offer" && o.offer != null) { setEmote({ kind: "offer", text: `${o.offer}?` }); sfx.play("coo"); }
    else if (o.kind === "rival" && o.rival) { setEmote({ kind: "rival", text: `${o.rival.price}?` }); sfx.play("coo"); }
    else if (shownSteal(c)) setEmote({ kind: "steal", text: "A steal!" });
    if (o.kind === "walk") {
      // too dear to even haggle. It stings, and it is a chance to fix the tag before the next face.
      const bare = (L.shelves.find((x) => x.good_id === c.good_id)?.qty ?? 1) <= 0;
      setEmote({ kind: "walk", text: bare ? "None left?" : "Too dear" });
      if (!bare) { setDearRun((n) => n + 1); bumpLost(c.good_id, c.tag); setWalkedAt((m) => ({ ...m, [c.good_id]: Math.min(m[c.good_id] ?? Infinity, c.tag) })); }
      sfx.play("thud"); setTimeout(() => L.alive && sfx.play("sad"), 90); haptic("error");
      fx.shake(refs.scene.current);
      // the streak ends the moment they shake their head, whatever is tapped next: say so now, not after the tap
      if (L.streak >= 2 && !L.lowerOk(c) && !reducedMotion()) fx.floatText({ at: refs.streak.current ?? refs.cust.current, text: "streak lost", tone: "loss", dy: 30, dur: 900 });
      phaseTo("wait");
      const fixTo = bare ? null : L.fixFor(c.good_id, c.tag, c);
      /* the keep-or-lower question is put once per tag. After "keep", the next ones who balk are a count beside the tag, not a
         stop; unless the town lets this very customer be called back at a lower price, which is a sale to win or lose each time */
      const kept = !!fixTo && L.dearKept[c.good_id] === c.tag;
      const ask = !!fixTo && (!kept || L.lowerOk(c));
      if (fixTo && ask) setDear({ i: c.i, ...fixTo, again: kept });
      const ms = ask ? (kept ? (fast() ? 1700 : 2800) : fast() ? 2400 : 4200) : fast() ? 700 : 1150;
      if (ask) setPatience({ key: c.i, ms });
      clearTimeout(L.patienceT);
      L.patienceT = window.setTimeout(() => { if (L.alive && !L.closing && L.phase === "wait" && L.cust === c) send("next", true); }, reducedMotion() && !ask ? 120 : ms);
      return;
    }
    setDearRun(0);
    phaseTo("wait");
    clearTimeout(L.patienceT);
    // the grand opening's coached customers wait: a first-time reader is taking in Pip, the line, the tell and three buttons at once
    if ((grand && c.coach) || c.hold_clock) { setPatience(null); setWaitsForYou(true); return; }
    const ms = c.patience_s * 1000;
    setPatience({ key: c.i, ms });
    L.patienceT = window.setTimeout(() => { if (L.alive && L.phase === "wait" && L.cust === c) send("next", true); }, ms);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The shelves as the town now has them. A shelf that sold its last unit keeps its place and its tag (greyed, at nought),
      so the count under the counter and the tag beside "Sold out" are never a customer behind. */
  const takeShelves = (next: RushShelf[], bare = false) => {
    for (const x of next) noteMarket(x.good_id, x);
    if (!next.length && !bare) return;
    const merged = [...L.shelves.filter((p) => !next.some((n) => n.good_id === p.good_id)).map((p) => ({ ...p, qty: 0 })), ...next];
    merged.sort((a, b) => L.shelves.findIndex((p) => p.good_id === a.good_id) - L.shelves.findIndex((p) => p.good_id === b.good_id));
    setShelves(merged); L.shelves = merged;
  };

  /* ───────── performing what the server decided ───────── */

  const perform = async (r: ActResponse, c: Customer, timedOut: boolean) => {
    const x = r.result;
    takeShelves(r.shelves, r.reason === "sold_out");
    setDear(null);
    // the bell had already rung on the server: nothing was settled, close up
    if (!x) { setCust(null); setEmote(null); L.cust = null; finish(r.reason ?? "bell"); return; }
    if (r.remaining_s != null) L.deadline = Date.now() + r.remaining_s * 1000;
    // kept waiting past their patience: the town says they had already gone
    timedOut = timedOut || !!x.timed_out;
    const pushed = x.push ?? null, pair = x.upsell ?? null;
    const lowered = (L.lastAct?.action === "lower" && L.lastAct.i === c.i) || L.lowerFrom?.i === c.i;
    const tagBack = L.lowerFrom?.i === c.i ? L.lowerFrom.tag : null;
    const sour = pushed === "missed" || pushed === "walked";
    setAsking(null);
    setLast({
      sold: x.sold, coins: x.coins, tip: x.tip, qty: x.qty, good: c.good_id, timedOut, tag: c.tag, name: c.name, mood: x.mood, asked: x.asked ?? L.asked, rival: c.opening.kind === "rival" ? c.opening.rival ?? null : null,
      push: pushed, extra: x.extra ?? 0, upsell: pair, price: x.price,
      note: lowered && !x.sold && !timedOut ? `${folkName(c.name)} could not stretch to ${fmt(x.asked ?? L.asked ?? c.tag)}. That was the gamble: your tag is still ${fmt(tagBack ?? L.shelves.find((s) => s.good_id === c.good_id)?.price ?? c.tag)} for everyone after.`
        : lowered && x.sold ? (tagBack != null ? `${fmt(x.price)} for ${folkName(c.name)} alone. Your tag is still ${fmt(tagBack)} for everyone after.` : `You knocked ${fmt(c.tag - x.price)} off and ${folkName(c.name)} bought.`) : pushed === "landed" ? pushPraise(c.tells) : sour ? pushLesson(pushed as "missed" | "walked", c.tells, c.regular?.standing) : pair === "took" ? "More sold, a little less on each." : pair === "declined" ? "One was all they wanted. No harm in asking." : null,
    });
    phaseTo("result");
    setPatience(null);
    // a customer who came in shaking their head has said their piece already; everyone else answers what was just done
    if (c.opening.kind !== "walk" || x.sold || (lowered && x.line)) setLine(tidyLine(lowered && x.sold ? `${x.price}? Now that I can do. Thank you.` : voice.result(c, x, tidyLine(x.line))) || (x.sold ? "Thank you kindly." : "Good day."));
    const custEl = refs.cust.current;
    if (x.sold) {
      const big = x.qty > 1 || x.coins >= 400;
      refs.bell.current?.animate([{ transform: "rotate(0)" }, { transform: "rotate(-16deg)" }, { transform: "rotate(12deg)" }, { transform: "rotate(-6deg)" }, { transform: "rotate(0)" }], { duration: 380 });
      fx.fly({ src: `/assets/goods/${c.good_id}.png`, from: refs.pile.current, to: custEl, n: Math.min(x.qty, 5), size: 38, dur: 300, arc: 46, stagger: 70, spin: -30 });
      setEmote(pushed === "landed" ? { kind: "happy", text: "Go on, then" } : pushed === "missed" ? { kind: "grumble", text: `The tag says ${c.tag}` } : pair === "took" ? { kind: "happy", text: "Both, please" } : pair === "declined" ? { kind: "happy", text: "Just the one" }
        : { kind: x.mood === "walk" ? "happy" : x.mood, text: x.mood === "steal" ? "A steal!" : x.mood === "grumble" ? "Pricey..." : "Fair price" });
      if (pushed === "missed") {
        // they pay the tag, and the mood is gone: it stings, and the card says what there was to read
        sfx.play("deny"); setTimeout(() => L.alive && sfx.play("coins"), 160); haptic("error"); fx.shake(refs.scene.current);
        if (L.streak >= 2 && !reducedMotion()) fx.floatText({ at: refs.streak.current ?? custEl, text: "streak lost", tone: "loss", dy: 30, dur: 900 });
      } else {
        sfx.play(big || pushed === "landed" ? "ching" : "coins");
        if (pushed === "landed") setTimeout(() => L.alive && sfx.play("star"), 180);
        haptic("success");
      }
      fx.burst({ at: custEl, n: pushed === "missed" ? 5 : big || pushed === "landed" ? 24 : x.mood === "steal" ? 16 : 10, dist: big || pushed === "landed" ? 110 : 74, kind: pushed === "missed" ? "dot" : "spark" });
      if (pushed === "landed" && (x.extra ?? 0) > 0 && !reducedMotion()) setTimeout(() => L.alive && fx.floatText({ at: refs.tag.current ?? custEl, text: `+${x.extra} over the tag`, tone: "star", dy: -54, dur: 1200 }), 200);
      // with motion reduced the receipt card carries the amount and the tip: nothing is left floating over the next face
      if (practice) { if (!reducedMotion()) fx.floatText({ at: custEl, text: `+${fmt(x.coins)}`, tone: "note", coin: true }); }
      else if (reducedMotion()) fx.bump("purse");
      else fx.coins({ from: custEl, amount: x.coins });
if (x.tip > 0 && !reducedMotion()) setTimeout(() => L.alive && fx.floatText({ at: custEl, text: credit?.tips ? `+${x.tip} tip: ${credit.tips.name}` : `+${x.tip} tip`, tone: "note", dy: -86 }), 260);
      setTake((t) => t + x.coins);
      setLost((m) => ({ ...m, [c.good_id]: 0 }));
      const starred = r.star ?? r.stars > L.stars;
      // during the Wars the star goes on to the house crest, with what it is worth while stars still score today
      const toHouse = () => {
        if (!wars || practice || !refs.house.current || !L.alive) return;
        const room = starsLeft(wars), scores = room == null || L.starsScored < room;
        L.starsScored += 1;
        fx.fly({ src: "/assets/ui/icon_star.png", from: refs.stars.current, to: refs.house.current, n: 1, size: 20, dur: 420, arc: 16, spread: 0, onDone: () => {
          if (!L.alive) return;
          fx.ring({ at: refs.house.current });
          fx.floatText({ at: refs.house.current, text: scores ? (wars.starPts > 0 ? `+${wars.starPts} ${wars.short}` : `For ${wars.short}`) : "Today's stars are in", tone: scores ? "star" : "note", dy: 40, dur: 1100 });
        } });
      };
      if (starred) {
        setTimeout(() => {
          if (!L.alive) return;
          fx.fly({ src: "/assets/ui/icon_star.png", from: refs.streak.current ?? custEl, to: refs.stars.current, n: 1, size: 26, dur: 480, arc: 30, spread: 0, onDone: () => { sfx.play("star"); fx.ring({ at: refs.stars.current }); setStars(r.stars); toHouse(); } });
        }, 240);
      } else setStars(r.stars);
      L.stars = r.stars;
      if (!practice) void game().refresh();
    } else {
      setEmote({ kind: "walk", text: pushed === "walked" ? "The cheek!" : timedOut ? "Hmph!" : "Too dear" });
      if (!timedOut && c.opening.kind !== "walk" && !pushed && !lowered) bumpLost(c.good_id, c.tag);
      if (!timedOut) setWalkedAt((m) => ({ ...m, [c.good_id]: Math.min(m[c.good_id] ?? Infinity, pushed ? x.asked ?? L.asked ?? c.tag : L.asked ?? c.tag) }));
      // a customer who walked in already shaking their head has had their sting
      if (c.opening.kind !== "walk") { sfx.play("thud"); setTimeout(() => L.alive && sfx.play("sad"), 90); haptic("error"); fx.shake(refs.scene.current); }
      fx.burst({ at: custEl, n: 8, dist: 44, kind: "dot", colors: ["#b9ab97", "#d7cab3", "#8b7a66"], dur: 500 });
      if (L.streak >= 2 && r.streak < L.streak && c.opening.kind !== "walk") fx.floatText({ at: refs.streak.current ?? custEl, text: "streak lost", tone: "loss", dy: 30, dur: 900 });
    }
    L.streak = r.streak;
    setStreak(r.streak);
    setTrail((t) => [...t, { name: c.name, portrait: c.portrait, ok: x.sold }]);
    L.served += 1;
    // a push that went wrong holds a beat longer: the lesson is worth the read, and the lost seconds are part of the sting
    await hold(sour ? (fast() ? 1000 : 1650) : pushed || pair ? (fast() ? 700 : 1000) : x.sold ? (fast() ? 560 : 780) : fast() ? 460 : 640);
    if (!L.alive) return;
    setGone(x.sold ? "sold" : "walk");
    await sleep(fast() ? 200 : 300);
    if (!L.alive) return;
    setCust(null);
    setEmote(null);
    L.cust = null;
    if (r.done || !r.customer) { finish(r.reason ?? (L.deadline <= Date.now() ? "bell" : "no_more")); return; }
    if (L.deadline <= Date.now()) { finish("bell"); return; }
    phaseTo("idle");
    await (reducedMotion() ? hold(300) : sleep(fast() ? 140 : 320));
    enter(r.customer);
  };

  /** A too-dear customer called back at a lower price: the same face turns round and decides again. The price is theirs alone. */
  const callBack = (r: ActResponse) => {
    takeShelves(r.shelves, r.reason === "sold_out");
    if (r.remaining_s != null) L.deadline = Date.now() + r.remaining_s * 1000;
    const c = r.customer!;
    setDear(null); setAsking(null); setDearRun(0);
    L.cust = c; setCust(c);
    setLost((m) => ({ ...m, [c.good_id]: 0 }));
    const still = c.opening.kind === "walk";
    // the lower price was for this one face. Whatever they decide, the tag goes back for everyone after (it rides on the next act).
    const back = L.lowerFrom;
    if (back && back.i === c.i && back.good === c.good_id && back.tag > c.tag) { const p = { good_id: c.good_id, price: back.tag }; L.pending = p; setPending(p); }
    if (still && L.streak >= 2 && !reducedMotion()) fx.floatText({ at: refs.streak.current ?? refs.cust.current, text: "streak lost", tone: "loss", dy: 30, dur: 900 });
    setEmote(still ? { kind: "walk", text: "Still too dear" } : c.opening.kind === "offer" && c.opening.offer != null ? { kind: "offer", text: `${c.opening.offer}?` } : { kind: "happy", text: "Oh?" });
    if (!still) L.agreed = { i: c.i, price: c.tag };
    const yes = [`${c.tag}? Now that I can do.`, `${c.tag}. Go on, then. You have talked me round.`, `For ${c.tag}? Wrap it up before I think better of it.`, `${c.tag} I can find. Just about.`, `Well, ${c.tag} is a different story.`];
    setLine(still ? `${c.tag}? Kind of you to try. Still more than I have.` : c.opening.kind === "buy" ? yes[c.i % yes.length] : tidyLine(c.opening.line) || `${c.tag}? Closer. Let us talk.`);
    if (!still) { sfx.play("chime"); haptic("success"); fx.burst({ at: refs.cust.current, kind: "spark", n: 10, dist: 60 }); }
    phaseTo("wait");
    clearTimeout(L.patienceT);
    const ms = still ? 1300 : c.patience_s * 1000;
    setPatience(still ? null : { key: c.i + 1000, ms });
    L.patienceT = window.setTimeout(() => { if (L.alive && !L.closing && L.phase === "wait" && L.cust === c) send("next", true); }, ms);
  };

  /** Ask the server where the rush stands and pick up from there. */
  const resync = async () => {
    try {
      const s = await town.rushStart();
      if (!L.alive) return;
      if (s.session_id !== start.session_id || !s.customer) { finish(); return; }
      takeShelves(s.shelves);
      setStreak(s.streak ?? 0); L.streak = s.streak ?? 0;
      setStars(s.stars ?? 0); L.stars = s.stars ?? 0;
      if (s.revenue != null) setTake(s.revenue);
      if (s.remaining_s != null) L.deadline = Date.now() + s.remaining_s * 1000;
      if (!practice) void game().refresh();
      enter(s.customer);
    } catch {
      if (L.alive) finish();
    }
  };

  const send = async (action: RushAction, timedOut = false, retry = false, price?: number) => {
    const c = L.cust;
    if (!c || L.closing || (!retry && L.phase !== "wait")) return;
    clearTimeout(L.patienceT);
    phaseTo("sending");
    setProblem("");
    setWaitsForYou(false); setHeld(false);
    // a too-dear customer sent on their way with the tag as it stands: the question has had its answer for this tag
    if (action === "next" && c.opening.kind === "walk" && !timedOut) { L.dearKept[c.good_id] = c.tag; L.keptByHand[c.good_id] = c.tag; }
    else if (action === "next" && c.opening.kind === "walk" && L.dearKept[c.good_id] == null) L.dearKept[c.good_id] = c.tag;
    // a clock the server held for this customer starts again from where it stopped
    if (L.heldAt) { L.deadline += Date.now() - L.heldAt; L.heldAt = 0; }
    L.lastAct = { i: c.i, action, price };
    // what the player actually asked this customer for, so a no-sale can quote it back
    const o0 = c.opening, t0 = L.shelves.find((x) => x.good_id === c.good_id)?.price ?? c.tag;
    L.asked = action === "next" ? null : action === "lower" ? price ?? null : action === "take" || action === "match" ? o0.offer ?? null
      : action === "halfway" ? o0.halfway ?? (o0.offer != null ? Math.ceil((o0.offer + t0) / 2) : null)
        : action === "push" ? price ?? o0.push?.nudge ?? t0 : action === "upsell" ? o0.upsell?.price ?? t0 : t0;
    const tag = L.pending ?? undefined;
    const slowT = window.setTimeout(() => L.alive && setSlow(true), 650);
    // naming a price hangs in the air for a beat while they think it over; the server is asked meanwhile
    const beat = (action === "push" || action === "upsell") && !retry ? hold(fast() ? 380 : 620) : null;
    if (beat) { setAsking({ price: L.asked ?? t0, pair: action === "upsell" }); setEmote({ kind: "think", text: "Hmm..." }); }
    try {
      const [r] = await Promise.all([town.rushAct({ session_id: start.session_id, i: c.i, action, tag, ...((action === "push" || action === "lower") && price != null ? { price } : {}) }), beat]);
      clearTimeout(slowT); setSlow(false);
      if (!L.alive) return;
      if (tag && L.pending === tag) { L.pending = null; setPending(null); }
      if (!r.result && r.customer && !r.done && (r.relowered || (action === "lower" && r.customer.i === c.i))) { callBack(r); return; }
      await perform(r, c, timedOut);
    } catch (e) {
      clearTimeout(slowT); setSlow(false);
      if (!L.alive) return;
      setAsking(null);
      if (isDropped(e)) {
        if (!retry) { await sleep(900); if (L.alive) send(action, timedOut, true, price); return; }
        setProblem(errorLine(e));
        phaseTo("dropped");
        sfx.play("deny");
        return;
      }
      if (isStale(e)) { await resync(); return; }
      game().notify({ message: errorLine(e), tone: "error" });
      phaseTo("wait");
    }
  };

  const retry = () => {
    if (L.cust && L.lastAct) send(L.lastAct.action, false, true, L.lastAct.price);
    else finish();
  };

  /* ───────── start, stop ───────── */

  useEffect(() => {
    L.alive = true;
    for (const x of start.shelves) noteMarket(x.good_id, x);
    sfx.play("bell"); haptic("heavy");
    (async () => {
      await sleep(start.resumed ? 700 : 1050);
      if (!L.alive) return;
      setBanner(null);
      // Pip's welcome gets a moment to be read before the first face (the server's clock is running, so not long)
      if (grand && !start.resumed && start.coach) { await hold(1500); if (!L.alive) return; }
      if (start.customer) enter(start.customer); else finish("no_more");
    })();
    return () => { L.alive = false; clearTimeout(L.patienceT); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* keys: space rings, 1 2 3 haggle */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (L.phase !== "wait" || !L.cust || e.repeat || e.metaKey || e.ctrlKey) return;
      const k = L.cust.opening.kind;
      if (k === "buy" && (e.key === " " || e.key === "Enter")) { e.preventDefault(); ring(); }
      else if (k === "buy" && L.cust.opening.push && L.agreed?.i !== L.cust.i && (e.key === "1" || e.key === "2")) L.ask(e.key === "1" ? L.cust.opening.push.nudge : L.cust.opening.push.bold);
      else if (k === "buy" && L.cust.opening.upsell && L.agreed?.i !== L.cust.i && e.key === "3") L.pair();
      else if (k === "walk") { if (e.key === "1" && L.lowerOk(L.cust)) L.matchAndGo(); else if (e.key === "1" || e.key === " ") { e.preventDefault(); send("next"); } else if (e.key === "2") L.matchAndGo(); }
      else if (k === "offer" || k === "rival") {
        if (e.key === "1") send(k === "rival" ? "match" : "take");
        if (e.key === "2") { if (L.cust && L.halfOk(L.cust)) send("halfway"); else send("firm"); }
        if (e.key === "3" && L.cust && L.halfOk(L.cust)) send("firm");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ring = () => {
    if (L.phase !== "wait") return;
    sfx.play("bell"); haptic("success");
    refs.bell.current?.animate([{ transform: "translateY(0) scale(1)" }, { transform: "translateY(7px) scale(1.12, .8)" }, { transform: "translateY(-3px) scale(.95, 1.1)" }, { transform: "translateY(0) scale(1)" }], { duration: 260, easing: "cubic-bezier(.3,1.6,.5,1)" });
    setDing((n) => n + 1);
    fx.ring({ at: refs.bell.current });
    fx.burst({ at: refs.bell.current, kind: "spark", n: 7, dist: 44 });
    send("ring");
  };

  /** Name a price over the tag: the tag on the counter flips to it and the customer thinks it over. */
  const askFor = (price: number) => {
    if (L.phase !== "wait" || !L.cust) return;
    sfx.play("whoosh"); haptic("press");
    fx.burst({ at: refs.tag.current, kind: "spark", n: 6, dist: 36 });
    send("push", false, false, price);
  };
  const offerPair = () => {
    if (L.phase !== "wait" || !L.cust?.opening.upsell) return;
    sfx.play("pop"); haptic("press");
    send("upsell");
  };
  L.ask = askFor; L.pair = offerPair;

  /* ───────── the tag, live between customers ───────── */

  // the tag row follows the customer, and stays on their good while the counter is empty
  const good = cust?.good_id ?? shownGood.current ?? start.customer?.good_id ?? shelves.find((s) => s.qty > 0)?.good_id ?? shelves[0]?.good_id ?? "bread";
  shownGood.current = good;
  const shelf = shelves.find((s) => s.good_id === good);
  const shownTag = pending?.good_id === good ? pending.price : shelf?.price ?? 0;
  const step = stepFor(shownTag || 10);
  const setTag = (v: number) => {
    const price = Math.max(step, snap(v, step));
    if (price === shownTag) return;
    sfx.play("tick"); haptic("tick");
    const p = price === shelf?.price ? null : { good_id: good, price };
    L.pending = p; setPending(p);
  };
  const down = useHold(() => setTag(shownTag - step));
  const up = useHold(() => setTag(shownTag + step));
  const cheapest = (rivals[good] ?? [])[0];

  /* the one-tap mend for a tag that is scaring people off: the tag the sheet would recommend when the tag is over it, else a
     step off (never straight down to the Market's price: walk-ins pay more than the Market, and the tag sheet says so) */
  L.fixFor = (g, tag, c) => {
    // the town names the price this customer can be called back at
    // no one-tap mend ever lands at or under what the Market's own buyers pay: those goods would do better in the lane
    const floor = marketFor(g)?.pays ?? 0;
    if (c?.opening.lower && c.actions?.includes("lower") && c.opening.lower.suggest < tag && c.opening.lower.suggest > floor) return { to: Math.max(1, c.opening.lower.suggest), label: "their price" };
    const st = stepFor(tag || 10), rec = recs?.[g] ?? 0;
    if (rec > 0 && tag > rec && rec > floor) return { to: rec, label: "what most can pay" };
    const lower = Math.max(st, Math.min(tag - st, snap(tag * 0.9, st)));
    return lower < tag && lower > floor ? { to: lower, label: "a bit off" } : null;
  };
  // the town lets a too-dear customer be answered with a lower price on the spot only when it lists the move
  L.lowerOk = (c) => !!c.actions?.includes("lower") && L.fixFor(c.good_id, c.tag, c)?.label === "their price";
  const matchTo = (to: number, g: string, go: boolean) => {
    const c = L.cust, here = go && !!c && L.lowerOk(c);
    if (!here) { const p = { good_id: g, price: to }; L.pending = p; setPending(p); }
    sfx.play("stamp"); haptic("success");
    fx.burst({ at: refs.tag.current, kind: "spark", n: 10, dist: 50 });
    fx.floatText({ at: here ? refs.cust.current ?? refs.tag.current : refs.tag.current, text: here ? `${to}, just for you` : `New tag ${to}`, tone: "note", dy: -46 });
    setDearRun(0); setLost((m) => ({ ...m, [g]: 0 }));
    if (here) { L.lowerFrom = { i: c!.i, good: g, tag: L.shelves.find((x) => x.good_id === g)?.price ?? c!.tag }; send("lower", false, false, to); }
    else if (go) { setMended(to); send("next"); }
  };
  L.matchAndGo = () => { const c = L.cust, d = c && L.fixFor(c.good_id, c.tag, c); if (c && d) matchTo(d.to, c.good_id, true); };
  // the count belongs to the tag those customers balked at: a new tag starts it again
  const lostToTag = L.lostTag[good] === shownTag ? lost[good] ?? 0 : 0;
  /* Pip's ONE tag for this good today (the shelf sheet's, unchanged all day), when he claims one. The counter never invents a
     tag of its own: a chip points at this number, or offers one plain step down, and says which. */
  const pipSays = suggestFor(good);
  const pipTag = pipSays && pipSays.confidence !== "too_few" && pipSays.tag > 0 ? pipSays.tag : null;
  const floorNow = marketFor(good)?.pays ?? 0;
  // a one-tap fix between customers only once this very tag has cost a sale
  const quick: { to: number; pip: boolean } | null = pending || dear || lostToTag <= 0 ? null
    : pipTag != null && shownTag > pipTag && pipTag > floorNow ? { to: pipTag, pip: true }
      : L.dearKept[good] === shownTag && shownTag - stepFor(shownTag) > floorNow ? { to: shownTag - stepFor(shownTag), pip: false } : null;

  const typed = useTyped(line);
  const o = cust?.opening;
  const waiting = phase === "wait";
  const want = cust ? Math.max(1, cust.qty) : 1;
  // nobody is rung up for more than the shelf holds: the last one on it is all there is to sell
  const qty = cust && shelf && shelf.qty > 0 ? Math.min(want, shelf.qty) : want;
  const shortBy = want - qty;
  const tagNow = shelf?.price ?? 0;
  /* the sign on the counter is always the price the customer in front of it is quoted (a callback's agreed price, else the
     shelf tag they were dealt at); a tag changed meanwhile waits beside it as a small "next" card until it applies */
  const signTag = cust ? (L.agreed?.i === cust.i ? L.agreed.price : tagNow) : tagNow || shownTag;
  const nextTag = pending?.good_id === good && pending.price !== signTag ? pending.price : null;
  const mid = o?.halfway ?? (o?.offer != null ? Math.ceil((o.offer + tagNow) / 2) : 0);
  // "meet halfway" is only a choice when it is a different price from the other two
  L.halfOk = (c) => {
    const t = L.shelves.find((x) => x.good_id === c.good_id)?.price ?? c.tag, of = c.opening.offer;
    if (of == null) return false;
    const m = c.opening.halfway ?? Math.ceil((of + t) / 2);
    return m > of && m < t;
  };
  // a customer who said yes to a callback price rings up at that price, with no ask or pair on top of it
  const agreed = !!cust && L.agreed?.i === cust.i ? L.agreed.price : null;
  const half = !!cust && agreed == null && L.halfOk(cust);
  // a steal at the counter is a fact about this customer; the only tag the chip ever names is Pip's own for the day
  const stealNudge = cust && !gone && phase === "wait" && shownSteal(cust) && !pending && pipTag != null && pipTag > shownTag && pipTag < (walkedAt[good] ?? Infinity) ? pipTag : null;
  const has = (spot: string) => equipped.find((p) => spotOf(p.id, p.asset) === spot);
  const awning = has("awning"), cat = has("pet"), lantern = has("doorside"), bunting = has("eaves"), flag = equipped.find((p) => p.id === "banner_wars");
  // the pieces that live inside: one on the counter, one on the wall behind it
  const onCounter = equipped.find((p) => p.id === "scales" || p.id === "basket"), onWall = equipped.find((p) => p.id === "trophy_shelf" || p.id === "shelf");
  const totalLeft = shelves.reduce((n, s) => n + s.qty, 0);
  // the live number only: what the Market's best buyer pays right now (0 when nobody is buying, or it is not known)
  const mkt = marketFor(good)?.pays ?? 0;

  const RING = 2 * Math.PI * 19;
  const cue = cust && !gone && (waiting || phase === "sending") ? purseCue(cust) : null;
  const stance = cust && !gone && waiting ? stanceOf(cust) : null;
  const known = cust?.regular ? KNOWN[cust.regular.standing] : null;
  // the server lists the legal actions; an older one never sends a push, so the bell stands alone
  const can = (a: string) => !cust?.actions || cust.actions.includes(a);
  const pushes = o?.kind === "buy" && o.push && can("push") && agreed == null ? o.push : null;
  const point = waiting && grand ? coached(coach, cust?.coach_action) : null;
  const goodsOut = Math.max(1, shelves.filter((x) => x.qty > 0).length);
  const stillToCome = cust ? Math.max(0, start.customers_total - (cust.i + 1)) : 0;
  // two at a tenth off only beats one at the tag when the second would not have sold anyway: more on the shelf than faces left to want it
  const spare = !!shelf && shelf.qty - 1 > stillToCome / goodsOut;
  const pair = o?.kind === "buy" && o.upsell && can("upsell") && agreed == null && (shelf?.qty ?? 0) >= o.upsell.qty && (spare || point === "pair" || (grand && !!cust?.coach)) ? o.upsell : null;
  // the badge and the hands must tell one story: a "penny-pincher" whose purse jingles is shown without the badge
  const cueAll = cust ? purseCue(cust) : null;
  const chipClash = !!cust && ((cust.type === "thrifty" && (cueAll === "jingle" || cueAll === "spill")) || (cust.type === "flush" && (cueAll === "count" || cueAll === "weigh")));
  const stillOut = Math.max(0, start.customers_total - (L.lastI + 1));
  const lowerHere = !!cust && L.lowerOk(cust);
  // when the server deals a cue for a haggle, the cue is the read: no second guess from this side of the counter
  const readOdds = !cust?.tells.some((t) => t.about === "purse");
  const counting = left <= 5 && left > 0 && phase !== "closing" && phase !== "counting";

  return (
    <div className={cx("a2-rush", left <= 10 && phase !== "counting" && "is-last")} data-phase={phase}>
      <div className="a2-rush__scene" ref={refs.scene}>
        {/* the painting is a square "world"; everything in the shop is placed on it in its own units */}
        <div className="a2-rush__world">
          <img className="a2-rush__bg" src="/assets/scenes/shop_counter_square.webp" alt="" draggable={false} />
          {awning && <img className="a2-rush__awning" src={pieceArt(awning.id, awning.asset)} alt="" />}
          {lantern && <span className="a2-rush__lantern"><i /><img src={pieceArt(lantern.id, lantern.asset)} alt="" /></span>}

          {cust && (
            <div className={cx("a2-rush__cust", gone && `is-${gone}`, cust.portrait?.includes("child") && "a2-rush__cust--small")} key={`c${cust.i}`}
                 data-type={cust.portrait?.includes("child") ? "child" : cust.type}>
              <div className={cx("a2-rush__hop", !gone && (emote?.kind === "walk" ? "is-huff" : emote?.kind === "think" ? "is-think" : phase === "result" ? (emote?.kind === "steal" ? "is-leap" : emote?.kind === "grumble" ? "is-shrug" : "is-hop") : stance ? `is-${stance}` : ""))}>
                <img ref={refs.cust} src={portraitUrl(cust.portrait)} alt={cust.name} draggable={false}
                     onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />
              </div>
            </div>
          )}
          {cust && cue && <PurseProp key={`p${cust.i}`} cue={cue} />}

          {/* the same painting again, with the doorway cut out, so the customer stands behind the counter */}
          <img className="a2-rush__fg" src="/assets/scenes/shop_counter_square.webp" alt="" draggable={false} />
          {bunting && <img className="a2-rush__bunting" src={pieceArt(bunting.id, bunting.asset)} alt="" />}

          <div className={cx("a2-rush__tagwrap", asking && "is-asking")} key={asking ? `a${asking.price}` : `t${shownTag}`} ref={refs.tag}>
            {asking
              ? <span className="a2-rush__pricetag is-ask"><Coin size={16} /><b className="a2-num">{asking.price}</b><i>{asking.pair ? "x2" : "?"}</i></span>
              : (
                <button type="button" className={cx("a2-rush__pricetag a2-rush__pricetag--btn", tagOpen && "is-open")} aria-expanded={tagOpen}
                        aria-label={`Your ${goodName(good).toLowerCase()} tag: ${signTag}${nextTag != null ? `, ${nextTag} from a later customer` : ""}. Change it.`} onClick={() => { sfx.play("tap"); setTagOpen((v) => !v); }}>
                  <Coin size={16} /><b className="a2-num">{signTag}</b>
                  {nextTag != null && <i className="a2-rush__nexttag">next <b className="a2-num">{nextTag}</b></i>}
                </button>
              )}
          </div>
          <div className="a2-rush__pile" ref={refs.pile}>
            <Pile good={good} n={shelf?.qty ?? 0} max={14} size={36} />
            <span className="a2-rush__left a2-num" key={shelf?.qty}>{shelf?.qty ?? 0}</span>
            {(shelf?.qty ?? 0) === 0 && <span className="a2-rush__soldout">Sold out</span>}
          </div>
          {cat && <img className="a2-rush__cat" src={pieceArt(cat.id, cat.asset)} alt="" />}
          {onWall && <img className="a2-rush__wall" src={pieceArt(onWall.id, onWall.asset)} alt="" />}
          {flag && <img className="a2-rush__flag" src={pieceArt(flag.id, flag.asset)} alt="" onError={kitArtFallback} />}
          {onCounter && <img className="a2-rush__onc" src={pieceArt(onCounter.id, onCounter.asset)} alt="" />}

          {emote && cust && !gone && (
            <div className={cx("a2-rush__emote", `a2-rush__emote--${emote.kind}`)} key={`e${cust.i}${emote.kind}${emote.text}`}>
              {emote.kind === "rival" && o?.rival && <Portrait name={o.rival.name} src={portraitUrl(o.rival.portrait)} size={26} />}
              {(emote.kind === "offer" || emote.kind === "rival") && <Coin size={20} />}
              <span>{emote.text}</span>
            </div>
          )}
          <span className={cx("a2-rush__streak", streak >= 2 && "is-on")} ref={refs.streak} key={`s${streak}`}>
            <img src="/assets/ui/icon_flame.png" alt="" /><small>Streak</small><b className="a2-num">{streak}</b>
          </span>
          {banner && (
            <div className="a2-rush__banner" key={`b${banner.t}`}>
              <b>{banner.t}</b>
              {banner.s && <span>{banner.s}</span>}
            </div>
          )}
          {counting && <span className="a2-rush__count a2-num" key={left} aria-hidden>{left}</span>}
        </div>
        <i className="a2-rush__heat" aria-hidden />
        {coach && phase !== "closing" && phase !== "counting" && (
          <div className="a2-rush__coach" key={coach} role="status">
            <img src="/assets/pip/pip_pointing.png" alt="Professor Pip" draggable={false} />
            <p>{coach}</p>
          </div>
        )}
        {lastCall && <div className="a2-rush__lastcall" role="status"><img src="/assets/ui/bell.png" alt="" /><b>Last call!</b><span>Ten seconds</span></div>}

        <div className="a2-rush__top">
          <IconBtn label="Step away from the counter" icon={<Icon.back />} onClick={onLeave} />
          <span className={cx("a2-rush__timer", held && waiting && "is-held")} role="timer" aria-label={held && waiting ? `The clock is stopped at ${left} seconds` : `${left} seconds left`}>
            <span className="a2-rush__dial">
              <svg viewBox="0 0 44 44" aria-hidden>
                <circle className="a2-rush__dialtrack" cx="22" cy="22" r="19" />
                <circle className="a2-rush__dialfill" cx="22" cy="22" r="19" strokeDasharray={RING} strokeDashoffset={RING * (1 - frac)} />
              </svg>
              <b className={cx("a2-num", left > 99 && "is-long")} key={left <= 10 ? left : "steady"}>{left}</b>
            </span>
            <small>{held && waiting ? <>clock<br />stopped</> : <>{left === 1 ? "second" : "seconds"}<br />left</>}</small>
          </span>
          {practice && <span className="a2-rush__dry">Dry run</span>}
          {stillOut > 0 && phase !== "closing" && phase !== "counting" && (
            <span className={cx("a2-rush__queue", left <= 10 && "is-late")} aria-label={`${stillOut} more waiting outside`}>
              <span aria-hidden>{Array.from({ length: Math.min(3, stillOut) }, (_, i) => <i key={i} />)}</span><b className="a2-num">{stillOut}</b><small>outside</small>
            </span>
          )}
          {wars && !practice && (
            <span className="a2-rush__house" ref={refs.house} style={{ "--house": wars.tint } as React.CSSProperties} role="img" aria-label={`Every star scores for House ${wars.short}`}>
              <img src={`/assets/rank/house_${wars.key}.webp`} alt="" draggable={false} />
            </span>
          )}
          <span className="a2-rush__stars" ref={refs.stars} key={stars}><img src="/assets/ui/icon_star.png" alt="" /><b className="a2-num">{stars}</b></span>
        </div>
      </div>

      <div className="a2-rush__panel a2-parchment">
        <div className={cx("a2-rush__say", !cust && "is-empty")}>
          {cust ? (
            <>
              <div className="a2-rush__who">
                <b>{cust.name}</b>
                {known
                  ? <span className={cx("a2-rush__chip a2-rush__chip--known", `is-${cust.regular!.standing}`)}>{known.chip}<i className="a2-num">visit {cust.regular!.visits + 1}</i></span>
                  : (cust.qty > 1 || !chipClash) && <span className={cx("a2-rush__chip", `a2-rush__chip--${chipClash ? "regular" : cust.type}`)}>{cust.qty > 1 ? `Wants ${cust.qty}` : TYPE_LABEL[cust.type] ?? cust.type_label}</span>}
                {cust.closing && <span className="a2-rush__chip a2-rush__chip--closing">Closing time</span>}
                <span className="a2-spacer" />
                <span className="a2-rush__wants"><img src={`/assets/goods/${cust.good_id}.png`} alt="" />{count(cust.good_id, cust.qty)}</span>
              </div>
              <p>{typed || " "}</p>
              {shortBy > 0 && !gone && phase !== "result" && o?.kind !== "walk" && <span className="a2-rush__short">Wanted {want}, and only {qty} {qty === 1 ? "is" : "are"} left. {folkName(cust.name)} will take {qty === 1 ? "it" : "them"}.</span>}
              {!gone && phase !== "result" && <Notice key={`n${cust.i}`} tells={cust.tells} known={!!known} />}
            </>
          ) : (
            <>
              <div className="a2-rush__who"><b>{phase === "counting" ? "Counting the till" : phase === "closing" ? "That is the bell" : "Your counter"}</b></div>
              <p>{phase === "counting" ? "Every copper, twice." : phase === "closing" ? "Shutters down. Let us see how you did." : phase === "banner" ? "Doors open. Here they come!" : "Who is next?"}</p>
            </>
          )}
        </div>

        <div className={cx("a2-rush__patience", waitsForYou && waiting && "is-waiting")} aria-hidden={!waitsForYou}>
          {waitsForYou && waiting ? <span>{held ? "No hurry. The clock is stopped while you read." : `${cust ? folkName(cust.name) : "They"} will wait for you. The clock will not.`}</span>
            : patience && <i key={patience.key} className={cx(phase !== "wait" && "is-held")} style={{ animationDuration: `${patience.ms}ms` }} />}
        </div>

        <div className="a2-rush__act">
          {phase === "dropped" ? (
            <div className="a2-rush__dropped">
              <b>{problem || "The line to town dropped."}</b>
              <span>Nothing is lost. The town keeps the till.</span>
              <button type="button" className="a2-rush__retry" onClick={() => { sfx.play("tap"); retry(); }}>Try again</button>
            </div>
          ) : cust && o && (waiting || phase === "sending") && o.kind === "buy" ? (
            <div className={cx("a2-rush__buy", pushes && "has-asks", pair && "has-pair", phase === "sending" && "is-busy", asking && "is-asking")}>
              <button type="button" className={cx("a2-rush__ring", phase === "sending" && !asking && "is-busy", point === "ring" && "is-coached")} disabled={!waiting} onClick={ring}>
                <span className="a2-rush__bellbox">
                  {ding > 0 && <i className="a2-rush__ding" key={ding} aria-hidden />}
                  <img ref={refs.bell} src="/assets/ui/bell.png" alt="" draggable={false} />
                </span>
                <span>
                  <small>{slow && !asking ? "Ringing it up..." : agreed != null ? `Ring it up at ${folkName(cust.name)}'s price` : qty > 1 ? `Ring up ${count(cust.good_id, qty)}` : "Ring it up"}</small>
                  <b className="a2-num"><Coin size={30} />{fmt((agreed ?? tagNow) * qty)}</b>
                </span>
              </button>
              {pair && (
                <button type="button" className={cx("a2-rush__pair", asking?.pair && "is-sent", point === "pair" && "is-coached")} disabled={!waiting}
                        onPointerDown={() => { if (waiting) haptic("press"); }} onClick={offerPair} aria-label={`Offer two for ${pair.total}, ${pair.price} each`}>
                  <span className="a2-rush__twin" aria-hidden><img src={`/assets/goods/${cust.good_id}.png`} alt="" /><img src={`/assets/goods/${cust.good_id}.png`} alt="" /></span>
                  <span><small>{spare && !cust.coach ? "Stock to spare: sell two" : "Two for a little less"}</small><b className="a2-num"><Coin size={18} />{fmt(pair.total)}</b></span>
                  <kbd>3</kbd>
                </button>
              )}
              {pushes && (
                <>
                  <button type="button" className={cx("a2-rush__ask a2-rush__ask--nudge", asking && !asking.pair && asking.price === pushes.nudge && "is-sent", point === "push" && "is-coached")} disabled={!waiting}
                          onPointerDown={() => { if (waiting) haptic("press"); }} onClick={() => askFor(pushes.nudge)} aria-label={`Ask a little more: ${pushes.nudge}${qty > 1 ? " each" : ""}`}>
                    <small>Ask a little more</small>
                    <b className="a2-num"><Coin size={18} />{fmt(pushes.nudge)}{qty > 1 && <i>each</i>}</b>
                    <kbd>1</kbd>
                  </button>
                  <button type="button" className={cx("a2-rush__ask a2-rush__ask--bold", asking && !asking.pair && asking.price === pushes.bold && "is-sent")} disabled={!waiting}
                          onPointerDown={() => { if (waiting) haptic("press"); }} onClick={() => askFor(pushes.bold)} aria-label={`Push your luck: ${pushes.bold}${qty > 1 ? " each" : ""}`}>
                    <small>Push your luck</small>
                    <b className="a2-num"><Coin size={18} />{fmt(pushes.bold)}{qty > 1 && <i>each</i>}</b>
                    <kbd>2</kbd>
                  </button>
                  {streak >= 2 && !asking && <span className="a2-rush__stake"><img src="/assets/ui/icon_flame.png" alt="" />A no ends your streak of {streak}</span>}
                </>
              )}
            </div>
          ) : cust && o && (waiting || phase === "sending") && (o.kind === "offer" || o.kind === "rival") && o.offer != null ? (
            <div className={cx("a2-rush__hags", !half && "a2-rush__hags--two", phase === "sending" && "is-busy")}>
              <HaggleBtn tone="take" label={o.kind === "rival" ? "Match it" : "Take it"} price={o.offer} hot="1" disabled={!waiting}
                         odds={mkt > 0 && o.offer < mkt ? `under the ${fmt(mkt)} the Market pays` : "sure sale"}
                         onPress={() => send(o.kind === "rival" ? "match" : "take")} />
              {half && <HaggleBtn tone="meet" label="Meet halfway" price={mid} hot="2" odds={readOdds ? oddsWord(chance(cust, mid, tagNow)) : undefined} disabled={!waiting} onPress={() => send("halfway")} />}
              <HaggleBtn tone="firm" label="Hold firm" price={agreed ?? tagNow} hot={half ? "3" : "2"} odds={readOdds ? oddsWord(chance(cust, agreed ?? tagNow, agreed ?? tagNow, start.perks.charm)) : undefined} disabled={!waiting} onPress={() => send("firm")} />
            </div>
          ) : cust && o?.kind === "walk" && dear && dear.i === cust.i && (waiting || phase === "sending") ? (
            <div className={cx("a2-rush__dear", dear.again && "a2-rush__dear--again", phase === "sending" && "is-busy")} key={`dear${cust.i}`}>
              <p>
                <b>{lowerHere ? `Too dear for ${folkName(cust.name)}.` : `${folkName(cust.name)} is leaving: too dear.`}</b>{" "}
                {lowerHere ? <>Offer <em>{fmt(dear.to)}</em>, just for them? {cust.tells.some((t) => t.about === "purse") ? "Read their purse first:" : "It is a guess at their purse:"} past it, and they walk. Your tag stays <em>{fmt(cust.tag)}</em> either way.</>
                  : dear.again ? <>That is <em>{Math.max(2, lost[cust.good_id] ?? 2)}</em> put off by <em>{fmt(cust.tag)}</em>.</>
                  : (suggestFor(cust.good_id)?.tag ?? 0) > 0 && suggestFor(cust.good_id)!.confidence !== "too_few" && cust.tag > suggestFor(cust.good_id)!.tag ? <>Pip's tag for it is <em>{fmt(suggestFor(cust.good_id)!.tag)}</em>. Yours says <em>{fmt(cust.tag)}</em>.</>
                  : (marketFor(cust.good_id)?.asks ?? 0) > 0 && cust.tag > marketFor(cust.good_id)!.asks! ? <>Stalls sell at <em>{fmt(marketFor(cust.good_id)!.asks!)}</em> right now. Your tag says <em>{fmt(cust.tag)}</em>.</>
                  : dearRun >= 2 ? <>That is {dearRun} in a row put off by <em>{fmt(cust.tag)}</em>.</> : <>{fmt(cust.tag)} is more than this purse holds.</>}
              </p>
              {lowerHere ? (
                <div className="a2-rush__dearbtns">
                  <button type="button" className="a2-rush__fix" disabled={!waiting} onClick={() => matchTo(dear.to, cust.good_id, true)}>
                    <small>Try {folkName(cust.name)} at</small>
                    <b className="a2-num"><Coin size={22} />{fmt(dear.to)}</b>
                  </button>
                  <button type="button" className="a2-rush__keep" disabled={!waiting} onClick={() => { sfx.play("tap"); send("next"); }}>
                    <small>Let them go</small>
                    <b className="a2-num">{fmt(cust.tag)}</b>
                  </button>
                </div>
              ) : (
                <div className="a2-rush__dearbtns a2-rush__dearbtns--next">
                  <button type="button" className="a2-rush__keep" disabled={!waiting} onClick={() => { sfx.play("tap"); send("next"); }}>
                    <small>Keep my tag</small>
                    <b className="a2-num">{fmt(cust.tag)}</b>
                  </button>
                  <button type="button" className="a2-rush__keep a2-rush__keep--lower" disabled={!waiting} onClick={() => matchTo(dear.to, cust.good_id, true)}>
                    <small>Lower it for the next one</small>
                    <b className="a2-num"><Coin size={20} />{fmt(dear.to)}</b>
                  </button>
                </div>
              )}
            </div>
          ) : cust && o?.kind === "walk" && (waiting || phase === "sending" || (phase === "result" && !(L.lastAct?.action === "lower" && L.lastAct.i === cust.i && last))) ? (
            <div className="a2-rush__res is-walk" key={`dear${cust.i}`}>
              <small>{(shelf?.qty ?? 1) <= 0 ? "The shelf is bare" : `Too dear for ${folkName(cust.name)}`}</small>
              <b>No sale</b>
              <em>{(shelf?.qty ?? 1) <= 0 ? `${folkName(cust.name)} wanted ${goodName(cust.good_id).toLowerCase()} and there is none left.` : mended != null ? `${folkName(cust.name)} had already gone. The next customer sees ${fmt(mended)}.`
                : L.lowerFrom?.i === cust.i ? `${folkName(cust.name)} could not stretch to ${fmt(cust.tag)}. That was the gamble: your tag is still ${fmt(L.lowerFrom.tag)} for everyone after.`
                  : L.keptByHand[cust.good_id] === cust.tag ? `${folkName(cust.name)} would not pay ${fmt(cust.tag)}. You kept that tag a moment ago, so on they go.`
                  : mkt > 0 && cust.tag <= Math.round(mkt * 1.1) ? `${folkName(cust.name)} would not pay ${fmt(cust.tag)}. The Market pays ${fmt(mkt)} right now, so a lower tag would sell for less than the lane does. Some purses are light today.`
                  : `${folkName(cust.name)} would not pay ${fmt(cust.tag)}: a lighter purse than most.`}</em>
            </div>
          ) : phase === "result" && last ? (
            <div className={cx("a2-rush__res", last.sold ? "is-sold" : "is-walk", last.push === "missed" && "is-sour", last.push === "landed" && "is-over", (last.push === "missed" || last.push === "walked") && "is-lesson")} key={trail.length}>
              {last.sold ? (
                <>
                  <small>
                    {last.push === "landed" ? `Sold ${count(last.good, last.qty)}, ${fmt(last.extra)} over the tag`
                      : last.push === "missed" ? `${folkName(last.name)} would not pay ${fmt(last.asked ?? last.price)}. ${last.price < last.tag ? `Paid ${fmt(last.price)}, under your ${fmt(last.tag)}.` : "Paid the tag."}`
                        : last.upsell === "took" ? `Sold ${count(last.good, last.qty)} at ${fmt(last.price)} each` : `Sold ${count(last.good, last.qty)}`}
                  </small>
                  <b className="a2-num"><Coin size={30} />+{fmt(last.coins)}</b>
                  {last.note ? <em>{last.note}</em> : last.tip > 0 && <em className="a2-rush__tipline">and a {last.tip} tip{credit?.tips && <>, thanks to the {credit.tips.name.replace(/^The /, "")}<img src={credit.tips.art} alt="" draggable={false} /></>}</em>}
                </>
              ) : last.push === "walked" ? (
                <>
                  <small>Walked out over {fmt(last.asked ?? 0)}</small>
                  <b>No sale</b>
                  <em>{last.note}</em>
                </>
              ) : (
                <>
                  <small>{last.timedOut ? "Tired of waiting" : "Walked out"}</small>
                  <b>No sale</b>
                  <em>
                    {last.note && !last.timedOut ? last.note : last.timedOut ? `${folkName(last.name)} would not wait. Quicker next time.`
                      : last.asked != null && last.rival && last.asked > last.rival.price ? `You offered ${fmt(last.asked)}. ${folkName(last.name)} can get ${fmt(last.rival.price)} down the street.`
                        : last.asked != null && last.asked !== last.tag ? `You offered ${fmt(last.asked)}. Still past ${folkName(last.name)}'s purse.`
                          : (marketFor(last.good)?.asks ?? 0) > 0 && last.tag > marketFor(last.good)!.asks! ? `You held at ${fmt(last.tag)}. Stalls sell at ${fmt(marketFor(last.good)!.asks!)} right now.`
                            : `${fmt(last.asked ?? last.tag)} was past ${folkName(last.name)}'s purse.`}
                  </em>
                </>
              )}
            </div>
          ) : (
            <div className="a2-rush__idle">
              <span>{phase === "counting" ? "Counting the till" : phase === "closing" ? "Closing up" : cust && o?.kind === "walk" ? `${folkName(cust.name)} will not pay ${tagNow}` : phase === "result" ? (take > 0 ? `${fmt(take)} in the till` : "Next customer") : "Next customer"}</span>
              {phase !== "result" && <em><i /><i /><i /></em>}
            </div>
          )}
        </div>

        <div className={cx("a2-rush__tagrow", !(tagOpen || pending || quick || dearRun >= 2) && "is-folded")}>
          <div className="a2-grow">
            {!pending && stealNudge && phase !== "closing" ? (
              <button type="button" className="a2-rush__quick a2-rush__quick--up a2-rush__quick--big" onClick={() => { setTag(stealNudge); fx.burst({ at: refs.tag.current, kind: "spark", n: 8, dist: 44 }); }}>
                <small>That tag is a steal</small><span>Raise to Pip's <b>{fmt(stealNudge)}</b></span>
              </button>
            ) : !pending && quick ? (
              <button type="button" className="a2-rush__quick a2-rush__quick--big" onClick={() => matchTo(quick.to, good, false)}>
                <small>{lostToTag} put off by {fmt(shownTag)}</small><span>{quick.pip ? <>Try Pip's <b>{fmt(quick.to)}</b></> : <>One step down: <b>{fmt(quick.to)}</b></>}</span>
              </button>
            ) : (
              <>
                <span className="a2-shoplabel">{goodName(good)} tag</span>
                <span className="a2-rush__rival">
                  {pending ? <em>{cust && !gone && (phase === "wait" || phase === "sending") ? `New tag after ${folkName(cust.name)}` : "New tag after the next customer"}</em>
                    : dearRun >= 2 ? <em className="a2-rush__nudge">Try a lower tag</em>
                    : cheapest ? <span className="a2-rush__rname"><b>{cheapest.price}</b> at {cheapest.name}</span>
                      : <>Priced per {unit(good)}</>}
                </span>
              </>
            )}
          </div>
          <button type="button" className={cx("a2-tagstep__knob a2-tagstep__knob--sm", lostToTag >= 2 && !pending && "is-nudge")} aria-label="Lower the price" {...down}><Icon.minus /></button>
          <span className={cx("a2-rush__tagnum", pending && "is-pending")} key={shownTag}><Coin size={20} /><b className="a2-num">{shownTag}</b></span>
          <button type="button" className="a2-tagstep__knob a2-tagstep__knob--sm" aria-label="Raise the price" {...up}><Icon.plus /></button>
        </div>

        <div className="a2-rush__foot">
          <span className="a2-rush__trail">
            {trail.slice(-9).map((t, i) => <Portrait key={`${t.name}${i}`} name={t.name} src={portraitUrl(t.portrait)} size={24} className={t.ok ? "" : "is-lost"} />)}
          </span>
          {start.consignment
            ? <span className="a2-small a2-rush__owed"><b>{totalLeft}</b> left. {folkName(start.consignment.supplier.name)} takes <b>{fmt(start.consignment.wholesale)}</b> for each one sold</span>
            : <span className="a2-small"><b>{totalLeft}</b> left on the shelves</span>}
        </div>
      </div>
    </div>
  );
}
