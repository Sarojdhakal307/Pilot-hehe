// Real runways: where they are, their length and their slope, and how the ground is shaped to carry
// them. Pure TypeScript (main thread, tile worker and tests).
import type { Projection } from "../geo/projection";
import type { PlacedTile } from "../stream/protocol";
import { CELLS, SIDE } from "../stream/tiles";
import { smoothstep } from "../core/math";
import type { RunwayWorld } from "./world";

interface RealRunway {
  id: RunwayWorld["id"];
  /** What the tower calls it, in the take-off direction. */
  name: string;
  /** Ends of the pavement, take-off end first: lon, lat. */
  from: [number, number];
  to: [number, number];
  length: number;
  width: number;
  /** Metres from the take-off end to the landing threshold, where it isn't at the end. */
  displaced?: number;
  /** Heights: [metres from the take-off end, metres above sea level]. */
  profile: Array<[number, number]>;
  /** Metres over which the graded ground runs out into the natural slope. */
  margin: number;
}

/**
 * Positions, lengths, widths and end elevations: OurAirports (public domain). Kathmandu climbs over
 * its first two kilometres and then levels off; the points in between are read from the map's own
 * elevation data. Lukla is used one way only: landing uphill (06), taking off downhill (24).
 *
 * The other airports: ends and lengths from the runways mapped in OpenStreetMap (Lumbini's from
 * OurAirports), heights fitted to the map's elevation data, widths published where known.
 */
export const REAL_RUNWAYS: RealRunway[] = [
  {
    id: "kathmandu", name: "Kathmandu runway 02", from: [85.35239, 27.68153], to: [85.364799, 27.7094], length: 3350, width: 45, displaced: 271,
    profile: [[0, 1311.5], [271, 1314.6], [2070, 1335], [2700, 1337], [3350, 1337.2]], margin: 220,
  },
  {
    id: "lukla", name: "Lukla runway 24", from: [86.731718, 27.688025], to: [86.727219, 27.685678], length: 527, width: 30,
    profile: [[0, 2845], [527, 2784]], margin: 60,
  },
  { id: "dhangadhi", name: "Dhangadhi runway 09", from: [80.574202, 28.75513], to: [80.592638, 28.755429], length: 1801, width: 30, profile: [[0, 187.4], [720, 188.2], [1801, 188.6]], margin: 150 },
  { id: "surkhet", name: "Surkhet runway 02", from: [81.63401, 28.580257], to: [81.637557, 28.5911], length: 1251, width: 30, profile: [[0, 669.9], [417, 675.7], [834, 681.6], [1251, 687.7]], margin: 120 },
  { id: "nepalgunj", name: "Nepalgunj runway 08", from: [81.657442, 28.10229], to: [81.674558, 28.104689], length: 1703, width: 30, profile: [[0, 155.5], [681, 156.6], [1703, 157.4]], margin: 150 },
  { id: "simikot", name: "Simikot runway 10", from: [81.815917, 29.971152], to: [81.82233, 29.969797], length: 637, width: 20, profile: [[0, 2978.1], [212, 2969.6], [425, 2963.7], [637, 2958.5]], margin: 60 },
  { id: "jumla", name: "Jumla runway 09", from: [82.189934, 29.274353], to: [82.196831, 29.274514], length: 670, width: 25, profile: [[0, 2367.3], [223, 2370.2], [447, 2373], [670, 2375.3]], margin: 80 },
  { id: "lumbini", name: "Lumbini runway 10", from: [83.395805, 27.506836], to: [83.425812, 27.502695], length: 3000, width: 45, profile: [[0, 102], [1200, 103.3], [1800, 104], [3000, 103.5]], margin: 200 },
  { id: "jomsom", name: "Jomsom runway 24", from: [83.726083, 28.782301], to: [83.719676, 28.778367], length: 763, width: 20, profile: [[0, 2735.8], [508, 2735.6], [763, 2737.3]], margin: 60 },
  {
    id: "pokhara", name: "Pokhara runway 12", from: [84.003392, 28.18864], to: [84.026377, 28.178938], length: 2500, width: 45,
    profile: [[0, 805.1], [500, 800], [1000, 794.2], [1500, 787.4], [2000, 779.5], [2500, 770.7]], margin: 200,
  },
  { id: "bharatpur", name: "Bharatpur runway 15", from: [84.425377, 27.681707], to: [84.431311, 27.6723], length: 1196, width: 30, profile: [[0, 208.1], [1196, 205.9]], margin: 150 },
  { id: "simara", name: "Simara runway 01", from: [84.978743, 27.154692], to: [84.981258, 27.165193], length: 1190, width: 30, profile: [[0, 125.3], [397, 128.1], [793, 131.3], [1190, 134.7]], margin: 150 },
  { id: "janakpur", name: "Janakpur runway 09", from: [85.91528, 26.708881], to: [85.928404, 26.708766], length: 1306, width: 30, profile: [[0, 71.4], [1306, 71.2]], margin: 150 },
  { id: "tumlingtar", name: "Tumlingtar runway 16", from: [87.191606, 27.320247], to: [87.197077, 27.309846], length: 1273, width: 30, profile: [[0, 402.9], [1273, 401.9]], margin: 100 },
  { id: "biratnagar", name: "Biratnagar runway 09", from: [87.256242, 26.482466], to: [87.271169, 26.481942], length: 1489, width: 30, profile: [[0, 73.6], [1489, 73.2]], margin: 150 },
  { id: "bhadrapur", name: "Bhadrapur runway 10", from: [88.071703, 26.572016], to: [88.08639, 26.569652], length: 1487, width: 30, profile: [[0, 96.1], [991, 94.2], [1487, 92.9]], margin: 150 },
];

export function realRunways(p: Projection): RunwayWorld[] {
  return REAL_RUNWAYS.map((r) => {
    const a = p.toWorld(...r.from), b = p.toWorld(...r.to);
    const w: RunwayWorld = {
      id: r.id, name: r.name, x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, heading: Math.atan2(b.x - a.x, a.z - b.z),
      length: r.length, width: r.width, level: 0, profile: r.profile, displaced: r.displaced, margin: r.margin,
    };
    w.level = runwayLevel(w, r.length / 2);
    return w;
  });
}

/** Height of the runway surface, metres from its take-off end. The end slopes carry on past the ends. */
export function runwayLevel(r: RunwayWorld, along: number): number {
  const p = r.profile;
  if (!p) return r.level;
  let i = 1;
  while (i < p.length - 1 && along > p[i][0]) i++;
  const [a, ha] = p[i - 1], [b, hb] = p[i];
  return ha + ((along - a) / (b - a)) * (hb - ha);
}

/** Metres from the take-off end and right of the centreline. */
export function onStrip(r: RunwayWorld, x: number, z: number): [along: number, across: number] {
  const s = Math.sin(r.heading), c = Math.cos(r.heading), dx = x - r.x, dz = z - r.z;
  return [dx * s - dz * c + r.length / 2, dx * c + dz * s];
}

/** 1 on the runway and up to pad metres around it, fading to 0 across its margin. */
export function stripWeight(r: RunwayWorld, x: number, z: number, pad: number): number {
  const [along, across] = onStrip(r, x, z), margin = r.margin ?? 0;
  const e = Math.max(-along, along - r.length, Math.abs(across) - r.width / 2) - pad;
  return e <= 0 ? 1 : e >= margin ? 0 : 1 - smoothstep(0, margin, e);
}

/**
 * Shapes a tile's ground to the runways on it. Every sample whose triangles touch a runway lies on its
 * surface, so the jet rolls on exactly what is drawn. Runways stay where they are in code, not in the
 * map data.
 */
export function gradeTile(t: PlacedTile, runways: RunwayWorld[]): void {
  const cell = t.size / CELLS, pad = Math.min(100, cell * 1.45);
  for (const r of runways) {
    const reach = Math.hypot(r.length / 2, r.width / 2) + (pad + (r.margin ?? 0)) * 1.5;
    if (t.x - cell > r.x + reach || t.z - cell > r.z + reach || t.x + t.size + cell < r.x - reach || t.z + t.size + cell < r.z - reach) continue;
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
      const x = t.x + (i - 1) * cell, z = t.z + (j - 1) * cell, w = stripWeight(r, x, z, pad);
      if (w <= 0) continue;
      const along = Math.min(r.length + pad, Math.max(-pad, onStrip(r, x, z)[0])), k = j * SIDE + i;
      t.heights[k] += (runwayLevel(r, along) - t.heights[k]) * w;
    }
  }
}
