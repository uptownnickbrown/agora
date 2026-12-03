/* Earlier editions as a pile of back numbers on the press-room table: the
   newest peeks out first, each one a tap away. "Show the whole pile" fans
   them out when the pile is longer than five. */
import React, { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { reducedMotion } from "../../../juice";
import { Art, cx, GoodIcon } from "../../../ui";
import type { Cover } from "./types";
import { artUrl, leadArt } from "./words";

const PILE = 5;

function Thumb({ c }: { c: Cover }) {
  const art = artUrl(c.art);
  if (art) return <Art className="a2-cr-back__thumb" src={art} alt="" />;
  if (c.kind === "mover" && c.good) return <span className="a2-cr-back__thumb is-good"><GoodIcon good={c.good} size={30} /></span>;
  return <Art className="a2-cr-back__thumb" src={leadArt(c.kind, null)} alt="" />;
}

function Card({ c, here, onPick, i, fresh }: { c: Cover; here: boolean; onPick: (day: number) => void; i: number; fresh?: boolean }) {
  return (
    <motion.button type="button" className={cx("a2-cr-back__card", here && "is-here")} aria-current={here ? "page" : undefined}
      style={{ "--tilt": `${i % 2 ? 0.7 : -0.6}deg`, zIndex: 20 - i } as React.CSSProperties}
      initial={reducedMotion() ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 * i, duration: 0.3 }}
      whileTap={{ scale: 0.985 }} onClick={() => onPick(c.day)}>
      <Thumb c={c} />
      <span className="a2-cr-back__txt"><small>{c.dateline}</small><b>{c.headline}</b></span>
      {fresh && <span className="a2-cr-back__new">New</span>}
      {c.stamps > 0 && <span className="a2-cr-back__n a2-num" aria-label={`${c.stamps} stamps`}>{c.stamps}</span>}
    </motion.button>
  );
}

export function BackNumbers({ covers, current, onPick, unread }: { covers: Cover[]; current: number; onPick: (day: number) => void; unread?: ReadonlySet<number> }) {
  const [all, setAll] = useState(false);
  const rest = covers.filter((c) => c.day !== current);
  if (rest.length === 0) return null;
  const shown = all ? rest : rest.slice(0, PILE);
  return (
    <section className={cx("a2-cr-back", all && "is-all")} aria-label="Back numbers">
      <h4 className="a2-cr-box__h">Back Numbers<small>{unread && unread.size > 0 ? `${unread.size} you have not read` : "flip through the week"}</small></h4>
      <div className={cx("a2-cr-back__pile", all && "is-all")}>
        <AnimatePresence initial={false}>
          {shown.map((c, i) => <Card key={c.day} c={c} here={false} onPick={onPick} i={i} fresh={unread?.has(c.day)} />)}
        </AnimatePresence>
      </div>
      {rest.length > PILE && (
        <button type="button" className="a2-cr-back__more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? "Tidy the pile" : `Show the whole pile (${rest.length})`}
        </button>
      )}
    </section>
  );
}
