/* Dress the shop: the kit as a wardrobe. Tap a piece and it drops onto the
   shopfront with a snap; the hooks along the top fill as pieces go out; the
   numbers a piece would move light up before you pay; there is always one
   next thing to save for. A finer front wipes across the old one. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Btn, Coin, cx, Icon, IconBtn, Loading } from "../../../ui";
import { game, useGame } from "../../store";
import { errorLine, shopApi } from "./api";
import { frontArt, pieceArt, spotOf } from "./kit";
import { Plot, Shopfront, Street } from "./Shopfront";
import type { Front, FrontId, FrontTier, Kit, Perks, Piece } from "./types";
import { fmt, FRONT_NAME, PERK_KEY, perkChips, perkLine } from "./words";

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
  const coins = useGame((s) => s.state?.player.coins ?? 0);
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
  const swaps = sel && !sel.equipped ? out.find((p) => spotOf(p.id, p.asset) === spotOf(sel.id, sel.asset)) : null;
  const full = !!sel && !sel.equipped && !swaps && slots.used >= slots.open;
  const liveFront = kit?.front ?? front.front;
  const shownFront = tryFront ?? liveFront;
  const tier = kit?.fronts.find((f) => f.id === tryFront) ?? null;
  const trying = sel && !sel.equipped ? sel : null;
  const chips = perkChips(trying ? previewPerks(perks, trying, swaps) : perks, trying ? perks : null, true);

  /* the one next thing: the cheapest piece or front still out of reach, else the finest within reach */
  const goal = useMemo(() => {
    if (!kit) return null;
    type G = { kind: "piece" | "front"; id: string; name: string; art: string; price: number; line: string };
    const all: G[] = [
      ...kit.pieces.filter((p) => !p.owned && !p.locked && (p.price ?? 0) > 0)
        .map((p): G => ({ kind: "piece", id: p.id, name: p.name, art: pieceArt(p.id, p.asset), price: p.price ?? 0, line: perkLine(p.perk, p.perk_text) })),
      ...kit.fronts.filter((f) => !f.owned && !f.locked && f.price > 0)
        .map((f): G => ({ kind: "front", id: f.id, name: f.name ?? FRONT_NAME[f.id], art: frontArt(f.id), price: f.price, line: f.perk_text || "One more spot to dress" })),
    ];
    const far = all.filter((g) => g.price > coins).sort((a, b) => a.price - b.price)[0];
    const near = all.filter((g) => g.price <= coins).sort((a, b) => b.price - a.price)[0];
    return far ? { ...far, reach: false } : near ? { ...near, reach: true } : null;
  }, [kit, coins]);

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

  const buy = (p: Piece) => {
    let hung = true;
    return run(async () => {
      const got = await shopApi().kitBuy(p.id);
      fx.floatText({ at: "purse", text: `-${fmt(p.price ?? 0)}`, tone: "loss", dy: 34 });
      if (!got.auto_equipped) { try { await shopApi().kitEquip(p.id, true); } catch { hung = false; } }
    }, () => {
      if (hung) fanfare(p, true);
      else { sfx.play("success"); game().notify("Bought, and safe in the chest. Take something down to put it out."); }
      setPick(null);
      after(hung ? p.id : undefined, hung);
    });
  };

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
              {goal && (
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
                    <span className="a2-goal__meter" aria-hidden><i style={{ width: `${Math.min(100, Math.round((coins / Math.max(1, goal.price)) * 100))}%` }} /></span>
                  </span>
                  <span className="a2-goal__price">
                    <b className="a2-num"><Coin size={18} />{fmt(goal.price)}</b>
                    <small>{goal.reach ? "Try it on" : `${fmt(goal.price - coins)} to go`}</small>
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
                  </span>
                </div>
                {sel.equipped ? <Btn variant="paper" busy={busy} onClick={() => equip(sel, false)}>Take it down</Btn>
                  : sel.owned ? <Btn variant="gold" shine={!full} busy={busy} disabled={full} onClick={() => equip(sel, true)} sound={false}>{full ? "No spot free" : "Put it out"}</Btn>
                    : sel.locked ? <Btn variant="paper" disabled icon={<Icon.lock />}>Locked</Btn>
                      : (sel.price ?? 0) > coins ? <Btn variant="paper" disabled>{fmt((sel.price ?? 0) - coins)} short</Btn>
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
    </div>
  );
}
