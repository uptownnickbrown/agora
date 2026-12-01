/* The Guild Hall: six rooms. Your standing, the Houses, the Standings, the
   Errands board, the Guild's books and the Charters (compacts and Crown
   licences). Replaces every v1 form in this place. */
import React, { useEffect, useMemo, useState } from "react";
import { Badge, cx, Empty, Btn } from "../../../ui";
import { errandsOf, rankOf } from "../../model";
import { useGame } from "../../store";
import { PlaceScene } from "../PlaceScene";
import { Books } from "./Books";
import { Charters } from "./Charters";
import { getBoards, getErrands, getRanks } from "./data";
import { Errands } from "./Errands";
import { useLoad } from "./hooks";
import { Houses } from "./Houses";
import { Standing } from "./Standing";
import { Standings } from "./Standings";
import "./guild.css";

export type RoomId = "standing" | "houses" | "standings" | "errands" | "books" | "charters";
const ROOMS: { id: RoomId; label: string; icon: string }[] = [
  { id: "standing", label: "Standing", icon: "" },
  { id: "houses", label: "Houses", icon: "/assets/ui/icon_banner.png" },
  { id: "standings", label: "Standings", icon: "/assets/ui/icon_trophy.png" },
  { id: "errands", label: "Errands", icon: "/assets/ui/icon_star.png" },
  { id: "books", label: "The books", icon: "/assets/ui/icon_book.png" },
  { id: "charters", label: "Charters", icon: "/assets/ui/icon_license.png" },
];
const isRoom = (v: unknown): v is RoomId => ROOMS.some((r) => r.id === v);

export function Guild({ initial }: { initial?: RoomId }) {
  const state = useGame((s) => s.state)!;
  const signals = useGame((s) => s.signals);
  const crierSeen = useGame((s) => s.crierSeenDay);
  const param = useGame((s) => s.params.room);
  const setParams = useGame((s) => s.setParams);
  const go = useGame((s) => s.go);
  const [room, setRoom] = useState<RoomId>(() => (isRoom(param) ? param : initial ?? "standing"));
  useEffect(() => { if (isRoom(param)) setRoom(param); }, [param]);

  const boards = useLoad(getBoards, []);
  const ranks = useLoad(getRanks, [state.player.coins === undefined]);
  const errands = useLoad(getErrands, []);
  const view = errandsOf(state, signals, crierSeen);
  const rank = rankOf(state);
  const rankId = ranks.data?.rank.id ?? rank.id;

  const pick = (id: RoomId) => {
    setRoom(id);
    setParams(id === "standing" ? {} : { room: id });
    if (id === "standings" || id === "houses") boards.reload();
    if (id === "errands") errands.reload();
  };
  // A badge on Errands: rewards waiting, or the chest.
  const waiting = (errands.data ? errands.data.collectable + (errands.data.chest.claimable ? 1 : 0) : view.chestReady ? 1 : 0);
  const epilogue = state.world.week >= 7 || state.world.state === "epilogue";

  const rooms = useMemo(() => ROOMS.map((r) => (r.id === "standing" ? { ...r, icon: `/assets/rank/${rankId}.webp` } : r)), [rankId]);

  return (
    <PlaceScene place="guild" sub="Rank, houses, standings and the Guild's books.">
      <div className="a2-gh">
        <nav className="a2-gh__rooms" aria-label="Rooms in the Guild Hall">
          {rooms.map((r) => (
            <button key={r.id} type="button" className={cx("a2-gh__room", room === r.id && "is-on")} onClick={() => pick(r.id)} aria-current={room === r.id}>
              <img src={r.icon} alt="" draggable={false} />
              <span>{r.label}</span>
              {r.id === "errands" && waiting > 0 && <Badge count={waiting} tone="gold" />}
            </button>
          ))}
        </nav>
        <div className="a2-gh__pane" key={room}>
          {room === "standing" && <Standing ranks={ranks.data} boards={boards.data} goTo={pick} epilogue={epilogue} onStory={() => go("recap")} />}
          {room === "houses" && <Houses boards={boards.data} error={boards.error} reload={boards.reload} />}
          {room === "standings" && <Standings boards={boards.data} error={boards.error} reload={boards.reload} />}
          {room === "errands" && <Errands data={errands.data} reload={() => { errands.reload(); ranks.reload(); }} />}
          {room === "books" && <Books />}
          {room === "charters" && <Charters />}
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
