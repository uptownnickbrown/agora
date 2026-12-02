/* The Caravan conversation in the Lab, on a pretend camp that lives in memory
   (mock.ts), so every reply, shake and walk works with no backend.

     /src/game/places/caravan/lab.html?who=sable&side=buys&at=open      one full-page harness
     <CaravanLabSection />                                              the gallery block (drop into Lab.tsx)

   who:     mirela | tam | sable | vex | alms
   side:    buys (they buy from you) | sells (they sell to you)
   at:      open | mid | tempted | insulted | thin (one patience left) | final (their last word)
            deal (silver tongue) | fair | soft | below (under the Market) | theywalk | youwalk
   memory:  hard | soft | fair | you_walked | they_walked     (a returning visitor)
   condition: dear | cheap                                    (a festival or a glut leans on their limit)
   order=offered|accepted|ready|filled|missed|declined  the weekly grand order   quiet=1  no visitor in camp   stake=1  lots sized to your rush
   held=N   you hold N of the good (fewer than they want blocks the haggle)
   coins=N  your purse           trader=1  a second visitor waits at the gate
   week=1   the trade route beside the visitor               classic=1  the old three-guess server
   lag=ms   a slow network */
import React, { useEffect, useState } from "react";
import type { Me } from "../../../api";
import { FxLayer } from "../../../juice";
import { Eyebrow } from "../../../ui";
import { FIXTURE_WID, fixtureSignals } from "../../fixtures";
import { GameShell, useA2Ground } from "../../Game";
import { PLACES } from "../../places";
import { useGame } from "../../store";
import { mockState } from "../guild/mock";
import { setSource } from "../guild/source";
import { Caravan } from "./index";
import { CaravanMockOpts, makeCaravanMock, Scene } from "./mock";
import type { PersonaId } from "./types";
import "../../../styles/base.css";
import "../../game.css";

const ME: Me = { user_id: "fixture-user", email: "maya@agora-u.edu", display_name: "Maya Okafor", is_instructor: false, is_admin: false, worlds: [] };
export const CARAVAN_LAB_URL = "/src/game/places/caravan/lab.html";

const oneOf = <T extends string>(v: string | null, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
const WHO = ["mirela", "tam", "sable", "vex", "alms"] as const;
const AT = ["open", "mid", "tempted", "insulted", "thin", "final", "deal", "fair", "soft", "below", "theywalk", "youwalk"] as const;

export function CaravanLabPage() {
  const [views, setViews] = useState<React.ComponentProps<typeof GameShell>["views"] | null>(null);
  useA2Ground(true);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const week = Number(q.get("week")) || 4;
    const o: CaravanMockOpts = {
      who: oneOf<PersonaId>(q.get("who"), WHO, "sable"),
      side: oneOf(q.get("side"), ["buys", "sells"] as const, "buys"),
      at: oneOf<Scene>(q.get("at"), AT, "open"),
      memory: q.has("memory") ? oneOf(q.get("memory"), ["hard", "soft", "fair", "you_walked", "they_walked"] as const, "hard") : undefined,
      condition: q.has("condition") ? oneOf(q.get("condition"), ["dear", "cheap"] as const, "dear") : undefined,
      held: q.has("held") ? Number(q.get("held")) : undefined,
      coins: q.has("coins") ? Number(q.get("coins")) : undefined,
      trader: q.get("trader") === "1", classic: q.get("classic") === "1",
      lag: q.has("lag") ? Number(q.get("lag")) : undefined,
      order: q.has("order") ? oneOf(q.get("order"), ["none", "offered", "accepted", "ready", "filled", "missed", "declined"] as const, "offered") : undefined,
      quiet: q.get("quiet") === "1", stake: q.get("stake") === "1",
      parlour: { route: oneOf(q.get("route"), ["fresh", "done"] as const, "fresh") },
    };
    // The world first, then the camp: the mock deals against the purse and the pack it finds.
    useGame.setState({
      wid: FIXTURE_WID, status: "ready", offline: true, state: mockState({ coins: o.coins, renown: o.trader ? 760 : 640 }, week),
      signals: { ...fixtureSignals, loadedAt: Date.now() }, place: "caravan", from: null, crierSeenDay: 22, moments: [], params: {},
      refresh: async () => useGame.getState().state,
      refreshSignals: async () => {},
      checkDawn: async () => false,
    });
    if (q.get("fresh") === "1") { try { Object.keys(localStorage).filter((k) => k.startsWith("a2_cv_book_")).forEach((k) => localStorage.removeItem(k)); } catch { /* private window */ } }
    setSource(makeCaravanMock(o));
    setViews({ ...Object.fromEntries(PLACES.map((p) => [p.id, () => null])), caravan: Caravan } as any);
  }, []);
  if (!views) return null;
  return <><GameShell me={ME} onLeave={() => { location.href = "/?lab"; }} views={views} /><FxLayer /></>;
}

export const CARAVAN_SHOTS: { label: string; q: string }[] = [
  { label: "Sable opens (she buys bread)", q: "who=sable&at=open" },
  { label: "Mirela opens, and remembers a hard bargain", q: "who=mirela&at=open&memory=hard" },
  { label: "Old Tam sells flour", q: "who=tam&side=sells&at=open" },
  { label: "Grandmother Vex, a festival on", q: "who=vex&at=open&condition=dear" },
  { label: "Brother Alms sells wood", q: "who=alms&side=sells&at=mid" },
  { label: "Two rounds in", q: "who=sable&at=mid" },
  { label: "Tempted: inside the limit", q: "who=mirela&at=tempted" },
  { label: "Insulted", q: "who=vex&at=insulted" },
  { label: "One patience left", q: "who=sable&at=thin" },
  { label: "Their last word", q: "who=tam&at=final" },
  { label: "You hold too few", q: "who=sable&at=open&held=2" },
  { label: "A lot the purse cannot cover", q: "who=mirela&side=sells&at=open&coins=180" },
  { label: "Deal: silver tongue", q: "who=sable&at=deal" },
  { label: "Deal: a fair split", q: "who=tam&at=fair" },
  { label: "Deal: folded early", q: "who=mirela&at=soft" },
  { label: "Deal under the Market", q: "who=vex&at=below" },
  { label: "Deal, buying from Alms", q: "who=alms&side=sells&at=fair" },
  { label: "They walked", q: "who=sable&at=theywalk" },
  { label: "You walked", q: "who=tam&at=youwalk" },
  { label: "A Trader: another traveller at the gate", q: "who=sable&at=deal&trader=1" },
  { label: "Grand order: Mirela wants 20 garments by tomorrow", q: "who=sable&at=open&order=offered&stake=1" },
  { label: "Grand order: accepted, 6 of 20 in the pack", q: "who=sable&at=deal&order=accepted&stake=1" },
  { label: "Grand order: the whole lot is ready", q: "who=sable&at=deal&order=ready&quiet=1&coins=1580" },
  { label: "Grand order: delivered", q: "who=sable&at=deal&order=filled&quiet=1" },
  { label: "Grand order: missed", q: "who=tam&at=open&order=missed" },
  { label: "Week 1: the route beside the visitor", q: "who=tam&at=open&week=1" },
  { label: "Week 1: waved off, and the route is still there (gold button)", q: "who=vex&side=sells&at=youwalk&week=1" },
  { label: "Selling to you: the lot at what stalls sell at, sized to your rush", q: "who=vex&side=sells&at=open&stake=1" },
  { label: "An old server: the three-guess haggle", q: "classic=1" },
];

/** A gallery block for Lab.tsx: phone-sized frames of each state. */
export function CaravanLabSection() {
  return (
    <div className="a2-lab__frames">
      {CARAVAN_SHOTS.map((s) => (
        <figure key={s.q} className="a2-lab__frame">
          <div style={{ width: 390 * 0.8, height: 844 * 0.8 }}>
            <iframe src={`${CARAVAN_LAB_URL}?${s.q}`} title={s.label} width={390} height={844} loading="lazy" style={{ transform: "scale(.8)", transformOrigin: "0 0", border: 0 }} />
          </div>
          <figcaption><Eyebrow>{s.label}</Eyebrow> <a href={`${CARAVAN_LAB_URL}?${s.q}`} target="_blank" rel="noreferrer">open</a></figcaption>
        </figure>
      ))}
    </div>
  );
}
