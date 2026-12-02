/* Lab section for stage 5: the phone's morning in three beats and the things the new economy puts on it. Tap a card
   to play the moment here; the frames are live shells on the stage-5 fixtures (lab/stage5.ts) at true device widths. */
import React from "react";
import { Art, Eyebrow, Paper } from "../../ui";
import { BrassPlaque } from "../moments/Dawn";
import { Frame, shellUrl } from "./frames";

const CARDS: { key: string; title: string; note: string; art: string }[] = [
  { key: "dawn5", title: "Dawn with the lease, the levy and a grand order", note: "Rent as 80 + 8% of the day's takings, the Crown's cut of the shelf, Mirela's order, the prize cart, a plaque of your own.", art: "/assets/places/shop.png" },
  { key: "dawn5Consign", title: "The morning after a consignment crate", note: "One takings figure (the same one the rent is billed on), tips said once, the supplier's share as its own line; two classmates passed, true ranks and one gap.", art: "/assets/ui/crate_3.png" },
  { key: "dawn5Ledger", title: "The night's ledger, as the server writes it", note: "Every line printed as sent, and the net under it: nothing worked out on the page.", art: "/assets/ui/coin.png" },
  { key: "dawn5Week", title: "The first morning of week five", note: "The opening card names the week, and the page leads with what it opens.", art: "/assets/goods/glowdye.png" },
  { key: "dawn5FinalDay", title: "The last day of the Market Wars", note: "The opening card says so, the button is the objective, and it goes to the shop.", art: "/assets/ui/icon_banner_wars.png" },
  { key: "dawn5FundFull", title: "Deadline day, read after the fund filled", note: "The tile says it is full, the last-call headline wears a stop press, and nothing offers a gift.", art: "/assets/ui/lighthouse_building.png" },
  { key: "dawn5FundShort", title: "The fund closes tonight, 470 short", note: "The fund leads the phone's Today tile, and the big button goes to the lighthouse room.", art: "/assets/ui/lighthouse_building.png" },
  { key: "dawn5FirstPatron", title: "The First Patron's title moved to you", note: "A brass plaque, and what the title is.", art: "/assets/ui/icon_medal_gold.png" },
  { key: "crates5", title: "The errand chest as a choice", note: "Coppers, a crate of bread or renown: three kinds, amounts hidden. Pick the bread.", art: "/assets/ui/crate_1.png" },
  { key: "crates5Kit", title: "A chest with a kit piece and a catch", note: "Sometimes the Guild puts something for the shop in a crate.", art: "/assets/ui/crate_2.png" },
  { key: "eventPatron", title: "Crier Extra: a First Patron", note: "What a plaque buys, and what it does not.", art: "/assets/ui/icon_medal_gold.png" },
  { key: "eventPrize", title: "Crier Extra: the prize cart", note: "One piece, one go a week.", art: "/assets/events/auction.png" },
];

export function Stage5Section({ play }: { play: (key: string) => void }) {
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
      <Eyebrow className="a2-lab__sub">Brass plaques</Eyebrow>
      <div className="a2-row" style={{ gap: 16, flexWrap: "wrap", alignItems: "center" }}>
        <BrassPlaque text="The Rosy Loaf Bench" />
        <BrassPlaque text="The Rosy Loaf Well" sub="First Patron of Agora" first />
        <BrassPlaque text="The Rosy Loaf Street Lamp" small />
      </div>
      <Eyebrow className="a2-lab__sub">The morning on a phone: three beats, then the town with a plaque on it</Eyebrow>
      <div className="a2-lab__frames">
        <Frame label="Phone, the lease and a grand order" w={390} h={844} scale={0.6} src={shellUrl({ s4: 1, moment: "dawn5", variant: "day" })} />
        <Frame label="Phone, after a consignment crate" w={390} h={844} scale={0.6} src={shellUrl({ s4: 1, moment: "dawn5Consign", variant: "day" })} />
        <Frame label="Phone, the server's ledger" w={390} h={844} scale={0.6} src={shellUrl({ s4: 1, moment: "dawn5Ledger", variant: "day" })} />
        <Frame label="Phone, week five opens" w={390} h={844} scale={0.6} src={shellUrl({ s4: 1, moment: "dawn5Week", variant: "day" })} />
        <Frame label="Short phone, the final day" w={360} h={640} scale={0.6} src={shellUrl({ s4: 1, moment: "dawn5FinalDay", variant: "tournament" })} />
        <Frame label="Phone, the fund filled since the bell" w={390} h={844} scale={0.6} src={shellUrl({ s4: 1, moment: "dawn5FundFull", variant: "day" })} />
        <Frame label="Phone, the fund closes tonight" w={390} h={844} scale={0.6} src={shellUrl({ s4: 1, moment: "dawn5FundShort", variant: "day" })} />
        <Frame label="Desktop, the same morning as tiles" w={1280} h={800} scale={0.5} src={shellUrl({ s4: 1, moment: "dawn5", variant: "day" })} />
        <Frame label="Phone, town with your plaque" w={390} h={844} scale={0.6} src={shellUrl({ s4: 1, patron: "mine", variant: "day" })} />
        <Frame label="Desktop, town, First Patron" w={1280} h={800} scale={0.5} src={shellUrl({ s4: 1, patron: "first", variant: "day" })} />
      </div>
    </>
  );
}
