/* Before the bell: one look over the shelves with a shopkeeper's eye. Each
   shelf gets a plain verdict (too dear, a steal, a rival is cheaper, nearly
   bare) and a one-tap fix, then the opening bell. The server still decides
   every sale; this only reads the tags against the going price. */
import React, { useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Btn, Coin, cx, GoodIcon, Icon, PriceTag, Sheet } from "../../../ui";
import { game } from "../../store";
import { errorLine, shopApi } from "./api";
import type { Front, Shelf } from "./types";
import { count, fmt, goodName, snap, stepFor, unit } from "./words";

export type Tone = "good" | "warn" | "note";
export interface Verdict {
  tone: Tone;
  line: string;
  fix?: { label: string; price?: number; qty?: number };
}

/** How a tag sits against the market, in a sentence, with the fix that would mend it. */
export function judgeShelf(s: Shelf, held = 0): Verdict {
  const good = goodName(s.good_id).toLowerCase();
  const going = s.going > 0 ? snap(s.going, stepFor(s.going)) : 0;
  const ratio = going > 0 ? s.price / going : 1;
  const cheapest = s.rivals[0];
  if (going > 0 && ratio >= 1.75) {
    return {
      tone: "warn",
      line: `Your ${good} tag is ${ratio >= 2.15 ? "more than double" : "nearly double"} what the market pays. Most folks will walk.`,
      fix: { label: "Match the going price", price: going },
    };
  }
  if (going > 0 && ratio >= 1.3) {
    return { tone: "warn", line: `${fmt(s.price)} is well over the going price of ${fmt(going)}. Expect hard haggling and a few walk-outs.`, fix: { label: "Match the going price", price: going } };
  }
  if (cheapest && cheapest.price < s.price) {
    return { tone: "note", line: `${cheapest.name} sells ${good} at ${fmt(cheapest.price)}. Anyone shopping around will say so.`, fix: { label: `Match ${fmt(cheapest.price)}`, price: cheapest.price } };
  }
  if (going > 0 && ratio <= 0.72) {
    return { tone: "note", line: `A steal at ${fmt(s.price)}. The market pays ${fmt(going)}, so every sale leaves coppers on the counter.`, fix: { label: `Raise to ${fmt(going)}`, price: going } };
  }
  if (s.qty <= 3 && held > 0) {
    return { tone: "note", line: `Only ${count(s.good_id, s.qty)} out. You are carrying ${held} more.`, fix: { label: `Put all ${s.qty + held} out`, qty: s.qty + held } };
  }
  return { tone: "good", line: going > 0 ? `Priced about right. The market pays ${fmt(going)} a ${unit(s.good_id)}.` : "Tagged and ready." };
}

export function Preflight({ open, front, busy, onClose, onGo, onFixed }: {
  open: boolean; front: Front; busy?: boolean; onClose: () => void; onGo: () => void; onFixed: () => Promise<unknown> | void;
}) {
  const [fixing, setFixing] = useState<string | null>(null);
  const [mended, setMended] = useState<Record<string, boolean>>({});
  const stocked = front.shelves.filter((s) => s.qty > 0);
  const held = (g: string) => front.stockable.find((p) => p.good_id === g)?.held ?? 0;
  const walkIns = Math.min(18, 10 + front.perks.walk_ins);
  const verdicts = stocked.map((s) => ({ s, v: judgeShelf(s, held(s.good_id)) }));
  const worries = verdicts.filter((x) => x.v.tone === "warn").length;

  const fix = async (s: Shelf, v: Verdict, at: Element) => {
    if (!v.fix || fixing) return;
    setFixing(s.good_id);
    try {
      await shopApi().setShelf(s.good_id, v.fix.price ?? s.price, v.fix.qty ?? s.qty);
      sfx.play("stamp"); haptic("success");
      fx.burst({ at, kind: "spark", n: 10, dist: 54 });
      setMended((m) => ({ ...m, [s.good_id]: true }));
      await onFixed();
      void game().refresh();
    } catch (e) {
      sfx.play("deny");
      game().notify({ message: errorLine(e), tone: "error", sound: false });
    } finally { setFixing(null); }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Before you open" label="Before you open"
           sub={`${walkIns} customers on their way. ${60 + front.perks.duration} seconds on the clock.`}
           icon={<img src="/assets/ui/bell.png" alt="" width={44} height={44} />}
           footer={(
             <Btn variant="gold" size="lg" block shine busy={busy} sound={false} onClick={onGo}
                  icon={<img src="/assets/ui/bell.png" alt="" />}>{worries ? "Open anyway" : "Ring the bell"}</Btn>
           )}>
      <div className="a2-pre">
        {verdicts.map(({ s, v }) => (
          <div key={s.good_id} className={cx("a2-pre__row", `is-${v.tone}`, mended[s.good_id] && v.tone === "good" && "is-mended")}>
            <div className="a2-pre__top">
              <GoodIcon good={s.good_id} size={42} />
              <span className="a2-grow">
                <b>{goodName(s.good_id)}</b>
                <small>{count(s.good_id, s.qty)} out</small>
              </span>
              <span className="a2-pre__tag" key={s.price}><PriceTag value={s.price} size="sm" tilt={-3} /></span>
            </div>
            <p className="a2-pre__line">
              <i className="a2-pre__mark" aria-hidden>{v.tone === "good" ? <Icon.check /> : "!"}</i>
              <span>{v.line}</span>
            </p>
            {v.fix && (
              <button type="button" className="a2-pre__fix" disabled={fixing != null}
                      onClick={(e) => fix(s, v, e.currentTarget)}>
                {v.fix.price != null && <Coin size={18} />}
                <span>{v.fix.label}</span>
                {v.fix.price != null && v.fix.label.startsWith("Match the") && <b className="a2-num">{fmt(v.fix.price)}</b>}
              </button>
            )}
          </div>
        ))}
        <p className="a2-pre__note">
          {front.perks.streak_start > 0 ? `Sales in a row earn stars, and your streak starts at ${front.perks.streak_start}. ` : "Sales in a row earn stars. "}
          You can still move a tag between customers.
        </p>
      </div>
    </Sheet>
  );
}
