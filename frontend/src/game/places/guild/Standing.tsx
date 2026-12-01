import React from "react";
import { Meter, Paper, Eyebrow, Btn, Portrait, Tag, Icon, cx } from "../../../ui";
import { RollNumber } from "../../../juice";
import { houseOf, portraitUrl, RANKS, rankOf } from "../../model";
import { useGame } from "../../store";
import { Banner } from "./crests";
import { ordinal } from "./hooks";
import type { Boards, Ranks } from "./types";
import type { RoomId } from "./Guild";

const R = 52, C = 2 * Math.PI * R;

export function Medal({ id, progress, size = 112 }: { id: string; progress: number; size?: number }) {
  return (
    <div className="a2-gh-medal" style={{ width: size, height: size }}>
      <svg viewBox="0 0 112 112" aria-hidden="true">
        <circle className="trk" cx="56" cy="56" r={R} />
        <circle className="val" cx="56" cy="56" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - Math.max(0.02, progress))} />
      </svg>
      <img src={`/assets/rank/${id}.webp`} alt="" style={{ width: size * 0.77, height: size * 0.77 }} draggable={false} />
    </div>
  );
}

export function Standing({ ranks, boards, goTo, epilogue, onStory }: {
  ranks: Ranks | null; boards: Boards | null; goTo: (r: RoomId) => void; epilogue: boolean; onStory: () => void;
}) {
  const state = useGame((s) => s.state)!;
  const me = rankOf(state);
  const house = houseOf(state);
  const renown = ranks?.renown ?? me.renown;
  const info = ranks?.rank;
  const progress = info?.progress ?? me.progress;
  const name = info?.name ?? me.name;
  const id = info?.id ?? me.id;
  const next = info ? (info.next ? { name: info.next, at: info.nextAt ?? 0 } : null) : me.next;
  const ladder = ranks?.ladder.length ? ranks.ladder.map((r) => ({ ...r })) : RANKS.map((r, i) => ({ id: r.id, name: r.name, floor: r.at, slots: [2, 3, 4, 5, 6, 8][i] ?? i + 2, perk: r.perk }));
  const idx = ladder.findIndex((r) => r.id === id);
  const nextRung = idx >= 0 ? ladder[idx + 1] : undefined;
  const standing = state.player.standing;
  const mine = boards?.worth.find((r) => r.you);
  const pos = standing?.pos ?? mine?.pos ?? null;
  const of = standing?.of ?? boards?.worth.length ?? 0;
  const ahead = standing?.ahead ?? null, behind = standing?.behind ?? null;
  const myHouse = boards?.houses.find((h) => h.you);
  const faceOf = (merchant: string) => portraitUrl(boards?.worth.find((r) => r.merchant === merchant)?.portrait);

  return (
    <>
      <div className="a2-gh__grid2">
        <Paper tone="solid">
          <div className="a2-gh-hero">
            <Medal id={id} progress={progress} />
            <div className="a2-gh-hero__txt">
              <Eyebrow>Your standing</Eyebrow>
              <h2>{name}</h2>
              <p>{state.player.shop_name || state.player.merchant}</p>
              <div className="a2-gh-renown"><RollNumber value={renown} /><small>renown</small></div>
            </div>
          </div>
          <div className="a2-gh-next">
            {next ? (
              <>
                <Meter value={progress} max={1} tone="gold" size="lg" label={`Progress to ${next.name}`} />
                <div className="a2-gh-next__row">
                  <span><b>{Math.max(0, next.at - renown).toLocaleString()}</b> more renown to {next.name}</span>
                  <span>{next.at.toLocaleString()}</span>
                </div>
                {nextRung && (
                  <div className="a2-gh-unlock">
                    <img src={`/assets/rank/${nextRung.id}.webp`} alt="" />
                    <div><b>At {nextRung.name} you open</b><span>{nextRung.perk}</span></div>
                  </div>
                )}
              </>
            ) : (
              <div className="a2-gh-unlock"><img src={`/assets/rank/${id}.webp`} alt="" style={{ filter: "none", opacity: 1 }} /><div><b>The top of the ladder</b><span>Every dressing slot is yours, and the town tips its hat.</span></div></div>
            )}
            <div className="a2-row" style={{ gap: 8, flexWrap: "wrap" }}>
              <Btn size="sm" onClick={() => goTo("errands")}>Earn renown with errands</Btn>
            </div>
          </div>
        </Paper>

        <Paper tone="solid">
          <Eyebrow>Where you stand</Eyebrow>
          {pos ? (
            <>
              <div className="a2-gh-bigpos">{ordinal(pos)}<small>of {of || "the class"} in worth</small></div>
              {ahead && (
                <div className="a2-gh-rival">
                  <Portrait name={ahead.merchant} src={faceOf(ahead.merchant)} size={38} />
                  <div className="a2-grow"><b>{ahead.merchant}</b><small>just ahead of you</small></div>
                  <Tag tone="terra">{ahead.gap.toLocaleString()} ahead</Tag>
                </div>
              )}
              {behind && (
                <div className="a2-gh-rival">
                  <Portrait name={behind.merchant} src={faceOf(behind.merchant)} size={38} />
                  <div className="a2-grow"><b>{behind.merchant}</b><small>right behind you</small></div>
                  <Tag tone="sage">{behind.gap.toLocaleString()} behind</Tag>
                </div>
              )}
              {!ahead && !behind && <p className="a2-small" style={{ margin: "6px 0 0" }}>The class is just getting going.</p>}
            </>
          ) : (
            <p className="a2-small" style={{ margin: "6px 0 10px" }}>The scribes post the standings after the first close of the day.</p>
          )}
          <div className="a2-row" style={{ marginTop: 10, gap: 8, flexWrap: "wrap" }}>
            <Btn size="sm" onClick={() => goTo("standings")}>See the standings</Btn>
            {epilogue && <Btn size="sm" variant="gold" onClick={onStory}>Read your story</Btn>}
          </div>
          {house && (
            <Paper tone="sunk" pad="tight" onClick={() => goTo("houses")} style={{ marginTop: 14 }}>
              <div className="a2-row" style={{ gap: 12 }}>
                <Banner house={{ key: myHouse?.key ?? "ledger", color: house.color ?? "#8A6A48", short: house.short }} size="sm" />
                <div className="a2-grow"><b className="a2-display" style={{ fontSize: 16 }}>House {house.short}</b>
                  <div className="a2-small">{myHouse ? `${ordinal(myHouse.pos)} of ${boards?.houses.length} in the race` : "Your banner in the Guild Hall"}</div></div>
                <Icon.chevron size={18} />
              </div>
            </Paper>
          )}
        </Paper>
      </div>

      <Paper tone="solid">
        <Eyebrow>The ladder</Eyebrow>
        <ol className="a2-gh-ladder" style={{ marginTop: 10 }}>
          {ladder.map((r, i) => (
            <li key={r.id} className={cx("a2-gh-rung", i < idx && "is-past", i === idx && "is-here", i > idx && "is-future")}>
              <img src={`/assets/rank/${r.id}.webp`} alt="" />
              <div className="a2-grow">
                <b>{r.name}</b>
                <small>{r.perk}</small>
              </div>
              <em>{i === idx ? "You are here" : r.floor === 0 ? "Start" : `${r.floor.toLocaleString()}`}</em>
              {i > idx && <Icon.lock size={16} />}
            </li>
          ))}
        </ol>
      </Paper>
    </>
  );
}
