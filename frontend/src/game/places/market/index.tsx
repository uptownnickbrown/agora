/* MARKET SQUARE (BIBLE 5b): the Market Board for every good, and one Bazaar
   Lane per good. Other screens send the player here with
   openLane("bread", "sell"). */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sfx } from "../../../juice";
import { Empty } from "../../../ui";
import { game, parseHash, useGame } from "../../store";
import { PlaceScene } from "../PlaceScene";
import { BoardView } from "./Board";
import { intentFromParams, onIntent, peekIntent, sourceFor, takeIntent, useBoard, useDeals, useLane, usePulse, withParams, writeLaneUrl } from "./data";
import type { LaneExtra } from "./data";
import { LaneView } from "./Lane";
import type { CatalogGood, Side } from "./types";
import { endedSpells, noteSpells, overTagsFor } from "./weather";
import "./market.css";
import "./lane.css";

export { openLane, setMarketSource } from "./data";
export type { MarketSource } from "./data";

export function Market() {
  const wid = useGame((s) => s.wid);
  const offline = useGame((s) => s.offline);
  const goods = useGame((s) => s.state?.goods);
  const licenses = useGame((s) => s.state?.licenses);
  const openOrders = useGame((s) => s.state?.open_orders);
  const conds = useGame((s) => s.state?.world.conditions);
  const shelves = useGame((s) => s.signals?.shop?.shelves);
  const src = useMemo(() => sourceFor(wid, offline), [wid, offline]);
  const [view, setView] = useState<{ good: string | null; side?: Side; curves?: boolean; mine?: boolean } & LaneExtra>(() => withParams(peekIntent(), useGame.getState().params) ?? intentFromParams(useGame.getState().params) ?? { good: null });
  const [catalog, setCatalog] = useState<CatalogGood[] | null>(null);
  const good = view.good;
  const goodRef = useRef(good);
  goodRef.current = good;

  const { board, error: boardError, reload: reloadBoard } = useBoard(src, !good);
  const { lane, error: laneError, reload: reloadLane } = useLane(src, good);

  // live trades: refresh what is on screen, a beat later so bursts coalesce
  const timers = useRef<{ lane?: number; board?: number }>({});
  const onTrade = useCallback((g: string) => {
    if (goodRef.current === g) {
      window.clearTimeout(timers.current.lane);
      timers.current.lane = window.setTimeout(() => reloadLane(), 350);
    }
    if (!goodRef.current) {
      window.clearTimeout(timers.current.board);
      timers.current.board = window.setTimeout(() => reloadBoard(), 1200);
    }
  }, [reloadLane, reloadBoard]);
  const { deals, seed } = useDeals(src, onTrade);
  useEffect(() => () => { window.clearTimeout(timers.current.lane); window.clearTimeout(timers.current.board); }, []);

  usePulse(src, () => { if (goodRef.current) reloadLane(); else reloadBoard(); });

  // Spells of weather, crowds and decrees: remember the ones in force, and
  // notice the morning one of them is gone (weather.ts).
  const ended = useMemo(() => (board ? endedSpells(wid, board.day, conds, board.goods) : []), [wid, board, conds]);
  useEffect(() => { if (board) noteSpells(wid, board.day, conds, board.goods); }, [wid, board, conds]);
  const laneTold = useMemo(() => {
    if (!lane) return lane;
    let out = lane;
    const extra = ended.length ? overTagsFor(lane.good_id, ended) : [];
    if (extra.length) out = { ...out, tags: extra.concat(out.tags) };
    // one price of record: the lane quotes the board's day price when the lane itself does not carry it
    const b = board?.goods.find((g) => g.id === lane.good_id);
    if (b && lane.day_price_yesterday == null && b.day_price_yesterday != null) out = { ...out, day_price: b.day_price ?? null, day_price_yesterday: b.day_price_yesterday };
    return out;
  }, [lane, ended, board]);
  const tagged = useMemo(() => board?.goods.map((g) => ({ id: g.id, name: g.name, tags: g.tags })), [board]);

  useEffect(() => { if (lane) seed(lane.good_id, lane.recent); }, [lane, seed]);
  // seed the board's tape from the three busiest lanes, once
  const seeded = useRef(false);
  useEffect(() => {
    if (!src || !board || seeded.current) return;
    seeded.current = true;
    const busy = board.goods.filter((g) => g.volume_today > 0).sort((a, b) => b.volume_today - a.volume_today).slice(0, 3);
    busy.forEach((g) => { src.lane(g.id).then((l) => seed(l.good_id, l.recent)).catch(() => {}); });
  }, [src, board, seed]);

  useEffect(() => {
    if (!src) return;
    let live = true;
    src.catalog().then((c) => { if (live) setCatalog(c); }).catch(() => {});
    return () => { live = false; };
  }, [src]);

  useEffect(() => {
    const now = takeIntent();
    if (now) setView(withParams(now, useGame.getState().params) ?? now);
    return onIntent(() => { const i = takeIntent(); if (i) setView(i); });
  }, []);
  useEffect(() => { writeLaneUrl(view.good, view.side, { price: view.price, qty: view.qty, from: view.from }); }, [view.good, view.side, view.price, view.qty, view.from]);

  // The address is the truth about which lane is open. Back (the browser's,
  // the phone's) or a pasted link that names another good moves the screen
  // with it. Only a CHANGE in the address counts, so a lane primed by
  // openLane() is not undone before its own address has been written.
  const urlGood = useGame((s) => (s.place === "market" ? s.params?.good ?? null : undefined));
  const urlSide = useGame((s) => s.params?.side);
  const urlWas = useRef(urlGood);
  useEffect(() => {
    if (urlGood === undefined || urlGood === urlWas.current) return;
    urlWas.current = urlGood;
    if ((urlGood ?? null) === (goodRef.current ?? null)) return;
    // a place handing over can blank the params for a beat; believe it only when the address bar agrees
    if (!offline && (parseHash().params.good ?? null) !== (urlGood ?? null)) return;
    if (urlGood) setView({ good: urlGood, side: urlSide === "buy" || urlSide === "sell" ? urlSide : undefined });
    else { sfx.play("page"); setView({ good: null }); reloadBoard(); }
  }, [urlGood, urlSide, reloadBoard, offline]);

  const open = useCallback((g: string, side?: Side, mine?: boolean) => { sfx.play("whoosh"); setView({ good: g, side, mine }); }, []);
  /** the standing-price hint has done its job (the sign is up, or the player chose otherwise) */
  const spent = useCallback(() => setView((v) => (v.price || v.qty || v.from ? { good: v.good, side: v.side, curves: v.curves, mine: v.mine } : v)), []);
  const back = useCallback(() => { sfx.play("page"); setView({ good: null }); reloadBoard(); }, [reloadBoard]);
  const changed = useCallback(() => { reloadBoard(); game().refreshSignals(true); }, [reloadBoard]);

  if (!src) {
    return (
      <PlaceScene place="market" narrow>
        <Empty title="The market needs a real town">Open a world to see the stalls, or visit the Market section of the Lab.</Empty>
      </PlaceScene>
    );
  }
  if (good) {
    const needs = catalog?.find((c) => c.id === good)?.license_required ?? goods?.find((g) => g.id === good)?.license_required;
    const gated = !!needs && !(licenses ?? []).includes(good);
    return (
      <LaneView key={good} src={src} good={good} name={board?.goods.find((g) => g.id === good)?.name}
                lane={laneTold} error={laneError} side0={view.side} curves0={view.curves} mine0={view.mine} stand0={view.price ? { price: view.price, qty: view.qty, from: view.from } : undefined}
                gated={gated} deals={deals} tagged={tagged} onStandSpent={spent}
                onBack={back} reload={reloadLane} onChanged={changed} />
    );
  }
  return <BoardView board={board} error={boardError} catalog={catalog} deals={deals} orders={openOrders ?? []} ended={ended} shelves={shelves} wid={wid} onOpen={open} onRetry={reloadBoard} />;
}
