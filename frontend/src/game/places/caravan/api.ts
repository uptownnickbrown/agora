/* The Caravan's five calls. Everything goes through the parlour places' one
   source() so the Lab can hand the screen a pretend server. */
import { normVisit } from "../guild/data";
import { source } from "../guild/source";
import type { Visit } from "../guild/types";
import { normOrder, normParley, type GrandOrder, type Parley, type StanceId } from "./types";

/** The visitor at the table: the conversation when the server speaks it, else the old three-guess visit. */
export type Loaded = ({ parley: Parley; classic: null } | { parley: null; classic: Visit | null }) & { order: GrandOrder | null };

export async function loadVisitor(): Promise<Loaded> {
  const raw = await source().get("/haggle");
  const parley = normParley(raw);
  const order = normOrder(raw?.grand_order);
  // No visitor today (state "none") is not the old three-guess screen: it is an empty camp, perhaps with an order pinned up.
  if (!parley && raw && raw.state === "none") return { parley: null, classic: null, order };
  return parley ? { parley, classic: null, order } : { parley: null, classic: normVisit(raw), order };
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

/* The weekly grand order: say yes, say no, or hand the whole lot over. */
const orderOf = (raw: any): GrandOrder => {
  const o = normOrder(raw?.grand_order ?? raw);
  if (!o) throw new Error("The order slipped off the board. Give it another try.");
  return o;
};
export const acceptOrder = async () => orderOf(await source().post("/haggle/order/accept"));
export const declineOrder = async () => orderOf(await source().post("/haggle/order/decline"));
export async function deliverOrder(): Promise<{ order: GrandOrder; paid: number; renown: number }> {
  const raw = await source().post("/haggle/order/deliver");
  return { order: orderOf(raw), paid: Number(raw?.paid) || 0, renown: Number(raw?.renown_gained) || 0 };
}
