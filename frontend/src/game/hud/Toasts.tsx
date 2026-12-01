/* Toasts: one stack, newest at the bottom, sitting just above the nav. Small
   feedback only; anything bigger is a moment. Three at most, each leaves on
   its own clock, tap to dismiss. They live in their own body-level layer, so
   they cannot collide with the nav, Pip, a sheet or a moment. */
import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { useGame } from "../store";
import type { Toast } from "../types";

function ToastItem({ toast }: { toast: Toast }) {
  const dismiss = useGame((s) => s.dismissToast);
  useEffect(() => {
    const ms = toast.tone === "error" ? 4600 : 3200;
    const t = window.setTimeout(() => dismiss(toast.id), ms + Math.min(2000, toast.message.length * 18));
    return () => window.clearTimeout(t);
  }, [toast.id, toast.tone, toast.message, dismiss]);
  return (
    <motion.button
      type="button" layout
      className={`a2-toast ${toast.tone !== "info" ? `a2-toast--${toast.tone}` : ""}`}
      role={toast.tone === "error" ? "alert" : "status"}
      initial={{ opacity: 0, y: 16, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.94, transition: { duration: 0.16 } }}
      transition={{ type: "spring", stiffness: 520, damping: 30 }}
      onClick={() => dismiss(toast.id)}
    >
      {toast.message}
    </motion.button>
  );
}

export function Toasts() {
  const toasts = useGame((s) => s.toasts);
  // A body-level layer: above sheets (a toast often answers a sheet's button),
  // below moments, and clear of the nav.
  return createPortal(
    <div className="a2 a2-toasts" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((t) => <ToastItem key={t.id} toast={t} />)}
      </AnimatePresence>
    </div>,
    document.body,
  );
}
