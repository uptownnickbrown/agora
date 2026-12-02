/* PIP'S ROOST: the tower study. Pip stands at his desk and reacts to what you
   do. On the desk: today's Call It, today's letter, the Ledger of Seals and
   the chat. Phones walk desk -> room; desktop keeps the desk as a rail beside
   the open room. Deep links: #/{wid}/roost?view=call|letter|ledger|chat. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { haptic, sfx } from "../../../juice";
import { cx, Eyebrow, Icon, Scene, SceneArt, useIsDesktop } from "../../../ui";
import { game, useGame } from "../../store";
import { untilClose } from "../../pip/api";
import { Chat } from "../../pip/Chat";
import { suggestPrompts, usePipData } from "../../pip/data";
import { LINES, pickLine, pipReact, usePipMood } from "../../pip/mood";
import { CapCount, FeatherRow, PipFigure, PipSays, PouchMeter, WaxSeal } from "../../pip/parts";
import { capIsLossy, plumeOf } from "../../pip/plume";
import type { RoostView } from "../../pip/PipSheet";
import type { Skill } from "../../pip/types";
import { secondGoWaiting } from "../../pip/letters";
import { fixPrompt, newsFor, WorldNews } from "../../pip/news";
import { CallIt, revealWaiting } from "./CallIt";
import { Ledger } from "./Ledger";
import { Letter } from "./Letter";
import "../../pip/pip.css";
import "./roost.css";

const VIEWS: RoostView[] = ["desk", "call", "letter", "ledger", "chat"];
const asView = (v: unknown): RoostView | null => (VIEWS.includes(v as RoostView) ? (v as RoostView) : null);
const ROOM_NAME: Record<RoostView, string> = { desk: "Pip's Roost", call: "Call It", letter: "Today's letter", ledger: "The Ledger of Seals", chat: "Ask Pip" };

/* ───────── the desk: four things to pick up ───────── */

function Desk({ current, rail, onOpen, onAsk }: { current: RoostView; rail?: boolean; onOpen: (v: RoostView) => void; onAsk: (text: string) => void }) {
  const state = useGame((s) => s.state)!;
  const forecast = usePipData((s) => s.forecast);
  const status = usePipData((s) => s.forecastStatus);
  const skills = usePipData((s) => s.skills);
  usePipData((s) => s.revealSeen);
  const today = forecast?.today ?? null, y = forecast?.yesterday ?? null;
  // a seal to break only when it is your own; a day you sat out is not news about you
  const waiting = revealWaiting(y, state.player.id, state.world.day) && !!y?.mine;
  const letter = !!state.check_available;
  // answered wrong earlier, with Pip's note read and the second go not yet taken (remembered on this device)
  const secondGo = !letter && secondGoWaiting(state.player.id, state.world.day);
  const picked = today?.mine ? today.options.find((o) => o.id === today.mine!.pick) ?? null : null;
  const closes = untilClose(today?.closes_in_s ?? state.world.secs_to_close);
  const pressed = skills ? skills.filter((s) => s.band !== "unseen").length : null;
  const top = useMemo(() => (skills ?? []).filter((s) => s.band !== "unseen").sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0)).slice(0, 3), [skills]);
  const msgs = usePipData((s) => s.msgs);
  const prompts = useMemo(() => suggestPrompts(state, forecast, msgs.filter((m) => m.role === "user").map((m) => m.content)), [state, forecast, msgs]);
  // the question as the room shows it: a "no news" line is put right when the morning's news says otherwise
  const todayPrompt = useMemo(() => (today ? fixPrompt(today.prompt, newsFor(state.world as WorldNews, today.day, today.good_id, (id) => state.goods?.find((g) => g.id === id)?.name ?? id), today.good_name) : ""), [today, state.world, state.goods]);
  const past = usePipData((s) => s.past);
  const lossy = capIsLossy(forecast);
  const plume = useMemo(() => (past && past.length ? plumeOf(past, lossy) : null), [past, lossy]);
  const pouch = forecast?.pouch ?? null;
  const press = () => { sfx.play("tap"); haptic("tap"); };

  return (
    <div className={cx("a2-desk", rail && "a2-desk--rail")}>
      {status !== "none" && (
        <button type="button" className={cx("a2-desk__call", current === "call" && "is-current", today && !today.mine && "is-open", waiting && "is-waiting")} onPointerDown={press} onClick={() => onOpen("call")}>
          <span className="a2-desk__callhead">
            <Eyebrow>Call it</Eyebrow>
            {forecast && forecast.streak > 1 && <span className="a2-desk__streak">{forecast.streak} days running</span>}
            {today && !today.mine && closes && <span className="a2-desk__clock"><Icon.clock /> {closes}</span>}
          </span>
          {status === "loading" || status === "idle" ? <span className="a2-desk__prompt a2-desk__prompt--wait">Pip is writing today's question...</span>
            : today ? <span className="a2-desk__prompt">{todayPrompt}</span>
            : <span className="a2-desk__prompt a2-desk__prompt--wait">Tomorrow's question arrives with the dawn.</span>}
          {today && (picked ? (
            <span className="a2-desk__sealed">
              <WaxSeal tone="wax" size={44} />
              <span><b>You called {picked.label}</b><small><FeatherRow n={today.mine!.confidence} size={16} /> Sealed until the bell</small></span>
            </span>
          ) : (
            <span className="a2-desk__go">
              <span className="a2-desk__optrow">{today.options.map((o) => <i key={o.id}>{o.label}</i>)}</span>
              <span className="a2-desk__cta">Make your call <Icon.chevron /></span>
            </span>
          ))}
          {waiting && <span className="a2-desk__news"><WaxSeal tone="wax" size={26} /> Yesterday's call is in. See how you did.</span>}
          {plume && !waiting && (
            <span className="a2-desk__cap">
              <CapCount n={plume.feathers} label={null} />
              <span><b>{plume.title}</b>{plume.next && plume.next.need > 0 ? `, ${plume.next.need} ${plume.next.need === 1 ? "feather" : "feathers"} from ${plume.next.title}` : ", top of the roost"}</span>
            </span>
          )}
          {pouch && today && !waiting && (
            <span className="a2-desk__pouch">
              <PouchMeter allowance={pouch.allowance} used={Math.max(0, pouch.spent - (today.mine?.confidence ?? 0))} stake={today.mine?.confidence ?? 0}
                          caption={<><b className="a2-num">{pouch.left}</b> of {pouch.allowance} feathers left this week</>} />
            </span>
          )}
        </button>
      )}

      <div className="a2-desk__pair">
        <button type="button" className={cx("a2-desk__tile", current === "letter" && "is-current", letter && "is-open")} onPointerDown={press} onClick={() => onOpen("letter")}>
          <img className={cx("a2-desk__letter", !letter && "is-open")} src={letter ? "/assets/ui/letter_sealed.png" : "/assets/ui/letter_open.png"} alt="" draggable={false} />
          <b>Today's letter</b>
          <small>{letter ? "Sealed and waiting" : secondGo ? "Your second go is waiting" : "Answered. Practise any time."}</small>
        </button>
        <button type="button" className={cx("a2-desk__tile", current === "ledger" && "is-current")} onPointerDown={press} onClick={() => onOpen("ledger")}>
          <span className="a2-desk__seals" aria-hidden="true">
            {(top.length ? top : [null, null, null]).slice(0, 3).map((s, i) => <WaxSeal key={i} tone={s ? s.band : "unseen"} size={34} />)}
          </span>
          <b>Ledger of Seals</b>
          <small>{pressed == null ? "Your skills, week by week" : `${pressed} of ${skills!.length} pressed`}</small>
        </button>
      </div>

      <div className={cx("a2-desk__ask", current === "chat" && "is-current")}>
        <button type="button" className="a2-desk__askhead" onPointerDown={press} onClick={() => onOpen("chat")}>
          <Eyebrow>Ask Pip</Eyebrow><span>Open the chat <Icon.chevron /></span>
        </button>
        {!rail && prompts.map((p) => (
          <button key={p} type="button" className="a2-desk__askchip" onPointerDown={press} onClick={() => onAsk(p)}>{p}</button>
        ))}
      </div>
    </div>
  );
}

/* ───────── the place ───────── */

const ART = "/assets/scenes/roost.webp";
const QUIPS = [
  "Yes, the waistcoat is tailored. Thank you for noticing.",
  "Careful. The monocle is load-bearing.",
  "I do my best thinking on this stump.",
  "A pigeon of letters. Mostly the letter P.",
  "Poke the professor again and I charge a consulting fee.",
  "I was not napping. I was modelling a labour shortage.",
];
let quip = 0;
function pokePip() {
  sfx.play("coo"); haptic("tap");
  pipReact((["wink", "astonished", "pointing", "celebrating"] as const)[quip % 4], QUIPS[quip % QUIPS.length], 3000);
  quip += 1;
}

export function Roost({ initial }: { initial?: RoostView }) {
  const state = useGame((s) => s.state)!;
  const params = useGame((s) => s.params);
  const go = useGame((s) => s.go);
  const desktop = useIsDesktop();
  const status = usePipData((s) => s.forecastStatus);
  const forecast = usePipData((s) => s.forecast);
  const skillName = (lo: string) => usePipData.getState().skills?.find((x) => x.lo_id === lo)?.short ?? null;
  usePipData((x) => x.skills);                                          // re-render when the ledger arrives, for a deep-linked practice title
  const [view, setViewRaw] = useState<RoostView>(() => initial ?? asView(params?.view) ?? "desk");
  const [practice, setPractice] = useState<{ lo: string; name: string | null } | null>(() => (params?.lo ? { lo: params.lo, name: null } : null));
  const topRef = useRef<HTMLDivElement>(null);
  const greeted = useRef(false);
  // A link that arrives while we are already here (the Pip sheet, the dawn, an errand) still changes rooms.
  // a new day brings a new question and yesterday's answer
  const day = state.world.day;
  useEffect(() => {
    const f = usePipData.getState().forecast;
    void usePipData.getState().loadForecast(!!f?.today && f.today.day !== day);
    void usePipData.getState().loadSkills();
    void usePipData.getState().loadPast();
  }, [day]);

  /** What Pip says about the room you are standing in: never the forecast's line over the letter, or the other way round. */
  const roomLine = (v: RoostView): string => {
    const first = state.player.merchant.split(" ")[0];
    const f = usePipData.getState().forecast;
    const t = f?.today, y = f?.yesterday;
    const waiting = revealWaiting(y, state.player.id, state.world.day) && !!y?.mine;
    if (v === "call") {
      return waiting ? `${first}! Yesterday's call is in. Shall we see who was right?`
        : t && !t.mine ? "One question about today's bell. Pick a side, give a reason, stake your feathers."
        : t?.mine ? "Your call is sealed. The bell settles it, and I open it with you at dawn."
        : "No question on the desk just now. The next one comes with the dawn.";
    }
    if (v === "letter" && practice) return "Practice on one seal. Every answer counts on the ledger.";
    if (v === "letter") return state.check_available ? `Somebody in town wrote to you this morning, ${first}. Break the wax when you are ready.`
      : secondGoWaiting(state.player.id, state.world.day) ? "Your letter is where you left it, with my note still pinned to it. Have another go."
      : "Today's letter is answered. The pile has more if you are keen.";
    if (v === "ledger") return "Every seal in here is something you showed me, not something I told you.";
    if (v === "chat") return "Ask away. I answer straight.";
    return waiting ? `${first}! Yesterday's call is in. Shall we see who was right?`
      : t && !t.mine ? `Morning, ${first}. I have a question about today's bell. Care to call it?`
      : state.check_available ? `There is a letter on the desk with your name on it, ${first}.`
      : t?.mine ? `Call sealed, letter answered. The desk is clear, ${first}. See you at dawn.`
      : pickLine(LINES.greet, `${state.world.day}${first}`);
  };

  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    const v = asView(params?.view);
    if (v && v !== viewRef.current) {
      setViewRaw(v);
      if (greeted.current) pipReact(v === "ledger" ? "ledger" : "pointing", roomLine(v), 3200);   // he speaks to the room you arrived in
    }
    if (params?.lo) setPractice((cur) => (cur?.lo === params.lo ? cur : { lo: params.lo, name: null }));
  }, [params?.view, params?.lo]);                                       // eslint-disable-line react-hooks/exhaustive-deps


  // Pip looks up when you walk in, with something to say about the room you walked into.
  useEffect(() => {
    if (greeted.current || status === "idle" || status === "loading") return;
    greeted.current = true;
    pipReact(usePipMood.getState().pose === "idle" ? "talking" : usePipMood.getState().pose, roomLine(desktop && view === "desk" ? "call" : view), 2600);
  }, [status]);                                                         // eslint-disable-line react-hooks/exhaustive-deps

  const setView = (v: RoostView, extra?: Record<string, string>) => {
    setViewRaw(v);
    game().setParams(v === "desk" ? {} : { view: v, ...extra });
    // a new room starts at its top: find whatever scrolls the place and rewind it
    window.requestAnimationFrame(() => {
      for (let el = topRef.current?.parentElement ?? null; el; el = el.parentElement) {
        if (el.scrollTop > 0) { el.scrollTo({ top: 0 }); break; }
      }
    });
  };
  const open = (v: RoostView) => {
    if (v !== "letter") setPractice(null);
    if (v !== view) {
      pipReact(v === "ledger" ? "ledger" : v === "chat" || v === "desk" ? "talking" : "pointing", roomLine(v), v === "chat" ? 2200 : 3200);
    }
    setView(v);
  };
  const ask = (text: string) => { open("chat"); void usePipData.getState().send(text); };
  const practise = (s: Skill) => { setPractice({ lo: s.lo_id, name: s.short }); setView("letter", { lo: s.lo_id }); };

  // Desktop always has a room open beside the desk.
  const room: RoostView = desktop && view === "desk" ? (status === "none" ? (state.check_available ? "letter" : "chat") : "call") : view;
  const back = desktop || view === "desk" ? () => go("town") : () => open(practice ? "ledger" : "desk");

  const art: SceneArt = { src: ART, aspect: 900 / 1600, x: desktop ? 0.5 : 0.8, y: desktop ? 0.66 : 0.6, zoom: desktop ? 1 : 1.75 };
  const body = room === "call" ? <CallIt onDone={desktop ? undefined : () => open("desk")} />
    : room === "letter" ? <Letter key={practice?.lo ?? "daily"} lo={practice?.lo} loName={practice ? practice.name ?? skillName(practice.lo) : null} onDone={desktop ? undefined : () => open("desk")} onLedger={() => open("ledger")} />
    : room === "ledger" ? <Ledger onPractice={practise} />
    : room === "chat" ? <Chat className="a2-pipchat--room" />
    : null;

  return (
    <Scene title={desktop ? "Pip's Roost" : practice && view === "letter" ? "Practice" : ROOM_NAME[view]} sub={view === "desk" || desktop ? "Questions welcome, crumbs appreciated." : undefined}
           art={art} onBack={back} backLabel={desktop || view === "desk" ? "Back to town" : "Back to the desk"}
           className={cx("a2-roost", `a2-roost--${room}`, !desktop && view !== "desk" && "a2-roost--inroom")} bandExtra={<button type="button" className="a2-roost__pip" aria-label="Professor Pip" onClick={pokePip}><PipFigure /></button>}>
      <div ref={topRef} className="a2-roost__says"><PipSays fallback="Pull up the armchair." /></div>
      {desktop ? (
        <div className="a2-roost__cols">
          <Desk rail current={room} onOpen={open} onAsk={ask} />
          <div className="a2-roost__room">
            <h2 className="a2-roost__roomname">{practice && room === "letter" ? "Practice" : ROOM_NAME[room]}</h2>
            {body}
          </div>
        </div>
      ) : view === "desk" ? <Desk current="desk" onOpen={open} onAsk={ask} /> : <div className="a2-roost__room">{body}</div>}
    </Scene>
  );
}
