/* Lab section: the cold open, every step, at phone and desktop widths. */
import React from "react";
import { Frame, shellUrl } from "./frames";

const STEPS: [string, string][] = [
  ["gate", "1. Pip at the gate"],
  ["face", "2. Name the shop, pick a face"],
  ["wagon", "3. The wagon rolls in"],
  ["guide", "4. Guided first sale (spotlight on the Market)"],
  ["cheer", "5. First coins land"],
  ["end", "6. Errands and the shop"],
];

export function ArrivalSection() {
  return (
    <>
      <div className="a2-lab__frames">
        {STEPS.map(([k, label]) => (
          <Frame key={k} label={`${label}, phone`} w={390} h={844} scale={0.6} src={shellUrl({ arrival: k, variant: "day" })} />
        ))}
      </div>
      <div className="a2-lab__frames" style={{ marginTop: 18 }}>
        <Frame label="Wagon, desktop" w={1280} h={800} scale={0.5} src={shellUrl({ arrival: "wagon", variant: "day" })} />
        <Frame label="The Market lesson after the grand opening, phone" w={390} h={844} scale={0.6} src={shellUrl({ arrival: "guide", late: 1, variant: "day" })} />
        <Frame label="Its last word, phone" w={390} h={844} scale={0.6} src={shellUrl({ arrival: "cheer", late: 1, variant: "day" })} />
        <Frame label="Guide, desktop" w={1280} h={800} scale={0.5} src={shellUrl({ arrival: "guide", variant: "day" })} />
        <Frame label="Name the shop on a short phone (Safari's real iPhone height)" w={390} h={664} scale={0.6} src={shellUrl({ arrival: "face", variant: "day" })} />
        <Frame label="Name the shop, 360 by 640" w={360} h={640} scale={0.6} src={shellUrl({ arrival: "face", variant: "day" })} />
        <Frame label="A tablet or narrow window: the phone layout in a centred column" w={820} h={1180} scale={0.4} src={shellUrl({ variant: "day", place: "market" })} />
      </div>
    </>
  );
}
