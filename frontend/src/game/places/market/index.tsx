/* MARKET SQUARE (BIBLE 5b): the Market Board for every good, and one Bazaar
   Lane per good. Other screens send the player here with
   openLane("bread", "sell"). */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sfx } from "../../../juice";
import { Empty } from "../../../ui";
import { game, useGame } from "../../store";
import { PlaceScene } from "../PlaceScene";
import { BoardView } from "./Board";
import { onIntent, peekIntent, sourceFor, takeIntent, useBoard, useDeals, useLane, usePulse, writeLaneUrl } from "./data";
import { LaneView } from "./Lane";
import type { CatalogGood, Side } from "./types";
import "./market.css";

export { openLane, setMarketSource } from "./data";
export type { MarketSource } from "./data";

export function Market() {
  const wid = useGame((s) => s.wid);
  const offline = useGame((s) => s.offline);
  const src = useMemo(() => sourceFor(wid, offline), [wid, offline]);
  const [view, setView] = useState<{ good: string | null; side?: Side; curves?: boolean }>(() => peekIntent() ?? { good: null });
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
    if (now) setView(now);
    return onIntent(() => { const i = takeIntent(); if (i) setView(i); });
  }, []);
  useEffect(() => { writeLaneUrl(view.good, view.side); }, [view.good, view.side]);

  const open = useCallback((g: string) => { sfx.play("whoosh"); setView({ good: g }); }, []);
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
    return (
      <LaneView key={good} src={src} good={good} name={board?.goods.find((g) => g.id === good)?.name}
                lane={lane} error={laneError} side0={view.side} curves0={view.curves} deals={deals}
                onBack={back} reload={reloadLane} onChanged={changed} />
    );
  }
  return <BoardView board={board} error={boardError} catalog={catalog} deals={deals} onOpen={open} onRetry={reloadBoard} />;
}
