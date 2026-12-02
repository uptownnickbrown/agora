/* Caravan Camp: today's visitor, and in week 1 the trade route.

   The visitor is a conversation (Parley.tsx) when the server speaks it
   (S/design/CARAVAN_API.md: their_offer, talk, stances). A server that only
   knows the old three-guess haggle gets the screen it always had (Haggle.tsx),
   so nothing breaks while the backends catch up. */
import React from "react";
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
  if (visit.error && !d) return null;   // a world with no visitor today: nothing to show
  if (!d) return <div className="a2-gh-skel" style={{ height: 420 }} />;
  return d.parley ? <Parley first={d.parley} /> : <HaggleClassic first={d.classic} />;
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
