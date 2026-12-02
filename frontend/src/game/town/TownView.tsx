/* The town, wired to the store: the map on its stage, Today, and the feed.
   Phone: the map fills the width under the HUD with the Today tray beneath.
   Desktop: the map is a framed painting between a Today panel and the feed. */
import React, { useEffect, useRef } from "react";
import { animate, usePresence } from "motion/react";
import { api } from "../../api";
import { fx, reducedMotion, sfx } from "../../juice";
import { useIsDesktop, useMedia } from "../../ui";
import { pipSay } from "../pip/perch";
import { badgesOf, crierUnread, errandsOf, feedOf, headlineOf, nearYou, patronOf, rankOf, standingsOf, stillOpen, streakOf, tonightOf } from "../model";
import { inForce } from "../moments/events";
import { WarsRibbon } from "./Today";
import { placeDef, PlaceId } from "../places";
import { useGame, useVariant } from "../store";
import { usePulse } from "../hud/pulse";
import { Feed } from "./Feed";
import { Today } from "./Today";
import { TownMap } from "./TownMap";
import { MapLighthouse } from "./Project";

/** Re-evaluates the clock-driven repaint every few minutes. */
function useNowTick(ms = 5 * 60_000) {
  const [, force] = React.useReducer((n: number) => n + 1, 0);
  useEffect(() => { const t = window.setInterval(force, ms); return () => window.clearInterval(t); }, [ms]);
}

/** Why the town looks different. Pip says it once, the first time the painting changes. */
export const REPAINT_LINES: Partial<Record<string, string>> = {
  festival: "Lanterns are up: festival week. Visitors are in town with money to spend, so keep your shelves full.",
  drought: "The fields have gone dry. Grain is scarce, and anything made from it will cost more to make.",
  smog: "Smoke over the works today. Dirty workshops cost everyone a little, so it pays to run a clean one.",
  tournament: "Banners are out: the Houses are at it. Renown, rush stars, errands, good calls and fish put back all score for yours this week.",
  rain: "Rain on the cobbles. A quiet day for walking, and a good one for tending your shop.",
};

/** The brass tag under your shop on the map, for the dearest thing you have endowed. */
const PATRON_TAG: Record<string, string> = { lamp: "Your lamp", bench: "Your bench", well: "Your well", clock: "Your clock", statue: "Your statue", stone: "Your statue" };

export function TownView() {
  const state = useGame((s) => s.state);
  const signals = useGame((s) => s.signals);
  const crierSeen = useGame((s) => s.crierSeenDay);
  const shopSeen = useGame((s) => s.shopSeenDay);
  const place = useGame((s) => s.place);
  const from = useGame((s) => s.from);
  const go = useGame((s) => s.go);
  const openPip = useGame((s) => s.openPip);
  const pushMoment = useGame((s) => s.pushMoment);
  const setProfileOpen = useGame((s) => s.setProfileOpen);
  const toFund = () => go("guild", { params: { room: "lighthouse" } });
  const offline = useGame((s) => s.offline);
  const desktop = useIsDesktop();
  const shortPhone = useMedia("(max-height: 700px) and (max-width: 899px)");
  const zoom = useRef<HTMLDivElement>(null);
  const [isPresent, safeToRemove] = usePresence();
  useNowTick();
  const variant = useVariant();
  const pulse = usePulse((s) => s.ids);
  const devVariant = useGame((s) => s.devVariant);
  const playerId = useGame((s) => s.state?.player.id);
  const live = useGame((s) => s.live);
  const streakCache = useGame((s) => s.streakCache);

  // When the town repaints for something special, Pip says why, once per repaint per device.
  useEffect(() => {
    if (!playerId || devVariant) return;
    const key = `a2_repaint_${playerId}`;
    let seen: string | null = null;
    try { seen = localStorage.getItem(key); } catch { /* private mode */ }
    const line = REPAINT_LINES[variant];
    if (!line) {
      if (seen && !["dusk", "night"].includes(variant)) { try { localStorage.removeItem(key); } catch { /* ignore */ } }
      return;
    }
    if (seen === variant) return;
    // Said in the square only (it is about the painting), and remembered once it has actually been said: it used to
    // follow the player into the Caravan and sit on the haggle buttons.
    const t = window.setTimeout(() => {
      pipSay("repaint", { line }, { place: "town", onShown: () => { try { localStorage.setItem(key, variant); } catch { /* ignore */ } } });
    }, 1400);
    return () => window.clearTimeout(t);
  }, [variant, playerId, devVariant]);

  // Travel: leaving, the camera pushes in on the building you tapped;
  // arriving, it pulls back from the one you left.
  useEffect(() => {
    const el = zoom.current;
    if (!el) { if (!isPresent) safeToRemove?.(); return; }
    const spot = placeDef(isPresent ? (from ?? "town") : place).spot;
    el.style.transformOrigin = spot ? `${spot.x * 100}% ${spot.y * 100}%` : "50% 50%";
    if (reducedMotion()) { if (!isPresent) safeToRemove?.(); return; }
    if (!isPresent) {
      const a = animate(el, { scale: [1, 1.9], opacity: [1, 0] }, { duration: 0.34, ease: [0.5, 0, 0.75, 0] });
      a.then(() => safeToRemove?.());
      return () => a.stop();
    }
    if (from && from !== "town") {
      const a = animate(el, { scale: [1.5, 1], opacity: [0, 1] }, { duration: 0.5, ease: [0.22, 1, 0.36, 1] });
      return () => a.stop();
    }
    const a = animate(el, { scale: [1.06, 1], opacity: [0, 1] }, { duration: 0.6, ease: [0.22, 1, 0.36, 1] });
    return () => a.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPresent]);

  if (!state) return null;

  /** Collect the renown for finished errands (POST /errands/collect, v2). */
  const collect = async (el: HTMLElement) => {
    const { wid, refresh, refreshSignals, notify, offline } = useGame.getState();
    if (offline) { sfx.play("success"); fx.burst({ at: el, n: 10, dist: 60 }); fx.floatText({ at: el, text: "+15 renown", tone: "star" }); return; }
    try {
      const out = await api.post(`/worlds/${wid}/errands/collect`);
      const gained = Number(out?.renown_gained) || 0;
      if (gained > 0) {
        sfx.play("success");
        fx.burst({ at: el, n: 10, dist: 60 });
        fx.floatText({ at: el, text: `+${gained} renown`, tone: "star" });
      }
      await refresh();
      refreshSignals(true);
      // A rank earned here is staged by the store when refresh() sees the new
      // rank (staging it again from this response showed the moment twice).
    } catch (e: any) { notify(e?.message || "The Guild's clerk is out. Try again.", true); }
  };

  const patron = patronOf(state);
  const badges = badgesOf(state, signals, crierSeen, shopSeen);
  const errands = errandsOf(state, signals, crierSeen);
  const headline = headlineOf(state, signals);
  const unread = crierUnread(state, signals, crierSeen);
  const onGo = (p: PlaceId) => go(p);
  // The top of the class, strolling the square (never you, never invented).
  const folk = standingsOf(signals).filter((x) => !x.you && x.merchant !== state.player.merchant).slice(0, 4)
    .map((x) => ({ name: x.merchant, portrait: x.portrait }));

  const today = (roomy: boolean) => (
    <Today week={state.world.week} day={state.world.day} errands={errands.items} chestReady={errands.chestReady}
           secsToClose={state.world.secs_to_close} headline={headline}
           effort={state.player.effort} effortCap={state.effort_cap || 40} effortPerDay={state.effort_per_day || 20}
           pipLine={state.nudge} crierUnread={unread} onGo={onGo} onPip={() => openPip()} roomy={roomy}
           onChest={() => useGame.getState().openChest()}
           onCollect={collect}
           onName={state.player.profile_set?.shop_name === false && !offline ? () => setProfileOpen(true) : undefined}
           claimed={errands.claimed} live={live} open={stillOpen(state, signals)}
           tonight={tonightOf(state, signals, streakOf(state, streakCache))} rank={rankOf(state)}
           onGoTo={(p, params) => go(p, params ? { params } : undefined)}
           onDawn={state.dawn?.day != null && !offline ? () => { void useGame.getState().checkDawn(true); } : undefined}
           wars={signals.wars} project={signals.project} onProject={toFund}
           force={inForce(state)} near={nearYou(state, signals)} />
  );

  return (
    <div className="a2-town" data-variant={variant} data-leaving={isPresent ? undefined : ""}>
      {desktop && <aside className="a2-town__side a2-parchment">{today(true)}</aside>}
      {!desktop && !shortPhone && signals.wars && signals.wars.status !== "idle" && <WarsRibbon w={signals.wars} onOpen={() => go("guild", { params: { room: "wars" } })} />}
      <div className="a2-town__stage" ref={zoom}>
        <TownMap variant={variant} badges={badges} pulse={pulse} folk={folk} quiet={state.badges?.ring != null ? [] : ["ring"]} onPick={(p) => go(p)}
                 lit={signals.project?.state === "lit" || (state.world.conditions ?? []).some((c) => c.kind === "lighthouse")}>
          {signals.project && <MapLighthouse p={signals.project} onOpen={toFund} />}
          {patron && (
            <button type="button" className={patron.first_patron ? "a2-mappatron is-first" : "a2-mappatron"} onClick={() => go("guild", { params: { room: "patrons" } })}
                    aria-label={`${patron.first_patron ? "You are First Patron of Agora. " : ""}${patron.best?.fixture ?? "Your plaque"}: ${patron.total.toLocaleString()} coppers endowed. Open the Patrons' Wall.`}>
              <i aria-hidden="true" /><span>{patron.first_patron ? "First Patron" : PATRON_TAG[patron.best?.tier ?? ""] ?? "Your plaque"}</span><i aria-hidden="true" />
            </button>
          )}
        </TownMap>
      </div>
      {desktop
        ? (
          <aside className="a2-town__side a2-town__side--feed a2-parchment">
            <Feed headline={headline} crierUnread={unread} items={feedOf(state, signals)}
                  standings={standingsOf(signals)} me={state.player.merchant} onGo={onGo} />
          </aside>
        )
        : (
          <div className="a2-town__tray a2-parchment">
            {/* On a short phone the map fills the screen: the Wars line rides at the top of the tray, where it is the
                first thing in view under the painting, instead of pushing the whole Today panel below the fold. */}
            {shortPhone && signals.wars && signals.wars.status !== "idle" && <WarsRibbon w={signals.wars} onOpen={() => go("guild", { params: { room: "wars" } })} />}
            {today(false)}
          </div>
        )}
    </div>
  );
}
