/* The place registry: ONE table for ids, names, where each place sits on the
   town painting, and how its scene header is cropped from that painting.

   Place ids are URL-visible (#/{worldId}/{place}) and must match /[a-z]+/.
   The component that renders a place is registered separately in
   game/places/index.tsx so this file stays pure data (no React imports). */

export type PlaceId =
  | "town" | "market" | "shop" | "workshop" | "docks" | "ring"
  | "roost" | "crier" | "guild" | "tavern" | "caravan" | "recap";

export type Hotspot = {
  /** centre of the building, as a fraction of the painting (x: width, y: height) */
  x: number; y: number;
  /** tap target half-size, as a fraction of the painting's WIDTH */
  r: number;
  /** where the name plaque sits (its centre), same units as x/y */
  lx: number; ly: number;
};

export type PlaceDef = {
  id: PlaceId;
  /** full name: scene titles, tooltips */
  name: string;
  /** short name: the plaque on the map */
  short: string;
  /** one line under the scene title */
  blurb: string;
  /** on the town map (undefined for places reached another way) */
  spot?: Hotspot;
  /** scene header crop: focal point on the painting and zoom (1 = painting width fits the band) */
  crop: { x: number; y: number; zoom: number; zoomWide?: number };
  /** a dedicated scene painting for the header (art/ASSETS.md, section 1);
      `y` is the focal height (0..1). Falls back to the town crop if missing. */
  scene?: { src: string; y: number; x?: number; aspect: number };
  /** old ids that should land here (v1 links, the tour, emails) */
  aliases?: string[];
};

const S169 = 900 / 1600;
const scene = (name: string, y = 0.38, x = 0.5) => ({ src: `/assets/scenes/${name}.webp`, y, x, aspect: S169 });

/* Hotspots were placed by eye on town/day.webp (1400x1738); every repaint
   keeps the same layout, so this one table serves all eight paintings. */
export const PLACES: PlaceDef[] = [
  {
    scene: scene("guild_hall", 0.4),
    id: "guild", name: "Guild Hall", short: "Guild Hall",
    blurb: "Rank, standings, licences and the Guild's books.",
    spot: { x: 0.535, y: 0.115, r: 0.115, lx: 0.535, ly: 0.218 },
    crop: { x: 0.535, y: 0.125, zoom: 2.0, zoomWide: 1.25 },
    aliases: ["boards"],
  },
  {
    scene: scene("roost", 0.42, 0.62),
    id: "roost", name: "Pip's Roost", short: "Pip's Roost",
    blurb: "Professor Pip's tower. Questions welcome, crumbs appreciated.",
    spot: { x: 0.865, y: 0.185, r: 0.095, lx: 0.848, ly: 0.345 },
    crop: { x: 0.84, y: 0.17, zoom: 2.0, zoomWide: 1.25 },
    aliases: ["study", "pip"],
  },
  {
    scene: scene("workshop", 0.4),
    id: "workshop", name: "Workshop & Fields", short: "Workshop",
    blurb: "Gather, craft, and put your works to work.",
    spot: { x: 0.285, y: 0.235, r: 0.115, lx: 0.2, ly: 0.322 },
    crop: { x: 0.24, y: 0.22, zoom: 2.0, zoomWide: 1.25 },
    aliases: ["work"],
  },
  {
    scene: scene("shop_row", 0.42),
    id: "shop", name: "Your Shop", short: "Your Shop",
    blurb: "Shelves, price tags and the passing trade.",
    spot: { x: 0.195, y: 0.49, r: 0.125, lx: 0.165, ly: 0.632 },
    crop: { x: 0.2, y: 0.5, zoom: 2.3, zoomWide: 1.3 },
  },
  {
    scene: scene("crier_press", 0.34, 0.6),
    id: "crier", name: "The Crier", short: "The Crier",
    blurb: "All the news that fits, and some that barely does.",
    spot: { x: 0.43, y: 0.43, r: 0.07, lx: 0.452, ly: 0.352 },
    crop: { x: 0.43, y: 0.43, zoom: 2.6, zoomWide: 1.4 },
  },
  {
    scene: scene("auction_ring", 0.34, 0.58),
    id: "ring", name: "The Auction Ring", short: "Auction Ring",
    blurb: "When the bell rings, the price starts falling.",
    spot: { x: 0.665, y: 0.45, r: 0.11, lx: 0.672, ly: 0.535 },
    crop: { x: 0.665, y: 0.44, zoom: 2.3, zoomWide: 1.3 },
    aliases: ["auction"],
  },
  {
    scene: scene("market_lane", 0.32),
    id: "market", name: "Market Square", short: "Market",
    blurb: "Everything the town is buying and selling today.",
    spot: { x: 0.485, y: 0.625, r: 0.14, lx: 0.487, ly: 0.722 },
    crop: { x: 0.485, y: 0.63, zoom: 2.1, zoomWide: 1.3 },
  },
  {
    scene: scene("caravan_camp", 0.4),
    id: "caravan", name: "Caravan Camp", short: "Caravan",
    blurb: "Travellers with deep purses and sharper tongues.",
    spot: { x: 0.9, y: 0.555, r: 0.095, lx: 0.885, ly: 0.632 },
    crop: { x: 0.88, y: 0.55, zoom: 2.4, zoomWide: 1.3 },
    aliases: ["merchant"],
  },
  {
    scene: scene("tavern", 0.4),
    id: "tavern", name: "The Tavern", short: "The Tavern",
    blurb: "Common Threads on the big table. One board a day.",
    spot: { x: 0.8, y: 0.74, r: 0.125, lx: 0.772, ly: 0.872 },   // a touch left: the lit lighthouse stands on the point to its right
    crop: { x: 0.8, y: 0.74, zoom: 2.2, zoomWide: 1.3 },
    aliases: ["puzzle"],
  },
  {
    scene: scene("docks_water", 0.36, 0.4),
    id: "docks", name: "The Docks", short: "The Docks",
    blurb: "Cast a line. The water belongs to everyone.",
    spot: { x: 0.36, y: 0.885, r: 0.14, lx: 0.3, ly: 0.912 },   // clear of the Today tray's rounded top, which overlaps the last 16px of the map
    crop: { x: 0.36, y: 0.88, zoom: 2.0, zoomWide: 1.25 },
  },
  {
    id: "recap", name: "Your Story", short: "Your Story",
    blurb: "Seven weeks, one merchant. How it went.",
    crop: { x: 0.5, y: 0.5, zoom: 1.4, zoomWide: 1.1 },
  },
];

export const TOWN: PlaceDef = {
  id: "town", name: "Agora", short: "Town", blurb: "",
  crop: { x: 0.5, y: 0.5, zoom: 1 },
};

const BY_ID = new Map<string, PlaceDef>([[TOWN.id, TOWN], ...PLACES.map((p) => [p.id, p] as [string, PlaceDef])]);
const ALIAS = new Map<string, PlaceId>();
for (const p of PLACES) for (const a of p.aliases ?? []) ALIAS.set(a, p.id);

export function placeDef(id: PlaceId): PlaceDef {
  return BY_ID.get(id) ?? TOWN;
}

/** Map anything from a URL (new id, v1 id, junk) to a real place. */
export function resolvePlace(raw: string | null | undefined): PlaceId {
  if (!raw) return "town";
  if (BY_ID.has(raw)) return raw as PlaceId;
  return ALIAS.get(raw) ?? "town";
}

/** The ten places painted on the map, in paint order (back to front). */
export const MAP_PLACES = PLACES.filter((p) => p.spot);

/** The five thumb-nav slots (bible section 9). "pip" opens Pip, not a place. */
export const NAV_SLOTS: { id: "town" | "market" | "shop" | "workshop" | "pip"; label: string; icon: string }[] = [
  { id: "town", label: "Town", icon: "/assets/ui/icon_globe.png" },
  { id: "market", label: "Market", icon: "/assets/places/market.png" },
  { id: "shop", label: "Shop", icon: "/assets/places/shop.png" },
  { id: "workshop", label: "Work", icon: "/assets/places/workshop.png" },
  { id: "pip", label: "Pip", icon: "/assets/pip/pip_idle.png" },
];

/** The eight paintings of the town. */
export const TOWN_VARIANTS = ["day", "dusk", "night", "rain", "festival", "drought", "smog", "tournament"] as const;
export type TownVariant = (typeof TOWN_VARIANTS)[number];

export const TOWN_ASPECT = 1738 / 1400; // height / width of every painting

/** The painting for a repaint. `lit`: the class has built and lit the lighthouse, and it stands on the point by the
    Tavern in every repaint from then on (same layout, one corner changed). */
export function townArt(variant: TownVariant, small = false, lit = false): string {
  return `/assets/town/${variant}${lit ? "_lit" : ""}${small ? "_sm" : ""}.webp`;
}
