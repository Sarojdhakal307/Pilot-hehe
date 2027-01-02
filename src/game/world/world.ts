import type { FlatZone, TerrainHeader } from "../terrain/heightfield";
import { RUNWAYS, HIMALS } from "../himals/himals";
import type { RealAirport } from "../types";
import { DEG } from "../core/math";
import { gridProjection, type Projection } from "../geo/projection";

/** Lon/lat to world metres on a height file's own grid. Code that has a Ground uses ground.projection instead. */
export function geoToWorld(h: TerrainHeader, lon: number, lat: number): { x: number; z: number } {
  return gridProjection(h).toWorld(lon, lat);
}

export interface RunwayWorld {
  id: keyof typeof RUNWAYS | RealAirport;
  x: number;
  z: number;
  /** Radians, 0 = north (-z), clockwise. */
  heading: number;
  length: number;
  width: number;
  /** Height of the surface (at mid-length, when it slopes). */
  level: number;
  // real runways only (see runway.ts)
  name?: string;
  /** Heights along it: [metres from the end the heading starts at, metres above sea level]. */
  profile?: Array<[number, number]>;
  /** Metres from that end to the landing threshold. */
  displaced?: number;
  /** Metres over which the graded ground around it meets the natural slope. */
  margin?: number;
}

export function runwaysWorld(h: TerrainHeader): RunwayWorld[] {
  return (Object.keys(RUNWAYS) as Array<keyof typeof RUNWAYS>).map((id) => {
    const r = RUNWAYS[id];
    const p = geoToWorld(h, r.lon, r.lat);
    return { id, x: p.x, z: p.z, heading: r.heading * DEG, length: r.length, width: r.width, level: r.level };
  });
}

export function runwayZones(h: TerrainHeader): FlatZone[] {
  return runwaysWorld(h).map((r) => ({
    x: r.x, z: r.z, heading: r.heading, halfLength: r.length / 2 + 220, halfWidth: r.width / 2 + 90, level: r.level, margin: 420,
  }));
}

/** World-space unit vector for a compass heading (radians). North is -z. */
export function headingVector(heading: number): { x: number; z: number } {
  return { x: Math.sin(heading), z: -Math.cos(heading) };
}

/**
 * Line z = a*x + b roughly along the Himalayan crest (Dhaulagiri → Kanchenjunga), used to make
 * the Tibetan side arid and its snow line higher.
 */
export function crestLine(p: Projection, compression: number): { a: number; b: number } {
  const w = HIMALS.find((p) => p.id === "dhaulagiri")!, e = HIMALS.find((p) => p.id === "kanchenjunga")!;
  const p0 = p.toWorld(w.lon, w.lat), p1 = p.toWorld(e.lon, e.lat);
  const a = (p1.z - p0.z) / (p1.x - p0.x);
  return { a, b: p0.z - a * p0.x - 12000 / compression };
}
