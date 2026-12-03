/* Before the bell: one look over the shelves with a shopkeeper's eye. Each
   shelf gets the same verdict the tag sheet gave it (shop/verdict.ts) and a
   one-tap fix, then the opening bell. When every shelf is in order the shop
   home skips this sheet and rings the bell directly. */
import React, { useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Btn, Coin, cx, GoodIcon, Icon, PriceTag, Sheet } from "../../../ui";
import { game } from "../../store";
import { errorLine, shopApi } from "./api";
import { useShopMemory } from "./memory";
import type { Front, Shelf } from "./types";
import { shelfVerdict, Verdict } from "./verdict";
import { ShopWars, standingLine } from "./wars";
import { count, fmt, goodName, seatsFor } from "./words";

/** The shelves that are out, each with its verdict. `clear` means there is nothing to say before the bell. */
export function lookOver(front: Front, dots: Record<string, any>, today?: number) {
  const verdicts = front.shelves.filter((s) => s.qty > 0).map((s) => ({ s, v: shelfVerdict(front, s, dots[s.good_id] ?? null, today) }));
  return { verdicts, worries: verdicts.filter((x) => x.v.tone === "warn").length, clear: verdicts.every((x) => x.v.tone === "good") };
}

export function Preflight({ open, front, busy, onClose, onGo, onFixed, wars }: {
  open: boolean; front: Front; busy?: boolean; onClose: () => void; onGo: () => void; onFixed: () => Promise<unknown> | void;
  /** the player's house while the Market Wars run */
  wars?: ShopWars | null;
}) {
  const [fixing, setFixing] = useState<string | null>(null);
  const [mended, setMended] = useState<Record<string, boolean>>({});
  const mem = useShopMemory();
  const walkIns = seatsFor(front.perks, front.stage5);
  const { verdicts, worries } = lookOver(front, mem.dots, game().state?.world.day);   // settled rows are never "warn"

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
        {wars && (
          <p className="a2-pre__wars" style={{ "--house": wars.tint } as React.CSSProperties}>
            <img src={`/assets/rank/house_${wars.key}.webp`} alt="" draggable={false} />
            <span><b>Every star in this rush counts for House {wars.short}.</b> {wars.short} is {standingLine(wars)}.{wars.bells && !wars.bells.met ? ` ${wars.bells.title} needs ${fmt(Math.max(0, wars.bells.target - wars.bells.progress))} more.` : ""}</span>
          </p>
        )}
        {verdicts.map(({ s, v: raw }) => {
          // Once a shelf has taken a fix, a softer second opinion is not a reason to fix it again (no ping-pong between tags).
          const settled = mended[s.good_id] && raw.tone !== "warn";
          const v: Verdict = settled ? { ...raw, tone: "good", line: `Tag set at ${fmt(s.price)}. Ready for the bell.`, fix: undefined } : raw;
          return (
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
            {v.aside && <p className="a2-small a2-pre__aside">{v.aside}</p>}
            {v.fix && (
              <button type="button" className="a2-pre__fix" disabled={fixing != null}
                      onClick={(e) => fix(s, v, e.currentTarget)}>
                {v.fix.price != null && <Coin size={18} />}
                <span>{v.fix.label}</span>
              </button>
            )}
          </div>
          );
        })}
        <p className="a2-pre__note">
          {front.perks.streak_start > 0 ? `Sales in a row earn stars, and your streak starts at ${front.perks.streak_start}. ` : "Sales in a row earn stars. "}
          You can still move a tag between customers.
        </p>
      </div>
    </Sheet>
  );
}
