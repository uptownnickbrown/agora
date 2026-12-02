/* Small pieces the Ring's screens share: a face for anyone the server names,
   the row of stars, and the day's bells. */
import React from "react";
import { Portrait, cx } from "../../../ui";
import { portraitUrl } from "../../model";
import type { Bells, Who } from "./types";

/** Anyone the server names. Townsfolk are painted full-length, so their slot zooms to the head. */
export function Face({ who, size = 44, className }: { who: Who; size?: number; className?: string }) {
  const src = portraitUrl(who.portrait);
  if (src && who.portrait?.startsWith("folk/")) {
    return <span className={cx("a2-rc-face", className)} role="img" aria-label={who.name} style={{ width: size, height: size, backgroundImage: `url(${src})` }} />;
  }
  return <Portrait name={who.name} src={src} size={size} className={className} />;
}

export function Stars({ n, size = 34, play = true, className }: { n: number; size?: number; play?: boolean; className?: string }) {
  return (
    <span className={cx("a2-rc-stars", play && "is-in", className)} role="img" aria-label={`${n} of 3 stars for nerve`}>
      {[0, 1, 2].map((i) => <img key={i} src="/assets/fx/star.webp" alt="" width={size} height={size} className={i < n ? undefined : "is-off"} style={{ animationDelay: `${0.25 + i * 0.22}s` }} draggable={false} />)}
    </span>
  );
}

/** The day's bells, as bells: brass ones are still to ring, dull ones are rung. */
export function BellRow({ bells, size = 46 }: { bells: Bells; size?: number }) {
  const n = Math.max(bells.perDay, bells.used + bells.left, 1);
  const label = bells.left === 0 ? "No carts left to call today" : `${bells.left} of ${n} carts left to call today`;
  return (
    <span className="a2-rc-bells" role="img" aria-label={label}>
      {Array.from({ length: n }, (_, i) => {
        const rung = i < bells.used || i >= bells.used + bells.left;
        return <img key={i} src="/assets/ui/bell.png" alt="" width={size} height={size} draggable={false}
                    className={cx("a2-rc-bell", rung && "is-rung", i === bells.used && !rung && "is-next")} />;
      })}
    </span>
  );
}
