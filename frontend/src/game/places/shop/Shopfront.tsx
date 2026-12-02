/* A dressed shopfront: the front tier, every equipped piece hung where
   kit.json says, the shop's name lettered on the fascia, a monogram on the
   hanging sign and today's goods in the window. The box IS the front image
   (801x1024); signs, the vane and the cart hang outside it, so a Plot leaves
   about a third of its width free on each side and a fifth above.

   It is alive unless `still`: the awning lifts, the sign creaks, the lantern
   flickers, the cat blinks, the vane turns and the chimney smokes. */
import React from "react";
import { Art, cx } from "../../../ui";
import { frontArt, pieceArt, placementOf, kitArtFallback } from "./kit";
import { goodIcon } from "./words";

export interface FrontPiece { id: string; asset?: string | null; /** 1 Fine (a brass trim), 2 Gilded (a gilt one) */ grade?: number }

/** The small mark a raised piece carries wherever it is listed: one brass pip for Fine, two gilt ones for Gilded. */
export function GradeMark({ grade, className }: { grade?: number | null; className?: string }) {
  if (!grade || grade < 1) return null;
  return <span className={cx("a2-grade", grade >= 2 ? "is-gilt" : "is-fine", className)} role="img" aria-label={grade >= 2 ? "Gilded" : "Fine"}><i />{grade >= 2 && <i />}</span>;
}

export function Shopfront({ front, pieces, name, goods, fresh, ghost, className, still, onClick, label, wipeFrom, wipeKey, lit }: {
  front: string;
  pieces: (FrontPiece | string)[];
  name?: string | null;
  /** up to three goods shown in the window */
  goods?: string[];
  /** a piece id that has just been put out: it drops in with a bounce */
  fresh?: string | null;
  /** a piece id being tried on but not owned yet: drawn with a soft glow */
  ghost?: string | null;
  className?: string;
  /** no idle life (thumbnails, long rows) */
  still?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  label?: string;
  /** the front this one replaces: it is wiped away left to right, showing the new one */
  wipeFrom?: string | null;
  /** bump to play the wipe again */
  wipeKey?: number;
  /** windows glow (an open shop on the Row, or after dark) */
  lit?: boolean;
}) {
  const list = pieces.map((p) => (typeof p === "string" ? { id: p } : p));
  // one piece per spot: the last one asked for wins (that is what "try on" means)
  const bySpot = new Map<string, FrontPiece>();
  for (const p of list) {
    const pl = placementOf(p.id, p.asset);
    if (pl) bySpot.set(pl.spot, p);
  }
  const shown = [...bySpot.values()];
  const sign = shown.find((p) => placementOf(p.id, p.asset)?.spot === "sign");
  const text = (name ?? "").trim();
  const size = text ? Math.min(7.4, 79 / (0.55 * Math.max(6, text.length))) : 6;
  const mono = text.replace(/^the\s+/i, "").charAt(0).toUpperCase();
  const Tag: any = onClick ? "button" : "div";
  return (
    <Tag className={cx("a2-front", still && "a2-front--still", onClick && "a2-front--tap", lit && "is-lit", className)} onClick={onClick}
         aria-label={label} type={onClick ? "button" : undefined} data-front={front}>
      <img className="a2-front__img" src={frontArt(front)} alt="" draggable={false} />
      {wipeFrom && wipeFrom !== front && (
        <span className="a2-front__was" key={`${wipeFrom}>${front}#${wipeKey ?? 0}`} aria-hidden>
          <img className="a2-front__img" src={frontArt(wipeFrom)} alt="" draggable={false} />
          <i />
        </span>
      )}
      {!still && <span className="a2-front__smoke" aria-hidden><i /><i /><i /></span>}
      <span className="a2-front__panes" aria-hidden><i /><i /></span>
      {text && <span className="a2-front__fascia"><span style={{ fontSize: `${size}cqw` }}>{text}</span></span>}
      {!!goods?.length && (
        <span className="a2-front__window">
          {goods.slice(0, 3).map((g) => <img key={g} src={goodIcon(g)} alt="" draggable={false} />)}
        </span>
      )}
      {shown.map((p) => {
        const pl = placementOf(p.id, p.asset)!;
        const art = pieceArt(p.id, p.asset);
        const style: React.CSSProperties = {
          left: `${(pl.x - pl.w / 2) * 100}%`, width: `${pl.w * 100}%`, zIndex: pl.z,
          ...(pl.bottom ? { bottom: `${(1 - pl.y) * 100}%` } : { top: `${pl.y * 100}%` }),
        };
        return (
          <span key={p.id} style={style} data-piece={p.id}
                className={cx("a2-front__piece", `a2-front__piece--${pl.spot}`, fresh === p.id && "is-fresh", ghost === p.id && "is-ghost", p.grade === 1 && "is-fine", (p.grade ?? 0) >= 2 && "is-gilt")}>
            <span className="a2-front__life">
              <img src={art} alt="" draggable={false} onError={kitArtFallback} />
              {(p.grade ?? 0) >= 2 && !still && <i className="a2-front__glint" aria-hidden />}
              {pl.spot === "doorside" && <i className="a2-front__glow" />}
              {/\/cat\.webp$/.test(art) && <i className="a2-front__lids" />}
              {sign?.id === p.id && mono && <b className={cx("a2-front__mono", /sign_gilt/.test(art) && "a2-front__mono--gilt")}>{mono}</b>}
            </span>
          </span>
        );
      })}
    </Tag>
  );
}

/** The street a shopfront stands on: sky, the far row, the kerb. Children are
    laid out along the kerb (one front, or a whole row of them). */
export function Street({ className, children, tall, night }: { className?: string; children?: React.ReactNode; tall?: boolean; night?: boolean }) {
  return (
    <div className={cx("a2-street", tall && "a2-street--tall", night && "a2-street--night", className)}>
      <div className="a2-street__far" aria-hidden />
      <div className="a2-street__kerb" aria-hidden />
      {children}
    </div>
  );
}

/** One shop's plot on the street: the front with room either side for what hangs
    off it, and the owner standing by the door post, under their own sign. */
export function Plot({ children, owner, ownerName, className }: {
  children: React.ReactNode;
  /** an avatar slot such as "avatars/a07" */
  owner?: string | null;
  ownerName?: string;
  className?: string;
}) {
  const full = owner && /^avatars\/a\d+$/.test(owner) ? `/assets/${owner}_full.webp` : null;
  return (
    <div className={cx("a2-plot", className)}>
      <div className="a2-plot__lot">
        {children}
        {full && (
          // the portraits are painted from the waist up, so the owner stands behind a crate of today's stock
          <span className="a2-plot__owner">
            <Art className="a2-plot__who" src={full} alt={ownerName ?? ""} />
            <img className="a2-plot__crate" src="/assets/ui/crate_1.png" alt="" draggable={false} />
          </span>
        )}
      </div>
    </div>
  );
}
