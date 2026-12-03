/* The five-slot thumb nav (phones). It is a flex sibling of the stage inside
   the fixed shell, so it is pinned to the screen by construction. Pip perches
   in the fifth slot: he never floats over the game. */
import React from "react";
import { Art, Badge, cx } from "../../ui";
import { haptic } from "../../juice";
import { badgesOf } from "../model";
import { NAV_SLOTS, PlaceId } from "../places";
import { usePerch } from "../pip/perch";
import { useGame } from "../store";
import { usePulse } from "./pulse";

export function Nav() {
  const state = useGame((s) => s.state);
  const signals = useGame((s) => s.signals);
  const crierSeen = useGame((s) => s.crierSeenDay);
  const shopSeen = useGame((s) => s.shopSeenDay);
  const place = useGame((s) => s.place);
  const pipOpen = useGame((s) => s.pip.open);
  const go = useGame((s) => s.go);
  const resetPlace = useGame((s) => s.resetPlace);
  const openPip = useGame((s) => s.openPip);
  const badges = badgesOf(state, signals, crierSeen, shopSeen);
  const pulse = usePulse((s) => s.ids);
  const talking = usePerch((s) => !!s.line);
  const pipNews = !!(state?.nudge || state?.check_available);

  return (
    <nav className="a2-rail a2-nav" aria-label="Places">
      {NAV_SLOTS.map((slot) => {
        const isPip = slot.id === "pip";
        const on = isPip ? pipOpen : place === slot.id;
        const badge = isPip || slot.id === "town" ? null : badges[slot.id as PlaceId] ?? null;
        return (
          <button key={slot.id} type="button" data-nav={slot.id}
                  className={cx("a2-nav__slot", on && "is-on", isPip && "a2-nav__slot--pip", isPip && pipNews && "has-news", isPip && talking && "is-talking")}
                  aria-current={on ? "page" : undefined}
                  aria-label={isPip ? (pipNews ? "Pip has something for you" : "Talk to Pip") : slot.label}
                  onClick={() => { haptic("tap"); if (isPip) openPip(); else if (on) resetPlace(); else go(slot.id); }}>
            <span className="a2-nav__icon">
              <Art src={slot.icon} />
              {badge && <Badge count={badge.count} tone={badge.tone === "terra" ? undefined : badge.tone} pulse={pulse[slot.id as PlaceId]} />}
              {isPip && pipNews && <Badge tone="gold" />}
            </span>
            {slot.label}
          </button>
        );
      })}
    </nav>
  );
}
