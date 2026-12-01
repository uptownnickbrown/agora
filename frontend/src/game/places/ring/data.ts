/* Reads and writes for the Ring's carts. Everything goes through the parlour
   places' one `source()` (guild/source), so the Lab can hand the Ring a
   pretend server, and every field is read defensively: a server that is
   missing one still draws. */
import { arr, num, source, str } from "../guild/source";
import type { Around, Bells, Cart, CartKind, Clock, Deal, Offer, Reveal, RingFront, Rival, Taker, Verdict, Who } from "./types";

const optNum = (v: unknown): number | null => (v == null || v === "" || !isFinite(Number(v)) ? null : Number(v));
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export function normWho(raw: any, fallback = "Someone"): Who {
  if (typeof raw === "string") return { name: raw, kind: "townsfolk", portrait: null };
  return { name: str(raw?.name ?? raw?.merchant, fallback), kind: str(raw?.kind, "townsfolk"), portrait: raw?.portrait ? str(raw.portrait) : null, id: raw?.id ? str(raw.id) : undefined };
}

function normClock(c: any, kind: CartKind): Clock {
  const dir: -1 | 1 = num(c?.dir, kind === "buy" ? -1 : 1) >= 0 ? 1 : -1;
  const open = num(c?.open), step = Math.max(1, num(c?.step, 1));
  const end = c?.end == null ? open + dir * step * Math.max(1, num(c?.dial_steps, 12)) : num(c.end);
  return {
    dir, open, end, step,
    stepMs: Math.max(120, num(c?.step_ms, 1200)),
    dialSteps: Math.max(1, num(c?.dial_steps, Math.round(Math.abs(end - open) / step))),
    k: optNum(c?.k), nextStepInMs: optNum(c?.next_step_in_ms),
    lastCallMs: num(c?.last_call_ms, 2000), lastCallLeftMs: optNum(c?.last_call_left_ms),
    elapsedMs: num(c?.elapsed_ms), behind: num(c?.behind),
  };
}

const VERDICTS: Verdict[] = ["steel", "judged", "early", "snatched", "nobody"];
function normReveal(r: any, mineQty: number): Reveal | null {
  if (!r || typeof r !== "object") return null;
  const stars = Math.max(0, Math.min(3, num(r.stars)));
  const verdict: Verdict = VERDICTS.includes(r.verdict) ? r.verdict : stars >= 3 ? "steel" : stars === 2 ? "judged" : stars === 1 ? "early" : mineQty > 0 ? "early" : r.reason === "sold_out" ? "snatched" : "nobody";
  return {
    reason: str(r.reason, "left"), verdict, limit: optNum(r.limit), stars, renown: num(r.renown), rankUp: r.rank_up ?? null,
    lastPrice: optNum(r.last_price),
    ref: r.ref && optNum(r.ref.price) != null ? { kind: str(r.ref.kind, "limit"), price: num(r.ref.price), who: r.ref.who ? normWho(r.ref.who) : null } : null,
    margin: optNum(r.margin), couldHave: optNum(r.could_have),
    nextRival: r.next_rival && optNum(r.next_rival.price) != null ? { who: normWho(r.next_rival.who), price: num(r.next_rival.price) } : null,
    unsold: num(r.unsold), saved: optNum(r.saved),
  };
}

export function normCart(raw: any): Cart | null {
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  const kind: CartKind = raw.kind === "sell" ? "sell" : "buy";
  const status = raw.status === "done" ? "done" : "open";
  const phase = status === "done" ? "done" : raw.phase === "last" || raw.phase === "settling" ? raw.phase : "run";
  const mine = { qty: num(raw.mine?.qty), coins: num(raw.mine?.coins) };
  const takers: Taker[] = arr(raw.takers).map((t: any) => ({
    step: num(t?.step), tMs: num(t?.t_ms), price: num(t?.price), qty: Math.max(1, num(t?.qty, 1)), who: normWho(t?.who), mine: !!t?.mine,
    market: optNum(t?.market), saved: optNum(t?.saved),
  }));
  const rivals: Rival[] = arr(raw.rivals).map((r: any, i: number) => ({
    key: str(r?.key, `r${i}`), who: normWho(r?.who), wants: Math.max(1, num(r?.wants, 1)),
    tell: (num(r?.tell) >= 2 ? 2 : num(r?.tell) >= 1 ? 1 : 0) as 0 | 1 | 2, say: r?.say ? str(r.say) : null,
  }));
  const units = Math.max(1, num(raw.units, 1));
  return {
    id: str(raw.id), kind, day: num(raw.day), bell: num(raw.bell, 1),
    good: str(raw.good_id ?? raw.good, "goods"), goodName: str(raw.good_name ?? raw.good_id ?? raw.good, "Goods"),
    host: normWho(raw.host, kind === "buy" ? "A caravanner" : "A caller"),
    status, phase, units, left: Math.max(0, Math.min(units, num(raw.left, units))), going: num(raw.going),
    price: status === "done" ? null : optNum(raw.price),
    clock: normClock(raw.clock, kind), takers, mine, rivals,
    hostTell: raw.host_tell === "near_limit" || raw.host_tell === "last_call" ? raw.host_tell : null,
    can: raw.can ? { maxQty: Math.max(0, num(raw.can.max_qty)), whyNot: raw.can.why_not === "coins" || raw.can.why_not === "stock" ? raw.can.why_not : null } : null,
    market: raw.market ? { best: optNum(raw.market.best), units: num(raw.market.units), total: num(raw.market.total) } : null,
    reveal: status === "done" ? normReveal(raw.reveal, mine.qty) ?? normReveal({}, mine.qty) : null,
    at: now(),
  };
}

const normOffer = (o: any): Offer => ({ good: str(o?.good_id ?? o?.good), name: str(o?.name ?? o?.good_id ?? o?.good), going: num(o?.going), held: num(o?.held), why: str(o?.why) });

function normBells(b: any): Bells {
  const perDay = Math.max(0, num(b?.per_day, 3)), used = Math.max(0, num(b?.used));
  return {
    perDay, used, left: Math.max(0, num(b?.left, perDay - used)),
    more: b?.more && b.more.rank ? { rank: str(b.more.rank), atRenown: num(b.more.at_renown), bells: num(b.more.bells, perDay + 1) } : null,
  };
}

export function normFront(raw: any): RingFront {
  return {
    day: num(raw?.day), open: raw?.open !== false, bells: normBells(raw?.bells), maxUnits: num(raw?.limits?.max_units, 12),
    cart: normCart(raw?.cart),
    recent: arr(raw?.recent).map(normCart).filter((c): c is Cart => !!c && c.status === "done"),
    around: arr(raw?.around).map((a: any): Around => ({
      who: normWho(a?.who), kind: a?.kind === "sell" ? "sell" : "buy", good: str(a?.good_id ?? a?.good), goodName: str(a?.good_name ?? a?.good_id),
      host: normWho(a?.host), day: num(a?.day), units: num(a?.units), took: num(a?.took), price: optNum(a?.price), stars: Math.max(0, Math.min(3, num(a?.stars))),
      verdict: VERDICTS.includes(a?.verdict) ? a.verdict : "nobody",
    })),
    offers: { buy: arr(raw?.offers?.buy).map(normOffer).filter((o) => o.good), sell: arr(raw?.offers?.sell).map(normOffer).filter((o) => o.good) },
    barred: { buy: arr<string>(raw?.barred?.buy).map(String), sell: arr<string>(raw?.barred?.sell).map(String) },
  };
}

function normDeal(raw: any): Deal {
  return {
    ok: !!raw?.ok, reason: raw?.reason ? str(raw.reason) : null, price: optNum(raw?.price), asked: optNum(raw?.asked),
    qty: num(raw?.qty), coinsDelta: num(raw?.coins_delta), saved: optNum(raw?.saved), cart: normCart(raw?.cart),
  };
}

/** The Ring's front page, or null on a server that has no carts yet (the place then shows the practice lot). */
export async function getRing(): Promise<RingFront | null> {
  const raw = await source().maybe("GET", "/ring");
  return raw && typeof raw === "object" && (raw.bells || raw.offers || raw.recent) ? normFront(raw) : null;
}

/** Ring a bell. Throws the server's sentence when it says no. */
export async function ringBell(kind: CartKind, good?: string): Promise<Cart> {
  const c = normCart(await source().post("/ring/carts", good ? { kind, good_id: good } : { kind }));
  if (!c) throw new Error("The bell rang, and no cart came. Give it another pull.");
  return c;
}

/** The poll: post every due step and read the cart at the server's now. */
export async function tickCart(id: string): Promise<Cart | null> {
  return normCart(await source().post(`/ring/carts/${id}/tick`));
}

/** Read without posting anything (the fallback when a tick will not go through). */
export async function readCart(id: string): Promise<Cart | null> {
  return normCart(await source().get(`/ring/carts/${id}`));
}

/** Grab from a cart, or sell to a caller, at the price on this screen. The server deals at ITS price. */
export async function dealCart(cart: Pick<Cart, "id" | "kind">, qty: number, price: number): Promise<Deal> {
  return normDeal(await source().post(`/ring/carts/${cart.id}/${cart.kind === "buy" ? "grab" : "sell"}`, { qty, price }));
}
