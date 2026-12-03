/* The Guild Hall: a painted room with four doors. The Hall itself (your
   medallion, the notice board with today's errands and the chest, and where
   you stand), the Standings, the Houses, and the Guild's books (loans and
   charters). Guildmaster Orla keeps the hall and says what is waiting. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Badge, cx, Empty, Btn } from "../../../ui";
import { haptic, reducedMotion, sfx } from "../../../juice";
import { errandsOf, rankOf } from "../../model";
import { useGame } from "../../store";
import { PlaceScene } from "../PlaceScene";
import { BooksRoom } from "./Books";
import { getBoards, getErrands, getRanks } from "./data";
import { Hall } from "./Hall";
import { useLoad } from "./hooks";
import { Houses } from "./Houses";
import { Standings } from "./Standings";
import { getHonours, getProject, getWars } from "./finale";
import { HonoursRoom } from "./Honours";
import { LIGHTHOUSE_ICON, LighthouseRoom } from "./Lighthouse";
import { orlaLine, orlaQuip } from "./words";
import { useWarsPulse } from "./WarsPulse";
import { getPatrons } from "./patronData";
import { leavesThin, PATRON_ICON, PatronsRoom, patronTitle, titleLost } from "./Patrons";
import "./guild.css";
import "./finale.css";

export type RoomId = "hall" | "standings" | "houses" | "honours" | "patrons" | "lighthouse" | "books";
const DOORS: { id: RoomId; label: string; icon: string }[] = [
  { id: "hall", label: "The Hall", icon: "" },
  { id: "standings", label: "Standings", icon: "/assets/ui/icon_trophy.png" },
  { id: "houses", label: "Houses", icon: "/assets/ui/icon_banner.png" },
  { id: "honours", label: "Honours", icon: "/assets/ui/icon_medal.png" },
  { id: "patrons", label: "Patrons", icon: PATRON_ICON },
  { id: "lighthouse", label: "Lighthouse", icon: LIGHTHOUSE_ICON },
  { id: "books", label: "The books", icon: "/assets/ui/icon_book.png" },
];
/** Older links (the Today tray, toasts, the tour, the Crier) still name old rooms. */
const ALIAS: Record<string, RoomId> = {
  standing: "hall", errands: "hall", ladder: "hall", charters: "books", licences: "books",
  wars: "houses", tournament: "houses", patron: "patrons", wall: "patrons", plaques: "patrons", project: "lighthouse", fund: "lighthouse", achievements: "honours", trophies: "honours",
};
const roomOf = (v: unknown): RoomId | null =>
  typeof v !== "string" ? null : DOORS.some((r) => r.id === v) ? (v as RoomId) : ALIAS[v] ?? null;

export function Guild({ initial }: { initial?: string }) {
  const state = useGame((s) => s.state)!;
  const wid = useGame((s) => s.wid);
  const signals = useGame((s) => s.signals);
  const crierSeen = useGame((s) => s.crierSeenDay);
  const param = useGame((s) => s.params.room);
  const setParams = useGame((s) => s.setParams);
  const go = useGame((s) => s.go);
  useWarsPulse();
  const [room, setRoom] = useState<RoomId>(() => roomOf(param) ?? roomOf(initial) ?? "hall");
  const [focus, setFocus] = useState<string | null>(() => (typeof param === "string" ? param : initial ?? null));
  useEffect(() => { const r = roomOf(param); if (r) { setRoom(r); setFocus(param as string); } }, [param]);

  const boards = useLoad(getBoards, []);
  const ranks = useLoad(getRanks, [state.player.coins === undefined]);
  const errands = useLoad(getErrands, []);
  // Each read is wrapped so "still loading" (null) differs from "no such route here" ({ v: null }).
  const wars = useLoad(async () => ({ v: await getWars().catch(() => null) }), [state.world.day]);
  const project = useLoad(async () => ({ v: await getProject().catch(() => null) }), [state.world.day]);
  const honours = useLoad(async () => ({ v: await getHonours() }), []);
  const patrons = useLoad(async () => ({ v: await getPatrons().catch(() => null) }), [state.world.day]);
  const view = errandsOf(state, signals, crierSeen);
  const rank = rankOf(state);
  const rankId = ranks.data?.rank.id ?? rank.id;

  const pick = (id: RoomId, sub?: string) => {
    setRoom(id); setFocus(sub ?? null);
    setParams(id === "hall" && !sub ? {} : { room: sub ?? id });
    if (id === "standings" || id === "houses") boards.reload();
    if (id === "hall") { errands.reload(); project.reload(); }
    if (id === "houses") wars.reload();
    if (id === "lighthouse") project.reload();
    if (id === "honours") honours.reload();
    if ((id === "patrons" || id === "hall") && patrons.data?.v) patrons.reload();   // a server with no wall is not asked twice
  };

  // What is waiting on the notice board: renown to collect, or the chest.
  const e = errands.data;
  const chestReady = e ? e.chest.claimable : view.chestReady;
  const collectable = e ? e.collectable : 0;
  const left = e ? e.items.filter((x) => !x.done).length : Math.max(0, view.of - view.done);
  const waiting = chestReady ? 1 : collectable;
  const epilogue = state.world.week >= 7 || state.world.state === "epilogue";

  const w = wars.data?.v ?? null;
  const warsOn = !!w && (w.status === "active" || w.status === "over");
  const p = project.data?.v ?? null;
  const pt = patrons.data?.v ?? null;
  // The Patrons door only exists where the town has a wall (a server without the route has no such room).
  const doors = useMemo(() => DOORS.filter((r) => r.id !== "patrons" || !!pt || !patrons.data).map((r) => (r.id === "hall" ? { ...r, icon: `/assets/rank/${rankId}.webp` }
    : r.id === "houses" && warsOn ? { ...r, label: "The Wars", icon: "/assets/ui/icon_wars.png" } : r)), [rankId, warsOn, pt, patrons.data]);
  const myTitle = useMemo(() => patronTitle(pt, { merchant: state.player.merchant || "You", shop: state.player.shop_name || "" }), [pt, state.player.merchant, state.player.shop_name]);
  const extraTitles = useMemo(() => (myTitle ? [myTitle] : []), [myTitle]);
  // A dot on the doors with something to do: today's house objective, a fund you have not given to.
  const dot: Partial<Record<RoomId, boolean>> = {
    houses: !!w && w.status === "active" && !!w.objective && !w.objective.met,
    lighthouse: !!p && p.state === "open" && p.me.canGive && (p.me.given === 0 || p.match.active),
    patrons: (!!pt?.me.next && (state.player.coins ?? 0) >= pt.me.next.price && !leavesThin(state.player.coins ?? 0, pt.me.next.price)) || !!titleLost(wid, pt),
  };

  // Guildmaster Orla: one line about what is waiting, and a quip when poked.
  const first = (state.player.merchant || "merchant").split(" ")[0];
  const [quip, setQuip] = useState<string | null>(null);
  const [poke, setPoke] = useState(0);
  const quipTimer = useRef<number | null>(null);
  // A new room opens at its top: when the doors have scrolled away (a link from deep in another room), bring them back.
  const doorsRef = useRef<HTMLElement>(null);
  const firstRoom = useRef(true);
  useEffect(() => {
    if (firstRoom.current) { firstRoom.current = false; return; }
    const el = doorsRef.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [room]);
  // On a phone the doors are one sliding row: keep the open door in view (also on arrival by a link).
  useEffect(() => {
    const row = doorsRef.current;
    const on = row?.querySelector<HTMLElement>(".a2-gh__door.is-on");
    if (!row || !on || row.scrollWidth <= row.clientWidth + 2) return;
    const want = on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
    row.scrollTo({ left: Math.max(0, want), behavior: reducedMotion() ? "auto" : "smooth" });
  }, [room, doors.length]);
  useEffect(() => () => { if (quipTimer.current) window.clearTimeout(quipTimer.current); }, []);
  const warsLine = w?.status === "active" && w.race.length
    ? `Day ${w.day ?? 1} of the Market Wars. ${w.race[1] && w.race[1].score === w.race[0].score && w.race[0].score > 0 ? "Neck and neck at the top." : w.race[0].you ? "Your house leads. Keep it there." : `${w.race[0].short} is in front.`}`
    : w?.status === "over" && w.final?.champion ? (w.final.champions.length > 1 ? "A dead heat in the Wars. I have never seen the hall so loud." : `${w.final.champion.name} won the Wars. The banners still smell of victory.`) : null;
  const matchLine = p && p.state === "open" && p.match.active ? `Last day for the lighthouse, ${first}. Today the Guild matches every copper.` : null;
  const line = quip ?? matchLine ?? warsLine ?? orlaLine({ first, chestReady, collectable, left, claimed: e ? e.chest.claimed : view.claimed, loaded: !!e, magnate: rankId === "magnate" });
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
        <nav ref={doorsRef} className="a2-gh__doors" aria-label="Rooms in the Guild Hall">
          {doors.map((r) => (
            <button key={r.id} type="button" className={cx("a2-gh__door", room === r.id && "is-on")} onClick={() => pick(r.id)} aria-current={room === r.id}>
              <img src={r.icon} alt="" draggable={false} />
              <span>{r.label}</span>
              {r.id === "hall" && room !== "hall" && waiting > 0 && <Badge count={chestReady ? undefined : waiting} tone="gold" />}
              {r.id !== "hall" && room !== r.id && dot[r.id] && <Badge tone="gold" />}
            </button>
          ))}
        </nav>
        <div className="a2-gh__pane" key={room}>
          {room === "hall" && (
            <Hall ranks={ranks.data} boards={boards.data} errands={errands.data} focus={focus} wars={w} project={p} patrons={pt}
                  reloadErrands={() => { errands.reload(); ranks.reload(); }} goTo={pick} epilogue={epilogue} onStory={() => go("recap")} />
          )}
          {room === "standings" && <Standings boards={boards.data} error={boards.error} reload={boards.reload} />}
          {room === "houses" && <Houses boards={boards.data} error={boards.error} reload={() => { boards.reload(); wars.reload(); }} wars={w} warsLoaded={!!wars.data} />}
          {room === "honours" && <HonoursRoom data={honours.data ? honours.data.v : honours.error ? null : undefined} error={honours.error} reload={honours.reload} wars={w} extraTitles={extraTitles} />}
          {room === "patrons" && (pt ? <PatronsRoom data={pt} setData={(np) => patrons.setData({ v: np })} reload={patrons.reload} />
            : patrons.data ? <Empty art={PATRON_ICON} title="The wall is still being built">The Guild is laying the brick. Come back after the next close.</Empty> : <div className="a2-gh-skel" style={{ height: 420 }} />)}
          {room === "lighthouse" && (project.data ? <LighthouseRoom project={p} setProject={(np) => project.setData({ v: np })} reload={project.reload} week={state.world.week} /> : <div className="a2-gh-skel" style={{ height: 420 }} />)}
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
