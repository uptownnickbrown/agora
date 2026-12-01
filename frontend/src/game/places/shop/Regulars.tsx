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
import type { CustomerType, Regular, Standing } from "./types";
import { fmt, goodName, TYPE_LABEL } from "./words";

const HABIT: Record<string, string> = {
  regular: "Pays a fair tag without fuss.",
  thrifty: "Counts every copper, and will haggle.",
  flush: "Deep purse. Often wants two.",
  shopper: "Knows what the next shop charges.",
  caravan: "Buys by the armful, and bargains hard.",
};

/** How a face in the town's own book feels about the shop. */
const FEELS: Record<Standing, string | null> = { fond: "An old friend", warm: "Comes back", wary: "Wary of you", new: null };

function Entry({ f, known }: { f: FolkNote; /** the town's own record of this face, when it keeps one */ known?: Regular }) {
  const goods = Object.entries(f.goods).sort((a, b) => b[1].n - a[1].n).slice(0, 3);
  const feel = known ? FEELS[known.standing] : null;
  return (
    <div className={cx("a2-reg__entry", known && `is-${known.standing}`)}>
      <Portrait name={f.name} src={portraitUrl(f.portrait)} size={52} />
      <div className="a2-grow">
        <div className="a2-reg__name">
          <b>{f.name}</b>
          {feel ? <span className={cx("a2-rush__chip a2-rush__chip--known", `is-${known!.standing}`)}>{feel}<i className="a2-num">{known!.visits} {known!.visits === 1 ? "visit" : "visits"}</i></span>
            : <span className={cx("a2-rush__chip", `a2-rush__chip--${f.type}`)}>{TYPE_LABEL[f.type as CustomerType] ?? "Local"}</span>}
        </div>
        {known?.note && <p className="a2-reg__last">Last time: {known.note.charAt(0).toLowerCase()}{known.note.slice(1)}</p>}
        <p className="a2-reg__habit">{HABIT[f.type] ?? HABIT.regular}{goods.length > 0 ? ` Bought on ${f.bought} of ${f.visits} ${f.visits === 1 ? "visit" : "visits"}.` : ""}</p>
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
export function Regulars({ book }: { /** the town's book of this shop's regulars (GET /shop/front): who comes back, and how they feel */ book?: Regular[] }) {
  const mem = useShopMemory();
  const [open, setOpen] = useState(false);
  const byName = new Map((book ?? []).map((r) => [r.name, r]));
  const rank = (n: string) => ({ fond: 3, warm: 2, new: 1, wary: 0 }[byName.get(n)?.standing ?? "new"]);
  // someone the town's book knows and this device has not seen a purse for still belongs in the book
  const fromBook: FolkNote[] = (book ?? []).filter((r) => !mem.folk[r.name]).map((r) => ({ name: r.name, portrait: r.portrait, type: TOWNSFOLK.find((t) => t.name === r.name)?.type ?? "regular", visits: r.visits, bought: r.visits, lastDay: r.last_day ?? 0, goods: {} }));
  const met = [...Object.values(mem.folk), ...fromBook].sort((a, b) => rank(b.name) - rank(a.name) || b.visits - a.visits || a.name.localeCompare(b.name));
  if (!met.length) return null;
  const friends = (book ?? []).filter((r) => r.standing === "fond" || r.standing === "warm").length;
  const known = new Set(met.map((f) => f.name));
  const strangers = TOWNSFOLK.filter((t) => !known.has(t.name));
  const total = met.length + strangers.length;
  return (
    <>
      <button type="button" className="a2-reg" onClick={() => { sfx.play("page"); setOpen(true); }} aria-label={`Your regulars: ${met.length} of ${total} met. Open the book.`}>
        <span className="a2-reg__head">
          <span className="a2-shoplabel">Your regulars</span>
          <span className="a2-small">{friends > 0 ? <><b>{friends}</b> {friends === 1 ? "comes" : "come"} back. </> : null}<b>{met.length}</b> of {total} met</span>
        </span>
        <span className="a2-reg__faces" aria-hidden>
          {met.slice(0, 7).map((f) => <span key={f.name} className={cx("a2-reg__face", byName.get(f.name) && `is-${byName.get(f.name)!.standing}`)}><Portrait name={f.name} src={portraitUrl(f.portrait)} size={34} /></span>)}
          {strangers.slice(0, Math.max(0, 8 - Math.min(7, met.length))).map((t) => <span key={t.name} className="a2-reg__ghost"><Portrait name={t.name} src={portraitUrl(t.portrait)} size={34} /></span>)}
          <Icon.chevron />
        </span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Your regulars" label="Your regulars"
             sub="What each rush has shown you about the street"
             icon={<img src="/assets/ui/icon_book.png" alt="" width={44} height={44} />}>
        <div className="a2-reg__book">
          {met.map((f) => <Entry key={f.name} f={f} known={byName.get(f.name)} />)}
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
