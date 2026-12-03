import { useCallback, useEffect, useRef, useState } from "react";
import { say } from "./source";

/** Load something once (and again on reload()). Keeps what it had while reloading. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const live = useRef(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    let on = true;
    fnRef.current().then((d) => { if (on) { setData(d); setError(null); } }).catch((e) => { if (on) setError(say(e, "The scribes lost their place. Try again in a moment.")); });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, ...deps]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, reload, setData };
}

/** Ordinal words for places on a board: 1st, 2nd, 3rd, 4th. */
export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
