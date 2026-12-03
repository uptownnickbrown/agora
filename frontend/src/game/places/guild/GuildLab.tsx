/* The Guild Hall, Tavern, Caravan and Auction Ring in the Lab, on a pretend
   world that lives in memory (guild/mock.ts), so every button works.

     /src/game/places/guild/lab.html?place=guild&room=errands&errands=ready      one full-page harness
     <GuildLabSection />                                                        the gallery block (drop into Lab.tsx)

   place:    guild | tavern | caravan | ring           week=1..7 (default 4)
   guild:    room=hall|standings|houses|honours|lighthouse|books (old names still land: errands -> the Hall's board, charters -> the books)
             wars=none|soon|active|met|last|over|won   project=none|unborn|open|near|funded|lit|failed|broke   honours=none|few|many
             patrons=none|empty|some|first|stone|lost (room=patrons; lost = somebody took First Patron from you)
             renown=N (3000+ is a Magnate, 3500+ has stars)  coins=N  loan=N  errands=none|partial|ready|claimed
             low=1 (you sit outside the top twenty)  long=1 (28-letter names)  day=N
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
// Lazy, so a half-built neighbour (another team's place) never breaks the Guild and Tavern Lab.
const Caravan = React.lazy(() => import("../caravan").then((m) => ({ default: m.Caravan })));
const Ring = React.lazy(() => import("../ring").then((m) => ({ default: m.Ring })));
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
      long: q.get("long") === "1", day: q.has("day") ? Number(q.get("day")) : undefined,
      wars: oneOf(q.get("wars"), ["none", "soon", "active", "met", "last", "over", "won", "tie"] as const, week >= 7 ? "active" : week === 6 ? "soon" : "none"),
      project: oneOf(q.get("project"), ["none", "unborn", "open", "near", "funded", "lit", "failed", "broke", "match", "matched"] as const, week >= 5 ? "open" : "unborn"),
      honours: oneOf(q.get("honours"), ["none", "few", "many"] as const, "few"),
      patrons: oneOf(q.get("patrons"), ["none", "empty", "some", "first", "stone", "lost"] as const, "some"),
    };
    // patrons=lost: this device remembers you holding the title, and somebody has since out-given you.
    try { if (o.patrons === "lost") localStorage.setItem(`a2_patron_held_${FIXTURE_WID}`, "3700"); else localStorage.removeItem(`a2_patron_held_${FIXTURE_WID}`); } catch { /* private window */ }
    if (o.day === undefined && week >= 6) o.day = week >= 7 ? 44 : 41;
    setSource(makeMock(o));
    useGame.setState({
      wid: FIXTURE_WID, status: "ready", offline: true, state: mockState(o, week),
      signals: { ...fixtureSignals, loadedAt: Date.now() }, place, from: null, crierSeenDay: 22, moments: [],
      params: q.get("room") ? { room: q.get("room")! } : {},
      refresh: async () => useGame.getState().state,
      refreshSignals: async () => {},
      checkDawn: async () => false,
    });
    const Lazy = (C: React.ComponentType) => () => <React.Suspense fallback={null}><C /></React.Suspense>;
    const Screen = { guild: Guild, tavern: Tavern, caravan: Lazy(Caravan), ring: Lazy(Ring) }[place];
    setViews({ ...Object.fromEntries(PLACES.map((p) => [p.id, () => null])), [place]: Screen } as any);
  }, []);
  if (!views) return null;
  return <><GameShell me={ME} onLeave={() => { location.href = "/?lab"; }} views={views} /><FxLayer /></>;
}

const SHOTS: { label: string; q: string }[] = [
  { label: "Guild: the Hall, a Trader mid-day", q: "place=guild&renown=710" },
  { label: "Guild: a brand-new Peddler", q: "place=guild&renown=0&coins=120&errands=none" },
  { label: "Guild: errands done, chest at the head of the board", q: "place=guild&errands=ready" },
  { label: "Guild: chest opened", q: "place=guild&errands=claimed" },
  { label: "Guild: a Magnate with two stars", q: "place=guild&renown=3720&errands=claimed" },
  { label: "Guild: the Houses, week 4", q: "place=guild&room=houses&week=4" },
  { label: "Guild: Houses, the Wars are coming", q: "place=guild&room=houses&week=6&wars=soon" },
  { label: "Guild: Market Wars, day 2", q: "place=guild&room=houses&week=7&wars=active" },
  { label: "Guild: Market Wars, objective met", q: "place=guild&room=houses&week=7&wars=met" },
  { label: "Guild: Market Wars, the final bell (lost)", q: "place=guild&room=houses&week=7&wars=over" },
  { label: "Guild: Market Wars, the final bell (won)", q: "place=guild&room=houses&week=7&wars=won" },
  { label: "Guild: Market Wars, a dead heat", q: "place=guild&room=houses&week=7&wars=tie" },
  { label: "Guild: the Hall during the Wars", q: "place=guild&week=7&wars=active&renown=2650" },
  { label: "Guild: Lighthouse, before week 5", q: "place=guild&room=lighthouse&week=4" },
  { label: "Guild: Lighthouse fund open", q: "place=guild&room=lighthouse&week=6&project=open" },
  { label: "Guild: Lighthouse nearly funded", q: "place=guild&room=lighthouse&week=6&project=near" },
  { label: "Guild: Lighthouse, purse empty", q: "place=guild&room=lighthouse&week=6&project=broke&coins=4" },
  { label: "Guild: Lighthouse, the last day (the Guild doubles every gift)", q: "place=guild&room=lighthouse&week=6&project=match&coins=900" },
  { label: "Guild: Lighthouse, finished with the Guild's match", q: "place=guild&room=lighthouse&week=6&project=matched" },
  { label: "Guild: Lighthouse funded", q: "place=guild&room=lighthouse&week=6&project=funded" },
  { label: "Guild: Lighthouse lit", q: "place=guild&room=lighthouse&week=7&project=lit&wars=over" },
  { label: "Guild: Lighthouse fund closed short", q: "place=guild&room=lighthouse&week=7&project=failed" },
  { label: "Guild: Patrons' Wall, bare brick and a purse that can afford the lamp", q: "place=guild&room=patrons&patrons=empty&coins=1500" },
  { label: "Guild: Patrons' Wall, saving for the bench", q: "place=guild&room=patrons&patrons=some&coins=2112" },
  { label: "Guild: Patrons' Wall, one endowment from the title", q: "place=guild&room=patrons&patrons=some&coins=9000&renown=2650" },
  { label: "Guild: Patrons' Wall, you are First Patron", q: "place=guild&room=patrons&patrons=first&coins=4000" },
  { label: "Guild: Patrons' Wall, the title has been taken from you", q: "place=guild&room=patrons&patrons=lost&coins=2600" },
  { label: "Guild: Patrons' Wall, a first lamp that would empty the purse", q: "place=guild&room=patrons&patrons=some&coins=2580" },
  { label: "Guild: Lighthouse, the slip after a gift (tap Put in)", q: "place=guild&room=lighthouse&week=6&project=open&coins=900" },
  { label: "Guild: Patrons' Wall, the statue stands and the stone grows", q: "place=guild&room=patrons&patrons=stone&coins=7400&renown=3100" },
  { label: "Guild: Honours, a few earned", q: "place=guild&room=honours" },
  { label: "Guild: Honours, most earned", q: "place=guild&room=honours&honours=many" },
  { label: "Guild: Honours on an older server", q: "place=guild&room=honours&honours=none" },
  { label: "Guild: the Standings", q: "place=guild&room=standings" },
  { label: "Guild: Standings with 28-letter names", q: "place=guild&room=standings&long=1" },
  { label: "Guild: the books, comfortable", q: "place=guild&room=books" },
  { label: "Guild: the books, broke", q: "place=guild&room=books&coins=12" },
  { label: "Guild: the books, with a loan", q: "place=guild&room=books&coins=40&loan=118" },
  { label: "Guild: charters, week 4 (both gates)", q: "place=guild&room=charters&week=4" },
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
  { label: "Ring: the practice lot, before week 5", q: "place=ring&week=3" },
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
