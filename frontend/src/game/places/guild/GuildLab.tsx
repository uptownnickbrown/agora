/* The Guild Hall, Tavern, Caravan and Auction Ring in the Lab, on a pretend
   world that lives in memory (guild/mock.ts), so every button works.

     /src/game/places/guild/lab.html?place=guild&room=errands&errands=ready      one full-page harness
     <GuildLabSection />                                                        the gallery block (drop into Lab.tsx)

   place:    guild | tavern | caravan | ring           week=1..7 (default 4)
   guild:    room=standing|houses|standings|errands|books|charters
             renown=N  coins=N  loan=N  errands=none|partial|ready|claimed  low=1 (you sit outside the top twenty)
             auction=none|open|bid|results  compacts=1
   tavern:   puzzle=fresh|mid|solved|lost   classResult=1
   caravan:  visit=buys|sells|done|walked   route=fresh|done (week=1 shows the route)
   any:      lag=ms (slow network) */
import React, { useEffect, useState } from "react";
import type { Me } from "../../../api";
import { FxLayer } from "../../../juice";
import { Eyebrow } from "../../../ui";
import { FIXTURE_WID, fixtureSignals } from "../../fixtures";
import { GameShell, useA2Ground } from "../../Game";
import { PLACES } from "../../places";
import { useGame } from "../../store";
import { makeMock, mockState, MockOpts } from "./mock";
import { setSource } from "./source";
import { Guild } from "./Guild";
import { Tavern } from "../tavern/Tavern";
import { Caravan } from "../caravan";
import { Ring } from "../ring";
import "../../../styles/base.css";
import "../../game.css";

const ME: Me = { user_id: "fixture-user", email: "maya@agora-u.edu", display_name: "Maya Okafor", is_instructor: false, is_admin: false, worlds: [] };
export const GUILD_LAB_URL = "/src/game/places/guild/lab.html";

const oneOf = <T extends string>(v: string | null, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);

export function GuildLabPage() {
  const [views, setViews] = useState<React.ComponentProps<typeof GameShell>["views"] | null>(null);
  useA2Ground(true);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const place = oneOf(q.get("place"), ["guild", "tavern", "caravan", "ring"] as const, "guild");
    const week = Number(q.get("week")) || (place === "ring" ? 4 : 6);
    const o: MockOpts = {
      renown: q.has("renown") ? Number(q.get("renown")) : undefined, coins: q.has("coins") ? Number(q.get("coins")) : undefined,
      loan: Number(q.get("loan")) || 0,
      errands: oneOf(q.get("errands"), ["none", "partial", "ready", "claimed"] as const, "partial"),
      auction: oneOf(q.get("auction"), ["none", "open", "bid", "results"] as const, week >= 5 ? "open" : "none"),
      compacts: q.get("compacts") === "1",
      visit: oneOf(q.get("visit"), ["buys", "sells", "done", "walked", "none"] as const, "buys"),
      route: oneOf(q.get("route"), ["fresh", "done"] as const, "fresh"),
      puzzle: oneOf(q.get("puzzle"), ["fresh", "mid", "solved", "lost"] as const, "fresh"),
      classResult: q.get("classResult") === "1", low: q.get("low") === "1", lag: q.has("lag") ? Number(q.get("lag")) : undefined,
    };
    setSource(makeMock(o));
    useGame.setState({
      wid: FIXTURE_WID, status: "ready", offline: true, state: mockState(o, week),
      signals: { ...fixtureSignals, loadedAt: Date.now() }, place, from: null, crierSeenDay: 22, moments: [],
      params: q.get("room") ? { room: q.get("room")! } : {},
      refresh: async () => useGame.getState().state,
      refreshSignals: async () => {},
      checkDawn: async () => false,
    });
    const Screen = { guild: Guild, tavern: Tavern, caravan: Caravan, ring: Ring }[place];
    setViews({ ...Object.fromEntries(PLACES.map((p) => [p.id, () => null])), [place]: Screen } as any);
  }, []);
  if (!views) return null;
  return <><GameShell me={ME} onLeave={() => { location.href = "/?lab"; }} views={views} /><FxLayer /></>;
}

const SHOTS: { label: string; q: string }[] = [
  { label: "Guild: your standing, a Trader", q: "place=guild&renown=710" },
  { label: "Guild: a brand-new Peddler", q: "place=guild&renown=0&coins=120" },
  { label: "Guild: the Houses", q: "place=guild&room=houses" },
  { label: "Guild: the Standings", q: "place=guild&room=standings" },
  { label: "Guild: Standings, you outside the top twenty", q: "place=guild&room=standings&low=1" },
  { label: "Guild: errands, mid-day", q: "place=guild&room=errands&errands=partial" },
  { label: "Guild: errands done, chest waiting", q: "place=guild&room=errands&errands=ready" },
  { label: "Guild: chest opened", q: "place=guild&room=errands&errands=claimed" },
  { label: "Guild: the books, comfortable", q: "place=guild&room=books" },
  { label: "Guild: the books, broke", q: "place=guild&room=books&coins=12" },
  { label: "Guild: the books, with a loan", q: "place=guild&room=books&coins=40&loan=118" },
  { label: "Guild: charters, week 4 (both gates)", q: "place=guild&room=charters&week=4" },
  { label: "Guild: charters, week 6 (licence open)", q: "place=guild&room=charters&week=6&auction=open" },
  { label: "Guild: charters, week 7 (compacts)", q: "place=guild&room=charters&week=7&auction=results&compacts=1" },
  { label: "Tavern: a fresh board", q: "place=tavern&puzzle=fresh" },
  { label: "Tavern: halfway", q: "place=tavern&puzzle=mid" },
  { label: "Tavern: solved", q: "place=tavern&puzzle=solved&classResult=1" },
  { label: "Tavern: the ledger closed", q: "place=tavern&puzzle=lost" },
  { label: "Caravan: a visitor who buys", q: "place=caravan&visit=buys" },
  { label: "Caravan: a visitor who sells", q: "place=caravan&visit=sells" },
  { label: "Caravan: deal struck", q: "place=caravan&visit=done" },
  { label: "Caravan: they walked", q: "place=caravan&visit=walked" },
  { label: "Caravan: week 1 trade route", q: "place=caravan&week=1&visit=buys" },
  { label: "Caravan: route complete", q: "place=caravan&week=1&route=done&visit=done" },
  { label: "Ring: the bell rings in week 5", q: "place=ring&week=3" },
  { label: "Ring: a sealed bid to place", q: "place=ring&week=5&auction=open" },
  { label: "Ring: bid sealed", q: "place=ring&week=5&auction=bid" },
  { label: "Ring: who bid what", q: "place=ring&week=6&auction=results" },
];

/** A gallery block for Lab.tsx: phone-sized frames of each state. */
export function GuildLabSection() {
  return (
    <div className="a2-lab__frames">
      {SHOTS.map((s) => (
        <figure key={s.q} className="a2-lab__frame">
          <div style={{ width: 390 * 0.8, height: 844 * 0.8 }}>
            <iframe src={`${GUILD_LAB_URL}?${s.q}`} title={s.label} width={390} height={844} loading="lazy" style={{ transform: "scale(.8)", transformOrigin: "0 0", border: 0 }} />
          </div>
          <figcaption><Eyebrow>{s.label}</Eyebrow> <a href={`${GUILD_LAB_URL}?${s.q}`} target="_blank" rel="noreferrer">open</a></figcaption>
        </figure>
      ))}
    </div>
  );
}
