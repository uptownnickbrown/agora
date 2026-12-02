/* The Auction Ring in the Lab, on a pretend server whose clock really runs
   (ring/mock.ts), so the bell, the dial, the rivals, the grab and the reveal
   all play with no backend.

     /src/game/places/ring/lab.html?scene=lobby                 one full-page harness
     /src/game/places/ring/lab.html?gallery                     every state as a phone frame
     <RingLabSection />                                         the gallery block (drop into Lab.tsx)

   scene:    lobby (default) | fresh (first visit) | spent (bells rung) | quiet (world not trading) | none (server has no carts)
   cart:     buy | sell        a cart already on the clock when the page opens
   at:       ms since its bell (default 0)        freeze=1 holds the clock there (for screenshots)
   mine:     deals already made, price x qty, comma separated: mine=47x2
   stake=1 (a cart sized to your rush, townsfolk who can empty it)   rare=1 (rare goods)
   prize=soon|open|won|lost|gone (the weekly prize cart)   prizerun=1 (already on the clock; at= and freeze= apply)
   units=N   speed=K (stretch the step time)   norivals=1   stale=1 (the first grab is refused as a stale screen)
   coins=N   week=1..7   auction=none|open|bid|results   long=1 (28-letter names)   lag=ms */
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
import { Ring } from "./index";
import { makeRingMock, RingMockOpts } from "./mock";
import "../../../styles/base.css";
import "../../game.css";

const ME: Me = { user_id: "fixture-user", email: "maya@agora-u.edu", display_name: "Maya Okafor", is_instructor: false, is_admin: false, worlds: [] };
export const RING_LAB_URL = "/src/game/places/ring/lab.html";
const oneOf = <T extends string>(v: string | null, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);

export function RingLabPage() {
  const [views, setViews] = useState<React.ComponentProps<typeof GameShell>["views"] | null>(null);
  useA2Ground(true);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const week = Number(q.get("week")) || 4;
    const o: RingMockOpts = {
      scene: oneOf(q.get("scene"), ["lobby", "fresh", "spent", "quiet", "none"] as const, "lobby"),
      cart: q.get("cart") === "buy" || q.get("cart") === "sell" ? (q.get("cart") as "buy" | "sell") : null,
      at: Number(q.get("at")) || 0, freeze: q.get("freeze") === "1",
      mine: (q.get("mine") ?? "").split(",").map((s) => s.split("x").map(Number)).filter((p) => p.length === 2 && p.every((n) => isFinite(n) && n > 0)) as [number, number][],
      units: q.has("units") ? Number(q.get("units")) : undefined, speed: q.has("speed") ? Number(q.get("speed")) : undefined,
      noRivals: q.get("norivals") === "1", stale: q.get("stale") === "1",
      stake: q.get("stake") === "1", rare: q.get("rare") === "1",
      prize: oneOf(q.get("prize"), ["none", "soon", "open", "won", "lost", "gone"] as const, "none"), prizeRun: q.get("prizerun") === "1",
      coins: q.has("coins") ? Number(q.get("coins")) : undefined, renown: q.has("renown") ? Number(q.get("renown")) : undefined,
      auction: oneOf(q.get("auction"), ["none", "open", "bid", "results"] as const, week >= 5 ? "open" : "none"),
      long: q.get("long") === "1", lag: q.has("lag") ? Number(q.get("lag")) : undefined, day: q.has("day") ? Number(q.get("day")) : undefined,
    };
    useGame.setState({
      wid: FIXTURE_WID, status: "ready", offline: true, state: mockState(o, week),
      signals: { ...fixtureSignals, loadedAt: Date.now() }, place: "ring", from: null, crierSeenDay: 22, moments: [], params: {},
      refresh: async () => useGame.getState().state,
      refreshSignals: async () => {},
      checkDawn: async () => false,
    });
    setSource(makeRingMock(o));
    setViews({ ...Object.fromEntries(PLACES.map((p) => [p.id, () => null])), ring: Ring } as any);
  }, []);
  if (!views) return null;
  return <><GameShell me={ME} onLeave={() => { location.href = "/?lab"; }} views={views} /><FxLayer /></>;
}

export const RING_SHOTS: { label: string; q: string }[] = [
  { label: "Ring: the bells, mid-day", q: "scene=lobby" },
  { label: "Ring: a first visit, three bells", q: "scene=fresh" },
  { label: "Ring: bells spent, the practice lot", q: "scene=spent" },
  { label: "Ring: the world is not trading", q: "scene=quiet" },
  { label: "Cart: just rung (frozen)", q: "cart=buy&at=300&freeze=1" },
  { label: "Cart: live, the whole fifteen seconds", q: "cart=buy" },
  { label: "Cart: a rival has grabbed, tells showing", q: "cart=buy&at=6300&freeze=1" },
  { label: "Cart: two of mine in the tray", q: "cart=buy&at=7700&freeze=1&mine=47x2" },
  { label: "Cart: last call", q: "cart=buy&at=10800&freeze=1" },
  { label: "Cart: too dear for a thin purse", q: "cart=buy&at=2600&freeze=1&coins=30" },
  { label: "Cart: twelve units", q: "cart=buy&at=5200&freeze=1&units=12" },
  { label: "Caller: the offer climbing", q: "cart=sell&at=4700&freeze=1" },
  { label: "Caller: live", q: "cart=sell" },
  { label: "Reveal: nicely judged", q: "cart=buy&at=99000&freeze=1&mine=47x2" },
  { label: "Reveal: nerves of steel", q: "cart=buy&at=99000&freeze=1&mine=46x1" },
  { label: "Reveal: jumped early", q: "cart=buy&at=99000&freeze=1&mine=53x1" },
  { label: "Reveal: snatched", q: "cart=buy&at=99000&freeze=1&units=3" },
  { label: "Reveal: nobody bit", q: "cart=buy&at=99000&freeze=1&norivals=1" },
  { label: "Reveal: a caller, sold well", q: "cart=sell&at=99000&freeze=1&mine=171x1&units=5" },
  { label: "Stage 5 cart: 640 coppers of cloth, rivals who can empty it", q: "cart=buy&stake=1&at=4500&freeze=1&coins=2400" },
  { label: "Stage 5 cart: a rival has taken six, four left", q: "cart=buy&stake=1&at=10200&freeze=1&coins=2400" },
  { label: "Stage 5 cart: live, about twenty seconds", q: "cart=buy&stake=1&coins=2400" },
  { label: "Stage 5 cart: a big pile (24 bolts)", q: "cart=buy&stake=1&units=24&at=4500&freeze=1&coins=4000" },
  { label: "Stage 5 cart: rare goods", q: "cart=buy&rare=1&at=3400&freeze=1&coins=4000&renown=1300" },
  { label: "Stage 5 reveal: beat a rival to it", q: "cart=buy&stake=1&at=99000&freeze=1&mine=60x4&coins=2400" },
  { label: "Stage 5 reveal: waited, and they emptied the cart", q: "cart=buy&stake=1&at=99000&freeze=1&coins=2400" },
  { label: "Stage 5 reveal: dearer than the Market", q: "cart=buy&at=99000&freeze=1&mine=52x2" },
  { label: "Prize cart: cried for tomorrow", q: "scene=lobby&prize=soon" },
  { label: "Prize cart: open, in the lobby", q: "scene=lobby&prize=open&coins=4200" },
  { label: "Prize cart: a purse that can still win it, just", q: "scene=lobby&prize=open&coins=2300" },
  { label: "Prize cart: a purse the rivals always beat (save for it)", q: "scene=lobby&prize=open&coins=1500" },
  { label: "Prize cart: on the clock", q: "scene=lobby&prize=open&prizerun=1&at=4300&freeze=1&coins=4200" },
  { label: "Prize cart: a rival's eyes light up", q: "scene=lobby&prize=open&prizerun=1&at=8000&freeze=1&coins=4200" },
  { label: "Prize cart: live", q: "scene=lobby&prize=open&prizerun=1&coins=4200" },
  { label: "Prize cart: lost to a rival", q: "scene=lobby&prize=lost" },
  { label: "Ring: no carts on this server (the old bell)", q: "scene=none&week=3" },
  { label: "Licences: a sealed bid to place", q: "week=5&auction=open" },
  { label: "Licences: the bids, face down", q: "week=6&auction=results" },
  { label: "Long names", q: "cart=buy&at=6300&freeze=1&long=1" },
];

/** A gallery block for Lab.tsx: phone-sized frames of each state. */
export function RingLabSection() {
  return (
    <div className="a2-lab__frames" style={{ display: "flex", flexWrap: "wrap", gap: 22 }}>
      {RING_SHOTS.map((s) => (
        <figure key={s.q} className="a2-lab__frame" style={{ margin: 0 }}>
          <div style={{ width: 390 * 0.8, height: 844 * 0.8, overflow: "hidden", borderRadius: 18 }}>
            <iframe src={`${RING_LAB_URL}?${s.q}`} title={s.label} width={390} height={844} loading="lazy" style={{ transform: "scale(.8)", transformOrigin: "0 0", border: 0 }} />
          </div>
          <figcaption><Eyebrow>{s.label}</Eyebrow> <a href={`${RING_LAB_URL}?${s.q}`} target="_blank" rel="noreferrer">open</a></figcaption>
        </figure>
      ))}
    </div>
  );
}
