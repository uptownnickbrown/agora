/* The catch: a card dealt face down, flipped face up, then a decision. Keep it
   (it is already in your pack) or let it go (it swims back into the harbour
   and your Steward tally climbs). One card per fish.

   A cast that lands no fish is never the same plain box twice: something that
   is not a fish gets its own painted card for the shelf, and a fish that swam
   off gets one line and the odds in words. Nothing here can block the next
   cast: "Cast again" is always on screen. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { Art, Btn, cx, Icon } from "../../../ui";
import { Form, MissPlan, starMarks, starsOf, STAR_WORD } from "./extras";
import type { CastResult, FishRow, ReleaseResult } from "./types";
import { BAND_LINE, lb, plural, SIZE_WORD } from "./words";

type Choice = "keep" | "let" | undefined;

/** Three stars: `n` earned, the last `fresh` of them earned by this very fish. */
export function Stars({ n, fresh = 0, label }: { n: number; fresh?: number; label?: string }) {
  return (
    <span className="a2-dks" role="img" aria-label={label ?? `${n} of 3 stars`}>
      {[1, 2, 3].map((i) => (
        <img key={i} src="/assets/fx/star.webp" alt="" draggable={false}
             className={cx(i <= n ? "is-on" : "is-off", i <= n && i > n - fresh && "is-fresh")}
             style={i <= n && i > n - fresh ? ({ "--i": i - (n - fresh) } as React.CSSProperties) : undefined} />
      ))}
    </span>
  );
}

const CardBack = () => (
  <div className="a2-dkc__back">
    <span className="a2-dkc__seal"><svg viewBox="0 0 64 40" width="44"><path d="M2,20 C12,4 34,3 44,15 L62,4 L57,20 L62,36 L44,25 C34,37 12,36 2,20 Z" fill="currentColor" /></svg></span>
    <b className="a2-dkc__tap">Tap to turn it over</b>
  </div>
);

export function CatchCard({ cast, onRelease, onDone, steward, miss, form, run, before, odds, shelf, onShelf, house }: {
  cast: CastResult;
  /** lets fish go; resolves with the server's answer or null if it did not work */
  onRelease: (indices: number[], from: Element | null) => Promise<ReleaseResult | null>;
  /** "Cast again": close the card */
  onDone: () => void;
  steward: { released: number; next: { name: string; to_go: number } | null } | null;
  /** what a cast that landed nothing turned out to be */
  miss?: MissPlan | null;
  /** how well it was landed: a clean cast and a clean strike is a textbook catch */
  form?: Form;
  /** textbook catches in a row, this one included */
  run?: number;
  /** each species' best weight before this cast (for the stars this catch earned) */
  before?: Record<string, number>;
  /** the odds in words, said under an empty line */
  odds?: string;
  /** the shelf of things that are not fish */
  shelf?: { found: number; total: number };
  onShelf?: () => void;
  /** during the Market Wars: what letting go did for the house */
  house?: React.ReactNode;
}) {
  const still = reducedMotion();
  const fish = cast.fish;
  const [at, setAt] = useState(0);
  const [up, setUp] = useState<boolean[]>(() => fish.map(() => false));
  const [choice, setChoice] = useState<Choice[]>(() => fish.map(() => undefined));
  const [busy, setBusy] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const f: FishRow | undefined = fish[at];

  // The stars each fish in this haul earned, in the order they are turned over.
  const stars = useMemo(() => {
    const best: Record<string, number> = { ...(before ?? {}) };
    return fish.map((x) => {
      const b = best[x.species_id] ?? 0;
      const was = starsOf(x.species_id, b);
      const now = starsOf(x.species_id, Math.max(b, x.weight));
      best[x.species_id] = Math.max(b, x.weight);
      const marks = starMarks(x.species_id);
      const nextAt = !marks || now >= 3 ? null : now === 2 ? marks.gold : marks.silver;
      return { now, gained: Math.max(0, now - was), beat: b > 0 && x.weight > b, nextAt };
    });
  }, [fish, before]);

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
      else if (row.new_species || stars[i]?.gained) { sfx.play("star"); haptic("success"); }
      else if (row.size_class === "prize") sfx.play("chime");
      else sfx.play("pop");
    }, still ? 0 : 260);
    if (i === 0 && form === "textbook") window.setTimeout(() => { sfx.play("stamp"); haptic("press"); }, still ? 0 : 760);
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

  if (!f) return <MissCard cast={cast} miss={miss ?? null} odds={odds} shelf={shelf} onShelf={onShelf} onDone={onDone} />;

  const settled = choice.every(Boolean);
  const letGoCount = choice.filter((c) => c === "let").length;
  const multi = fish.length > 1;

  return (
    <div className={cx("a2-dkc", settled && letGoCount === fish.length && "is-allback")} role="group" aria-label={`Your catch: ${plural(fish.length, "fish", "fish")}`}>
      {multi && <div className="a2-dkc__count" aria-hidden>{fish.map((_, i) => <i key={i} className={cx(i === at && "is-at", choice[i] && "is-done")} />)}</div>}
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
                <CardBack />
                <FaceFish f={x} pb={stars[i].beat} star={stars[i]} form={i === 0 ? form ?? null : null} run={run ?? 0} shown={up[i]} />
              </div>
            </motion.div>
          );
        })}
      </div>

      <div className="a2-dkc__foot">
        {settled ? (
          <div className="a2-dkc__done">
            {letGoCount > 0 && house}
            {letGoCount > 0 && steward && (
              <p className="a2-dkc__steward">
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

function FaceFish({ f, pb, star, form, run, shown }: {
  f: FishRow; pb: boolean; star: { now: number; gained: number; nextAt: number | null }; form: Form; run: number; shown: boolean;
}) {
  const newStar = star.gained > 0 && !f.new_species && !f.trophy;
  return (
    <div className={cx("a2-dkc__face", f.trophy && "is-trophy", f.size_class === "prize" && "is-prize", shown && "is-shown")}>
      {f.new_species && <span className="a2-dkc__ribbon a2-dkc__ribbon--new">New</span>}
      {newStar && <span className="a2-dkc__ribbon a2-dkc__ribbon--star">New star</span>}
      {pb && !f.new_species && !newStar && <span className="a2-dkc__ribbon a2-dkc__ribbon--pb">Your best</span>}
      {form && (
        <span className={cx("a2-dkc__form", `is-${form}`)}>
          <b>{form === "textbook" ? "Textbook" : "Clean strike"}</b>
          {form === "textbook" && run > 1 && <i>{run} in a row</i>}
        </span>
      )}
      <div className="a2-dkc__art">
        <Art src={`/assets/${f.art}.webp`} alt={f.species} />
        {f.trophy && <i className="a2-dkc__glints" aria-hidden />}
      </div>
      {f.trophy && <div className="a2-dkc__banner">{f.trophy}</div>}
      <h3 className="a2-dkc__name">{f.species}</h3>
      <div className="a2-dkc__weight a2-num">{lb(f.weight)}</div>
      <div className="a2-dkc__meta">
        <span className={`a2-dkc__size is-${f.size_class}`}>{SIZE_WORD[f.size_class]}</span>
        {!f.trophy && <Stars n={star.now} fresh={shown ? star.gained : 0} label={`${STAR_WORD[star.now]} for the ${f.species}`} />}
      </div>
      {!f.trophy && (
        <p className="a2-dkc__next">
          {star.nextAt ? `${star.now === 2 ? "Third" : "Second"} star at ${lb(star.nextAt)}`
            : star.now >= 3 ? (star.gained ? "All three stars. A whopper." : "Three stars in your book already") : ""}
        </p>
      )}
    </div>
  );
}

/* ───────── a cast that landed no fish ───────── */

function MissCard({ cast, miss, odds, shelf, onShelf, onDone }: {
  cast: CastResult; miss: MissPlan | null; odds?: string; shelf?: { found: number; total: number }; onShelf?: () => void; onDone: () => void;
}) {
  const still = reducedMotion();
  const [up, setUp] = useState(false);
  const junk = miss?.kind === "junk" ? miss : null;

  useEffect(() => {
    if (!junk || up) return;
    const t = window.setTimeout(() => turn(), still ? 100 : 650);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [junk, up]);

  const turn = () => {
    if (up) return;
    setUp(true);
    sfx.play("page");
    window.setTimeout(() => { sfx.play(junk?.fresh ? "star" : "pop"); if (junk?.fresh) haptic("success"); }, still ? 0 : 260);
  };

  if (junk) {
    const j = junk.junk;
    return (
      <div className="a2-dkc a2-dkc--junk" role="group" aria-label={`Not a fish: ${j.name}`}>
        <div className="a2-dkc__deck">
          <motion.div className="a2-dkc__slot is-top" initial={still ? false : { y: 80, opacity: 0, rotate: -6, scale: 0.9 }} animate={{ y: 0, opacity: 1, rotate: 0, scale: 1 }}
                      transition={{ type: "spring", stiffness: 260, damping: 24 }}>
            <div className={cx("a2-dkc__flip", up && "is-up")} onClick={turn}>
              <CardBack />
              <div className={cx("a2-dkc__face is-junk", up && "is-shown")}>
                {junk.fresh ? <span className="a2-dkc__ribbon a2-dkc__ribbon--new">New</span> : <span className="a2-dkc__times a2-num">No. {junk.count}</span>}
                <div className="a2-dkc__art"><Art src={j.art} alt={j.name} /></div>
                <h3 className="a2-dkc__name">{j.name}</h3>
                <p className="a2-dkc__line">{junk.line}</p>
                <div className="a2-dkc__meta"><span className="a2-dkc__size is-junk">Not a fish</span></div>
              </div>
            </div>
          </motion.div>
        </div>
        <div className="a2-dkc__foot">
          {up && shelf && (
            <button type="button" className="a2-dkc__shelf" onClick={onShelf} aria-label={`Things that are not fish: ${shelf.found} of ${shelf.total} found. Open the shelf.`}>
              <span>{junk.fresh ? "On the shelf it goes." : "The shelf has one already."} <b className="a2-num">{shelf.found} of {shelf.total}</b> things that are not fish</span>
              <Icon.chevron />
            </button>
          )}
          <Btn variant="gold" block size="lg" shine onClick={onDone}>Cast again</Btn>
        </div>
      </div>
    );
  }

  const empty = miss?.kind === "empty";
  const thin = cast.harbour.band === "scarce" || cast.harbour.band === "bare";
  const line = miss?.line ?? "Something had a look, and thought better of it.";
  return (
    <div className="a2-dkc a2-dkc--miss" role="status">
      <motion.div className="a2-dkc__miss" initial={still ? false : { y: 24, opacity: 0, rotate: -2 }} animate={{ y: 0, opacity: 1, rotate: 0 }}>
        <div className="a2-dkc__gone" aria-hidden>
          <svg viewBox="0 0 120 44"><path className="wake" d="M6,30 q10,-8 20,0 t20,0 t20,0" /><path className="fish" d="M112,22 C102,12 84,12 76,20 L64,12 L67,22 L64,32 L76,24 C84,32 102,32 112,22 Z" /></svg>
        </div>
        <h3 className="a2-h">{empty ? "Nothing down there" : "It swam off"}</h3>
        <p className="a2-dkc__flavor">{line}</p>
        <p className="a2-dkc__mood">{empty || thin ? BAND_LINE[cast.harbour.band === "teeming" || cast.harbour.band === "steady" ? "bare" : cast.harbour.band] : odds}</p>
        <Btn variant="gold" block size="lg" shine onClick={onDone}>Cast again</Btn>
      </motion.div>
    </div>
  );
}
