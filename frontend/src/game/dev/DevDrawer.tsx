/* The playtest drawer (bible section 10). Mounted by the shell only when the
   server says `state.world.dev`. Every button calls a /dev endpoint from
   design/GAME_API.md through api.maybe, so a server without the kit answers
   with a quiet toast instead of an error.

   Moments and repaints are staged on the client: they need no server. */
import React, { useEffect, useState } from "react";
import { api } from "../../api";
import { Btn, Chip, Eyebrow, Sheet, Stepper, Tag } from "../../ui";
import { arrival } from "../arrival/flow";
import { pipSay } from "../pip/perch";
import { fixtureEvents, fixtureMoments } from "../fixtures";
import { stage4Moments } from "../lab/stage4";
import { TOWN_VARIANTS, TownVariant } from "../places";
import { useGame } from "../store";
import type { Moment } from "../types";
import "./dev.css";

type Preset = { name: string; label?: string; blurb?: string; min_week?: number; coins?: number; renown?: number; rank?: { name?: string } | string | null };

const FALLBACK_PRESETS: Preset[] = [
  { name: "fresh", label: "Fresh off the cart", blurb: "Day one: a pack of your specialty and a bare stall." },
  { name: "apprentice", label: "Apprentice", blurb: "A week in: first works, a stocked shelf." },
  { name: "shopkeeper", label: "Shopkeeper", blurb: "Mid-course: a dressed shop and steady trade." },
  { name: "tycoon", label: "Tycoon", blurb: "Everything unlocked, everything owned." },
];
const SCENES = ["festival", "drought", "smog", "tournament", "clear"];

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="a2-dev__sec">
      <div className="a2-dev__head"><Eyebrow>{title}</Eyebrow>{hint && <span>{hint}</span>}</div>
      <div className="a2-dev__row">{children}</div>
    </section>
  );
}

export function DevDrawer() {
  const open = useGame((s) => s.devOpen);
  const setOpen = useGame((s) => s.setDevOpen);
  const wid = useGame((s) => s.wid);
  const week = useGame((s) => s.state?.world.week ?? 1);
  const day = useGame((s) => s.state?.world.day ?? 0);
  const serverVariant = useGame((s) => s.state?.world.variant ?? null);
  const devVariant = useGame((s) => s.devVariant);
  const [busy, setBusy] = useState<string | null>(null);
  const [presets, setPresets] = useState<Preset[]>(FALLBACK_PRESETS);
  const [scenes, setScenes] = useState<string[]>(SCENES);
  const [toWeek, setToWeek] = useState(week);

  useEffect(() => { setToWeek(week); }, [week]);
  useEffect(() => {
    if (!open || useGame.getState().offline) return;
    let live = true;
    api.maybe("GET", "/dev/presets").then((r) => {
      if (!live || !r) return;
      if (Array.isArray(r.presets) && r.presets.length) setPresets(r.presets);
      if (Array.isArray(r.scenes) && r.scenes.length) setScenes(r.scenes);
    }).catch(() => {});
    return () => { live = false; };
  }, [open]);

  /** POST a /dev endpoint, then re-read everything. */
  const run = async (key: string, path: string, body?: unknown, done?: (out: any) => string | void) => {
    if (!wid || busy) return;
    const { notify, refresh, refreshSignals, offline } = useGame.getState();
    if (offline) { notify(`No server in the Lab. In a dev world this calls POST /dev/worlds/{wid}${path}.`); return; }
    setBusy(key);
    try {
      const out = await api.maybe("POST", `/dev/worlds/${wid}${path}`, body);
      if (out == null) { notify("This server has no playtest kit (it only exists in dev and test).", true); return; }
      // Never settle for a read that left before the world changed (a night passing under an open shell).
      await refresh(true);
      await refreshSignals(true);
      const said = done?.(out);
      notify({ message: said || "Done.", tone: "good" });
    } catch (e: any) {
      notify(e?.message || "That did not work.", true);
    } finally { setBusy(null); }
  };

  const grant = (key: string, body: Record<string, unknown>, said: string) => run(key, "/grant", body, () => said);
  const stage = (m: Moment) => {
    setOpen(false);
    // A fresh key each time, so the same moment can be replayed back to back.
    useGame.getState().pushMoment({ ...m, key: `dev:${m.kind}:${Date.now()}` });
  };
  const replayDawn = async (mode: "cards" | "page") => {
    setOpen(false);
    const played = await useGame.getState().checkDawn(true, mode);
    if (!played) stage({ ...fixtureMoments.dawn, mode } as Moment);
  };
  const paint = (v: TownVariant | null) => useGame.setState({ devVariant: v });

  const b = (key: string) => ({ size: "sm" as const, busy: busy === key, disabled: !!busy && busy !== key });

  return (
    <Sheet open={open} onClose={() => setOpen(false)} wide title="Playtest drawer"
           sub={`Week ${week}, day ${day}. Dev servers only: students never see this.`}>
      <div className="a2-dev">
        <Section title="Grant" hint="to your merchant">
          <Btn {...b("c1")} onClick={() => grant("c1", { coins: 100 }, "+100 coppers")}>+100 coppers</Btn>
          <Btn {...b("c2")} onClick={() => grant("c2", { coins: 1000 }, "+1,000 coppers")}>+1,000</Btn>
          <Btn {...b("c3")} onClick={() => grant("c3", { coins: 25000 }, "+25,000 coppers")}>+25,000</Btn>
          <Btn {...b("e1")} onClick={() => grant("e1", { effort: 10 }, "+10 effort")}>+10 effort</Btn>
          <Btn {...b("e2")} onClick={() => grant("e2", { effort: 40 }, "+40 effort")}>+40 effort</Btn>
          <Btn {...b("r1")} onClick={() => grant("r1", { renown: 50 }, "+50 renown")}>+50 renown</Btn>
          <Btn {...b("r2")} onClick={() => grant("r2", { renown: 400 }, "+400 renown")}>+400 renown</Btn>
          <Btn {...b("bt")} onClick={() => run("bt", "/grant", { bell_tokens: 1 }, (out) => {
            const t = out?.bell_tokens;
            return t && typeof t === "object" ? `Bell tokens: ${t.held ?? "?"} of ${t.cap ?? 3}` : "This server's kit cannot grant bell tokens yet.";
          })}>+1 bell token</Btn>
        </Section>

        <section className="a2-dev__sec">
          <div className="a2-dev__head"><Eyebrow>Become</Eyebrow><span>rewrites your merchant</span></div>
          <div className="a2-dev__presets">
            {presets.map((p) => (
              <button key={p.name} type="button" className="a2-dev__preset" disabled={!!busy}
                      onClick={() => run(`p:${p.name}`, "/preset", { name: p.name }, () => {
                        // A new merchant has no rush behind them on this device either: the next dawn must not count the old one's till.
                        const pid = useGame.getState().state?.player.id;
                        try { if (pid) { localStorage.removeItem(`a2_rush_${pid}`); localStorage.removeItem(`a2_purse_${pid}`); } } catch { /* private mode */ }
                        return p.min_week && p.min_week > week ? `You are now: ${p.label || p.name}. This preset is meant for week ${p.min_week} or later.` : `You are now: ${p.label || p.name}`;
                      })}>
                <b>{p.label || p.name}</b>
                {p.blurb && <span>{p.blurb}</span>}
                {busy === `p:${p.name}` && <Tag tone="gold">Working</Tag>}
              </button>
            ))}
          </div>
          <p className="a2-dev__note">A preset rewrites your merchant and leaves the calendar alone: this world stays in week {week}, day {day}. To judge an early climb, set the week under Time first, in a world nobody else is playing.</p>
        </section>

        <Section title="Time" hint="the whole world moves">
          <Btn {...b("d1")} variant="gold" onClick={() => run("d1", "/close", { days: 1 }, () => { setOpen(false); return "A night passes."; })}>Next day</Btn>
          <Btn {...b("d3")} onClick={() => run("d3", "/close", { days: 3 }, () => { setOpen(false); return "Three nights pass."; })}>Skip 3 days</Btn>
          <Btn {...b("tick")} onClick={() => run("tick", "/tick", undefined, () => "The market ticked.")}>Tick the market</Btn>
          <span className="a2-dev__week">
            <Stepper size="sm" value={toWeek} min={1} max={7} onChange={setToWeek} label="Week" />
            <Btn {...b("wk")} onClick={() => run("wk", "/week", { week: toWeek }, () => `It is now week ${toWeek}.`)}>Set week</Btn>
          </span>
        </Section>

        <Section title="World scene" hint={serverVariant ? `server says: ${serverVariant}` : "sets a real condition; the town repaints"}>
          {scenes.map((s) => (
            <Btn key={s} {...b(`s:${s}`)} onClick={() => run(`s:${s}`, "/scene", { variant: s }, () => (s === "clear" ? "Back to an ordinary day." : `The town is in ${s}.`))}>
              {s === "clear" ? "Clear" : s[0].toUpperCase() + s.slice(1)}
            </Btn>
          ))}
          <Btn {...b("dress")} onClick={() => run("dress", "/dress-class", undefined, (o) => `Dressed ${o?.dressed ?? "the"} classmates.`)}>Dress the class</Btn>
        </Section>

        <Section title="Repaint" hint="this device only">
          <Chip on={devVariant == null} onClick={() => paint(null)}>Auto</Chip>
          {TOWN_VARIANTS.map((v) => (
            <Chip key={v} on={devVariant === v} onClick={() => paint(v)}>{v[0].toUpperCase() + v.slice(1)}</Chip>
          ))}
        </Section>

        <Section title="Moments" hint="staged here, nothing is paid">
          <Btn size="sm" variant="gold" onClick={() => replayDawn("page")}>Dawn: morning page</Btn>
          <Btn size="sm" onClick={() => replayDawn("cards")}>Dawn: card by card</Btn>
          <Btn size="sm" onClick={() => stage(fixtureMoments.chest)}>Streak purse</Btn>
          <Btn size="sm" onClick={() => stage(fixtureMoments.crates)}>Errand crates</Btn>
          <Btn size="sm" onClick={() => stage(fixtureMoments.achievement)}>Achievement</Btn>
          <Btn size="sm" onClick={() => stage(fixtureMoments.trophy)}>Trophy</Btn>
          <Btn size="sm" onClick={() => stage(stage4Moments.rankupTrader)}>Rank up</Btn>
          <Btn size="sm" onClick={() => stage(stage4Moments.prestige)}>Prestige star</Btn>
          <Btn size="sm" onClick={() => stage(stage4Moments.chestToken)}>Purse with a bell token</Btn>
          <Btn size="sm" onClick={() => stage(stage4Moments.cratesToken)}>Crates with a bell token</Btn>
          <Btn size="sm" onClick={() => stage(stage4Moments.dawn4Page)}>Dawn, week seven</Btn>
          <Btn size="sm" onClick={() => stage(stage4Moments.dawnFinal)}>Dawn, the final bell</Btn>
          <Btn size="sm" onClick={() => stage(fixtureMoments.welcome)}>Welcome</Btn>
          <Btn size="sm" variant="gold" onClick={() => { setOpen(false); arrival().start("gate", { rehearsal: true }); }}>Cold open</Btn>
          <Btn size="sm" onClick={() => { setOpen(false); useGame.getState().go("town"); arrival().start("guide", { rehearsal: true }); }}>Guided first sale</Btn>
        </Section>

        <Section title="Pip's perch" hint="his canned one-liners">
          {(["sale", "soldout", "rankup", "errand", "idle"] as const).map((k) => (
            <Btn key={k} size="sm" onClick={() => { setOpen(false); window.setTimeout(() => pipSay(k, { good: "wool", rank: "Trader", n: 31 }, { force: true }), 400); }}>{k}</Btn>
          ))}
        </Section>

        <Section title="Event cards">
          {fixtureEvents.map((e) => (
            <Btn key={e.art} size="sm" onClick={() => stage(fixtureMoments[`event:${e.art}`])}>
              {e.art.replace(/_/g, " ")}
            </Btn>
          ))}
        </Section>

        <p className="a2-dev__foot">
          The fixture gallery lives at <a href="/?lab" target="_blank" rel="noreferrer">/?lab</a>.
        </p>
      </div>
    </Sheet>
  );
}
