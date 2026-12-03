/* Pip's Roost in the Lab: every room in every state, on a Pip who lives in
   memory (pip/mock.ts), so the forecast can be sealed, the letter broken open
   and answered, and the chat talked to with no backend.

     /src/game/places/roost/lab.html?view=call&y=right          one full-page harness
     <RoostLabSection />                                        the gallery block (drop into Lab.tsx)

   view: desk | call | letter | ledger | chat | sheet (the nav sheet over the town)
   life=fresh|mid|late   called=1 (today's call already sealed)   y=right|wrong|sat|bold|thin|rains|jump|shaky|none (yesterday)   grace=1 (today's call sealed a moment ago)
   t=festival|rains|quiet (today's question: rains = a quiet-day question the morning the drought broke; quiet = a first morning)
   crowd=1 (the server sends the class's leaning before you seal)
   stage=4|3 (which server: 4 = positions, why_wrong, appeals, the week's feathers; 3 = the old contract)
   pouch=fresh|mid|low (the week's feathers before today's call)   appeal=judge|offline
   seen=1 (yesterday's reveal already opened)   noforecast=1 (a server with no forecasts)
   letter=mcq|diagram|free|bakery   answered=1 (today's letter done)   lo=<id> (practice on one skill)
   chat=empty|history|spent|down   delay=N (ms per call) */
import React, { useEffect, useState } from "react";
import type { Me } from "../../../api";
import { FxLayer } from "../../../juice";
import { Eyebrow } from "../../../ui";
import { FIXTURE_WID, fixtureSignals, fixtureState } from "../../fixtures";
import { GameShell, useA2Ground } from "../../Game";
import { PLACES } from "../../places";
import { useGame } from "../../store";
import { setMockPip } from "../../pip/api";
import type { Life } from "../../pip/fixtures";
import { createMockPip } from "../../pip/mock";
import type { RoostView } from "../../pip/PipSheet";
import { Roost } from "./Roost";
import "../../../styles/base.css";
import "../../game.css";

const ME: Me = { user_id: "fixture-user", email: "maya@agora-u.edu", display_name: "Maya Okafor", is_instructor: false, is_admin: false, worlds: [] };
export const ROOST_LAB_URL = "/src/game/places/roost/lab.html";
const LIFE: Record<Life, { coins: number; renown: number; day: number; week: number }> = {
  fresh: { coins: 120, renown: 0, day: 1, week: 1 },
  mid: { coins: 640, renown: 340, day: 25, week: 4 },
  late: { coins: 2480, renown: 1541, day: 44, week: 7 },
};

export function RoostLabPage() {
  const [views, setViews] = useState<React.ComponentProps<typeof GameShell>["views"] | null>(null);
  useA2Ground(true);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const life = (["fresh", "mid", "late"].includes(q.get("life") ?? "") ? q.get("life") : "mid") as Life;
    const view = q.get("view") ?? "desk";
    const L = LIFE[life];
    setMockPip(createMockPip({
      life, called: q.get("called") === "1", yesterday: (q.get("y") as any) ?? (life === "fresh" ? "none" : "right"), noForecast: q.get("noforecast") === "1",
      letter: (q.get("letter") as any) ?? "mcq", chat: (q.get("chat") as any) ?? "empty", delay: Number(q.get("delay")) || undefined,
      stage: q.get("stage") === "3" ? 3 : 4, pouch: (q.get("pouch") as any) ?? undefined, appeal: q.get("appeal") === "offline" ? "offline" : "judge",
      today: (q.get("t") as any) ?? undefined, crowdFirst: q.get("crowd") === "1",
    }));
    const state = fixtureState({ player: { coins: L.coins, renown: L.renown, shop_name: "The Woolly Ledger", portrait: "avatars/a07" }, world: { day: L.day, week: L.week, secs_to_close: 18_720 }, check_available: q.get("answered") !== "1" } as any);
    (state.player as any).rank = undefined;
    // the morning the drought broke (today's question), or the morning before (yesterday's reveal)
    const ended = q.get("t") === "rains" ? L.day : q.get("y") === "rains" ? 24 : null;
    if (ended != null) (state.world as any).ended_conditions = [{ kind: "drought", title: "Drought! The fields crack and the grain withers.", goods: ["grain"], ended_day: ended }];
    try { localStorage.removeItem(`a2_call_draft_${state.player.id}`); } catch { /* private mode */ }
    try {
      if (q.get("grace") === "1") localStorage.setItem(`a2_call_sealed_${state.player.id}`, JSON.stringify({ id: "fc-day-25", at: Date.now() - 15_000 }));
      else localStorage.removeItem(`a2_call_sealed_${state.player.id}`);
    } catch { /* private mode */ }
    try {
      if (q.get("seen") === "1") localStorage.setItem(`a2_call_seen_${state.player.id}`, "999");
      else localStorage.removeItem(`a2_call_seen_${state.player.id}`);
    } catch { /* private mode */ }
    const sheet = view === "sheet";
    useGame.setState({
      wid: FIXTURE_WID, status: "ready", offline: true, state,
      signals: { ...fixtureSignals, loadedAt: Date.now() }, place: sheet ? "town" : "roost", from: null, crierSeenDay: 22, moments: [],
      params: q.get("lo") ? { lo: q.get("lo")! } : {},
      pip: { open: sheet, mode: q.get("mode") === "check" ? "check" : "chat" },
      refresh: async () => useGame.getState().state,
      refreshSignals: async () => {},
      checkDawn: async () => false,
    });
    const initial = (sheet ? "desk" : q.get("lo") ? "letter" : view) as RoostView;
    setViews({ ...Object.fromEntries(PLACES.map((p) => [p.id, () => null])), roost: () => <Roost initial={initial} /> } as any);
  }, []);
  if (!views) return null;
  return <><GameShell me={ME} onLeave={() => { location.href = "/?lab"; }} views={views} /><FxLayer /></>;
}

const SHOTS: { label: string; q: string }[] = [
  { label: "The desk: a call to make, a letter waiting", q: "view=desk" },
  { label: "The desk: call sealed, letter answered", q: "view=desk&called=1&answered=1&seen=1" },
  { label: "The desk on a first morning", q: "view=desk&life=fresh" },
  { label: "Call It: today's question, then why, then the stake (play it)", q: "view=call&y=none" },
  { label: "Call It: sealed in wax", q: "view=call&called=1&y=none" },
  { label: "Call It: yesterday's seal to break (called it)", q: "view=call&y=right" },
  { label: "Call It: yesterday missed", q: "view=call&y=wrong" },
  { label: "Call It: right against the crowd", q: "view=call&y=bold" },
  { label: "Call It: yesterday, sat it out", q: "view=call&y=sat" },
  { label: "Call It: a server with no forecasts", q: "view=call&noforecast=1" },
  { label: "Call It: the week's pouch running low (play the stake)", q: "view=call&y=none&pouch=low" },
  { label: "Call It: a thin day, judged on the day's average", q: "view=call&y=thin" },
  { label: "Call It: a no-news jump that came back (your reason stamped, the reason that fit named)", q: "view=call&y=jump" },
  { label: "Call It: right call, shaky reason", q: "view=call&y=shaky" },
  { label: "Call It: sealed a moment ago (two minutes to take it back, the tape waits)", q: "view=call&called=1&y=none&grace=1" },
  { label: "Call It: a quiet-day question the morning the drought broke (the news is on the card)", q: "view=call&y=none&t=rains" },
  { label: "Call It: yesterday's miss, and the news that moved it", q: "view=call&y=rains" },
  { label: "Call It: a first morning, with the live pin", q: "view=call&life=fresh&t=quiet" },
  { label: "Call It: sealed, watching the tape and the crowd", q: "view=call&called=1&y=sat" },
  { label: "Call It on an older server (no pouch, the cap can lose)", q: "view=call&y=wrong&stage=3" },
  { label: "Today's letter: sealed, from someone in town (break it)", q: "view=letter" },
  { label: "Today's letter: a diagram question", q: "view=letter&letter=diagram" },
  { label: "Today's letter: the baker asks about her own bakery (a cost question quotes your works)", q: "view=letter&letter=bakery" },
  { label: "Today's letter: a written answer and the refine loop", q: "view=letter&letter=free" },
  { label: "Today's letter: answered, the week's post and the pile", q: "view=letter&answered=1" },
  { label: "Practice on one skill", q: "view=letter&lo=ch3-shortage-surplus" },
  { label: "Practice: pick B for Pip's note, have another go, then make your case", q: "view=letter&lo=ch5-total-revenue" },
  { label: "Practice with nobody at Pip's desk (the appeal is filed)", q: "view=letter&lo=ch5-total-revenue&appeal=offline" },
  { label: "Today's letter on an older server (old contract, no notes)", q: "view=letter&stage=3" },
  { label: "The Ledger of Seals, mid-course (the forecasting record is under the book)", q: "view=ledger" },
  { label: "The Ledger, a first morning", q: "view=ledger&life=fresh" },
  { label: "The Ledger, week seven", q: "view=ledger&life=late" },
  { label: "Chat: three things to ask", q: "view=chat" },
  { label: "Chat: a conversation", q: "view=chat&chat=history" },
  { label: "Chat: the day's budget is spent", q: "view=chat&chat=spent" },
  { label: "Chat: the line is down", q: "view=chat&chat=down" },
  { label: "The nav sheet over the town", q: "view=sheet&chat=history" },
];

/** A gallery block for Lab.tsx: phone-sized frames of each state. */
export function RoostLabSection() {
  return (
    <div className="a2-lab__frames">
      {SHOTS.map((s) => (
        <figure key={s.q} className="a2-lab__frame">
          <div style={{ width: 390 * 0.8, height: 844 * 0.8 }}>
            <iframe src={`${ROOST_LAB_URL}?${s.q}`} title={s.label} width={390} height={844} loading="lazy" style={{ transform: "scale(.8)", transformOrigin: "0 0", border: 0 }} />
          </div>
          <figcaption><Eyebrow>{s.label}</Eyebrow> <a href={`${ROOST_LAB_URL}?${s.q}`} target="_blank" rel="noreferrer">open</a></figcaption>
        </figure>
      ))}
    </div>
  );
}
