/* The place registry, part two: which component renders each place.
   To replace a legacy place, build the new screen (wrapped in <PlaceScene>)
   and point its id at it here. That is the whole swap. */
import React from "react";
import type { PlaceId } from "../places";
import {
  CaravanPlace, CrierPlace, DocksPlace, GuildPlace, MarketPlace, RecapPlace,
  RingPlace, RoostPlace, ShopPlace, TavernPlace, WorkshopPlace,
} from "./legacy";

export const PLACE_VIEWS: Record<Exclude<PlaceId, "town">, React.ComponentType> = {
  market: MarketPlace,
  shop: ShopPlace,
  workshop: WorkshopPlace,
  docks: DocksPlace,
  ring: RingPlace,
  roost: RoostPlace,
  crier: CrierPlace,
  guild: GuildPlace,
  tavern: TavernPlace,
  caravan: CaravanPlace,
  recap: RecapPlace,
};

export { PlaceScene } from "./PlaceScene";
