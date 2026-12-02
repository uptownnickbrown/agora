/* The Ring between carts: the day's bells, what a bell could bring, and the
   one button that rings it. The simplest path is one tap: the server's first
   suggestion is already picked. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Btn, Coin, GoodIcon, Paper, Seg, cx } from "../../../ui";
import { fx, haptic, sfx } from "../../../juice";
import { game, useGame } from "../../store";
import { say } from "../guild/source";
import { liveBoard, type LiveQuote } from "../guild/data";
import { ringBell } from "./data";
import { BellRow } from "./parts";
import type { Cart, CartKind, Offer, RingFront } from "./types";
import { WHY, lower, useOf } from "./words";
import { PrizeCard } from "./Prize";
import type { PrizeRun } from "./types";

const pickKey = (wid: string | null) => `a2_rg_pick_${wid ?? "w"}`;
const NUM = ["no", "one", "two", "three", "four", "five", "six"];
const ORD = ["", "first", "second", "third", "fourth", "fifth", "sixth"];

export function Lobby({ front, onCart, onReload, onPick, onLeavePrice, onPrize }: {
  /** the weekly prize cart has been called (or is still on the clock) */
  onPrize?: (run: PrizeRun) => void;
  front: RingFront;
  onCart: (c: Cart) => void;
  onReload: () => void;
  /** tells the page which good is picked (the leave-my-price card follows it) */
  onPick?: (kind: CartKind, good: string | null) => void;
  /** the way to play from class: go and leave a standing price in the Market lane */
  onLeavePrice?: (good: string, kind: CartKind) => void;
}) {
  const wid = useGame((s) => s.wid);
  const remembered = useMemo(() => { try { return JSON.parse(localStorage.getItem(pickKey(wid)) || "null") as { kind?: CartKind } | null; } catch { return null; } }, [wid]);
  const has = (k: CartKind) => front.offers[k].some((o) => !front.barred[k].includes(o.good));
  const [kind, setKind] = useState<CartKind>(() => (remembered?.kind === "sell" && has("sell") ? "sell" : has("buy") || !has("sell") ? "buy" : "sell"));
  const [goods, setGoods] = useState<Record<CartKind, string | null>>({ buy: null, sell: null });
  const [busy, setBusy] = useState(false);
  const [swing, setSwing] = useState(0);
  const bell = useRef<HTMLSpanElement>(null);
  // The two live Market numbers (numbers round): a cart you buy from is weighed against what stalls sell at, a caller
  // you sell to against what the Market pays. The Ring's own "usual" price is never printed.
  const [board, setBoard] = useState<Record<string, LiveQuote>>({});
  useEffect(() => { let on = true; liveBoard().then((b) => { if (on) setBoard(b); }); return () => { on = false; }; }, [front.day, front.bells.used]);
  const liveOf = (k: CartKind, g: string): number | null => (k === "buy" ? board[g]?.asks : board[g]?.pays) ?? null;

  const offers = front.offers[kind];
  const barred = front.barred[kind];
  const open = offers.filter((o) => !barred.includes(o.good));
  // The first pick is something you have a use for: a good your shop works with, or one already in your pack.
  const likely = kind === "buy" ? open.find((o) => o.why === "need") ?? open.find((o) => o.held > 0) ?? open[0] : [...open].sort((a, b) => b.held * b.going - a.held * a.going)[0];
  const good = goods[kind] && open.some((o) => o.good === goods[kind]) ? goods[kind] : likely?.good ?? null;
  const offer: Offer | null = open.find((o) => o.good === good) ?? null;
  const left = front.bells.left;
  const n = Math.max(front.bells.perDay, 1);

  useEffect(() => { onPick?.(kind, good); }, [kind, good]);   // eslint-disable-line react-hooks/exhaustive-deps

  function choose(k: CartKind) {
    setKind(k);
    try { localStorage.setItem(pickKey(wid), JSON.stringify({ kind: k })); } catch { /* private window */ }
  }

  async function ring() {
    if (busy || !left || !good) return;
    setBusy(true); setSwing((v) => v + 1);
    sfx.play("bell"); haptic("heavy"); fx.ring({ at: bell.current });
    try {
      onCart(await ringBell(kind, good));
    } catch (e) {
      sfx.play("deny"); game().notify(say(e), true);
      onReload();
      setBusy(false);
    }
  }

  const more = front.bells.more;
  const bellsLine = !front.open ? "The Ring is quiet today. Nobody is trading."
    : left === 0 ? `All ${NUM[n] ?? n} carts called. More roll in at dawn.`
    : left === n ? `${cap(NUM[n] ?? String(n))} carts a day. Call one and it rolls into the Ring.`
    : `${cap(NUM[left] ?? String(left))} ${left === 1 ? "cart" : "carts"} left to call today.`;

  return (
    <div className="a2-rl">
      {front.prize && onPrize && <PrizeCard prize={front.prize} onRun={onPrize} />}
      <Paper tone="solid" className="a2-rl__bells">
        <span ref={bell} key={swing} className={cx("a2-rl__bellrow", swing > 0 && busy && "is-ringing")}><BellRow bells={front.bells} /></span>
        <div className="a2-grow">
          <b>{bellsLine}</b>
          {more && <small>{`A ${ORD[more.bells] ?? "further"} cart a day comes with the rank of ${more.rank}.`}</small>}
        </div>
      </Paper>

      {front.open && left > 0 && (
        <Paper tone="solid" className="a2-rl__pick">
          <Seg<CartKind> value={kind} onChange={choose} className="a2-rl__seg" options={[
            { id: "buy", label: "Buy from a cart" },
            { id: "sell", label: "Sell to a caller" },
          ]} />
          {offers.length > 0 ? (
            <div className={cx("a2-rl__goods", offers.length > 4 && "is-many")} role="radiogroup" aria-label={kind === "buy" ? "What should the cart carry?" : "What will you sell?"}>
              {offers.map((o) => {
                const no = barred.includes(o.good);
                return (
                  <button key={o.good} type="button" role="radio" aria-checked={o.good === good} disabled={no}
                          className={cx("a2-rl-good", o.good === good && "is-on", no && "is-no")}
                          onClick={() => { sfx.play("tap"); haptic("tap"); setGoods((g) => ({ ...g, [kind]: o.good })); }}>
                    <GoodIcon good={o.good} size={34} />
                    <span className="a2-rl-good__txt">
                      <b><span>{o.name}</span>{liveOf(kind, o.good) != null && <span className="a2-rl-good__px" title={kind === "buy" ? "What stalls sell at" : "What the Market pays"}><Coin size={15} />{liveOf(kind, o.good)!.toLocaleString()}</span>}</b>
                      <small>{no ? (kind === "buy" ? "sold at the Ring today" : "bought at the Ring today") : kind === "sell" ? `you hold ${o.held}` : WHY[o.why] ?? (o.held ? `you hold ${o.held}` : "for trading")}</small>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="a2-rl__none">{barred.length ? barredLine(kind, barred.map((g) => [...front.offers.buy, ...front.offers.sell].find((o) => o.good === g)?.name ?? cap(g)))
              : kind === "sell" ? "A caller buys what is in your pack, and your pack has nothing they want yet. Make or gather something first." : "No cart is heading this way right now. Try again a little later."}</p>
          )}
          {offer && (
            <p className="a2-rl__pitch">
              {kind === "buy"
                ? <>A caravanner rolls in with a cartload of {lower(offer.name)}, sized to a shop like yours. The price starts high and drops, and rivals are waiting on their own prices.{liveOf("buy", offer.good) != null ? <> Stalls sell {lower(offer.name)} at <b>{liveOf("buy", offer.good)!.toLocaleString()}</b> right now.</> : null}{useOf(offer.good) ? <span className="a2-rl__use"> {useOf(offer.good)}</span> : null}</>
                : <>A caller comes wanting {lower(offer.name)}{offer.held ? <> (you hold <b>{offer.held}</b>)</> : null}. The offer starts low and climbs until the order is filled. One tap can sell the lot.{liveOf("sell", offer.good) != null ? <> The Market pays <b>{liveOf("sell", offer.good)!.toLocaleString()}</b> for it right now.</> : null}</>}
            </p>
          )}
          <Btn variant="gold" size="lg" block shine={!busy} busy={busy} disabled={!good} onClick={ring} sound={false} data-act="ring"
               icon={<img src="/assets/ui/bell.png" alt="" width={30} height={30} />}>
            Call a cart
          </Btn>
          <p className="a2-rl__fine">One cart, about twenty seconds on the clock. Wait too long and a rival empties it.</p>
          {offer && onLeavePrice && (
            <button type="button" className="a2-rl__leave" onClick={() => { sfx.play("tap"); onLeavePrice(offer.good, kind); }} data-act="leave-inline">
              <img src="/assets/ui/tag.png" alt="" width={18} height={22} />
              {kind === "buy" ? `Or leave a price for ${lower(offer.name)} in the Market` : `Or leave your ${lower(offer.name)} on a Market stall`}
            </button>
          )}
        </Paper>
      )}
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Goods the Ring will not take this way today: one direction per good per day. */
function barredLine(kind: CartKind, names: string[]): string {
  const list = names.length === 1 ? lower(names[0]) : `${names.slice(0, -1).map(lower).join(", ")} and ${lower(names[names.length - 1])}`;
  return kind === "sell"
    ? `You have already bought ${list} at the Ring today, and a good only goes one way through the Ring each day. Callers will ask for ${names.length === 1 ? "it" : "them"} again tomorrow.`
    : `You have already sold ${list} at the Ring today, and a good only goes one way through the Ring each day. Carts bring ${names.length === 1 ? "it" : "them"} again tomorrow.`;
}
