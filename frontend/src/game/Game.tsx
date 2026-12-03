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
import { Art, Btn, Sheet } from "../ui";
import { DevDrawer } from "./dev/DevDrawer";
import { Hud } from "./hud/Hud";
import { HonoursSheet } from "./hud/honours";
import { GuideSheet, MenuSheet } from "./hud/Menu";
import { ProfileSheet } from "./hud/ProfileSheet";
import { Arrival } from "./arrival/Arrival";
import { arrivalDue } from "./arrival/flow";
import { Nav } from "./hud/Nav";
import { useBadgePulse } from "./hud/pulse";
import { Toasts } from "./hud/Toasts";
import { MomentStage } from "./moments/MomentStage";
import { PipSheet } from "./pip/PipSheet";
import { PerchDock, PipPerch } from "./pip/perch";
import { PLACE_VIEWS, retryPlaces } from "./places/index";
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

const CHUNK_RE = /dynamically imported module|importing a module script|loading chunk|chunkloaderror|failed to fetch/i;

/** A place that cannot open (its code did not arrive, or it threw while drawing) must not take the
    town down with it: the HUD and the nav stay, and the stage shows a card with a way out. A missing
    chunk usually means a new build went out mid-session, so the first time we simply reload. */
class PlaceBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) {
    if (!CHUNK_RE.test(String(error?.message ?? error))) return;
    try {
      const last = Number(sessionStorage.getItem("a2_chunk_reload")) || 0;
      if (Date.now() - last > 60_000 && navigator.onLine !== false) {
        sessionStorage.setItem("a2_chunk_reload", String(Date.now()));
        location.reload();
      }
    } catch { /* no session storage: the card is enough */ }
  }
  render() {
    if (!this.state.error) return this.props.children;
    // A browser remembers a module that failed to load for as long as the page lives, so asking again in place
    // cannot work: the door only opens on a fresh page (the address brings you straight back here).
    const chunk = CHUNK_RE.test(String(this.state.error?.message ?? this.state.error));
    const again = () => { if (chunk) location.reload(); else { retryPlaces(); this.setState({ error: null }); } };
    return (
      <div className="a2-stuck" role="alert">
        <Art className="a2-stuck__pip" src="/assets/pip/pip_thinking.png" fallback={<img src="/assets/pip/pip_talking.png" alt="" />} />
        <h2>That door is stuck</h2>
        <p>The town did not hand over this place just now. Nothing is lost. Give the door another push, or head back to the square.</p>
        <div className="a2-stuck__btns">
          <Btn variant="gold" size="lg" onClick={again}>Try the door again</Btn>
          <Btn onClick={() => useGame.getState().go("town")}>Back to town</Btn>
        </div>
      </div>
    );
  }
}

/** The last line of defence: anything that throws while the shell draws lands here instead of a blank page. */
class ShellBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Splash action={<Btn variant="gold" onClick={() => location.reload()}>Open the town again</Btn>}>
        Something in town came loose. Nothing is lost: the town keeps the till.
      </Splash>
    );
  }
}

function PlaceView({ place, views, reset }: { place: keyof PlaceViews; views: PlaceViews; reset: number }) {
  const View = views[place];
  const still = reducedMotion();
  return (
    <motion.div className="a2-view"
                initial={still ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, transition: { duration: still ? 0 : 0.16 } }}
                transition={{ duration: 0.22, delay: 0.08 }}>
      <PlaceBoundary key={reset}>
        <React.Suspense fallback={<PlaceLoading />}><View key={reset} /></React.Suspense>
      </PlaceBoundary>
    </motion.div>
  );
}

/** Back was pressed while the shop rush is running: ask before the counter is left unattended. */
function LeaveCounter() {
  const ask = useGame((s) => s.leaveAsk);
  const answer = useGame((s) => s.answerLeave);
  return (
    <Sheet open={!!ask} onClose={() => answer(false)} title="Leave the counter?"
           sub="Your doors are open and the clock keeps running. Customers will not wait for you."
           icon={<img src="/assets/ui/bell.png" alt="" />}
           footer={<>
             <Btn variant="gold" size="lg" block onClick={() => answer(false)}>Stay at the counter</Btn>
             <Btn block onClick={() => answer(true)}>Leave anyway</Btn>
           </>} />
  );
}

/** An instructor opening a world they do not play in goes straight to the console: asking /state first only to be
    told 403 put an error in the console on every load. */
export function Game(props: { me: Me; wid: string; onLeave: () => void }) {
  const { me, wid, onLeave } = props;
  // /auth/me lists an instructor's owned worlds too, as merchant "Instructor" (no Player row there): those are not played in.
  const playsHere = me.worlds.some((w) => w.world_id === wid && !(me.is_instructor && w.merchant === "Instructor"));
  if (me.is_instructor && !playsHere) return <InstructorConsole wid={wid} onLeave={onLeave} />;
  return <PlayerGame {...props} />;
}

function PlayerGame({ me, wid, onLeave }: { me: Me; wid: string; onLeave: () => void }) {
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

  // The Market Wars pulse ("+80 to House Bellows") has to hear a score wherever it is made: a fish put back straight
  // from the dawn used to meet the house objective in silence, because the pulse only woke once the Guild's code had
  // loaded. It installs itself once and does nothing outside the Wars.
  useEffect(() => {
    import("./places/guild/WarsPulse").then((m) => m.installWarsPulse()).catch(() => {});
  }, []);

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

  return (
    <ShellBoundary>
      <GameShell me={me} onLeave={onLeave} tour={tour === "student" ? <GameTour onDone={endTour} /> : null} />
    </ShellBoundary>
  );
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
      <PerchDock />
      <Nav />
      <MenuSheet open={menu} onClose={() => setMenu(false)} me={me} onLeave={onLeave} />
      <GuideSheet open={guide} onClose={() => setGuide(false)} />
      <ProfileSheet />
      <HonoursSheet />
      <LeaveCounter />
      <Arrival />
      <PipPerch />
      {pip !== undefined ? pip : <PipSheet />}
      <MomentStage />
      {state.world.dev && <DevDrawer />}
      <FxLayer />
    </div>
  );
}
