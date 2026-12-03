/* Titles: the few honours that are won against the whole class and can be
   held by one merchant (or one house) at a time. The three honours of the
   Market Wars, the Champion's banner, and the First Patron of the town.

   A title gets a plaque of its own, not a row in a list: the medal drops onto
   a strip of forest velvet, the name is set in gold, and "Copy share card"
   hands the holder something to paste where the class talks. The Wars room
   shows the plaques after the final bell, the Honours case keeps them at the
   head of the shelf, and the Patrons room uses one for the First Patron.
   Any screen may import <TitlePlaque/> and titlesOf(). */
import React, { useEffect, useRef } from "react";
import { Art, Btn } from "../../../ui";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { game, useGame } from "../../store";
import type { Wars, WarsHonour } from "./finale";
import { ordinal } from "./hooks";
import "./titles.css";

export interface HeldTitle {
  /** stable id: best_rush, best_forecaster, best_steward, champion, first_patron */
  key: string;
  title: string;
  eyebrow: string;
  /** who holds it, as the class sees them (never an email) */
  who: string;
  shop: string;
  /** what it was won with: "7 stars in a single rush" */
  line: string;
  art: string;
  /** a painting that fills the medal by itself (the Bell of the Wars trophy) instead of an icon on a gold disc */
  tall?: boolean;
  /** one more sentence for the share card */
  foot?: string;
}

const HONOUR_ART: Record<string, string> = { best_rush: "/assets/ui/bell.png", best_forecaster: "/assets/ui/feather_3.png", best_steward: "/assets/ui/stamp_fish.png" };
const one = (n: number, a: string, b: string) => `${n.toLocaleString()} ${n === 1 ? a : b}`;
export function honourLine(h: Pick<WarsHonour, "key" | "value" | "unit">): string {
  if (h.key === "best_rush") return `${one(h.value, "star", "stars")} in a single rush`;
  if (h.key === "best_forecaster") return `${one(h.value, "call", "calls")} right at Pip's Roost`;
  if (h.key === "best_steward") return `${one(h.value, "fish", "fish")} put back at the Docks`;
  return `${h.value.toLocaleString()} ${h.unit}`.trim();
}

/** The titles the viewer holds once the final bell has rung (nothing before it, nothing for a visitor). */
export function titlesOf(wars: Wars | null | undefined, me: { merchant: string; shop: string }): HeldTitle[] {
  const f = wars?.status === "over" ? wars.final : null;
  if (!f) return [];
  const mine = wars!.race.find((h) => h.you) ?? null;
  const foot = mine ? `House ${mine.short} finished ${ordinal(mine.pos)} of ${wars!.race.length} in the Market Wars.` : "The Market Wars, week 7.";
  const out: HeldTitle[] = [];
  if (f.won) {
    const shared = f.champions.length > 1;
    out.push({
      key: "champion", title: f.title || "Champion of the Market Wars", eyebrow: shared ? "A crown shared" : "Your house won the Market Wars",
      who: me.merchant, shop: me.shop, line: mine ? `House ${mine.short}, ${mine.score.toLocaleString()} points` : "The winning house",
      art: shared ? "/assets/rank/wars_shared.webp" : "/assets/rank/wars_champion.webp", tall: true,
      foot: shared ? `A dead heat: ${f.champions.map((c) => c.short).join(" and ")} share the banner.` : "The Market Wars Banner is ours for the rest of term.",
    });
  }
  for (const h of f.honours) {
    if (!h.you) continue;
    out.push({ key: h.key, title: h.title || h.label, eyebrow: "Honour of the Market Wars", who: h.merchant || me.merchant, shop: h.shop || me.shop, line: honourLine(h), art: HONOUR_ART[h.key] ?? "/assets/ui/icon_medal_gold.png", foot });
  }
  return out;
}

export function shareText(t: HeldTitle): string {
  return [t.title, `${t.who}${t.shop ? ` of ${t.shop}` : ""}: ${t.line}.`, t.foot].filter(Boolean).join("\n");
}

async function copy(t: HeldTitle) {
  const text = shareText(t);
  try {
    if (navigator.share && /Mobi|Android/i.test(navigator.userAgent)) { await navigator.share({ text }); return; }
    await navigator.clipboard?.writeText(text);
    game().notify({ message: "Copied. Paste it wherever your class talks.", tone: "good" });
  } catch { game().notify("Could not copy that. Long-press the plaque to copy it by hand.", true); }
}

const seenKey = (wid: string | null, key: string) => `a2_title_seen_${wid ?? "w"}_${key}`;

/** One title on its strip of velvet. The first time this device shows it, the medal drops with a fanfare. */
export function TitlePlaque({ t, i = 0, quiet }: { t: HeldTitle; i?: number; quiet?: boolean }) {
  const wid = useGame((s) => s.wid);
  const medal = useRef<HTMLSpanElement>(null);
  const fresh = useRef<boolean | null>(null);
  if (fresh.current == null) {
    let seen = true;
    try { seen = !!localStorage.getItem(seenKey(wid, t.key)); } catch { /* private window: no fanfare */ }
    fresh.current = !quiet && !seen;
  }
  useEffect(() => {
    if (!fresh.current) return;
    try { localStorage.setItem(seenKey(wid, t.key), "1"); } catch { /* private window */ }
    const wait = reducedMotion() ? 0 : 520 + i * 700;
    const timer = window.setTimeout(() => {
      if ((navigator as any).userActivation?.hasBeenActive !== false) { sfx.play(i === 0 ? "fanfare" : "star"); haptic("success"); }
      fx.burst({ at: medal.current, n: 16, kind: "spark", dist: 80 });
      if (i === 0 && !reducedMotion()) fx.confetti();
    }, wait);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className={`a2-ttl${fresh.current ? " is-fresh" : ""}${t.tall ? " is-tall" : ""}`} style={{ "--i": i } as React.CSSProperties} data-title={t.key}>
      <span className="a2-ttl__medal" ref={medal} aria-hidden="true">
        <i className="a2-ttl__ribbon" />
        <span className="a2-ttl__disc"><Art src={t.art} fallback={<img src="/assets/ui/icon_medal_gold.png" alt="" />} /></span>
      </span>
      <div className="a2-ttl__txt">
        <span className="a2-ttl__eyebrow">{t.eyebrow}</span>
        <h3>{t.title}</h3>
        <p><b>{t.who}</b>{t.line ? `, ${t.line}` : ""}</p>
        <Btn size="sm" variant="paper" onClick={() => { void copy(t); }} data-act="share-title">Copy share card</Btn>
      </div>
    </div>
  );
}

/** Every title the viewer holds, as a column of plaques. Draws nothing when there are none. */
export function TitleShelf({ titles, quiet }: { titles: HeldTitle[]; quiet?: boolean }) {
  if (!titles.length) return null;
  return <div className="a2-ttl-shelf" aria-label="Titles you hold">{titles.map((t, i) => <TitlePlaque key={t.key} t={t} i={i} quiet={quiet} />)}</div>;
}
