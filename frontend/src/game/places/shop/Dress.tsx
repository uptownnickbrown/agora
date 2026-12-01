/* Dress the shop: the kit as a wardrobe. Tap a piece and it drops onto the
   shopfront with a snap; the hooks along the top fill as pieces go out; the
   numbers a piece would move light up before you pay; there is always one
   next thing to save for. A finer front wipes across the old one. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Btn, Coin, cx, Icon, IconBtn, Loading, Sheet } from "../../../ui";
import { rankOf } from "../../model";
import { game, useGame } from "../../store";
import { errorLine, shopApi } from "./api";
import { collection, nextGoal } from "./goal";
import { frontArt, pieceArt } from "./kit";
import { Plot, Shopfront, Street } from "./Shopfront";
import type { Front, FrontId, FrontTier, Kit, Perks, Piece } from "./types";
import { fmt, FRONT_NAME, PERK_KEY, perkChips, perkLine, WALK_IN_CAP } from "./words";

type CardState = "out" | "owned" | "locked" | "buy" | "dear";
const stateOf = (p: Piece): CardState => (p.equipped ? "out" : p.owned ? "owned" : p.locked ? "locked" : p.affordable ? "buy" : "dear");

function PieceCard({ p, on, onPick }: { p: Piece; on: boolean; onPick: () => void }) {
  const state = stateOf(p);
  return (
    <button type="button" className={cx("a2-kit__card", `a2-kit__card--${state}`, on && "is-on")} onClick={onPick} aria-pressed={on}>
      <span className="a2-kit__art"><img src={pieceArt(p.id, p.asset)} alt="" draggable={false} /></span>
      <span className="a2-kit__words">
        <b>{p.name}</b>
        <small>{perkLine(p.perk, p.perk_text)}</small>
        <span className="a2-kit__state">
          {state === "out" && <><Icon.check /> Out front</>}
          {state === "owned" && "In the chest"}
          {state === "locked" && <><Icon.lock /> {p.locked}</>}
          {(state === "buy" || state === "dear") && <><Coin size={15} /> {fmt(p.price ?? 0)}</>}
        </span>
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
    const was = liveFront;
    return run(async () => {
      await shopApi().setFront(f.id);
      if (!f.owned && f.price) fx.floatText({ at: "purse", text: `-${fmt(f.price)}`, tone: "loss", dy: 34 });
    }, () => {
      if (f.id !== was) setWipe({ from: was, key: Date.now() });
      if (!f.owned) {
        sfx.play("fanfare"); haptic("success");
        window.setTimeout(() => { fx.confetti(); fx.floatText({ at: stage.current, text: `${f.name ?? FRONT_NAME[f.id]} is yours`, tone: "star" }); sfx.play("star"); }, 900);
      } else sfx.play("stamp");
      setTryFront(null); after();
    });
  };

  const groups: { key: string; title: string; note?: string; list: Piece[] }[] = [
    { key: "chest", title: "In the chest", note: "Yours. Tap to put out.", list: pieces.filter((p) => stateOf(p) === "owned") },
    { key: "shop", title: "At the kit maker's", note: "Tap to try it on.", list: pieces.filter((p) => ["buy", "dear"].includes(stateOf(p))).sort((a, b) => (a.price ?? 0) - (b.price ?? 0)) },
    { key: "out", title: "Out front", list: out },
    { key: "locked", title: "Still to earn", list: pieces.filter((p) => stateOf(p) === "locked") },
  ].filter((g) => g.list.length > 0);

  const rings = Math.min(10, Math.max(slots.open, out.length));
  const locked = Math.max(0, Math.min(2, 10 - rings));

  return (
    <div className="a2-dress">
      <div className="a2-dress__stage" ref={stage}>
        <Street tall>
          <Plot>
            <Shopfront front={shownFront} pieces={wearing} name={front.owner.shop_name} fresh={fresh ?? trying?.id ?? null}
                       ghost={sel && !sel.owned ? sel.id : null} goods={front.shelves.filter((s) => s.qty > 0).map((s) => s.good_id)}
                       wipeFrom={wipe?.from ?? null} wipeKey={wipe?.key} />
          </Plot>
        </Street>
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

      <div className="a2-dress__deck a2-parchment">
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
                <button type="button" className="a2-goal a2-goal--done" onClick={() => game().go("workshop")}>
                  <span className="a2-goal__art"><img src="/assets/ui/icon_trophy.png" alt="" draggable={false} /></span>
                  <span className="a2-goal__words">
                    <small>Collection complete</small>
                    <b>Every piece and every front is yours</b>
                    <em>The kit maker has nothing left to sell you. Coppers still buy hands and bigger works at the Workshop.</em>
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
              {goal && (goal.kind === "piece" || goal.kind === "front") && (
                <button type="button" className={cx("a2-goal", goal.reach && "is-reach")}
                        onClick={() => {
                          if (goal.kind === "piece") { const p = pieces.find((x) => x.id === goal.id); if (p && pick !== p.id) tryOn(p); }
                          else { const f = kit.fronts.find((x) => x.id === goal.id); if (f && tryFront !== f.id) tryTier(f); }
                        }}>
                  <span className="a2-goal__art"><img src={goal.art} alt="" draggable={false} /></span>
                  <span className="a2-goal__words">
                    <small>{goal.reach ? "Within reach right now" : "Next to save for"}</small>
                    <b>{goal.name}</b>
                    <em>{goal.line}</em>
                    <span className="a2-goal__meter" aria-hidden><i style={{ width: `${Math.round(goal.progress * 100)}%` }} /></span>
                  </span>
                  <span className="a2-goal__price">
                    <b className="a2-num"><Coin size={18} />{fmt(goal.price)}</b>
                    <small>{goal.reach ? "Try it on" : `${fmt(goal.togo)} to go`}</small>
                  </span>
                </button>
              )}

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

              {kit.fronts.length > 0 && (
                <>
                  <div className="a2-dress__sect">
                    <h2 className="a2-h">The building</h2>
                    <span className="a2-small">A finer front has more spots to dress.</span>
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
                    {swaps ? ` Takes the place of ${swaps.name.toLowerCase()}.` : ""}{sel.locked && !sel.owned ? ` ${sel.locked}.` : ""}
                    {full && !sel.locked ? " Every spot is dressed, so something comes down for it." : ""}
                    {wasted > 0 ? (wasted >= walkAdd ? ` Your shop is already a full house at ${WALK_IN_CAP} walk-ins, so this brings nobody new.` : ` The street tops out at ${WALK_IN_CAP} walk-ins, so only ${walkAdd - wasted} of these can come.`) : ""}
                  </span>
                </div>
                {sel.equipped ? <Btn variant="paper" busy={busy} onClick={() => equip(sel, false)}>Take it down</Btn>
                  : sel.owned ? (full
                    ? <Btn variant="gold" shine busy={busy} onClick={() => { sfx.play("open"); setSwap({ id: sel.id, drop: null }); }} sound={false}>Swap it in</Btn>
                    : <Btn variant="gold" shine busy={busy} onClick={() => equip(sel, true)} sound={false}>Put it out</Btn>)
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
                  <span className="a2-small">{tier.owned ? "Already yours. Move back in whenever you like." : `${tier.perk_text ? `${tier.perk_text} ` : ""}Everything you have hung moves across with you.`}</span>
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
