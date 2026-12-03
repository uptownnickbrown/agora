/* Caravan Camp: today's visitor, and in week 1 the trade route.

   The visitor is a conversation (Parley.tsx) when the server speaks it
   (S/design/CARAVAN_API.md: their_offer, talk, stances). A server that only
   knows the old three-guess haggle gets the screen it always had (Haggle.tsx),
   so nothing breaks while the backends catch up. */
import React, { useEffect, useState } from "react";
import { Paper } from "../../../ui";
import { GrandOrderCard } from "./GrandOrder";
import type { GrandOrder } from "./types";
import { useGame } from "../../store";
import { PlaceScene } from "../PlaceScene";
import { useLoad } from "../guild/hooks";
import "../guild/guild.css";
import "./caravan.css";
import { loadVisitor } from "./api";
import { HaggleClassic } from "./Haggle";
import { Parley } from "./Parley";
import { Route } from "./Route";
import { useWarsPulse } from "../guild/WarsPulse";

function Visitor() {
  const visit = useLoad(loadVisitor, []);
  const d = visit.data;
  // The week's grand order lives above the visitor and answers to its own buttons.
  const [order, setOrder] = useState<GrandOrder | null>(null);
  useEffect(() => { if (d) setOrder(d.order); }, [d]);
  if (visit.error && !d) return null;   // a world with no visitor today: nothing to show
  if (!d) return <div className="a2-gh-skel" style={{ height: 420 }} />;
  return (
    <div className="a2-cv-stack">
      {order && <GrandOrderCard order={order} onChange={setOrder} />}
      {d.parley ? <Parley first={d.parley} /> : d.classic ? <HaggleClassic first={d.classic} /> : (
        <Paper tone="solid" className="a2-cv-empty">
          <img src="/assets/ui/icon_camel.png" alt="" />
          <div><b>The camp is quiet</b><span>Today's travellers have been and gone. A new face rides in at dawn.</span></div>
        </Paper>
      )}
    </div>
  );
}

export function Caravan() {
  useWarsPulse();
  const week1 = useGame((s) => s.state?.world.week === 1 || s.state?.world.state === "onboarding");
  return (
    <PlaceScene place="caravan" className="a2-cv-place" sub={week1 ? "A trade route is leaving, and a traveller wants a word." : undefined}>
      <div className={week1 ? "a2-cv-cols" : undefined}>
        <Visitor />
        {week1 && <Route />}
      </div>
    </PlaceScene>
  );
}
