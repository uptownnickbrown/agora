/* The Workshop in the Lab: every room in every stage of a merchant's life, on
   fixtures, with the mock server answering the buttons (so hold the pad, make
   a loaf, build a mill: it all works with no backend).

     /src/game/places/workshop/lab.html?scenario=tycoon&wk=works   one full-page harness
     <WorkshopLabSection />                                         the gallery section (drop into Lab.tsx)

   scenario: fresh | mid | tycoon | spent | drought | rains | bumper | leased | thin      wk: fields | bench | works | kitchen      eaten: 0 | 1 | 2 */
import React, { useEffect, useState } from "react";
import type { Me } from "../../../api";
import { FxLayer } from "../../../juice";
import { Eyebrow } from "../../../ui";
import { FIXTURE_WID, fixtureSignals } from "../../fixtures";
import { GameShell, useA2Ground } from "../../Game";
import { PLACES } from "../../places";
import { useGame } from "../../store";
import { resetMock } from "./mock";
import { scenarioState, SCENARIOS, WorkshopScenario } from "./fixtures";
import { Workshop } from "./Workshop";
import "../../../styles/base.css";
import "../../game.css";

const ME: Me = { user_id: "fixture-user", email: "maya@agora-u.edu", display_name: "Maya Okafor", is_instructor: false, is_admin: false, worlds: [] };
const VIEWS = { ...Object.fromEntries(PLACES.map((p) => [p.id, () => null])), workshop: Workshop } as unknown as React.ComponentProps<typeof GameShell>["views"];

export const LAB_URL = "/src/game/places/workshop/lab.html";

/** The shell standing in the workshop, on one of the fixture merchants. */
export function WorkshopLabPage() {
  const [ready, setReady] = useState(false);
  useA2Ground(true);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const sc = (q.get("scenario") as WorkshopScenario) in SCENARIOS ? (q.get("scenario") as WorkshopScenario) : "mid";
    resetMock(Number(q.get("eaten")) || 0);
    useGame.setState({
      wid: FIXTURE_WID, status: "ready", offline: true, state: scenarioState(sc),
      signals: { ...fixtureSignals, loadedAt: Date.now() }, place: "workshop", from: null, crierSeenDay: 22, moments: [],
      refresh: async () => useGame.getState().state,
      refreshSignals: async () => {},
      checkDawn: async () => false,
    });
    setReady(true);
  }, []);
  if (!ready) return null;
  return <><GameShell me={ME} onLeave={() => { location.href = "/?lab"; }} views={VIEWS} /><FxLayer /></>;
}

const SHOTS: { label: string; q: string }[] = [
  { label: "Fields, a first morning", q: "scenario=fresh&wk=fields" },
  { label: "Fields, mid-course", q: "scenario=mid&wk=fields" },
  { label: "Fields in a dry spell", q: "scenario=drought&wk=fields" },
  { label: "Works in a dry spell", q: "scenario=drought&wk=works" },
  { label: "The morning the drought broke", q: "scenario=rains&wk=fields" },
  { label: "A bumper season", q: "scenario=bumper&wk=fields" },
  { label: "Bench, mid-course", q: "scenario=mid&wk=bench" },
  { label: "Works, mid-course", q: "scenario=mid&wk=works" },
  { label: "Works, a late-game town of works", q: "scenario=tycoon&wk=works" },
  { label: "Bench, a tycoon's pack", q: "scenario=tycoon&wk=bench" },
  { label: "Kitchen", q: "scenario=mid&wk=kitchen" },
  { label: "Kitchen, both meals eaten", q: "scenario=mid&wk=kitchen&eaten=2" },
  { label: "Spent and skint", q: "scenario=spent&wk=works" },
  { label: "Works, rent so far on a Fine Front", q: "scenario=leased&wk=works" },
  { label: "Bench, a thin Market (no buyer, no stall)", q: "scenario=thin&wk=bench" },
  { label: "Fields, a thin Market (nobody buying ore)", q: "scenario=thin&wk=fields" },
];

/** A gallery block for Lab.tsx: phone-sized frames of each state. */
export function WorkshopLabSection() {
  return (
    <div className="a2-lab__frames">
      {SHOTS.map((s) => (
        <figure key={s.q} className="a2-lab__frame">
          <div style={{ width: 390 * 0.8, height: 844 * 0.8 }}>
            <iframe src={`${LAB_URL}?${s.q}`} title={s.label} width={390} height={844} loading="lazy" style={{ transform: "scale(.8)" }} />
          </div>
          <figcaption><Eyebrow>{s.label}</Eyebrow> <a href={`${LAB_URL}?${s.q}`} target="_blank" rel="noreferrer">open</a></figcaption>
        </figure>
      ))}
    </div>
  );
}
