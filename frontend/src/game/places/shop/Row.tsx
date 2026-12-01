/* Shop Row: the class's shopfronts along one street, two or three to a
   screen, a lamp lit over every open door. Under the street, the best tag on
   the Row for each good. Step into a shop and buying is one more tap; the
   shopkeeper thanks you by name. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Btn, Coin, cx, Empty, GoodIcon, Icon, IconBtn, Loading, Portrait, PriceTag, Sheet } from "../../../ui";
import { portraitUrl } from "../../model";
import { game, useGame } from "../../store";
import { errorLine, shopApi } from "./api";
import { Shopfront, Street } from "./Shopfront";
import { Pile } from "./Stock";
import { useHold } from "./TagRuler";
import type { RowShop } from "./types";
import { count, firstName, fmt, goodName, unit } from "./words";

const THANKS = [
  (me: string, g: string) => `Thank you kindly${me}! Enjoy the ${g}.`,
  (me: string, g: string) => `Pleasure doing business${me}. Best ${g} on the Row, that.`,
  (me: string) => `You have a good eye${me}. Come back any time!`,
  (me: string, g: string) => `Sold${me}! Mind how you carry the ${g}.`,
];

function BuyRow({ shop, shelf, focus, onBought }: { shop: RowShop; shelf: RowShop["shelves"][number]; focus?: boolean; onBought: (n: number, cost: number, from: Element | null) => void }) {
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  const [n, setN] = useState(1);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const max = Math.max(1, Math.min(shelf.qty, Math.floor(coins / Math.max(1, shelf.price)) || 1));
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
        <div className="a2-grow"><b>{goodName(shelf.good_id)}</b><small>{shelf.qty} on the shelf</small></div>
        <PriceTag value={shelf.price} size="sm" tilt={-2} />
      </div>
      {!shop.you && (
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
  const [thanks, setThanks] = useState<{ key: number; line: string } | null>(null);
  const [at, setAt] = useState(0);
  const strip = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const me = useGame((s) => s.state?.player.merchant ?? "");

  const load = useCallback(async () => {
    try { setShops(await shopApi().shops()); setFailed(""); }
    catch (e) { setFailed(errorLine(e, "The Row is fogged in. Try again in a moment.")); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // a mouse wheel walks the street sideways; the dots follow the scroll
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { el.scrollLeft += e.deltaY; e.preventDefault(); } };
    const onScroll = () => { const span = el.scrollWidth - el.clientWidth; setAt(span > 0 ? el.scrollLeft / span : 0); };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => { el.removeEventListener("wheel", onWheel); el.removeEventListener("scroll", onScroll); };
  }, [shops]);

  const sel = shops?.find((s) => s.player_id === open?.id) ?? null;
  const others = shops?.filter((s) => !s.you) ?? [];
  const mine = shops?.find((s) => s.you) ?? null;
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

  const step = (s: RowShop, good?: string) => {
    sfx.play("open"); haptic("tap");
    if (s.you) onHome(); else { setThanks(null); setOpen({ id: s.player_id, good }); }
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
      </div>

      {failed ? <Empty title="The Row is quiet" action={<Btn onClick={load}>Look again</Btn>}>{failed}</Empty>
        : !shops ? <div className="a2-row2__wait"><Loading label="Walking down the Row" /></div>
          : (
            <>
              <Street className="a2-row2__street">
                <div className="a2-row2__strip" ref={strip}>
                  {shops.map((s, i) => {
                    const out = s.shelves.filter((x) => x.qty > 0);
                    return (
                      <div className={cx("a2-lot", s.you && "is-you", s.open ? "is-open" : "is-shut")} key={s.player_id} style={{ ["--i" as any]: Math.min(i, 8) }}>
                        <div className="a2-lot__front">
                          <Shopfront front={s.front} pieces={s.equipped} name={s.shop_name} still lit={s.open}
                                     goods={out.map((x) => x.good_id)} label={s.you ? "Back to your own shop" : `Step into ${s.shop_name}`}
                                     onClick={() => step(s)} />
                        </div>
                        <button type="button" className="a2-lot__plate" onClick={() => step(s)} tabIndex={-1}>
                          <b>{s.you ? "Your shop" : s.shop_name}</b>
                          <small>
                            <Portrait name={s.name} src={portraitUrl(s.portrait)} size={22} />
                            <span>{s.you ? "Home" : firstName(s.name)}</span>
                            <em><img src="/assets/shopkit/lantern.webp" alt="" />{s.open ? "Open now" : "Shut"}</em>
                          </small>
                        </button>
                        <div className="a2-lot__tags">
                          {out.slice(0, 2).map((x) => (
                            <span key={x.good_id}><img src={`/assets/goods/${x.good_id}.png`} alt={goodName(x.good_id)} />{fmt(x.price)}</span>
                          ))}
                          {out.length > 2 && <span className="a2-lot__more">+{out.length - 2}</span>}
                          {!out.length && <em>Bare shelves</em>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Street>
              <div className="a2-row2__walk" aria-hidden>
                <span className="a2-row2__rail"><i style={{ left: `${at * 72}%` }} /></span>
                <span>Swipe along the street</span>
              </div>

              <section className="a2-row2__board" aria-label="Best tags on the Row">
                <div className="a2-row2__boardhead">
                  <h2 className="a2-h">Best tags on the Row</h2>
                  <span className="a2-small">Tap one to step inside</span>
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
             icon={sel ? <span ref={face as any} className={cx("a2-peek__face", thanks && "is-glad")} key={thanks?.key ?? 0}><Portrait name={sel.name} src={portraitUrl(sel.portrait)} size={52} /></span> : undefined}>
        {sel && (
          <div className="a2-peek">
            {thanks && (
              <div className="a2-peek__thanks" key={thanks.key} role="status">
                <Portrait name={sel.name} src={portraitUrl(sel.portrait)} size={60} />
                <p><b>{firstName(sel.name)}</b>{thanks.line}</p>
              </div>
            )}
            {sel.shelves.length === 0
              ? <Empty title="Bare shelves">{firstName(sel.name)} has nothing out today. Their loss could be your customers.</Empty>
              : shelvesOf(sel).map((sh) => (
                <BuyRow key={sh.good_id} shop={sel} shelf={sh} focus={open?.good === sh.good_id}
                        onBought={(n, cost, from) => bought(sel, sh.good_id, n, cost, from)} />
              ))}
            {sel.shelves.some((x) => x.qty > 0) && !thanks && (
              <p className="a2-small a2-peek__note">You pay the tag, and it goes straight into your pack.</p>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}
