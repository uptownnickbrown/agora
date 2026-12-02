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
import { collection, farGoal, ladder, nextGoal, Rung } from "./goal";
import { frontArt, kitArtFallback, pieceArt } from "./kit";
import { Plot, Shopfront, Street } from "./Shopfront";
import type { Front, FrontId, FrontTier, Kit, Perks, Piece } from "./types";
import { fmt, FRONT_NAME, PERK_KEY, perkChips, perkLine, WALK_IN_CAP } from "./words";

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
        <b>{p.name}</b>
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
function RungRow({ r, on, onPick, rushes, capped }: { r: Rung; on: boolean; onPick: () => void; /** what one rush took lately, to say how far away a rung is */ rushes?: number; /** the shop already has all of this perk it can use */ capped?: boolean }) {
  const away = !r.reach && !r.locked && rushes && rushes > 0 ? Math.ceil(r.togo / rushes) : 0;
  return (
    <button type="button" className={cx("a2-krung", r.reach && "is-reach", r.locked && "is-locked", r.kind === "front" && "a2-krung--front", on && "is-on")} onClick={onPick} aria-pressed={on}>
      <span className="a2-krung__art"><img src={r.art} alt="" draggable={false} /></span>
      <span className="a2-krung__words">
        <b>{r.name}</b>
        <small>{r.line}{WHERE[r.where] ? <em>{WHERE[r.where]!.tag}</em> : r.where === "building" ? <em>The building</em> : null}</small>
        {r.locked && <span className="a2-krung__lock"><Icon.lock /> {r.locked}</span>}
        {capped && !r.locked && <span className="a2-krung__lock a2-krung__lock--cap">Your shop already has all of this it can use</span>}
      </span>
      <span className="a2-krung__price">
        <b className="a2-num"><Coin size={16} />{fmt(r.price)}</b>
        <small>{r.reach ? "you can buy this" : r.locked ? (r.togo > 0 ? `and ${fmt(r.togo)} more coppers` : "the coppers are ready") : away > 0 && away <= 30 ? `${fmt(r.togo)} to go, about ${away} ${away === 1 ? "rush" : "rushes"}` : `${fmt(r.togo)} to go`}</small>
        {!r.reach && <i className="a2-krung__meter" aria-hidden><em style={{ width: `${Math.round(r.progress * 100)}%` }} /></i>}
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

export function Dress({ front, onBack, onChanged }: { front: Front; onBack: () => void; onChanged: () => void }) {
  const [kit, setKit] = useState<Kit | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [tryFront, setTryFront] = useState<FrontTier["id"] | null>(null);
  const [wipe, setWipe] = useState<{ from: FrontId; key: number } | null>(null);
  const [filled, setFilled] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** every spot is dressed and a piece wants out: which one comes down for it */
  const [swap, setSwap] = useState<{ id: string; drop: string | null } | null>(null);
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

  const load = useCallback(async () => {
    try { const k = await shopApi().kit(); setKit(k); return k; }
    catch (e) { game().notify({ message: errorLine(e, "The kit chest is stuck. Try again."), tone: "error" }); return null; }
  }, []);
  useEffect(() => { load(); }, [load]);

  const pieces = kit?.pieces ?? [];
  const sel = pieces.find((p) => p.id === pick) ?? null;
  const out = pieces.filter((p) => p.equipped);
  const slots = kit?.slots ?? front.slots;
  const perks = kit?.perks ?? front.perks;
  const wearing = useMemo(() => {
    const list = out.map((p) => ({ id: p.id, asset: p.asset }));
    if (sel && !sel.equipped) list.push({ id: sel.id, asset: sel.asset });
    return list;
  }, [out, sel]);
  // the town's rule: one piece per kind of spot (two awnings, or the cat and the peacock, trade places)
  const swaps = sel && !sel.equipped ? out.find((p) => p.slot === sel.slot) : null;
  const full = !!sel && !sel.equipped && !swaps && slots.used >= slots.open;
  const liveFront = kit?.front ?? front.front;
  const shownFront = tryFront ?? liveFront;
  const tier = kit?.fronts.find((f) => f.id === tryFront) ?? null;
  const trying = sel && !sel.equipped ? sel : null;
  const chips = perkChips(trying ? previewPerks(perks, trying, swaps) : perks, trying ? perks : null, true);

  /* the one next thing, said honestly: only what could really be put out, else whatever opens the next spot */
  const goal = useMemo(() => nextGoal(kit, coins, rank), [kit, coins, rank.renown, rank.name]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the ladder: everything still for sale, cheapest first, with the purse marked on it; and the thing to dream about past the next purchase */
  const rungs = useMemo(() => (kit ? ladder(kit, coins) : []), [kit, coins]);
  const dream = useMemo(() => (kit ? farGoal(kit, coins, goal) : null), [kit, coins, goal]);
  const below = rungs.filter((r) => r.price <= coins).length;
  const lastRush = front.rush.last?.revenue ?? 0;
  const rent = kit?.rent ?? front.rent?.per_day ?? null;
  const pickRung = (r: Rung) => {
    if (r.kind === "piece") { const p = pieces.find((x) => x.id === r.id); if (p) tryOn(p); }
    else { const f = kit?.fronts.find((x) => x.id === r.id); if (f) tryTier(f); }
  };
  const have = kit ? collection(kit) : null;
  const allOwned = !!have && have.owned >= have.total && have.fronts >= have.frontsTotal;
  // a walk-in piece on a shop that is already a full house adds nobody
  const walkNow = 10 + perks.walk_ins;
  const walkAdd = trying?.perk && PERK_KEY[trying.perk.kind] === "walk_ins" ? trying.perk.value - (swaps?.perk && PERK_KEY[swaps.perk.kind] === "walk_ins" ? swaps.perk.value : 0) : 0;
  const wasted = walkAdd > 0 ? Math.max(0, Math.min(walkAdd, walkNow + walkAdd - WALK_IN_CAP)) : 0;

  const pieceEl = (id: string) => stage.current?.querySelector(`[data-piece="${id}"]`) ?? stage.current;

  const tryOn = (p: Piece) => {
    setTryFront(null);
    if (pick === p.id) { setPick(null); sfx.play("tap"); return; }
    setPick(p.id);
    sfx.play("pop"); haptic("tap");
    if (!p.equipped) {
      // it lands on the front with a snap and a few sparks
      window.setTimeout(() => { sfx.play("plop"); haptic("tick"); fx.burst({ at: pieceEl(p.id), kind: "spark", n: 9, dist: 46 }); }, 330);
    } else fx.ring({ at: pieceEl(p.id) });
  };

  const tryTier = (f: FrontTier) => {
    setPick(null);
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
    fx.floatText({ at, text: perkLine(p.perk, p.perk_text), tone: "star", dy: -70, dur: 1500 });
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
      if (hung) fanfare(p, true);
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

  const takeFront = (f: FrontTier) => {
    const was = liveFront, wasTier = kit?.fronts.find((x) => x.id === was) ?? null;
    const before = { spots: slots.open, walk: Math.min(WALK_IN_CAP, 10 + perks.walk_ins) };
    return run(async () => {
      await shopApi().setFront(f.id);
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
            f.rent != null ? `Rent is ${fmt(f.rent)} a night${wasTier?.rent != null && wasTier.rent !== f.rent ? `, up from ${fmt(wasTier.rent)}` : ""}.` : null,
          ].filter(Boolean).join(" ");
          window.setTimeout(() => game().pushMoment({
            kind: "card", key: `front-${f.id}`, eyebrow: "The whole street looks up", title: `The ${name.replace(/^The /, "")} is yours`,
            body: `${facts} Your classmates will see it on Shop Row. ${NEIGHBOURS[(name.length + spots) % NEIGHBOURS.length]}`, art: frontArt(f.id), cta: spots > slots.used ? "Dress the new spot" : "Splendid",
          } as any), 1700);
        });
        return;
      }
      sfx.play("stamp");
      after();
    });
  };

  const groups: { key: string; title: string; note?: string; list: Piece[] }[] = [
    { key: "chest", title: "In the chest", note: "Yours. Tap to put out.", list: pieces.filter((p) => stateOf(p) === "owned") },
    { key: "out", title: "Dressed today", list: out },
  ].filter((g) => g.list.length > 0);
  /* earned, never sold: the feats that hand them over */
  const earned = pieces.filter((p) => !!p.earned_by);
  const top = rank.known && !rank.next ? rank.prestige ?? null : null;

  const rings = Math.min(10, Math.max(slots.open, out.length));
  const locked = Math.max(0, Math.min(2, 10 - rings));

  return (
    <div className={cx("a2-dress", compact && !sel && !tier && "is-compact")}>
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

      <div className="a2-dress__deck a2-parchment" data-perch-avoid onScroll={onDeckScroll}>
        <div className="a2-dress__inner">
          <div className="a2-hooks" ref={hooks} aria-label={`${slots.used} of ${slots.open} spots dressed`}>
            <div className="a2-hooks__row">
              {Array.from({ length: rings }, (_, i) => {
                const p = out[i];
                const next = !p && trying && !swaps && i === out.length;
                return p ? (
                  <button type="button" key={p.id} className={cx("a2-hook is-on", filled === p.id && "is-new", pick === p.id && "is-sel", swaps?.id === p.id && "is-swap")}
                          onClick={() => tryOn(p)} aria-label={`${p.name}, out front`}>
                    <img src={pieceArt(p.id, p.asset)} alt="" draggable={false} />
                  </button>
                ) : <span key={`e${i}`} className={cx("a2-hook", next && "is-next")} aria-hidden><Icon.plus /></span>;
              })}
              {Array.from({ length: locked }, (_, i) => <span key={`l${i}`} className="a2-hook is-locked" aria-hidden><Icon.lock /></span>)}
            </div>
            <span className="a2-hooks__note">
              <b>{slots.used} of {slots.open}</b> spots dressed{locked > 0 ? ". A higher rank or a finer front opens more." : "."}
            </span>
            {have && (
              <span className={cx("a2-hooks__have", allOwned && "is-all")} aria-label={`Collection: ${have.owned} of ${have.total} pieces`}>
                {allOwned && <img src="/assets/ui/icon_trophy.png" alt="" />}
                <span>Collection <b className="a2-num">{have.owned} of {have.total}</b></span>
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

          {!kit ? <Loading label="Opening the kit chest" /> : (
            <>
              {goal && goal.kind === "done" && (
                <button type="button" className="a2-goal a2-goal--done" onClick={() => (fund ? game().go("guild", { params: { room: "lighthouse" } }) : game().go("workshop"))}>
                  <span className="a2-goal__art"><img src={fund ? "/assets/ui/lighthouse_building.png" : "/assets/ui/icon_trophy.png"} alt="" draggable={false} onError={(e) => { (e.currentTarget as HTMLImageElement).src = "/assets/ui/icon_trophy.png"; }} /></span>
                  <span className="a2-goal__words">
                    <small>Collection complete</small>
                    <b>Every piece and every front is yours</b>
                    <em>{fund ? `The kit maker has nothing left to sell you. The ${fund.name.replace(/^The\s+/i, "").toLowerCase()} fund still needs ${fmt(fund.remaining)} coppers, and every giver's name goes on the wall for the whole class to read.`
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
              {((goal && (goal.kind === "piece" || goal.kind === "front")) || dream) && (
                <div className="a2-goals" aria-label="What you are saving for">
                  <div className="a2-goals__head">
                    <span className="a2-shoplabel">Saving for</span>
                    <span className="a2-small">Your purse <b className="a2-num">{fmt(coins)}</b>{rent ? <>. Rent tonight <b className="a2-num">{fmt(rent)}</b></> : null}</span>
                  </div>
                  <div className="a2-goals__pair">
                    {goal && (goal.kind === "piece" || goal.kind === "front") && (
                      <button type="button" className={cx("a2-goal a2-goal--pair", goal.reach && "is-reach")}
                              onClick={() => {
                                if (goal.kind === "piece") { const p = pieces.find((x) => x.id === goal.id); if (p && pick !== p.id) tryOn(p); }
                                else { const f = kit.fronts.find((x) => x.id === goal.id); if (f && tryFront !== f.id) tryTier(f); }
                              }}>
                        <span className="a2-goal__art"><img src={goal.art} alt="" draggable={false} /></span>
                        <span className="a2-goal__words">
                          <small>{goal.reach ? "Within reach now" : "Next"}</small>
                          <b>{goal.name}</b>
                          <em>{goal.line}</em>
                        </span>
                        <span className="a2-goal__foot">
                          <b className="a2-num"><Coin size={16} />{fmt(goal.price)}</b>
                          <small>{goal.reach ? "Try it on" : lastRush > 0 && Math.ceil(goal.togo / lastRush) <= 30 ? `${fmt(goal.togo)} to go: about ${Math.ceil(goal.togo / lastRush)} ${Math.ceil(goal.togo / lastRush) === 1 ? "rush" : "rushes"}` : `${fmt(goal.togo)} to go`}</small>
                          <span className="a2-goal__meter" aria-hidden><i style={{ width: `${Math.round(goal.progress * 100)}%` }} /></span>
                        </span>
                      </button>
                    )}
                    {dream && (
                      <button type="button" className="a2-goal a2-goal--pair a2-goal--dream" onClick={() => pickRung(dream)}>
                        <span className="a2-goal__art"><img src={dream.art} alt="" draggable={false} /></span>
                        <span className="a2-goal__words">
                          <small>{dream.kind === "front" ? "The big one" : "After that"}</small>
                          <b>{dream.name}</b>
                          <em>{dream.line}</em>
                        </span>
                        <span className="a2-goal__foot">
                          <b className="a2-num"><Coin size={16} />{fmt(dream.price)}</b>
                          <small>{dream.locked ? dream.locked : lastRush > 0 && Math.ceil(dream.togo / lastRush) <= 60 ? `about ${Math.ceil(dream.togo / lastRush)} rushes away` : `${fmt(dream.togo)} to go`}</small>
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

              {rungs.length > 0 && (() => {
                // phones open on the purse: the last two rungs within it and the next three past it
                const lo = desktop || unfold.up ? 0 : Math.max(0, below - 2), hi = desktop || unfold.down ? rungs.length : Math.min(rungs.length, Math.max(below, 0) + 3);
                const cappedId = (r: Rung) => {
                  if (r.kind !== "piece" || !kit.perk_caps || !kit.perk_now) return false;
                  const p = pieces.find((x) => x.id === r.id), k = p?.perk?.kind;
                  if (!p || !k || kit.perk_caps[k] == null) return false;
                  // a piece that takes the place of one already out gives its perk back first
                  const swapsOut = out.find((e) => e.slot === p.slot && e.perk?.kind === k)?.perk?.value ?? 0;
                  return (kit.perk_now[k] ?? 0) - swapsOut >= kit.perk_caps[k];
                };
                return (
                  <>
                    <div className="a2-dress__sect">
                      <h2 className="a2-h">The kit maker's ladder</h2>
                      <span className="a2-small">{below > 0 ? `${below} within your purse, ${rungs.length - below} to save for` : `${rungs.length} to save for. Tap one to try it on.`}</span>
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
                            <RungRow r={r} rushes={lastRush} capped={cappedId(r)} on={r.kind === "piece" ? pick === r.id : tryFront === r.id} onPick={() => pickRung(r)} />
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
                  </>
                );
              })()}

              {groups.map((g) => (
                <React.Fragment key={g.key}>
                  <div className="a2-dress__sect">
                    <h2 className="a2-h">{g.title}</h2>
                    {g.note && <span className="a2-small">{g.note}</span>}
                  </div>
                  <div className="a2-kit">
                    {g.list.map((p) => <PieceCard key={p.id} p={p} on={pick === p.id} onPick={() => tryOn(p)} />)}
                  </div>
                </React.Fragment>
              ))}

              {earned.length > 0 && (
                <>
                  <div className="a2-dress__sect">
                    <h2 className="a2-h">Earned, never sold</h2>
                    <span className="a2-small">No purse buys these.</span>
                  </div>
                  <div className="a2-kit a2-kit--earned">
                    {earned.map((p) => {
                      const feat = honourForPiece(p.id);
                      return p.owned ? <PieceCard key={p.id} p={p} on={pick === p.id} onPick={() => tryOn(p)} /> : (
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
                  <div className="a2-dress__sect">
                    <h2 className="a2-h">The building</h2>
                    <span className="a2-small">A finer front has more spots to dress, and a dearer rent.</span>
                  </div>
                  <div className="a2-fronts">
                    {kit.fronts.map((f) => {
                      const mine = f.id === kit.front;
                      return (
                        <button type="button" key={f.id} className={cx("a2-fronts__card", mine && "is-mine", tryFront === f.id && "is-on", !f.owned && f.locked && "is-locked")}
                                onClick={() => tryTier(f)}>
                          <img src={frontArt(f.id)} alt="" draggable={false} />
                          <b>{(f.name ?? FRONT_NAME[f.id]).replace(/^The /, "")}</b>
                          <small>
                            {mine ? "In use" : f.owned ? "Yours" : f.locked ? <><Icon.lock /> {f.locked}</> : <><Coin size={14} /> {fmt(f.price)}</>}
                          </small>
                          {f.rent != null && <em className="a2-fronts__rent">rent {fmt(f.rent)} a night</em>}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {(sel || tier) && (
          <div className="a2-dress__dock">
            {sel && (
              <>
                <div className="a2-grow">
                  <b>{sel.name}</b>
                  <span className="a2-small">
                    {sel.blurb ? `${sel.blurb} ` : ""}<strong>{perkLine(sel.perk, sel.perk_text)}.</strong>
                    {swaps ? ` Takes the place of ${swaps.name.toLowerCase()}.` : ""}{sel.locked && !sel.owned ? ` ${sel.locked.replace(/\.$/, "")}.` : ""}
                    {sel.earned_by && !sel.owned ? " It cannot be bought." : ""}
                    {full && !sel.locked ? " Every spot is dressed, so something comes down for it." : ""}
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
            {!sel && tier && (
              <>
                <div className="a2-grow">
                  <b>{tier.name ?? FRONT_NAME[tier.id]}</b>
                  <span className="a2-small">
                    {tier.owned ? "Already yours. Move back in whenever you like." : `${frontDelta(tier, kit?.fronts.find((x) => x.id === liveFront)) ?? (tier.perk_text ? `${tier.perk_text.charAt(0).toUpperCase()}${tier.perk_text.slice(1)}.` : "")} Everything you have hung moves across with you.`}
                    {tier.rent != null && rent != null && tier.rent !== rent && !tier.current ? <strong> Rent goes from {fmt(rent)} to {fmt(tier.rent)} a night.</strong> : null}
                    {tier.locked && !tier.owned ? ` ${tier.locked}.` : ""}
                  </span>
                </div>
                {tier.owned ? <Btn variant="gold" busy={busy} onClick={() => takeFront(tier)} sound={false}>Move in</Btn>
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
                      <small>You would lose: {perkLine(p.perk, p.perk_text).toLowerCase()}</small>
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
