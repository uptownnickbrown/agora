/* The Town feed: the right-hand panel on desktop. The lead story, what has
   been happening around town, and who is on top. Pure component. */
import React from "react";
import { Eyebrow, Paper, Portrait, Price } from "../../ui";
import { PlaceId, resolvePlace } from "../places";
import { portraitUrl } from "../model";
import type { FeedItem, Headline, Standing } from "../types";
import { LeadStory } from "./Today";

export type FeedProps = {
  headline: Headline | null;
  crierUnread?: number;
  items: FeedItem[];
  standings: Standing[];
  me: string;
  onGo: (place: PlaceId) => void;
};

export function Feed({ headline, crierUnread = 0, items, standings, me, onGo }: FeedProps) {
  const rest = headline ? items.filter((i) => i.text !== headline.title) : items;
  const isMe = (s: Standing) => s.you ?? s.merchant === me;
  const top = standings.slice(0, 3);
  const mine = standings.findIndex(isMe);
  const rows = mine > 2 ? [...top, standings[mine]] : top;
  return (
    <>
      <div className="a2-today__head"><h2>Around town</h2></div>
      {headline && <LeadStory headline={headline} unread={crierUnread} onOpen={() => onGo("crier")} />}
      {rest.length > 0 && (
        <Paper pad="tight">
          <Eyebrow>Lately</Eyebrow>
          <div className="a2-feed">
            {rest.slice(0, 3).map((it, i) => {
              const place = it.place ? resolvePlace(String(it.place)) : null;
              return (
                <div key={it.id ?? i} className="a2-feed__row" style={{ animationDelay: `${i * 50}ms`, cursor: place ? "pointer" : undefined }}
                     onClick={() => { if (place && place !== "town") onGo(place); }}>
                  {it.who && <Portrait name={it.who} src={portraitUrl(it.portrait)} size={30} />}
                  <p>{it.text}{it.day != null && <small>Day {it.day}</small>}</p>
                </div>
              );
            })}
          </div>
        </Paper>
      )}
      {rows.length > 0 && (
        <Paper pad="tight" onClick={() => onGo("guild")}>
          <Eyebrow>Standings</Eyebrow>
          <span className="a2-feed" style={{ display: "flex" }}>
            {rows.map((s) => {
              const place = s.pos ?? standings.indexOf(s) + 1;
              return (
                <span key={s.merchant} className={`a2-feed__row ${isMe(s) ? "is-you" : ""}`}>
                  <span className="a2-feed__place">{place}</span>
                  <Portrait name={s.merchant} src={portraitUrl(s.portrait)} size={30} />
                  <p>{s.merchant}{isMe(s) && <small>That's you</small>}</p>
                  <Price value={Math.round(s.net_worth)} />
                </span>
              );
            })}
          </span>
        </Paper>
      )}
    </>
  );
}
