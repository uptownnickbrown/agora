/* Sheet: a bottom sheet on phones, a centred dialog on wider screens. The
   one overlay primitive for "pick something", "confirm", "tell me more".

     const [open, setOpen] = useState(false);
     <Sheet open={open} onClose={() => setOpen(false)} title="Dress the shop"
            sub="Each piece shows on your shopfront" icon={<img src="..." />}
            footer={<Btn variant="gold" size="lg">Done</Btn>}>
       ...
     </Sheet>

   It portals to <body> under its own `.a2` root, so it is never clipped or
   mis-positioned by a scrolling, filtered or transformed ancestor. Swipe it
   down, tap the scrim or press Escape to dismiss. Opaque paper, always. */
import React, { useRef } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { reducedMotion, sfx } from "../juice";
import { IconBtn, cx } from "./atoms";
import { useMedia, useModalKeys } from "./hooks";
import { Icon } from "./icons";

export type SheetProps = {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  sub?: React.ReactNode;
  /** a painted image or Portrait shown beside the title */
  icon?: React.ReactNode;
  /** pinned under the scrolling body, usually one or two Btns */
  footer?: React.ReactNode;
  /** 720px dialog on desktop instead of 560px */
  wide?: boolean;
  /** hide the close button and ignore scrim/escape (forced choices) */
  locked?: boolean;
  /** accessible name when there is no visible title */
  label?: string;
  className?: string;
  children?: React.ReactNode;
};

/** An open sheet is one step in the browser's history, so Back (and the Android back gesture) closes the
    sheet instead of leaving the place behind it. Closing it any other way takes that step back out. */
let epoch = 0;
/** The app is about to walk the history itself (a navigation made from inside a sheet): the open sheets'
    entries are being stepped over by that walk, so the sheets must not also step back when they close. */
export function dropSheetHistory() { epoch += 1; }

function useSheetHistory(open: boolean, onClose: () => void, enabled: boolean) {
  const close = useRef(onClose);
  close.current = onClose;
  React.useEffect(() => {
    if (!open || !enabled || typeof history === "undefined") return;
    let n = 0, pushed = false, mine = epoch;
    // Deferred a tick: a sheet that opens and closes inside one (React's strict double mount) leaves no trace.
    const t = window.setTimeout(() => {
      try {
        n = (Number(history.state?.a2s) || 0) + 1;
        history.pushState({ ...(history.state ?? {}), a2s: n }, "");
        pushed = true; mine = epoch;
      } catch { /* sandboxed frame: Back simply leaves, as before */ }
    }, 0);
    const onPop = () => {
      if (pushed && (Number(history.state?.a2s) || 0) < n) { pushed = false; close.current(); }
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("popstate", onPop);
      // Still the top entry: take it back out. (If the app has navigated on from here, it is not ours to pop.)
      if (pushed && mine === epoch && Number(history.state?.a2s) === n) { try { history.back(); } catch { /* ignore */ } }
    };
  }, [open, enabled]);
}

export function Sheet(props: SheetProps) {
  useSheetHistory(props.open, props.onClose, !props.locked);
  return createPortal(
    <AnimatePresence>{props.open && <SheetBody key="sheet" {...props} />}</AnimatePresence>,
    document.body,
  );
}

function SheetBody({ onClose, title, sub, icon, footer, wide, locked, label, className, children }: SheetProps) {
  const dialog = useMedia("(min-width: 760px)");
  const ref = useRef<HTMLDivElement>(null);
  useModalKeys(ref, true, locked ? undefined : onClose);
  const still = reducedMotion();
  React.useEffect(() => { sfx.play("whoosh"); }, []);

  const enter = dialog || still
    ? { initial: { opacity: 0, scale: still ? 1 : 0.94, y: still ? 0 : 14 }, animate: { opacity: 1, scale: 1, y: 0 }, exit: { opacity: 0, scale: still ? 1 : 0.96, y: still ? 0 : 8 } }
    : { initial: { y: "105%" }, animate: { y: 0 }, exit: { y: "105%" } };

  return (
    <div className="a2 a2-sheet-root">
      <motion.div className="a2-sheet__scrim"
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                  transition={{ duration: 0.22 }}
                  onClick={locked ? undefined : onClose} />
      <motion.div
        ref={ref}
        role="dialog" aria-modal="true" tabIndex={-1}
        aria-label={typeof title === "string" ? title : label}
        className={cx("a2-sheet a2-parchment", wide && "a2-sheet--wide", className)}
        {...enter}
        transition={{ type: "tween", duration: still ? 0.01 : 0.42, ease: [0.22, 1, 0.36, 1] }}
        drag={!dialog && !locked && !still ? "y" : false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.7 }}
        onDragEnd={(_, info) => { if (info.offset.y > 110 || info.velocity.y > 650) onClose(); }}
        style={{ outline: "none" }}
      >
        <div className="a2-sheet__grab" />
        {(title || !locked) && (
          <div className="a2-sheet__head">
            {icon && <div className="a2-sheet__icon">{icon}</div>}
            <div className="a2-grow">
              {title && <h3>{title}</h3>}
              {sub && <p>{sub}</p>}
            </div>
            {!locked && <IconBtn label="Close" size="sm" icon={<Icon.close />} onClick={onClose} />}
          </div>
        )}
        <div className="a2-sheet__body">{children}</div>
        {footer && <div className="a2-sheet__foot">{footer}</div>}
      </motion.div>
    </div>
  );
}
