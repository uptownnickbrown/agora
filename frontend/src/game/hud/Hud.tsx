/* The HUD: one row. Portrait with the rank ring, coppers that roll and show
   their deltas, effort, the streak flame, sound, menu. On desktop the same
   rail also carries the brand, the nav tabs and the day. It is a rail, not an
   overlay: opaque, in the layout, never translucent over content. */
import React, { useEffect, useRef, useState } from "react";
import { RollNumber, sfx, useMuted } from "../../juice";
import { Art, Badge, cx, Icon, IconBtn, Portrait } from "../../ui";
import { badgesOf, portraitUrl, rankOf, streakOf } from "../model";
import { NAV_SLOTS, PlaceId } from "../places";
import { useGame } from "../store";
import { usePulse } from "./pulse";

/** Floating "+12 / −3" under a stat whenever its value moves. Each delta owns
    its own removal timer, so rapid changes never leave stale nodes behind. */
function useDeltas(value: number | undefined) {
  const [deltas, setDeltas] = useState<{ id: number; amount: number }[]>([]);
  const prev = useRef(value);
  const seq = useRef(0);
  const timers = useRef(new Set<number>());
  useEffect(() => () => { timers.current.forEach((t) => window.clearTimeout(t)); }, []);
  useEffect(() => {
    if (value == null) return;
    const before = prev.current;
    prev.current = value;
    if (before == null || before === value) return;
    const id = seq.current++;
    setDeltas((ds) => [...ds.slice(-2), { id, amount: value - before }]);
    const t = window.setTimeout(() => {
      timers.current.delete(t);
      setDeltas((ds) => ds.filter((d) => d.id !== id));
    }, 1300);
    timers.current.add(t);
  }, [value]);
  return deltas;
}

function Deltas({ deltas }: { deltas: { id: number; amount: number }[] }) {
  return (
    <>
      {deltas.map((d) => (
        <span key={d.id} className={cx("a2-stat__delta", d.amount < 0 && "is-loss")}>
          {d.amount > 0 ? "+" : "−"}{Math.abs(d.amount).toLocaleString()}
        </span>
      ))}
    </>
  );
}

const compact = (n: number) => (n >= 100_000 ? `${Math.round(n / 1000).toLocaleString()}k` : n.toLocaleString());

export function Hud({ onMenu, onGuide }: { onMenu: () => void; onGuide: () => void }) {
  const state = useGame((s) => s.state);
  const signals = useGame((s) => s.signals);
  const crierSeen = useGame((s) => s.crierSeenDay);
  const shopSeen = useGame((s) => s.shopSeenDay);
  const streakCache = useGame((s) => s.streakCache);
  const place = useGame((s) => s.place);
  const go = useGame((s) => s.go);
  const resetPlace = useGame((s) => s.resetPlace);
  const openPip = useGame((s) => s.openPip);
  const pipOpen = useGame((s) => s.pip.open);
  const muted = useMuted();
  const pulse = usePulse((s) => s.ids);
  const setDevOpen = useGame((s) => s.setDevOpen);

  const held = useGame((s) => s.purseHeld);
  const coins = state ? Math.max(0, state.player.coins - held) : undefined;
  const effort = state?.player.effort;
  const coinDeltas = useDeltas(coins);
  const effortDeltas = useDeltas(effort);
  const purse = useRef<HTMLButtonElement>(null);

  // A gain you did not watch fly in still deserves a sound and a bump.
  const lastCoins = useRef(coins);
  useEffect(() => {
    const before = lastCoins.current;
    lastCoins.current = coins;
    if (before == null || coins == null || coins === before) return;
    const el = purse.current;
    if (el) { el.classList.remove("a2-bump"); void el.offsetWidth; el.classList.add("a2-bump"); }
  }, [coins]);

  if (!state) return <header className="a2-rail a2-hud" />;

  const rank = rankOf(state);
  const streak = streakOf(state, streakCache);
  const cap = state.effort_cap || 40;
  const perDay = state.effort_per_day || 20;
  const brimming = state.player.effort > cap - perDay;
  const badges = badgesOf(state, signals, crierSeen, shopSeen);
  const pipNews = !!(state.nudge || state.check_available);
  // The first session: fewer meters, and the one that is not obvious says what it is.
  const newcomer = (state.player.renown ?? 0) === 0 && !state.world.demo;

  return (
    <header className="a2-rail a2-hud">
      <div className="a2-hud__brand">
        <Art src="/assets/brand/agora_crest.png" />
        <b>AGORA</b>
      </div>

      <nav className="a2-tabs" aria-label="Places">
        {NAV_SLOTS.map((slot) => {
          const on = slot.id === "pip" ? pipOpen : place === slot.id;
          const badge: { count?: number } | null =
            slot.id === "pip" ? (pipNews ? {} : null) : slot.id === "town" ? null : badges[slot.id as PlaceId] ?? null;
          return (
            <button key={slot.id} type="button" data-nav={slot.id} className={cx("a2-tabs__tab", on && "is-on")}
                    aria-current={on ? "page" : undefined}
                    onClick={() => (slot.id === "pip" ? openPip() : on ? resetPlace() : go(slot.id))}>
              <Art src={slot.icon} />{slot.label}
              {badge && <Badge count={badge.count} tone="gold" pulse={pulse[slot.id as PlaceId]} />}
            </button>
          );
        })}
      </nav>

      <button type="button" className="a2-hud__me" onClick={onMenu} aria-label="Your merchant and menu">
        <Portrait name={state.player.merchant} src={portraitUrl(state.player.portrait)} size={42}
                  ring={rank.known ? rank.progress : 0} />
        <span className="a2-hud__who">
          <b>{state.player.shop_name || state.player.merchant}</b>
          <span>{rank.known ? rank.name : `${state.player.aptitude} specialist`}</span>
        </span>
      </button>

      <span className="a2-spacer" />
      <span className="a2-hud__day"><span className="a2-hud__wk">Week {state.world.week} · </span>Day {state.world.day}</span>

      <button type="button" ref={purse} className="a2-stat" data-fx-target="purse" onClick={onGuide}
              aria-label={`${(coins ?? 0).toLocaleString()} coppers`}>
        <img src="/assets/ui/coin.png" alt="" />
        <RollNumber value={coins ?? 0} format={compact} hold />
        <Deltas deltas={coinDeltas} />
      </button>

      <button type="button" className={cx("a2-stat", brimming && "is-brimming")} data-fx-target="effort" onClick={onGuide}
              aria-label={`${state.player.effort} of ${cap} effort`}
              title={brimming ? `Anything over ${cap} at dawn is lost. Spend some today.` : undefined}>
        <img src="/assets/ui/effort_token.png" alt="" />
        <RollNumber value={state.player.effort} duration={350} hold /><small>/{cap}</small>
        {newcomer && <small className="a2-stat__word">effort</small>}
        <Deltas deltas={effortDeltas} />
      </button>

      {/* A brand-new merchant has no streak to read yet: the flame arrives with the first day kept. */}
      {!(newcomer && streak < 2) && (
        <button type="button" className={cx("a2-stat a2-stat--streak", streak < 2 && "is-cold")} data-fx-target="streak"
                onClick={onGuide} aria-label={`${streak} day streak`}>
          <img src="/assets/ui/icon_flame.png" alt="" />
          {streak}
        </button>
      )}

      {state.world.dev && (
        <IconBtn className="a2-hud__dev" label="Playtest drawer" icon={<Icon.wrench />} onClick={() => setDevOpen(true)} />
      )}
      <IconBtn className={state.world.dev ? "a2-hud__sound is-crowded" : "a2-hud__sound"}
               label={muted ? "Turn sound on" : "Turn sound off"} icon={muted ? <Icon.soundOff /> : <Icon.soundOn />}
               onClick={() => sfx.toggle()} />
      <IconBtn label="Menu" icon={<Icon.menu />} onClick={onMenu} />
    </header>
  );
}
