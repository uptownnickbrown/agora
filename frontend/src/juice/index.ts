/* The juice toolkit. One import for everything that makes a tap feel good:

     import { sfx, haptic, fx, RollNumber } from "../juice";            */
export { sfx, useMuted } from "./sfx";
export type { SfxName } from "./sfx";
export { haptic } from "./haptics";
export type { HapticName } from "./haptics";
export { fx, FxLayer, pointOf } from "./fx";
export type { FxPoint } from "./fx";
export { RollNumber, useRoll } from "./RollNumber";
export { reducedMotion, setTimeScale, clamp } from "./motion";
