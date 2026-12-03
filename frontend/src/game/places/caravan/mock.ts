/* A pretend Caravan for the Lab and Playwright: the conversation routes of
   S/design/CARAVAN_API.md in memory, with the server's concession model ported
   line for line (backend/app/services/caravan.py) and the visitors' own words
   (mockLines.ts), so every button answers the way the real camp does.
   Everything else (the trade route, the Market's board) is handed on to the
   parlour mock in guild/mock.ts. */
import { ApiError } from "../../../api";
import { useGame } from "../../store";
import { makeMock, MockOpts } from "../guild/mock";
import type { Source } from "../guild/source";
import { BLURBS, LINES } from "./mockLines";
import type { PersonaId } from "./types";

type P = { id: PersonaId; name: string; full: string; patience: number; rate: number; openLo: number; openHi: number; insultAt: number; touchy: number; hold: number; sweeten: number; middle: number; holdCost: number };
const PERSONAS: Record<PersonaId, P> = {
  mirela: { id: "mirela", name: "Mirela", full: "Mirela of the Dune Caravan", patience: 4, rate: 0.34, openLo: 0.60, openHi: 0.72, insultAt: 0.40, touchy: 2, hold: 0.70, sweeten: 1.35, middle: 1.00, holdCost: 1 },
  tam: { id: "tam", name: "Old Tam", full: "Old Tam the Peddler", patience: 5, rate: 0.40, openLo: 0.66, openHi: 0.78, insultAt: 0.60, touchy: 1, hold: 0.80, sweeten: 1.20, middle: 1.10, holdCost: 1 },
  alms: { id: "alms", name: "Brother Alms", full: "Brother Alms of the Abbey", patience: 6, rate: 0.30, openLo: 0.64, openHi: 0.76, insultAt: 0.70, touchy: 1, hold: 0.60, sweeten: 1.40, middle: 1.10, holdCost: 1 },
  sable: { id: "sable", name: "Sable", full: "Sable the Spice Runner", patience: 3, rate: 0.46, openLo: 0.62, openHi: 0.74, insultAt: 0.45, touchy: 2, hold: 0.50, sweeten: 0.90, middle: 1.40, holdCost: 1 },
  vex: { id: "vex", name: "Grandmother Vex", full: "Grandmother Vex", patience: 4, rate: 0.26, openLo: 0.55, openHi: 0.66, insultAt: 0.35, touchy: 2, hold: 1.30, sweeten: 0.80, middle: 1.00, holdCost: 0 },
};
const MOOD_MULT: Record<string, number> = { tempted: 1.25, conceding: 1.0, firm: 0.6, insulted: 0.0 };
const MAX_EXCHANGES = 5;
const LABELS = { hold: "Hold firm", sweeten: "Sweeten", middle: "Meet in the middle" } as const;
const GOOD_NAMES: Record<string, string> = { bread: "Bread", grain: "Grain", wool: "Wool", wood: "Wood", cloth: "Cloth", flour: "Flour", fish: "Fish", garments: "Garments", tools: "Tools", herbs: "Herbs" };
/* Python's round() is banker's rounding; the differences never show at these sizes. */
const round = Math.round;

export type Scene =
  | "open" | "mid" | "tempted" | "insulted" | "thin" | "final"
  | "deal" | "fair" | "soft" | "below" | "theywalk" | "youwalk";

export interface CaravanMockOpts {
  /** the weekly grand order: none | offered | accepted (6 of 20 in the pack) | ready (all 20) | filled | missed | declined; `quiet` empties the camp */
  order?: "none" | "offered" | "accepted" | "ready" | "filled" | "missed" | "declined";
  quiet?: boolean;
  /** Stage 5: lots sized to the merchant's rush, and room left past the first yes */
  stake?: boolean;
  who?: PersonaId;
  side?: "buys" | "sells";
  /** where the haggle stands when the page opens */
  at?: Scene;
  good?: string; qty?: number; going?: number; limit?: number;
  /** a returning visitor: how the last haggle went */
  memory?: "hard" | "soft" | "fair" | "you_walked" | "they_walked";
  /** a festival (or a glut) is leaning on their limit */
  condition?: "dear" | "cheap";
  /** the player holds fewer than they want (buys) */
  held?: number;
  coins?: number;
  /** rank Trader: a second visitor is at the gate once the first is done */
  trader?: boolean;
  lag?: number;
  /** the server only speaks the old three-guess haggle */
  classic?: boolean;
  /** handed on to the parlour mock (the route) */
  parlour?: MockOpts;
}

/** A sensible lot for each face, so the five do not all arrive wanting bread. */
const LOTS: Record<PersonaId, Record<"buys" | "sells", { good: string; qty: number; going: number; limit: number }>> = {
  sable: { buys: { good: "bread", qty: 4, going: 150, limit: 190 }, sells: { good: "herbs", qty: 6, going: 64, limit: 44 } },
  mirela: { buys: { good: "cloth", qty: 6, going: 96, limit: 142 }, sells: { good: "wool", qty: 10, going: 40, limit: 27 } },
  tam: { buys: { good: "wool", qty: 12, going: 40, limit: 58 }, sells: { good: "flour", qty: 8, going: 56, limit: 38 } },
  vex: { buys: { good: "grain", qty: 20, going: 8, limit: 12 }, sells: { good: "wool", qty: 9, going: 40, limit: 30 } },
  alms: { buys: { good: "garments", qty: 2, going: 248, limit: 330 }, sells: { good: "wood", qty: 14, going: 24, limit: 15 } },
};

interface Session {
  id: string; slot: number; persona: P; side: "npc_buys" | "npc_sells"; good: string; qty: number; limit: number; going: number;
  opening: number; current: number; patience: number; patienceMax: number; offers: number[]; state: "open" | "accepted" | "walked" | "declined";
  accepted: number | null; talk: any[]; said: Record<string, number>; memory: any; condition: any;
}

export function makeCaravanMock(o: CaravanMockOpts = {}): Source {
  const base = makeMock({ visit: "buys", ...(o.parlour ?? {}), lag: o.lag });
  const g = () => useGame.getState();
  const bad: (m: string, code?: number) => never = (m, code = 400) => { throw new ApiError(code, m); };
  const coins = () => g().state?.player.coins ?? 0;
  const heldOf = (good: string) => (g().state?.inventory as Record<string, number> | undefined)?.[good] ?? 0;
  const move = (dCoins: number, good: string, dQty: number) => {
    const s = g().state; if (!s) return;
    const inv = { ...((s.inventory as Record<string, number>) ?? {}) };
    inv[good] = Math.max(0, (inv[good] ?? 0) + dQty);
    useGame.setState({ state: { ...s, player: { ...s.player, coins: s.player.coins + dCoins }, inventory: inv } as any });
  };
  const setHeld = (good: string, n: number) => {
    const s = g().state; if (!s) return;
    useGame.setState({ state: { ...s, inventory: { ...((s.inventory as Record<string, number>) ?? {}), [good]: n } } as any });
  };

  const sessions: Session[] = [];
  const limitN = o.trader ? 2 : 1;

  /* ── words ── */
  const fill = (tpl: string, ctx: Record<string, string | number>) => {
    let out = tpl.replace(/(^|[.!?]\s+)\{(\w+)\}/g, (_m, pre, k) => { const v = String(ctx[k] ?? ""); return pre + v.charAt(0).toUpperCase() + v.slice(1); });
    out = out.replace(/\{(\w+)\}/g, (_m, k) => String(ctx[k] ?? "")).replace(/\s+/g, " ").trim();
    return out.charAt(0).toUpperCase() + out.slice(1);
  };
  const say = (s: Session, bank: string, ctx: Record<string, string | number> = {}, memory?: string) => {
    const all = LINES[s.persona.id] ?? {};
    const key = bank === "opening" ? (s.side === "npc_buys" ? "opening_buys" : "opening_sells") : bank;
    const lines: string[] = key === "remembering" ? (all.remembering?.[memory ?? "fair"] ?? []) : (all[key] ?? []);
    if (!lines.length) return "";
    const i = (s.said[key] ?? 0) % lines.length; s.said[key] = i + 1;
    const buys = s.side === "npc_buys";
    return fill(lines[i], { good: (GOOD_NAMES[s.good] ?? s.good).toLowerCase(), qty: s.qty, more: buys ? "more" : "less", up: buys ? "up" : "down", high: buys ? "high" : "low", ...ctx });
  };

  /* ── dealing ── */
  function deal(slot: number, who: PersonaId, sideWord: "buys" | "sells", over: Partial<CaravanMockOpts> = {}): Session {
    const persona = PERSONAS[who];
    const lot = LOTS[who][sideWord];
    const side = sideWord === "buys" ? "npc_buys" : "npc_sells";
    const good = over.good ?? lot.good, qty = over.qty ?? lot.qty, going = over.going ?? lot.going, limit = over.limit ?? lot.limit;
    const kind = over.memory;
    const shift = kind ? ({ hard: 0.06, soft: -0.05, you_walked: 0.04, fair: 0.02, they_walked: 0 } as Record<string, number>)[kind] : 0;
    const share = Math.max(0.5, Math.min(0.92, (persona.openLo + persona.openHi) / 2 + shift));
    const opening = side === "npc_buys"
      ? Math.max(1, Math.min(Math.max(round(limit * share), round(going * 0.85)), limit - 1))
      : Math.max(Math.min(round(limit / share), round(going * 1.2)), limit + 1);
    const patience = Math.max(2, persona.patience + (kind === "they_walked" ? -1 : 0));
    const s: Session = {
      id: `mock-${slot}-${who}`, slot, persona, side, good, qty, limit, going, opening, current: opening, patience, patienceMax: patience,
      offers: [], state: "open", accepted: null, talk: [], said: {}, memory: null, condition: null,
    };
    s.talk = [{ n: 0, mood: "opening", line: say(s, "opening", { offer: opening }), offer: opening }];
    if (kind) s.memory = { kind, day: 23, days_ago: 1, good, line: say(s, "remembering", { when: "yesterday" }, kind) };
    if (over.condition) {
      const name = (GOOD_NAMES[good] ?? good).toLowerCase();
      s.condition = over.condition === "dear"
        ? { kinds: ["festival"], lean: "dear", note: side === "npc_buys" ? `Word of the festival travels: visitors are paying more for ${name}.` : `With the festival, visitors are holding out for more for their ${name}.` }
        : { kinds: ["glut"], lean: "cheap", note: side === "npc_buys" ? `With the glut, visitors are in no hurry to pay up for ${name}.` : `With the glut, visitors will let ${name} go cheaper.` };
    }
    sessions.push(s);
    return s;
  }

  /* ── reading ── */
  const buys = (s: Session) => s.side === "npc_buys";
  const suggested = (s: Session) => buys(s)
    ? Math.max(round(s.going * 1.35), round(s.opening * 1.25), s.opening + 1)
    : Math.max(1, Math.min(round(s.going * 0.78), round(s.opening * 0.8), s.opening - 1));
  const lastAsk = (s: Session) => (s.offers.length ? s.offers[s.offers.length - 1] : null);
  function stanceAsk(s: Session, stance: string) {
    const prev = lastAsk(s), b = prev ?? suggested(s), sign = buys(s) ? 1 : -1, gap = (b - s.current) * sign;
    if (gap <= 0) return s.current;
    if (stance === "hold") return b;
    const mv = Math.max(1, round(gap * (stance === "sweeten" ? 0.2 : 0.5)));
    return b - sign * Math.min(mv, gap);
  }
  function classify(s: Session, ask: number): [string, boolean] {
    const prev = lastAsk(s);
    if (prev == null) return ["open", false];
    const sign = buys(s) ? 1 : -1, moved = (prev - ask) * sign;
    if (moved < 0) return ["hold", true];
    const gap = (prev - s.current) * sign;
    if (gap <= 0) return ["middle", false];
    const share = moved / gap;
    if (moved === 0 || share < 0.05) return ["hold", false];
    return [share < 0.4 ? "sweeten" : "middle", false];
  }
  function reveal(s: Session) {
    const b = buys(s), per = Math.max(0, b ? s.limit - s.going : s.going - s.limit), surplus = per * s.qty;
    const out: any = {
      outcome: ({ accepted: "deal", walked: "they_walked", declined: "you_walked" } as any)[s.state], reservation: s.limit, going: s.going, opening: s.opening,
      last_offer: s.current, qty: s.qty, price: s.accepted, total: null,
      surplus: { total: surplus, yours: 0, theirs: 0, your_share_pct: null, below_market: false }, left_on_table: null, vs_market: null, verdict: null,
    };
    if (s.state !== "accepted" || s.accepted == null) {
      out.surplus.lost = surplus;
      out.offer_declined = { price: s.current, vs_market: (b ? s.current - s.going : s.going - s.current) * s.qty };
      return out;
    }
    const price = s.accepted, mine = (b ? price - s.going : s.going - price) * s.qty, theirs = Math.abs(s.limit - price) * s.qty;
    const share = per > 0 ? round((100 * mine) / surplus) : null;
    out.total = b ? price * s.qty : -price * s.qty;
    Object.assign(out.surplus, { yours: mine, theirs, your_share_pct: share, below_market: mine < 0 });
    out.left_on_table = theirs; out.vs_market = mine;
    out.verdict = mine < 0 ? "below_market" : share != null && share >= 70 ? "silver_tongue" : share != null && share <= 35 ? "soft" : "fair";
    return out;
  }
  function view(s: Session, extra: Record<string, unknown> = {}) {
    const done = s.state !== "open", exchanges = s.offers.length, final = !done && exchanges >= MAX_EXCHANGES;
    const last = s.talk[s.talk.length - 1];
    const held = heldOf(s.good), b = buys(s);
    return {
      id: s.id, slot: s.slot, day: g().state?.world.day ?? 24, visitor: s.persona.full, portrait: s.persona.id,
      persona: { id: s.persona.id, name: s.persona.name, full: s.persona.full, art: `npc/caravan_${s.persona.id}`, blurb: BLURBS[s.persona.id] },
      side: s.side, good: s.good, good_name: GOOD_NAMES[s.good] ?? s.good, qty: s.qty, state: s.state,
      going: s.going, opening: s.opening, their_offer: s.current, your_ask: lastAsk(s), suggested_ask: suggested(s),
      patience: s.patience, patience_max: s.patienceMax, exchanges, exchanges_left: Math.max(0, MAX_EXCHANGES - exchanges), max_exchanges: MAX_EXCHANGES, final,
      mood: last.mood, line: last.line,
      stances: done || final ? [] : (["hold", "sweeten", "middle"] as const).map((id) => ({ id, label: LABELS[id], ask: stanceAsk(s, id) })),
      memory: s.memory, condition: s.condition,
      you_hold: held, purse: coins(), can_cover: b ? held >= s.qty : coins() >= s.current * s.qty,
      most_you_can_pay: b ? null : Math.floor(coins() / Math.max(1, s.qty)),
      talk: s.talk, reveal: done ? reveal(s) : null,
      visitors: { seen: sessions.length, limit: limitN, more: done && sessions.length < limitN },
      offers: s.offers, offers_left: Math.max(0, MAX_EXCHANGES - exchanges), accepted_price: s.accepted, reservation: done ? s.limit : null,
      ...extra,
    };
  }

  /* ── the conversation ── */
  const table = () => sessions[sessions.length - 1];
  const openOne = () => { const s = table(); if (!s || s.state !== "open") bad("no open deal — the caravan returns tomorrow"); return s; };
  function cover(s: Session, price: number) {
    if (buys(s)) { const h = heldOf(s.good); if (h < s.qty) bad(`You hold ${h} of the ${s.qty} ${(GOOD_NAMES[s.good] ?? s.good).toLowerCase()} they want.`); }
    else if (price * s.qty > coins()) bad(`Your purse holds ${coins()}: the most you could pay is ${Math.floor(coins() / Math.max(1, s.qty))} each for ${s.qty}.`);
  }
  function settle(s: Session, price: number) {
    const total = price * s.qty;
    if (buys(s)) move(total, s.good, -s.qty); else move(-total, s.good, s.qty);
    s.state = "accepted"; s.accepted = price; s.current = price;
  }
  function counter(body: any) {
    const s = openOne(), p = s.persona;
    if (s.offers.length >= MAX_EXCHANGES) bad("That was their last word. Take it or walk away.");
    const hasP = body?.price != null, hasS = body?.stance != null;
    if (hasP === hasS) bad("send a price or a stance (hold, sweeten, middle), one of the two");
    let ask: number, stance: string, retreat = false;
    if (hasS) {
      stance = String(body.stance);
      if (!["hold", "sweeten", "middle"].includes(stance)) bad("choose hold, sweeten or middle");
      ask = stanceAsk(s, stance);
      if (lastAsk(s) == null && stance === "hold") stance = "open";
    } else {
      ask = Math.floor(Number(body.price));
      if (!(ask > 0)) bad("name a real price");
      [stance, retreat] = classify(s, ask);
    }
    cover(s, ask);
    const b = buys(s), n = s.offers.length + 1;
    s.offers = [...s.offers, ask];
    const reached = (offer: number) => (b ? ask <= offer : ask >= offer);
    const close = (price: number) => {
      settle(s, price);
      s.talk = [...s.talk, { n, ask, stance, mood: "delighted", line: say(s, "delighted", { offer: price, ask }), offer: price, patience: s.patience }];
      return view(s, { event: "deal" });
    };
    if (reached(s.current)) return close(s.current);
    const over = (b ? ask - s.limit : s.limit - ask) / Math.max(1, s.limit);
    const mood = retreat ? "insulted" : over <= 0 ? "tempted" : over <= 0.15 ? "conceding" : over <= p.insultAt ? "firm" : "insulted";
    let cost = ({ tempted: 0, conceding: 0, firm: 1, insulted: p.touchy } as Record<string, number>)[mood];
    if (stance === "hold" && mood !== "tempted") cost += p.holdCost;
    if (stance === "sweeten" && mood !== "insulted") cost -= 1;
    const patience = Math.max(0, Math.min(s.patienceMax, s.patience - cost));
    s.patience = patience;
    if (patience <= 0) {
      s.state = "walked";
      s.talk = [...s.talk, { n, ask, stance, mood: "walking", line: say(s, "walking", { offer: s.current, ask }), offer: s.current, patience: 0, felt: mood }];
      return view(s, { event: "they_walked" });
    }
    const room = Math.abs(s.limit - s.current);
    const mult = p.rate * ((p as any)[stance] ?? 1) * MOOD_MULT[mood] * (0.55 + (0.45 * patience) / Math.max(1, s.patienceMax));
    let step = round(room * Math.min(mult, 0.6));
    if (mood !== "insulted" && room > 0) step = Math.max(1, step);
    step = Math.max(0, Math.min(step, room));
    const offer = b ? s.current + step : s.current - step;
    s.current = offer;
    if (reached(offer)) return close(ask);
    const final = n >= MAX_EXCHANGES;
    let line = say(s, mood, { offer, ask });
    if (final) line = `${line} ${say(s, "last_word", { offer, ask })}`;
    s.talk = [...s.talk, { n, ask, stance, mood, line, offer, moved: step, patience, ...(final ? { final: true } : {}) }];
    return view(s, { event: "countered" });
  }
  function accept() {
    const s = openOne(), price = s.current;
    cover(s, price);
    const n = s.offers.length;
    settle(s, price);
    s.talk = [...s.talk, { n, action: "accept", mood: "delighted", line: say(s, "delighted", { offer: price, ask: price }), offer: price, patience: s.patience }];
    return view(s, { event: "deal" });
  }
  function walk() {
    const s = openOne();
    s.state = "declined";
    s.talk = [...s.talk, { n: s.offers.length, action: "walk", mood: "waved_off", line: say(s, "waved_off", { offer: s.current }), offer: s.current, patience: s.patience }];
    return view(s, { event: "you_walked", result: "declined" });
  }
  function openNext() {
    const s = table();
    if (s && (s.state === "open" || sessions.length >= limitN)) return view(s, { opened: false });
    const second: PersonaId = (["alms", "tam", "mirela", "vex", "sable"] as PersonaId[]).find((id) => !sessions.some((x) => x.persona.id === id))!;
    return view(deal(sessions.length, second, "sells"), { opened: true, event: "opened" });
  }

  /* ── set the table for the scene the Lab asked for ── */
  const who = o.who ?? "sable", sideWord = o.side ?? "buys", at = o.at ?? "open";
  const first = deal(0, who, sideWord, o);
  if (o.coins != null) { const s = g().state; if (s) useGame.setState({ state: { ...s, player: { ...s.player, coins: o.coins } } as any }); }
  setHeld(first.good, o.held ?? (sideWord === "buys" ? first.qty + 8 : heldOf(first.good)));
  if (sideWord === "sells" && o.coins == null && coins() < first.opening * first.qty) { const s = g().state; if (s) useGame.setState({ state: { ...s, player: { ...s.player, coins: first.opening * first.qty + 400 } } as any }); }
  const past = (f: number) => (sideWord === "buys" ? round(first.limit * (1 + f)) : Math.max(1, round(first.limit * (1 - f))));
  const quiet = (fn: () => void) => { try { fn(); } catch { /* a scripted move the scene could not make */ } };
  const playTo = (n: number) => { for (let i = 0; i < n && first.state === "open"; i++) quiet(() => counter(i === 0 ? { price: past(0.42) } : { stance: "sweeten" })); };
  if (at === "mid") { quiet(() => counter({ price: suggested(first) })); quiet(() => counter({ stance: "middle" })); }
  if (at === "tempted") { quiet(() => counter({ price: past(0.12) })); quiet(() => counter({ price: past(-0.01) })); }
  if (at === "insulted") quiet(() => counter({ price: past(1.2) }));
  if (at === "thin") { quiet(() => counter({ price: past(0.3) })); if (first.state === "open") { first.patience = 1; first.talk[first.talk.length - 1].patience = 1; } }
  if (at === "final") playTo(5);
  if (at === "deal") { quiet(() => counter({ price: past(0.1) })); quiet(() => counter({ price: past(-0.04) })); if (first.state === "open") quiet(() => counter({ stance: "hold" })); if (first.state === "open") quiet(() => accept()); }
  if (at === "fair") { quiet(() => counter({ price: suggested(first) })); quiet(() => counter({ stance: "middle" })); quiet(() => accept()); }
  if (at === "soft") { quiet(() => counter({ stance: "middle" })); quiet(() => accept()); }
  if (at === "below") quiet(() => accept());
  if (at === "theywalk") { quiet(() => counter({ price: past(1.6) })); while (first.state === "open") quiet(() => counter({ stance: "hold" })); }
  if (at === "youwalk") { quiet(() => counter({ price: suggested(first) })); quiet(() => walk()); }

  /* ── the old server: three guesses and a yes or no ── */
  const classicView = () => base.get("/haggle");

  /* the weekly grand order (STAGE5_API section 6) */
  let ord: string = o.order ?? "none";
  const packOf = () => (useGame.getState().state?.inventory as Record<string, number> | undefined) ?? {};
  const orderView = () => {
    if (ord === "none") return null;
    const held = ord === "ready" ? Math.max(20, packOf().garments ?? 0) : packOf().garments ?? 6;
    const status = ord === "ready" ? "accepted" : ord;
    const d = useGame.getState().state?.world.day ?? 24;
    return { id: "go-1", status, week: 4, visitor: { id: "caravan:mirela", name: "Mirela", portrait: "npc/caravan_mirela" }, good_id: "garments", name: "Garments", qty: 20, unit: 221, total: 4420,
             market_unit: 172, premium_pct: 28, offered_day: d, deadline_day: d + 1, days_left: 1, closes: "tomorrow's close", held, can_deliver: status === "accepted" && held >= 20,
             line: "Mirela wants 20 garments by tomorrow's close, at 221 each: 4,420 coppers for the lot." };
  };
  const withOrder = (x: any) => (x && typeof x === "object" && !Array.isArray(x) ? { ...x, grand_order: orderView(), ...(o.stake && x.their_offer ? { stake: { value: Math.round((x.going ?? x.their_offer) * x.qty), avg_rush: 2140, share_pct: 29 }, ...(x.reveal && x.reveal.price != null ? { reveal: { ...x.reveal, room_left: 3 } } : {}) } : {}) } : x);
  async function route_(method: string, path: string, body: any): Promise<any> {
    const key = `${method} ${path.split("?")[0]}`;
    if (key === "POST /haggle/order/accept") { if (ord !== "offered") bad("That order is no longer on the board."); ord = "accepted"; return { grand_order: orderView() }; }
    if (key === "POST /haggle/order/decline") { ord = "declined"; return { grand_order: orderView() }; }
    if (key === "POST /haggle/order/deliver") {
      const v0 = orderView()!;
      if (!v0.can_deliver) bad(`Mirela wants all 20 at once. You hold ${v0.held}.`);
      ord = "filled";
      const st = useGame.getState().state;
      if (st) useGame.setState({ state: { ...st, player: { ...st.player, coins: st.player.coins + 4420 }, inventory: { ...(st.inventory as any), garments: Math.max(0, ((st.inventory as any)?.garments ?? 20) - 20) } } as any });
      return { grand_order: orderView(), paid: 4420, coins: (st?.player.coins ?? 0) + 4420, renown_gained: 10 };
    }
    if (o.quiet && key === "GET /haggle") return { state: "none", waiting: false, visitors: { seen: 1, limit: 1, more: false }, grand_order: orderView() };
    if (key.includes("/haggle")) return withOrder(await routeHaggle(method, path, body, key));
    return routeHaggle(method, path, body, key);
  }
  async function routeHaggle(method: string, path: string, body: any, key: string): Promise<any> {
    if (o.classic) {
      if (key === "POST /haggle/open" || key === "POST /haggle/counter" || key === "POST /haggle/accept") return bad("not found", 404);
      return method === "GET" ? (key === "GET /haggle" ? classicView() : base.get(path)) : base.post(path, body);
    }
    switch (key) {
      case "GET /haggle": return view(table());
      case "POST /haggle/open": return openNext();
      case "POST /haggle/counter": return counter(body);
      case "POST /haggle/accept": return accept();
      case "POST /haggle/walk": return walk();
      case "POST /haggle/offer": return counter({ price: body?.price });
      case "GET /market/board": return { goods: sessions.map((s) => ({ id: s.good, going: s.going })) };
    }
    return method === "GET" ? base.get(path) : base.post(path, body);
  }
  const done = <T,>(x: T): Promise<T> => new Promise((r) => setTimeout(() => r(JSON.parse(JSON.stringify(x))), o.lag ?? 140));
  return {
    get: (p) => route_("GET", p, null).then(done),
    post: (p, b) => route_("POST", p, b).then(done),
    maybe: async (m, p, b) => { try { return await route_(m, p, b).then(done); } catch (e) { if (e instanceof ApiError && [404, 405, 501].includes(e.status)) return null; throw e; } },
  };
}
