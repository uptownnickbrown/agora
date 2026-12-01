/* The book of travellers: this device's record of how each haggle went, so
   there is a mark to beat the next time that face walks into camp. The server
   keeps the real memory (it changes how a returning visitor opens); this is
   only the player's side of it. */
import type { Parley, PersonaId } from "./types";

export interface Page { met: number; deals: number; best: number | null; last: number | null; lastOutcome: "deal" | "they_walked" | "you_walked" | null; seen: string[]; blurb?: string; name?: string; lastId?: string; prevBest?: number | null }
export type Book = Partial<Record<PersonaId, Page>>;

const key = (wid: string | null, who: string) => `a2_cv_book_${wid ?? "w"}_${who}`;

export function readBook(wid: string | null, who: string): Book {
  try {
    const raw = JSON.parse(localStorage.getItem(key(wid, who)) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch { return {}; }
}

/** Write a finished haggle into the book (once per haggle). Returns the book and the best share before this one. */
export function record(wid: string | null, who: string, v: Parley): { book: Book; before: number | null; fresh: boolean } {
  const book = readBook(wid, who);
  const id = v.portrait as PersonaId;
  const page: Page = book[id] ?? { met: 0, deals: 0, best: null, last: null, lastOutcome: null, seen: [] };
  const before = page.best;
  // Asked twice about the haggle just written (React's strict mode, a reload): the same answer both times.
  if (v.reveal && page.lastId === v.id) return { book, before: page.prevBest ?? null, fresh: true };
  if (!v.reveal || page.seen.includes(v.id)) return { book, before, fresh: false };
  // A deal under the Market kept none of the room: it goes in the book as nought, never as a negative.
  const raw = v.reveal.outcome === "deal" ? v.reveal.surplus.sharePct : null;
  const share = raw == null ? null : Math.max(0, raw);
  const next: Page = {
    met: page.met + 1, deals: page.deals + (v.reveal.outcome === "deal" ? 1 : 0),
    best: share == null ? page.best : Math.max(page.best ?? -999, share),
    last: share, lastOutcome: v.reveal.outcome, seen: [...page.seen, v.id].slice(-12),
    blurb: v.persona.blurb || page.blurb, name: v.persona.name || page.name, lastId: v.id, prevBest: before,
  };
  const out = { ...book, [id]: next };
  try { localStorage.setItem(key(wid, who), JSON.stringify(out)); } catch { /* private window */ }
  return { book: out, before, fresh: true };
}
