/* The Caravan's five calls. Everything goes through the parlour places' one
   source() so the Lab can hand the screen a pretend server. */
import { normVisit } from "../guild/data";
import { source } from "../guild/source";
import type { Visit } from "../guild/types";
import { normParley, Parley, StanceId } from "./types";

/** The visitor at the table: the conversation when the server speaks it, else the old three-guess visit. */
export type Loaded = { parley: Parley; classic: null } | { parley: null; classic: Visit };

export async function loadVisitor(): Promise<Loaded> {
  const raw = await source().get("/haggle");
  const parley = normParley(raw);
  return parley ? { parley, classic: null } : { parley: null, classic: normVisit(raw) };
}

/** A POST answers with the whole table. If a server ever answers with less, read the table again. */
async function table(raw: any): Promise<Parley> {
  const direct = normParley(raw);
  if (direct) return direct;
  const again = normParley(await source().get("/haggle"));
  if (!again) throw new Error("The traveller lost the thread. Give it another try.");
  return { ...again, event: raw && typeof raw.event === "string" ? raw.event : again.event };
}

export const counter = async (body: { price: number } | { stance: StanceId }) => table(await source().post("/haggle/counter", body));
export const accept = async () => table(await source().post("/haggle/accept"));
export const walk = async () => table(await source().post("/haggle/walk"));
/** Bring the day's next traveller to the table (a Trader's second visitor). */
export const openNext = async () => table(await source().post("/haggle/open"));
