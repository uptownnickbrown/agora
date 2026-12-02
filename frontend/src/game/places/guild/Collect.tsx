/* "An errand is done": a finished errand scores for the house only once it is collected at the Guild Hall (fun5 guild
   #16), so every screen that can finish one says so where it was done. Reads state.errands.collectable; says nothing
   when there is nothing to collect. */
import React from "react";
import { Btn } from "../../../ui";
import { houseOf } from "../../model";
import { useGame } from "../../store";
import "./collect.css";

export function ErrandCollect() {
  const collectable = useGame((s) => s.state?.errands?.collectable ?? 0);
  const warsOn = useGame((s) => s.signals.wars?.status === "active");
  const houseShort = useGame((s) => houseOf(s.state)?.short ?? null);
  const go = useGame((s) => s.go);
  if (collectable <= 0) return null;
  return (
    <div className="a2-collect" role="status">
      <img src="/assets/ui/icon_banner.png" alt="" />
      <span className="a2-grow">{collectable === 1 ? "An errand is done." : `${collectable} errands are done.`} {warsOn && houseShort ? `Collect at the Guild Hall and it counts for House ${houseShort}.` : "Collect the renown at the Guild Hall."}</span>
      <Btn size="sm" onClick={() => go("guild")}>Guild Hall</Btn>
    </div>
  );
}
