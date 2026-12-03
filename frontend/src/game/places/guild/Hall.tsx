/* The Hall: the first room of the Guild. Your medallion (rank, renown and
   the one thing the next rank opens), the notice board (today's three errands
   pinned up, with the chest at its head the moment it is ready), where you
   stand in the class, and the ladder as six medals you can tap. Past Magnate
   the ladder keeps going as stars, each with a title to wear. */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Btn, Icon, Meter, Paper, Portrait, cx } from "../../../ui";
import { fx, haptic, RollNumber, sfx } from "../../../juice";
import { houseOf, portraitUrl, RANKS, rankOf } from "../../model";
import { game, useGame } from "../../store";
import { Banner } from "./crests";
import { normErrands } from "./data";
import { ordinal } from "./hooks";
import { say, source } from "./source";
import type { Boards, Errand, Errands as ErrandsData, Ranks } from "./types";
import type { RoomId } from "./Guild";
import { MAGNATE_AT, perkLine, STAR_EVERY, STAR_PRIZE, STAR_TITLES, starsOf } from "./words";
import { standingText, warsStanding, type Project, type Wars } from "./finale";
import { closesWhen, LIGHTHOUSE_ART } from "./Lighthouse";
import { tintOf } from "./crests";
import type { Patrons } from "./patronData";
import { leavesThin, PatronCard } from "./Patrons";

const R = 52, C = 2 * Math.PI * R;

/** The rank medal inside its progress ring. Past Magnate the ring counts toward the next star. */
export function Medal({ id, progress, size = 104, stars = 0 }: { id: string; progress: number; size?: number; stars?: number }) {
  const shown = Math.min(stars, 5);
  return (
    <div className="a2-gh-medal" style={{ width: size, height: size }} data-gh-medal>
      <svg viewBox="0 0 112 112" aria-hidden="true">
        <circle className="trk" cx="56" cy="56" r={R} />
        <circle className="val" cx="56" cy="56" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - Math.max(0.02, progress))} />
      </svg>
      <img className="a2-gh-medal__disc" src={`/assets/rank/${id}.webp`} alt="" style={{ width: size * 0.77, height: size * 0.77 }} draggable={false} />
      {stars > 0 && (
        <span className="a2-gh-medal__stars" role="img" aria-label={`${stars} ${stars === 1 ? "star" : "stars"}`}>
          {Array.from({ length: shown }, (_, i) => <img key={i} src="/assets/fx/star.webp" alt="" style={{ animationDelay: `${i * 90}ms` }} />)}
          {stars > shown && <b>+{stars - shown}</b>}
        </span>
      )}
    </div>
  );
}

const titleKey = (wid: string | null, who: string) => `a2_gh_title_${wid ?? "w"}_${who}`;
/** The title a starred Magnate wears. Kept on this device until the server keeps it. */
function useWornTitle(who: string, stars: number): [number, (n: number) => void] {
  const wid = useGame((s) => s.wid);
  const key = titleKey(wid, who);
  // Until you pick, you wear the newest title your stars have opened.
  const [worn, setWorn] = useState<number | null>(() => { try { const v = localStorage.getItem(key); return v == null ? null : Number(v) || 0; } catch { return null; } });
  const set = (n: number) => { setWorn(n); try { localStorage.setItem(key, String(n)); } catch { /* private window: the pick lasts for this visit */ } };
  return [Math.min(worn ?? stars, stars, STAR_TITLES.length - 1), set];
}

type Rung = { id: string; name: string; floor: number; slots: number; perk: string };
function useStanding(ranks: Ranks | null) {
  const state = useGame((s) => s.state)!;
  const me = rankOf(state);
  const renown = ranks?.renown ?? me.renown;
  const info = ranks?.rank;
  const name = info?.name ?? me.name;
  const id = info?.id ?? me.id;
  const next = info ? (info.next ? { name: info.next, at: info.nextAt ?? 0 } : null) : me.next;
  const ladder: Rung[] = useMemo(() => (ranks?.ladder.length ? ranks.ladder.map((r) => ({ ...r }))
    : RANKS.map((r, i) => ({ id: r.id, name: r.name, floor: r.at, slots: [2, 3, 4, 5, 6, 8][i] ?? i + 2, perk: r.perk }))), [ranks]);
  const idx = Math.max(0, ladder.findIndex((r) => r.id === id));
  const top = !next;
  const pr = info?.prestige ?? null;
  const star = pr ? { stars: pr.stars, nextAt: pr.nextAt, toNext: pr.toNext, progress: pr.progress } : starsOf(renown);
  const nextTitle = pr ? pr.nextTitle : STAR_TITLES[Math.min(star.stars + 1, STAR_TITLES.length - 1)];
  const nextPrize = pr ? (pr.nextPrize ? prizeName(pr.nextPrize) : null) : STAR_PRIZE[star.stars + 1] ?? null;
  const step = pr?.step ?? STAR_EVERY;
  const magnateAt = ladder[ladder.length - 1]?.floor || MAGNATE_AT;
  const progress = top ? star.progress : info?.progress ?? me.progress;
  const who = state.player.merchant || "you";
  const shop = state.player.shop_name || state.player.merchant || "";
  return { renown, name, id, next, ladder, idx, top, star, progress, who, shop, nextTitle, nextPrize, step, magnateAt };
}
const prizeName = (id: string) => id.split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

export function Hall({ ranks, boards, errands, focus, reloadErrands, goTo, epilogue, onStory, wars, project, patrons }: {
  ranks: Ranks | null; boards: Boards | null; errands: ErrandsData | null; focus: string | null; wars?: Wars | null; project?: Project | null; patrons?: Patrons | null;
  reloadErrands: () => void; goTo: (r: RoomId, sub?: string) => void; epilogue: boolean; onStory: () => void;
}) {
  const boardRef = useRef<HTMLDivElement>(null);
  const actionable = !!errands && (errands.chest.claimable || errands.collectable > 0);
  // The board goes first when something on it is waiting for you (or a link asked for it).
  // Once it has gone first it stays first for this visit, so collecting does not shuffle the room under your thumb.
  const latch = useRef(false);
  if (actionable || focus === "errands") latch.current = true;
  const boardFirst = latch.current;
  useLayoutEffect(() => {
    if (focus === "errands" && !boardFirst) boardRef.current?.scrollIntoView?.({ block: "start" });
  }, [focus, boardFirst]);
  const st = useStanding(ranks);
  const [worn, wear] = useWornTitle(st.who, st.star.stars);

  return (
    <div className={cx("a2-gh-hall", boardFirst && "is-board-first")}>
      <div className="a2-gh-hall__you"><Medallion st={st} worn={worn} patrons={patrons ?? null} onPatrons={() => goTo("patrons")} /></div>
      <div ref={boardRef} className="a2-gh-hall__board"><NoticeBoard data={errands} reload={reloadErrands} /></div>
      <div className="a2-gh-hall__more">
        {wars && (wars.status === "active" || wars.status === "over") && <WarsCard wars={wars} goTo={goTo} />}
        {project && project.exists && <ProjectCard p={project} goTo={goTo} />}
        {patrons && <PatronCard data={patrons} onOpen={() => goTo("patrons")} />}
        <WhereYouStand boards={boards} goTo={goTo} epilogue={epilogue} onStory={onStory} wars={wars ?? null} />
        <Ladder st={st} worn={worn} wear={wear} />
      </div>
    </div>
  );
}

/* ───────── your medallion ───────── */
function Medallion({ st, worn, patrons, onPatrons }: { st: ReturnType<typeof useStanding>; worn: number; patrons: Patrons | null; onPatrons: () => void }) {
  const { renown, name, id, next, ladder, idx, top, star, progress, shop, nextTitle, nextPrize } = st;
  const nextRung = ladder[idx + 1];
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  // Coppers can become renown at the Patrons' Wall: say so where the renown is counted, once it is within reach.
  const gift = patrons?.me.next ?? null;
  const need = top ? star.toNext : Math.max(0, (next?.at ?? 0) - renown);
  // Never nudge a gift that would empty the purse (the wall itself warns about that).
  const showGift = !!gift && need > 0 && (top || coins >= gift.price * 0.6) && !leavesThin(coins, gift.price);
  return (
    <Paper tone="solid" className={cx("a2-gh-you", top && "is-magnate")}>
      <div className="a2-gh-hero">
        <Medal id={id} progress={progress} stars={top ? star.stars : 0} />
        <div className="a2-gh-hero__txt">
          <h2>{top ? STAR_TITLES[worn] ?? name : name}</h2>
          <p>{shop}</p>
          <div className="a2-gh-renown"><RollNumber value={renown} /><small>renown</small></div>
        </div>
      </div>
      <div className="a2-gh-next">
        <Meter value={progress} max={1} tone="gold" size="lg" label={top ? "Progress to your next star" : `Progress to ${next!.name}`} />
        {top ? (
          <div className="a2-gh-next__row">
            <span><b>{star.toNext.toLocaleString()}</b> more renown to {star.stars === 0 ? "your first star" : `star ${star.stars + 1}`}</span>
            <span>{star.nextAt.toLocaleString()}</span>
          </div>
        ) : (
          <div className="a2-gh-next__row">
            <span><b>{Math.max(0, next!.at - renown).toLocaleString()}</b> more renown to {next!.name}</span>
            <span>{next!.at.toLocaleString()}</span>
          </div>
        )}
        {top ? (
          <div className="a2-gh-unlock is-star">
            <img src="/assets/fx/star.webp" alt="" />
            <div><b>{star.stars === 0 ? "Your first star" : `Star ${star.stars + 1}`} sets in your medal</b>
              <span>{nextTitle ? `and you may sign yourself "${nextTitle}".` : "and the whole hall counts them with you."}{nextPrize ? ` It hangs the ${nextPrize} in your shop.` : ""} Every star is a bell token too.</span></div>
          </div>
        ) : nextRung && (
          <div className="a2-gh-unlock">
            <img src={`/assets/rank/${nextRung.id}.webp`} alt="" />
            <div><b>At {nextRung.name} you open</b><span>{perkLine(nextRung.perk)}</span></div>
          </div>
        )}
        {showGift && gift && (
          <button type="button" className="a2-gh-giftway" onClick={() => { sfx.play("page"); onPatrons(); }}>
            <img src="/assets/ui/stamp_laurel.png" alt="" />
            <span className="a2-grow"><b>Coppers can get you there</b>
              <small>{gift.tier === "stone" ? "Adding to your stone" : `Endowing a ${gift.name.toLowerCase()}`} at the Patrons' Wall ({gift.price.toLocaleString()} coppers) pays +{gift.renown} renown{gift.renown >= need ? `, enough for ${top ? "the star" : next!.name}` : `, ${Math.min(99, Math.round((gift.renown / need) * 100))}% of what is left`}.</small></span>
            <Icon.chevron size={18} />
          </button>
        )}
      </div>
    </Paper>
  );
}

/* ───────── the ladder, and what lies past the top of it ───────── */
function Ladder({ st, worn, wear }: { st: ReturnType<typeof useStanding>; worn: number; wear: (n: number) => void }) {
  const { ladder, idx, top, star, step, magnateAt } = st;
  // The medal you are looking at: the one you are chasing by default.
  const [look, setLook] = useState<number | null>(null);
  const at = look ?? Math.min(ladder.length - 1, idx + (top ? 0 : 1));
  const rung = ladder[at];
  return (
    <Paper tone="solid" className="a2-gh-ladcard">
      <div className="a2-gh-ladder" role="group" aria-label="The ladder of ranks">
        <div className="a2-gh-ladder__row">
          {ladder.map((r, i) => (
            <button key={r.id} type="button" aria-pressed={i === at} aria-label={`${r.name}, ${r.floor.toLocaleString()} renown`}
                    className={cx("a2-gh-step", i < idx && "is-past", i === idx && "is-here", i > idx && "is-future", i === at && "is-look")}
                    onClick={() => { sfx.play("tick"); setLook(i); }}>
              <img src={`/assets/rank/${r.id}.webp`} alt="" draggable={false} />
            </button>
          ))}
        </div>
        <div className="a2-gh-ladder__say" key={at} aria-live="polite">
          <b>{rung.name}<small>{at === idx ? "You are here" : at < idx ? "Earned" : `at ${rung.floor.toLocaleString()} renown`}</small></b>
          <span>{perkLine(rung.perk)}{rung.id === "magnate" ? ` Past ${magnateAt.toLocaleString()}, every ${step} renown sets a star in the medal.` : ""}</span>
        </div>
      </div>

      {top && (
        <div className="a2-gh-stars">
          <div className="a2-gh-stars__head"><b>Past the top of the ladder</b><span>Every {step} renown sets a star in your medal and opens a title to sign with. Pick the one you wear.</span></div>
          <div className="a2-gh-titles" role="radiogroup" aria-label="The title you wear">
            {STAR_TITLES.map((t, i) => {
              const open = i <= star.stars;
              return (
                <button key={t} type="button" role="radio" aria-checked={worn === i} disabled={!open}
                        className={cx("a2-gh-title", worn === i && "is-on", !open && "is-locked")}
                        onClick={(ev) => { if (worn !== i) { sfx.play("stamp"); haptic("press"); fx.burst({ at: ev.currentTarget, n: 10 }); wear(i); } }}>
                  <span className="a2-gh-title__n">{i === 0 ? <img src="/assets/rank/magnate.webp" alt="" /> : <><img src="/assets/fx/star.webp" alt="" /><i>{i}</i></>}</span>
                  <span className="a2-gh-title__t">{t}{!open && <small>at {(magnateAt + i * step).toLocaleString()} renown</small>}</span>
                  {!open && <Icon.lock size={16} />}
                  {worn === i && <em>Wearing</em>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </Paper>
  );
}

/* ───────── where you stand ───────── */
function WhereYouStand({ boards, goTo, epilogue, onStory, wars }: { boards: Boards | null; goTo: (r: RoomId, sub?: string) => void; epilogue: boolean; onStory: () => void; wars: Wars | null }) {
  const state = useGame((s) => s.state)!;
  const house = houseOf(state);
  const standing = state.player.standing;
  const mine = boards?.worth.find((r) => r.you);
  const pos = standing?.pos ?? mine?.pos ?? null;
  const of = standing?.of ?? boards?.worth.length ?? 0;
  const ahead = standing?.ahead ?? null, behind = standing?.behind ?? null;
  const myHouse = boards?.houses.find((h) => h.you);
  const faceOf = (merchant: string) => portraitUrl(boards?.worth.find((r) => r.merchant === merchant)?.portrait);
  return (
    <Paper tone="solid" className="a2-gh-where">
      {pos ? (
        <>
          <button type="button" className="a2-gh-bigpos" onClick={() => goTo("standings")} aria-label={`${ordinal(pos)} of ${of} in worth. See the standings`}>
            <b>{ordinal(pos)}</b><span>of {of || "the class"} in worth</span><Icon.chevron size={18} />
          </button>
          {ahead && (
            <div className="a2-gh-rival">
              <Portrait name={ahead.merchant} src={faceOf(ahead.merchant)} size={40} />
              <div className="a2-grow"><b>{ahead.merchant}</b><small>just ahead of you</small></div>
              <span className="a2-gh-gapchip is-ahead">{ahead.gap.toLocaleString()} ahead</span>
            </div>
          )}
          {behind && (
            <div className="a2-gh-rival">
              <Portrait name={behind.merchant} src={faceOf(behind.merchant)} size={40} />
              <div className="a2-grow"><b>{behind.merchant}</b><small>right behind you</small></div>
              <span className="a2-gh-gapchip is-behind">{behind.gap.toLocaleString()} behind</span>
            </div>
          )}
          {!ahead && !behind && <p className="a2-small" style={{ margin: "6px 0 0" }}>The class is just getting going.</p>}
        </>
      ) : (
        <p className="a2-small" style={{ margin: "0 0 4px" }}>The scribes post the standings after the first close of the day.</p>
      )}
      {house && (
        <button type="button" className="a2-gh-myhouse" onClick={() => goTo("houses")}>
          <Banner house={{ key: myHouse?.key ?? ((state.player.house as { key?: string } | null)?.key) ?? "ledger", color: house.color ?? "#8A6A48", short: house.short }} size="sm" bare />
          <span className="a2-grow"><b>House {house.short}</b>
            <small>{houseLine(wars, myHouse ? myHouse.pos : null, boards?.houses.length ?? 0)}</small></span>
          <Icon.chevron size={18} />
        </button>
      )}
      {epilogue && <Btn variant="gold" block onClick={onStory} style={{ marginTop: 10 }}>Read your story</Btn>}
    </Paper>
  );
}

/** While the Market Wars run (and after the final bell) a house has one place that matters: its place in the Wars.
    Worth stays for the rest of the term, named for what it counts. */
function houseLine(wars: Wars | null, worthPos: number | null, of: number): string {
  const mine = wars && (wars.status === "active" || wars.status === "over") ? wars.race.find((h) => h.you) ?? null : null;
  if (mine) return wars!.status === "over" ? `Finished ${ordinal(mine.pos)} of ${wars!.race.length} in the Market Wars` : `Market Wars: ${standingText(warsStanding(wars)!)}`;
  if (worthPos) return `${ordinal(worthPos)} of ${of} houses by coppers and goods`;
  return "Your banner in the Guild Hall";
}

/* ───────── the notice board ───────── */
const PLACE: Record<string, string> = {
  market: "the Market", workshop: "the Workshop", shop: "your shop", docks: "the Docks", tavern: "the Tavern",
  roost: "Pip's Roost", crier: "the Crier", caravan: "the Caravan", guild: "the Guild", ring: "the Ring",
};
const SLOT: Record<string, string> = { easy: "Warm-up", trade: "Trade", work: "Work" };

function NoticeBoard({ data, reload }: { data: ErrandsData | null; reload: () => void }) {
  const go = useGame((s) => s.go);
  const day = useGame((s) => s.state?.world.day ?? 0);
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<ErrandsData | null>(null);
  const shown = local ?? data;
  const collectBtn = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { setLocal(null); }, [data]);

  // When the chest moment ends, read the board again.
  const moments = useGame((s) => s.moments.length);
  const prev = useRef(moments);
  useEffect(() => { if (prev.current > 0 && moments === 0) reload(); prev.current = moments; }, [moments, reload]);

  if (!shown) return <div className="a2-gh-skel" style={{ height: 300 }} />;

  const items = shown.items;
  const left = items.filter((e) => !e.done).length;
  // What Collect will really pay: the finished errands nobody has collected yet.
  const pending = items.filter((e) => e.done && !e.collected);
  const pendingRenown = pending.reduce((s, e) => s + e.renown, 0);
  const chest = shown.chest;
  const chestState = chest.claimed ? "done" : chest.claimable ? "ready" : "locked";

  async function collect() {
    if (busy) return;
    setBusy(true);
    try {
      const out = await source().post("/errands/collect");
      const gained = Number(out?.renown_gained) || 0;
      if (gained > 0) {
        sfx.play("star"); haptic("success");
        fx.floatText({ at: collectBtn.current, text: `+${gained} renown`, tone: "star" });
        const medal = document.querySelector("[data-gh-medal]");
        root.current?.querySelectorAll(".a2-gh-note.is-pending .a2-gh-note__seal").forEach((el, i) => {
          if (medal) fx.fly({ src: "/assets/fx/star.webp", from: el, to: medal, n: 3, delay: i * 120, size: 22 });
          else fx.burst({ at: el, n: 8 });
        });
      }
      if (out?.errands) setLocal(normErrands(out.errands));
      await game().refresh();
      reload();
    } catch (e) { game().notify(say(e), true); }
    setBusy(false);
  }
  // The store's opener carries the labelled crates (GET /errands chest.offer) into the moment.
  const openChest = () => game().openChest();

  return (
    <div className={cx("a2-gh-board", `is-${chestState}`)} ref={root}>
      <div className="a2-gh-board__head">
        <div className="a2-grow">
          <h3>Today's errands</h3>
          <p>{!items.length ? "Nothing pinned up yet." : chestState === "done" ? "All done. A fresh board at dawn." : shown.allDone ? "All three done." : left === 1 ? "One to go for the chest." : `${left} to go for the chest.`}</p>
        </div>
        <div className="a2-gh-pips" role="img" aria-label={`${shown.done} of ${shown.of} errands done`}>
          {Array.from({ length: shown.of || 3 }, (_, k) => <i key={k} className={k < shown.done ? "is-on" : ""} />)}
        </div>
      </div>

      {chestState === "ready" && (
        <div className="a2-gh-ready">
          <button type="button" className="a2-gh-ready__art" onClick={openChest} aria-label="Open the chest"><img src="/assets/ui/crate_3.png" alt="" draggable={false} /></button>
          <div className="a2-gh-ready__txt">
            <b>The chest is yours</b>
            <span>Three crates, one pick. {pendingRenown > 0 ? `Your ${pendingRenown} renown comes with it, and ${chest.bonusRenown} more on top.` : `And ${chest.bonusRenown} renown on top.`}</span>
          </div>
          <Btn variant="gold" size="lg" block shine onClick={openChest}>Open the chest</Btn>
        </div>
      )}
      {chestState !== "ready" && pendingRenown > 0 && (
        <Btn ref={collectBtn} variant="gold" size="lg" block shine busy={busy} onClick={collect}>Collect {pendingRenown} renown</Btn>
      )}

      <ul className="a2-gh-notes">
        {items.map((e, i) => <Note key={e.id} e={e} i={i} onGo={() => e.go && go(e.go)} />)}
        {!items.length && <li><div className="a2-gh-note is-empty"><span className="a2-gh-note__main"><b>The Guild has not pinned up today's errands yet.</b><span className="a2-gh-note__detail">Look in again after the close.</span></span></div></li>}
      </ul>

      {chestState !== "ready" && items.length > 0 && (
        <div className={cx("a2-gh-chestfoot", `is-${chestState}`)}>
          <img src={chestState === "done" ? "/assets/ui/chest_open.png" : "/assets/ui/crate_3.png"} alt="" />
          <span>
            {chestState === "done"
              ? chest.reward?.label ? `Today's crate held ${chest.reward.label}.` : "You took today's crate."
              : `Finish all three and pick one of three crates, with ${chest.bonusRenown} renown on top.`}
          </span>
        </div>
      )}
    </div>
  );
}

function Note({ e, i, onGo }: { e: Errand; i: number; onGo: () => void }) {
  const pct = Math.min(1, e.progress / e.target);
  const state = e.collected ? "collected" : e.done ? "pending" : "open";
  const can = !e.done && !!e.go;
  const body = (
    <>
      <i className="a2-gh-note__pin" aria-hidden="true" />
      <span className="a2-gh-note__main">
        <span className="a2-gh-note__meta">{SLOT[e.slot] ?? "Errand"}<em><img src="/assets/fx/star.webp" alt="" />{e.renown} renown</em></span>
        <b>{e.title}</b>
        {!e.done && e.detail && <span className="a2-gh-note__detail">{e.detail}</span>}
        {e.target > 1 && (
          <span className="a2-gh-note__prog">
            <Meter value={pct} max={1} tone={e.done ? "forest" : "gold"} label={`${e.progress} of ${e.target}`} />
            <small>{Math.min(e.progress, e.target).toLocaleString()} / {e.target.toLocaleString()}</small>
          </span>
        )}
        {can && <span className="a2-gh-note__go">To {PLACE[e.go!] ?? "it"}<Icon.chevron size={16} /></span>}
      </span>
      {e.done && <span className="a2-gh-note__seal" role="img" aria-label={e.collected ? "Collected" : "Done"}><img src="/assets/ui/seal_gold.png" alt="" draggable={false} /><b>{e.collected ? "Paid" : "Done"}</b></span>}
    </>
  );
  const cls = cx("a2-gh-note", `is-${state}`, `is-tilt${i % 3}`);
  const style = { animationDelay: `${i * 80}ms` } as React.CSSProperties;
  return (
    <li>
      {can
        ? <button type="button" className={cls} style={style} onClick={onGo}>{body}</button>
        : <div className={cls} style={style}>{body}</div>}
    </li>
  );
}

/* ───────── the town's two big things, when they are on ───────── */
function WarsCard({ wars, goTo }: { wars: Wars; goTo: (r: RoomId, sub?: string) => void }) {
  const lead = wars.race[0] ?? (wars.final?.champion ? { ...wars.final.champion, you: false } : null);
  const mine = wars.race.find((h) => h.you);
  const o = wars.objective;
  const over = wars.status === "over";
  return (
    <button type="button" className="a2-gh-town is-wars" style={{ "--house": tintOf(lead) } as React.CSSProperties} onClick={() => { sfx.play("page"); goTo("houses"); }}>
      <img src="/assets/events/market_wars.png" alt="" className="a2-gh-town__art" />
      <span className="a2-grow">
        <b>{over ? "The Market Wars are won" : `Market Wars, day ${wars.day ?? 1} of ${wars.of ?? 4}`}</b>
        <small>{over ? `${wars.final?.champions && wars.final.champions.length > 1 ? wars.final.champions.map((c) => c.short).join(" and ") + " share" : `${wars.final?.champion?.name ?? "A house"} took`} the banner.${mine ? ` ${mine.short} finished ${ordinal(mine.pos)}.` : ""}`
          : `${mine && warsStanding(wars) ? `${mine.short} is ${standingText(warsStanding(wars)!)} now. ` : lead ? `${lead.short} leads. ` : ""}${o ? (o.met ? `${o.title}: met.` : `${o.title}: ${Math.min(o.progress, o.target)} of ${o.target} ${o.unit}.`) : ""}`}</small>
      </span>
      <Icon.chevron size={18} />
    </button>
  );
}

function ProjectCard({ p, goTo }: { p: Project; goTo: (r: RoomId, sub?: string) => void }) {
  const lit = p.state === "lit";
  return (
    <button type="button" className={cx("a2-gh-town is-lamp", lit && "is-lit", p.match.active && "is-match")} onClick={() => { sfx.play("page"); goTo("lighthouse"); }}>
      <img src={LIGHTHOUSE_ART} alt="" className="a2-gh-town__art" />
      <span className="a2-grow">
        <b>{lit ? "The lighthouse is lit" : p.state === "funded" ? "The lighthouse is funded" : p.state === "failed" ? "The lighthouse fund closed" : `${p.name}: ${p.pct}% raised`}</b>
        {p.state === "open"
          ? <><Meter value={p.pct} max={100} tone="gold" label={`${p.pct}% raised`} /><small>{p.match.active ? <b className="a2-gh-town__hot">Today the Guild doubles your gift. {p.remaining.toLocaleString()} to go.</b> : <>{p.daysLeft === 1 ? "Last day to give: it closes tonight." : `Closes ${closesWhen(p)}.`} {p.me.given ? `You gave ${p.me.given.toLocaleString()}.` : "You have not given yet."}</>}</small></>
          : <small>{lit ? "It shines on every shop in town." : p.state === "funded" ? "The Guild is building it now." : "Every copper went home."}</small>}
      </span>
      <Icon.chevron size={18} />
    </button>
  );
}
