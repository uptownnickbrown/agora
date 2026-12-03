/* Pip props the door open: the crowd from a finished rush walks past again,
   against whatever tags the player wants to try. It is the retry that makes
   the reveal worth reading: see the sweet spot, change the tag, go again,
   now. Nothing is paid and nothing is spent (shop/practice.ts). */
import React, { useMemo, useState } from "react";
import { haptic, sfx } from "../../../juice";
import { Btn, Coin, cx, GoodIcon } from "../../../ui";
import { tagRange, TagStepper } from "./TagRuler";
import type { Reveal } from "./types";
import { dotsBest } from "./memory";
import { fmt, goodName } from "./words";

export function PracticeDoor({ reveal, tags, going, again, busy, onGo, className }: {
  /** the real rush whose crowd comes back */
  reveal: Reveal;
  /** the tags to start from (the shelf as it stands, or the last dry run's) */
  tags: Record<string, number>;
  going: Record<string, number>;
  /** this is already a dry run: the words change from "go again?" to "once more?" */
  again?: boolean;
  busy?: boolean;
  onGo: (tags: Record<string, number>) => void;
  className?: string;
}) {
  const goods = useMemo(
    () => Object.keys(reveal.curves).filter((g) => reveal.curves[g].budgets.length > 0).sort((a, b) => reveal.curves[b].budgets.length - reveal.curves[a].budgets.length).slice(0, 3),
    [reveal],
  );
  const [mine, setMine] = useState<Record<string, number>>(() => Object.fromEntries(goods.map((g) => [g, tags[g] ?? reveal.curves[g].your_tag])));
  if (!goods.length) return null;
  const faces = reveal.customers.filter((c) => c.budget > 0 && goods.includes(c.good_id)).length;
  return (
    <section className={cx("a2-dry", className)} aria-label="A practice rush">
      <div className="a2-dry__head">
        <img src="/assets/pip/pip_wink.png" alt="" draggable={false} />
        <div className="a2-grow">
          <b>{again ? "Once more?" : "Pip props the door open"}</b>
          <p>Same street, same {faces} faces, new tag. A dry run: no coppers change hands and no stock leaves the shelf.</p>
        </div>
      </div>
      {goods.map((g) => {
        // the chip names the chart's own best tag for this crowd, exactly (never rounded up past a dot)
        const c = reveal.curves[g], best = dotsBest(reveal.customers.filter((x) => x.good_id === g), c.shelf_qty ?? null), sweet = best?.price ?? 0;
        const range = tagRange(going[g] || c.your_tag, [c.your_tag, sweet, mine[g], ...c.budgets.slice(0, 1)]);
        const sweetTo = sweet > 0 && sweet >= range.lo && sweet <= range.hi ? sweet : 0;
        return (
          <div className="a2-dry__row" key={g}>
            <div className="a2-dry__what">
              <GoodIcon good={g} size={34} />
              <span className="a2-dry__name">
                <b>{goodName(g)}</b>
                <small>{c.budgets.length === 1 ? "One buyer is not a pattern yet." : `${c.budgets.length} wanted it.`} Your tag at the bell: {fmt(c.your_tag)}.</small>
              </span>
              {sweetTo > 0 && sweetTo !== mine[g] && sweetTo !== c.your_tag && c.budgets.length >= 5 && (
                <button type="button" className="a2-dry__try" onClick={() => { sfx.play("stamp"); haptic("tick"); setMine((m) => ({ ...m, [g]: sweetTo })); }}>
                  <Coin size={15} />Try {fmt(sweetTo)}
                </button>
              )}
            </div>
            <TagStepper good={g} size="md" value={mine[g]} onChange={(v) => setMine((m) => ({ ...m, [g]: v }))} {...range} />
          </div>
        );
      })}
      <Btn variant="sage" size="lg" block busy={busy} sound={false} onClick={() => { sfx.play("press"); haptic("press"); onGo(mine); }}
           icon={<img className="a2-shop__bell" src="/assets/ui/bell.png" alt="" />}>
        {again ? "Go again" : "Ring the practice bell"}
      </Btn>
    </section>
  );
}
