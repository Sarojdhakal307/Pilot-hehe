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
function onStrip(r: RunwayWorld, x: number, z: number): [along: number, across: number] {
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
