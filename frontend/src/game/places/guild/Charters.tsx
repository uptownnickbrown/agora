/* Charters: Crown licences (week 5) and compacts (week 7). Each shows an
   honest "opens in week N" card until its week arrives. */
import React, { useState } from "react";
import { Btn, Field, GoodIcon, Paper, Portrait, Sheet, Stepper, Tag, cx, Eyebrow } from "../../../ui";
import { fx, haptic, sfx } from "../../../juice";
import { game, useGame } from "../../store";
import { Licences, LICENCE_WEEK } from "../ring/Licences";
import { getCompacts } from "./data";
import { useLoad } from "./hooks";
import { Gate } from "./parts";
import { say, source } from "./source";
import type { Compact } from "./types";
import { goodName, KIND_BLURB, KIND_LABEL } from "./words";

export const COMPACT_WEEK = 7;

export function Charters() {
  const week = useGame((s) => s.state?.world.week ?? 1);
  return (
    <>
      <div className="a2-gh__head"><div><h3>Crown licences</h3><p className="a2-gh__lede">Sealed bids for the right to make a scarce good.</p></div></div>
      {week >= LICENCE_WEEK
        ? <Licences />
        : <Gate art="/assets/events/auction.png" title="The Crown has not posted a licence yet" week={LICENCE_WEEK} now={week}>
            In week {LICENCE_WEEK} the Crown auctions licences for a scarce good. You will write one number on a card and seal it, and nobody sees the others until the bell.
          </Gate>}
      <Compacts week={week} />
    </>
  );
}

function termsOf(c: Compact): { good?: string; price?: number; rest: string } {
  const t = c.terms ?? {};
  const rest = Object.entries(t).filter(([k]) => k !== "good" && k !== "price").map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`).join(", ");
  return { good: typeof t.good === "string" ? t.good : undefined, price: typeof t.price === "number" ? t.price : undefined, rest };
}

function Compacts({ week }: { week: number }) {
  const me = useGame((s) => s.state?.player.merchant ?? "");
  const goods = useGame((s) => s.state?.goods ?? []);
  const list = useLoad(getCompacts, []);
  const [ask, setAsk] = useState<{ c: Compact; join: boolean } | null>(null);
  const [found, setFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const open = week >= COMPACT_WEEK;

  async function act(path: string, join: boolean) {
    setBusy(true);
    try {
      await source().post(path);
      sfx.play(join ? "stamp" : "page"); haptic(join ? "heavy" : "tick");
      game().notify({ message: join ? "Signed. Everyone can see your name on it." : "You stepped back. The town will notice.", tone: join ? "good" : "info" });
      setAsk(null); list.reload();
    } catch (e) { setAsk(null); game().notify(say(e), true); }
    setBusy(false);
  }

  return (
    <>
      <div className="a2-gh__head" style={{ marginTop: 6 }}><div><h3>Compacts</h3><p className="a2-gh__lede">Written promises between merchants. Everyone can read the terms, and nobody can force you to keep them.</p></div>
        {open && <Btn size="sm" variant="gold" onClick={() => setFound(true)}>Found a compact</Btn>}
      </div>
      {!open && !(list.data ?? []).length && (
        <Gate art="/assets/events/charter.png" title="No compacts can be signed yet" week={COMPACT_WEEK} now={week}>
          In week {COMPACT_WEEK} merchants may write compacts: a price everyone promises to hold. They work beautifully right up until somebody sells a copper cheaper.
        </Gate>
      )}
      {open && list.data && !list.data.length && (
        <Paper tone="solid"><p className="a2-body" style={{ margin: 0 }}>No compacts yet. Found one, and see who dares to sign.</p></Paper>
      )}
      <div className="a2-gh__grid2">
        {(list.data ?? []).map((c) => {
          const signed = c.members.includes(me), dead = c.dissolvedDay != null;
          const t = termsOf(c);
          return (
            <Paper key={c.id} tone="solid" className={cx("a2-gh-compact", dead && "is-dead")}>
              <div className="a2-row" style={{ gap: 8, justifyContent: "space-between" }}>
                <Tag tone={dead ? "terra" : "gold"}>{dead ? "Dissolved" : KIND_LABEL[c.kind] ?? "Compact"}</Tag>
                {signed && !dead && <Tag tone="forest">You signed</Tag>}
              </div>
              <h4>{c.name}</h4>
              <div className="a2-gh-compact__terms">
                {t.good && <GoodIcon good={t.good} size={32} />}
                <span>{t.good && t.price != null ? <>Hold <b>{goodName(t.good)}</b> at <b>{t.price} coppers</b></> : t.rest || KIND_BLURB[c.kind] || "Terms agreed in the open."}</span>
              </div>
              <div className="a2-gh-sigs">
                {c.members.map((m) => <span key={m} className={cx("a2-gh-sig", m === me && "is-you")}><Portrait name={m} size={22} />{m === me ? "You" : m}</span>)}
                {!c.members.length && <span className="a2-small">No signatures left.</span>}
              </div>
              {!dead && (signed
                ? <Btn size="sm" variant="ghost" onClick={() => setAsk({ c, join: false })}>Step back</Btn>
                : <Btn size="sm" onClick={() => setAsk({ c, join: true })}>Sign it</Btn>)}
            </Paper>
          );
        })}
      </div>

      <Sheet open={!!ask} onClose={() => !busy && setAsk(null)} title={ask?.join ? "Sign this compact?" : "Step back from it?"} sub={ask?.c.name}
             footer={ask && <div className="a2-col" style={{ gap: 8 }}>
               <Btn variant={ask.join ? "gold" : "terra"} block busy={busy} onClick={() => act(`/compacts/${ask.c.id}/${ask.join ? "join" : "leave"}`, ask.join)}>{ask.join ? "Put my name to it" : "Step back"}</Btn>
               <Btn variant="ghost" block onClick={() => setAsk(null)}>Not now</Btn></div>}>
        <p className="a2-body" style={{ margin: 0 }}>
          {ask?.join
            ? "Your name goes on the list where the whole class can read it. Nothing makes you keep to the terms, and everybody knows that, including the others who signed."
            : "Your name comes off the list. The others will see it, and the Crier may well mention it."}
        </p>
      </Sheet>
      <FoundSheet open={found} onClose={() => setFound(false)} goods={goods} done={() => { setFound(false); list.reload(); }} />
    </>
  );
}

function FoundSheet({ open, onClose, goods, done }: { open: boolean; onClose: () => void; goods: { id: string; name: string; license_required: boolean }[]; done: () => void }) {
  const [name, setName] = useState("");
  const [good, setGood] = useState("");
  const [price, setPrice] = useState(80);
  const [busy, setBusy] = useState(false);
  const pick = good || goods.find((g) => !g.license_required)?.id || "";
  const ok = name.trim().length >= 3 && pick;
  async function go() {
    setBusy(true);
    try {
      await source().post("/compacts", { name: name.trim(), kind: "price_accord", terms: { good: pick, price } });
      sfx.play("stamp"); haptic("heavy");
      game().notify({ message: "Compact founded. The Crier is watching.", tone: "good" });
      setName(""); done();
    } catch (e) { game().notify(say(e), true); }
    setBusy(false);
  }
  return (
    <Sheet open={open} onClose={() => !busy && onClose()} title="Found a compact" sub="A price accord: everyone who signs promises to hold one price."
           footer={<Btn variant="gold" block busy={busy} disabled={!ok} onClick={go}>Found it and sign first</Btn>}>
      <div className="a2-gh-form">
        <div><Field label="Name it" placeholder="The Honest Loaf Accord" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></div>
        <div>
          <label className="cap">The good</label>
          <div className="a2-gh-goods">
            {goods.filter((g) => !g.license_required).map((g) => (
              <button key={g.id} type="button" className={cx("a2-gh-goodpick", g.id === pick && "is-on")} onClick={() => { sfx.play("tick"); setGood(g.id); }}>
                <GoodIcon good={g.id} size={34} />{g.name}
              </button>
            ))}
          </div>
        </div>
        <div><label className="cap">The price to hold</label><Stepper value={price} onChange={setPrice} min={1} max={5000} step={price >= 500 ? 25 : price >= 100 ? 5 : 1} coin block label="Price to hold" /></div>
      </div>
    </Sheet>
  );
}
