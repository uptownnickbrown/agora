/* Caravan Camp: today's visitor haggle, and in week 1 the trade route. */
import React from "react";
import { useGame } from "../../store";
import { PlaceScene } from "../PlaceScene";
import "../guild/guild.css";
import "./caravan.css";
import { Haggle } from "./Haggle";
import { Route } from "./Route";

export function Caravan() {
  const week1 = useGame((s) => s.state?.world.week === 1 || s.state?.world.state === "onboarding");
  return (
    <PlaceScene place="caravan" className="a2-cv-place" sub={week1 ? "A trade route is leaving, and a traveller wants a word." : undefined}>
      <div className={week1 ? "a2-cv-cols" : undefined}>
        <Haggle />
        {week1 && <Route />}
      </div>
    </PlaceScene>
  );
}
