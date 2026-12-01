/* The four parlour places (Guild Hall, Tavern, Caravan, Ring) read and write
   the world through ONE small object, so the Lab can hand them a pretend
   server (setSource) and every button works with no backend. */
import { api, ApiError } from "../../../api";
import { game } from "../../store";

export interface Source {
  get<T = any>(path: string): Promise<T>;
  post<T = any>(path: string, body?: unknown): Promise<T>;
  /** null when this backend does not have the route (404, 405, 501) */
  maybe<T = any>(method: "GET" | "POST", path: string, body?: unknown): Promise<T | null>;
}

let override: Source | null = null;
/** The Lab (or a test) hands the places a pretend server. Pass null to undo. */
export function setSource(s: Source | null) { override = s; }

/** Paths are relative to the world: source().get("/leaderboards"). */
export function source(): Source {
  if (override) return override;
  const w = `/worlds/${game().wid}`;
  return {
    get: (p) => api.get(w + p),
    post: (p, b) => api.post(w + p, b),
    maybe: (m, p, b) => api.maybe(m, w + p, b),
  };
}

/** The server's plain-language message, else something kind. */
export function say(e: unknown, fallback = "That did not go through. Give it another try."): string {
  if (e instanceof ApiError && e.message) return e.message;
  return e instanceof Error && e.message ? e.message : fallback;
}

export const num = (v: unknown, d = 0): number => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && isFinite(+v) ? +v : d);
export const arr = <T = any>(v: unknown): T[] => (Array.isArray(v) ? v : []);
export const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : v == null ? d : String(v));
