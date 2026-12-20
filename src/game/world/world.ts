import type { FlatZone, TerrainHeader } from "../terrain/heightfield";
import { RUNWAYS, HIMALS } from "../himals/himals";
import { DEG } from "../core/math";

export function geoToWorld(h: TerrainHeader, lon: number, lat: number): { x: number; z: number } {
  return { x: h.minX + ((lon - h.lonW) / h.dLon) * h.cell, z: h.minZ + ((h.latN - lat) / h.dLat) * h.cell };
}

export function worldToGeo(h: TerrainHeader, x: number, z: number): { lon: number; lat: number } {
  return { lon: h.lonW + ((x - h.minX) / h.cell) * h.dLon, lat: h.latN - ((z - h.minZ) / h.cell) * h.dLat };
}

export interface RunwayWorld {
  id: keyof typeof RUNWAYS;
  x: number;
  z: number;
  /** Radians, 0 = north (-z), clockwise. */
  heading: number;
  length: number;
  width: number;
  level: number;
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
export function crestLine(h: TerrainHeader): { a: number; b: number } {
  const w = HIMALS.find((p) => p.id === "dhaulagiri")!, e = HIMALS.find((p) => p.id === "kanchenjunga")!;
  const p0 = geoToWorld(h, w.lon, w.lat), p1 = geoToWorld(h, e.lon, e.lat);
  const a = (p1.z - p0.z) / (p1.x - p0.x);
  return { a, b: p0.z - a * p0.x - 4000 };
}
