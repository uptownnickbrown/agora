/* The weekly grand order (STAGE5_API section 6).

   Once a week a caravan master pins up an order that is too big to fill out
   of a pack: twenty garments by tomorrow's close, at a price well over the
   Market's, paid in one lump when the whole lot is handed over. Saying yes
   costs nothing; missing the deadline costs only the order. It is the week's
   reason to plan a day of making.

   The card is the order itself, as a sealed scroll: who wants what by when,
   the lump of money, how it compares with selling the same goods at the
   Market, and a crate that fills as the pack does. One button at a time:
   take it (or pass), go and make the rest, deliver the lot. */
import React, { useRef, useState } from "react";
import { Art, Btn, Coin, GoodIcon, Meter, Paper, cx } from "../../../ui";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { game, useGame } from "../../store";
import { say } from "../guild/source";
import { acceptOrder, declineOrder, deliverOrder } from "./api";
import type { GrandOrder } from "./types";
import "./order.css";

const faceOf = (p: string | null) => (p ? `/assets/${p}${/\.\w+$/.test(p) ? "" : ".png"}` : "/assets/npc/caravan_mirela.png");
const dueWords = (o: GrandOrder) => (o.closes ? o.closes : o.daysLeft == null ? "the deadline" : o.daysLeft <= 0 ? "tonight's close" : o.daysLeft === 1 ? "tomorrow's close" : `the close in ${o.daysLeft} days`);

export function GrandOrderCard({ order, onChange }: { order: GrandOrder; onChange: (o: GrandOrder) => void }) {
  const go = useGame((s) => s.go);
  const heldLive = useGame((s) => (s.state?.inventory as Record<string, number> | undefined)?.[order.good]);
  const [busy, setBusy] = useState<null | "yes" | "no" | "deliver">(null);
  const [armed, setArmed] = useState(false);
  const [paid, setPaid] = useState<{ coins: number; renown: number } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const o = order;
  const name = o.visitor.name;
  const goods = o.goodName.toLowerCase();
  // The pack as the game holds it now; when the order itself says the lot is ready, its own count is the one to trust.
  const live = Math.max(0, heldLive ?? o.held);
  const held = o.canDeliver && live < o.qty ? Math.max(o.held, o.qty) : live;
  const ready = o.canDeliver || held >= o.qty;
  const short = Math.max(0, o.qty - held);
  const over = o.marketUnit != null ? (o.unit - o.marketUnit) * o.qty : null;
  const due = dueWords(o);
  const last = o.daysLeft != null && o.daysLeft <= 0;

  async function act(kind: "yes" | "no" | "deliver") {
    if (busy) return;
    if (kind === "no" && !armed) { setArmed(true); sfx.play("tap"); window.setTimeout(() => setArmed(false), 4000); return; }
    setBusy(kind);
    try {
      if (kind === "yes") {
        const out = await acceptOrder();
        sfx.play("stamp"); haptic("success"); fx.burst({ at: card.current?.querySelector(".a2-go__seal") ?? card.current, n: 14, kind: "spark", dist: 70 });
        onChange(out);
      } else if (kind === "no") {
        onChange(await declineOrder()); sfx.play("page");
      } else {
        const out = await deliverOrder();
        setPaid({ coins: out.paid || o.total, renown: out.renown });
        sfx.play("coins"); haptic("success");
        fx.fly({ src: `/assets/goods/${o.good}.png`, from: card.current?.querySelector(".a2-go__crate") ?? card.current, to: card.current?.querySelector(".a2-go__face") ?? card.current, n: Math.min(8, o.qty), size: 30, arc: 70, stagger: 60,
                 onDone: () => {
                   fx.coins({ from: card.current?.querySelector(".a2-go__face") ?? card.current, amount: out.paid || o.total });
                   window.setTimeout(() => { sfx.play("fanfare"); if (!reducedMotion()) fx.confetti(); if (out.renown > 0) fx.floatText({ at: card.current, text: `+${out.renown} renown`, tone: "star", dy: -50 }); }, reducedMotion() ? 0 : 500);
                 } });
        onChange(out.order);
        void game().refresh(); void game().refreshSignals(true);
      }
    } catch (e) { sfx.play("deny"); game().notify(say(e), true); }
    setBusy(null);
  }

  // A closed order is one quiet line: it happened, and the camp moves on.
  if (o.status === "declined" || o.status === "missed") {
    return (
      <div className={cx("a2-go-line", `is-${o.status}`)} data-order={o.status}>
        <img src={faceOf(o.visitor.portrait)} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} />
        <span>{o.status === "declined" ? `You passed on ${name}'s grand order this week. Another comes next week.` : `The deadline passed with ${held} of ${o.qty} ${goods} in your pack. ${name} rode on, and it cost you nothing but the order.`}</span>
      </div>
    );
  }

  const filled = o.status === "filled";
  return (
    <Paper tone="solid" pad="flush" className={cx("a2-go", `is-${o.status}`, ready && o.status === "accepted" && "is-ready", last && !filled && "is-last")} data-order={o.status}>
      <div className="a2-go__body" ref={card}>
        <div className="a2-go__head">
          <span className="a2-go__face"><Art src={faceOf(o.visitor.portrait)} fallback={<img src="/assets/ui/icon_camel.png" alt="" />} /></span>
          <div className="a2-grow">
            <span className="a2-eyebrow">{filled ? "Grand order, delivered" : o.status === "accepted" ? "Your grand order" : "A grand order"}</span>
            <h3>{name} wants {o.qty} {goods}</h3>
            {!filled && <span className={cx("a2-go__due", last && "is-last")}><img src="/assets/ui/sundial.png" alt="" />Due by {due}</span>}
          </div>
          <span className="a2-go__seal" aria-hidden="true"><img src={filled || o.status === "accepted" ? "/assets/ui/seal_gold.png" : "/assets/ui/seal_bronze.png"} alt="" /></span>
        </div>

        <div className="a2-go__money">
          <div className="a2-go__lump"><Coin size={26} /><b>{o.total.toLocaleString()}</b><small>{filled ? "paid for the lot" : "for the lot"}</small></div>
          <ul>
            <li><b>{o.unit.toLocaleString()}</b> each</li>
            {o.marketUnit != null && <li>{o.marketLive ? "the Market pays" : "the Market paid"} <b>{o.marketUnit.toLocaleString()}</b>{o.marketLive ? " right now" : " when the order came"}</li>}
            {over != null && over > 0 && <li className="is-up"><b>+{over.toLocaleString()}</b> over selling at the Market{o.premiumPct ? ` (${o.premiumPct}% more)` : ""}</li>}
          </ul>
        </div>

        {!filled && (
          <div className="a2-go__crate" role="img" aria-label={`You hold ${held} of the ${o.qty} ${goods}`}>
            <GoodIcon good={o.good} size={34} />
            <div className="a2-grow">
              <Meter value={Math.min(held, o.qty)} max={o.qty} tone={ready ? "forest" : "gold"} size="lg" label={`${held} of ${o.qty}`} />
              <span><b>{Math.min(held, o.qty)}</b> of {o.qty} in your pack{ready ? ". The whole lot is ready." : `. ${short} more to make or buy.`}</span>
            </div>
          </div>
        )}

        {o.status === "offered" && (
          <>
            <div className="a2-go__acts">
              <Btn variant="gold" size="lg" shine busy={busy === "yes"} disabled={!!busy} onClick={() => act("yes")} data-act="order-accept">Take the order</Btn>
              <Btn variant={armed ? "terra" : "ghost"} busy={busy === "no"} disabled={!!busy} onClick={() => act("no")} data-act="order-decline">{armed ? "Sure? Pass on it" : "Not this week"}</Btn>
            </div>
            <p className="a2-go__fine">Saying yes costs nothing. Miss the deadline and you lose only the order, though {name} will remember. {name} waits one day for an answer.</p>
          </>
        )}
        {o.status === "accepted" && (ready ? (
          <>
            <Btn variant="gold" size="lg" block shine busy={busy === "deliver"} disabled={!!busy} onClick={() => act("deliver")} data-act="order-deliver">Deliver all {o.qty} for {o.total.toLocaleString()}</Btn>
            <p className="a2-go__fine">The whole lot leaves your pack and {name} pays in one lump.</p>
          </>
        ) : (
          <>
            <div className="a2-go__acts">
              <Btn variant="gold" onClick={() => go("workshop")} data-act="order-workshop">To the Workshop</Btn>
              <Btn onClick={() => go("market", { params: { good: o.good } })}>To the Market</Btn>
            </div>
            <p className="a2-go__fine">{name} takes all {o.qty} at once or none. {goods.charAt(0).toUpperCase() + goods.slice(1)} on your shelves do not count: take them down first.</p>
          </>
        ))}
        {filled && <p className="a2-go__done"><img src="/assets/ui/stamp_coin.png" alt="" />{paid ? `${name} counts out ${paid.coins.toLocaleString()} coppers${paid.renown ? ` and the camp talks about it: +${paid.renown} renown` : ""}.` : `${name} paid in full. The caravan left town heavier than it came.`}</p>}
      </div>
    </Paper>
  );
}
