/* The Guild Hall: a painted room with four doors. The Hall itself (your
   medallion, the notice board with today's errands and the chest, and where
   you stand), the Standings, the Houses, and the Guild's books (loans and
   charters). Guildmaster Orla keeps the hall and says what is waiting. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Badge, cx, Empty, Btn } from "../../../ui";
import { haptic, sfx } from "../../../juice";
import { errandsOf, rankOf } from "../../model";
import { useGame } from "../../store";
import { PlaceScene } from "../PlaceScene";
import { BooksRoom } from "./Books";
import { getBoards, getErrands, getRanks } from "./data";
import { Hall } from "./Hall";
import { useLoad } from "./hooks";
import { Houses } from "./Houses";
import { Standings } from "./Standings";
import { orlaLine, orlaQuip } from "./words";
import "./guild.css";

export type RoomId = "hall" | "standings" | "houses" | "books";
const DOORS: { id: RoomId; label: string; icon: string }[] = [
  { id: "hall", label: "The Hall", icon: "" },
  { id: "standings", label: "Standings", icon: "/assets/ui/icon_trophy.png" },
  { id: "houses", label: "Houses", icon: "/assets/ui/icon_banner.png" },
  { id: "books", label: "The books", icon: "/assets/ui/icon_book.png" },
];
/** Older links (the Today tray, toasts, the tour) still name the six old rooms. */
const ALIAS: Record<string, RoomId> = { standing: "hall", errands: "hall", ladder: "hall", charters: "books", licences: "books" };
const roomOf = (v: unknown): RoomId | null =>
  typeof v !== "string" ? null : DOORS.some((r) => r.id === v) ? (v as RoomId) : ALIAS[v] ?? null;

export function Guild({ initial }: { initial?: string }) {
  const state = useGame((s) => s.state)!;
  const signals = useGame((s) => s.signals);
  const crierSeen = useGame((s) => s.crierSeenDay);
  const param = useGame((s) => s.params.room);
  const setParams = useGame((s) => s.setParams);
  const go = useGame((s) => s.go);
  const [room, setRoom] = useState<RoomId>(() => roomOf(param) ?? roomOf(initial) ?? "hall");
  const [focus, setFocus] = useState<string | null>(() => (typeof param === "string" ? param : initial ?? null));
  useEffect(() => { const r = roomOf(param); if (r) { setRoom(r); setFocus(param as string); } }, [param]);

  const boards = useLoad(getBoards, []);
  const ranks = useLoad(getRanks, [state.player.coins === undefined]);
  const errands = useLoad(getErrands, []);
  const view = errandsOf(state, signals, crierSeen);
  const rank = rankOf(state);
  const rankId = ranks.data?.rank.id ?? rank.id;

  const pick = (id: RoomId, sub?: string) => {
    setRoom(id); setFocus(sub ?? null);
    setParams(id === "hall" && !sub ? {} : { room: sub ?? id });
    if (id === "standings" || id === "houses") boards.reload();
    if (id === "hall") errands.reload();
  };

  // What is waiting on the notice board: renown to collect, or the chest.
  const e = errands.data;
  const chestReady = e ? e.chest.claimable : view.chestReady;
  const collectable = e ? e.collectable : 0;
  const left = e ? e.items.filter((x) => !x.done).length : Math.max(0, view.of - view.done);
  const waiting = chestReady ? 1 : collectable;
  const epilogue = state.world.week >= 7 || state.world.state === "epilogue";

  const doors = useMemo(() => DOORS.map((r) => (r.id === "hall" ? { ...r, icon: `/assets/rank/${rankId}.webp` } : r)), [rankId]);

  // Guildmaster Orla: one line about what is waiting, and a quip when poked.
  const first = (state.player.merchant || "merchant").split(" ")[0];
  const [quip, setQuip] = useState<string | null>(null);
  const [poke, setPoke] = useState(0);
  const quipTimer = useRef<number | null>(null);
  useEffect(() => () => { if (quipTimer.current) window.clearTimeout(quipTimer.current); }, []);
  const line = quip ?? orlaLine({ first, chestReady, collectable, left, claimed: e ? e.chest.claimed : view.claimed, loaded: !!e, magnate: rankId === "magnate" });
  const pokeOrla = () => {
    sfx.play("coo"); haptic("tap");
    setPoke((n) => n + 1); setQuip(orlaQuip(poke));
    if (quipTimer.current) window.clearTimeout(quipTimer.current);
    quipTimer.current = window.setTimeout(() => setQuip(null), 5200);
  };

  return (
    <PlaceScene place="guild" className="a2-gh-scene" sub={<span className="a2-gh-orla__says" key={line}>{line}</span>}
                bandExtra={
                  <button type="button" className="a2-gh-orla" key={poke} onClick={pokeOrla} aria-label="Guildmaster Orla">
                    <img src="/assets/folk/guildmaster.webp" alt="" draggable={false} />
                  </button>
                }>
      <div className="a2-gh">
        <nav className="a2-gh__doors" aria-label="Rooms in the Guild Hall">
          {doors.map((r) => (
            <button key={r.id} type="button" className={cx("a2-gh__door", room === r.id && "is-on")} onClick={() => pick(r.id)} aria-current={room === r.id}>
              <img src={r.icon} alt="" draggable={false} />
              <span>{r.label}</span>
              {r.id === "hall" && room !== "hall" && waiting > 0 && <Badge count={chestReady ? undefined : waiting} tone="gold" />}
            </button>
          ))}
        </nav>
        <div className="a2-gh__pane" key={room}>
          {room === "hall" && (
            <Hall ranks={ranks.data} boards={boards.data} errands={errands.data} focus={focus}
                  reloadErrands={() => { errands.reload(); ranks.reload(); }} goTo={pick} epilogue={epilogue} onStory={() => go("recap")} />
          )}
          {room === "standings" && <Standings boards={boards.data} error={boards.error} reload={boards.reload} />}
          {room === "houses" && <Houses boards={boards.data} error={boards.error} reload={boards.reload} />}
          {room === "books" && <BooksRoom start={focus === "charters" || focus === "licences" ? "charters" : "ledger"} />}
        </div>
      </div>
    </PlaceScene>
  );
}

export function Unreachable({ onRetry, children }: { onRetry?: () => void; children?: React.ReactNode }) {
  return (
    <Empty art="/assets/pip/pip_concerned.png" title="The scribes lost their place" action={onRetry && <Btn variant="gold" onClick={onRetry}>Try again</Btn>}>
      {children ?? "Nothing was lost. Give it another moment."}
    </Empty>
  );
}
