/* The Crier, the Guild Hall, leaderboards, the Traveling Merchant, the recap. */
import React, { useCallback, useEffect, useState } from "react";
import { api, PlayerState } from "../api";
import { Asset, Sparkline } from "./ui";

type Notify = (msg: string, error?: boolean) => void;

// Map a headline to the event painting it deserves.
function eventArt(title: string): string | null {
  const t = title.toLowerCase();
  if (/festival|lantern/.test(t)) return "events/festival";
  if (/drought|withers|blight/.test(t)) return "events/drought";
  if (/decree|ceiling|crown.*(price|bread)|repeal/.test(t)) return "events/decree";
  if (/traveling merchant|caravan/.test(t)) return "events/merchant";
  if (/charter/.test(t)) return "events/charter";
  if (/license|auction/.test(t)) return "events/auction";
  if (/smog|gray skies|soot|levy/.test(t)) return "events/gray_skies";
  if (/fishery|quota|fish/.test(t)) return "events/fishery_collapse";
  if (/tournament|market wars|war/.test(t)) return "events/market_wars";
  return null;
}

export function Recap({ wid }: { wid: string }) {
  const [recap, setRecap] = useState<any>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.get(`/worlds/${wid}/recap`).then(setRecap).catch((e) => setError(e.message));
  }, [wid]);
  if (error) return <div className="panel">{error}</div>;
  if (!recap) return <div className="panel">Binding your story…</div>;
  return (
    <div className="panel" style={{ maxWidth: 700, margin: "0 auto" }}>
      <div style={{ textAlign: "center" }}>
        <Asset slot="recap/laurel" glyph="🏛️" size={52} />
        <h2>Your Economic Story</h2>
        <div className="muted">{recap.merchant} · {recap.world_days} days in the Agora</div>
      </div>
      <Sparkline points={recap.net_worth_curve.map((p: any) => p.net_worth)}
                 width={620} height={120} />
      {recap.chapters.map((c: string, i: number) => (
        <p key={i} style={{ fontSize: 15 }}>{c}</p>
      ))}
      {recap.best_trade && (
        <div className="panel" style={{ padding: 10 }}>
          <b>Finest trade:</b> {recap.best_trade.good} — bought {recap.best_trade.bought_at},
          sold {recap.best_trade.sold_at} (+{recap.best_trade.gain})
        </div>
      )}
      <h3 style={{ marginTop: 12 }}>You proved you understand</h3>
      {recap.mastery_strongest.map((m: any) => (
        <div key={m.lo}>
          <Asset slot="ui/icon_medal" glyph="✅" size={14} /> {m.lo}{" "}
          <span className="muted">({m.pct}%)</span></div>
      ))}
      <h3 style={{ marginTop: 12 }}>Honors</h3>
      {recap.achievements.map((a: any) => (
        <span key={a.id} className="tag">
          <Asset slot={a.trophy ? "ui/icon_trophy" : "ui/icon_medal"}
                 glyph={a.trophy ? "🎣" : "🏅"} size={13} /> {a.name}
        </span>
      ))}
      <div className="muted" style={{ marginTop: 14, textAlign: "center",
                                      fontStyle: "italic" }}>
        "Buy low, sell high, and be kind to pigeons." — Prof. Pip
      </div>
    </div>
  );
}
