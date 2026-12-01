/* The Regulars book: every townsperson who has stood at the counter, and what
   the reveals have shown about their purse. It fills in rush by rush, so a
   shopkeeper learns the street: who pays up, who is skint, who shops around.
   Everything here was already shown on a reveal; it is this device's memory
   of it (shop/memory.ts), never a peek at a budget the server still hides. */
import React, { useState } from "react";
import { sfx } from "../../../juice";
import { cx, GoodIcon, Icon, Portrait, Sheet } from "../../../ui";
import { portraitUrl } from "../../model";
import { FolkNote, TOWNSFOLK, useShopMemory } from "./memory";
import type { CustomerType } from "./types";
import { fmt, goodName, TYPE_LABEL } from "./words";

const HABIT: Record<string, string> = {
  regular: "Pays a fair tag without fuss.",
  thrifty: "Counts every copper, and will haggle.",
  flush: "Deep purse. Often wants two.",
  shopper: "Knows what the next shop charges.",
  caravan: "Buys by the armful, and bargains hard.",
};

function Entry({ f }: { f: FolkNote }) {
  const goods = Object.entries(f.goods).sort((a, b) => b[1].n - a[1].n).slice(0, 3);
  return (
    <div className="a2-reg__entry">
      <Portrait name={f.name} src={portraitUrl(f.portrait)} size={52} />
      <div className="a2-grow">
        <div className="a2-reg__name">
          <b>{f.name}</b>
          <span className={cx("a2-rush__chip", `a2-rush__chip--${f.type}`)}>{TYPE_LABEL[f.type as CustomerType] ?? "Regular"}</span>
        </div>
        <p className="a2-reg__habit">{HABIT[f.type] ?? HABIT.regular} Bought on {f.bought} of {f.visits} {f.visits === 1 ? "visit" : "visits"}.</p>
        <div className="a2-reg__goods">
          {goods.map(([g, v]) => (
            <span key={g} className="a2-reg__good">
              <GoodIcon good={g} size={22} />
              {v.lo === v.hi ? <>would pay <b className="a2-num">{fmt(v.hi)}</b></> : <>would pay <b className="a2-num">{fmt(v.lo)}</b> to <b className="a2-num">{fmt(v.hi)}</b></>}
              <small>for {goodName(g).toLowerCase()}</small>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The strip on the shop home (faces met in colour, strangers as shadows) and the book behind it. */
export function Regulars() {
  const mem = useShopMemory();
  const [open, setOpen] = useState(false);
  const met = Object.values(mem.folk).sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name));
  if (!met.length) return null;
  const known = new Set(met.map((f) => f.name));
  const strangers = TOWNSFOLK.filter((t) => !known.has(t.name));
  const total = met.length + strangers.length;
  return (
    <>
      <button type="button" className="a2-reg" onClick={() => { sfx.play("page"); setOpen(true); }} aria-label={`Your regulars: ${met.length} of ${total} met. Open the book.`}>
        <span className="a2-reg__head">
          <span className="a2-shoplabel">Your regulars</span>
          <span className="a2-small"><b>{met.length}</b> of {total} met</span>
        </span>
        <span className="a2-reg__faces" aria-hidden>
          {met.slice(0, 7).map((f) => <Portrait key={f.name} name={f.name} src={portraitUrl(f.portrait)} size={34} />)}
          {strangers.slice(0, Math.max(0, 8 - Math.min(7, met.length))).map((t) => <span key={t.name} className="a2-reg__ghost"><Portrait name={t.name} src={portraitUrl(t.portrait)} size={34} /></span>)}
          <Icon.chevron />
        </span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Your regulars" label="Your regulars"
             sub="What each rush has shown you about the street"
             icon={<img src="/assets/ui/icon_book.png" alt="" width={44} height={44} />}>
        <div className="a2-reg__book">
          {met.map((f) => <Entry key={f.name} f={f} />)}
          {strangers.length > 0 && (
            <div className="a2-reg__strangers">
              <span className="a2-small">{strangers.length} still to meet. A busier shop brings more of them by.</span>
              <span className="a2-reg__faces" aria-hidden>
                {strangers.slice(0, 12).map((t) => <span key={t.name} className="a2-reg__ghost"><Portrait name={t.name} src={portraitUrl(t.portrait)} size={30} /></span>)}
              </span>
            </div>
          )}
        </div>
      </Sheet>
    </>
  );
}
