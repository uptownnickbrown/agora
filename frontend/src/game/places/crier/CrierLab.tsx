/* The Crier in the Lab: the front page on eight real editions, with an
   in-memory press so stamps can be pressed and pages flipped with no backend.

     /src/game/places/crier/lab.html?day=24                 one full-page harness
     <CrierLabSection />                                    the gallery block (drop into Lab.tsx)

   day=17..24 (24 is the newest, a Festival announced for tomorrow)
   variant=quiet      a quiet-day lead (no mover, no scripted beat)
   variant=finale     the Market Wars, the lighthouse fund, the best window and a cart in one paper (and a Title Case lead)
   unread=3           three editions were waiting when the paper was opened
   variant=opening    day 0: the Opening Day Extra, printed from live town reads
   variant=empty      a first morning with nothing to print an extra from
   variant=polish     the optional rewrite of the lead lands six seconds after opening
   slow=800           every call takes this many ms (see the waiting state)
   unseen=1           nothing stamped yet by anyone (lead stamps cleared)
   wars=1             the live Wars read (with variant=finale: houses in points, "What this means for you")
   fund=miss|stop     the live lighthouse read: closed twenty short today / closes tonight twenty short
   page=2             open on page two (the stories that did not make the front, and the tables)
   variant=beat       the lead testers saw say one thing three times (a wordless quiet spell), with the type slips they listed
   variant=stage5     a First Patron, the Ring's prize cart, a Caravan grand order, and the day's price in the table
   yours=1            a story about you in the paper: it leads the front page's column
   tavern=open|solved|missed   the Tavern board's class count on the front page
   prize=soon|open    this week's prize cart at the Ring, announced on the front page (GET /ring -> prize)   */
import React, { useEffect, useState } from "react";
import type { Me } from "../../../api";
import { FxLayer } from "../../../juice";
import { Eyebrow } from "../../../ui";
import { FIXTURE_WID, fixtureSignals, fixtureState } from "../../fixtures";
import { GameShell, useA2Ground } from "../../Game";
import { PLACES } from "../../places";
import { useGame } from "../../store";
import { Crier } from "./Crier";
import { FIXTURE_LATEST, FIXTURE_PROJECT_MISS, FIXTURE_PROJECT_STOP, FIXTURE_WARS, resetMockCrier } from "./fixtures";
import "../../../styles/base.css";
import "../../game.css";

const ME: Me = { user_id: "fixture-user", email: "maya@agora-u.edu", display_name: "Maya Okafor", is_instructor: false, is_admin: false, worlds: [] };
export const CRIER_LAB_URL = "/src/game/places/crier/lab.html";

export function CrierLabPage() {
  const [views, setViews] = useState<React.ComponentProps<typeof GameShell>["views"] | null>(null);
  useA2Ground(true);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const variant = q.get("variant");
    const tav = q.get("tavern");
    resetMockCrier({
      empty: variant === "empty", opening: variant === "opening", quiet: variant === "quiet", finale: variant === "finale", polish: variant === "polish", slow: Number(q.get("slow")) || 0,
      beat: variant === "beat", stage5: variant === "stage5", yours: !!q.get("yours"), tavern: tav === "open" || tav === "solved" || tav === "missed" ? tav : null,
      prize: q.get("prize") === "soon" || q.get("prize") === "open" ? (q.get("prize") as "soon" | "open") : null,
    });
    const day = Number(q.get("day")) || FIXTURE_LATEST;
    const unread = Number(q.get("unread")) || 0;
    // the morning after the newest paper, with the quiet spell on tools and garments in force from that day
    const base = fixtureState();
    const st: any = { ...base, world: { ...base.world, day: FIXTURE_LATEST + 1,
      conditions: variant === "beat" ? [{ kind: "slump", title: "A quiet spell falls over the market.", goods: ["tools", "garments"], since_day: FIXTURE_LATEST, until_day: FIXTURE_LATEST + 1, art: null }] : base.world.conditions } };
    if (unread) st.badges = { ...(base.badges ?? {}), crier_unread: unread };
    const params: Record<string, string> = day === FIXTURE_LATEST ? {} : { day: String(day) };
    if (q.get("page") === "2") Object.assign(params, { day: String(day), page: "2" });
    useGame.setState({
      wid: FIXTURE_WID, status: "ready", offline: true, state: st,
      signals: {
        ...fixtureSignals, loadedAt: Date.now(),
        wars: q.get("wars") ? FIXTURE_WARS : null,
        project: q.get("fund") === "miss" ? FIXTURE_PROJECT_MISS : q.get("fund") === "stop" ? FIXTURE_PROJECT_STOP : null,
      }, place: "crier", from: null, crierSeenDay: 22, moments: [],
      params,
      refresh: async () => useGame.getState().state,
      refreshSignals: async () => {},
      checkDawn: async () => false,
    } as any);
    setViews({ ...Object.fromEntries(PLACES.map((p) => [p.id, () => null])), crier: Crier } as any);
  }, []);
  if (!views) return null;
  return <><GameShell me={ME} onLeave={() => { location.href = "/?lab"; }} views={views} /><FxLayer /></>;
}

const SHOTS: { label: string; q: string }[] = [
  { label: "The newest edition: a mover leads, a Festival is announced", q: "day=24" },
  { label: "A scripted beat with its painting (a charter offered)", q: "day=23" },
  { label: "A price mover leads (bread up)", q: "day=22" },
  { label: "A decree leads, a rank-up below", q: "day=20" },
  { label: "A drought, the pond in the news", q: "day=18" },
  { label: "A quiet day", q: "day=24&variant=quiet" },
  { label: "The finale: wars, the lighthouse fund, the best window, a cart", q: "variant=finale" },
  { label: "The Wars in points, with what they mean for you", q: "variant=finale&wars=1" },
  { label: "The lighthouse fund closed twenty short", q: "fund=miss" },
  { label: "Stop press: the fund closes tonight", q: "fund=stop" },
  { label: "Three papers waiting to be read", q: "unread=3" },
  { label: "Page two: the rest of the stories and the tables", q: "page=2" },
  { label: "A story about you leads the column; the Tavern's count", q: "yours=1&tavern=open" },
  { label: "The quiet spell told once, type tidied", q: "variant=beat&tavern=solved" },
  { label: "Stage 5: First Patron, prize cart, grand order, day's price", q: "variant=stage5" },
  { label: "Stage 5 page two: the day's price of record", q: "variant=stage5&page=2" },
  { label: "Stage 5: this week's prize cart announced", q: "prize=open&tavern=missed" },
  { label: "Day 0: the Opening Day Extra", q: "variant=opening" },
  { label: "The first morning, nothing to print from", q: "variant=empty" },
  { label: "The optional rewrite lands (wait six seconds)", q: "variant=polish" },
];

/** A gallery block for Lab.tsx: phone-sized frames of each state. */
export function CrierLabSection() {
  return (
    <div className="a2-lab__frames">
      {SHOTS.map((s) => (
        <figure key={s.q} className="a2-lab__frame">
          <div style={{ width: 390 * 0.8, height: 844 * 0.8 }}>
            <iframe src={`${CRIER_LAB_URL}?${s.q}`} title={s.label} width={390} height={844} loading="lazy" style={{ transform: "scale(.8)", transformOrigin: "0 0", border: 0 }} />
          </div>
          <figcaption><Eyebrow>{s.label}</Eyebrow> <a href={`${CRIER_LAB_URL}?${s.q}`} target="_blank" rel="noreferrer">open</a></figcaption>
        </figure>
      ))}
    </div>
  );
}

/** The name the NOTES entry uses. */
export const CrierLab = CrierLabSection;
