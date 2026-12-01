/* Your Shop: the dressed shopfront as home, the shelves as planks with a tag
   hanging off each, and the doors to everything a shopkeeper does: stock and
   price, dress the shop, walk the Row, open up for the rush. This file owns
   which room you are in; each room is its own file. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Btn, Coin, cx, Icon, IconBtn, Loading, Portrait, PriceTag } from "../../../ui";
import { ApiError } from "../../../api";
import { portraitUrl, rankOf } from "../../model";
import { game, useGame, useVariant } from "../../store";
import { errorLine, shopApi } from "./api";
import { Dress } from "./Dress";
import { judgeShelf, Preflight } from "./Preflight";
import { recapLine, Reveal } from "./Reveal";
import { Row } from "./Row";
import { Rush } from "./Rush";
import { Plot, Shopfront, Street } from "./Shopfront";
import { Pile, StockSheet } from "./Stock";
import type { Front, Reveal as RevealData, Rival, RushStart, Shelf } from "./types";
import { count, fmt, goodName, perkChips } from "./words";
import "./shop.css";

export type ShopView = "home" | "stock" | "rush" | "reveal" | "dress" | "row";

const LegacyShop = React.lazy(() => import("../legacy").then((m) => ({ default: m.ShopPlace })));

/** "Last night: 14 sold, 5 walked", the whole shop in one line. Each shelf says its own. */
function Overnight({ shelves }: { shelves: Shelf[] }) {
  const rows = shelves.filter((s) => s.yesterday && s.yesterday.sold + s.yesterday.walked > 0);
  if (!rows.length) return null;
  const took = rows.reduce((n, s) => n + s.yesterday!.sold * s.yesterday!.price, 0);
  const sold = rows.reduce((n, s) => n + s.yesterday!.sold, 0), walked = rows.reduce((n, s) => n + s.yesterday!.walked, 0);
  return (
    <section className="a2-night" aria-label="Last night">
      <span className="a2-night__text">
        <b>Last night:</b> {sold} sold{walked > 0 && <>, <em>{walked} walked</em></>}
      </span>
      {took > 0 && <span className="a2-night__took"><Coin size={15} /><b className="a2-num">+{fmt(took)}</b></span>}
    </section>
  );
}

function ShelfRow({ s, mood, fresh, onTap }: { s: Shelf; mood?: "up" | "down" | "flat"; fresh?: boolean; onTap: () => void }) {
  const cheapest = s.rivals[0];
  const bare = s.qty <= 0;
  const y = s.yesterday;
  const dear = !bare && judgeShelf(s).tone === "warn";
  return (
    <button type="button" className={cx("a2-shelf", bare && "is-bare", fresh && "is-fresh", dear && "is-dear")} onClick={onTap}
            aria-label={`${goodName(s.good_id)}: ${s.qty} on the shelf at ${s.price}. Change it.`}>
      <span className="a2-shelf__goods">
        <Pile good={s.good_id} n={s.qty} max={9} size={34} />
        <span className="a2-shelf__count a2-num">{s.qty}</span>
      </span>
      <span className="a2-shelf__tag"><PriceTag value={s.price} tilt={4} /></span>
      <span className="a2-shelf__plank" aria-hidden />
      <span className="a2-shelf__label">
        <b>{goodName(s.good_id)}</b>
        <small>
          {bare ? "Bare. Tap to put more out."
            : dear ? <em className="a2-shelf__under">Well over the going price of {s.going}</em>
            : cheapest && cheapest.price < s.price ? <>{cheapest.name} sells at <em className="a2-shelf__under">{cheapest.price}</em></>
              : s.going > 0 ? <>going for about {s.going}</> : <>sold by the tag</>}
          {mood && mood !== "flat" && <span className={cx("a2-shelf__mood", `is-${mood}`)}>{mood === "up" ? <Icon.up /> : <Icon.down />} tomorrow</span>}
        </small>
        {y && y.sold + y.walked > 0 && (
          <span className="a2-shelf__night">
            <span className="a2-shelf__pips" aria-hidden>
              {Array.from({ length: Math.min(12, y.sold + y.walked) }, (_, i) => <i key={i} className={i < Math.round((y.sold / (y.sold + y.walked)) * Math.min(12, y.sold + y.walked)) ? "is-on" : ""} />)}
            </span>
            Last night: <b>{y.sold}</b> sold{y.walked > 0 && <>, <b className="a2-shelf__walk">{y.walked}</b> walked</>} at <b>{y.price}</b>
          </span>
        )}
      </span>
    </button>
  );
}

export function Shop({ initial, preflight }: { initial?: ShopView; /** open on the look-over before the bell (the Lab) */ preflight?: boolean }) {
  const wid = useGame((s) => s.wid);
  const state = useGame((s) => s.state);
  const variant = useVariant();
  const [front, setFront] = useState<Front | null>(null);
  const [failed, setFailed] = useState<{ line: string; old: boolean } | null>(null);
  const [view, setView] = useState<ShopView>(initial && initial !== "stock" && initial !== "rush" && initial !== "reveal" ? initial : "home");
  const [stock, setStock] = useState<{ open: boolean; focus: string | null }>({ open: initial === "stock", focus: null });
  // A link to another room that arrives while the shop is already open (Shop Row from an errand, Dress from a toast).
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return; }
    if (initial === "home" || initial === "dress" || initial === "row") setView((v) => (v === "rush" || v === "reveal" ? v : initial));
    else if (initial === "stock") setStock({ open: true, focus: null });
  }, [initial]);
  const [pre, setPre] = useState(!!preflight);
  const [start, setStart] = useState<RushStart | null>(null);
  const [reveal, setReveal] = useState<{ data: RevealData; sid: string } | null>(null);
  const [opening, setOpening] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const booted = useRef(false);

  const load = useCallback(async () => {
    try {
      const f = await shopApi().front();
      setFront(f); setFailed(null);
      return f;
    } catch (e) {
      const old = e instanceof ApiError && (e.status === 404 || e.status === 405 || e.status === 501);
      setFailed({ line: errorLine(e, "Your shop door is stuck. Try again."), old });
      return null;
    }
  }, []);

  useEffect(() => { setFront(null); load(); }, [load, wid]);
  // each room starts at its top, whatever the last one was scrolled to
  useEffect(() => { document.querySelector(".a2-main .a2-view")?.scrollTo({ top: 0 }); }, [view]);

  const openShop = useCallback(async () => {
    if (opening) return;
    setOpening(true);
    try {
      const s = await shopApi().rushStart();
      setPre(false);
      setStart(s);
      setView("rush");
    } catch (e) {
      sfx.play("deny"); haptic("error");
      game().notify({ message: errorLine(e, "The shop would not open. Try again."), tone: "error", sound: false });
      load();
    } finally { setOpening(false); }
  }, [opening, load]);

  const showTill = useCallback(async (sid: string) => {
    try {
      const r = await shopApi().rushGet(sid);
      if ("reveal" in r) { setReveal({ data: r.reveal, sid }); setView("reveal"); }
      else { setStart(r.open); setView("rush"); }
    } catch (e) { game().notify({ message: errorLine(e, "The till book is shut. Try again."), tone: "error" }); }
  }, []);

  // the Lab can land straight in a room
  useEffect(() => {
    if (!front || booted.current) return;
    booted.current = true;
    if (initial === "rush") openShop();
    if (initial === "reveal") {
      const api = shopApi() as any;
      if (typeof api.cannedReveal === "function") api.cannedReveal().then((data: RevealData) => { setReveal({ data, sid: "mock" }); setView("reveal"); load(); });
    }
  }, [front, initial, openShop, load]);

  if (failed?.old) return <React.Suspense fallback={null}><LegacyShop /></React.Suspense>;

  if (!front) {
    return (
      <div className="a2-shop a2-shop--wait">
        {failed ? (
          <div className="a2-shop__failed">
            <img src="/assets/pip/pip_idle.png" alt="" width={96} />
            <b>{failed.line}</b>
            <Btn variant="gold" onClick={() => { setFailed(null); load(); }}>Try the door again</Btn>
          </div>
        ) : <Loading label="Unlocking your shop" />}
      </div>
    );
  }

  const equipped = front.equipped.map((id) => ({ id }));
  const goodsOut = front.shelves.filter((s) => s.qty > 0).map((s) => s.good_id);

  if (view === "rush" && start) {
    const rivals: Record<string, Rival[]> = {}, going: Record<string, number> = {};
    for (const s of front.shelves) { rivals[s.good_id] = s.rivals; going[s.good_id] = s.going; }
    return (
      <Rush key={start.session_id} start={start} equipped={equipped} rivals={rivals} going={going}
            onDone={(data, sid) => { setReveal({ data, sid }); setView("reveal"); setStart(null); load(); void game().refresh(); void game().refreshSignals(true); }}
            onLeave={() => { setView("home"); setStart(null); load(); }} />
    );
  }
  if (view === "reveal" && reveal) {
    return <Reveal data={reveal.data} sessionId={reveal.sid} onHome={() => { setView("home"); load(); }} onDress={() => { setView("dress"); load(); }} />;
  }
  if (view === "dress") {
    return <Dress front={front} onBack={() => setView("home")} onChanged={() => { load(); }} />;
  }
  if (view === "row") {
    return <Row onBack={() => { setView("home"); load(); }} onHome={() => setView("home")} />;
  }

  const rush = front.rush;
  const rank = rankOf(state);
  const rankName = front.owner.rank ?? (rank.known ? rank.name : null);
  const stocked = front.shelves.filter((s) => s.qty > 0);
  const packCount = front.stockable.reduce((n, s) => n + s.held, 0);
  const bare = stocked.length === 0;
  const mood = (g: string) => front.forecast.find((f) => f.good_id === g)?.mood;
  const chips = perkChips(front.perks);
  const openStock = (focus: string | null = null) => { sfx.play("open"); setStock({ open: true, focus }); };
  const goDress = (e?: React.MouseEvent) => {
    sfx.play("open"); haptic("tap");
    if (e) fx.burst({ at: e, kind: "spark", n: 8, dist: 46 });
    setView("dress");
  };
  const walkIns = Math.min(18, 10 + front.perks.walk_ins);
  const dark = variant === "night";
  const canOpen = !rush.open_session_id && rush.available && !bare;
  const soldSoFar = front.shelves.reduce((n, s) => n + (s.sold_total ?? 0), 0);
  const spotsFree = Math.max(0, front.slots.open - front.slots.used);

  return (
    <div className="a2-shop">
      <div className="a2-shop__stage">
        <Street tall night={dark}>
          <Plot owner={front.owner.portrait} ownerName={front.owner.name}>
            <Shopfront front={front.front} pieces={equipped} name={front.owner.shop_name} goods={goodsOut} lit={dark || canOpen}
                       label="Dress your shop" onClick={goDress} />
          </Plot>
        </Street>
        <div className="a2-shop__bar">
          <IconBtn label="Back to town" icon={<Icon.back />} onClick={() => game().go("town")} />
          <span className="a2-spacer" />
          <button type="button" className="a2-shop__rowbtn" onClick={() => { sfx.play("whoosh"); setView("row"); }}>
            Shop Row <Icon.chevron />
          </button>
        </div>
        <button type="button" className={cx("a2-shop__dresschip", spotsFree > 0 && "is-free")} onClick={() => goDress()}>
          <span className="a2-shop__hooks" aria-hidden>
            {Array.from({ length: Math.min(10, front.slots.open) }, (_, i) => <i key={i} className={i < front.slots.used ? "is-on" : ""} />)}
          </span>
          <span>{spotsFree > 0 ? `${spotsFree} ${spotsFree === 1 ? "spot" : "spots"} to dress` : "Dress the shop"}</span>
        </button>
      </div>

      <div className="a2-shop__deck a2-parchment">
        <div className="a2-shop__scroll">
          <header className="a2-shop__plate">
            <Portrait name={front.owner.name} src={portraitUrl(front.owner.portrait)} size={46} ring={rank.known ? rank.progress : undefined} />
            <span className="a2-grow">
              <h1 className="a2-h">{front.owner.shop_name}</h1>
              <small>{rankName ? `${rankName}. ` : ""}{front.slots.used} of {front.slots.open} spots dressed.</small>
            </span>
            <span className="a2-shop__sold" title="Sold from these shelves so far">
              <b className="a2-num">{fmt(soldSoFar)}</b><small>sold so far</small>
            </span>
          </header>

          {rush.last && (
            <button type="button" className={cx("a2-till", rush.last.answered === false && "is-ask")} onClick={() => rush.last?.session_id && showTill(rush.last.session_id)}
                    disabled={!rush.last.session_id}>
              <img src={rush.last.answered === false ? "/assets/pip/pip_talking.png" : "/assets/ui/bell.png"} alt="" />
              <span className="a2-grow">
                <b>{rush.last.answered === false ? "Pip has a question about your rush" : "Today's rush"}</b>
                <small>{recapLine({ revenue: rush.last.revenue, units: rush.last.units, walked: rush.last.walked ?? 0, stars: rush.last.stars })}</small>
              </span>
              {rush.last.session_id && <Icon.chevron />}
            </button>
          )}

          <Overnight shelves={front.shelves} />

          <section className="a2-shelves" aria-label="Your shelves">
            <div className="a2-shelves__head">
              <span className="a2-shoplabel">Your shelves</span>
              <span className="a2-small">{bare ? "Nothing out yet" : `${stocked.reduce((n, s) => n + s.qty, 0)} out, ${packCount} more in your pack`}</span>
            </div>
            {front.shelves.map((s) => <ShelfRow key={s.good_id} s={s} mood={mood(s.good_id)} fresh={fresh === s.good_id} onTap={() => openStock(s.good_id)} />)}
            {(front.shelves.length < 4 || bare) && (
              <button type="button" className="a2-shelf a2-shelf--empty" onClick={() => openStock(null)}>
                <span className="a2-shelf__plank" aria-hidden />
                <span className="a2-shelf__hint">
                  <Icon.plus />
                  {packCount > 0
                    ? <>Put {front.shelves.length ? "something else" : "something"} out. You are carrying {[...front.stockable].sort((a, b) => b.held - a.held).slice(0, 3).map((p) => count(p.good_id, p.held)).join(", ")}.</>
                    : front.shelves.length ? <>An empty shelf. Make or buy more to fill it.</> : <>Your shelves are bare, and so is your pack. Make something at the Workshop first.</>}
                </span>
              </button>
            )}
          </section>

          <button type="button" className="a2-shop__perks" aria-label="What your shop does for you. Dress the shop." onClick={() => goDress()}>
            {chips.map((c) => (
              <span key={c.key} className="a2-perk a2-perk--sm"><b className="a2-num">{c.value}</b><small>{c.label}</small></span>
            ))}
          </button>
        </div>

        <div className="a2-shop__doors">
          {rush.open_session_id ? <p className="a2-shop__ctanote">Your doors are still open. The clock is running.</p>
            : canOpen ? <p className="a2-shop__ctanote"><b>{walkIns} customers</b> on their way. <b>{60 + front.perks.duration} seconds</b> on the clock{rush.limit > 1 ? `, ${rush.limit - rush.used_today} of ${rush.limit} rushes left today` : ""}.</p>
              : bare && rush.used_today < rush.limit ? <p className="a2-shop__ctanote">{packCount > 0 ? "Put something out, hang a tag on it, then ring the bell." : "Bare shelves cannot open. Gather or craft at the Workshop, or buy at the Market."}</p>
                : null}
          <div className="a2-shopdock">
            <button type="button" className="a2-shopdoor" onClick={() => openStock(null)}>
              <img src="/assets/shopkit/basket.webp" alt="" /><span>Stock</span>
            </button>
            {rush.open_session_id ? (
              <Btn variant="gold" size="lg" block shine busy={opening} onClick={openShop} sound={false}
                   icon={<img className="a2-shop__bell" src="/assets/ui/bell.png" alt="" />}>Back to the counter</Btn>
            ) : canOpen ? (
              <Btn variant="gold" size="lg" block shine sound={false}
                   onClick={(e) => { sfx.play("press"); haptic("press"); fx.burst({ at: e, kind: "spark", n: 10, dist: 60 }); setPre(true); }}
                   icon={<img className="a2-shop__bell" src="/assets/ui/bell.png" alt="" />}>Open the shop</Btn>
            ) : bare && rush.used_today < rush.limit ? (
              <Btn variant="gold" size="lg" block shine={packCount > 0} onClick={() => (packCount > 0 ? openStock(null) : game().go("workshop"))}>
                {packCount > 0 ? "Stock the shelves" : "Go and make something"}
              </Btn>
            ) : (
              <div className="a2-shop__shut">
                <b>Shut for today</b>
                <span>{rush.reason || "The Row opens again at dawn."} The shelves sell on overnight.</span>
              </div>
            )}
            <button type="button" className="a2-shopdoor" onClick={() => goDress()}>
              <img src="/assets/shopkit/sign_gilt.webp" alt="" /><span>Dress</span>
            </button>
          </div>
        </div>
      </div>

      <StockSheet open={stock.open} focus={stock.focus} front={front} onClose={() => setStock((s) => ({ ...s, open: false }))}
                  onSaved={(g) => { load().then((f) => { if (f) { setFresh(g); setTimeout(() => setFresh((x) => (x === g ? null : x)), 900); } }); void game().refresh(); void game().refreshSignals(true); }} />
      <Preflight open={pre} front={front} busy={opening} onClose={() => setPre(false)} onGo={openShop} onFixed={load} />
    </div>
  );
}
