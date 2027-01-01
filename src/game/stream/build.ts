// Turns one tile of heights into the vertex data of its mesh. Pure, so it can be tested.
import { CELLS, SIDE, sampleTile } from "./tiles";
import { LAND } from "./features";
import type { PlacedTile } from "./protocol";
import type { Vec3Tuple } from "../terrain/protocol";

const V = CELLS + 1;
/** Grid vertices first, then four skirt edges (same order as terrain/grid.ts). */
export const TILE_VERTICES = V * V + 4 * V;

export function placedSampler(tile: PlacedTile, around: PlacedTile[]): (x: number, z: number) => number {
  const all = [tile, ...around];
  return (x, z) => {
    let t = all[0];
    for (const c of all) { t = c; if (x >= c.x && z >= c.z && x <= c.x + c.size && z <= c.z + c.size) break; }
    return sampleTile(t.heights, ((x - t.x) / t.size) * CELLS, ((z - t.z) / t.size) * CELLS);
  };
}

const SHADOW_STEPS = 12;
function sunVisibility(at: (x: number, z: number) => number, x: number, y: number, z: number, sun: Vec3Tuple, first: number): number {
  const horiz = Math.hypot(sun[0], sun[2]);
  if (sun[1] <= 0.01) return 0;
  if (horiz < 1e-3) return 1;
  const dx = sun[0] / horiz, dz = sun[2] / horiz, tanE = sun[1] / horiz;
  let minS = 1, d = first;
  for (let k = 0; k < SHADOW_STEPS; k++) {
    const s = (y + 6 + d * tanE - at(x + dx * d, z + dz * d)) / d;
    if (s < minS) minS = s;
    if (minS < -0.04) return 0;
    d *= 1.65;
  }
  const t = Math.min(1, Math.max(0, (minS + 0.03) / 0.06));
  return t * t * (3 - 2 * t);
}

function ambientOcclusion(at: (x: number, z: number) => number, x: number, y: number, z: number): number {
  const a = 650, b = 2200;
  const avg = (at(x + a, z) + at(x - a, z) + at(x, z + a) + at(x, z - a) + at(x + b, z + b) + at(x - b, z - b) + at(x - b, z + b) + at(x + b, z - b)) / 8;
  return Math.min(1, Math.max(0.35, 0.86 + (y - avg) / 1100));
}

export interface TileMesh { hm: Float32Array; normals: Int8Array; shade: Uint8Array; cover: Uint8Array; minY: number; maxY: number }

export function buildTile(tile: PlacedTile, around: PlacedTile[], hasParent: boolean, sun: Vec3Tuple, classes?: Uint8Array): TileMesh {
  const H = tile.heights, cell = tile.size / CELLS;
  const hm = new Float32Array(TILE_VERTICES * 2), normals = new Int8Array(TILE_VERTICES * 3), shade = new Uint8Array(TILE_VERTICES * 4), cover = new Uint8Array(TILE_VERTICES * 4);
  const at = placedSampler(tile, around);
  const parent = hasParent ? around[0] : null;
  const first = Math.max(60, cell * 1.3);
  let minY = Infinity, maxY = -Infinity;
  for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
    const v = j * V + i, k = (j + 1) * SIDE + i + 1, h = H[k];
    const x = tile.x + i * cell, z = tile.z + j * cell;
    let up = 0;
    if (parent) up = sampleTile(parent.heights, ((x - parent.x) / parent.size) * CELLS, ((z - parent.z) / parent.size) * CELLS) - h;
    hm[v * 2] = h;
    hm[v * 2 + 1] = up;
    minY = Math.min(minY, h, h + up);
    maxY = Math.max(maxY, h, h + up);
    const nx = H[k - 1] - H[k + 1], ny = 2 * cell, nz = H[k - SIDE] - H[k + SIDE], len = Math.hypot(nx, ny, nz);
    normals[v * 3] = Math.round((nx / len) * 127);
    normals[v * 3 + 1] = Math.round((ny / len) * 127);
    normals[v * 3 + 2] = Math.round((nz / len) * 127);
    shade[v * 4] = Math.round(ambientOcclusion(at, x, h, z) * 255);
    shade[v * 4 + 1] = Math.round(sunVisibility(at, x, h, z, sun, first) * 255);
    const c = classes ? classes[v] : LAND.grass;
    if (c === LAND.snow) shade[v * 4 + 2] = 255;
    else if (c === LAND.water) shade[v * 4 + 3] = 255;
    else if (c !== LAND.grass) cover[v * 4 + c - 1] = 255; // forest, crop, built, bare
  }
  // skirts hide hairline cracks between tiles of different detail
  const depth = cell * 0.6 + 15;
  let s = V * V;
  const edge = (i: number, j: number) => {
    const v = j * V + i;
    hm[s * 2] = hm[v * 2] - depth;
    hm[s * 2 + 1] = hm[v * 2 + 1];
    normals.copyWithin(s * 3, v * 3, v * 3 + 3);
    shade.copyWithin(s * 4, v * 4, v * 4 + 4);
    cover.copyWithin(s * 4, v * 4, v * 4 + 4);
    s++;
  };
  for (let i = 0; i < V; i++) edge(i, 0);
  for (let i = 0; i < V; i++) edge(i, CELLS);
  for (let j = 0; j < V; j++) edge(0, j);
  for (let j = 0; j < V; j++) edge(CELLS, j);
  return { hm, normals, shade, cover, minY: minY - depth, maxY };
}
