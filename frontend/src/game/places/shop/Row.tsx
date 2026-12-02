/* Shop Row: the class's shopfronts along one street, two or three to a
   screen, a lamp lit over every open door. Under the street, the best tag on
   the Row for each good. Step into a shop and buying is one more tap; the
   shopkeeper thanks you by name. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Art, Btn, Coin, cx, Empty, GoodIcon, Icon, IconBtn, Loading, Portrait, PriceTag, Seg, Sheet } from "../../../ui";
import { api } from "../../../api";
import { portraitUrl } from "../../model";
import { game, useGame } from "../../store";
import { errorLine, shopApi } from "./api";
import { pieceArt } from "./kit";
import { Shopfront, Street } from "./Shopfront";
import { Pile } from "./Stock";
import { useHold } from "./TagRuler";
import type { Cheers, Piece, RowShop } from "./types";
import { count, firstName, fmt, FRONT_NAME, goodName, perkLine, unit } from "./words";

/** How dressed a window is: every piece out counts, and a finer building counts for two. */
const dressScore = (s: RowShop) => s.equipped.length + (s.front === "front_grand" ? 4 : s.front === "front_fine" ? 2 : 0);

const nth = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

/** The painted ink stamp for each cheer. */
const STAMP_ART: Record<string, string> = { window: "/assets/ui/stamp_lantern.png", fair: "/assets/ui/stamp_coin.png", cheer: "/assets/ui/stamp_laurel.png" };
const stampArt = (id: string) => STAMP_ART[id] ?? "/assets/ui/stamp_laurel.png";

/** Why the Guild will not stamp a sale between you and this shelf today, or null when it will. */
function refusal(shop: RowShop, shelf: RowShop["shelves"][number]): { line: string; short: string } | null {
  const l = shop.limits;
  if (!l || shop.you) return null;
  const band = l.bands[shelf.good_id], name = goodName(shelf.good_id).toLowerCase();
  if (band && shelf.price > band[1]) return { short: "Tagged too dear for classmates", line: `The Guild stamps ${name} between classmates only up to ${fmt(band[1])}. At ${fmt(shelf.price)} this shelf is for the townsfolk.` };
  if (band && shelf.price < band[0]) return { short: "Tagged too cheap for classmates", line: `The Guild stamps ${name} between classmates only from ${fmt(band[0])} up. At ${fmt(shelf.price)} this shelf is for the townsfolk.` };
  if (l.left_today <= 0) return { short: "Today's trade between you is done", line: `The Guild stamps ${l.per_day} units a day between the same two merchants, and you two have used today's. Try another shop, or come back tomorrow.` };
  return null;
}

const THANKS = [
  (me: string, g: string) => `Thank you kindly${me}! Enjoy the ${g}.`,
  (me: string, g: string) => `Pleasure doing business${me}. Best ${g} on the Row, that.`,
  (me: string) => `You have a good eye${me}. Come back any time!`,
  (me: string, g: string) => `Sold${me}! Mind how you carry the ${g}.`,
];

function BuyRow({ shop, shelf, focus, going, onBought }: { shop: RowShop; shelf: RowShop["shelves"][number]; focus?: boolean; /** what the cheapest stall in the Market sells this good for right now */ going?: number; onBought: (n: number, cost: number, from: Element | null) => void }) {
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  const [n, setN] = useState(1);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const no = refusal(shop, shelf);
  const left = shop.limits && !shop.you ? shop.limits.left_today : Infinity;
  const max = Math.max(1, Math.min(shelf.qty, left, Math.floor(coins / Math.max(1, shelf.price)) || 1));
  const set = (v: number) => { const next = Math.max(1, Math.min(max, v)); if (next !== n) { sfx.play("tick"); haptic("tick"); setN(next); } else sfx.play("deny"); };
  const less = useHold(() => set(n - 1)), more = useHold(() => set(n + 1));
  const cost = shelf.price * n;
  const buy = async () => {
    setBusy(true);
    try {
      await shopApi().buyFrom(shop.player_id, shelf.good_id, n);
      onBought(n, cost, ref.current);
      setN(1);
    } catch (e) {
      sfx.play("deny"); haptic("error");
      game().notify({ message: errorLine(e), tone: "error", sound: false });
    } finally { setBusy(false); }
  };
  if (shelf.qty <= 0) {
    return (
      <div className="a2-peek__row is-bare">
        <Pile good={shelf.good_id} n={0} />
        <div className="a2-grow"><b>{goodName(shelf.good_id)}</b><small>Sold out today</small></div>
        <PriceTag value={shelf.price} size="sm" tilt={-2} />
      </div>
    );
  }
  return (
    <div className={cx("a2-peek__row", focus && "is-focus")} ref={ref}>
      <div className="a2-peek__top">
        <Pile good={shelf.good_id} n={shelf.qty} max={8} size={30} />
        <div className="a2-grow">
          <b>{goodName(shelf.good_id)}</b>
          <small>{shelf.qty} on the shelf{going ? (shelf.price < going ? "" : shelf.price === going ? ". Stalls sell at the same." : `. Stalls sell at ${fmt(going)}.`) : ""}</small>
          {!!going && shelf.price < going && <span className="a2-bargain">{fmt(going - shelf.price)} under the stalls</span>}
        </div>
        <PriceTag value={shelf.price} size="sm" tilt={-2} />
      </div>
      {!shop.you && no && <p className="a2-peek__no" role="note"><img src="/assets/ui/sealer.png" alt="" draggable={false} /><span><b>{no.short}.</b> {no.line}</span></p>}
      {!shop.you && !no && left < (shop.limits?.per_day ?? Infinity) && <p className="a2-peek__left">The Guild will stamp <b>{left}</b> more between you two today.</p>}
      {!shop.you && !no && (
        <div className="a2-peek__buy">
          <button type="button" className="a2-tagstep__knob a2-tagstep__knob--sm" aria-label="One fewer" disabled={n <= 1} {...less}><Icon.minus /></button>
          <b className="a2-num a2-peek__n" key={n}>{n}</b>
          <button type="button" className="a2-tagstep__knob a2-tagstep__knob--sm" aria-label="One more" disabled={n >= max} {...more}><Icon.plus /></button>
          <Btn variant="gold" block shine={focus} busy={busy} disabled={cost > coins} onClick={buy} sound={false} icon={<Coin size={18} />}>
            {cost > coins ? `${fmt(cost - coins)} short` : `Buy ${n} for ${fmt(cost)}`}
          </Btn>
        </div>
      )}
    </div>
  );
}

export function Row({ onBack, onHome }: { onBack: () => void; onHome: () => void }) {
  const [shops, setShops] = useState<RowShop[] | null>(null);
  const [failed, setFailed] = useState("");
  const [open, setOpen] = useState<{ id: string; good?: string } | null>(null);
  const [thanks, setThanks] = useState<{ key: number; line: string; /** a note about your own stamp, not words from the shopkeeper (who is not here to say any) */ stamp?: string } | null>(null);
  const [at, setAt] = useState(0);
  /** during the Market Wars the Row wears its houses: all of it, your own house, or the rivals */
  const [side, setSide] = useState<"all" | "mine" | "rivals">("all");
  const wars = useGame((s) => s.signals?.wars ?? null);
  const [going, setGoing] = useState<Record<string, number>>({});
  const [kitNames, setKitNames] = useState<Record<string, Piece>>({});
  /** stamps on the Row: public counts, and the one stamp a day this merchant may leave (null on a server without them) */
  const [cheers, setCheers] = useState<Cheers | null>(null);
  const [stamping, setStamping] = useState<string | null>(null);
  /** the stamp just pressed onto the window in the visit sheet */
  const [inked, setInked] = useState<{ key: number; stamp: string } | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const me = useGame((s) => s.state?.player.merchant ?? "");

  const load = useCallback(async () => {
    try { setShops(await shopApi().shops()); setFailed(""); }
    catch (e) { setFailed(errorLine(e, "The Row is fogged in. Try again in a moment.")); }
  }, []);
  const loadCheers = useCallback(() => { shopApi().cheers().then(setCheers).catch(() => {}); }, []);
  useEffect(() => { load(); loadCheers(); }, [load, loadCheers]);
  // what the cheapest stall sells each good for right now (for the bargain ribbons: never a midpoint or a close) and what each dressing piece is called
  useEffect(() => {
    let live = true;
    const add = (m: Record<string, number>) => { if (live) setGoing((g) => ({ ...g, ...m })); };
    shopApi().front().then((f) => add(Object.fromEntries([...f.stockable, ...f.shelves].filter((x) => (x.market_asks ?? 0) > 0).map((x) => [x.good_id, x.market_asks as number])))).catch(() => {});
    shopApi().kit().then((k) => { if (live) setKitNames(Object.fromEntries(k.pieces.map((p) => [p.id, p]))); }).catch(() => {});
    const s = game();
    if (!s.offline && s.wid) {
      api.maybe("GET", `/worlds/${s.wid}/market/board`).then((b: any) => {
        const m: Record<string, number> = {};
        for (const g of Array.isArray(b?.goods) ? b.goods : []) {
          const asks = typeof g?.market_asks === "number" ? g.market_asks : typeof g?.best_sell === "number" ? g.best_sell : null;
          if (g?.id && asks != null && asks > 0) m[String(g.id)] = asks;
        }
        add(m);
      }).catch(() => {});
    }
    return () => { live = false; };
  }, []);

  // a mouse wheel walks the street sideways, a mouse can drag it like a finger, and the dots and arrows follow the scroll
  const [ends, setEnds] = useState({ l: false, r: false });
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { el.scrollLeft += e.deltaY; e.preventDefault(); } };
    const onScroll = () => {
      const span = el.scrollWidth - el.clientWidth; setAt(span > 0 ? el.scrollLeft / span : 0);
      const l = el.scrollLeft > 6, r = el.scrollLeft < span - 6;
      setEnds((e) => (e.l === l && e.r === r ? e : { l, r }));
    };
    // a drag with the mouse (touch already swipes natively); a real drag swallows the click that ends it
    let drag: { x: number; left: number; moved: boolean; id: number } | null = null;
    const onDown = (e: PointerEvent) => { if (e.pointerType !== "mouse" || e.button !== 0) return; drag = { x: e.clientX, left: el.scrollLeft, moved: false, id: e.pointerId }; };
    const onMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) < 6) return;
      if (!drag.moved) { drag.moved = true; el.classList.add("is-dragging"); try { el.setPointerCapture(e.pointerId); } catch { /* already gone */ } }
      el.scrollLeft = drag.left - dx;
    };
    const onUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const moved = drag.moved; drag = null;
      if (!moved) return;
      el.classList.remove("is-dragging");
      const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
      el.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => el.removeEventListener("click", swallow, { capture: true }), 0);
    };
    const onDragStart = (e: DragEvent) => e.preventDefault();
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("dragstart", onDragStart);
    onScroll();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onScroll) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("wheel", onWheel); el.removeEventListener("scroll", onScroll);
      el.removeEventListener("pointerdown", onDown); el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp); el.removeEventListener("pointercancel", onUp); el.removeEventListener("dragstart", onDragStart);
      ro?.disconnect();
    };
  }, [shops]);
  const walk = (dir: 1 | -1) => {
    const el = strip.current;
    if (!el) return;
    sfx.play("tick");
    const still = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: dir * Math.max(160, el.clientWidth * 0.7), behavior: still ? "auto" : "smooth" });
  };

  const sel = shops?.find((s) => s.player_id === open?.id) ?? null;
  const others = shops?.filter((s) => !s.you) ?? [];
  const mine = shops?.find((s) => s.you) ?? null;
  // the Wars: pennants on every lot while the race is on, and the winners' banner once it is settled
  const warsOn = (wars?.status === "active" || wars?.status === "over") && !!shops?.some((s) => s.houseKey);
  const myHouse = mine?.houseKey ?? null;
  const champs = new Set((wars?.status === "over" ? wars.final?.champions ?? (wars.final?.champion ? [wars.final.champion] : []) : []).map((h) => h.key).filter(Boolean) as string[]);
  const mate = (s: RowShop) => !!myHouse && s.houseKey === myHouse && !s.you;
  const lots = !shops ? [] : !warsOn || side === "all" ? shops : shops.filter((s) => s.you || (side === "mine" ? mate(s) : !mate(s)));
  const openCount = others.filter((s) => s.open).length;

  /* the cheapest shelf on the Row for each good a classmate has out */
  const board = useMemo(() => {
    const best = new Map<string, { good: string; price: number; shop: RowShop; sellers: number }>();
    for (const s of others) {
      for (const sh of s.shelves) {
        if (sh.qty <= 0) continue;
        const cur = best.get(sh.good_id);
        if (!cur) best.set(sh.good_id, { good: sh.good_id, price: sh.price, shop: s, sellers: 1 });
        else { cur.sellers += 1; if (sh.price < cur.price) { cur.price = sh.price; cur.shop = s; } }
      }
    }
    return [...best.values()].sort((a, b) => b.sellers - a.sellers || goodName(a.good).localeCompare(goodName(b.good)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shops]);
  const myTag = (g: string) => mine?.shelves.find((x) => x.good_id === g && x.qty > 0)?.price ?? null;
  /* stamps: how many each window has today, and whose window leads. The close names the day's best window (two stamps or more);
     until someone has stamps, the most dressed window stands in, and is called what it is. */
  const stampsOf = (s: RowShop) => cheers?.shops[s.player_id] ?? (s.you ? cheers?.shops[game().state?.player.id ?? ""] ?? cheers?.shops.me : undefined) ?? { today: 0, week: 0 };
  const lead = useMemo(() => {
    if (!cheers || !shops) return null;
    const top = [...shops].map((s) => ({ s, n: stampsOf(s).today })).sort((a, b) => b.n - a.n || a.s.name.localeCompare(b.s.name))[0];
    return top && top.n > 0 ? top : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shops, cheers]);
  const dressed = useMemo(() => {
    const top = [...(shops ?? [])].sort((a, b) => dressScore(b) - dressScore(a))[0];
    return top && dressScore(top) >= 3 ? top : null;
  }, [shops]);
  const best = lead?.s ?? dressed;
  const gave = cheers?.mine.gave ?? null;
  const gaveTo = gave ? shops?.find((s) => s.player_id === gave.to) ?? null : null;
  const canStamp = !!cheers && cheers.mine.left_today > 0;

  const stamp = async (shop: RowShop, id: string) => {
    if (stamping || !canStamp) return;
    setStamping(id);
    try {
      const r = await shopApi().cheer(shop.player_id, id);
      // the stamp comes down on the window: ink, a thud, and the count ticks up
      setInked({ key: Date.now(), stamp: id });
      sfx.play("stamp"); haptic("heavy");
      window.setTimeout(() => { fx.shake(); fx.burst({ at: face.current, kind: "spark", n: 14, dist: 70 }); sfx.play("chime"); }, 260);
      setCheers((c) => (c ? { ...c, shops: { ...c.shops, [shop.player_id]: { today: r.today, week: (c.shops[shop.player_id]?.week ?? 0) + 1 } }, mine: { left_today: r.left_today, gave: { to: shop.player_id, stamp: id } } } : c));
      // the shopkeeper is not standing here: say what really happens to the stamp, never a reaction nobody had
      const who = firstName(shop.name), label = cheers?.stamps.find((x) => x.id === id)?.label ?? "A stamp";
      setThanks({ key: Date.now(), stamp: id, line: `${r.today <= 1 ? `The first stamp on ${who}'s window today.` : `That makes ${r.today} on ${who}'s window today.`} ${who} finds "${label}" on the glass the next time the shop is opened${r.today >= 2 ? ", and the Crier prints the day's best window at the close" : ". One more from a classmate and it is in the running for the Crier's best window"}.` });
      void game().refreshSignals(true);
    } catch (e) {
      sfx.play("deny"); haptic("error");
      game().notify({ message: errorLine(e, "The stamp would not take. Try again."), tone: "error", sound: false });
      loadCheers();
    } finally { setStamping(null); }
  };
  const myPlace = useMemo(() => {
    if (!mine || !shops) return null;
    const order = [...shops].sort((a, b) => dressScore(b) - dressScore(a));
    return { pos: order.findIndex((s) => s.you) + 1, of: order.length };
  }, [shops, mine]);
  const bargains = board.filter((b) => (going[b.good] ?? 0) > b.price).length;

  const step = (s: RowShop, good?: string) => {
    sfx.play("open"); haptic("tap");
    if (s.you) onHome(); else { setThanks(null); setInked(null); setOpen({ id: s.player_id, good }); }
  };

  const bought = (shop: RowShop, good: string, n: number, cost: number, from: Element | null) => {
    sfx.play("coins"); haptic("success");
    setTimeout(() => sfx.play("chime"), 240);
    // coppers go to the shopkeeper, the goods come to you
    fx.fly({ src: "/assets/ui/coin.png", from: "purse", to: face.current, n: Math.min(8, 2 + Math.round(Math.log2(Math.max(2, cost)))), size: 22 });
    fx.fly({ src: `/assets/goods/${good}.png`, from, to: "purse", n: Math.min(n, 5), size: 34, delay: 180 });
    fx.floatText({ at: "purse", text: `-${fmt(cost)}`, tone: "loss", dy: 34 });
    fx.floatText({ at: from, text: `+${count(good, n)}`, tone: "note" });
    const k = (shop.name.length + n + cost) % THANKS.length;
    setThanks({ key: Date.now(), line: THANKS[k](me ? `, ${firstName(me)}` : "", unit(good, n)) });
    window.setTimeout(() => fx.burst({ at: face.current, kind: "spark", n: 12, dist: 60 }), 420);
    load(); void game().refresh();
  };

  const shelvesOf = (s: RowShop) => {
    const list = [...s.shelves];
    if (open?.good) list.sort((a, b) => Number(b.good_id === open.good) - Number(a.good_id === open.good));
    return list;
  };

  return (
    <div className="a2-row2">
      <div className="a2-row2__head">
        <IconBtn label="Back to your shop" icon={<Icon.back />} onClick={onBack} />
        <div className="a2-grow">
          <h1 className="a2-h">Shop Row</h1>
          <p className="a2-small">{shops ? (others.length ? `${openCount} of ${others.length} classmates are open now` : "Nobody else has opened a shop yet") : "Walking down the street"}</p>
        </div>
        {cheers && (
          <span className={cx("a2-row2__mystamp", canStamp && "is-ready")} aria-label={canStamp ? "You have a stamp to leave on a classmate's shop today" : "Today's stamp is given"}>
            <img src={gave ? stampArt(gave.stamp) : "/assets/ui/sealer.png"} alt="" draggable={false} />
            <span>{canStamp ? <><b>1 stamp</b> to give</> : <><b>Stamped</b> {gaveTo ? firstName(gaveTo.name) : "today"}</>}</span>
          </span>
        )}
      </div>

      {failed ? <Empty title="The Row is quiet" action={<Btn onClick={load}>Look again</Btn>}>{failed}</Empty>
        : !shops ? <div className="a2-row2__wait"><Loading label="Walking down the Row" /></div>
          : (
            <>
              {warsOn && myHouse && (
                <div className="a2-row2__sides">
                  <Seg value={side} onChange={(v) => { setSide(v as typeof side); strip.current?.scrollTo({ left: 0 }); }}
                       options={[{ id: "all", label: "The whole Row" }, { id: "mine", label: `House ${mine?.houseShort ?? ""}`.trim(), count: shops.filter(mate).length }, { id: "rivals", label: "Rival houses" }]} />
                </div>
              )}
              <Street className="a2-row2__street">
                <div className="a2-row2__strip" ref={strip}>
                  {lots.map((s, i) => {
                    const out = s.shelves.filter((x) => x.qty > 0);
                    return (
                      <div className={cx("a2-lot", s.you && "is-you", s.open ? "is-open" : "is-shut")} key={s.player_id} style={{ ["--i" as any]: Math.min(i, 8) }}>
                        <div className="a2-lot__front">
                          {best?.player_id === s.player_id && <span className="a2-lot__rosette" aria-label={lead ? (lead.n >= 2 ? "Leading window on the Row today" : "The first stamp of the day is on this window") : "Best dressed on the Row"}><img src="/assets/ui/ribbon.png" alt="" /></span>}
                          {warsOn && s.houseKey && (
                            <span className={cx("a2-lot__house", (s.you || mate(s)) && "is-mine", champs.has(s.houseKey) && "is-champ")} style={{ ["--house" as any]: s.houseColor ?? "#8A6A48" }}
                                  aria-label={`House ${s.houseShort ?? s.house ?? ""}${champs.has(s.houseKey) ? ", champions of the Market Wars" : s.you ? ", your house" : mate(s) ? ", your housemate" : ""}`}>
                              <Art src={`/assets/rank/house_${s.houseKey}.webp`} fallback={<i />} />
                              {champs.has(s.houseKey) && <img className="a2-lot__champ" src="/assets/ui/icon_banner_wars.png" alt="" draggable={false} />}
                            </span>
                          )}
                          {stampsOf(s).today > 0 && <span className="a2-lot__stamps" aria-label={`${stampsOf(s).today} stamps today`}><img src="/assets/ui/stamp_lantern.png" alt="" /><b className="a2-num">{stampsOf(s).today}</b></span>}
                          <Shopfront front={s.front} pieces={s.equipped.map((id) => ({ id, grade: s.grades?.[id] ?? 0 }))} name={s.shop_name} still lit={s.open}
                                     goods={out.map((x) => x.good_id)} label={s.you ? "Back to your own shop" : `Step into ${s.shop_name}`}
                                     onClick={() => step(s)} />
                        </div>
                        <button type="button" className="a2-lot__plate" onClick={() => step(s)} tabIndex={-1}>
                          <b>{s.you ? "Your shop" : s.shop_name}</b>
                          <small>
                            <Portrait name={s.name} src={portraitUrl(s.portrait)} size={22} />
                            <span>{s.you ? "Home" : firstName(s.name)}</span>
                            {warsOn && s.houseShort && !s.you && <i className={cx("a2-lot__side", mate(s) && "is-mate")}>{mate(s) ? "housemate" : s.houseShort}</i>}
                            <em><img src="/assets/shopkit/lantern.webp" alt="" />{s.open ? "Open now" : "Shut"}</em>
                          </small>
                        </button>
                        <div className="a2-lot__tags">
                          {out.slice(0, 2).map((x) => (
                            <span key={x.good_id} className={!s.you && (going[x.good_id] ?? 0) > x.price ? "is-bargain" : undefined}><img src={`/assets/goods/${x.good_id}.png`} alt={goodName(x.good_id)} />{fmt(x.price)}</span>
                          ))}
                          {out.length > 2 && <span className="a2-lot__more">+{out.length - 2}</span>}
                          {!out.length && <em>Bare shelves</em>}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {ends.l && <button type="button" className="a2-row2__arrow a2-row2__arrow--l" aria-label="Back along the Row" onClick={() => walk(-1)}><Icon.chevron size={22} /></button>}
                {ends.r && <button type="button" className="a2-row2__arrow a2-row2__arrow--r" aria-label="Further along the Row" onClick={() => walk(1)}><Icon.chevron size={22} /></button>}
              </Street>
              <div className="a2-row2__walk" aria-hidden>
                <span className="a2-row2__rail"><i style={{ left: `${at * 72}%` }} /></span>
                <span className="a2-row2__hint--touch">Swipe along the street</span>
                <span className="a2-row2__hint--mouse">Drag the street, or use the arrows</span>
              </div>

              {best && (
                <button type="button" className={cx("a2-window", best.you && "is-you", lead && "is-stamped")} onClick={() => step(best)}>
                  <span className="a2-window__front"><Shopfront front={best.front} pieces={best.equipped} name={best.shop_name} still lit /></span>
                  <span className="a2-window__words">
                    <small><img src="/assets/ui/ribbon.png" alt="" />{lead ? (lead.n >= 2 ? "Best window on the Row today" : "First stamp of the day") : "Best dressed on the Row"}</small>
                    <b>{best.you ? "Yours" : best.shop_name}</b>
                    <em>
                      {lead ? <>{lead.n} {lead.n === 1 ? "stamp" : "stamps"} from classmates today.{lead.n >= 2 ? " If it holds to the close, the Crier prints it." : " Two makes it the Crier's best window."}</>
                        : <>{best.equipped.length} {best.equipped.length === 1 ? "piece" : "pieces"} out on {(FRONT_NAME[best.front] ?? "the front").toLowerCase()}.{cheers ? " No stamps yet today: yours could be the first." : best.you ? " The whole street looks up." : myPlace ? ` Yours is ${nth(myPlace.pos)} of ${myPlace.of}.` : ""}</>}
                    </em>
                  </span>
                  {lead && <span className="a2-window__count"><img src="/assets/ui/stamp_lantern.png" alt="" /><b className="a2-num">{lead.n}</b></span>}
                  {!best.you && <Icon.chevron />}
                </button>
              )}

              <section className="a2-row2__board" aria-label="Best tags on the Row">
                <div className="a2-row2__boardhead">
                  <h2 className="a2-h">Best tags on the Row</h2>
                  <span className="a2-small">{bargains > 0 ? `${bargains} ${bargains === 1 ? "is" : "are"} cheaper than the stalls right now` : "Tap one to step inside"}</span>
                </div>
                {board.length === 0 ? <p className="a2-small a2-row2__none">Every shelf on the Row is bare right now. Yours could be the only shop in town.</p> : (
                  <div className="a2-row2__list">
                    {board.map((b) => {
                      const mineTag = myTag(b.good);
                      return (
                        <button type="button" key={b.good} className="a2-best" onClick={() => step(b.shop, b.good)}>
                          <GoodIcon good={b.good} size={38} />
                          <span className="a2-grow">
                            <b>{goodName(b.good)}</b>
                            <small>
                              {b.shop.shop_name}
                              {(going[b.good] ?? 0) > b.price && <em className="a2-bargain">{fmt(going[b.good] - b.price)} under the stalls</em>}
                              {mineTag != null && (mineTag > b.price ? <em className="is-under">{fmt(mineTag - b.price)} under yours</em> : <em className="is-over">yours is cheaper</em>)}
                            </small>
                          </span>
                          <Portrait name={b.shop.name} src={portraitUrl(b.shop.portrait)} size={30} />
                          <PriceTag value={b.price} size="sm" tilt={-2} />
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}

      <Sheet open={!!sel} onClose={() => setOpen(null)} title={sel?.shop_name} sub={sel ? `${sel.name}${sel.rank ? `, ${sel.rank}` : ""}` : undefined}
             icon={sel ? <span ref={face as any} className={cx("a2-peek__face", thanks && !thanks.stamp && "is-glad")} key={thanks?.key ?? 0}><Portrait name={sel.name} src={portraitUrl(sel.portrait)} size={52} /></span> : undefined}>
        {sel && (
          <div className="a2-peek">
            <div className="a2-peek__stage">
              <Street className="a2-peek__street">
                <div className="a2-peek__lot"><Shopfront front={sel.front} pieces={sel.equipped.map((id) => ({ id, grade: sel.grades?.[id] ?? 0 }))} name={sel.shop_name} lit={sel.open} goods={sel.shelves.filter((x) => x.qty > 0).map((x) => x.good_id)} /></div>
              </Street>
              {sel.patron && (
                <span className="a2-peek__plaque">
                  <i aria-hidden />
                  <span><b>{sel.patron.first_patron ? "First Patron of the town" : "A patron of the town"}</b>{" "}{sel.patron.best?.fixture ? `${sel.patron.best.fixture}. ` : ""}{sel.patron.total.toLocaleString("en-US")} coppers endowed.</span>
                </span>
              )}
              {warsOn && sel.houseKey && (
                <span className={cx("a2-peek__house", mate(sel) && "is-mate")} style={{ ["--house" as any]: sel.houseColor ?? "#8A6A48" }}>
                  <Art src={`/assets/rank/house_${sel.houseKey}.webp`} fallback={<i />} />
                  <span><b>House {sel.houseShort}</b>{champs.has(sel.houseKey) ? "Champions of the Market Wars" : mate(sel) ? "Your house in the Wars" : "A rival house in the Wars"}</span>
                </span>
              )}
              {best?.player_id === sel.player_id && <span className="a2-peek__best"><img src="/assets/ui/ribbon.png" alt="" />{lead ? (lead.n >= 2 ? "Leading window today" : "First stamp of the day") : "Best dressed on the Row"}</span>}
              {inked && <img className="a2-peek__ink" key={inked.key} src={stampArt(inked.stamp)} alt="" draggable={false} />}
            </div>
            {cheers && (
              <div className="a2-cheer" aria-label="Leave a stamp">
                <div className="a2-cheer__head">
                  <span className="a2-shoplabel">{gave?.to === sel.player_id ? "Your stamp is on this window" : canStamp ? (warsOn && mate(sel) ? "Cheer on your housemate" : "Leave a stamp") : "Today's stamp is given"}</span>
                  <span className="a2-small"><b className="a2-num">{stampsOf(sel).today}</b> today, <b className="a2-num">{stampsOf(sel).week}</b> this week</span>
                </div>
                {canStamp ? (
                  <div className="a2-cheer__stamps">
                    {cheers.stamps.map((st) => (
                      <button type="button" key={st.id} className={cx("a2-cheer__btn", stamping === st.id && "is-down")} disabled={!!stamping} onClick={() => stamp(sel, st.id)}
                              onPointerDown={() => { sfx.play("press"); haptic("press"); }}>
                        <img src={stampArt(st.id)} alt="" draggable={false} />
                        <span>{st.label}</span>
                      </button>
                    ))}
                  </div>
                ) : thanks?.stamp && gave?.to === sel.player_id ? (
                  <div className="a2-peek__thanks a2-peek__thanks--stamp" key={thanks.key} role="status">
                    <img className="a2-peek__thanksart" src={stampArt(thanks.stamp)} alt="" draggable={false} />
                    <p><b>Your stamp is on {firstName(sel.name)}'s window</b>{thanks.line}</p>
                  </div>
                ) : (
                  <p className="a2-cheer__done">
                    <img src={stampArt(gave?.stamp ?? "cheer")} alt="" draggable={false} />
                    <span>
                      {gave?.to === sel.player_id ? <>You stamped it <b>{cheers.stamps.find((x) => x.id === gave.stamp)?.label ?? "today"}</b>. {firstName(sel.name)} will see it on the window.</>
                        : <>Your stamp went to <b>{gaveTo ? gaveTo.shop_name : "another shop"}</b> today.</>} The Guild hands out a fresh one at dawn.
                    </span>
                  </p>
                )}
                {canStamp && <p className="a2-small a2-cheer__note">One a day, for any shop but your own. The window with the most stamps makes the Crier.</p>}
              </div>
            )}
            {sel.equipped.length > 0 ? (
              <div className="a2-peek__kit" aria-label="What is out front">
                <span className="a2-shoplabel">Out front{mine ? `: ${sel.equipped.length} to your ${mine.equipped.length}` : ""}</span>
                <div className="a2-peek__pieces">
                  {sel.equipped.map((id) => {
                    const p = kitNames[id];
                    return (
                      <span key={id} className={cx("a2-peek__piece", p && !p.owned && "is-new")}>
                        <img src={pieceArt(id, p?.asset)} alt="" draggable={false} />
                        <span><b>{p?.name ?? "A keepsake"}</b><small>{p ? perkLine(p.perk, p.perk_text) : "Earned, not bought"}{p && !p.owned && p.price ? `. ${fmt(p.price)} at the kit maker's.` : ""}</small></span>
                      </span>
                    );
                  })}
                </div>
              </div>
            ) : <p className="a2-small a2-peek__plain">A plain front so far. Nothing hung, nothing lit.</p>}
            <span className="a2-shoplabel">On the shelves</span>
            {thanks && !thanks.stamp && (
              <div className="a2-peek__thanks" key={thanks.key} role="status">
                <Portrait name={sel.name} src={portraitUrl(sel.portrait)} size={60} />
                <p><b>{firstName(sel.name)}</b>{thanks.line}</p>
              </div>
            )}
            {sel.shelves.length === 0
              ? <Empty title="Bare shelves">{firstName(sel.name)} has nothing out today. Their loss could be your customers.</Empty>
              : shelvesOf(sel).map((sh) => (
                <BuyRow key={sh.good_id} shop={sel} shelf={sh} focus={open?.good === sh.good_id} going={going[sh.good_id]}
                        onBought={(n, cost, from) => bought(sel, sh.good_id, n, cost, from)} />
              ))}
            {sel.shelves.some((x) => x.qty > 0) && !(thanks && !thanks.stamp) && (
              <p className="a2-small a2-peek__note">You pay the tag, and it goes straight into your pack.</p>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}
