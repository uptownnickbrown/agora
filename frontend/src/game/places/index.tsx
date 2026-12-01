/* The place registry, part two: which component renders each place.
   Every place is code-split: its screen loads the first time somebody walks
   there, so the main chunk stays small. To replace a legacy place, build the
   new screen (wrapped in <PlaceScene>) and point its id at it with one line:

     market: lazyPlace(() => import("./market"), "Market"),

   (module and the name of its exported component). That is the whole swap. */
import React from "react";
import type { PlaceId } from "../places";

function lazyPlace<M extends Record<string, any>>(load: () => Promise<M>, name: keyof M & string): React.ComponentType {
  return React.lazy(() => load().then((m) => ({ default: m[name] as React.ComponentType })));
}
const legacy = (name: string) => lazyPlace(() => import("./legacy"), name as any);

export const PLACE_VIEWS: Record<Exclude<PlaceId, "town">, React.ComponentType> = {
  market: lazyPlace(() => import("./market"), "Market"),
  shop: lazyPlace(() => import("./shop/Shop"), "Shop"),
  workshop: lazyPlace(() => import("./workshop/Workshop"), "Workshop"),
  docks: legacy("DocksPlace"),
  ring: legacy("RingPlace"),
  roost: legacy("RoostPlace"),
  crier: legacy("CrierPlace"),
  guild: legacy("GuildPlace"),
  tavern: legacy("TavernPlace"),
  caravan: legacy("CaravanPlace"),
  recap: legacy("RecapPlace"),
};

export { PlaceScene } from "./PlaceScene";
