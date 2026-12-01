/* The errands chest: all three errands ticked, so the Guild sets out three
   crates and you pick ONE. Decide, commit, reveal: the server deals the
   crates (seeded) and settles the reward; this performs it, then shows what
   the other two were hiding. */
import React, { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { api } from "../../api";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../juice";
import { Btn, cx } from "../../ui";
import { useGame } from "../store";
import type { Crate, CrateResult, Moment } from "../types";
import { MomentCtx, MomentFrame } from "./MomentStage";

const ICON: Record<string, string> = {
  coins: "/assets/ui/coin.png",
  effort: "/assets/ui/effort_token.png",
  renown: "/assets/ui/icon_star.png",
};
const NOUN: Record<string, string> = { coins: "coppers", effort: "effort", renown: "renown" };

function CrateArt({ open, dim }: { open: boolean; dim?: boolean }) {
  return (
    <svg viewBox="0 0 100 100" className={cx("a2-crate__svg", dim && "is-dim")}>
      <defs>
        <linearGradient id="a2k-w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#C29A6B" /><stop offset="1" stopColor="#8A6A48" /></linearGradient>
      </defs>
      {open && <ellipse cx="50" cy="36" rx="46" ry="30" fill="#F3D683" opacity=".55" />}
      <rect x="10" y="34" width="80" height="56" rx="6" fill="url(#a2k-w)" stroke="#3F2E1F" strokeWidth="4" />
      <path d="M10 52 H90 M10 72 H90" stroke="#3F2E1F" strokeOpacity=".3" strokeWidth="2.5" />
      <path d="M12 36 L88 88 M88 36 L12 88" stroke="#5E4630" strokeWidth="7" strokeLinecap="round" opacity=".55" />
      <rect x="10" y="34" width="80" height="56" rx="6" fill="none" stroke="#3F2E1F" strokeWidth="4" />
      <g className="a2-crate__lid" style={{ transform: open ? "translate(-6px,-22px) rotate(-14deg)" : undefined }}>
        <rect x="6" y="24" width="88" height="16" rx="5" fill="#A6815A" stroke="#3F2E1F" strokeWidth="4" />
        <path d="M22 26 V38 M50 26 V38 M78 26 V38" stroke="#3F2E1F" strokeOpacity=".35" strokeWidth="2.5" />
      </g>
    </svg>
  );
}

export function CratesMoment({ m, ctx }: { m: Extract<Moment, { kind: "crates" }>; ctx: MomentCtx }) {
  const [picked, setPicked] = useState<number | null>(null);
  const [result, setResult] = useState<CrateResult | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const still = reducedMotion();

  useEffect(() => { sfx.play("thud"); }, []);
  useEffect(() => { ctx.bind(result || failed ? null : () => { /* a crate must be chosen */ }); });

  const reveal = (i: number, r: CrateResult) => {
    setResult(r);
    const el = refs.current[i];
    sfx.play("open");
    haptic("heavy");
    window.setTimeout(() => {
      fx.burst({ at: el, n: 18, dist: 110 });
      if (r.reward.kind === "coins") fx.coins({ from: el, amount: r.reward.gained ?? r.reward.amount, to: "purse", quiet: true });
      else sfx.play("star");
    }, still ? 0 : 380);
  };

  const pick = async (i: number) => {
    if (picked != null) return;
    setPicked(i);
    sfx.play("press");
    if (m.result) { window.setTimeout(() => reveal(i, { ...m.result!, crate: i, crates: reorder(m.result!, i) }), still ? 0 : 500); return; }
    const { wid, refresh, refreshSignals, pushMoment } = useGame.getState();
    try {
      const r: CrateResult = await api.post(`/worlds/${wid}/errands/claim`, { crate: i });
      reveal(i, r);
      refresh().then(() => refreshSignals(true));
      if (r.rank_up?.name || r.rank_up?.to) {
        pushMoment({ kind: "rankup", from: String(r.rank_up.from ?? ""), to: String(r.rank_up.name ?? r.rank_up.to), index: Number(r.rank_up.index ?? 0) });
      }
    } catch (e: any) {
      setFailed(e?.message || "The Guild could not find your crate.");
      sfx.play("deny");
    }
  };

  const crates: (Crate | null)[] = result ? result.crates : [null, null, null];
  const reward = result?.reward;
  return (
    <MomentFrame ctx={ctx} hint={result ? "Tap to continue" : failed ? null : "Pick one crate"}
                 foot={result || failed ? <Btn variant="gold" size="lg" onClick={ctx.done}>{failed ? "Back to town" : "Day well spent"}</Btn> : undefined}>
      <div className={`a2-rays ${result ? "" : "a2-rays--soft"}`} />
      <div className="a2-m-eyebrow">All errands done</div>
      <h1 className="a2-m-title a2-m-title--sm">{result ? "The crate was yours" : "The Guild sets out three crates"}</h1>
      <div className="a2-crates" onClick={(e) => e.stopPropagation()}>
        {crates.map((c, i) => {
          const mine = picked === i;
          return (
            <motion.button key={i} type="button" ref={(el) => { refs.current[i] = el; }}
                           className={cx("a2-crate", mine && "is-picked", result && !mine && "is-other")}
                           disabled={picked != null} aria-label={`Crate ${i + 1}`}
                           initial={still ? false : { y: -120, opacity: 0, rotate: (i - 1) * 8 }}
                           animate={{ y: 0, opacity: 1, rotate: 0 }}
                           transition={{ type: "spring", stiffness: 300, damping: 18, delay: 0.12 * i }}
                           onClick={() => pick(i)}>
              <CrateArt open={!!result} dim={!!result && !mine} />
              {c && (
                <motion.span className="a2-crate__prize" initial={still ? false : { scale: 0, y: 10 }} animate={{ scale: 1, y: 0 }}
                             transition={{ type: "spring", stiffness: 400, damping: 16, delay: mine ? 0.3 : 0.75 }}>
                  <img src={ICON[c.kind] ?? ICON.coins} alt="" />{c.amount}
                </motion.span>
              )}
            </motion.button>
          );
        })}
      </div>
      {reward ? (
        <>
          <motion.div className="a2-m-hero" initial={still ? false : { scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
                      transition={{ type: "spring", stiffness: 380, damping: 18, delay: 0.5 }}>
            <img src={ICON[reward.kind] ?? ICON.coins} alt="" />
            <RollNumber value={reward.gained ?? reward.amount} from={0} duration={800} format={(n) => `+${n}`} />
          </motion.div>
          <p className="a2-m-sub">
            {reward.label ?? `${reward.gained ?? reward.amount} ${NOUN[reward.kind] ?? reward.kind}`}
            {result?.bonus_renown ? `, and +${result.bonus_renown} renown for the full set.` : "."}
          </p>
        </>
      ) : (
        <p className="a2-m-sub">{failed ?? "One holds coppers, one holds effort, one holds renown. You only get to open one."}</p>
      )}
    </MomentFrame>
  );
}

/** Fixtures carry one canned deal; put its winning crate under the player's finger. */
function reorder(r: CrateResult, i: number): Crate[] {
  const rest = r.crates.filter((c) => !c.picked);
  const out: Crate[] = [];
  for (let k = 0; k < 3; k++) out.push(k === i ? { ...r.reward, picked: true } : { ...(rest.shift() ?? r.reward), picked: false });
  return out;
}
