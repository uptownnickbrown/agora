/* The town project on the town map: the lighthouse standing on the rocks by the water, in an arched parchment niche,
   filling as the fund rises and lit once it is built. Tapping it walks to the Guild's lighthouse room
   (`guild?room=lighthouse`), where the fund, the givers and the gift stepper live. */
import React from "react";
import { haptic, sfx } from "../../juice";
import { cx } from "../../ui";
import type { ProjectView } from "../types";
import { Lighthouse } from "./Lighthouse";
import "./project.css";

export function MapLighthouse({ p, onOpen, still }: { p: ProjectView; onOpen?: (el: HTMLElement) => void; still?: boolean }) {
  const lit = p.state === "lit";
  if (p.state === "failed") return null;
  // Built: the lighthouse is in the painting now (town/<variant>_lit.webp), on the point by the Tavern. The button
  // sits over it with a plaque like every other place on the map.
  if (lit) {
    return (
      <button type="button" className="a2-maplh a2-maplh--built" aria-label={`${p.name}: lit. Your class built it.`} title="The class built this"
              onPointerDown={() => { sfx.play("tap"); haptic("tap"); }}
              onClick={(e) => onOpen?.(e.currentTarget)}>
        <span className="a2-maplh__plaque">Lighthouse</span>
      </button>
    );
  }
  const label = lit ? `${p.name}: lit` : p.state === "funded" ? `${p.name}: fully funded` : `${p.name}: ${p.pct}% funded`;
  return (
    <button type="button" className={cx("a2-maplh", lit && "is-lit")} aria-label={label} title={label}
            onPointerDown={() => { sfx.play("tap"); haptic("tap"); }}
            onClick={(e) => onOpen?.(e.currentTarget)}>
      <Lighthouse pct={p.pct} lit={lit} size={52} still={still} />
      <span className="a2-maplh__plaque">{lit ? "Lit" : `${p.pct}%`}</span>
    </button>
  );
}
