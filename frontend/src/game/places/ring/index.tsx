/* The Auction Ring. Before week 5 it is an honest, charming "the bell rings
   in week 5" card. From week 5 it hosts the Crown licence sealed bids. */
import React, { useRef, useState } from "react";
import { Btn, Paper } from "../../../ui";
import { fx, haptic, sfx } from "../../../juice";
import { useGame } from "../../store";
import { PlaceScene } from "../PlaceScene";
import { Gate } from "../guild/parts";
import "../guild/guild.css";
import { Licences, LICENCE_WEEK } from "./Licences";
import "./ring.css";

const SAYS = [
  "Not yet! Old Tam says the bell is for week 5.",
  "Steady on. The auctioneer is still polishing the gavel.",
  "Ding. That was only a practice one.",
  "The pigeons have seen this bell. They are unimpressed.",
];

export function Ring() {
  const week = useGame((s) => s.state?.world.week ?? 1);
  const go = useGame((s) => s.go);
  const [ringing, setRinging] = useState(false);
  const [n, setN] = useState(0);
  const timer = useRef<number | null>(null);
  const spot = useRef<HTMLButtonElement>(null);
  const open = week >= LICENCE_WEEK;

  function tug() {
    sfx.play("bell"); haptic("heavy");
    fx.ring({ at: spot.current }); fx.floatText({ at: spot.current, text: "Dong!", tone: "note" });
    setRinging(false);
    requestAnimationFrame(() => setRinging(true));
    setN((v) => v + 1);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setRinging(false), 1300);
  }

  return (
    <PlaceScene place="ring" sub={open ? "Sealed bids for the Crown's licences." : "The bell rings in week 5."}>
      {!open ? (
        <div className="a2-rg-door">
          <div>
            <div className="a2-rg-stage" style={{ backgroundImage: "url(/assets/scenes/auction_ring.webp)" }}>
              <button type="button" ref={spot} className={`a2-rg-spot${ringing ? " is-ringing" : ""}`} onClick={tug} aria-label="Tug the bell"><i /><i /><i /></button>
              {n === 0 && <span className="a2-rg-hint" aria-hidden="true">Tap the bell</span>}
              <div className="a2-rg-stage__cap"><b>The bell rings in week {LICENCE_WEEK}</b><span>{LICENCE_WEEK - week === 1 ? "Next week" : `${LICENCE_WEEK - week} weeks from now`}, the Crown sells its first licence.</span></div>
            </div>
            <div className="a2-rg-says" aria-live="polite" style={{ marginTop: 10 }}>{n > 0 ? SAYS[(n - 1) % SAYS.length] : " "}</div>
          </div>
          <div className="a2-gh__pane" style={{ gap: 12 }}>
            <Gate art="/assets/events/auction.png" title="What happens here" week={LICENCE_WEEK} now={week}>
              When the Crown posts a licence, the bell rings and you get one card and one number. The highest sealed bids win the right to make a scarce good, and winners pay exactly what they wrote.
            </Gate>
            <Paper tone="solid">
              <ol className="a2-rg-how">
                <li><span>1</span><span>The Crier announces which good is up for licence.</span></li>
                <li><span>2</span><span>You seal a bid. You can change it until the bell.</span></li>
                <li><span>3</span><span>At the bell the bids are read out, top to bottom, for everyone to see.</span></li>
              </ol>
            </Paper>
            <Btn variant="gold" block onClick={() => go("guild", { params: { room: "standings" } })}>Check the standings while you wait</Btn>
          </div>
        </div>
      ) : (
        <Licences />
      )}
    </PlaceScene>
  );
}
