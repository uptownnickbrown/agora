/* Lab section: the chest at every beat, Pip's perch in its corners, the repaint explained, badge pulses. */
import React from "react";
import { Frame, shellUrl } from "./frames";

const BEATS: [string, string][] = [
  ["crates", "1. Three crates land (tap to play it live)"],
  ["cratesShake", "2. Yours rattles"],
  ["cratesOpen", "3. The lid cracks and it pours"],
  ["cratesReveal", "4. The others open"],
  ["cratesStamp", "5. Day well spent"],
];

export function MomentsSection() {
  return (
    <>
      <div className="a2-lab__frames">
        {BEATS.map(([k, label]) => (
          <Frame key={k} label={`${label}, phone`} w={390} h={844} scale={0.6} src={shellUrl({ moment: k, variant: "day" })} />
        ))}
      </div>
      <div className="a2-lab__frames" style={{ marginTop: 18 }}>
        <Frame label="The morning page, desktop" w={1280} h={800} scale={0.5} src={shellUrl({ moment: "dawnPage", variant: "day" })} />
        <Frame label="The morning page, phone" w={390} h={844} scale={0.6} src={shellUrl({ moment: "dawnPage", variant: "day" })} />
        <Frame label="Chest opened, desktop" w={1280} h={800} scale={0.5} src={shellUrl({ moment: "cratesReveal", variant: "day" })} />
        <Frame label="Day well spent, desktop" w={1280} h={800} scale={0.5} src={shellUrl({ moment: "cratesStamp", variant: "day" })} />
        <Frame label="Pip explains the festival repaint, phone" w={390} h={844} scale={0.6} src={shellUrl({ variant: "festival", perch: "repaint" })} />
        <Frame label="Pip over a busy market screen, phone" w={390} h={844} scale={0.6} src={shellUrl({ place: "market", perch: "sale" })} />
      </div>
    </>
  );
}
