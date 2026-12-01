/* Shop Row: every classmate's dressed shopfront along one street. Scroll it
   sideways, step into a shop to see its shelves and tags, and buy from them
   at the price on the tag. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Btn, Coin, cx, Empty, Icon, IconBtn, Loading, Portrait, PriceTag, Sheet } from "../../../ui";
import { portraitUrl } from "../../model";
import { game, useGame } from "../../store";
import { errorLine, shopApi } from "./api";
import { Shopfront, Street } from "./Shopfront";
import { Pile } from "./Stock";
import { useHold } from "./TagRuler";
import type { RowShop } from "./types";
import { count, firstName, fmt, goodName, unit } from "./words";

function BuyRow({ shop, shelf, onBought }: { shop: RowShop; shelf: RowShop["shelves"][number]; onBought: () => void }) {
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
      sfx.play("coins"); haptic("success");
      fx.fly({ src: `/assets/goods/${shelf.good_id}.png`, from: ref.current, to: "purse", n: Math.min(n, 5), size: 34 });
      fx.floatText({ at: ref.current, text: `+${count(shelf.good_id, n)}`, tone: "note" });
      fx.floatText({ at: "purse", text: `-${fmt(cost)}`, tone: "loss", dy: 34 });
      game().notify({ message: `Bought ${count(shelf.good_id, n)} from ${firstName(shop.name)} for ${fmt(cost)}`, tone: "good", sound: false });
      setN(1);
      onBought();
    } catch (e) {
      sfx.play("deny");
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
    <div className="a2-peek__row" ref={ref}>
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
          <Btn variant="gold" block busy={busy} disabled={cost > coins} onClick={buy} sound={false} icon={<Coin size={18} />}>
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
  const [open, setOpen] = useState<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try { setShops(await shopApi().shops()); setFailed(""); }
    catch (e) { setFailed(errorLine(e, "The Row is fogged in. Try again in a moment.")); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // a mouse wheel walks the street sideways
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { el.scrollLeft += e.deltaY; e.preventDefault(); } };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [shops]);

  const sel = shops?.find((s) => s.player_id === open) ?? null;
  const others = shops?.filter((s) => !s.you) ?? [];
  const openCount = others.filter((s) => s.open).length;

  return (
    <div className="a2-row2">
      <div className="a2-row2__head">
        <IconBtn label="Back to your shop" icon={<Icon.back />} onClick={onBack} />
        <div className="a2-grow">
          <h1 className="a2-h">Shop Row</h1>
          <p className="a2-small">{shops ? (others.length ? `${openCount} of ${others.length} classmates have goods out today` : "Nobody else has opened a shop yet") : "Walking down the street"}</p>
        </div>
      </div>

      {failed ? <Empty title="The Row is quiet" action={<Btn onClick={load}>Look again</Btn>}>{failed}</Empty>
        : !shops ? <div className="a2-row2__wait"><Loading label="Walking down the Row" /></div>
          : (
            <Street className="a2-row2__street" tall>
              <div className="a2-row2__strip" ref={strip}>
                {shops.map((s, i) => (
                  <div className={cx("a2-lot", s.you && "is-you", !s.open && "is-shut")} key={s.player_id} style={{ ["--i" as any]: i }}>
                    <Shopfront front={s.front} pieces={s.equipped} name={s.shop_name} still
                               goods={s.shelves.filter((x) => x.qty > 0).map((x) => x.good_id)}
                               label={`Step into ${s.shop_name}`}
                               onClick={() => { sfx.play("open"); haptic("tap"); if (s.you) onHome(); else setOpen(s.player_id); }} />
                    <div className="a2-lot__plate">
                      <Portrait name={s.name} src={portraitUrl(s.portrait)} size={34} />
                      <span>
                        <b>{s.you ? "You" : firstName(s.name)}</b>
                        <small>{s.you ? "Your own door" : [s.rank, s.open ? "open" : "shut today"].filter(Boolean).join(", ")}</small>
                      </span>
                    </div>
                    <div className="a2-lot__tags">
                      {s.shelves.filter((x) => x.qty > 0).slice(0, 3).map((x) => (
                        <span key={x.good_id}><img src={`/assets/goods/${x.good_id}.png`} alt={goodName(x.good_id)} />{x.price}</span>
                      ))}
                      {!s.shelves.some((x) => x.qty > 0) && <em>Bare shelves</em>}
                    </div>
                  </div>
                ))}
              </div>
            </Street>
          )}
      {shops && <p className="a2-row2__hint a2-small">Swipe along the street. Tap a door to step inside.</p>}

      <Sheet open={!!sel} onClose={() => setOpen(null)} title={sel?.shop_name} sub={sel ? `${sel.name}${sel.rank ? `, ${sel.rank}` : ""}` : undefined}
             icon={sel ? <Portrait name={sel.name} src={portraitUrl(sel.portrait)} size={46} /> : undefined}>
        {sel && (
          <div className="a2-peek">
            {sel.shelves.length === 0
              ? <Empty title="Bare shelves">{firstName(sel.name)} has nothing out today. Their loss could be your customers.</Empty>
              : sel.shelves.map((sh) => <BuyRow key={sh.good_id} shop={sel} shelf={sh} onBought={() => { load(); void game().refresh(); }} />)}
            {sel.shelves.some((x) => x.qty > 0) && (
              <p className="a2-small a2-peek__note">You pay the tag. A {unit(sel.shelves.find((x) => x.qty > 0)!.good_id)} bought here goes straight into your pack.</p>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}
