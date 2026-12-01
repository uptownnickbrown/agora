/* Dress the shop: the kit as a wardrobe. Tap a piece to try it on the
   shopfront, then buy it, put it out or take it down. Every piece is seen on
   the front and carries one small perk, said in plain words. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Btn, Coin, cx, Icon, IconBtn, Loading } from "../../../ui";
import { game, useGame } from "../../store";
import { errorLine, shopApi } from "./api";
import { frontArt, pieceArt, spotOf } from "./kit";
import { Shopfront, Street } from "./Shopfront";
import type { Front, FrontTier, Kit, Piece } from "./types";
import { fmt, FRONT_NAME, perkChips, perkLine } from "./words";

function PieceCard({ p, on, onPick }: { p: Piece; on: boolean; onPick: () => void }) {
  const state = p.equipped ? "out" : p.owned ? "owned" : p.locked ? "locked" : p.affordable ? "buy" : "dear";
  return (
    <button type="button" className={cx("a2-kit__card", `a2-kit__card--${state}`, on && "is-on")} onClick={onPick} aria-pressed={on}>
      <span className="a2-kit__art"><img src={pieceArt(p.id, p.asset)} alt="" draggable={false} /></span>
      <b>{p.name}</b>
      <small>{perkLine(p.perk, p.perk_text)}</small>
      <span className="a2-kit__state">
        {state === "out" && <><Icon.check /> Out front</>}
        {state === "owned" && "Yours"}
        {state === "locked" && <><Icon.lock /> {p.locked}</>}
        {(state === "buy" || state === "dear") && <><Coin size={14} /> {fmt(p.price ?? 0)}</>}
      </span>
    </button>
  );
}

export function Dress({ front, onBack, onChanged }: { front: Front; onBack: () => void; onChanged: () => void }) {
  const [kit, setKit] = useState<Kit | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [tryFront, setTryFront] = useState<FrontTier["id"] | null>(null);
  const [busy, setBusy] = useState(false);
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  const stage = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try { setKit(await shopApi().kit()); } catch (e) { game().notify({ message: errorLine(e, "The kit chest is stuck. Try again."), tone: "error" }); }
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
  const shownFront = tryFront ?? kit?.front ?? front.front;
  const tier = kit?.fronts.find((f) => f.id === tryFront) ?? null;

  const after = async (id?: string) => {
    await load();
    onChanged();
    void game().refresh();
    if (id) { setFresh(id); setTimeout(() => setFresh((f) => (f === id ? null : f)), 900); }
  };

  const run = async (fn: () => Promise<void>, done: () => void) => {
    setBusy(true);
    try { await fn(); done(); }
    catch (e) { sfx.play("deny"); game().notify({ message: errorLine(e), tone: "error", sound: false }); }
    finally { setBusy(false); }
  };

  const treat = (text: string) => {
    sfx.play("open"); setTimeout(() => sfx.play("success"), 160);
    haptic("success");
    fx.burst({ at: stage.current, kind: "confetti", n: 22, dist: 120 });
    fx.floatText({ at: stage.current, text, tone: "star" });
  };

  const buy = (p: Piece) => run(async () => {
    const got = await shopApi().kitBuy(p.id);
    fx.floatText({ at: "purse", text: `-${fmt(p.price ?? 0)}`, tone: "loss", dy: 34 });
    if (!got.auto_equipped) { try { await shopApi().kitEquip(p.id, true); } catch { game().notify("Bought. Take something down to put it out."); } }
  }, () => { treat(`${p.name} is yours`); after(p.id); });

  const equip = (p: Piece, on: boolean) => run(() => shopApi().kitEquip(p.id, on), () => {
    sfx.play(on ? "plop" : "whoosh"); haptic("tap");
    after(on ? p.id : undefined);
  });

  const takeFront = (f: FrontTier) => run(async () => {
    await shopApi().setFront(f.id);
    if (!f.owned && f.price) fx.floatText({ at: "purse", text: `-${fmt(f.price)}`, tone: "loss", dy: 34 });
  }, () => {
    if (!f.owned) { sfx.play("fanfare"); fx.confetti(); haptic("success"); fx.floatText({ at: stage.current, text: "A new front!", tone: "star" }); }
    else sfx.play("stamp");
    setTryFront(null); after();
  });

  return (
    <div className="a2-dress">
      <div className="a2-dress__stage" ref={stage}>
        <Street tall>
          <Shopfront front={shownFront} pieces={wearing} name={front.owner.shop_name} fresh={fresh ?? (sel && !sel.equipped ? sel.id : null)}
                     ghost={sel && !sel.owned ? sel.id : null} goods={front.shelves.filter((s) => s.qty > 0).map((s) => s.good_id)} />
        </Street>
        <div className="a2-shop__bar">
          <IconBtn label="Back to your shop" icon={<Icon.back />} onClick={onBack} />
          <span className="a2-spacer" />
          <span className="a2-dress__slots"><b>{slots.used}</b> of <b>{slots.open}</b> spots dressed</span>
        </div>
      </div>

      <div className="a2-dress__deck a2-parchment">
        <div className="a2-dress__inner">
          <div className="a2-dress__perks">
            {perkChips(perks).map((c) => (
              <span key={c.key} className={cx("a2-perk", c.plus && "is-up")}>
                <b className="a2-num" key={c.value}>{c.value}</b>
                <small>{c.label}</small>
              </span>
            ))}
          </div>

          {!kit ? <Loading label="Opening the kit chest" /> : (
            <>
              <div className="a2-dress__sect">
                <h2 className="a2-h">The kit</h2>
                <span className="a2-small">Tap to try it on. One piece per spot.</span>
              </div>
              <div className="a2-kit">
                {pieces.map((p) => (
                  <PieceCard key={p.id} p={p} on={pick === p.id}
                             onPick={() => { setTryFront(null); setPick(pick === p.id ? null : p.id); sfx.play(pick === p.id ? "tap" : "pop"); haptic("tap"); }} />
                ))}
              </div>

              {kit.fronts.length > 0 && (
                <>
                  <div className="a2-dress__sect">
                    <h2 className="a2-h">The building</h2>
                    <span className="a2-small">A finer front is seen from further down the Row.</span>
                  </div>
                  <div className="a2-fronts">
                    {kit.fronts.map((f) => {
                      const mine = f.id === kit.front;
                      return (
                        <button type="button" key={f.id} className={cx("a2-fronts__card", mine && "is-mine", tryFront === f.id && "is-on", !f.owned && f.locked && "is-locked")}
                                onClick={() => { setPick(null); setTryFront(tryFront === f.id || mine ? null : f.id); sfx.play("pop"); }}>
                          <img src={frontArt(f.id)} alt="" draggable={false} />
                          <b>{f.name ?? FRONT_NAME[f.id]}</b>
                          <small>
                            {mine ? "Yours, in use" : f.owned ? "Yours" : f.locked ? <><Icon.lock /> {f.locked}</> : <><Coin size={13} /> {fmt(f.price)}</>}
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
                    {sel.blurb ? `${sel.blurb} ${perkLine(sel.perk, sel.perk_text)}.` : perkLine(sel.perk, sel.perk_text)}
                    {swaps ? ` Takes the place of ${swaps.name.toLowerCase()}.` : ""}
                  </span>
                </div>
                {sel.equipped ? <Btn variant="paper" busy={busy} onClick={() => equip(sel, false)}>Take it down</Btn>
                  : sel.owned ? <Btn variant="gold" busy={busy} disabled={full} onClick={() => equip(sel, true)} sound={false}>{full ? "No spot free" : "Put it out"}</Btn>
                    : sel.locked ? <Btn variant="paper" disabled icon={<Icon.lock />}>{sel.locked}</Btn>
                      : (sel.price ?? 0) > coins ? <Btn variant="paper" disabled>{fmt((sel.price ?? 0) - coins)} short</Btn>
                        : <Btn variant="gold" shine busy={busy} onClick={() => buy(sel)} sound={false} icon={<Coin size={20} />}>Buy for {fmt(sel.price ?? 0)}</Btn>}
              </>
            )}
            {!sel && tier && (
              <>
                <div className="a2-grow">
                  <b>{tier.name ?? FRONT_NAME[tier.id]}</b>
                  <span className="a2-small">{tier.owned ? "Already yours. Move back in whenever you like." : `${tier.perk_text ? `${tier.perk_text} ` : ""}Everything you have hung moves across with you.`}</span>
                </div>
                {tier.owned ? <Btn variant="gold" busy={busy} onClick={() => takeFront(tier)} sound={false}>Move in</Btn>
                  : tier.locked ? <Btn variant="paper" disabled icon={<Icon.lock />}>{tier.locked}</Btn>
                    : tier.price > coins ? <Btn variant="paper" disabled>{fmt(tier.price - coins)} short</Btn>
                      : <Btn variant="gold" shine busy={busy} onClick={() => takeFront(tier)} sound={false} icon={<Coin size={20} />}>Buy for {fmt(tier.price)}</Btn>}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
