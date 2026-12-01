/* The catch: a card dealt face down, flipped face up, then a decision. Keep it
   (it is already in your pack) or let it go (it swims back into the harbour
   and your Steward tally climbs). One card per fish; a miss is a card too.
   Nothing here can block the next cast: "Cast again" is always on screen and
   the pad under it works the whole time. */
import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { Art, Btn, cx } from "../../../ui";
import type { CastResult, FishRow, ReleaseResult } from "./types";
import { BAND_LINE, lb, plural, SIZE_WORD } from "./words";

type Choice = "keep" | "let" | undefined;

export function CatchCard({ cast, onRelease, onDone, steward }: {
  cast: CastResult;
  /** lets fish go; resolves with the server's answer or null if it did not work */
  onRelease: (indices: number[], from: Element | null) => Promise<ReleaseResult | null>;
  /** "Cast again": close the card */
  onDone: () => void;
  steward: { released: number; next: { name: string; to_go: number } | null } | null;
}) {
  const still = reducedMotion();
  const fish = cast.fish;
  const [at, setAt] = useState(0);
  const [up, setUp] = useState<boolean[]>(() => fish.map(() => false));
  const [choice, setChoice] = useState<Choice[]>(() => fish.map(() => undefined));
  const [busy, setBusy] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const f: FishRow | undefined = fish[at];

  // Deal: the card turns itself over after a beat, so nobody is stuck on a face-down card.
  useEffect(() => {
    if (!f || up[at]) return;
    const t = window.setTimeout(() => flip(at), still ? 100 : 600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, up[at]]);

  const flip = (i: number) => {
    setUp((u) => (u[i] ? u : u.map((x, j) => (j === i ? true : x))));
    const row = fish[i];
    if (!row) return;
    sfx.play("page");
    window.setTimeout(() => {
      if (row.trophy) { sfx.play("fanfare"); fx.confetti(); haptic("success"); }
      else if (row.new_species) { sfx.play("star"); haptic("success"); }
      else if (row.size_class === "prize") sfx.play("chime");
      else sfx.play("pop");
    }, still ? 0 : 260);
  };

  const next = (i: number, c: Choice[]) => {
    const n = c.findIndex((x, j) => j > i && !x);
    if (n >= 0) setAt(n);
  };

  const keep = (i: number) => {
    if (choice[i]) return;
    sfx.play("ching"); haptic("tap");
    const c = choice.map((x, j) => (j === i ? ("keep" as const) : x));
    setChoice(c);
    if (cardRef.current) fx.floatText({ at: cardRef.current, text: "Into the pack", tone: "note" });
    next(i, c);
  };

  const letGo = async (i: number) => {
    if (choice[i] || busy) return;
    setBusy(true);
    const r = await onRelease([i], cardRef.current);
    setBusy(false);
    if (!r) return;
    const c = choice.map((x, j) => (j === i ? ("let" as const) : x));
    setChoice(c);
    next(i, c);
  };

  const keepAll = () => {
    sfx.play("ching");
    setChoice(fish.map((_, i) => choice[i] ?? "keep"));
    setUp(fish.map(() => true));
  };

  if (!f) {
    // A miss: a small, honest card. The water's mood is the lesson.
    const thin = cast.harbour.band === "scarce" || cast.harbour.band === "bare";
    return (
      <div className="a2-dkc a2-dkc--miss" role="status">
        <motion.div className="a2-dkc__miss" initial={still ? false : { y: 24, opacity: 0, rotate: -2 }} animate={{ y: 0, opacity: 1, rotate: 0 }}>
          <h3 className="a2-h">Nothing on the line</h3>
          <p className="a2-dkc__flavor">{cast.miss_flavor ?? "The water gives nothing back."}</p>
          <p className="a2-small a2-dkc__mood">{thin ? BAND_LINE[cast.harbour.band] : cast.stock_hint}</p>
          <Btn variant="gold" block shine onClick={onDone}>Cast again</Btn>
        </motion.div>
      </div>
    );
  }

  const settled = choice.every(Boolean);
  const letGoCount = choice.filter((c) => c === "let").length;
  const multi = fish.length > 1;

  return (
    <div className="a2-dkc" role="group" aria-label={`Your catch: ${plural(fish.length, "fish", "fish")}`}>
      <div className="a2-dkc__deck">
        {fish.map((x, i) => {
          if (i < at && !choice[i]) return null;
          const gone = choice[i] === "let", kept = choice[i] === "keep";
          const rel = i - at;
          return (
            <motion.div
              key={i}
              ref={i === at ? cardRef : undefined}
              className={cx("a2-dkc__slot", i === at && "is-top", gone && "is-let", kept && "is-kept")}
              initial={still ? false : { y: 80, opacity: 0, rotate: i % 2 ? 6 : -6, scale: 0.9 }}
              animate={{
                y: gone ? -30 : kept ? 6 : Math.max(0, rel) * -8,
                opacity: gone ? 0 : kept && i !== at ? 0.0 : 1,
                scale: gone ? 0.6 : 1 - Math.max(0, rel) * 0.04,
                rotate: gone ? 8 : rel > 0 ? (rel % 2 ? 3 : -3) : 0,
                x: kept && i !== at ? 160 : 0,
              }}
              transition={{ type: "spring", stiffness: 260, damping: 24, delay: still ? 0 : i === 0 ? 0.05 : 0 }}
              style={{ zIndex: 10 - Math.abs(rel), pointerEvents: i === at ? "auto" : "none" }}
            >
              <div className={cx("a2-dkc__flip", up[i] && "is-up")} onClick={() => !up[i] && flip(i)}>
                <div className="a2-dkc__back">
                  <span className="a2-dkc__seal"><svg viewBox="0 0 64 40" width="44"><path d="M2,20 C12,4 34,3 44,15 L62,4 L57,20 L62,36 L44,25 C34,37 12,36 2,20 Z" fill="currentColor" /></svg></span>
                  <b className="a2-dkc__tap">Tap to turn it over</b>
                </div>
                <FaceFish f={x} pb={cast.personal_best && i === 0} />
              </div>
            </motion.div>
          );
        })}
      </div>

      <div className="a2-dkc__foot">
        {settled ? (
          <div className="a2-dkc__done">
            {letGoCount > 0 && steward && (
              <p className="a2-small a2-dkc__steward">
                {plural(letGoCount, "fish", "fish")} back in the harbour. You have let {steward.released} go in all
                {steward.next ? `, ${steward.next.to_go} more for ${steward.next.name}.` : "."}
              </p>
            )}
            <Btn variant="gold" block size="lg" shine onClick={onDone}>Cast again</Btn>
          </div>
        ) : (
          <>
            {up[at] && !choice[at] && (
              <div className="a2-dkc__ask">
                <Btn variant="sage" size="lg" busy={busy} onClick={() => letGo(at)} aria-label={`Let the ${f.species} go`}>
                  <span className="a2-dkc__btn"><b>Let it go</b><small>back to the harbour</small></span>
                </Btn>
                <Btn variant="gold" size="lg" onClick={() => keep(at)} aria-label={`Keep the ${f.species}`}>
                  <span className="a2-dkc__btn"><b>Keep it</b><small>into your pack</small></span>
                </Btn>
              </div>
            )}
            <button type="button" className="a2-dkc__skip" onClick={() => { keepAll(); onDone(); }}>
              {multi ? "Keep them all and cast again" : "Keep it and cast again"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function FaceFish({ f, pb }: { f: FishRow; pb: boolean }) {
  return (
    <div className={cx("a2-dkc__face", f.trophy && "is-trophy", f.size_class === "prize" && "is-prize")}>
      {f.new_species && <span className="a2-dkc__ribbon a2-dkc__ribbon--new">New</span>}
      {pb && !f.new_species && <span className="a2-dkc__ribbon a2-dkc__ribbon--pb">Your best</span>}
      <div className="a2-dkc__art">
        <Art src={`/assets/${f.art}.webp`} alt={f.species} />
        {f.trophy && <i className="a2-dkc__glints" aria-hidden />}
      </div>
      {f.trophy && <div className="a2-dkc__banner">{f.trophy}</div>}
      <h3 className="a2-dkc__name">{f.species}</h3>
      <div className="a2-dkc__weight a2-num">{lb(f.weight)}</div>
      <div className="a2-dkc__meta"><span className={`a2-dkc__size is-${f.size_class}`}>{SIZE_WORD[f.size_class]}</span></div>
    </div>
  );
}
