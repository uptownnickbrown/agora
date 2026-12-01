/* A pretend Ring for the Lab: the cart endpoints of RING_API.md on a clock
   that really runs (or holds still for a screenshot), so the dial, the
   rivals, the grab and the reveal can all be played with no backend. Every
   other path falls through to the Guild's pretend server (licences, bids). */
import { ApiError } from "../../../api";
import { useGame } from "../../store";
import type { Source } from "../guild/source";
import { makeMock, MockOpts } from "../guild/mock";

export interface RingMockOpts extends MockOpts {
  /** the front page: mid-day (default), a first visit, bells spent, a world that is not trading, or a server with no carts */
  scene?: "lobby" | "fresh" | "spent" | "quiet" | "none";
  /** a cart already on the clock when the page opens */
  cart?: "buy" | "sell" | null;
  /** ms since that cart's bell */
  at?: number;
  /** hold the clock still at `at` */
  freeze?: boolean;
  /** deals the ringer already made: [price, qty][] */
  mine?: [number, number][];
  units?: number;
  /** stretch (above 1) or squeeze the step time */
  speed?: number;
  noRivals?: boolean;
  /** refuse the first grab as a stale screen */
  stale?: boolean;
}

type W = { name: string; kind: string; portrait: string; id?: string };
type R = { who: W; price: number; wants: number; got: number; key: string };
interface Sim {
  id: string; kind: "buy" | "sell"; day: number; bell: number; good: string; goodName: string; host: W;
  units: number; left: number; going: number; open: number; end: number; step: number; stepMs: number; limitK: number; lastCallMs: number;
  best: number | null; rivals: R[]; takers: any[]; k: number; started: number; frozen: number | null; done: null | any; mine: { qty: number; coins: number };
}

const TAM: W = { id: "caravan:tam", name: "Old Tam", kind: "caravan", portrait: "npc/caravan_tam" };
const MIRELA: W = { id: "caravan:mirela", name: "Mirela", kind: "caravan", portrait: "npc/caravan_mirela" };
const VEX: W = { id: "caravan:vex", name: "Grandmother Vex", kind: "caravan", portrait: "npc/caravan_vex" };
const ME: W = { name: "Maya O.", kind: "player", portrait: "avatars/a07" };
const P = (name: string, a: string): W => ({ name, kind: "player", portrait: `avatars/${a}` });
const F = (name: string, f: string): W => ({ name, kind: "townsfolk", portrait: `folk/${f}` });
const EYE = ["tempting...", "hmm...", "not yet..."], HOT = ["almost...", "nearly...", "now?"];
const hash = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };

export function makeRingMock(o: RingMockOpts = {}): Source {
  const base = makeMock(o);
  const g = () => useGame.getState();
  const day = () => g().state?.world.day ?? 24;
  const coins = () => g().state?.player.coins ?? 0;
  const pay = (d: number) => { const s = g().state; if (s) useGame.setState({ state: { ...s, player: { ...s.player, coins: s.player.coins + d } } as any }); };
  const bad = (m: string, code = 400): never => { throw new ApiError(code, m); };
  const lag = () => new Promise<void>((r) => setTimeout(r, o.lag ?? 40 + Math.random() * 50));
  const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
  const long = !!o.long;

  let used = o.scene === "fresh" ? 0 : o.scene === "spent" || o.scene === "quiet" ? 3 : 1;
  let staleOnce = !!o.stale;
  let seq = 0;
  let cur: Sim | null = null;
  const held: Record<string, number> = { bread: 6, cloth: 1, grain: 14, fish: 2 };
  const barred: Record<"buy" | "sell", string[]> = { buy: [], sell: o.scene === "fresh" ? [] : ["fish"] };

  function deal(kind: "buy" | "sell", good: string | undefined, bell: number, crowd = !o.noRivals): Sim {
    const speed = o.speed && o.speed > 0 ? o.speed : 1;
    const id = `cart-${++seq}-${Date.now().toString(36)}`;
    const rv = (who: W, price: number, wants = 1): R => ({ who, price, wants, got: 0, key: hash(who.name + id).toString(16) });
    if (kind === "sell") {
      const gd = good ?? "bread";
      const table: Record<string, [string, number]> = { bread: ["Bread", 150], cloth: ["Cloth", 66], grain: ["Grain", 10] };
      const [goodName, going] = table[gd] ?? [gd.charAt(0).toUpperCase() + gd.slice(1), 60];
      const step = Math.max(1, Math.round(going / 50)), open = going - step * 4;
      return {
        id, kind, day: day(), bell, good: gd, goodName, host: bell % 2 ? MIRELA : VEX, units: o.units ?? 4, left: o.units ?? 4, going,
        open, end: open + step * 16, step, stepMs: Math.round(900 * speed), limitK: 11, lastCallMs: 2000, best: going - step,
        rivals: !crowd ? [] : [rv(P(long ? "Bartholomew Featherstonehaugh" : "Jordan P.", "a14"), open + step * 6), rv(P("Zoe W.", "a06"), open + step * 9, 2), rv(P("Amara O.", "a11"), open + step * 13)],
        takers: [], k: 0, started: Date.now(), frozen: null, done: null, mine: { qty: 0, coins: 0 },
      };
    }
    const gd = good ?? "fish";
    const table: Record<string, [string, number]> = { fish: ["Fish", 48], cloth: ["Cloth", 66], flour: ["Flour", 150], bread: ["Bread", 296], herbs: ["Herbs", 25], grain: ["Grain", 44], wood: ["Wood", 14], wool: ["Wool", 18] };
    const [goodName, going] = table[gd] ?? [gd.charAt(0).toUpperCase() + gd.slice(1), 60];
    const step = Math.max(1, Math.round(going / 48)), open = going + step * 5;
    return {
      id, kind, day: day(), bell, good: gd, goodName, host: bell % 2 ? TAM : VEX, units: o.units ?? 6, left: o.units ?? 6, going,
      open, end: open - step * 12, step, stepMs: Math.round(1250 * speed), limitK: 8, lastCallMs: 2000, best: going + step,
      rivals: !crowd ? [] : [rv(P(long ? "Bartholomew Featherstonehaugh" : "Sam K.", "a09"), open - step * 4), rv(F("Bess Brine", "fishwife"), open - step * 6, 2), rv(F("Father Quill", "monk"), open - step * 10)],
      takers: [], k: 0, started: Date.now(), frozen: null, done: null, mine: { qty: 0, coins: 0 },
    };
  }

  const dir = (c: Sim) => (c.kind === "buy" ? -1 : 1);
  const priceAt = (c: Sim, k: number) => c.open + dir(c) * k * c.step;
  const elapsed = (c: Sim) => c.frozen ?? Date.now() - c.started;
  const reached = (c: Sim, r: R, price: number) => (c.kind === "buy" ? r.price >= price : r.price <= price);

  function settle(c: Sim, reason: string) {
    if (c.done) return;
    const buy = c.kind === "buy", limit = priceAt(c, c.limitK);
    const resting = c.rivals.filter((r) => r.got < r.wants).sort((a, b) => (buy ? b.price - a.price : a.price - b.price));
    const next = resting[0] ?? null;
    const mineRows = c.takers.filter((t) => t.mine);
    let rv: any;
    if (mineRows.length) {
      const lastMine = mineRows[mineRows.length - 1], p = lastMine.price;
      const later = c.takers.slice(c.takers.indexOf(lastMine) + 1).find((t) => !t.mine);
      const ref = later ? { kind: "rival", price: later.price, who: later.who }
        : next && reached(c, next, limit) ? { kind: "rival", price: next.price, who: next.who } : { kind: "limit", price: limit, who: c.host };
      const margin = buy ? p - ref.price : ref.price - p;
      const stars = margin <= c.step ? 3 : margin <= c.step * 3 ? 2 : 1;
      rv = { reason, verdict: ["", "early", "judged", "steel"][stars], limit, stars, renown: [0, 2, 4, 7][stars], rank_up: null, last_price: p, ref, margin,
             could_have: ref.kind === "rival" ? ref.price + (buy ? c.step : -c.step) : ref.price, next_rival: next ? { who: next.who, price: next.price } : null, unsold: c.left,
             saved: mineRows.reduce((s, t) => s + (t.saved ?? 0), 0) };
      c.mine = { qty: mineRows.reduce((s, t) => s + t.qty, 0), coins: mineRows.reduce((s, t) => s + t.qty * t.price, 0) };
    } else {
      const lastT = c.takers[c.takers.length - 1];
      rv = { reason, verdict: c.left === 0 ? "snatched" : "nobody", limit, stars: 0, renown: 0, rank_up: null, last_price: null, ref: null, margin: null,
             could_have: c.left === 0 && lastT ? lastT.price - dir(c) * c.step : limit, next_rival: next ? { who: next.who, price: next.price } : null, unsold: c.left, saved: null };
    }
    c.done = rv;
    recent.unshift(view(c));
    if (!barred[buy ? "sell" : "buy"].includes(c.good) && c.mine.qty) barred[buy ? "sell" : "buy"].push(c.good);
    if (cur === c) cur = null;
  }

  /** Post every step that is due (POSTs only, as on the real server). */
  function advance(c: Sim) {
    if (c.done) return;
    const e = elapsed(c), due = Math.min(Math.floor(e / c.stepMs), c.limitK);
    while (c.k < due && c.left > 0) {
      c.k++;
      const price = priceAt(c, c.k);
      for (const r of c.rivals) {
        while (r.got < r.wants && c.left > 0 && reached(c, r, price)) {
          r.got++; c.left--;
          c.takers.push({ step: c.k, t_ms: c.k * c.stepMs, price, qty: 1, who: r.who, mine: false });
        }
      }
    }
    if (c.left === 0) settle(c, "sold_out");
    else if (e >= c.limitK * c.stepMs + c.lastCallMs) settle(c, "left");
  }

  function view(c: Sim): any {
    const e = elapsed(c), buy = c.kind === "buy";
    const head = { id: c.id, kind: c.kind, day: c.day, bell: c.bell, good_id: c.good, good_name: c.goodName, host: c.host, units: c.units, left: c.left, going: c.going };
    const clock = { now_ms: Date.now(), started_ms: c.started, elapsed_ms: Math.round(e), dir: dir(c), open: c.open, end: c.end, step: c.step, step_ms: c.stepMs,
                    dial_steps: Math.round(Math.abs(c.end - c.open) / c.step), last_call_ms: c.lastCallMs, behind: 0 };
    if (c.done) {
      return { ...head, status: "done", phase: "done", price: null, clock: { ...clock, k: null, next_step_in_ms: null, last_call_left_ms: null },
               takers: copy(c.takers), mine: { ...c.mine }, rivals: [], host_tell: null, can: null, market: null, reveal: copy(c.done) };
    }
    const kNow = Math.min(Math.floor(e / c.stepMs), c.limitK);
    const k = c.k, price = priceAt(c, k);
    const atLimit = k >= c.limitK, over = e >= c.limitK * c.stepMs + c.lastCallMs;
    const phase = over ? "settling" : atLimit ? "last" : "run";
    const rivals = c.rivals.filter((r) => r.got < r.wants).sort((a, b) => (buy ? b.price - a.price : a.price - b.price)).slice(0, 4).map((r) => {
      const gap = Math.round(Math.abs(r.price - price) / c.step), h = hash(r.key);
      const hotAt = 1 + (h % 2), eyeAt = 3 + (h % 4);
      const tell = gap <= hotAt ? 2 : gap <= eyeAt ? 1 : 0;
      return { key: r.key, who: r.who, wants: r.wants - r.got, tell, say: tell === 2 ? HOT[h % 3] : tell === 1 ? EYE[(h >> 2) % 3] : null };
    });
    const afford = buy ? Math.floor(coins() / Math.max(1, price)) : held[c.good] ?? 0;
    const maxQty = Math.max(0, Math.min(c.left, afford));
    return {
      ...head, status: "open", phase, price,
      clock: { ...clock, k, next_step_in_ms: phase === "run" ? Math.max(0, Math.round((k + 1) * c.stepMs - e)) : null,
               last_call_left_ms: phase === "last" ? Math.max(0, Math.round(c.limitK * c.stepMs + c.lastCallMs - e)) : null, behind: Math.max(0, kNow - k) },
      takers: copy(c.takers), mine: { ...c.mine }, rivals,
      host_tell: phase !== "run" ? "last_call" : k >= c.limitK - 3 ? "near_limit" : null,
      can: { max_qty: maxQty, why_not: maxQty > 0 ? null : buy ? "coins" : "stock" },
      market: { best: c.best, units: c.left, total: (c.best ?? 0) * c.left },
      reveal: null,
    };
  }

  function grab(c: Sim, body: any) {
    advance(c);
    const buy = c.kind === "buy";
    if (c.done) return { ok: false, reason: c.left === 0 ? "gone" : "over", price: null, cart: view(c) };
    const price = priceAt(c, c.k), asked = Number(body?.price);
    if (staleOnce || (isFinite(asked) && (buy ? asked < price : asked > price))) { staleOnce = false; return { ok: false, reason: "stale_price", price, cart: view(c) }; }
    let qty = Math.max(1, Math.min(Number(body?.qty) || 1, c.left));
    if (buy) { const can = Math.floor(coins() / price); if (can <= 0) bad(`not enough coins (have ${coins()}, need ${price})`); qty = Math.min(qty, can); }
    else { const can = held[c.good] ?? 0; if (can <= 0) bad(`You have no ${c.goodName.toLowerCase()} to sell. Callers buy what is in your pack.`); qty = Math.min(qty, can); held[c.good] = can - qty; }
    const saved = c.best == null ? null : (buy ? c.best - price : price - c.best) * qty;
    c.left -= qty; c.mine.qty += qty; c.mine.coins += qty * price;
    c.takers.push({ step: c.k, t_ms: Math.round(elapsed(c)), price, qty, who: ME, mine: true, market: c.best, saved });
    pay(buy ? -qty * price : qty * price);
    if (c.left === 0) settle(c, "sold_out");
    return { ok: true, reason: null, price, asked: isFinite(asked) ? asked : price, qty, coins_delta: buy ? -qty * price : qty * price, saved, cart: view(c) };
  }

  /* what was already in the book when the Lab opened */
  const recent: any[] = [];
  const sims = new Map<string, Sim>();
  if (o.scene !== "fresh" && o.scene !== "none") {
    const a = deal("buy", "fish", 1, true); a.day = day(); a.started -= 60000; a.frozen = 60000;
    a.k = 5; a.takers.push({ step: 4, t_ms: 5000, price: priceAt(a, 4), qty: 1, who: a.rivals[0].who, mine: false }); a.rivals[0].got = 1; a.left--;
    a.takers.push({ step: 5, t_ms: 6400, price: priceAt(a, 5), qty: 2, who: ME, mine: true, market: a.best, saved: (a.best! - priceAt(a, 5)) * 2 }); a.left -= 2;
    a.k = a.limitK; a.rivals[1].got = 2; a.left -= 2;
    a.takers.push({ step: 6, t_ms: 7500, price: priceAt(a, 6), qty: 2, who: a.rivals[1].who, mine: false });
    settle(a, "left"); sims.set(a.id, a);
    const b = deal("sell", "bread", 2, true); b.day = day() - 1; b.frozen = 60000; b.units = 3; b.left = 0; b.k = 9;
    b.takers.push({ step: 6, t_ms: 5400, price: priceAt(b, 6), qty: 1, who: b.rivals[0].who, mine: false }, { step: 9, t_ms: 8100, price: priceAt(b, 9), qty: 2, who: b.rivals[1].who, mine: false });
    b.rivals[0].got = 1; b.rivals[1].got = 2;
    settle(b, "sold_out"); sims.set(b.id, b);
    recent.reverse();
  }
  const around = o.scene === "fresh" || o.scene === "none" ? [] : [
    { who: P("Diego S.", "a03"), kind: "buy", good_id: "grain", good_name: "Grain", host: MIRELA, day: day(), units: 6, took: 3, price: 41, stars: 3, verdict: "steel" },
    { who: P(long ? "Bartholomew Featherstonehaugh" : "Priya R.", "a12"), kind: "sell", good_id: "cloth", good_name: "Cloth", host: VEX, day: day(), units: 4, took: 1, price: 71, stars: 1, verdict: "early" },
    { who: P("Sam K.", "a09"), kind: "buy", good_id: "wool", good_name: "Wool", host: TAM, day: day() - 1, units: 5, took: 0, price: null, stars: 0, verdict: "snatched" },
  ];

  if (o.cart) {
    const c = deal(o.cart, undefined, used + 1);
    used++;
    const at = Math.max(0, o.at ?? 0);
    c.started = Date.now() - at;
    if (o.freeze) c.frozen = at;
    // the ringer's earlier deals happen at the step where the clock showed that price
    const mine = [...(o.mine ?? [])];
    const total = c.frozen ?? at;
    for (let k = 0; k <= c.limitK && mine.length; k++) {
      const saveF = c.frozen; c.frozen = Math.min(total, k * c.stepMs + 100);
      advance(c);
      c.frozen = saveF;
      if (c.done) break;
      while (mine.length && mine[0][0] === priceAt(c, c.k) && c.k === k) {
        const [price, q] = mine.shift()!;
        const qty = Math.min(q, c.left);
        c.left -= qty; c.mine.qty += qty; c.mine.coins += qty * price;
        c.takers.push({ step: c.k, t_ms: k * c.stepMs + 100, price, qty, who: ME, mine: true, market: c.best, saved: c.best == null ? null : (c.kind === "buy" ? c.best - price : price - c.best) * qty });
        if (c.left === 0) settle(c, "sold_out");
      }
    }
    cur = c.done ? null : c; sims.set(c.id, c);
    if (!o.freeze && !c.done) { /* steps before `at` post on the first tick, exactly as a late poll would see them */ }
  }

  const offers = () => o.scene === "quiet" ? { buy: [], sell: [] } : {
    buy: [
      { good_id: "fish", name: "Fish", going: 48, held: held.fish ?? 0, why: "food" }, { good_id: "cloth", name: "Cloth", going: 66, held: held.cloth ?? 0, why: "need" },
      { good_id: "flour", name: "Flour", going: 150, held: 0, why: "need" }, { good_id: "bread", name: "Bread", going: 296, held: held.bread ?? 0, why: "food" },
      { good_id: "herbs", name: "Herbs", going: 25, held: 0, why: "need" }, { good_id: "grain", name: "Grain", going: 44, held: held.grain ?? 0, why: "need" },
    ],
    sell: Object.entries(held).filter(([, n]) => n > 0).map(([id, n]) => ({ good_id: id, name: id.charAt(0).toUpperCase() + id.slice(1), going: ({ bread: 150, cloth: 66, grain: 10, fish: 48 } as any)[id] ?? 50, held: n, why: "pack" })),
  };
  const front = () => {
    const perDay = 3, left = o.scene === "quiet" ? 0 : Math.max(0, perDay - used);
    return {
      day: day(), open: o.scene !== "quiet", bells: { per_day: perDay, used: Math.min(perDay, used), left, more: { rank: "Trader", at_renown: 700, bells: 4 } },
      limits: { max_units: 12, one_cart_at_a_time: true, one_direction_per_good: true },
      cart: cur ? view(cur) : null, recent: recent.slice(0, 6), around, offers: offers(), barred, licence_auctions: [],
    };
  };

  async function route(method: "GET" | "POST", path: string, body: any): Promise<any> {
    const m = path.match(/^\/ring(?:\/carts(?:\/([^/]+)(?:\/(tick|grab|sell))?)?)?$/);
    if (!m) return null;
    if (o.scene === "none") bad("Not Found", 404);
    await lag();
    const [, id, verb] = m;
    if (path === "/ring") { if (method !== "GET") bad("Method Not Allowed", 405); return { v: front() }; }
    if (!id) {
      if (method !== "POST") bad("Method Not Allowed", 405);
      if (cur) { advance(cur); if (cur) bad("Your last cart is still on the clock. See it out first."); }
      if (used >= 3) bad("You have rung your 3 bells for today. They are back at dawn.");
      const kind = body?.kind === "sell" ? "sell" : "buy";
      if (kind === "sell" && body?.good_id && !(held[body.good_id] > 0)) bad(`You have no ${body.good_id} to sell. Callers buy what is in your pack.`);
      if (body?.good_id && barred[kind].includes(body.good_id)) bad("You have already worked the other side of that good at a bell today.");
      used++;
      cur = deal(kind, body?.good_id, used); sims.set(cur.id, cur);
      return { v: view(cur) };
    }
    const c = sims.get(id);
    if (!c) return bad("cart not found");
    if (!verb) return { v: view(c) };
    if (method !== "POST") bad("Method Not Allowed", 405);
    if (verb === "tick") { advance(c); return { v: view(c) }; }
    if ((verb === "grab") !== (c.kind === "buy")) bad(c.kind === "buy" ? "That is a cart to buy from: grab from it." : "That is a caller buying: sell to her.");
    return { v: grab(c, body) };
  }

  const via = async (method: "GET" | "POST", p: string, b: any, next: () => Promise<any>) => { const r = await route(method, p, b); return r ? copy(r.v) : next(); };
  return {
    get: (p) => via("GET", p, null, () => base.get(p)),
    post: (p, b) => via("POST", p, b, () => base.post(p, b)),
    maybe: async (m, p, b) => {
      try { return await via(m, p, b, () => base.maybe(m, p, b)); }
      catch (e) { if (e instanceof ApiError && (e.status === 404 || e.status === 405)) return null; throw e; }
    },
  };
}
