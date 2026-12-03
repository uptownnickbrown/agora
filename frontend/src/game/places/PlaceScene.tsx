/* PlaceScene: the Scene wrapper filled in from the place registry. The header
   band is cropped from the town painting around the place's building, in
   whichever repaint the town is wearing, so every place has art today and the
   weather follows you indoors.

     export function Market() {
       return (
         <PlaceScene place="market" sub="12 goods trading today">
           ...your screen...
         </PlaceScene>
       );
     }                                                                    */
import React from "react";
import { Scene, SceneArt, useIsDesktop } from "../../ui";
import { placeDef, PlaceId, townArt } from "../places";
import { useGame, useVariant } from "../store";

export function PlaceScene({ place, title, sub, art, actions, narrow, bandExtra, className, children }: {
  place: PlaceId;
  /** override the registry's name / blurb */
  title?: React.ReactNode;
  sub?: React.ReactNode;
  /** dedicated scene art instead of the town crop */
  art?: SceneArt;
  actions?: React.ReactNode;
  narrow?: boolean;
  bandExtra?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}) {
  const def = placeDef(place);
  const variant = useVariant();
  const go = useGame((s) => s.go);
  const desktop = useIsDesktop();
  const crop: SceneArt = art ?? {
    src: townArt(variant),
    x: def.crop.x, y: def.crop.y,
    zoom: desktop ? def.crop.zoomWide ?? def.crop.zoom : def.crop.zoom,
  };
  const over: SceneArt | undefined = art || !def.scene ? undefined
    : { src: def.scene.src, x: def.scene.x, y: def.scene.y, zoom: 1, aspect: def.scene.aspect };
  return (
    <Scene title={title ?? def.name} sub={sub ?? def.blurb} art={crop} scene={over} onBack={() => go("town")}
           actions={actions} narrow={narrow} bandExtra={bandExtra} className={className}>
      {children}
    </Scene>
  );
}
