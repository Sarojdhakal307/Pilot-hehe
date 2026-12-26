/**
 * Paint registry: every livery a player can pick, plus the enemy force's. A paint is pure data
 * (colours, pattern, finish). The jet's shader draws it in the aircraft's own model space, so the
 * same paint works on every airframe and looks the same for every player in a room, on any quality
 * setting. Only the paint id (and an optional small set of clamped overrides) goes over the network.
 *
 * Adding a paint: give it a new id in PAINT_IDS (never rename or remove one: saved settings and
 * other players refer to them), an entry in PAINTS, and a swatch case in the hangar if it uses a
 * new pattern.
 */

/** Pattern drawn by the paint shader (values are shader constants: append, never renumber). */
export const Pattern = {
  Solid: 0, TwoTone: 1, Camo: 2, Splinter: 3, Tiger: 4, Digital: 5,
  Waves: 6, Chevron: 7, Blocks: 8, Carbon: 9, Brushed: 10, Circuit: 11,
  Mountains: 12, Dragon: 13, Flames: 14, Jungle: 15, Shards: 16, Tonal: 17,
} as const;
export type Pattern = (typeof Pattern)[keyof typeof Pattern];

export type PaintCollection = "classic" | "military" | "premium" | "signature" | "reward";
export const COLLECTIONS: Array<[PaintCollection, string]> = [["classic", "Classic"], ["military", "Military"], ["premium", "Premium"], ["signature", "Signature"], ["reward", "Earned"]];

export const SKIN_IDS = [
  // classic (the original nine, in their original order)
  "himal", "nepal", "woodland", "snow", "desert", "midnight", "tiger", "pixel", "gold",
  // military
  "phantom", "arctic", "ocean", "viper", "jungle", "urban",
  // premium
  "chrome", "carbon", "aurora", "titanium", "neon", "pearl",
  // signature
  "eagle", "dragon", "phoenix",
  // reward (earned with pilot levels; see progression/cosmetics.ts)
  "alpenglow", "glacier", "summit",
] as const;
export type SkinId = (typeof SKIN_IDS)[number];

export interface SkinDef {
  id: SkinId;
  name: string;
  pattern: Pattern;
  /** Primary, secondary and accent colour (how each is used depends on the pattern). */
  colors: [number, number, number];
  metalness: number;
  roughness: number;
  description?: string;
  collection?: PaintCollection;
  /** Short finish label for the hangar ("Matte", "Polished metal"...). */
  finish?: string;
  /** Pattern size multiplier (1 = the pattern's natural size, in metres on the airframe). */
  scale?: number;
  /** Deterministic pattern offset, so two paints with the same pattern never line up. */
  seed?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  /** Wear, chipping and bare-metal streaks, 0..1. */
  wear?: number;
  /** Dust, salt or dirt settling on upper surfaces: colour and amount 0..1. */
  grime?: [number, number];
  /** View-dependent colour shift (thin-film look), 0..1. Uses colours 1..3 as the palette. */
  iridescence?: number;
  /** Soft velvet-like rim highlight (pearl), 0..1. */
  sheen?: number;
  /** Glowing accents drawn by the pattern: colour and HDR intensity. */
  glow?: [number, number];
  /** Rudder colour, when it differs from the body (Nepal blue). */
  rudder?: number;
}

const D = (d: SkinDef): SkinDef => d;

export const SKINS: Record<SkinId, SkinDef> = {
  // ---- classic
  himal: D({ id: "himal", name: "Himal grey", collection: "classic", finish: "Satin metallic", pattern: Pattern.TwoTone,
    colors: [0x7f8a94, 0xaab4bc, 0x5d666e], metalness: 0.45, roughness: 0.42, clearcoat: 0.3, wear: 0.5, seed: 1,
    description: "Two-tone air-superiority grey: darker on top, lighter underneath." }),
  nepal: D({ id: "nepal", name: "Nepal colours", collection: "classic", finish: "Gloss lacquer", pattern: Pattern.TwoTone,
    colors: [0xb3122d, 0x0b3a8f, 0xe8e8e8], metalness: 0.3, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05, wear: 0.2, rudder: 0x003893, seed: 2,
    description: "Crimson upper surfaces, deep blue belly and a blue rudder under a deep clear lacquer." }),
  woodland: D({ id: "woodland", name: "Woodland", collection: "classic", finish: "Matte", pattern: Pattern.Camo,
    colors: [0x55603a, 0x3a3524, 0x7a7350], metalness: 0.1, roughness: 0.78, clearcoat: 0.05, wear: 0.6, grime: [0x4a4030, 0.12], seed: 3,
    description: "Olive, brown and khaki blotches, faded unevenly by sun and rain." }),
  snow: D({ id: "snow", name: "Snow splinter", collection: "classic", finish: "Semi-matte", pattern: Pattern.Splinter,
    colors: [0xdfe4ea, 0xa3acb6, 0x6b7580], metalness: 0.2, roughness: 0.6, clearcoat: 0.15, wear: 0.4, seed: 4,
    description: "Sharp white, light grey and slate splinters for high mountain ops." }),
  desert: D({ id: "desert", name: "Desert", collection: "classic", finish: "Matte", pattern: Pattern.Camo,
    colors: [0xc2a878, 0x8f6f45, 0xe0cfa4], metalness: 0.12, roughness: 0.74, clearcoat: 0.05, wear: 0.5, scale: 1.25, grime: [0xd2bb92, 0.32], seed: 5,
    description: "Sand, tan and cream, sun-faded with fine dust on the upper surfaces." }),
  midnight: D({ id: "midnight", name: "Midnight", collection: "classic", finish: "Gloss metallic", pattern: Pattern.Solid,
    colors: [0x15181c, 0x2a2e34, 0x15181c], metalness: 0.6, roughness: 0.22, clearcoat: 0.9, clearcoatRoughness: 0.04, wear: 0.3, seed: 6,
    description: "Near-black metallic with deep charcoal highlights and worn edges." }),
  tiger: D({ id: "tiger", name: "Tiger", collection: "classic", finish: "Satin", pattern: Pattern.Tiger,
    colors: [0xe07b18, 0x161412, 0xf2e6d0], metalness: 0.25, roughness: 0.45, clearcoat: 0.45, wear: 0.35, seed: 7,
    description: "Orange with organic black stripes that wrap the body and wings, cream belly." }),
  pixel: D({ id: "pixel", name: "Digital blue", collection: "classic", finish: "Semi-matte", pattern: Pattern.Digital,
    colors: [0x2c4a6e, 0x1a2a40, 0x6b8bb0], metalness: 0.2, roughness: 0.6, clearcoat: 0.15, wear: 0.35, seed: 8,
    description: "Crisp navy and steel-blue pixel camouflage at a fixed size on every airframe." }),
  gold: D({ id: "gold", name: "Champion gold", collection: "classic", finish: "Polished metal", pattern: Pattern.Solid,
    colors: [0xd4a63a, 0xe8c25a, 0xd4a63a], metalness: 0.95, roughness: 0.2, clearcoat: 0, wear: 0.12, seed: 9,
    description: "Polished gold with a faint microsurface: the trophy jet." }),
  // ---- military
  phantom: D({ id: "phantom", name: "Phantom", collection: "military", finish: "Low-gloss stealth", pattern: Pattern.Tonal,
    colors: [0x2a2d31, 0x3b3f45, 0x1c1e21], metalness: 0.2, roughness: 0.66, clearcoat: 0.04, wear: 0.3, seed: 10,
    description: "Charcoal and graphite panels in slightly different tones. Almost no shine." }),
  arctic: D({ id: "arctic", name: "Arctic ghost", collection: "military", finish: "Semi-matte", pattern: Pattern.Shards,
    colors: [0xeef2f6, 0x2b2f35, 0xb9c0c8], metalness: 0.15, roughness: 0.55, clearcoat: 0.2, wear: 0.25, seed: 11,
    description: "Big high-contrast shards of ice white, charcoal and light grey, with a frosty sparkle." }),
  ocean: D({ id: "ocean", name: "Ocean strike", collection: "military", finish: "Satin", pattern: Pattern.Waves,
    colors: [0x1f3350, 0x5d6b78, 0x3f6f9a], metalness: 0.3, roughness: 0.45, clearcoat: 0.35, wear: 0.4, grime: [0xe6edf2, 0.18], seed: 12,
    description: "Flowing naval bands of navy, ocean grey and steel blue, salt-streaked." }),
  viper: D({ id: "viper", name: "Crimson viper", collection: "military", finish: "Satin metallic", pattern: Pattern.Chevron,
    colors: [0x8e0f1c, 0x111214, 0xff3344], metalness: 0.5, roughness: 0.38, clearcoat: 0.5, wear: 0.25, seed: 13,
    description: "Deep crimson slashed with black chevrons and thin red edge lines." }),
  jungle: D({ id: "jungle", name: "Jungle hunter", collection: "military", finish: "Matte", pattern: Pattern.Jungle,
    colors: [0x3b4426, 0x243320, 0x4a3524], metalness: 0.08, roughness: 0.82, clearcoat: 0, wear: 0.7, grime: [0x3a2e20, 0.28], seed: 14,
    description: "Dense, swirling olive, forest green and earth brown, with dirt in the corners." }),
  urban: D({ id: "urban", name: "Urban shadow", collection: "military", finish: "Semi-matte", pattern: Pattern.Blocks,
    colors: [0x8c8e8f, 0x3c3e41, 0x16171a], metalness: 0.15, roughness: 0.6, clearcoat: 0.1, wear: 0.5, grime: [0x2a2a2a, 0.18], seed: 15,
    description: "Concrete grey, charcoal and black rectangles, like a city seen from above." }),
  // ---- premium
  chrome: D({ id: "chrome", name: "Liquid chrome", collection: "premium", finish: "Mirror metal", pattern: Pattern.Solid,
    colors: [0xe3e6ea, 0xf4f6f8, 0xe3e6ea], metalness: 1, roughness: 0.07, clearcoat: 0, wear: 0.04, seed: 16,
    description: "Polished silver that mirrors the sky, with just enough microsurface to look real." }),
  carbon: D({ id: "carbon", name: "Carbon X", collection: "premium", finish: "Resin gloss", pattern: Pattern.Carbon,
    colors: [0x141517, 0x34373c, 0x0b0b0c], metalness: 0.25, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.03, wear: 0.05, seed: 17,
    description: "Black and graphite twill weave whose fibres catch the light, under thick resin." }),
  aurora: D({ id: "aurora", name: "Aurora", collection: "premium", finish: "Iridescent gloss", pattern: Pattern.Solid,
    colors: [0x1b3a8c, 0x6a2c9e, 0x14a3a0], metalness: 0.7, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03, wear: 0, iridescence: 1, seed: 18,
    description: "Shifts from blue to purple to teal as you move around it, like a thin film of oil." }),
  titanium: D({ id: "titanium", name: "Titanium burn", collection: "premium", finish: "Brushed metal", pattern: Pattern.Brushed,
    colors: [0x9aa0a6, 0x3e5aa8, 0xb07a3a], metalness: 0.95, roughness: 0.32, clearcoat: 0, wear: 0.15, seed: 19,
    description: "Brushed titanium heat-tinted blue, purple and bronze toward the tail." }),
  neon: D({ id: "neon", name: "Neon pulse", collection: "premium", finish: "Satin + emissive", pattern: Pattern.Circuit,
    colors: [0x1d2024, 0x2a2e33, 0x00e5ff], metalness: 0.4, roughness: 0.4, clearcoat: 0.6, wear: 0.1, glow: [0x00e5ff, 2.2], seed: 20,
    description: "Dark graphite traced with thin cyan light lines that slowly pulse." }),
  pearl: D({ id: "pearl", name: "Pearl white", collection: "premium", finish: "Pearlescent lacquer", pattern: Pattern.Solid,
    colors: [0xf3ecdf, 0xf6d9e6, 0xd8e8f6], metalness: 0.1, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.04, wear: 0.05, iridescence: 0.3, sheen: 0.6, seed: 21,
    description: "Ivory white with soft pink and blue pearl highlights under layered lacquer." }),
  // ---- signature
  eagle: D({ id: "eagle", name: "Himalayan eagle", collection: "signature", finish: "Satin metallic", pattern: Pattern.Mountains,
    colors: [0xf2f5f8, 0x7fb6d9, 0x4f5a66], metalness: 0.35, roughness: 0.38, clearcoat: 0.45, wear: 0.2, seed: 22,
    description: "Snow white with slate Himalayan ridgelines and glacier-blue snowfields across the wings and body." }),
  dragon: D({ id: "dragon", name: "Golden dragon", collection: "signature", finish: "Black lacquer + gold", pattern: Pattern.Dragon,
    colors: [0x0d0d0f, 0xd4a63a, 0x8a6a1e], metalness: 0.3, roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.04, wear: 0.1, seed: 23,
    description: "Gloss black with a scaled golden dragon winding along the body and gold filigree on the wings." }),
  // ---- reward
  alpenglow: D({ id: "alpenglow", name: "Alpenglow", collection: "reward", finish: "Satin lacquer", pattern: Pattern.Mountains,
    colors: [0xf3d6c8, 0xd9586a, 0x5a3a52], metalness: 0.25, roughness: 0.36, clearcoat: 0.7, clearcoatRoughness: 0.06, wear: 0.12, seed: 25,
    description: "The pink of snow at sunset: rose ridgelines over warm white, plum shadows underneath." }),
  glacier: D({ id: "glacier", name: "Glacier", collection: "reward", finish: "Frosted satin", pattern: Pattern.Shards,
    colors: [0xd6ecf5, 0x5fa6c9, 0x24506b], metalness: 0.3, roughness: 0.48, clearcoat: 0.4, wear: 0.18, sheen: 0.3, seed: 26,
    description: "Cracked blue ice: pale serac white split by deep crevasse blue." }),
  summit: D({ id: "summit", name: "Summit", collection: "reward", finish: "Gloss + gold leaf", pattern: Pattern.TwoTone,
    colors: [0xf4f4f1, 0x1d2330, 0xc9a248], metalness: 0.4, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.04, wear: 0.06, rudder: 0xc9a248, seed: 27,
    description: "Snow white over midnight blue with a gold-leaf tail, for pilots who have flown the whole range." }),
  phoenix: D({ id: "phoenix", name: "Phoenix", collection: "signature", finish: "Satin metallic", pattern: Pattern.Flames,
    colors: [0x26282c, 0xffc53a, 0xd81e1e], metalness: 0.4, roughness: 0.38, clearcoat: 0.5, wear: 0.2, glow: [0xff8a2a, 0.6], seed: 24,
    description: "Charcoal swept with gold, orange and crimson flames that glow faintly at their roots." }),
};

/** The Black Talon (enemy) paints: never selectable, no national markings, no player colour. */
export const ENEMY_PAINTS = {
  talon: D({ id: "midnight", name: "Black Talon", pattern: Pattern.Splinter, colors: [0x3a3f46, 0x23272c, 0x4d535b], metalness: 0.35, roughness: 0.5, wear: 0.4, clearcoat: 0.15 }),
  leader: D({ id: "midnight", name: "Talon leader", pattern: Pattern.Solid, colors: [0x1b1d21, 0x1b1d21, 0x1b1d21], metalness: 0.6, roughness: 0.25, wear: 0.3, clearcoat: 0.6 }),
};

export function isSkin(v: unknown): v is SkinId {
  return typeof v === "string" && (SKIN_IDS as readonly string[]).includes(v);
}

/** The paint for an id, falling back to Himal grey for anything unknown. */
export function skinDef(id: unknown): SkinDef {
  return isSkin(id) ? SKINS[id] : SKINS.himal;
}

// ---------------------------------------------------------------- player customisation

/**
 * A player's tweaks on top of a curated paint. Every field is optional and clamped; colours are
 * 0xRRGGBB integers. This (not a material) is what is saved and sent to the room.
 */
export interface PaintMod {
  c1?: number;
  c2?: number;
  c3?: number;
  scale?: number;
  metal?: number;
  rough?: number;
  clear?: number;
  wear?: number;
  glow?: number;
}

export const MOD_LIMITS = {
  scale: [0.5, 2],
  metal: [0, 1],
  rough: [0.04, 1],
  clear: [0, 1],
  wear: [0, 1],
  glow: [0, 3],
} as const;

const num = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v * 1000) / 1000)) : undefined;
const col = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 0xffffff ? v : undefined;

/** Validates untrusted overrides (from storage or the network). Returns undefined when empty. */
export function sanitizeMod(v: unknown): PaintMod | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>, m: PaintMod = {};
  for (const k of ["c1", "c2", "c3"] as const) { const c = col(o[k]); if (c !== undefined) m[k] = c; }
  for (const k of Object.keys(MOD_LIMITS) as Array<keyof typeof MOD_LIMITS>) {
    const n = num(o[k], MOD_LIMITS[k][0], MOD_LIMITS[k][1]);
    if (n !== undefined) m[k] = n;
  }
  return Object.keys(m).length ? m : undefined;
}

/** The curated paint with a player's overrides applied (a new object; the registry is untouched). */
export function applyMod(def: SkinDef, mod: PaintMod | undefined): SkinDef {
  if (!mod) return def;
  return {
    ...def,
    colors: [mod.c1 ?? def.colors[0], mod.c2 ?? def.colors[1], mod.c3 ?? def.colors[2]],
    scale: mod.scale ?? def.scale,
    metalness: mod.metal ?? def.metalness,
    roughness: mod.rough ?? def.roughness,
    clearcoat: mod.clear ?? def.clearcoat,
    wear: mod.wear ?? def.wear,
    glow: def.glow && mod.glow !== undefined ? [def.glow[0], mod.glow] : def.glow,
  };
}

/** Stable short key for a paint + overrides (used to decide when a jet must be rebuilt). */
export function paintKey(id: SkinId, mod: PaintMod | undefined): string {
  if (!mod) return id;
  return `${id}~${Object.entries(mod).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}${v}`).join(",")}`;
}

/** Random but tasteful overrides for "randomize": a palette rotated around the colour wheel. */
export function randomMod(def: SkinDef, rnd: () => number = Math.random): PaintMod {
  const hsl = (h: number, s: number, l: number) => {
    const f = (n: number) => {
      const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l);
      return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    };
    return (f(0) << 16) | (f(8) << 8) | f(4);
  };
  const h = rnd(), s = 0.35 + rnd() * 0.5;
  return {
    c1: hsl(h, s, 0.3 + rnd() * 0.35),
    c2: hsl((h + 0.08 + rnd() * 0.12) % 1, s * 0.8, 0.15 + rnd() * 0.3),
    c3: hsl((h + 0.45 + rnd() * 0.1) % 1, s, 0.45 + rnd() * 0.3),
    scale: Math.round((0.8 + rnd() * 0.6) * 100) / 100,
    ...(def.glow ? { glow: def.glow[1] } : {}),
  };
}

/** Relative luminance 0..1 of a 0xRRGGBB colour (sRGB, approximate). */
export function luminance(c: number): number {
  const r = ((c >> 16) & 255) / 255, g = ((c >> 8) & 255) / 255, b = (c & 255) / 255;
  return 0.2126 * r * r + 0.7152 * g * g + 0.0722 * b * b;
}
