/* PIP ASKS: a payback question built from the player's own build list, late
   in the term. One tap to answer, a note on the option picked if it was
   wrong, a free second go, then Pip's take. Nothing is graded and nothing
   leaves the device: it is a nudge to read the payback line before building.
   Answered (or waved off) once per world day. */
import React, { useState } from "react";
import { haptic, sfx } from "../../../juice";
import { Art, Btn, cx, Price } from "../../../ui";

export interface PipTrap { name: string; cost: number; net: number; pb: number; byBell: number }

const keyOf = (player: string, day: number) => `a2_wk_ask_${player}_${day}`;
const seen = (player: string, day: number) => {
  try { return !!localStorage.getItem(keyOf(player, day)); } catch { return false; }
};
const remember = (player: string, day: number) => {
  try { localStorage.setItem(keyOf(player, day), "1"); } catch { /* private window: ask again, no harm */ }
};

/** Round to something a person would say: 470 -> 470, 1,234 -> 1,230. */
const about = (n: number) => (n >= 1000 ? Math.round(n / 10) * 10 : Math.round(n));

export function PipAsks({ playerId, day, nights, trap, quick }: {
  playerId: string; day: number; nights: number; trap: PipTrap; quick: { name: string; pb: number } | null;
}) {
  const [gone, setGone] = useState(() => seen(playerId, day));
  const [picks, setPicks] = useState<string[]>([]);
  if (gone) return null;

  const back = about(trap.byBell);
  const opts: { id: string; label: React.ReactNode; why: React.ReactNode }[] = [
    { id: "all", label: <>All <Price value={trap.cost} /> and more</>,
      why: <>At about {trap.net} a night it needs {trap.pb} nights to make {trap.cost.toLocaleString()}, and the term has {nights}.</> },
    { id: "some", label: <>About <Price value={back} /></>, why: null },
    { id: "none", label: <>Nothing until it is paid off</>,
      why: <>A works pays its way every night it runs, not in one lump at the end. {nights} nights of about {trap.net} is about {back.toLocaleString()}.</> },
  ];
  const right = picks.includes("some");
  const done = right || picks.length >= 2;
  const lastWrong = !right && picks.length > 0 ? opts.find((o) => o.id === picks[picks.length - 1]) : null;

  const pick = (id: string) => {
    if (done || picks.includes(id)) return;
    const next = [...picks, id];
    setPicks(next);
    if (id === "some") { sfx.play("success"); haptic("success"); }
    else { sfx.play("deny"); haptic("error"); }
    if (id === "some" || next.length >= 2) remember(playerId, day);
  };
  const close = () => { remember(playerId, day); setGone(true); };

  return (
    <section className={cx("a2-wk-ask", done && "is-done")} aria-label="Pip asks">
      <Art src={done ? (right ? "/assets/pip/pip_celebrating.png" : "/assets/pip/pip_ledger.png") : "/assets/pip/pip_thinking.png"} className="a2-wk-ask__pip" />
      <div className="a2-wk-ask__body">
        <p className="a2-wk-ask__q">
          <b>Pip asks.</b> A {trap.name} costs <Price value={trap.cost} /> and would add about <Price value={trap.net} /> a night.
          With {nights} {nights === 1 ? "night" : "nights"} left, how much of the {trap.cost.toLocaleString()} comes back to your purse before the final bell?
        </p>
        <div className="a2-wk-ask__opts" role="group" aria-label="Your answer">
          {opts.map((o) => {
            const picked = picks.includes(o.id);
            return (
              <button key={o.id} type="button" disabled={done && !picked && o.id !== "some"}
                      className={cx("a2-wk-ask__opt", picked && (o.id === "some" ? "is-right" : "is-wrong"), done && o.id === "some" && "is-right")}
                      onClick={() => pick(o.id)}>
                {o.label}
              </button>
            );
          })}
        </div>
        {lastWrong && !done && (
          <p className="a2-wk-ask__why"><b>Why not that one?</b> {lastWrong.why} Have another go.</p>
        )}
        {done && (
          <p className="a2-wk-ask__take">
            {right ? <b>Right. </b> : <><b>Why not that one?</b> {lastWrong?.why} </>}
            About {back.toLocaleString()} of the {trap.cost.toLocaleString()} comes back. Payback is the cost over what it earns a night:
            {" "}{trap.cost.toLocaleString()} over {trap.net} is {trap.pb} nights, and the term has {nights}. The board still counts the {trap.name.toLowerCase()} at
            what you paid, so your worth would not drop, but the rest of those coppers would stay in the bricks.
            {quick ? <> This late, build what pays back in fewer nights than are left: the {quick.name} does it in about {quick.pb}.</> : <> Nothing on the list pays back in time tonight, so those coppers may do more on a shelf.</>}
          </p>
        )}
        <div className="a2-wk-ask__foot">
          <Btn size="sm" variant={done ? "paper" : "ghost"} onClick={close}>{done ? "Thanks, Pip" : "Not now"}</Btn>
        </div>
      </div>
    </section>
  );
}
