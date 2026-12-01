/* Market Square in the Lab: the board and the lanes at every stage of a
   course, on a pretend market that really deals (fixtures.ts), so the ruler,
   the big button, stalls, signs and Crown decrees can all be played with no
   backend. The town keeps trading by itself while you watch.

     /src/game/places/market/lab.html?scenario=late&good=bread&side=sell    one full-page harness
     <MarketLabSection />                                                    the gallery block (drop into Lab.tsx)

   scenario: fresh | mid | late | thin     good: any good id (omit for the board)     side: sell | buy
   view=curves opens on the staircase      alive=0 freezes the town (steady screenshots) */
import React, { useEffect, useState } from "react";
import type { Me } from "../../../api";
import { FxLayer } from "../../../juice";
import { Eyebrow } from "../../../ui";
import { FIXTURE_WID, fixtureSignals, fixtureState } from "../../fixtures";
import { GameShell, useA2Ground } from "../../Game";
import { PLACES } from "../../places";
import { useGame } from "../../store";
import { primeLane, setMarketSource } from "./data";
import { makeMockMarket, MARKET_SCENARIOS, MarketScenario } from "./fixtures";
import { Market } from "./index";
import "../../../styles/base.css";
import "../../game.css";

const ME: Me = { user_id: "fixture-user", email: "maya@agora-u.edu", display_name: "Maya Okafor", is_instructor: false, is_admin: false, worlds: [] };
const VIEWS = { ...Object.fromEntries(PLACES.map((p) => [p.id, () => null])), market: Market } as unknown as React.ComponentProps<typeof GameShell>["views"];

export const MARKET_LAB_URL = "/src/game/places/market/lab.html";

/** The shell standing in the market, on one of the pretend towns. */
export function MarketLabPage() {
  const [ready, setReady] = useState(false);
  useA2Ground(true);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const sc = ((q.get("scenario") ?? "") in MARKET_SCENARIOS ? q.get("scenario") : "mid") as MarketScenario;
    const side = q.get("side");
    const base = fixtureState();
    const mock = makeMockMarket(sc, {
      alive: q.get("alive") !== "0",
      onPurse: (coins, inventory) => {
        const s = useGame.getState().state;
        if (s) useGame.setState({ state: { ...s, player: { ...s.player, coins }, inventory } });
      },
    });
    setMarketSource(mock);
    primeLane(q.get("good"), side === "buy" || side === "sell" ? side : undefined, q.get("view") === "curves");
    useGame.setState({
      wid: FIXTURE_WID, status: "ready", offline: true,
      state: {
        ...base,
        world: { ...base.world, week: mock.setup.week, day: mock.setup.day, conditions: [], headline: null },
        player: { ...base.player, coins: mock.coins() },
        inventory: mock.held(), open_orders: [],
      } as typeof base,
      signals: { ...fixtureSignals, loadedAt: Date.now() }, place: "market", from: null, crierSeenDay: mock.setup.day, moments: [],
      refresh: async () => useGame.getState().state,
      refreshSignals: async () => {},
      checkDawn: async () => false,
    });
    setReady(true);
    return () => { mock.stop(); setMarketSource(null); };
  }, []);
  if (!ready) return null;
  return <><GameShell me={ME} onLeave={() => { location.href = "/?lab"; }} views={VIEWS} pip={null} /><FxLayer /></>;
}

const SHOTS: { label: string; q: string }[] = [
  { label: "Board, a first morning", q: "scenario=fresh" },
  { label: "First sale: 30 fleeces of wool", q: "scenario=fresh&good=wool" },
  { label: "Board, mid-course drought", q: "scenario=mid" },
  { label: "Bread lane with a stall of your own", q: "scenario=mid&good=bread" },
  { label: "See the curves", q: "scenario=mid&good=bread&view=curves" },
  { label: "Buying garments", q: "scenario=mid&good=garments&side=buy" },
  { label: "Board, late game", q: "scenario=late" },
  { label: "A price cap on bread", q: "scenario=late&good=bread" },
  { label: "Taxed tools, two stalls open", q: "scenario=late&good=tools" },
  { label: "Licensed glowdye", q: "scenario=late&good=glowdye&side=sell" },
  { label: "A price floor on grain", q: "scenario=late&good=grain&side=buy" },
  { label: "No stalls at all", q: "scenario=thin&good=bread" },
  { label: "Nobody buying", q: "scenario=thin&good=garments" },
];

/** A gallery block for Lab.tsx: phone-sized frames of each state. */
export function MarketLabSection() {
  return (
    <div className="a2-lab__frames">
      {SHOTS.map((s) => (
        <figure key={s.q} className="a2-lab__frame">
          <div style={{ width: 390 * 0.8, height: 844 * 0.8 }}>
            <iframe src={`${MARKET_LAB_URL}?${s.q}`} title={s.label} width={390} height={844} loading="lazy" style={{ transform: "scale(.8)" }} />
          </div>
          <figcaption><Eyebrow>{s.label}</Eyebrow> <a href={`${MARKET_LAB_URL}?${s.q}`} target="_blank" rel="noreferrer">open</a></figcaption>
        </figure>
      ))}
    </div>
  );
}
