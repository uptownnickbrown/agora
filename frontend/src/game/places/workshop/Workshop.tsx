/* WORKSHOP & FIELDS: gather, craft, run your works and eat, as play. One
   place, four rooms (Fields, Bench, Works, Kitchen) and Pip's tip on top.
   Prices and rules come from /market/board and /catalog (see data.tsx). */
import React, { useCallback, useState } from "react";
import { Art, Seg, useIsDesktop } from "../../../ui";
import { useGame } from "../../store";
import { PlaceScene } from "../PlaceScene";
import { Bench } from "./Bench";
import { WorkshopProvider, useW } from "./data";
import { Fields } from "./Fields";
import { Kitchen } from "./Kitchen";
import { Pack } from "./Pack";
import { Tip } from "./Tip";
import type { Tab } from "./types";
import { Works } from "./Works";
import "./workshop.css";

const SUB: Record<Tab, string> = {
  fields: "Work the land. Hold to spend effort.",
  bench: "Turn what you gathered into what sells.",
  works: "Buildings that earn while you sleep.",
  kitchen: "A bite to eat is five more effort.",
};

function Rooms() {
  const { catalog } = useW();
  const desktop = useIsDesktop();
  const offline = useGame((s) => s.offline);
  // the Lab can open a room directly (?wk=bench); a live world always starts in the fields
  const [tab, setTab] = useState<Tab>(() => {
    const t = offline ? new URLSearchParams(location.search).get("wk") : null;
    return t === "bench" || t === "works" || t === "kitchen" ? t : "fields";
  });
  const [aim, setAim] = useState<{ tab: Tab; good: string | null; n: number } | null>(null);
  const go = useCallback((t: Tab, good?: string) => { setTab(t); setAim({ tab: t, good: good ?? null, n: Date.now() }); }, []);
  return (
    <PlaceScene place="workshop" sub={SUB[tab]} className="a2-wk-scene">
      <div className="a2-wk">
        <Tip onPick={go} />
        <Seg<Tab> value={tab} onChange={(t) => go(t)} className="a2-wk-tabs"
                  options={[
                    { id: "fields", label: "Fields", icon: <Art src="/assets/ui/icon_basket.png" /> },
                    { id: "bench", label: "Bench", icon: <Art src="/assets/ui/icon_mallet.png" /> },
                    { id: "works", label: "Works", icon: <Art src="/assets/ui/icon_windmill.png" /> },
                    { id: "kitchen", label: "Kitchen", icon: <Art src="/assets/goods/bread.png" /> },
                  ]} />
        <div className="a2-wk-body">
          <div className="a2-wk-main" key={tab}>
            {tab === "fields" && <Fields pick={aim?.tab === "fields" ? aim.good : null} onTab={go} />}
            {tab === "bench" && <Bench focus={aim?.tab === "bench" ? aim.good : null} onTab={go} />}
            {tab === "works" && <Works onTab={go} />}
            {tab === "kitchen" && <Kitchen onTab={go} />}
          </div>
          {desktop && catalog && <aside className="a2-wk-side"><Pack /></aside>}
        </div>
      </div>
    </PlaceScene>
  );
}

export function Workshop() {
  const ready = useGame((s) => !!s.state);
  if (!ready) return null;
  return <WorkshopProvider><Rooms /></WorkshopProvider>;
}
