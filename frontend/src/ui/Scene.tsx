/* Scene: the frame every place lives in. A painted header band (the art), the
   title set into it, a way back to town, and a parchment "deck" that rises
   over the band and holds the place's content.

     <Scene title="Market Square" sub="Everything for sale today"
            art={{ src: "/assets/town/day.webp", x: 0.48, y: 0.62, zoom: 2.1 }}
            onBack={() => go("town")} actions={<IconBtn .../>}>
       ...content...
     </Scene>

   Most places should use <PlaceScene place="market"> (game/places/PlaceScene)
   which fills in the title, the art crop and the back button from the place
   registry and follows the town's current repaint. */
import React, { useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { reducedMotion } from "../juice";
import { IconBtn, cx } from "./atoms";
import { Icon } from "./icons";

export type SceneArt = {
  /** any painting */
  src: string;
  /** focal point as a fraction of the painting (0..1); default centre */
  x?: number; y?: number;
  /** how far to zoom in; 1 fits the painting's width to the band */
  zoom?: number;
  /** the painting's height / width (default: the town paintings, 1738/1400) */
  aspect?: number;
};

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Size and place a painting so its focal point sits mid-band and the band is
    always covered, whatever the band's shape. */
function useCrop(art: SceneArt | undefined) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  let style: React.CSSProperties | undefined;
  if (art && box && box.w > 0) {
    const aspect = art.aspect ?? 1738 / 1400;
    let w = box.w * (art.zoom ?? 1), h = w * aspect;
    if (h < box.h) { h = box.h; w = h / aspect; }
    if (w < box.w) { w = box.w; h = w * aspect; }
    const left = clampN(box.w / 2 - (art.x ?? 0.5) * w, box.w - w, 0);
    const top = clampN(box.h / 2 - (art.y ?? 0.5) * h, box.h - h, 0);
    style = { backgroundImage: `url(${art.src})`, backgroundSize: `${w}px ${h}px`, backgroundPosition: `${left}px ${top}px` };
  }
  return { ref, style };
}

/** Resolves true once an image has loaded, false if it cannot (cached). */
const artOk = new Map<string, boolean>();
function useArtOk(src: string | undefined): boolean {
  const [, bump] = useState(0);
  React.useEffect(() => {
    if (!src || artOk.has(src)) return;
    let live = true;
    const img = new Image();
    img.onload = () => { artOk.set(src, true); if (live) bump((n) => n + 1); };
    img.onerror = () => { artOk.set(src, false); };
    img.src = src;
    return () => { live = false; };
  }, [src]);
  return !!src && artOk.get(src) === true;
}

export function Scene({ title, sub, art, scene, onBack, backLabel = "Back to town", actions, narrow, bandExtra, className, children }: {
  title: React.ReactNode;
  sub?: React.ReactNode;
  /** the band's painting (always there) */
  art?: SceneArt;
  /** a dedicated scene painting laid over `art` once it has loaded; if the
      file is missing the band simply keeps `art` */
  scene?: SceneArt;
  onBack?: () => void;
  backLabel?: string;
  /** right side of the band's top bar */
  actions?: React.ReactNode;
  /** cap the content at 640px (reading and single-column places) */
  narrow?: boolean;
  /** extra nodes painted inside the band (a character, a sign) */
  bandExtra?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}) {
  const still = reducedMotion();
  const crop = useCrop(art);
  const over = useCrop(scene);
  const sceneReady = useArtOk(scene?.src);
  return (
    <div className={cx("a2-scene", className)}>
      <div className="a2-scene__band" ref={crop.ref}>
        {art && (
          <motion.div
            className="a2-scene__art"
            style={crop.style}
            initial={still ? false : { scale: 1.16, opacity: 0.4 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          />
        )}
        {scene && (
          <div className="a2-scene__art a2-scene__art--over" ref={over.ref}
               style={{ ...over.style, opacity: sceneReady ? 1 : 0 }} />
        )}
        {bandExtra}
        <div className="a2-scene__bar">
          {onBack && <IconBtn label={backLabel} icon={<Icon.back />} onClick={onBack} />}
          <span className="a2-spacer" />
          {actions}
        </div>
        <motion.div className="a2-scene__title"
                    initial={still ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.4, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}>
          <div className="a2-grow">
            <h1>{title}</h1>
            {sub && <p>{sub}</p>}
          </div>
        </motion.div>
      </div>
      <motion.div className="a2-scene__deck a2-parchment"
                  initial={still ? false : { y: 26, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
                  transition={{ duration: 0.45, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}>
        <div className={cx("a2-scene__inner", narrow && "a2-scene__inner--narrow")}>{children}</div>
      </motion.div>
    </div>
  );
}
