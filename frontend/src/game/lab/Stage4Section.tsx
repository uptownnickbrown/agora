/* Lab section for stage 4: rewards that matter and the finale. Tap a card to play the moment here; the frames are
   live shells on the stage-4 fixtures (lab/stage4.ts) at true device widths. */
import React from "react";
import { Art, Eyebrow, Paper } from "../../ui";
import { Lighthouse } from "../town/Lighthouse";
import { Frame, shellUrl } from "./frames";

const CARDS: { key: string; title: string; note: string; art: string }[] = [
  { key: "dawn4", title: "Dawn in week seven, card by card", note: "The Wars race first, then the till (rush banked, rent as a line), the carts, the fund.", art: "/assets/events/market_wars.png" },
  { key: "dawn4Page", title: "The same morning as one page", note: "Every tile at once, the race on top.", art: "/assets/town/tournament_sm.webp" },
  { key: "dawnOpening", title: "The Wars open, the fund announced", note: "The rules, today's objective, and what the lighthouse would give.", art: "/assets/ui/icon_banner.png" },
  { key: "finalBellWon", title: "The final bell: your house wins", note: "Three tolls, six shields racing up their poles, the banner drops, the honours.", art: "/assets/rank/wars_champion.webp" },
  { key: "finalBellLost", title: "The final bell: another house wins", note: "The same race, then what your house did and what you put on the board.", art: "/assets/rank/house_quill.webp" },
  { key: "lampLit", title: "The night the lighthouse is lit", note: "The town goes dark, you light the lamp, the givers pass through the beam. You gave 400.", art: "/assets/events/lighthouse_lit.png" },
  { key: "lampLitFree", title: "The lamp, for someone who gave nothing", note: "It shines on your shop all the same.", art: "/assets/ui/lighthouse_lit.png" },
  { key: "cratesMarked", title: "Errand crates, marked", note: "Coppers, effort or renown: the kind is known, the amount is not.", art: "/assets/ui/crate_1.png" },
  { key: "cratesStock", title: "Errand crates with stock and a bell token", note: "A stock crate shows the good's own painting.", art: "/assets/ui/crate_3.png" },
  { key: "eventTax", title: "Crier Extra: a goods levy", note: "The decree painting, and what the levy does to this reader's four garments.", art: "/assets/events/decree.png" },
  { key: "eventBoom", title: "Crier Extra: buyers in town", note: "A boom is not a trade route: sell into it.", art: "/assets/events/merchant.png" },
  { key: "dawnFinal", title: "The morning after the final bell", note: "The ordinary morning that follows the scene.", art: "/assets/ui/icon_trophy.png" },
  { key: "chestToken", title: "Streak purse with a bell token", note: "Week four: the purse holds twice what it did, and a token rings out last.", art: "/assets/ui/bell.png" },
  { key: "chestFull", title: "Streak purse, bell rope full", note: "Three tokens held: the Guild keeps this one, and says so.", art: "/assets/ui/bell.png" },
  { key: "cratesToken", title: "Errand crates with a bell token", note: "Pick a crate; after the others show their hands the token rings.", art: "/assets/ui/crate_2.png" },
  { key: "cratesStillOpen", title: "Errands done, the day still open", note: "Each line on the ticket is a door, and Pip's call leads with the big button.", art: "/assets/ui/feather_2.png" },
  { key: "rankupTrader", title: "Rank up: Trader", note: "What it opens, one line at a time, and the bell token.", art: "/assets/rank/trader.webp" },
  { key: "rankupHawker", title: "Rank up: Hawker", note: "The first rank-up, and a way straight to the dressing room.", art: "/assets/rank/hawker.webp" },
  { key: "prestige", title: "Prestige star", note: "Past Magnate: a title, the Trophy Shelf, a token.", art: "/assets/rank/magnate.webp" },
];

export function Stage4Section({ play }: { play: (key: string) => void }) {
  return (
    <>
      <div className="a2-lab__moments">
        {CARDS.map((m) => (
          <Paper key={m.key} pad="flush" className="a2-lab__moment" onClick={() => play(m.key)}>
            <span className="a2-lab__momentart a2-lab__momentart--icon"><Art src={m.art} fallback={null} /></span>
            <span className="a2-lab__momenttext"><b>{m.title}</b><small>{m.note}</small></span>
          </Paper>
        ))}
      </div>
      <Eyebrow className="a2-lab__sub">The lighthouse, as the fund fills</Eyebrow>
      <div className="a2-row" style={{ gap: 18, alignItems: "flex-end", flexWrap: "wrap" }}>
        {[0, 20, 45, 64, 90, 100].map((p) => <figure key={p} style={{ margin: 0, textAlign: "center" }}><Lighthouse pct={p} size={56} /><figcaption className="a2-small">{p}%</figcaption></figure>)}
        <figure style={{ margin: 0, textAlign: "center" }}><Lighthouse pct={100} lit size={56} /><figcaption className="a2-small">Lit</figcaption></figure>
      </div>
      <Eyebrow className="a2-lab__sub">The hub in week seven: the race, the fund on the map, bells at the Ring</Eyebrow>
      <div className="a2-lab__frames">
        <Frame label="Phone, Wars day 3, fund at 64%" w={390} h={844} scale={0.6} src={shellUrl({ s4: 1, finale: "active", project: "open", variant: "tournament" })} />
        <Frame label="Phone, the fund's match day" w={390} h={844} scale={0.6} src={shellUrl({ s4: 1, project: "match", variant: "day" })} />
        <Frame label="Desktop, Wars day 3" w={1280} h={800} scale={0.5} src={shellUrl({ s4: 1, finale: "active", project: "open", variant: "tournament" })} />
        <Frame label="Phone, week six, the Wars soon" w={390} h={844} scale={0.6} src={shellUrl({ s4: 1, finale: "soon", project: "new", variant: "day" })} />
        <Frame label="Phone, the Wars over, lighthouse lit" w={390} h={844} scale={0.6} src={shellUrl({ s4: 1, finale: "over", project: "lit", variant: "night" })} />
        <Frame label="Phone, dawn page, week seven" w={390} h={844} scale={0.6} src={shellUrl({ s4: 1, moment: "dawn4Page", variant: "day" })} />
        <Frame label="Desktop, dawn page, final bell" w={1280} h={800} scale={0.5} src={shellUrl({ s4: 1, moment: "dawnFinalPage", variant: "day" })} />
      </div>
    </>
  );
}
