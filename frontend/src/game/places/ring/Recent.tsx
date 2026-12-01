/* Beside the bell: your own recent carts as small cards (tap one for its full
   reveal), what classmates did at theirs, and the way to play while you are
   in class: leave a price in the Market lane. */
import React, { useState } from "react";
import { Btn, Coin, GoodIcon, Paper, Sheet, cx } from "../../../ui";
import { CartReveal } from "./Cart";
import { Face, Stars } from "./parts";
import type { Around, Cart, CartKind } from "./types";
import { cartTitle, first, lower, outcomeLine, poss } from "./words";

export function RecentCarts({ carts, day }: { carts: Cart[]; day: number }) {
  const [open, setOpen] = useState<Cart | null>(null);
  if (!carts.length) return null;
  return (
    <section className="a2-rr">
      <h3 className="a2-rr__h">Your carts</h3>
      <div className="a2-rr__grid">
        {carts.map((c) => {
          const bad = c.mine.qty === 0;
          return (
            <button key={c.id} type="button" className={cx("a2-rr-card", bad && "is-bad")} onClick={() => setOpen(c)} aria-label={`${cartTitle(c)}: ${outcomeLine(c)}. See the reveal.`}>
              <span className="a2-rr-card__face"><Face who={c.host} size={44} /><GoodIcon good={c.good} size={22} className="a2-rr-card__good" /></span>
              <span className="a2-rr-card__txt">
                <b>{cartTitle(c)}</b>
                <small>{outcomeLine(c)}</small>
              </span>
              <span className="a2-rr-card__end">
                {bad ? <em>{c.reveal?.verdict === "snatched" ? (c.kind === "buy" ? "Snatched" : "Undercut") : "No deal"}</em> : <Stars n={c.reveal?.stars ?? 0} size={18} play={false} />}
                <i>{c.day === day ? "today" : c.day === day - 1 ? "yesterday" : `day ${c.day}`}</i>
              </span>
            </button>
          );
        })}
      </div>
      <Sheet open={!!open} onClose={() => setOpen(null)} title={open ? cartTitle(open) : ""} sub={open ? (open.kind === "buy" ? "Who took what, and how low it would have gone" : "Who sold what, and how high it would have gone") : undefined}
             icon={open ? <GoodIcon good={open.good} size={40} /> : undefined}>
        {open && <CartReveal cart={open} />}
      </Sheet>
    </section>
  );
}

export function AroundRing({ rows }: { rows: Around[] }) {
  if (!rows.length) return null;
  return (
    <section className="a2-rr">
      <h3 className="a2-rr__h">Around the Ring</h3>
      <Paper tone="solid" pad="tight" className="a2-rr-around">
        {rows.map((a, i) => (
          <div key={i} className="a2-rr-row">
            <Face who={a.who} size={36} />
            <span className="a2-rr-row__txt">
              <b>{a.who.name}</b>
              <small>{a.took > 0
                ? <>{a.kind === "buy" ? "took" : "sold"} {a.took} of {a.units} {a.kind === "buy" ? "from" : "to"} {a.kind === "buy" ? `${poss(first(a.host.name))} ${lower(a.goodName)} cart` : `${first(a.host.name)}, who wanted ${lower(a.goodName)},`}{a.price != null && <> at <Coin size={13} />{a.price}</>}</>
                : a.verdict === "snatched" ? <>was beaten to {a.kind === "buy" ? `${poss(first(a.host.name))} ${lower(a.goodName)} cart` : `${poss(first(a.host.name))} ${lower(a.goodName)} order`}</>
                : <>let {a.kind === "buy" ? `${poss(first(a.host.name))} ${lower(a.goodName)} cart roll on` : `${first(a.host.name)} walk without ${lower(a.goodName)}`}</>}</small>
            </span>
            {a.took > 0 && <Stars n={a.stars} size={16} play={false} />}
          </div>
        ))}
      </Paper>
    </section>
  );
}

/** How to play while you are in class: a standing price is a sign or a stall in the Market lane. */
export function LeavePrice({ kind, good, goodName, onGo }: { kind: CartKind; good: string | null; goodName: string | null; onGo: (good: string, kind: CartKind) => void }) {
  const name = goodName ? lower(goodName) : null;
  return (
    <Paper tone="forest" className="a2-rr-leave">
      <div className="a2-rr-leave__top">
        <img src="/assets/ui/tag.png" alt="" width={46} height={55} />
        <div>
          <b>Can't be here for every bell?</b>
          <p>{kind === "buy"
            ? "Leave your price on a wanted sign in the Market. When a classmate's cart drops to it, you get your goods, even while you sit in class."
            : "Leave your goods on a stall in the Market at your price. When a classmate's caller climbs to it, you are paid, even while you sit in class."}</p>
        </div>
      </div>
      <Btn variant="paper" block disabled={!good} onClick={() => good && onGo(good, kind)} data-act="leave">
        {good && name ? (kind === "buy" ? `Leave my price for ${name}` : `Leave my ${name} on a stall`) : "Pick a good above first"}
      </Btn>
      <small>Your own cart never deals with your own sign, so nobody can stack the clock.</small>
    </Paper>
  );
}
