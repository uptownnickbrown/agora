/* The Ring between carts: the day's bells, what a bell could bring, and the
   one button that rings it. The simplest path is one tap: the server's first
   suggestion is already picked. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Btn, Coin, GoodIcon, Paper, Seg, cx } from "../../../ui";
import { fx, haptic, sfx } from "../../../juice";
import { game, useGame } from "../../store";
import { say } from "../guild/source";
import { ringBell } from "./data";
import { BellRow } from "./parts";
import type { Cart, CartKind, Offer, RingFront } from "./types";
import { WHY, lower } from "./words";

const pickKey = (wid: string | null) => `a2_rg_pick_${wid ?? "w"}`;
const NUM = ["no", "one", "two", "three", "four", "five", "six"];
const ORD = ["", "first", "second", "third", "fourth", "fifth", "sixth"];

export function Lobby({ front, onCart, onReload, onPick, onLeavePrice }: {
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

  const offers = front.offers[kind];
  const barred = front.barred[kind];
  const open = offers.filter((o) => !barred.includes(o.good));
  const good = goods[kind] && open.some((o) => o.good === goods[kind]) ? goods[kind] : open[0]?.good ?? null;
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
    : left === 0 ? `All ${NUM[n] ?? n} bells rung. They are polished and back at dawn.`
    : left === n ? `${cap(NUM[n] ?? String(n))} bells a day. Each one calls a cart into the Ring.`
    : `${cap(NUM[left] ?? String(left))} ${left === 1 ? "bell" : "bells"} left today.`;

  return (
    <div className="a2-rl">
      <Paper tone="solid" className="a2-rl__bells">
        <span ref={bell} key={swing} className={cx("a2-rl__bellrow", swing > 0 && busy && "is-ringing")}><BellRow bells={front.bells} /></span>
        <div className="a2-grow">
          <b>{bellsLine}</b>
          {more && <small>{`A ${ORD[more.bells] ?? "further"} bell comes with the rank of ${more.rank}.`}</small>}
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
                      <b><span>{o.name}</span><span className="a2-rl-good__px"><Coin size={15} />{o.going.toLocaleString()}</span></b>
                      <small>{no ? (kind === "buy" ? "sold at a bell today" : "bought at a bell today") : kind === "sell" ? `you hold ${o.held}` : WHY[o.why] ?? (o.held ? `you hold ${o.held}` : "for trading")}</small>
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
                ? <>A caravanner rolls in with {lower(offer.name)}. The price opens above the usual <b>{offer.going.toLocaleString()}</b> and drops until somebody grabs.</>
                : <>A caller comes wanting {lower(offer.name)}. The offer opens under the usual <b>{offer.going.toLocaleString()}</b> and climbs until somebody says yes.</>}
            </p>
          )}
          <Btn variant="gold" size="lg" block shine={!busy} busy={busy} disabled={!good} onClick={ring} sound={false} data-act="ring"
               icon={<img src="/assets/ui/bell.png" alt="" width={30} height={30} />}>
            Ring the bell
          </Btn>
          <p className="a2-rl__fine">One bell, one cart, about fifteen seconds on the clock.</p>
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
    ? `You have already rung for ${list} today, and a good only goes one way through the Ring each day. Callers will ask for ${names.length === 1 ? "it" : "them"} again tomorrow.`
    : `You have already sold ${list} at a bell today, and a good only goes one way through the Ring each day. Carts bring ${names.length === 1 ? "it" : "them"} again tomorrow.`;
}
