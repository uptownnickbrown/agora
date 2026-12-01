/* The Docks in the Lab: every state of the water on a mock harbour that lives
   in memory, so the cast can be PLAYED with no backend.

     /src/game/places/docks/lab.html?preset=mid&view=home      one full-page harness
     <DocksLabSection />                                        the gallery block for Lab.tsx

   preset: fresh | mid | late (a thinner harbour, a full catch book)
   view:   home | wait | strike | reel | haul | trophy | miss (it swam off) | junk (not a fish) | release | harbour | book
   share=0.08 (harbour stock as a share of capacity: try 0.5, 0.2, 0.05)
   quota=2   closed=1   effort=2   fast=1 (quick bites)   seed=N
   forced=haul,trophy,miss,single   the outcomes of the next casts, in order */
import React, { useEffect, useState } from "react";
import type { Me } from "../../../api";
import { FxLayer } from "../../../juice";
import { Eyebrow } from "../../../ui";
import { FIXTURE_WID, fixtureSignals, fixtureState } from "../../fixtures";
import { GameShell, useA2Ground } from "../../Game";
import { PLACES } from "../../places";
import { useGame } from "../../store";
import { Docks, DocksView } from "./Docks";
import { useMockDocks } from "./api";
import type { MockOptions, MockPreset } from "./mock";
import "../../../styles/base.css";
import "../../game.css";
import "./docks.css";

const ME: Me = { user_id: "fixture-user", email: "maya@agora-u.edu", display_name: "Maya Okafor", is_instructor: false, is_admin: false, worlds: [] };
export const DOCKS_LAB_URL = "/src/game/places/docks/lab.html";

export function DocksLabPage() {
  const [views, setViews] = useState<React.ComponentProps<typeof GameShell>["views"] | null>(null);
  useA2Ground(true);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const preset = (["fresh", "mid", "late"].includes(q.get("preset") ?? "") ? q.get("preset") : "mid") as MockPreset;
    const view = (q.get("view") ?? "home") as DocksView;
    const forced = (q.get("forced") ?? ({ haul: "haul", trophy: "trophy", miss: "miss", junk: "miss", away: "miss", release: "haul" } as Record<string, string>)[view] ?? "").split(",").filter(Boolean) as MockOptions["forced"];
    const opts: MockOptions = {
      preset, seed: Number(q.get("seed")) || undefined, fast: q.get("fast") === "1" || ["wait", "strike", "reel", "haul", "trophy", "miss", "junk", "away", "release"].includes(view),
      share: q.get("share") != null ? Number(q.get("share")) : undefined, quota: q.get("quota") != null ? Number(q.get("quota")) : null,
      closed: q.get("closed") === "1", effort: q.get("effort") != null ? Number(q.get("effort")) : undefined, forced,
    };
    useMockDocks(opts);
    const life = preset === "fresh" ? { coins: 120, renown: 0, day: 1 } : preset === "mid" ? { coins: 640, renown: 340, day: 24 } : { coins: 2480, renown: 1541, day: 41 };
    const state = fixtureState({ player: { coins: life.coins, renown: life.renown, effort: opts.effort ?? 34, shop_name: "The Woolly Ledger", portrait: "avatars/a07" }, world: { day: life.day } } as any);
    (state.player as any).rank = undefined;
    useGame.setState({
      wid: FIXTURE_WID, status: "ready", offline: true, state,
      signals: { ...fixtureSignals, loadedAt: Date.now() }, place: "docks", from: null, crierSeenDay: 22, moments: [],
      refresh: async () => useGame.getState().state,
      refreshSignals: async () => {},
      checkDawn: async () => false,
    });
    setViews({ ...Object.fromEntries(PLACES.map((p) => [p.id, () => null])), docks: () => <Docks initial={view} /> } as any);
  }, []);
  if (!views) return null;
  return <><GameShell me={ME} onLeave={() => { location.href = "/?lab"; }} views={views} /><FxLayer /></>;
}

const SHOTS: { label: string; q: string }[] = [
  { label: "Home, a steady harbour (play it)", q: "preset=mid" },
  { label: "Home, a first morning", q: "preset=fresh" },
  { label: "Waiting for a bite", q: "preset=mid&view=wait" },
  { label: "The strike window", q: "preset=mid&view=strike" },
  { label: "Reeling in", q: "preset=mid&view=reel" },
  { label: "A haul, face down then up", q: "preset=mid&view=haul" },
  { label: "A trophy", q: "preset=late&view=trophy" },
  { label: "It swam off (no strike is asked for)", q: "preset=mid&view=miss" },
  { label: "Not a fish: one for the shelf", q: "preset=mid&view=junk" },
  { label: "Play a cast that swims off", q: "preset=mid&forced=miss&fast=1" },
  { label: "A thin harbour (late game)", q: "preset=late" },
  { label: "A barely-there harbour", q: "preset=late&share=0.06" },
  { label: "The harbour gauge", q: "preset=late&view=harbour" },
  { label: "The catch book", q: "preset=late&view=book" },
  { label: "A royal quota", q: "preset=mid&quota=2" },
  { label: "Too tired to cast", q: "preset=mid&effort=2" },
  { label: "Closed by royal order", q: "preset=mid&closed=1" },
];

/** A gallery block for Lab.tsx: phone-sized frames of each state. */
export function DocksLabSection() {
  return (
    <div className="a2-lab__frames">
      {SHOTS.map((s) => (
        <figure key={s.q} className="a2-lab__frame">
          <div style={{ width: 390 * 0.8, height: 844 * 0.8 }}>
            <iframe src={`${DOCKS_LAB_URL}?${s.q}`} title={s.label} width={390} height={844} loading="lazy" style={{ transform: "scale(.8)", transformOrigin: "0 0", border: 0 }} />
          </div>
          <figcaption><Eyebrow>{s.label}</Eyebrow> <a href={`${DOCKS_LAB_URL}?${s.q}`} target="_blank" rel="noreferrer">open</a></figcaption>
        </figure>
      ))}
    </div>
  );
}

export const DocksLab = DocksLabSection;
