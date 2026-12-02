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

/** A mouse or trackpad (hover and a fine pointer): pick "Click" over "Tap", focus a primary button for the keyboard. */
export const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)";
export function useFinePointer(): boolean {
  return useMedia(FINE_POINTER_QUERY);
}
export function finePointer(): boolean {
  try { return window.matchMedia(FINE_POINTER_QUERY).matches; } catch { return false; }
}
/** "Tap" on a touch screen, "Click" with a mouse. Lower case with `{ lower: true }`. */
export function tapWord(opts?: { lower?: boolean }): string {
  const w = finePointer() ? "Click" : "Tap";
  return opts?.lower ? w.toLowerCase() : w;
}

/** Touch words for a mouse: "Tap" becomes "Click" and "Swipe along" becomes "Scroll along" when the pointer is
    fine. Leaves the text alone on a phone. `pointerWords("Tap anywhere")` -> "Click anywhere". */
export function pointerWords(text: string): string;
export function pointerWords(text: string | null | undefined): string | null | undefined;
export function pointerWords(text: string | null | undefined) {
  if (!text || !finePointer()) return text;
  return text.replace(/\bTap\b/g, "Click").replace(/\btap\b/g, "click").replace(/\bSwipe\b/g, "Scroll").replace(/\bswipe\b/g, "scroll");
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
      // Focus that slipped out (to the page behind, or to a button that has since left) comes back inside.
      if (!node.contains(document.activeElement)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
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
