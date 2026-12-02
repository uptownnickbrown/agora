/* Where each dressing piece hangs on a shopfront. Mirrors
   public/assets/shopkit/kit.json (the three fronts share one layout): x is the
   piece's centre, y its top (its bottom when `bottom`), w its width, all as
   fractions of the front image. Pieces painted before the kit (the peacock,
   the fountain) get spots of their own here. */

export interface Placement { x: number; y: number; w: number; bottom?: boolean; z: number; spot: string }

const P = (spot: string, z: number, x: number, y: number, w: number, _px: [number, number], bottom = false): Placement =>
  ({ spot, z, x, y, w, bottom });

export const PLACEMENTS: Record<string, Placement> = {
  awning_terracotta: P("awning", 6, 0.5, 0.595, 0.9, [1024, 188]),
  awning_green: P("awning", 6, 0.5, 0.595, 0.9, [1024, 188]),
  awning_gold: P("awning", 6, 0.5, 0.595, 0.9, [1024, 188]),
  awning_blue: P("awning", 6, 0.5, 0.595, 0.9, [1024, 188]),
  awning_striped: P("awning", 6, 0.5, 0.595, 0.9, [1024, 188]),
  bunting: P("eaves", 7, 0.5, 0.215, 0.74, [1024, 225]),
  sign_plain: P("sign", 8, 1.07, 0.35, 0.3, [512, 498]),
  sign_gilt: P("sign", 8, 1.07, 0.35, 0.3, [445, 512]),
  lantern: P("doorside", 9, 0.435, 0.64, 0.075, [225, 512]),
  window_box: P("sill", 8, 0.655, 0.915, 0.3, [484, 512], true),
  doormat: P("step", 4, 0.3, 0.998, 0.22, [512, 211], true),
  cat: P("pet", 10, 0.47, 0.99, 0.12, [302, 512], true),
  olive_tree: P("corner", 9, 0.94, 0.995, 0.2, [405, 512], true),
  weather_vane: P("roof", 3, 0.5, 0.045, 0.24, [451, 512], true),
  display_stand: P("pavement", 9, 0.67, 1.0, 0.3, [512, 508], true),
  cart: P("yard", 9, -0.12, 1.0, 0.34, [512, 490], true),
  bench: P("pavement", 9, 0.67, 1.0, 0.34, [1, 1], true),
  easel: P("pavement_left", 9, 0.12, 1.0, 0.14, [1, 1], true),
  peacock: P("strut", 11, 0.05, 0.995, 0.3, [1, 1], true),
  fountain: P("yard", 9, -0.1, 1.0, 0.3, [1, 1], true),
  fountain_small: P("yard", 9, -0.1, 1.0, 0.3, [1, 1], true),
  // the Market Wars banner hangs off the upper-left corner, mirroring the sign on the right
  banner_wars: P("banner", 8, -0.04, 0.285, 0.23, [303, 512]),
};

/* Pieces first painted as small icons (assets/cosmetics) that now have a proper painting in the kit: the kit's
   painting and kit.json's placement win over whatever the server remembers. */
/* the Market Wars banner (art pass 3) waits in shopkit/pending/ until the server's registry claims it as a layer; the
   fallback below finds it in either place, so the day it moves nothing here has to change */
const REPAINTED: Record<string, string> = { banner_wars: "/assets/shopkit/pending/banner_wars.webp", peacock: "/assets/shopkit/peacock.webp", fountain_small: "/assets/shopkit/fountain.webp", fountain: "/assets/shopkit/fountain.webp" };
const baseOf = (asset?: string | null) => asset?.split("/").pop()?.replace(/\.(png|webp)$/, "") ?? "";

/* What the server's kit says about each piece id (its painting, its spot),
   remembered so a bare id from /shop/front or /shops can be painted. */
const REG = new Map<string, { asset: string; place: Placement | null; onFront: boolean }>();

export function registerPieces(pieces: { id: string; asset: string; slot: string; onFront: boolean; place?: { x: number; y: number; w: number; anchor?: string; z?: number } | null }[]) {
  for (const p of pieces) {
    const base = baseOf(p.asset);
    const known = PLACEMENTS[base] ?? PLACEMENTS[p.id] ?? null;
    // the server's own placement wins for a piece the kit has no painting of; otherwise kit.json's
    const place: Placement | null = p.place && !(REPAINTED[base] || REPAINTED[p.id]) ? { x: p.place.x, y: p.place.y, w: p.place.w, bottom: p.place.anchor === "bottom", z: p.place.z ?? 9, spot: p.slot || p.id }
      : known ? { ...known, spot: p.slot || known.spot } : null;
    REG.set(p.id, { asset: p.asset, place, onFront: p.onFront });
  }
}

/** Asset path for a piece: the server's `asset` slot when it sends one, else by id. */
export function pieceArt(id: string, asset?: string | null): string {
  asset = asset || REG.get(id)?.asset;
  const repaint = REPAINTED[id] ?? REPAINTED[baseOf(asset)];
  if (repaint) return repaint;
  if (asset) {
    if (asset.startsWith("/")) return asset;
    if (/\.(png|webp)$/.test(asset)) return `/assets/${asset}`;
    // only the kit's own paintings (and the folk, the ranks) are webp; keepsakes drawn from an icon are png
    return `/assets/${asset}.${/^(cosmetics|ui|goods|events)\//.test(asset) ? "png" : "webp"}`;
  }
  if (id === "awning_striped") return "/assets/shopkit/awning_terracotta.webp";
  return `/assets/shopkit/${id}.webp`;
}

/** The placement for a piece id (or for the asset it wears). */
export function placementOf(id: string, asset?: string | null): Placement | null {
  const reg = REG.get(id);
  if (reg) return reg.onFront ? reg.place : null;
  if (PLACEMENTS[id]) return PLACEMENTS[id];
  const base = asset?.split("/").pop()?.replace(/\.(png|webp)$/, "");
  return (base && PLACEMENTS[base]) || null;
}

/** A kit painting that is not where it should be yet may still be waiting in the staging folder: try there once. */
export function kitArtFallback(e: { currentTarget: HTMLImageElement }) {
  const img = e.currentTarget, src = img.getAttribute("src") ?? "";
  if (img.dataset.fell) return;
  const staged = /\/assets\/shopkit\/pending\/([a-z_]+\.webp)$/.exec(src), m = /\/assets\/shopkit\/([a-z_]+\.webp)$/.exec(src);
  if (staged) { img.dataset.fell = "1"; img.src = `/assets/shopkit/${staged[1]}`; }
  else if (m) { img.dataset.fell = "1"; img.src = `/assets/shopkit/pending/${m[1]}`; }
  // a keepsake drawn from an icon may be painted in the other format: try that once, never leave a broken frame
  else if (/\.webp$/.test(src)) { img.dataset.fell = "1"; img.src = src.replace(/\.webp$/, ".png"); }
  else if (/\.png$/.test(src)) { img.dataset.fell = "1"; img.src = src.replace(/\.png$/, ".webp"); }
}

export const frontArt = (front: string) => `/assets/shopkit/${/^front_(base|fine|grand)$/.test(front) ? front : "front_base"}.webp`;

/** The spot a piece occupies, so two pieces never paint on the same hook. */
export const spotOf = (id: string, asset?: string | null) => placementOf(id, asset)?.spot ?? id;
