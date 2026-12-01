import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/** Subscribe to a CSS media query. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** The one breakpoint the shell switches on: phone below, centred stage above. */
export const DESKTOP_QUERY = "(min-width: 900px)";
export function useIsDesktop(): boolean {
  return useMedia(DESKTOP_QUERY);
}

/** True for `ms` after `trigger` changes (skipping the first render). Handy
    for one-shot CSS classes. */
export function useFlash(trigger: unknown, ms = 400): boolean {
  const [on, setOn] = useState(false);
  const [first, setFirst] = useState(true);
  useEffect(() => {
    if (first) { setFirst(false); return; }
    setOn(true);
    const t = window.setTimeout(() => setOn(false), ms);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trigger]);
  return on;
}

/* Open modals, oldest first. Only the newest one answers the keyboard, so
   Escape on a moment that is playing over a sheet closes the moment alone. */
const modalStack: object[] = [];

/** Trap Tab inside `el` and close on Escape while `active`. */
export function useModalKeys(el: React.RefObject<HTMLElement>, active: boolean, onClose?: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!active) return;
    const token = {};
    modalStack.push(token);
    const prev = document.activeElement as HTMLElement | null;
    const node = el.current;
    node?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== token) return;
      if (e.key === "Escape" && close.current) { e.stopImmediatePropagation(); close.current(); return; }
      if (e.key !== "Tab" || !node) return;
      const items = node.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])');
      if (!items.length) { e.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === node)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      const at = modalStack.indexOf(token);
      if (at >= 0) modalStack.splice(at, 1);
      prev?.focus?.({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}
