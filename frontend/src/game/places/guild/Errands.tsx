import React, { useEffect, useRef, useState } from "react";
import { Btn, Icon, Meter, Paper, Tag, cx } from "../../../ui";
import { fx, haptic, sfx } from "../../../juice";
import { game, useGame } from "../../store";
import { source, say } from "./source";
import { normErrands } from "./data";
import type { Errand, Errands as ErrandsData } from "./types";

const ART: Record<string, string> = {
  market: "/assets/places/market.png", workshop: "/assets/places/workshop.png", shop: "/assets/places/shop.png", docks: "/assets/places/docks.png",
  tavern: "/assets/places/puzzle.png", roost: "/assets/places/study.png", crier: "/assets/places/crier.png", caravan: "/assets/ui/icon_camel.png",
};
const SLOT: Record<string, string> = { easy: "Warm-up", trade: "Trade", work: "Work" };
const SLOT_TONE: Record<string, "sage" | "gold" | "terra"> = { easy: "sage", trade: "gold", work: "terra" };

export function Errands({ data, reload }: { data: ErrandsData | null; reload: () => void }) {
  const go = useGame((s) => s.go);
  const day = useGame((s) => s.state?.world.day ?? 0);
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<ErrandsData | null>(null);
  const shown = local ?? data;
  const collectBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => { setLocal(null); }, [data]);

  // When the chest moment ends, read the board again.
  const moments = useGame((s) => s.moments.length);
  const prev = useRef(moments);
  useEffect(() => { if (prev.current > 0 && moments === 0) reload(); prev.current = moments; }, [moments, reload]);

  if (!shown) return <div className="a2-gh-skel" />;

  async function collect() {
    if (busy) return;
    setBusy(true);
    try {
      const out = await source().post("/errands/collect");
      const gained = Number(out?.renown_gained) || 0;
      if (gained > 0) {
        sfx.play("star"); haptic("success");
        fx.floatText({ at: collectBtn.current, text: `+${gained} renown`, tone: "star" });
        fx.burst({ at: collectBtn.current, n: 14 });
      }
      if (out?.errands) setLocal(normErrands(out.errands));
      await game().refresh();
      reload();
    } catch (e) { game().notify(say(e), true); }
    setBusy(false);
  }

  const items = shown.items;
  const left = items.filter((e) => !e.done).length;
  const ready = shown.collectable > 0;
  const chest = shown.chest;
  const chestState = chest.claimed ? "done" : chest.claimable ? "ready" : "locked";

  return (
    <>
      <div className="a2-gh__head">
        <div>
          <h3>Today's three errands</h3>
          <p className="a2-gh__lede">{shown.allDone ? "All three done. The chest is yours." : left === 1 ? "One to go for the chest." : `${left} to go for the chest.`}</p>
        </div>
        {ready && <Btn ref={collectBtn} variant="gold" size="sm" shine busy={busy} onClick={collect}>Collect {shown.renownAvailable} renown</Btn>}
      </div>

      {items.map((e, i) => <ErrandCard key={e.id} e={e} i={i} onGo={() => e.go && go(e.go)} />)}
      {!items.length && <Paper tone="solid"><p className="a2-small" style={{ margin: 0 }}>The Guild has not posted today's errands yet. Check back after the close.</p></Paper>}

      <Paper tone={chestState === "ready" ? "gold" : "solid"}>
        <div className={cx("a2-gh-chest", `is-${chestState === "done" ? "claimed" : chestState}`)}>
          <div className="a2-gh-chest__art"><img src={chestState === "done" ? "/assets/ui/chest_open.png" : "/assets/ui/crate_2.png"} alt="" /></div>
          <div className="a2-grow">
            <h4>{chestState === "done" ? "The chest is open" : chestState === "ready" ? "Pick a crate" : "The Guild's chest"}</h4>
            <div className="a2-gh-pips" aria-label={`${shown.done} of ${shown.of} errands done`}>
              {Array.from({ length: shown.of || 3 }, (_, k) => <i key={k} className={k < shown.done ? "is-on" : ""} />)}
            </div>
            <p>
              {chestState === "done"
                ? chest.reward?.label ? `Today you took ${chest.reward.label}. A fresh chest tomorrow.` : "You took your crate. A fresh chest tomorrow."
                : chestState === "ready" ? "Three crates, one choice, and a little renown on top."
                : `Finish all three errands to open it. One crate for you, and +${chest.bonusRenown} renown.`}
            </p>
            {chestState === "ready" && <Btn variant="gold" shine onClick={() => game().pushMoment({ kind: "crates", key: `crates:${day}` })}>Open the chest</Btn>}
          </div>
        </div>
      </Paper>
    </>
  );
}

function ErrandCard({ e, i, onGo }: { e: Errand; i: number; onGo: () => void }) {
  const art = ART[e.go ?? ""] ?? "/assets/ui/icon_star.png";
  const pct = Math.min(1, e.progress / e.target);
  return (
    <Paper tone="solid" className={cx("a2-gh-errand", e.done && "is-done")} style={{ animation: `a2-gh-in .35s var(--out) ${i * 70}ms both` }}>
      <div className="a2-gh-errand__top">
        <div className="a2-gh-errand__seal">{e.done ? <Icon.check /> : <img src={art} alt="" />}</div>
        <div className="a2-grow">
          <div className="a2-row" style={{ gap: 8, marginBottom: 2 }}>
            <Tag tone={SLOT_TONE[e.slot] ?? "gold"}>{SLOT[e.slot] ?? "Errand"}</Tag>
            <Tag tone={e.collected ? "sage" : "forest"}>{e.collected ? "Collected" : `+${e.renown} renown`}</Tag>
          </div>
          <h4>{e.title}</h4>
          {e.detail && <p>{e.detail}</p>}
        </div>
      </div>
      <div className="a2-gh-errand__foot">
        <Meter value={pct} max={1} tone={e.done ? "forest" : "gold"} label={`${e.progress} of ${e.target}`} />
        <small>{Math.min(e.progress, e.target).toLocaleString()} / {e.target.toLocaleString()}</small>
        {!e.done && e.go && <Btn size="sm" onClick={onGo}>Go</Btn>}
      </div>
    </Paper>
  );
}
