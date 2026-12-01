/* The Auction Ring. The bell is a toy you can ring any day; under it sits a
   countdown to the Crown's next licence auction. When a licence is posted
   (week 5 on) the sealed-bid cards lead; on every other day the practice lot
   does, and the last auction's winners stay on show once there are any. */
import React, { useRef, useState } from "react";
import { Paper } from "../../../ui";
import { fx, haptic, sfx } from "../../../juice";
import { useGame } from "../../store";
import { PlaceScene } from "../PlaceScene";
import "../guild/guild.css";
import { Licences, LICENCE_WEEK } from "./Licences";
import { PracticeLot } from "./Practice";
import "./ring.css";

/** template.py: the Crown opens its two Glowdye auctions on these world days (week 5, days 1 and 5). */
const AUCTION_DAYS = [(LICENCE_WEEK - 1) * 7 + 1, (LICENCE_WEEK - 1) * 7 + 5];

const SAYS = [
  "Dong! Madam Gavel looks up. \"Not yet, dear. But I like the enthusiasm.\"",
  "Steady on. The auctioneer is still polishing the gavel.",
  "Ding. That was only a practice one.",
  "The pigeons have seen this bell. They are unimpressed.",
  "Half the square just checked their purses.",
];

export function Ring() {
  const week = useGame((s) => s.state?.world.week ?? 1);
  const day = useGame((s) => s.state?.world.day ?? 0);
  const [ringing, setRinging] = useState(false);
  const [n, setN] = useState(0);
  const timer = useRef<number | null>(null);
  const spot = useRef<HTMLButtonElement>(null);
  const open = week >= LICENCE_WEEK;
  const next = AUCTION_DAYS.find((d) => d > day) ?? null;
  const days = next == null ? null : next - day;

  function tug() {
    sfx.play("bell"); haptic("heavy");
    fx.ring({ at: spot.current }); fx.floatText({ at: spot.current, text: "Dong!", tone: "note" });
    setRinging(false);
    requestAnimationFrame(() => setRinging(true));
    setN((v) => v + 1);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setRinging(false), 1300);
  }

  const cap = days != null
    ? { b: open ? "The next licence goes under the bell" : "The Crown's first licence goes under the bell", s: days === 1 ? "tomorrow" : `in ${days} days` }
    : { b: "The Crown has sold its licences", s: "The bell still rings for practice." };

  return (
    <PlaceScene place="ring" className="a2-rg-place" sub={open ? "Sealed bids for the Crown's licences." : days != null ? `The bell rings ${cap.s}.` : undefined}>
      <div className="a2-rg-door">
        <div className="a2-rg-door__stage">
          <div className="a2-rg-stage" style={{ backgroundImage: "url(/assets/scenes/auction_ring.webp)" }}>
            <button type="button" ref={spot} className={`a2-rg-spot${ringing ? " is-ringing" : ""}`} onClick={tug} aria-label="Ring the bell"><i /><i /><i /></button>
            {n === 0 && <span className="a2-rg-hint" aria-hidden="true">Tap the bell</span>}
            <div className="a2-rg-stage__cap">
              <div className="a2-grow"><b>{cap.b}</b><span>{cap.s === "tomorrow" || days == null ? cap.s : `${cap.s}, on day ${next}`}</span></div>
              {days != null && <div className="a2-rg-count" role="img" aria-label={`${days} days to go`}><b>{days}</b><small>{days === 1 ? "day" : "days"}</small></div>}
            </div>
          </div>
          <div className="a2-rg-says" aria-live="polite">{n > 0 ? SAYS[(n - 1) % SAYS.length] : " "}</div>
          {open && <Licences />}
        </div>
        <div className="a2-gh__pane a2-rg-door__side">
          <PracticeLot />
          {!open && (
            <Paper tone="solid">
              <h3 className="a2-rg-h">When the bell rings for real</h3>
              <ol className="a2-rg-how">
                <li><span>1</span><span>The Crier says which scarce good the Crown is licensing, and how many licences there are.</span></li>
                <li><span>2</span><span>You write one number on a card and seal it. You can change it until the bell.</span></li>
                <li><span>3</span><span>At the bell every bid is read out, top to bottom. The highest win and pay exactly what they wrote.</span></li>
              </ol>
            </Paper>
          )}
        </div>
      </div>
    </PlaceScene>
  );
}
