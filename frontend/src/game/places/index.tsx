/* The place registry, part two: which component renders each place.
   Every place is code-split: its screen loads the first time somebody walks
   there, so the main chunk stays small. To replace a legacy place, build the
   new screen (wrapped in <PlaceScene>) and point its id at it with one line:

     market: lazyPlace(() => import("./market"), "Market"),

   (module and the name of its exported component). That is the whole swap. */
import React from "react";
import type { PlaceId } from "../places";
import { useGame } from "../store";

/* A place whose code failed to arrive (the network dropped, or a deploy replaced the chunk) can be asked for again:
   React.lazy remembers a failure for good, so each retry makes a fresh one. */
let attempt = 0;
const waiting = new Set<() => void>();
const subscribe = (fn: () => void) => { waiting.add(fn); return () => { waiting.delete(fn); }; };
/** Ask for every place's code afresh (the "That door is stuck" card's button). */
export function retryPlaces() { attempt += 1; waiting.forEach((fn) => fn()); }

function lazyPlace<M extends Record<string, any>>(load: () => Promise<M>, name: keyof M & string): React.ComponentType<any> {
  const made = new Map<number, React.ComponentType<any>>();
  const make = () => React.lazy(() => load().then((m) => ({ default: m[name] as React.ComponentType<any> })));
  return function Place(props: any) {
    const n = React.useSyncExternalStore(subscribe, () => attempt);
    let Lazy = made.get(n);
    if (!Lazy) { Lazy = make(); made.set(n, Lazy); }
    return React.createElement(Lazy, props);
  };
}

/** A place that opens on a room named in the address: `#/{wid}/shop?room=row`. */
function withRoom<P extends { initial?: any }>(Lazy: React.ComponentType<P>, rooms: string[]): React.ComponentType {
  return function Routed() {
    const room = useGame((s) => s.params.room);
    const initial = room && rooms.includes(room) ? room : undefined;
    return React.createElement(Lazy as any, { initial });
  };
}
const legacy = (name: string) => lazyPlace(() => import("./legacy"), name as any);

export const PLACE_VIEWS: Record<Exclude<PlaceId, "town">, React.ComponentType> = {
  market: lazyPlace(() => import("./market"), "Market"),
  shop: withRoom(lazyPlace(() => import("./shop/Shop"), "Shop"), ["home", "stock", "dress", "row"]),
  workshop: lazyPlace(() => import("./workshop/Workshop"), "Workshop"),
  docks: lazyPlace(() => import("./docks/Docks"), "Docks"),
  ring: lazyPlace(() => import("./ring"), "Ring"),
  roost: lazyPlace(() => import("./roost/Roost"), "Roost"),
  crier: lazyPlace(() => import("./crier"), "Crier"),
  guild: lazyPlace(() => import("./guild"), "Guild"),
  tavern: lazyPlace(() => import("./tavern"), "Tavern"),
  caravan: lazyPlace(() => import("./caravan"), "Caravan"),
  recap: legacy("RecapPlace"),
};

export { PlaceScene } from "./PlaceScene";
