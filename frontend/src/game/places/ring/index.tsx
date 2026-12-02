/* The Auction Ring.

   Ring a brass bell (three a day) and a cart comes onto the clock: a
   caravanner whose price drops until somebody grabs, or a caller whose offer
   climbs until somebody says yes. Classmates' and townsfolk's standing prices
   in the Market lane snipe units as the clock passes them. Then the reveal:
   who took what, how far the host would have gone, and stars for nerve.

   Around the bell: your recent carts, what classmates did at theirs, the way
   to leave a price in the Market, and the Crown's sealed-bid licences (week 5
   on). On a server with no carts yet the place is the old bell and practice
   lot (Legacy.tsx). */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Loading, Paper, cx } from "../../../ui";
import { game, useGame } from "../../store";
import { PlaceScene } from "../PlaceScene";
import "../guild/guild.css";
import { CartStage } from "./Cart";
import { getRing } from "./data";
import { AUCTION_DAYS, HowSealedBidsWork, LegacyRing } from "./Legacy";
import { Licences, LICENCE_WEEK } from "./Licences";
import { Lobby } from "./Lobby";
import { PracticeLot } from "./Practice";
import { AroundRing, LeavePrice, RecentCarts } from "./Recent";
import type { Cart, CartKind, PrizeRun, RingFront } from "./types";
import { PrizeStage } from "./Prize";
import "./prize.css";
import "./ring.css";
import "./cart.css";
import { useWarsPulse } from "../guild/WarsPulse";

type Load = { state: "loading" } | { state: "none" } | { state: "ready"; front: RingFront };

/* The cart this device last had on the clock. If the player steps away and it finishes without them,
   its reveal is waiting on the stage when they come back (once). */
const liveKey = (wid: string | null) => `a2_rg_live_${wid ?? "w"}`;
const watching = {
  get: (wid: string | null) => { try { return sessionStorage.getItem(liveKey(wid)); } catch { return null; } },
  set: (wid: string | null, id: string | null) => { try { if (id) sessionStorage.setItem(liveKey(wid), id); else sessionStorage.removeItem(liveKey(wid)); } catch { /* private window */ } },
};

export function Ring() {
  useWarsPulse();
  const week = useGame((s) => s.state?.world.week ?? 1);
  const day = useGame((s) => s.state?.world.day ?? 0);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [cart, setCart] = useState<Cart | null>(null);
  const [prizeRun, setPrizeRun] = useState<PrizeRun | null>(null);
  const [pick, setPick] = useState<{ kind: CartKind; good: string | null }>({ kind: "buy", good: null });
  const stage = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const live = useRef(true);
  const onStage = useRef<Cart | null>(null);
  onStage.current = cart;
  const onPrize = useRef<PrizeRun | null>(null);
  onPrize.current = prizeRun;

  const reload = useCallback(async () => {
    const n = ++seq.current;
    try {
      const front = await getRing();
      if (!live.current || n !== seq.current) return;
      setLoad(front ? { state: "ready", front } : { state: "none" });
      // the prize cart, if it is still on the clock, comes straight back too
      if (front?.prize?.mine && front.prize.mine.status === "open" && !onPrize.current) setPrizeRun(front.prize.mine);
      // a cart that was on the clock when the page was left (or reloaded) comes straight back
      const wid = game().wid;
      if (front?.cart && !onStage.current) { watching.set(wid, front.cart.id); setCart(front.cart); }
      else if (front && !front.cart && !onStage.current) {
        const missed = watching.get(wid);
        const done = missed ? front.recent.find((c) => c.id === missed) : null;
        if (missed) watching.set(wid, null);
        if (done) setCart(done);
      }
    } catch {
      if (live.current && n === seq.current) setLoad((l) => (l.state === "loading" ? { state: "none" } : l));
    }
  }, []);

  useEffect(() => { live.current = true; reload(); return () => { live.current = false; }; }, [reload, day]);

  const leavePrice = useCallback((good: string, kind: CartKind) => {
    game().go("market", { params: { good, side: kind === "buy" ? "buy" : "sell" } });
  }, []);

  const begin = useCallback((c: Cart) => {
    setCart(c);
    watching.set(game().wid, c.id);
    reload();          // the bell is spent: the count beside the reveal should already know
    // keep the whole dial and the button on screen for the fifteen seconds that matter
    requestAnimationFrame(() => {
      const el = stage.current, view = el?.closest(".a2-view") as HTMLElement | null;
      if (el && view) view.scrollTo({ top: 0 });
    });
  }, [reload]);

  const front = load.state === "ready" ? load.front : null;
  const live_ = !!cart || !!prizeRun;
  const open = week >= LICENCE_WEEK;
  const next = AUCTION_DAYS.find((d) => d > day) ?? null;
  const days = next == null ? null : next - day;
  const sub = load.state === "none" ? (open ? "Sealed bids for the Crown's licences." : days != null ? `The bell rings ${days === 1 ? "tomorrow" : `in ${days} days`}.` : undefined)
    : "Call a cart. Watch the clock. Keep your nerve.";
  const picked = front && pick.good ? front.offers[pick.kind].find((o) => o.good === pick.good) ?? null : null;

  return (
    <PlaceScene place="ring" className={cx("a2-rg-place", live_ && "is-live")} sub={sub}>
      {load.state === "loading" && <Loading label="Polishing the bell" />}
      {load.state === "none" && <LegacyRing />}
      {front && (
        <div className={cx("a2-rg-floor", live_ && "is-live")}>
          <div className="a2-rg-floor__stage" ref={stage}>
            {prizeRun ? (
              <PrizeStage key={prizeRun.id} initial={prizeRun} onDone={() => { setPrizeRun(null); reload(); }} />
            ) : cart ? (
              <CartStage key={cart.id} initial={cart} bellsLeft={front.bells.left}
                         onOver={() => { watching.set(game().wid, null); reload(); }}
                         onNext={() => { setCart(null); reload(); }}
                         onLeavePrice={leavePrice}
                         onLost={() => { setCart(null); reload(); }} />
            ) : (
              <>
                <Lobby front={front} onCart={begin} onReload={reload} onPick={(kind, good) => setPick({ kind, good })} onLeavePrice={leavePrice}
                       onPrize={(run) => { setPrizeRun(run); requestAnimationFrame(() => (stage.current?.closest(".a2-view") as HTMLElement | null)?.scrollTo({ top: 0 })); }} />
                {(front.bells.left === 0 || !front.open) && <PracticeLot />}
              </>
            )}
          </div>
          <div className="a2-rg-floor__side">
            {/* While a cart runs, the cart's own help comes first; the licence bids wait below it. */}
            {open && !live_ && <Licences />}
            {live_ && <LeavePrice kind={cart?.kind ?? pick.kind} good={cart?.good ?? pick.good} goodName={cart?.goodName ?? picked?.name ?? pick.good} onGo={leavePrice} />}
            <RecentCarts carts={front.recent} day={front.day} />
            <AroundRing rows={front.around} />
            {!live_ && <LeavePrice kind={pick.kind} good={pick.good} goodName={picked?.name ?? pick.good} onGo={leavePrice} />}
            {open && live_ && <Licences />}
            {!open && (
              <>
                {days != null && (
                  <Paper tone="solid" className="a2-rg-soon">
                    <img src="/assets/ui/icon_license.png" alt="" width={44} height={44} />
                    <div className="a2-grow"><b className="a2-display">The Crown's first licence goes under the bell</b><small>{days === 1 ? "tomorrow" : `in ${days} days, on day ${next}`}</small></div>
                    <div className="a2-rg-count" role="img" aria-label={`${days} days to go`}><b>{days}</b><small>{days === 1 ? "day" : "days"}</small></div>
                  </Paper>
                )}
                <HowSealedBidsWork />
              </>
            )}
          </div>
        </div>
      )}
    </PlaceScene>
  );
}
