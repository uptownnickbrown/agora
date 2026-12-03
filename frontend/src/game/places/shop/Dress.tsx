/* Dress the shop: the kit as a wardrobe. Tap a piece and it drops onto the
   shopfront with a snap; the hooks along the top fill as pieces go out; the
   numbers a piece would move light up before you pay; there is always one
   next thing to save for. A finer front wipes across the old one. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Btn, Coin, cx, Icon, IconBtn, Loading, Sheet, useIsDesktop } from "../../../ui";
import { honourForPiece } from "../../hud/honours";
import { rankOf } from "../../model";
import { game, useGame } from "../../store";
import { errorLine, shopApi } from "./api";
import { addsNothing, awayLine, collection, farGoal, gainOf, gradedName, ladder, lastServed, lossOf, nextGoal, pace, rentLine, rentTonight, Rung, Served, servedOf, spotName } from "./goal";
import { frontArt, kitArtFallback, pieceArt } from "./kit";
import { lastRush as lastBell } from "./memory";
import { GradeMark, Plot, Shopfront, Street } from "./Shopfront";
import type { Front, FrontId, FrontTier, Kit, Perks, Piece, RentCompare } from "./types";
import { fmt, FRONT_NAME, GRADE_NAME, PERK_KEY, perkChips, perkLine, WALK_IN_CAP } from "./words";

type CardState = "out" | "owned" | "locked" | "buy" | "dear";
const stateOf = (p: Piece): CardState => (p.equipped ? "out" : p.owned ? "owned" : p.locked ? "locked" : p.affordable ? "buy" : "dear");

/** Where a piece is seen, for the ones that do not hang on the shopfront. */
const WHERE: Record<string, { tag: string; line: string } | undefined> = {
  counter: { tag: "Inside your shop", line: "It sits at your counter, where every customer in the rush sees it." },
  lane: { tag: "Your Market stall", line: "It dresses your stall in the Market lanes, where the whole town walks past." },
  owner: { tag: "Worn by you", line: "A keepsake you wear behind the counter." },
};
const OUT: Record<string, string> = { counter: "Inside the shop", lane: "At your stall", owner: "Wearing it", front: "Out front" };

function PieceCard({ p, on, onPick }: { p: Piece; on: boolean; onPick: () => void }) {
  const state = stateOf(p);
  const earned = !!p.earned_by;
  return (
    <button type="button" className={cx("a2-kit__card", `a2-kit__card--${state}`, on && "is-on", earned && "is-earned")} onClick={onPick} aria-pressed={on}>
      <span className="a2-kit__art"><img src={pieceArt(p.id, p.asset)} alt="" draggable={false} onError={kitArtFallback} />{earned && p.owned && <img className="a2-kit__seal" src="/assets/ui/seal_gold.png" alt="Earned" draggable={false} />}</span>
      <span className="a2-kit__words">
        <b>{p.name}<GradeMark grade={p.grade} /></b>
        <small>{perkLine(p.perk, p.perk_text)}</small>
        <span className="a2-kit__state">
          {state === "out" && <><Icon.check /> {OUT[p.where] ?? "Out front"}</>}
          {state === "owned" && (earned ? "Earned. In the chest" : "In the chest")}
          {state === "locked" && <><Icon.lock /> {p.locked}</>}
          {(state === "buy" || state === "dear") && <><Coin size={15} /> {fmt(p.price ?? 0)}</>}
        </span>
      </span>
    </button>
  );
}

/** One rung of the price ladder: what it is, what it does, what it costs, and how far the purse is from it. */
const WALK_KINDS = new Set(["walk_ins", "flush", "regulars", "returning", "caravan"]);
function RungRow({ r, on, onPick, pace: p, crowded }: { r: Rung; on: boolean; onPick: () => void; /** what a day of trade leaves in the purse lately, to say how far away a rung is */ pace?: Parameters<typeof awayLine>[1]; /** it brings more walk-ins, and the last rush left people outside at the bell */ crowded?: boolean }) {
  const idle = addsNothing(r.gain), capped = !!r.gain?.note;
  const away = !r.reach && !r.locked && !idle ? awayLine(r.togo, p ?? null) : null;
  return (
    <button type="button" className={cx("a2-krung", r.reach && !idle && "is-reach", idle && "is-idle", r.locked && "is-locked", r.kind === "front" && "a2-krung--front", r.kind === "grade" && "a2-krung--grade", r.kind === "grade" && (r.grade ?? 0) >= 2 && "is-gilt", r.kind === "spot" && "a2-krung--spot", on && "is-on")} onClick={onPick} aria-pressed={on}>
      <span className="a2-krung__art"><img src={r.art} alt="" draggable={false} /></span>
      <span className="a2-krung__words">
        <b>{r.name}{r.kind === "grade" && <GradeMark grade={r.grade} />}</b>
        <small>{r.line}{r.kind === "grade" ? <em>Raises a piece you own</em> : r.kind === "spot" ? <em>A spot, not a piece</em> : WHERE[r.where] ? <em>{WHERE[r.where]!.tag}</em> : r.where === "building" ? <em>The building</em> : null}</small>
        {r.locked && <span className="a2-krung__lock"><Icon.lock /> {r.locked}</span>}
        {capped && !r.locked && <span className="a2-krung__lock a2-krung__lock--cap">{r.gain!.note}</span>}
        {crowded && !capped && !r.locked && <span className="a2-krung__lock a2-krung__lock--cap">More faces than your last rush had time for</span>}
      </span>
      <span className="a2-krung__price">
        <b className="a2-num"><Coin size={16} />{fmt(r.price)}</b>
        <small>{idle ? "adds nothing now" : r.reach ? "you can buy this" : r.locked ? (r.togo > 0 ? `and ${fmt(r.togo)} more coppers` : "the coppers are ready") : away ? `${fmt(r.togo)} to go, ${away}` : `${fmt(r.togo)} to go`}</small>
        {!r.reach && !idle && <i className="a2-krung__meter" aria-hidden><em style={{ width: `${Math.round(r.progress * 100)}%` }} /></i>}
      </span>
    </button>
  );
}

/** What the shop's numbers would be with one piece put out (and whatever it replaces taken down). */
function previewPerks(base: Perks, add: Piece | null, drop: Piece | null | undefined): Perks {
  const p = { ...base };
  const move = (piece: Piece | null | undefined, sign: 1 | -1) => {
    const k = piece?.perk ? PERK_KEY[piece.perk.kind] : undefined;
    if (!k || !piece?.perk) return;
    if (k === "streak_start") p.streak_start = sign > 0 ? Math.max(p.streak_start, piece.perk.value) : 0;
    else p[k] = Math.max(0, p[k] + sign * piece.perk.value);
  };
  move(drop, -1); move(add, 1);
  return p;
}

/** The spots and walk-ins a front adds over the humble one, read from the town's own words for it. */
function frontAdds(text?: string | null): { spots: number; walk: number } {
  const t = text ?? "";
  return { spots: Number(/\+(\d+) dressing slot/.exec(t)?.[1] ?? 0), walk: Number(/\+(\d+) walk-in/.exec(t)?.[1] ?? 0) };
}
const more = (n: number, one: string, many: string) => `${n === 1 ? "one" : n === 2 ? "two" : n} more ${n === 1 ? one : many}`;
/** What moving from one front to another changes, in a sentence ("One more spot to dress and one more walk-in than your Fine Front."). */
function frontDelta(to: FrontTier, from: FrontTier | null | undefined): string | null {
  const a = frontAdds(to.perk_text), b = frontAdds(from?.perk_text);
  const spots = a.spots - b.spots, walk = a.walk - b.walk;
  if (spots <= 0 && walk <= 0) return null;
  const bits = [spots > 0 ? more(spots, "spot to dress", "spots to dress") : null, walk > 0 ? more(walk, "walk-in each rush", "walk-ins each rush") : null].filter(Boolean) as string[];
  const line = bits.join(" and ");
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}${from && from.id !== "front_base" ? ` than your ${from.name ?? FRONT_NAME[from.id]}` : ""}.`;
}
const NEIGHBOURS = ["Mother Brioche has already been over to look, and to say she is not jealous.", "Master Aldous stopped in the street, looked up, and nodded. From him that is applause.", "Little Pim has told the whole Row. Twice.", "Finch is already working it into a song."];

export function Dress({ front, onBack, onChanged, focus }: { front: Front; onBack: () => void; onChanged: () => void; /** open on the lease (the landlord's strip on the shop home) */ focus?: "lease" | null }) {
  const [kit, setKit] = useState<Kit | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [tryFront, setTryFront] = useState<FrontTier["id"] | null>(null);
  const [wipe, setWipe] = useState<{ from: FrontId; key: number } | null>(null);
  const [filled, setFilled] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** every spot is dressed and a piece wants out: which one comes down for it */
  const [swap, setSwap] = useState<{ id: string; drop: string | null } | null>(null);
  /** the spot coppers can buy is being looked at */
  const [spotPick, setSpotPick] = useState(false);
  /** which part of the chest is showing */
  const [chestOf, setChestOf] = useState<"all" | "front" | "counter" | "lane" | "owner">("all");
  const deck = useRef<HTMLDivElement>(null);
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  const rank = rankOf(useGame((s) => s.state));
  const desktop = useIsDesktop();
  const project = useGame((s) => s.signals?.project ?? null);
  // a full collection still has somewhere to put a copper that everyone can see: the town's own fund, while it is open
  const fund = project?.exists && project.state === "open" && project.remaining > 0 && project.me?.can_give !== false ? project : null;
  /** phones: once the catalogue is being read the shopfront shrinks to a strip (it grows back for a try-on) */
  const [compact, setCompact] = useState(false);
  /** phones: the ladder opens on the rungs either side of the purse; the rest unfold */
  const [unfold, setUnfold] = useState<{ up: boolean; down: boolean }>({ up: false, down: false });
  const onDeckScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const y = e.currentTarget.scrollTop;
    setCompact((c) => (c ? y > 8 : y > 44));
  };
  const stage = useRef<HTMLDivElement>(null);
  const hooks = useRef<HTMLDivElement>(null);
  const leaseRef = useRef<HTMLDivElement>(null);
  const today = useGame((s) => s.state?.world.day);
  const playerId = useGame((s) => s.state?.player.id ?? "");
  const toLease = () => { sfx.play("page"); leaseRef.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); };

  const load = useCallback(async () => {
    try { const k = await shopApi().kit(); setKit(k); return k; }
    catch (e) { game().notify({ message: errorLine(e, "The kit chest is stuck. Try again."), tone: "error" }); return null; }
  }, []);
  useEffect(() => { load(); }, [load]);
  // arriving from the landlord's strip: the lease is what was asked for, so the room opens on it
  const landed = useRef(false);
  useEffect(() => {
    if (focus !== "lease" || !kit || landed.current) return;
    const t = window.setTimeout(() => { landed.current = true; leaseRef.current?.scrollIntoView({ block: "start" }); }, 80);
    return () => clearTimeout(t);
  }, [focus, kit]);

  const pieces = kit?.pieces ?? [];
  const sel = pieces.find((p) => p.id === pick) ?? null;
  const out = pieces.filter((p) => p.equipped);
  const slots = kit?.slots ?? front.slots;
  const perks = kit?.perks ?? front.perks;
  const wearing = useMemo(() => {
    const list = out.map((p) => ({ id: p.id, asset: p.asset, grade: p.grade }));
    if (sel && !sel.equipped) list.push({ id: sel.id, asset: sel.asset, grade: sel.grade });
    return list;
  }, [out, sel]);
  // the town's rule: one piece per kind of spot (two awnings, or the cat and the peacock, trade places)
  const swaps = sel && !sel.equipped ? out.find((p) => p.slot === sel.slot) : null;
  const full = !!sel && !sel.equipped && !swaps && slots.used >= slots.open;
  const liveFront = kit?.front ?? front.front;
  const shownFront = tryFront ?? liveFront;
  const tier = kit?.fronts.find((f) => f.id === tryFront) ?? null;
  const trying = sel && !sel.equipped ? sel : null;
  /** what the piece in hand (or its next grade) would really add, against the caps and whatever it replaces */
  const selGain = kit && sel && !sel.earned_by ? (sel.owned ? (sel.next_grade ? gainOf(kit, "grade", sel.id) : null) : gainOf(kit, "piece", sel.id)) : null;
  const chips = perkChips(trying ? previewPerks(perks, trying, swaps) : perks, trying ? perks : null, true);

  /* the one next thing, said honestly: only what could really be put out, else whatever opens the next spot */
  /* how many of the street the last rush reached: read from that rush's own till when there is one (any device), else this device's note */
  const [servedTill, setServedTill] = useState<(Served & { sid: string }) | null>(null);
  const lastSid = front.rush.last?.session_id ?? null;
  useEffect(() => {
    if (!lastSid || game().offline) return;
    let live = true;
    shopApi().rushGet(lastSid).then((r) => { if (live && "reveal" in r) setServedTill({ sid: lastSid, ...servedOf(r.reveal), day: today ?? 0 }); }).catch(() => {});
    return () => { live = false; };
  }, [lastSid]); // eslint-disable-line react-hooks/exhaustive-deps
  const servedNote = useMemo(() => lastServed(playerId), [playerId]);
  const served = servedTill && servedTill.sid === lastSid ? servedTill : servedNote;
  const goal = useMemo(() => nextGoal(kit, coins, rank, { idle: lastBell()?.idle, stage5: front.stage5, outside: served?.outside }), [kit, coins, rank.renown, rank.name, served]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the ladder: everything still for sale, cheapest first, with the purse marked on it; and the thing to dream about past the next purchase */
  const allRungs = useMemo(() => (kit ? ladder(kit, coins) : []), [kit, coins]);
  /* a rung that would add nothing (a perk already at its cap, a recolour of what is out) is never on the climb itself */
  const rungs = allRungs.filter((r) => !addsNothing(r.gain));
  const idleRungs = allRungs.filter((r) => addsNothing(r.gain));
  const [showIdle, setShowIdle] = useState(false);
  const dream = useMemo(() => (kit ? farGoal(kit, coins, goal) : null), [kit, coins, goal]);
  const below = rungs.filter((r) => r.price <= coins).length;
  const savePace = pace(front);
  const rent = kit?.rent ?? front.rent?.per_day ?? null;
  const rentNow = rentTonight(front, today);
  /** tonight's bill as it stands: what a purchase must leave in the purse */
  const rentDue = rentNow?.due ?? rent ?? 0;
  const leaves = (price: number) => (rentDue > 0 && price <= coins && coins - price < rentDue ? ` That leaves ${fmt(coins - price)} in your purse, under tonight's rent of ${rentNow && rentNow.sharePct > 0 && rentNow.takings > 0 ? (rentNow.exact ? "" : "about ") : ""}${fmt(rentDue)}${rentNow && rentNow.sharePct > 0 ? " so far" : ""}.` : "");
  /** people were still outside when the last bell rang: more feet through the door would have sold nothing */
  const crowded = !!served && served.outside >= 2;
  const pickRung = (r: Rung) => {
    if (r.kind === "piece" || r.kind === "grade") { const p = pieces.find((x) => x.id === r.id); if (p && pick !== p.id) tryOn(p); }
    else if (r.kind === "spot") pickSpot();
    else { const f = kit?.fronts.find((x) => x.id === r.id); if (f) tryTier(f); }
  };
  const have = kit ? collection(kit) : null;
  const allOwned = !!have && have.owned >= have.total && have.fronts >= have.frontsTotal;
  // a walk-in piece on a shop that is already a full house adds nobody
  const walkNow = 10 + perks.walk_ins;
  const walkAdd = trying?.perk && PERK_KEY[trying.perk.kind] === "walk_ins" ? trying.perk.value - (swaps?.perk && PERK_KEY[swaps.perk.kind] === "walk_ins" ? swaps.perk.value : 0) : 0;
  const wasted = walkAdd > 0 ? Math.max(0, Math.min(walkAdd, walkNow + walkAdd - WALK_IN_CAP)) : 0;

  const pieceEl = (id: string) => stage.current?.querySelector(`[data-piece="${id}"]`) ?? stage.current;

  const pickSpot = () => { setPick(null); setTryFront(null); setSpotPick((v) => !v); sfx.play("pop"); haptic("tap"); };
  /** bring the shopfront back into view (phones shrink it while the catalogue is read) so what was just bought is seen landing */
  const showStage = () => { setCompact(false); deck.current?.scrollTo({ top: 0, behavior: "smooth" }); };

  const tryOn = (p: Piece) => {
    setTryFront(null); setSpotPick(false);
    if (pick === p.id) { setPick(null); sfx.play("tap"); return; }
    setPick(p.id);
    sfx.play("pop"); haptic("tap");
    if (!p.equipped) {
      // it lands on the front with a snap and a few sparks
      window.setTimeout(() => { sfx.play("plop"); haptic("tick"); fx.burst({ at: pieceEl(p.id), kind: "spark", n: 9, dist: 46 }); }, 330);
    } else fx.ring({ at: pieceEl(p.id) });
  };

  const tryTier = (f: FrontTier) => {
    setPick(null); setSpotPick(false);
    const next = tryFront === f.id || f.id === liveFront ? null : f.id;
    const to = next ?? liveFront;
    if (to !== shownFront) { setWipe({ from: shownFront, key: Date.now() }); sfx.play("whoosh"); } else sfx.play("tap");
    setTryFront(next);
  };

  const after = async (id?: string, ring = false) => {
    await load();
    onChanged();
    void game().refresh();
    if (id) {
      setFresh(id); setTimeout(() => setFresh((f) => (f === id ? null : f)), 900);
      if (ring) { setFilled(id); setTimeout(() => setFilled((f) => (f === id ? null : f)), 1400); }
    }
  };

  const run = async (fn: () => Promise<void>, done: () => void) => {
    setBusy(true);
    try { await fn(); done(); }
    catch (e) { sfx.play("deny"); haptic("error"); game().notify({ message: errorLine(e), tone: "error", sound: false }); }
    finally { setBusy(false); }
  };

  /** the little fanfare when a piece goes out: sparks where it hangs, its perk floating up, the hook filling */
  const fanfare = (p: Piece, bought: boolean) => {
    const at = pieceEl(p.id);
    sfx.play(bought ? "fanfare" : "success"); setTimeout(() => sfx.play("star"), bought ? 420 : 200);
    haptic("success");
    fx.burst({ at, kind: bought ? "confetti" : "spark", n: bought ? 26 : 16, dist: bought ? 130 : 84 });
    fx.ring({ at });
    fx.floatText({ at: desktop ? at : stage.current, text: perkLine(p.perk, p.perk_text), tone: "star", dy: desktop ? -70 : -34, dur: 1500 });
    window.setTimeout(() => fx.burst({ at: hooks.current?.querySelector(".is-new") ?? hooks.current, kind: "spark", n: 8, dist: 36 }), 260);
  };

  /** Buy a piece. With a free spot (or a piece of the same kind to trade for) it goes straight out; otherwise it is `drop` that comes down for it. */
  const buy = (p: Piece, drop?: Piece | null) => {
    const wasLast = !!have && have.owned === have.total - 1 && have.fronts >= have.frontsTotal;
    let hung = false;
    return run(async () => {
      const got = await shopApi().kitBuy(p.id);
      fx.floatText({ at: "purse", text: `-${fmt(p.price ?? 0)}`, tone: "loss", dy: 34 });
      hung = got.auto_equipped;
      if (!hung && drop) { await shopApi().kitEquip(drop.id, false); await shopApi().kitEquip(p.id, true); hung = true; }
      else if (!hung && (swaps || slots.used < slots.open)) { await shopApi().kitEquip(p.id, true); hung = true; }
    }, () => {
      showStage();
      if (hung) window.setTimeout(() => fanfare(p, true), 260);
      else { sfx.play("success"); haptic("success"); fx.floatText({ at: stage.current, text: `${p.name} is in your chest`, tone: "note" }); }
      setPick(null); setSwap(null);
      after(hung ? p.id : undefined, hung);
      if (wasLast) window.setTimeout(() => game().pushMoment({ kind: "card", key: "kit-complete", eyebrow: "The kit maker bows", title: "The whole collection", body: `All ${have!.total} pieces and every front are yours. Nobody on the Row can say the same.`, art: "/assets/ui/icon_trophy.png", cta: "Splendid" } as any), 1500);
    });
  };

  /** Trade a piece from the chest for one that is out. */
  const swapIn = (p: Piece, drop: Piece) => run(async () => {
    await shopApi().kitEquip(drop.id, false);
    await shopApi().kitEquip(p.id, true);
  }, () => { fanfare(p, false); setPick(null); setSwap(null); after(p.id, true); });

  const equip = (p: Piece, on: boolean) => run(() => shopApi().kitEquip(p.id, on), () => {
    if (on) fanfare(p, false); else { sfx.play("whoosh"); haptic("tap"); }
    setPick(null);
    after(on ? p.id : undefined, on);
  });

  /** Raise an owned piece one grade: brass at Fine, gilt at Gilded, and its own perk grows. */
  const raise = (p: Piece) => {
    const next = p.next_grade;
    if (!next) return Promise.resolve();
    return run(async () => {
      await shopApi().kitGrade(p.id);
      fx.floatText({ at: "purse", text: `-${fmt(next.price)}`, tone: "loss", dy: 34 });
    }, () => {
      if (p.equipped && p.onFront) showStage();
      window.setTimeout(() => {
        const at = p.equipped ? pieceEl(p.id) : stage.current;
        sfx.play("fanfare"); setTimeout(() => sfx.play("star"), 380); haptic("success");
        fx.burst({ at, kind: next.grade >= 2 ? "confetti" : "spark", n: next.grade >= 2 ? 30 : 18, dist: 120 });
        fx.ring({ at });
        fx.floatText({ at: desktop ? at : stage.current, text: gradedName(next.name, p.name.replace(/^(The|Old Tam's|Biscuit the) /, "")), tone: "star", dy: desktop ? -70 : -34, dur: 1700 });
        game().notify({ message: `${gradedName(next.name, p.name)}: ${perkLine(next.perk, next.perk_text)}`, tone: "good", sound: false });
        if (next.grade >= 2) window.setTimeout(() => game().pushMoment({
          kind: "card", key: `gilded-${p.id}`, eyebrow: "The kit maker's finest work", title: gradedName("Gilded", p.name),
          body: `${perkLine(next.perk, next.perk_text)}. Gold leaf catches the light from one end of Shop Row to the other, and your classmates see it on your front.`, art: pieceArt(p.id, p.asset), cta: "Splendid",
        } as any), 1500);
      }, p.equipped && p.onFront ? 300 : 0);
      after(p.equipped ? p.id : undefined);
    });
  };

  const buySpot = () => {
    const n = slots.next_spot;
    if (!n) return Promise.resolve();
    return run(async () => {
      await shopApi().kitSpot();
      fx.floatText({ at: "purse", text: `-${fmt(n.price)}`, tone: "loss", dy: 34 });
    }, () => {
      setSpotPick(false); showStage();
      sfx.play("fanfare"); haptic("success");
      window.setTimeout(() => { fx.burst({ at: hooks.current, kind: "confetti", n: 24, dist: 110 }); fx.floatText({ at: hooks.current, text: "A new spot to dress", tone: "star", dy: -40, dur: 1500 }); sfx.play("star"); }, 320);
      after();
    });
  };

  const takeFront = (f: FrontTier) => {
    const was = liveFront, wasTier = kit?.fronts.find((x) => x.id === was) ?? null;
    const before = { spots: slots.open, walk: Math.min(WALK_IN_CAP, 10 + perks.walk_ins) };
    return run(async () => {
      if (f.owned) await shopApi().frontMove(f.id); else await shopApi().setFront(f.id);
      if (!f.owned && f.price) fx.floatText({ at: "purse", text: `-${fmt(f.price)}`, tone: "loss", dy: 34 });
    }, () => {
      if (f.id !== was) setWipe({ from: was, key: Date.now() });
      setTryFront(null);
      if (!f.owned) {
        sfx.play("fanfare"); haptic("success");
        window.setTimeout(() => { fx.confetti(); fx.floatText({ at: stage.current, text: `${f.name ?? FRONT_NAME[f.id]} is yours`, tone: "star" }); sfx.play("star"); }, 900);
        // a new building is a moment of its own: the old front wipes away, then a card says what really changed (read back from the town)
        load().then((k) => {
          onChanged(); void game().refresh(); void game().refreshSignals(true);
          const name = f.name ?? FRONT_NAME[f.id];
          const spots = k ? k.slots.open : before.spots, walk = k?.perks ? Math.min(WALK_IN_CAP, 10 + k.perks.walk_ins) : before.walk;
          const facts = [
            spots > before.spots ? `Spots to dress: ${before.spots}, now ${spots}.` : null,
            walk > before.walk ? `Walk-ins each rush: ${before.walk}, now ${walk}.` : null,
            // the whole lease, never the fixed part alone: a share of the takings is a cost on every sale
            f.rent != null ? (() => { const now = leaseOf(f), was = wasTier ? leaseOf(wasTier) : null; return `Rent is ${now.text}${was && was.text !== now.text ? `, where it was ${was.text}` : ""}.`; })() : null,
          ].filter(Boolean).join(" ");
          window.setTimeout(() => game().pushMoment({
            kind: "card", key: `front-${f.id}`, eyebrow: "The whole street looks up", title: `The ${name.replace(/^The /, "")} is yours`,
            body: `${facts} Your classmates will see it on Shop Row. ${NEIGHBOURS[(name.length + spots) % NEIGHBOURS.length]}`, // the card paints a wide strip, and a tall front cropped to it is a blank band of timber: the Row it now stands on reads whole
            art: "/assets/scenes/shop_row.webp", cta: spots > slots.used ? "Dress the new spot" : "Splendid",
          } as any), 1700);
        });
        return;
      }
      sfx.play("stamp");
      after();
    });
  };

  /* the chest: everything owned that is not out, as a grid of small tiles (the hooks above already show what is out) */
  const chest = pieces.filter((p) => stateOf(p) === "owned");
  const chestKinds = (["front", "counter", "lane", "owner"] as const).filter((k) => chest.some((p) => p.where === k));
  const chestShown = chestOf === "all" ? chest : chest.filter((p) => p.where === chestOf);
  /* earned, never sold: the feats that hand them over (the ones already won live in the chest and on the hooks) */
  const earned = pieces.filter((p) => !!p.earned_by);
  const toEarn = earned.filter((p) => !p.owned);
  const raised = pieces.filter((p) => p.owned && p.grade > 0).length;
  const compare = front.rent?.compare ?? [];
  const cmpOf = (id: FrontId): RentCompare | null => compare.find((c) => c.front === id) ?? null;
  const cmpNow = cmpOf(liveFront);
  const daysSeen = cmpNow?.days.length ?? 0;
  const leaseOf = (f: FrontTier) => { const c = cmpOf(f.id); const fixed = c?.fixed ?? f.rent ?? 0, share = c?.share_pct ?? f.rent_share_pct ?? 0; return { fixed, share, text: share > 0 ? `${fmt(fixed)} a night and ${share}% of the day's takings` : `${fmt(fixed)} a night` }; };
  const top = rank.known && !rank.next ? rank.prestige ?? null : null;

  const rings = Math.min(10, Math.max(slots.open, out.length));
  const spotNext = slots.next_spot && rings < 10 ? slots.next_spot : null;
  const locked = Math.max(0, Math.min(spotNext ? 1 : 2, 10 - rings - (spotNext ? 1 : 0)));

  return (
    <div className={cx("a2-dress", compact && !sel && !tier && !spotPick && "is-compact")}>
      <div className="a2-dress__stage" ref={stage}>
        <Street tall>
          <Plot>
            <Shopfront front={shownFront} pieces={wearing} name={front.owner.shop_name} fresh={fresh ?? trying?.id ?? null}
                       ghost={sel && !sel.owned ? sel.id : null} goods={front.shelves.filter((s) => s.qty > 0).map((s) => s.good_id)}
                       wipeFrom={wipe?.from ?? null} wipeKey={wipe?.key} />
          </Plot>
        </Street>
        {sel && WHERE[sel.where] && (
          <div className="a2-dress__aside" key={sel.id}>
            <img src={pieceArt(sel.id, sel.asset)} alt="" draggable={false} />
            <span><b>{WHERE[sel.where]!.tag}</b>{WHERE[sel.where]!.line}</span>
          </div>
        )}
        <div className="a2-shop__bar">
          <IconBtn label="Back to your shop" icon={<Icon.back />} onClick={onBack} />
          <span className="a2-spacer" />
          {(trying || tier) && (
            <span className="a2-dress__trying" key={trying?.id ?? tier?.id}>
              {trying ? (trying.owned ? "Holding it up" : "Trying it on") : tier!.owned ? "Yours" : "Trying it on"}
            </span>
          )}
        </div>
      </div>

      <div className="a2-dress__deck a2-parchment" data-perch-avoid onScroll={onDeckScroll} ref={deck}>
        <div className="a2-dress__inner">
          <div className="a2-hooks" ref={hooks} aria-label={`${slots.used} of ${slots.open} spots dressed`}>
            <div className="a2-hooks__row">
              {Array.from({ length: rings }, (_, i) => {
                const p = out[i];
                const next = !p && trying && !swaps && i === out.length;
                return p ? (
                  <button type="button" key={p.id} className={cx("a2-hook is-on", filled === p.id && "is-new", pick === p.id && "is-sel", swaps?.id === p.id && "is-swap")}
                          onClick={() => tryOn(p)} aria-label={`${p.name}, out front`}>
                    <img src={pieceArt(p.id, p.asset)} alt="" draggable={false} onError={kitArtFallback} />
                    <GradeMark grade={p.grade} className="a2-hook__grade" />
                  </button>
                ) : <span key={`e${i}`} className={cx("a2-hook", next && "is-next")} aria-hidden><Icon.plus /></span>;
              })}
              {spotNext && (
                <button type="button" className={cx("a2-hook a2-hook--buy", spotPick && "is-sel", spotNext.affordable && "is-reach")} onClick={pickSpot}
                        aria-label={`Buy one more spot to dress for ${spotNext.price} coppers`} aria-pressed={spotPick}>
                  <Coin size={18} /><Icon.plus />
                </button>
              )}
              {Array.from({ length: locked }, (_, i) => <span key={`l${i}`} className="a2-hook is-locked" aria-hidden><Icon.lock /></span>)}
            </div>
            <span className="a2-hooks__note">
              <b>{slots.used} of {slots.open}</b> spots dressed{spotNext ? <>. The next one is for sale: <b className="a2-num">{fmt(spotNext.price)}</b>.</> : locked > 0 ? ". A higher rank or a finer front opens more." : "."}
            </span>
            {have && (
              <span className={cx("a2-hooks__have", allOwned && "is-all")} aria-label={`Collection: ${have.owned} of ${have.total} pieces`}>
                {allOwned && <img src="/assets/ui/icon_trophy.png" alt="" />}
                <span>Collection <b className="a2-num">{have.owned} of {have.total}</b>{raised > 0 ? <>, <b className="a2-num">{raised}</b> raised</> : null}</span>
                <i aria-hidden><em style={{ width: `${Math.round((have.owned / Math.max(1, have.total)) * 100)}%` }} /></i>
              </span>
            )}
          </div>

          <div className="a2-dress__perks">
            {chips.map((c) => (
              <span key={c.key} className={cx("a2-perk", c.plus && "is-up", c.minus && "is-down")}>
                <b className="a2-num" key={c.value}>{c.value}</b>
                <small>{c.label}</small>
              </span>
            ))}
          </div>

          {served && served.served + served.outside > 0 && (
            <p className={cx("a2-dress__served", served.outside > 0 && "is-crowded")}>
              <b>{served.outside > 0 ? <>Last rush, <span className="a2-num">{served.served}</span> of the <span className="a2-num">{served.served + served.outside}</span> who came reached your counter.</>
                : <>Last rush, all <span className="a2-num">{served.served}</span> who came reached your counter.</>}</b>
              {(served.walked ?? 0) > 0 && <> <span className="a2-num">{served.walked}</span> walked at your price.</>}
              {(served.bare ?? 0) > 0 && <> <span className="a2-num">{served.bare}</span> found a bare shelf: more stock before more walk-ins.</>}
              {served.outside > 0 ? <> {served.outside === 1 ? "One was" : `${served.outside} were`} still outside when the bell rang. More seconds on the clock would reach them; more walk-ins would only lengthen the queue.</>
                : (served.bare ?? 0) > 0 || served.walked == null ? null : <> Nobody was left outside, so more walk-ins are more chances to sell.</>}
            </p>
          )}

          {!kit ? <Loading label="Opening the kit chest" /> : (
            <>
              {goal && goal.kind === "done" && (
                <button type="button" className="a2-goal a2-goal--done" onClick={() => (fund ? game().go("guild", { params: { room: "lighthouse" } }) : front.stage5 ? game().go("guild", { params: { room: "patrons" } }) : game().go("workshop"))}>
                  <span className="a2-goal__art"><img src={fund ? "/assets/ui/lighthouse_building.png" : "/assets/ui/icon_trophy.png"} alt="" draggable={false} onError={(e) => { (e.currentTarget as HTMLImageElement).src = "/assets/ui/icon_trophy.png"; }} /></span>
                  <span className="a2-goal__words">
                    <small>Collection complete</small>
                    <b>Every piece and every front is yours</b>
                    <em>{front.stage5 && !fund ? "The kit maker is out of pieces, not out of ideas. The Patrons' Wall at the Guild Hall turns coppers into your shop's name on the town, for good."
                      : fund ? `The kit maker has nothing left to sell you. The ${fund.name.replace(/^The\s+/i, "").toLowerCase()} fund still needs ${fmt(fund.remaining)} coppers, and every giver's name goes on the wall for the whole class to read.`
                      : "The kit maker has nothing left to sell you. Coppers still buy hands and bigger works at the Workshop."}</em>
                  </span>
                </button>
              )}
              {goal && goal.kind === "rank" && (
                <button type="button" className="a2-goal a2-goal--rank" onClick={() => game().go("guild")}>
                  <span className="a2-goal__art"><img src={goal.art} alt="" draggable={false} /></span>
                  <span className="a2-goal__words">
                    <small>Every spot is dressed. The next one opens at</small>
                    <b>{goal.name}</b>
                    <em>{goal.line}. Until then, tap a piece to trade it for one out front.</em>
                    <span className="a2-goal__meter" aria-hidden><i style={{ width: `${Math.round(goal.progress * 100)}%` }} /></span>
                  </span>
                  <span className="a2-goal__price">
                    <b className="a2-num">{fmt(goal.togo)}</b>
                    <small>renown to go</small>
                  </span>
                </button>
              )}
              {((goal && (goal.kind === "piece" || goal.kind === "front" || goal.kind === "spot")) || dream) && (
                <div className="a2-goals" aria-label="What you are saving for">
                  <div className="a2-goals__head">
                    <span className="a2-shoplabel">Saving for</span>
                    <span className="a2-small">Your purse <b className="a2-num">{fmt(coins)}</b>{!rentNow && rent ? <>. Rent tonight <b className="a2-num">{fmt(rent)}</b></> : null}</span>
                  </div>
                  {rentNow && (
                    <button type="button" className="a2-goals__rent" onClick={toLease}>
                      <span>Rent tonight: <b className="a2-num">{rentLine(rentNow)}</b>{rentNow.due > coins ? ". Your purse does not cover it yet." : ""}</span>
                      <Icon.chevron />
                    </button>
                  )}
                  <div className="a2-goals__pair">
                    {goal && (goal.kind === "piece" || goal.kind === "front" || goal.kind === "spot") && (
                      <button type="button" className={cx("a2-goal a2-goal--pair", goal.reach && "is-reach")}
                              onClick={() => {
                                if (goal.kind === "piece") { const p = pieces.find((x) => x.id === goal.id); if (p && pick !== p.id) tryOn(p); }
                                else if (goal.kind === "spot") { if (!spotPick) pickSpot(); }
                                else { const f = kit.fronts.find((x) => x.id === goal.id); if (f && tryFront !== f.id) tryTier(f); }
                              }}>
                        <span className="a2-goal__art"><img src={goal.art} alt="" draggable={false} /></span>
                        <span className="a2-goal__words">
                          <small>{goal.reach ? "Within reach now" : "Next"}</small>
                          <b>{goal.name}{goal.grade ? <GradeMark grade={goal.grade} /> : null}</b>
                          <em>{goal.line}{goal.why ? <i className="a2-goal__why">{goal.why}</i> : null}</em>
                        </span>
                        <span className="a2-goal__foot">
                          <b className="a2-num"><Coin size={16} />{fmt(goal.price)}</b>
                          <small>{goal.reach ? (goal.grade ? "Raise it" : goal.kind === "spot" ? "Open it" : "Try it on") : awayLine(goal.togo, savePace) ? `${fmt(goal.togo)} to go: ${awayLine(goal.togo, savePace)}` : `${fmt(goal.togo)} to go`}</small>
                          <span className="a2-goal__meter" aria-hidden><i style={{ width: `${Math.round(goal.progress * 100)}%` }} /></span>
                        </span>
                      </button>
                    )}
                    {dream && (
                      <button type="button" className="a2-goal a2-goal--pair a2-goal--dream" onClick={() => pickRung(dream)}>
                        <span className="a2-goal__art"><img src={dream.art} alt="" draggable={false} /></span>
                        <span className="a2-goal__words">
                          <small>{dream.kind === "front" ? "The big one" : "After that"}</small>
                          <b>{dream.name}{dream.kind === "grade" && <GradeMark grade={dream.grade} />}</b>
                          <em>{dream.line}</em>
                        </span>
                        <span className="a2-goal__foot">
                          <b className="a2-num"><Coin size={16} />{fmt(dream.price)}</b>
                          <small>{dream.locked ? dream.locked : awayLine(dream.togo, savePace, 60) ? `${awayLine(dream.togo, savePace, 60)!.replace(/ away$/, "")} away` : `${fmt(dream.togo)} to go`}</small>
                          <span className="a2-goal__meter" aria-hidden><i style={{ width: `${Math.round(dream.progress * 100)}%` }} /></span>
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {top && (
                <div className="a2-kprestige" aria-label="Prestige">
                  <img className="a2-kprestige__medal" src="/assets/rank/magnate.webp" alt="" draggable={false} />
                  <span className="a2-kprestige__words">
                    <small>The top of the ladder, and still climbing</small>
                    <b>{top.title ?? "Magnate"}</b>
                    <span className="a2-kprestige__stars" aria-label={`${top.stars} prestige ${top.stars === 1 ? "star" : "stars"}`}>
                      {Array.from({ length: Math.min(6, Math.max(top.stars, 0) + 1) }, (_, i) => <img key={i} className={i < top.stars ? "is-on" : "is-next"} src="/assets/ui/icon_star.png" alt="" draggable={false} />)}
                    </span>
                    <em>{fmt(top.toNext)} renown to the next star{top.nextTitle && top.nextTitle !== top.title ? `, and the title ${top.nextTitle}` : ""}{top.stars === 0 && earned.some((p) => p.earned_by?.startsWith("prestige") && !p.owned) ? ". The first star hangs the Trophy Shelf." : "."}</em>
                    <span className="a2-goal__meter" aria-hidden><i style={{ width: `${Math.round(top.progress * 100)}%` }} /></span>
                  </span>
                </div>
              )}

              {(rungs.length > 0 || idleRungs.length > 0) && (() => {
                // phones open on the purse: the last two rungs within it and the next three past it
                const lo = desktop || unfold.up ? 0 : Math.max(0, below - 2), hi = desktop || unfold.down ? rungs.length : Math.min(rungs.length, Math.max(below, 0) + 3);
                return (
                  <>
                    <div className="a2-dress__sect">
                      <h2 className="a2-h">The kit maker's ladder</h2>
                      <span className="a2-small">{below > 0 ? `${below} within your purse, ${rungs.length - below} to save for` : `${rungs.length} to save for. Tap one to try it on`}{kit.kit_value && kit.kit_value.full_gilded > 0 ? `. Every piece gilded would cost ${fmt(kit.kit_value.full_gilded)}.` : ""}</span>
                    </div>
                    <div className="a2-kladder">
                      {lo > 0 && (
                        <button type="button" className="a2-kladder__more" onClick={() => { sfx.play("page"); setUnfold((u) => ({ ...u, up: true })); }}>
                          <Icon.up /> {lo} cheaper {lo === 1 ? "piece" : "pieces"} you can afford
                        </button>
                      )}
                      {rungs.slice(lo, hi).map((r, j) => {
                        const i = lo + j;
                        return (
                          <React.Fragment key={`${r.kind}${r.id}`}>
                            {i === below && (
                              <div className="a2-kladder__purse" role="separator" aria-label={`Your purse: ${coins} coppers`}>
                                <i /><span><Coin size={16} /> Your purse <b className="a2-num">{fmt(coins)}</b></span><i />
                              </div>
                            )}
                            <RungRow r={r} pace={savePace} crowded={crowded && r.kind === "piece" && WALK_KINDS.has(pieces.find((x) => x.id === r.id)?.perk?.kind ?? "")} on={r.kind === "piece" || r.kind === "grade" ? pick === r.id : r.kind === "spot" ? spotPick : tryFront === r.id} onPick={() => pickRung(r)} />
                          </React.Fragment>
                        );
                      })}
                      {below === rungs.length && (
                        <div className="a2-kladder__purse" role="separator"><i /><span><Coin size={16} /> Your purse <b className="a2-num">{fmt(coins)}</b></span><i /></div>
                      )}
                      {hi < rungs.length && (
                        <button type="button" className="a2-kladder__more" onClick={() => { sfx.play("page"); setUnfold((u) => ({ ...u, down: true })); }}>
                          <Icon.down /> {rungs.length - hi} more to save for, up to {fmt(rungs[rungs.length - 1].price)}
                        </button>
                      )}
                    </div>
                    {idleRungs.length > 0 && (
                      <div className="a2-kladder a2-kladder--idle" aria-label="Pieces that would add nothing to your shop now">
                        <button type="button" className="a2-kladder__more" aria-expanded={showIdle} onClick={() => { sfx.play("page"); setShowIdle((v) => !v); }}>
                          {showIdle ? <Icon.up /> : <Icon.down />} {idleRungs.length} {idleRungs.length === 1 ? "piece adds" : "pieces add"} nothing to your shop now: a new look, or a perk already at its cap
                        </button>
                        {showIdle && idleRungs.map((r) => (
                          <RungRow key={`idle${r.kind}${r.id}`} r={r} on={r.kind === "piece" || r.kind === "grade" ? pick === r.id : false} onPick={() => pickRung(r)} />
                        ))}
                      </div>
                    )}
                  </>
                );
              })()}

              {chest.length > 0 && (
                <>
                  <div className="a2-dress__sect">
                    <h2 className="a2-h">In the chest</h2>
                    <span className="a2-small">{chest.length} {chest.length === 1 ? "piece" : "pieces"} of yours, not out. Tap one to hold it up.</span>
                  </div>
                  {chestKinds.length > 1 && chest.length > 6 && (
                    <div className="a2-kchest__filter" role="tablist" aria-label="Which part of the chest">
                      {(["all", ...chestKinds] as const).map((k) => (
                        <button type="button" key={k} role="tab" aria-selected={chestOf === k} className={cx("a2-kchest__tab", chestOf === k && "is-on")} onClick={() => { sfx.play("tap"); setChestOf(k); }}>
                          {k === "all" ? "All" : k === "front" ? "Out front" : k === "counter" ? "Counter" : k === "lane" ? "Stall" : "Worn"}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="a2-kchest">
                    {chestShown.map((p) => (
                      <button type="button" key={p.id} className={cx("a2-kchest__tile", pick === p.id && "is-on", !!p.earned_by && "is-earned")} onClick={() => tryOn(p)} aria-pressed={pick === p.id}
                              aria-label={`${p.name}${p.grade > 0 ? `, ${GRADE_NAME[p.grade]}` : ""}: ${perkLine(p.perk, p.perk_text)}`}>
                        <img src={pieceArt(p.id, p.asset)} alt="" draggable={false} onError={kitArtFallback} />
                        <GradeMark grade={p.grade} className="a2-kchest__grade" />
                        {!!p.earned_by && <img className="a2-kchest__seal" src="/assets/ui/seal_gold.png" alt="" draggable={false} />}
                        <small>{p.name.replace(/^(The|Old Tam's|Biscuit the) /, "")}</small>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {toEarn.length > 0 && (
                <>
                  <div className="a2-dress__sect">
                    <h2 className="a2-h">Earned, never sold</h2>
                    <span className="a2-small">No purse buys these.</span>
                  </div>
                  <div className="a2-kit a2-kit--earned">
                    {toEarn.map((p) => {
                      const feat = honourForPiece(p.id);
                      return (
                        <button type="button" key={p.id} className={cx("a2-kit__card a2-kit__card--locked is-earned", pick === p.id && "is-on")} onClick={() => tryOn(p)} aria-pressed={pick === p.id}>
                          <span className="a2-kit__art"><img src={pieceArt(p.id, p.asset)} alt="" draggable={false} onError={kitArtFallback} /></span>
                          <span className="a2-kit__words">
                            <b>{p.name}</b>
                            <small>{perkLine(p.perk, p.perk_text)}</small>
                            <span className="a2-kit__state"><img className="a2-kit__ribbon" src="/assets/ui/ribbon.png" alt="" draggable={false} />{feat?.name ? `For the honour "${feat.name}"` : p.earn_hint ?? p.locked ?? "Earned by a feat"}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {kit.fronts.length > 0 && (
                <>
                  <div className="a2-dress__sect" ref={leaseRef}>
                    <h2 className="a2-h">The building, and its lease</h2>
                    <span className="a2-small">{compare.length ? "A finer front brings more spots and more walk-ins, and its landlord takes a share of what you sell." : "A finer front has more spots to dress, and a dearer rent."}</span>
                  </div>
                  <div className={cx("a2-lease", !compare.length && "a2-lease--plain")}>
                    {kit.fronts.map((f) => {
                      const mine = f.id === kit.front, c = cmpOf(f.id), lease = leaseOf(f);
                      const top = Math.max(1, ...compare.flatMap((x) => x.days.map((d) => d.rent)));
                      return (
                        <button type="button" key={f.id} className={cx("a2-lease__row", mine && "is-mine", tryFront === f.id && "is-on", !f.owned && f.locked && "is-locked")} onClick={() => tryTier(f)} aria-pressed={tryFront === f.id}>
                          <img src={frontArt(f.id)} alt="" draggable={false} />
                          <span className="a2-lease__words">
                            <b>{(f.name ?? FRONT_NAME[f.id]).replace(/^The /, "")}</b>
                            <small>{f.perk_text ? `${f.perk_text.charAt(0).toUpperCase()}${f.perk_text.slice(1)}` : ""}</small>
                            <em>Rent: {lease.text}</em>
                          </span>
                          <span className="a2-lease__side">
                            <span className={cx("a2-lease__state", mine && "is-mine")}>{mine ? "In use" : f.owned ? "Yours" : f.locked ? <><Icon.lock /> {f.locked}</> : <><Coin size={14} /> {fmt(f.price)}</>}</span>
                            {c && c.days.length > 0 && (
                              <span className="a2-lease__days" aria-label={`Rent on your last ${c.days.length} days would have been ${c.total}`}>
                                <span className="a2-lease__bars" aria-hidden>{c.days.map((d) => <i key={d.day} style={{ height: `${Math.max(8, Math.round((d.rent / top) * 100))}%` }} />)}</span>
                                <span><b className="a2-num">{fmt(c.total)}</b><small>last {c.days.length === 1 ? "day" : `${c.days.length} days`}</small></span>
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {cmpNow && daysSeen > 0 && (() => {
                    const base = cmpOf("front_base"), dearest = [...compare].sort((a, b) => b.total - a.total)[0];
                    const takings = cmpNow.days.reduce((n, d) => n + d.takings, 0);
                    // the other side of the bill: what this front's extra walk-ins were worth, as their share of the door
                    const adds = frontAdds(kit.fronts.find((f) => f.id === liveFront)?.perk_text), door = Math.max(1, 10 + perks.walk_ins);
                    const brought = adds.walk > 0 ? Math.round((takings * adds.walk) / door) : 0, extraRent = base ? cmpNow.total - base.total : 0;
                    return (
                      <p className="a2-lease__note">
                        <img src="/assets/pip/pip_ledger.png" alt="" draggable={false} onError={(e) => { (e.currentTarget as HTMLImageElement).src = "/assets/pip/pip_idle.png"; }} />
                        <span>
                          Your last {daysSeen === 1 ? "day" : `${daysSeen} days`} took <b className="a2-num">{fmt(takings)}</b> over the counter and the shelves.
                          {cmpNow.share_pct > 0 && base ? <> Here that cost <b className="a2-num">{fmt(cmpNow.total)}</b> in rent; the Humble Front would have cost <b className="a2-num">{fmt(base.total)}</b>. {brought > 0 && extraRent > 0
                            ? <> That is <b className="a2-num">{fmt(extraRent)}</b> more. Its {adds.walk === 1 ? "extra walk-in is" : `${adds.walk} extra walk-ins are`} about {adds.walk} in every {door} through your door, so roughly <b className="a2-num">{fmt(brought)}</b> of those takings. {Math.abs(brought - extraRent) <= extraRent * 0.1 ? "On these days the building about broke even." : brought >= extraRent ? "On these days the building paid for itself." : `On these days the walk-ins did not cover it${adds.spots > 0 ? `; the piece in your extra ${adds.spots === 1 ? "spot" : "spots"} has to earn the rest` : ""}.`}</>
                            : " The difference buys your extra spots and walk-ins."}</>
                            : dearest && dearest.front !== cmpNow.front ? <> Here that cost <b className="a2-num">{fmt(cmpNow.total)}</b> in rent; the {dearest.name} would have cost <b className="a2-num">{fmt(dearest.total)}</b>. A share of takings costs more the better you sell.</> : null}
                        </span>
                      </p>
                    );
                  })()}
                </>
              )}

              {front.stage5 && (coins >= 1200 || !!front.owner.patron) && (
                <button type="button" className="a2-patronlink" onClick={() => { sfx.play("page"); game().go("guild", { params: { room: "patrons" } }); }}>
                  <img src="/assets/ui/icon_lighthouse.png" alt="" draggable={false} onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />
                  <span className="a2-grow">
                    <b>{front.owner.patron ? `Patron of the town: ${fmt(front.owner.patron.total)} endowed` : "Coppers to spare? Put your name on the town"}</b>
                    <small>{front.owner.patron?.best ? `${front.owner.patron.best.fixture} carries your shop's name. The Patrons' Wall is in the Guild Hall.` : "A street lamp, a bench, a well: each carries your shop's name for good. The Patrons' Wall is in the Guild Hall."}</small>
                  </span>
                  <Icon.chevron />
                </button>
              )}
            </>
          )}
        </div>

        {(sel || tier || (spotPick && slots.next_spot)) && (
          <div className={cx("a2-dress__dock", sel?.owned && sel.grades && sel.grades.length > 1 && "has-grades")}>
            {spotPick && slots.next_spot && !sel && !tier && (
              <>
                <div className="a2-grow">
                  <b>{spotName(slots.open + 1)}</b>
                  <span className="a2-small">One more piece out front, in every rush, for good. A spot bought with coppers stays yours through every rank and every front.{leaves(slots.next_spot.price)}</span>
                </div>
                {slots.next_spot.price > coins ? <Btn variant="paper" disabled>{fmt(slots.next_spot.price - coins)} short</Btn>
                  : <Btn variant="gold" shine busy={busy} onClick={buySpot} sound={false} icon={<Coin size={20} />}>Buy {fmt(slots.next_spot.price)}</Btn>}
              </>
            )}
            {sel && (
              <>
                <div className="a2-grow">
                  <b>{sel.name}<GradeMark grade={sel.grade} /></b>
                  <span className="a2-small">
                    {sel.blurb && !(sel.owned && sel.next_grade) ? `${sel.blurb} ` : ""}<strong>{perkLine(sel.perk, sel.perk_text)}.</strong>
                    {swaps ? ` Takes the place of your ${swaps.name.replace(/^The /, "")}: they share a spot.${slots.used < slots.open ? " Your empty spot stays empty." : ""}` : ""}
                    {selGain?.note && !sel.owned ? ` ${selGain.note}.` : ""}{sel.equipped && kit ? (() => { const o = lossOf(kit, null, sel)?.over; return o ? ` ${o}.` : ""; })() : ""}{sel.locked && !sel.owned ? ` ${sel.locked.replace(/\.$/, "")}.` : ""}
                    {sel.earned_by && !sel.owned ? " It cannot be bought." : ""}
                    {full && !sel.locked ? " Every spot is dressed, so something comes down for it." : ""}
                    {crowded && walkAdd > 0 && wasted < walkAdd && !sel.owned ? ` Your last rush left ${served!.outside} outside at the bell, so these would join that queue until there are more seconds to serve them.` : ""}
                    {!sel.owned && !sel.locked && !sel.earned_by ? leaves(sel.price ?? 0) : ""}
                    {wasted > 0 ? (wasted >= walkAdd ? ` Your shop is already a full house at ${WALK_IN_CAP} walk-ins, so this brings nobody new.` : ` The street tops out at ${WALK_IN_CAP} walk-ins, so only ${walkAdd - wasted} of these can come.`) : ""}
                  </span>
                </div>
                {sel.equipped ? <Btn variant="paper" busy={busy} onClick={() => equip(sel, false)}>Take it down</Btn>
                  : sel.owned ? (full
                    ? <Btn variant="gold" shine busy={busy} onClick={() => { sfx.play("open"); setSwap({ id: sel.id, drop: null }); }} sound={false}>Swap it in</Btn>
                    : <Btn variant="gold" shine busy={busy} onClick={() => equip(sel, true)} sound={false}>Put it out</Btn>)
                    : sel.earned_by ? <Btn variant="paper" onClick={() => game().setHonoursOpen?.(true)}>See the honours</Btn>
                    : sel.locked ? <Btn variant="paper" disabled icon={<Icon.lock />}>Locked</Btn>
                      : (sel.price ?? 0) > coins ? <Btn variant="paper" disabled>{fmt((sel.price ?? 0) - coins)} short</Btn>
                        : full ? <Btn variant="gold" shine busy={busy} onClick={() => { sfx.play("open"); setSwap({ id: sel.id, drop: null }); }} sound={false} icon={<Coin size={20} />}>Buy {fmt(sel.price ?? 0)}</Btn>
                          : <Btn variant="gold" shine busy={busy} onClick={() => buy(sel)} sound={false} icon={<Coin size={20} />}>Buy {fmt(sel.price ?? 0)}</Btn>}
              </>
            )}
            {sel && sel.owned && sel.grades && sel.grades.length > 1 && (
              <div className="a2-gradebar" aria-label={`Grades of ${sel.name}`}>
                {sel.grades.map((g) => {
                  const has = sel.grade >= g.grade, next = sel.next_grade?.grade === g.grade;
                  return next ? (
                    <button type="button" key={g.grade} className={cx("a2-gradebar__step is-next", g.grade >= 2 && "is-gilt", sel.next_grade!.price > coins && "is-short")} disabled={busy || sel.next_grade!.price > coins} onClick={() => raise(sel)}
                            aria-label={`Raise to ${g.name} for ${g.price} coppers: ${g.perk_text ?? ""}`}>
                      <small>{sel.next_grade!.price > coins ? `${g.name}: ${fmt(sel.next_grade!.price - coins)} short` : `Raise to ${g.name}`}</small>
                      <b className="a2-num"><Coin size={16} />{fmt(g.price)}</b>
                      <em>{perkLine(sel.next_grade!.perk, g.perk_text)}{selGain?.note ? <strong className="a2-gradebar__cap">{selGain.note}</strong> : null}</em>
                    </button>
                  ) : (
                    <span key={g.grade} className={cx("a2-gradebar__step", has && "is-has", g.grade >= 2 && "is-gilt")}>
                      <small>{g.name}{has && <Icon.check />}</small>
                      <em>{g.perk_text ? `${g.perk_text.charAt(0).toUpperCase()}${g.perk_text.slice(1)}` : ""}</em>
                    </span>
                  );
                })}
              </div>
            )}
            {!sel && tier && (
              <>
                <div className="a2-grow">
                  <b>{tier.name ?? FRONT_NAME[tier.id]}</b>
                  <span className="a2-small">
                    {tier.owned ? (tier.current ? "This is where you trade today." : `Already yours. Move in whenever you like${compare.length ? ": the landlord bills each day at the grandest front the shop stood under that day" : ""}.`) : `${frontDelta(tier, kit?.fronts.find((x) => x.id === liveFront)) ?? (tier.perk_text ? `${tier.perk_text.charAt(0).toUpperCase()}${tier.perk_text.slice(1)}.` : "")} Everything you have hung moves across with you.`}
                    {compare.length && !tier.current ? <strong> Rent here is {leaseOf(tier).text}{cmpOf(tier.id) && cmpNow && daysSeen > 0 ? `: ${fmt(cmpOf(tier.id)!.total)} on your last ${daysSeen === 1 ? "day" : `${daysSeen} days`}, against ${fmt(cmpNow.total)} where you are` : ""}.</strong>
                      : tier.rent != null && rent != null && !tier.current && (() => { const cur = kit?.fronts.find((x) => x.id === liveFront); return cur ? leaseOf(cur).text !== leaseOf(tier).text : tier.rent !== rent; })()
                        ? <strong> Rent goes from {(() => { const cur = kit?.fronts.find((x) => x.id === liveFront); return cur ? leaseOf(cur).text : `${fmt(rent)} a night`; })()} to {leaseOf(tier).text}.</strong> : null}
                    {!tier.owned && !tier.locked && !tier.current && leaseOf(tier).share > 0 ? <strong> Sign today and tonight's bill is {fmt(leaseOf(tier).fixed)} plus {leaseOf(tier).share}% of what you sell from then to the close.</strong> : null}
                    {tier.locked && !tier.owned ? ` ${tier.locked}.` : ""}{!tier.owned && !tier.locked ? leaves(tier.price) : ""}
                  </span>
                </div>
                {tier.owned ? (tier.current ? <Btn variant="paper" disabled>In use</Btn> : <Btn variant="gold" busy={busy} onClick={() => takeFront(tier)} sound={false}>Move in</Btn>)
                  : tier.locked ? <Btn variant="paper" disabled icon={<Icon.lock />}>Locked</Btn>
                    : tier.price > coins ? <Btn variant="paper" disabled>{fmt(tier.price - coins)} short</Btn>
                      : <Btn variant="gold" shine busy={busy} onClick={() => takeFront(tier)} sound={false} icon={<Coin size={20} />}>Buy {fmt(tier.price)}</Btn>}
              </>
            )}
          </div>
        )}
      </div>

      {(() => {
        const inn = swap ? pieces.find((p) => p.id === swap.id) ?? null : null;
        const drop = swap?.drop ? out.find((p) => p.id === swap.drop) ?? null : null;
        const was = perkChips(perks, null, true);
        const moved = inn && drop ? perkChips(previewPerks(perks, inn, drop), perks, true).filter((c) => c.plus || c.minus).map((c) => ({ ...c, old: was.find((w) => w.key === c.key)?.value ?? "none" })) : [];
        return (
          <Sheet open={!!inn} onClose={() => setSwap(null)} label="Swap a piece" title={inn ? `Put ${inn.name} out in place of what?` : undefined}
                 sub={inn ? `All ${slots.open} spots are dressed. Pick the piece that comes down; it waits in your chest.` : undefined}
                 icon={inn ? <img src={pieceArt(inn.id, inn.asset)} alt="" width={44} height={44} style={{ objectFit: "contain" }} /> : undefined}
                 footer={inn && (
                   <div className="a2-swap__foot">
                     {moved.length > 0 && (
                       <div className="a2-swap__delta" aria-label="What changes">
                         {moved.map((c) => <span key={c.key} className={cx("a2-perk", c.plus && "is-up", c.minus && "is-down")}><b className="a2-num"><s>{c.old}</s> {c.value}</b><small>{c.label}</small></span>)}
                       </div>
                     )}
                     <Btn variant="gold" size="lg" block shine={!!drop} busy={busy} disabled={!drop} sound={false}
                          icon={inn.owned ? undefined : <Coin size={22} />}
                          onClick={() => { if (!drop) return; if (inn.owned) swapIn(inn, drop); else buy(inn, drop); }}>
                       {!drop ? "Pick what comes down" : inn.owned ? `Swap for ${drop.name}` : `Buy ${fmt(inn.price ?? 0)} and swap`}
                     </Btn>
                     {!inn.owned && <button type="button" className="a2-linkbtn a2-swap__chest" disabled={busy} onClick={() => buy(inn, null)}>Just buy it for the chest</button>}
                   </div>
                 )}>
            {inn && (
              <div className="a2-swap">
                <p className="a2-swap__in"><b>{inn.name}</b> {perkLine(inn.perk, inn.perk_text)}.</p>
                {out.map((p) => (
                  <button type="button" key={p.id} className={cx("a2-swap__row", swap?.drop === p.id && "is-on")} aria-pressed={swap?.drop === p.id}
                          onClick={() => { sfx.play("tap"); haptic("tick"); setSwap({ id: inn.id, drop: p.id }); }}>
                    <span className="a2-swap__art"><img src={pieceArt(p.id, p.asset)} alt="" draggable={false} /></span>
                    <span className="a2-grow">
                      <b>{p.name}</b>
                      <small>You would lose: {(kit && lossOf(kit, inn, p)?.line) || perkLine(p.perk, p.perk_text).toLowerCase()}</small>
                    </span>
                    <i className="a2-swap__tick" aria-hidden>{swap?.drop === p.id && <Icon.check />}</i>
                  </button>
                ))}
              </div>
            )}
          </Sheet>
        );
      })()}
    </div>
  );
}
