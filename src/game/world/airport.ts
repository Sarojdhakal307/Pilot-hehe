// A mapped airport: its pavement, buildings and stands in world metres, and the picture of its pavement
// that the ground shader draws lines and slabs from. Pure TypeScript (main thread, tile worker and tests).
// The data is cut out of OpenStreetMap by scripts/build-airport.mjs.
import type { Projection } from "../geo/projection";
import type { Buildings } from "../stream/features";
import { LAND } from "../stream/features";
import { CELLS, SIDE } from "../stream/tiles";
import { smoothstep } from "../core/math";
import { onStrip, runwayLevel } from "./runway";
import type { RunwayWorld } from "./world";
import data from "./airports/kathmandu.json";

/** x, z pairs. */
export type Line = Float64Array;
export type AirportBuildingKind = "terminal" | "tower" | "hangar" | "shed" | "block";
export interface AirportBuilding { kind: AirportBuildingKind; ring: Line; height: number; x: number; z: number }
export interface Stand { kind: "airliner" | "turboprop"; x: number; z: number; heading: number }
export interface Airport {
  boundary: Line;
  taxiways: Array<{ half: number; line: Line }>;
  aprons: Line[];
  roads: Line[];
  parking: Line[];
  buildings: AirportBuilding[];
  stands: Stand[];
  windsocks: Line;
}

/** Heights (m) where the map has none. Estimates: the real buildings were not measured. */
const HEIGHT: Record<AirportBuildingKind, number> = { terminal: 11, tower: 29, hangar: 13, shed: 10, block: 6.5 };
/** Half width of a taxiway the map gives no width for. */
const TAXI_HALF = 9;
const ROAD_HALF = 3.5;

export function kathmanduAirport(p: Projection): Airport {
  const [lon, lat] = data.origin;
  const line = (flat: number[]): Line => {
    const out = new Float64Array(flat.length);
    for (let i = 0; i < flat.length; i += 2) { const w = p.toWorld(lon + flat[i] / 1e6, lat + flat[i + 1] / 1e6); out[i] = w.x; out[i + 1] = w.z; }
    return out;
  };
  return {
    boundary: line(data.boundary),
    // a width of 0 means the map has none: lead-in lines on an apron, and minor taxiways
    taxiways: data.taxiways.map((t) => ({ half: t.width / 2 || TAXI_HALF, line: line(t.line) })),
    aprons: data.aprons.map(line), roads: data.roads.map(line), parking: data.parking.map(line),
    buildings: data.buildings.map((b) => {
      const kind = b.kind as AirportBuildingKind, at = line(b.at), h = "height" in b ? Number(b.height) : 0, levels = "levels" in b ? Number(b.levels) : 0;
      // the heights mapped for the terminals (3 and 5 m) leave out the upper floor
      return { kind, ring: line(b.ring), height: kind === "terminal" ? Math.max(h * 1.6, b.ring.length > 40 ? HEIGHT.terminal : 5) : h || levels * 3.3 || HEIGHT[kind], x: at[0], z: at[1] };
    }),
    stands: data.stands.map((s) => {
      const l = line(s.line), dx = l[2] - l[0], dz = l[3] - l[1];
      return { kind: s.kind as Stand["kind"], x: l[2], z: l[3], heading: Math.atan2(dx, -dz) };
    }),
    windsocks: line(data.windsocks),
  };
}

export function insideRing(r: Line, x: number, z: number): boolean {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    if (r[i + 1] > z !== r[j + 1] > z && x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) c = !c;
  }
  return c;
}

/** True when the airport draws this map building (its middle) with its own outline. */
export function replaces(a: Airport, x: number, z: number): boolean {
  return a.buildings.some((b) => Math.abs(b.x - x) < 3 && Math.abs(b.z - z) < 3);
}

/** Mown airfield: inside the fence and clear of the yards around buildings. */
export function isAirfield(a: Airport, x: number, z: number): boolean {
  return insideRing(a.boundary, x, z) && !a.buildings.some((b) => Math.hypot(b.x - x, b.z - z) < 70);
}

/** Coarsest tiles whose land cover is tidied inside the fence. */
export const AIRFIELD_ZOOM = 10;
interface TileAt { x: number; z: number; size: number }
function touches(a: Airport, t: TileAt): boolean {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < a.boundary.length; i += 2) { x0 = Math.min(x0, a.boundary[i]); x1 = Math.max(x1, a.boundary[i]); z0 = Math.min(z0, a.boundary[i + 1]); z1 = Math.max(z1, a.boundary[i + 1]); }
  return x1 > t.x && x0 < t.x + t.size && z1 > t.z && z0 < t.z + t.size;
}

/** Satellite land cover calls runways and dry grass "built-up" or fields: inside the fence it is mown grass. */
export function tidyCover(a: Airport, t: TileAt, cover: Uint8Array): void {
  if (!touches(a, t)) return;
  for (let j = 0; j <= CELLS; j++) for (let i = 0; i <= CELLS; i++) {
    const k = j * (CELLS + 1) + i, c = cover[k];
    if ((c === LAND.built || c === LAND.crop || c === LAND.bare) && isAirfield(a, t.x + (i / CELLS) * t.size, t.z + (j / CELLS) * t.size)) cover[k] = LAND.grass;
  }
}

/** Metres over which a levelled apron runs out into the natural ground. */
const APRON_MARGIN = 90;
/**
 * Levels the ground under the aprons: as high as the runway beside them. The elevation data is from before the newest
 * one was filled up, and tilts the others. Runs before gradeTile, which has the last word near the runway.
 */
export function levelAprons(a: Airport, r: RunwayWorld, t: TileAt & { heights: Float32Array }): void {
  const cell = t.size / CELLS, pad = Math.min(100, cell * 1.45), reach = pad + APRON_MARGIN + cell;
  const rings = a.aprons.filter((p) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); }
    return x1 + reach > t.x && x0 - reach < t.x + t.size && z1 + reach > t.z && z0 - reach < t.z + t.size;
  });
  if (!rings.length) return;
  for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
    const x = t.x + (i - 1) * cell, z = t.z + (j - 1) * cell;
    let d = Infinity;
    for (const p of rings) {
      if (insideRing(p, x, z)) { d = 0; break; }
      for (let k = 0, m = p.length - 2; k < p.length; m = k, k += 2) {
        const dx = p[k] - p[m], dz = p[k + 1] - p[m + 1], l = dx * dx + dz * dz, u = l ? Math.min(1, Math.max(0, ((x - p[m]) * dx + (z - p[m + 1]) * dz) / l)) : 0;
        d = Math.min(d, Math.hypot(x - p[m] - u * dx, z - p[m + 1] - u * dz));
      }
    }
    if (d >= pad + APRON_MARGIN) continue;
    const k = j * SIDE + i, level = runwayLevel(r, Math.min(r.length, Math.max(0, onStrip(r, x, z)[0])));
    t.heights[k] += (level - t.heights[k]) * (1 - smoothstep(0, APRON_MARGIN, d - pad));
  }
}

/** A tile's map buildings without the ones drawn with their own outline. */
export function withoutOutlined(a: Airport, t: TileAt, b: Buildings | null): Buildings | null {
  if (!b || !touches(a, t)) return b;
  const keep: number[] = [];
  for (let i = 0; i < b.at.length; i += 4) if (!replaces(a, t.x + b.at[i], t.z + b.at[i + 2])) keep.push(i);
  const pick = (s: Float32Array) => Float32Array.from(keep.flatMap((i) => [s[i], s[i + 1], s[i + 2], s[i + 3]]));
  return keep.length ? { at: pick(b.at), size: pick(b.size) } : null;
}

/** The same buildings plus small squares that fill the outlines, for the picture that roofs and shadows come from. */
export function outlineCells(a: Airport, t: TileAt, b: Buildings | null): Buildings | null {
  if (!touches(a, t)) return b;
  const at: number[] = [], size: number[] = [], step = 4;
  for (const o of a.buildings) {
    if (o.kind === "tower") { at.push(o.x - t.x, 0, o.z - t.z, 0); size.push(8, 8, o.height, 0.03); continue; }
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < o.ring.length; i += 2) { x0 = Math.min(x0, o.ring[i]); x1 = Math.max(x1, o.ring[i]); z0 = Math.min(z0, o.ring[i + 1]); z1 = Math.max(z1, o.ring[i + 1]); }
    if (x1 < t.x || x0 > t.x + t.size || z1 < t.z || z0 > t.z + t.size) continue;
    for (let z = z0 + step / 2; z < z1; z += step) for (let x = x0 + step / 2; x < x1; x += step) {
      if (insideRing(o.ring, x, z)) { at.push(x - t.x, 0, z - t.z, 0); size.push(step + 1, step + 1, o.height, o.kind === "terminal" ? 0.105 : 0.03); }
    }
  }
  if (!at.length) return b;
  const join = (p: Float32Array | undefined, q: number[]) => { const out = new Float32Array((p?.length ?? 0) + q.length); if (p) out.set(p); out.set(q, p?.length ?? 0); return out; };
  return { at: join(b?.at, at), size: join(b?.size, size) };
}

/** How far (m) from an edge or a line the picture can tell distances. */
export const PAVEMENT_REACH = 16;
export interface Pavement {
  /**
   * Four distances per pixel, 0..255 for -PAVEMENT_REACH..PAVEMENT_REACH metres: into the pavement, right of the
   * nearest taxi line, away from that line (without a side), and into concrete aprons.
   */
  data: Uint8Array;
  width: number; height: number;
  /** North-west corner and size in metres. */
  x: number; z: number; w: number; h: number;
}

/** metres: size of a pixel. Lines stay sharp when the picture is enlarged, because it holds distances. */
export function drawPavement(a: Airport, metres = 2): Pavement {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const all = [...a.taxiways.map((t) => t.line), ...a.aprons, ...a.parking, ...a.roads];
  for (const l of all) for (let i = 0; i < l.length; i += 2) { x0 = Math.min(x0, l[i]); x1 = Math.max(x1, l[i]); z0 = Math.min(z0, l[i + 1]); z1 = Math.max(z1, l[i + 1]); }
  const pad = 24;
  const W = Math.ceil((x1 - x0 + pad * 2) / metres), H = Math.ceil((z1 - z0 + pad * 2) / metres), ox = x0 - pad, oz = z0 - pad, n = W * H;
  const R = PAVEMENT_REACH, paved = new Float32Array(n).fill(-R), concrete = new Float32Array(n).fill(-R), away = new Float32Array(n).fill(R), side = new Float32Array(n).fill(R);
  /** Calls fn for the pixels within reach of a straight piece, with the distance to it and the offset to its right. */
  const along = (l: Line, closed: boolean, reach: number, fn: (i: number, d: number, right: number) => void) => {
    for (let k = closed ? 0 : 2; k < l.length; k += 2) {
      const j = k ? k - 2 : l.length - 2, ax = (l[j] - ox) / metres - 0.5, az = (l[j + 1] - oz) / metres - 0.5, bx = (l[k] - ox) / metres - 0.5, bz = (l[k + 1] - oz) / metres - 0.5;
      const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz), r = reach / metres + 1;
      if (!len) continue;
      const u1 = Math.min(W - 1, Math.floor(Math.max(ax, bx) + r)), v1 = Math.min(H - 1, Math.floor(Math.max(az, bz) + r));
      for (let v = Math.max(0, Math.ceil(Math.min(az, bz) - r)); v <= v1; v++) for (let u = Math.max(0, Math.ceil(Math.min(ax, bx) - r)); u <= u1; u++) {
        const t = Math.min(1, Math.max(0, ((u - ax) * dx + (v - az) * dz) / (len * len)));
        fn(v * W + u, Math.hypot(u - ax - t * dx, v - az - t * dz) * metres, (((v - az) * dx - (u - ax) * dz) / len) * metres);
      }
    }
  };
  const most = (d: Float32Array, i: number, v: number) => { if (v > d[i]) d[i] = v; };
  for (const t of a.taxiways) along(t.line, false, t.half + R, (i, d, right) => {
    most(paved, i, t.half - d);
    if (d < away[i]) { away[i] = d; side[i] = Math.max(-R, Math.min(R, right)); }
  });
  for (const l of a.roads) along(l, false, ROAD_HALF + R, (i, d) => most(paved, i, ROAD_HALF - d));
  const fill = (ring: Line, into: Float32Array[]) => {
    const own = new Map<number, number>();
    along(ring, true, R, (i, d) => own.set(i, Math.min(d, own.get(i) ?? R)));
    for (const [i, d] of own) if (!insideRing(ring, ox + ((i % W) + 0.5) * metres, oz + (Math.floor(i / W) + 0.5) * metres)) for (const f of into) most(f, i, -d);
    for (let v = 0; v < H; v++) {
      const z = oz + (v + 0.5) * metres, cuts: number[] = [];
      for (let k = 0, j = ring.length - 2; k < ring.length; j = k, k += 2) if (ring[k + 1] > z !== ring[j + 1] > z) cuts.push(((ring[j] - ring[k]) * (z - ring[k + 1])) / (ring[j + 1] - ring[k + 1]) + ring[k]);
      cuts.sort((p, q) => p - q);
      for (let c = 0; c + 1 < cuts.length; c += 2) for (let u = Math.max(0, Math.ceil((cuts[c] - ox) / metres - 0.5)); u <= Math.min(W - 1, (cuts[c + 1] - ox) / metres - 0.5); u++) for (const f of into) most(f, v * W + u, own.get(v * W + u) ?? R);
    }
  };
  for (const r of a.aprons) fill(r, [paved, concrete]);
  for (const r of a.parking) fill(r, [paved]);
  const out = new Uint8Array(n * 4), byte = (v: number) => Math.round((Math.max(-R, Math.min(R, v)) / R * 0.5 + 0.5) * 255);
  for (let i = 0; i < n; i++) { out[i * 4] = byte(paved[i]); out[i * 4 + 1] = byte(side[i]); out[i * 4 + 2] = byte(away[i]); out[i * 4 + 3] = byte(concrete[i]); }
  return { data: out, width: W, height: H, x: ox, z: oz, w: W * metres, h: H * metres };
}

/** Distance (m) into the pavement at a place; at most PAVEMENT_REACH, and the same below zero outside. */
export function pavedAt(p: Pavement, x: number, z: number): number {
  const u = Math.floor(((x - p.x) / p.w) * p.width), v = Math.floor(((z - p.z) / p.h) * p.height);
  return u < 0 || v < 0 || u >= p.width || v >= p.height ? -PAVEMENT_REACH : (p.data[(v * p.width + u) * 4] / 255 - 0.5) * 2 * PAVEMENT_REACH;
}
