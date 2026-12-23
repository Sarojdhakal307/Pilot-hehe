// Where combat happens: arena centres and spawn points. Deterministic, so the browser and the
// server agree on spawns without sending them.
import type { TerrainHeader } from "../terrain/heightfield";
import type { StartLocation } from "../types";
import { geoToWorld } from "../world/world";

export interface Ground {
  readonly header: TerrainHeader;
  heightAt(x: number, z: number): number;
}

export interface Spawn {
  x: number;
  y: number;
  z: number;
  heading: number;
}

/** Arenas reuse the room's start location setting. */
export const ARENAS: Record<StartLocation, { name: string; lon: number; lat: number; axis: number }> = {
  "pokhara-air": { name: "Pokhara valley", lon: 83.99, lat: 28.25, axis: 0 },
  kathmandu: { name: "Kathmandu valley", lon: 85.33, lat: 27.71, axis: 0.6 },
  lukla: { name: "Dudh Koshi gorge", lon: 86.73, lat: 27.74, axis: 0.35 },
  "everest-air": { name: "Khumbu, Everest", lon: 86.86, lat: 27.95, axis: 1.2 },
};

export function arenaCenter(g: Ground, start: StartLocation): { x: number; z: number } {
  const a = ARENAS[start];
  return geoToWorld(g.header, a.lon, a.lat);
}

/** Lowest safe altitude for flying `ahead` metres along a heading from (x, z). */
export function safeAltitude(g: Ground, x: number, z: number, heading: number, ahead = 6000, margin = 450): number {
  const fx = Math.sin(heading), fz = -Math.cos(heading);
  let y = g.heightAt(x, z) + margin;
  for (let s = 0; s <= ahead; s += 300) {
    for (const side of [-700, 0, 700]) {
      y = Math.max(y, g.heightAt(x + fx * s - fz * side, z + fz * s + fx * side) + margin);
    }
  }
  return y;
}

/**
 * Player spawn. Co-op: a line-abreast flight on one side of the arena, facing in. Dogfight: evenly
 * spread on a ring, everyone facing the centre.
 */
export function arenaSpawn(g: Ground, start: StartLocation, index: number, mode: "coop" | "ffa"): Spawn {
  const c = arenaCenter(g, start);
  const axis = ARENAS[start].axis;
  if (mode === "coop") {
    const back = 7000;
    const bx = c.x - Math.sin(axis) * back, bz = c.z + Math.cos(axis) * back;
    // abreast: 0, +1, -1, +2, -2 … ×180 m across the heading
    const k = index % 8, off = (k % 2 === 0 ? -1 : 1) * Math.ceil(k / 2) * 180;
    const rx = Math.cos(axis), rz = Math.sin(axis);
    const x = bx + rx * off, z = bz + rz * off;
    return { x, y: safeAltitude(g, x, z, axis) + (k % 2) * 25, z, heading: axis };
  }
  const n = 8, k = index % n;
  const ang = axis + (k / n) * Math.PI * 2;
  const r = 5500;
  const x = c.x + Math.sin(ang) * r, z = c.z - Math.cos(ang) * r;
  const heading = Math.atan2(c.x - x, -(c.z - z));
  return { x, y: safeAltitude(g, x, z, heading), z, heading };
}

/** Bandit wave spawn: on the far side of the arena from the players, spread out, inbound. */
export function banditSpawn(g: Ground, start: StartLocation, index: number, count: number, wave: number): Spawn {
  const c = arenaCenter(g, start);
  const axis = ARENAS[start].axis + (wave % 2 ? 0.5 : -0.5);
  const dist = 9000 + (index % 3) * 900;
  const spread = (index - (count - 1) / 2) * 650;
  const fx = Math.sin(axis), fz = -Math.cos(axis);
  const x = c.x + fx * dist - fz * spread, z = c.z + fz * dist + fx * spread;
  const heading = Math.atan2(c.x - x, -(c.z - z));
  return { x, y: safeAltitude(g, x, z, heading) + 200 + (index % 2) * 150, z, heading };
}
