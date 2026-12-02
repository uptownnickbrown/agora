/* The Honours: every achievement the game can give, in one case. Earned ones
   hang as gold seals with the day they were won and what came with them; the
   rest sit as dim seals with a hint (and how far along you are when the
   honour counts something). Trophy fish show as silhouettes until landed. */
import React, { useMemo, useState } from "react";
import { Empty, Meter, Paper, Seg, Tag, cx } from "../../../ui";
import { fx, haptic, sfx } from "../../../juice";
import type { Honour, HonoursCase, Wars } from "./finale";
import { useGame } from "../../store";
import { TitleShelf, titlesOf, type HeldTitle } from "./Titles";
import { LIGHTHOUSE_ICON } from "./Lighthouse";
import { Unreachable } from "./Guild";

/* Painted art for each honour (existing icons; a seal behind each). */
const ART: Record<string, string> = {
  traveling_merchant: "/assets/ui/icon_camel.png", first_trade: "/assets/ui/icon_handshake.png", cloth_baron: "/assets/goods/cloth.png",
  master_angler: "/assets/ui/icon_lifering.png", survived_drought: "/assets/ui/icon_windmill.png", arbitrage_artist: "/assets/ui/icon_scale.png",
  monopolist: "/assets/ui/icon_license.png", puzzle_week: "/assets/ui/icon_book.png", silver_tongue: "/assets/ui/icon_mask.png",
  harbour_steward: "/assets/ui/stamp_fish.png", market_wars_champion: "/assets/ui/icon_banner.png", wars_best_rush: "/assets/ui/bell.png",
  wars_best_forecaster: "/assets/ui/feather_3.png", wars_best_steward: "/assets/ui/stamp_fish.png",
  lighthouse_patron: LIGHTHOUSE_ICON, lighthouse_founder: LIGHTHOUSE_ICON,
};
const artOf = (h: Honour) => (h.art ? `/assets/${h.art}${/\.\w+$/.test(h.art) ? "" : ".webp"}` : ART[h.id] ?? "/assets/ui/icon_medal.png");

type Filter = "all" | "earned" | "open";
/** The count is reached but the Guild only hangs the seal at the close: it is yours, just not presented yet. */
const ready = (h: Honour) => !h.earned && !!h.progress && h.progress.have >= h.progress.need;

export function HonoursRoom({ data, error, reload, wars, extraTitles }: {
  data: HonoursCase | null | undefined; error: string | null; reload: () => void;
  /** the Market Wars, so a title won there hangs at the head of the case */
  wars?: Wars | null;
  /** titles from elsewhere in the Guild (the First Patron) */
  extraTitles?: HeldTitle[];
}) {
  const merchant = useGame((s) => s.state?.player.merchant ?? "You");
  const shop = useGame((s) => s.state?.player.shop_name ?? "");
  const titles = useMemo(() => [...(extraTitles ?? []), ...titlesOf(wars, { merchant, shop })], [wars, merchant, shop, extraTitles]);
  const [filter, setFilter] = useState<Filter>("all");
  const [look, setLook] = useState<string | null>(null);
  const sorted = useMemo(() => {
    const items = [...(data?.items ?? [])];
    // Earned first (newest first), then the ones you are closest to, then the rest; trophies last.
    const near = (h: Honour) => (h.progress ? Math.min(1, h.progress.have / h.progress.need) : 0);
    return items.sort((a, b) =>
      Number(b.earned || ready(b)) - Number(a.earned || ready(a))
      || Number(ready(b)) - Number(ready(a))
      || (a.earned && b.earned ? (b.day ?? 0) - (a.day ?? 0) : 0)
      || Number(a.kind === "trophy") - Number(b.kind === "trophy")
      || near(b) - near(a));
  }, [data]);

  if (data === undefined) return <div className="a2-gh-skel" style={{ height: 360 }} />;
  if (!data) return error ? <Unreachable onRetry={reload} />
    : <Empty art="/assets/ui/icon_trophy.png" title="The honours case is being carved">The Guild is still hanging the shelves. Every honour you earn meanwhile is kept, and it will be here when the case opens.</Empty>;

  // One count everywhere: what is in the case (honours and trophy fish together), whatever the server's own tally covers.
  const all = data.items.length || data.of;
  const got = data.items.length ? data.items.filter((h) => h.earned).length : data.earned;
  const shown = sorted.filter((h) => filter === "all" || (filter === "earned" ? h.earned || ready(h) : !h.earned && !ready(h)));
  const soon = data.items.filter(ready).length;
  const honours = data.items.filter((h) => h.kind === "honour");
  const trophies = data.items.filter((h) => h.kind === "trophy");
  const pick = (h: Honour, el: HTMLElement) => {
    setLook(look === h.id ? null : h.id);
    if (h.earned) { sfx.play("chime"); haptic("tap"); fx.burst({ at: el, n: 10 }); } else sfx.play("page");
  };

  return (
    <>
      <TitleShelf titles={titles} />
      <Paper tone="solid" className="a2-ho-head">
        <img src="/assets/ui/icon_trophy.png" alt="" />
        <div className="a2-grow">
          <h3>The honours case</h3>
          <p className="a2-gh__lede">{got === 0 ? "Nothing on the shelf yet. Every seal below says how to earn it." : got === all ? "Every seal is yours. The case has never looked so good." : `${got} of ${all} earned. Each one is worth renown when it lands.`}</p>
          <Meter value={got} max={Math.max(1, all)} tone="gold" label={`${got} of ${all} honours and trophies`} />
          <div className="a2-ho-counts"><span>{honours.filter((h) => h.earned).length} of {honours.length} honours</span><span>{trophies.filter((h) => h.earned).length} of {trophies.length} trophy fish</span></div>
        </div>
      </Paper>
      <Seg value={filter} onChange={setFilter} options={[{ id: "all", label: "All", count: all }, { id: "earned", label: "Earned", count: got + soon }, { id: "open", label: "To find", count: Math.max(0, all - got - soon) }]} />
      <ul className="a2-ho-grid">
        {shown.map((h, i) => (
          <li key={h.id}>
            <button type="button" className={cx("a2-ho-card", h.earned ? "is-earned" : ready(h) ? "is-ready" : "is-open", h.kind === "trophy" && "is-trophy", look === h.id && "is-look")}
                    style={{ animationDelay: `${Math.min(i, 14) * 35}ms` }} onClick={(e) => pick(h, e.currentTarget)} aria-expanded={look === h.id}>
              <span className="a2-ho-seal">
                {h.kind !== "trophy" && <img className="a2-ho-seal__wax" src={h.earned ? "/assets/ui/seal_gold.png" : "/assets/ui/seal_bronze.png"} alt="" />}
                <img className="a2-ho-seal__art" src={artOf(h)} alt="" />
              </span>
              <span className="a2-ho-card__txt">
                <b>{h.kind === "trophy" && !h.earned ? "A trophy fish" : h.name}</b>
                {h.earned
                  ? <small>Earned on day {h.day ?? "?"}{h.renown ? `, +${h.renown} renown` : ""}</small>
                  : ready(h) ? <small className="a2-ho-ready"><img src="/assets/ui/seal_gold.png" alt="" />Earned. The Guild presents it at tonight's close.</small>
                    : <small className="a2-ho-hint">{h.hint}</small>}
                {!h.earned && !ready(h) && h.progress && (
                  <span className="a2-ho-prog"><Meter value={Math.min(h.progress.have, h.progress.need)} max={h.progress.need} tone="gold" label={`${h.progress.have} of ${h.progress.need}`} /><i>{Math.min(h.progress.have, h.progress.need)}/{h.progress.need}</i></span>
                )}
                {look === h.id && (
                  <span className="a2-ho-more">
                    {h.reward && <Tag tone={h.reward.owned ? "forest" : "gold"}>{h.reward.owned ? `You own the ${h.reward.name}` : `Comes with the ${h.reward.name}`}</Tag>}
                    {!h.earned && h.renown > 0 && <Tag tone="gold">Worth {h.renown} renown</Tag>}
                    {h.earned && h.kind === "trophy" && <Tag tone="forest">On your wall</Tag>}
                  </span>
                )}
              </span>
              {h.reward && !look && <img className="a2-ho-reward" src={`/assets/cosmetics/${h.reward.id}.png`} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} />}
            </button>
          </li>
        ))}
        {!shown.length && <li className="a2-small" style={{ padding: 12 }}>{filter === "earned" ? "None yet. The first one is often Open for Business: make a trade." : "You have earned them all."}</li>}
      </ul>
    </>
  );
}
