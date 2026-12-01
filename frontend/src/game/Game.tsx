/* The game shell. A fixed flex column:

     HUD rail        (one row; opaque; on desktop it also carries the nav)
     main / stage    (the town or a place; each view scrolls itself)
     nav rail        (five thumb slots on phones)

   plus separate overlay layers that are siblings of the above and never live
   inside a scrolling, filtered or transformed ancestor: sheets (portal),
   the moment stage, the dev drawer and the FX layer. That structure is what
   fixes the v1 shell bugs by construction: the nav cannot ride the page, Pip
   cannot cover a control, bars are opaque, and toasts have one home. */
import React, { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { Me } from "../api";
import { FxLayer, reducedMotion } from "../juice";
import { Toast as LegacyToast } from "../legacy/ui";
import { Tour } from "../tour";
import { Art, Btn } from "../ui";
import { DevDrawer } from "./dev/DevDrawer";
import { Hud } from "./hud/Hud";
import { GuideSheet, MenuSheet } from "./hud/Menu";
import { ProfileSheet } from "./hud/ProfileSheet";
import { Arrival } from "./arrival/Arrival";
import { arrivalDue } from "./arrival/flow";
import { Nav } from "./hud/Nav";
import { useBadgePulse } from "./hud/pulse";
import { Toasts } from "./hud/Toasts";
import { MomentStage } from "./moments/MomentStage";
import { PipSheet } from "./pip/PipSheet";
import { PipPerch } from "./pip/perch";
import { PLACE_VIEWS } from "./places/index";
import { useGame, useVariant } from "./store";
import { GameTour } from "./tour/GameTour";
import { TownView } from "./town/TownView";
import "../styles/base.css";
import "./game.css";

/** Marks <html> while a v2 screen is up, so the ground is parchment instead
    of the legacy dark scrim (styles/base.css). */
export function useA2Ground(on: boolean) {
  useEffect(() => {
    if (!on) return;
    document.documentElement.classList.add("a2-on");
    return () => document.documentElement.classList.remove("a2-on");
  }, [on]);
}

export function Splash({ title = "AGORA", children, action }: { title?: string; children?: React.ReactNode; action?: React.ReactNode }) {
  useA2Ground(true);
  return (
    <div className="a2 a2-splash">
      <Art className="a2-splash__crest" src="/assets/brand/agora_crest.png" />
      <h1>{title}</h1>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

/** The legacy instructor console, exactly as v1 rendered it. */
function InstructorConsole({ wid, onLeave, back }: { wid: string; onLeave: () => void; back?: () => void }) {
  const notify = useGame((s) => s.notify);
  const toasts = useGame((s) => s.toasts);
  const dismiss = useGame((s) => s.dismissToast);
  const [itab, setItab] = useState("dashboard");
  const [tour, setTour] = useState<string | null>(() => localStorage.getItem("agora_tour"));
  const endTour = useCallback(() => { localStorage.removeItem("agora_tour"); setTour(null); }, []);
  const say = useCallback((m: string, e?: boolean) => notify({ message: m, tone: e ? "error" : "info", sound: false }), [notify]);
  const latest = toasts[toasts.length - 1];
  return (
    <div className="shell">
      <div className="col">
        <div className="topbar">
          <div className="banner">AGORA</div>
          <span className="plaque">Instructor console</span>
          <span style={{ marginLeft: "auto" }} />
          {back && <button className="quiet" onClick={back}>Back to the game</button>}
          <button className="quiet" onClick={onLeave}>Worlds</button>
        </div>
        <React.Suspense fallback={<div className="panel">Opening the ledgers…</div>}>
          <InstructorScreen wid={wid} notify={say} tab={itab} setTab={setItab} />
        </React.Suspense>
        {tour === "instructor" && !back && <Tour role="instructor" go={setItab} onDone={endTour} />}
      </div>
      {latest && <LegacyToast key={latest.id} message={latest.message} error={latest.tone === "error"}
                              onDone={() => dismiss(latest.id)} />}
    </div>
  );
}

const InstructorScreen = React.lazy(() => import("../instructor").then((m) => ({ default: m.InstructorScreen })));

type PlaceViews = typeof PLACE_VIEWS;

/** What shows for the instant a place's code is on its way. */
function PlaceLoading() { return <div className="a2-view__loading" aria-hidden />; }

function PlaceView({ place, views, reset }: { place: keyof PlaceViews; views: PlaceViews; reset: number }) {
  const View = views[place];
  const still = reducedMotion();
  return (
    <motion.div className="a2-view"
                initial={still ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, transition: { duration: still ? 0 : 0.16 } }}
                transition={{ duration: 0.22, delay: 0.08 }}>
      <React.Suspense fallback={<PlaceLoading />}><View key={reset} /></React.Suspense>
    </motion.div>
  );
}

export function Game({ me, wid, onLeave }: { me: Me; wid: string; onLeave: () => void }) {
  const status = useGame((s) => s.status);
  const state = useGame((s) => s.state);
  const instructorView = useGame((s) => s.instructorView);
  const setInstructorView = useGame((s) => s.setInstructorView);
  const [tour, setTour] = useState<string | null>(() => localStorage.getItem("agora_tour"));
  const endTour = useCallback(() => { localStorage.removeItem("agora_tour"); setTour(null); }, []);

  useEffect(() => {
    useGame.getState().enter(wid);
    return () => useGame.getState().leave();
  }, [wid]);

  // Arriving from the join form: stage the welcome once the town has loaded.
  const playerId = state?.player.id;
  useEffect(() => {
    if (!playerId) return;
    let w: any = null;
    try { w = JSON.parse(sessionStorage.getItem("a2_welcome") || "null"); } catch { /* ignore */ }
    if (!w || w.wid !== wid) return;
    sessionStorage.removeItem("a2_welcome");
    // A brand-new merchant gets the full cold open (its wagon scene says the same thing, better).
    if (arrivalDue(useGame.getState().state)) return;
    useGame.getState().pushMoment({
      kind: "card", key: "welcome", eyebrow: "Welcome to the Agora", art: "/assets/events/merchant.png",
      title: `${w.merchant}, ${w.aptitude} specialist`,
      body: `Your wagon rolls in loaded with ${w.aptitude}. It is your specialty: you gather it three times as fast as anyone else. Sell some, set up shop, and see what the town will pay.`,
      cta: "Into town",
    });
  }, [playerId, wid]);

  const playing = status === "ready" && !!state && !(instructorView && me.is_instructor);
  useA2Ground(playing);

  // Instructors have no Player, so /state answers 403: that is how v1 detects them.
  if (status === "forbidden") return <InstructorConsole wid={wid} onLeave={onLeave} />;
  if (!state) {
    if (status === "error") {
      return (
        <Splash action={<Btn variant="gold" onClick={() => useGame.getState().refresh()}>Try again</Btn>}>
          The town gates are stuck. Check your connection and knock again.
        </Splash>
      );
    }
    return <Splash>Unrolling the map…</Splash>;
  }
  if (instructorView && me.is_instructor) {
    return <InstructorConsole wid={wid} onLeave={onLeave} back={() => setInstructorView(false)} />;
  }

  return <GameShell me={me} onLeave={onLeave} tour={tour === "student" ? <GameTour onDone={endTour} /> : null} />;
}

/** The playing shell: rails, stage, and the overlay layers. `Game` mounts it
    against the live store; the Lab mounts it against fixtures with stub
    `views` and its own `pip`. */
export function GameShell({ me, onLeave, tour, views = PLACE_VIEWS, pip }: {
  me: Me; onLeave: () => void;
  tour?: React.ReactNode;
  /** the component for each place (default: the registry in places/index.tsx) */
  views?: PlaceViews;
  /** replaces Pip's sheet (the Lab has no server for him to talk to) */
  pip?: React.ReactNode;
}) {
  const state = useGame((s) => s.state);
  const place = useGame((s) => s.place);
  const placeKey = useGame((s) => s.placeKey);
  const variant = useVariant();
  const [menu, setMenu] = useState(false);
  const [guide, setGuide] = useState(false);
  useBadgePulse();
  if (!state) return null;
  return (
    <div className="a2 a2-game" data-variant={variant}>
      <Hud onMenu={() => setMenu(true)} onGuide={() => setGuide(true)} />
      <main className="a2-main" data-fx-stage>
        <AnimatePresence initial={false}>
          {place === "town"
            ? <div className="a2-view a2-view--town" key="town"><TownView /></div>
            : <PlaceView key={place} place={place} views={views} reset={placeKey} />}
        </AnimatePresence>
        <Toasts />
        {tour}
      </main>
      <Nav />
      <MenuSheet open={menu} onClose={() => setMenu(false)} me={me} onLeave={onLeave} />
      <GuideSheet open={guide} onClose={() => setGuide(false)} />
      <ProfileSheet />
      <Arrival />
      <PipPerch />
      {pip !== undefined ? pip : <PipSheet />}
      <MomentStage />
      {state.world.dev && <DevDrawer />}
      <FxLayer />
    </div>
  );
}
