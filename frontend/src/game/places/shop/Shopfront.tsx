/* A dressed shopfront: the front tier, every equipped piece hung where
   kit.json says, the shop's name lettered on the fascia, a monogram on the
   hanging sign and today's goods in the window. The box IS the front image
   (801x1024); signs, the vane and the cart hang outside it, so leave about a
   quarter of its width free on each side and an eighth above. */
import React from "react";
import { cx } from "../../../ui";
import { frontArt, pieceArt, placementOf } from "./kit";
import { goodIcon } from "./words";

export interface FrontPiece { id: string; asset?: string | null }

export function Shopfront({ front, pieces, name, goods, fresh, ghost, className, still, onClick, label }: {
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
  /** no idle sway (thumbnails, long rows) */
  still?: boolean;
  onClick?: () => void;
  label?: string;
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
  const size = text ? Math.min(5.4, 80 / (0.54 * Math.max(8, text.length))) : 5;
  const mono = text.replace(/^the\s+/i, "").charAt(0).toUpperCase();
  const Tag: any = onClick ? "button" : "div";
  return (
    <Tag className={cx("a2-front", still && "a2-front--still", onClick && "a2-front--tap", className)} onClick={onClick}
         aria-label={label} type={onClick ? "button" : undefined}>
      <img className="a2-front__img" src={frontArt(front)} alt="" draggable={false} />
      {text && <span className="a2-front__fascia"><span style={{ fontSize: `${size}cqw` }}>{text}</span></span>}
      {!!goods?.length && (
        <span className="a2-front__window">
          {goods.slice(0, 3).map((g) => <img key={g} src={goodIcon(g)} alt="" draggable={false} />)}
        </span>
      )}
      {shown.map((p) => {
        const pl = placementOf(p.id, p.asset)!;
        const style: React.CSSProperties = {
          left: `${(pl.x - pl.w / 2) * 100}%`, width: `${pl.w * 100}%`, zIndex: pl.z,
          ...(pl.bottom ? { bottom: `${(1 - pl.y) * 100}%` } : { top: `${pl.y * 100}%` }),
        };
        return (
          <span key={p.id} style={style}
                className={cx("a2-front__piece", `a2-front__piece--${pl.spot}`, fresh === p.id && "is-fresh", ghost === p.id && "is-ghost")}>
            <img src={pieceArt(p.id, p.asset)} alt="" draggable={false} />
            {sign?.id === p.id && mono && <b className={cx("a2-front__mono", p.id === "sign_gilt" && "a2-front__mono--gilt")}>{mono}</b>}
          </span>
        );
      })}
    </Tag>
  );
}

/** The street a shopfront stands on: sky, the far row, the kerb. Children are
    laid out along the kerb (one front, or a whole row of them). */
export function Street({ className, children, tall }: { className?: string; children?: React.ReactNode; tall?: boolean }) {
  return (
    <div className={cx("a2-street", tall && "a2-street--tall", className)}>
      <div className="a2-street__far" aria-hidden />
      <div className="a2-street__kerb" aria-hidden />
      {children}
    </div>
  );
}
