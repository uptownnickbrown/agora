/* Bell tokens: little brass bells on a rope. Each one rings one rush beyond
   the day's free ones. The rest of the town hands them out (the errands
   chest, a streak, a new rank), so the best minute in the game is fed by
   everything else. The rope shows what is held; the sheet says where the
   next one comes from. */
import React from "react";
import { Btn, cx, Sheet } from "../../../ui";
import { game } from "../../store";
import type { BellTokens } from "./types";

/** The bells, as a row: brass for held, a faint outline for an empty hook. */
export function BellRow({ held, cap, size = 20, spend }: { held: number; cap: number; size?: number; /** the bell about to be rung */ spend?: boolean }) {
  return (
    <span className="a2-bells__row" aria-hidden>
      {Array.from({ length: Math.max(cap, held) }, (_, i) => (
        <img key={i} className={cx(i < held ? "is-held" : "is-empty", spend && i === held - 1 && "is-next")} src="/assets/ui/bell.png" alt="" width={size} height={size} draggable={false} />
      ))}
    </span>
  );
}

/** The chip on the shop home. */
export function BellRope({ tokens, onTap }: { tokens: BellTokens; onTap: () => void }) {
  return (
    <button type="button" className={cx("a2-bells", tokens.held > 0 && "is-held", tokens.waiting.length > 0 && "is-fresh")} onClick={onTap}
            aria-label={`Bell tokens: ${tokens.held} of ${tokens.cap}. Each one rings an extra rush.`}>
      <BellRow held={tokens.held} cap={tokens.cap} />
    </button>
  );
}

const SOURCES: { art: string; title: string; line: string }[] = [
  { art: "/assets/ui/chest_open.png", title: "The errands chest", line: "Finish the day's three errands. The chest usually holds one." },
  { art: "/assets/ui/icon_flame.png", title: "A streak", line: "Day three of a streak, then every seventh day." },
  { art: "/assets/ui/icon_medal_gold.png", title: "A new rank", line: "Every step up the Guild's ladder rings one in." },
];

export function BellSheet({ open, onClose, tokens }: { open: boolean; onClose: () => void; tokens: BellTokens | null }) {
  const t = tokens ?? { held: 0, cap: 3, per_day: 2, used_today: 0, can_use: false, waiting: [] };
  const FROM: Record<string, string> = { chest: "the errands chest", streak: "your streak", rank_up: "your new rank" };
  const fresh = t.waiting.map((w) => FROM[w] ?? null).filter(Boolean) as string[];
  return (
    <Sheet open={open} onClose={onClose} title="Bell tokens" label="Bell tokens" sub="Each one opens the shop for one more rush"
           icon={<img src="/assets/ui/bell.png" alt="" width={44} height={44} />}
           footer={<Btn variant="gold" block onClick={() => { onClose(); game().go("guild"); }}>See today's errands</Btn>}>
      <div className="a2-bells__sheet">
        <div className="a2-bells__held">
          <BellRow held={t.held} cap={t.cap} size={46} />
          <p><b>{t.held === 0 ? "No bells on the rope" : `${t.held} of ${t.cap} on your rope`}</b>
            {t.held >= t.cap ? " The rope is full. A bell earned while it is full is paid out as effort or renown instead, so ring one first." : ` It holds ${t.cap}. You can ring ${t.per_day} a day${t.used_today > 0 ? `, and have rung ${t.used_today} today` : ""}.`}
            {fresh.length > 0 && <em className="a2-bells__fresh">Fresh from {fresh.join(" and ")}.</em>}</p>
        </div>
        <span className="a2-shoplabel">Where they come from</span>
        {SOURCES.map((s) => (
          <div key={s.title} className="a2-bells__src">
            <img src={s.art} alt="" draggable={false} />
            <span><b>{s.title}</b><small>{s.line}</small></span>
          </div>
        ))}
        <p className="a2-small a2-bells__note">Your free rushes come first each day. A bell is only spent when you choose to open again.</p>
      </div>
    </Sheet>
  );
}
