// Streamed terrain tiles: addressing, decoding and height sampling. Pure TypeScript (main thread,
// worker and tests). Files are written by scripts/build-world.mjs.
import type { Projection } from "../geo/projection";

/** Cells per tile side, and samples per side stored (one extra sample around the edge, for normals). */
export const CELLS = 64;
export const SIDE = CELLS + 3;

/** The file layout this game reads. */
export const MAP_FORMAT = 3;

/** An inclusive range of tiles: x0, y0, x1, y1. */
export type TileRect = [number, number, number, number];

export interface WorldManifest {
  version: string;
  /** Layout of the map files (see MAP_FORMAT). */
  format: number;
  cells: number;
  /** Tiles of this zoom are never drawn: their children are the coarsest terrain. */
  rootZ: number;
  maxZ: number;
  /** Per zoom coarser than detail.z: the tiles whose four children exist as a file. */
  files: Record<string, TileRect>;
  /** Per zoom: metres per stored height unit. */
  quantum: Record<string, number>;
  /** The area with full detail: for each row of tiles of zoom z from y down, the first and last. */
  detail: { z: number; y: number; rows: Array<[number, number]> };
  peaks: Record<string, { lon: number; lat: number; height: number }>;
}

/** Where the whole Web Mercator square lies in the world. */
export interface TileFrame {
  x0: number;
  z0: number;
  /** Side of the zoom-0 tile in world metres. */
  size: number;
}

const MERCATOR_MAX_LAT = 85.0511287798066;

export function tileFrame(p: Projection): TileFrame {
  const a = p.toWorld(-180, MERCATOR_MAX_LAT), b = p.toWorld(180, MERCATOR_MAX_LAT);
  return { x0: a.x, z0: a.z, size: b.x - a.x };
}

export const tileSize = (f: TileFrame, z: number) => f.size / 2 ** z;
/** A number that identifies a tile (zoom up to 14). */
export const tileKey = (z: number, x: number, y: number) => (z * 16384 + x) * 16384 + y;

export function hasFile(m: WorldManifest, z: number, x: number, y: number): boolean {
  const d = m.detail;
  if (z >= d.z) {
    const up = 2 ** (z - d.z), row = d.rows[Math.floor(y / up) - d.y], c = Math.floor(x / up);
    return z < m.maxZ && !!row && c >= row[0] && c <= row[1];
  }
  const r = m.files[z];
  return !!r && x >= r[0] && y >= r[1] && x <= r[2] && y <= r[3];
}

/** Distance from a point to a tile's square, with the camera's height above ground as the third side. */
export function tileDistance(f: TileFrame, z: number, x: number, y: number, px: number, pz: number, alt: number): number {
  const s = tileSize(f, z), ox = f.x0 + x * s, oz = f.z0 + y * s;
  const dx = Math.max(ox - px, 0, px - ox - s), dz = Math.max(oz - pz, 0, pz - oz - s);
  return Math.hypot(dx, dz, alt);
}

/** Decodes an (ungzipped) file into the heights of its four tiles: NW, NE, SW, SE. */
export function decodeTiles(buf: Uint8Array, quantum: number): Float32Array[] {
  const out: Float32Array[] = [];
  let p = 0;
  for (let t = 0; t < 4; t++) {
    const H = new Float32Array(SIDE * SIDE);
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
      let v = 0, shift = 0, b: number;
      do {
        if (p >= buf.length) throw new Error("Terrain tile is cut short");
        b = buf[p++];
        v |= (b & 0x7f) << shift;
        shift += 7;
      } while (b & 0x80);
      const k = j * SIDE + i;
      let pred = 0;
      if (i && j) {
        const a = H[k - 1], c = H[k - SIDE];
        pred = Math.min(Math.max(a, c), Math.max(Math.min(a, c), a + c - H[k - SIDE - 1]));
      } else if (i) pred = H[k - 1];
      else if (j) pred = H[k - SIDE];
      H[k] = pred + ((v >>> 1) ^ -(v & 1));
    }
    out.push(H);
  }
  if (p !== buf.length) throw new Error("Terrain tile has the wrong length");
  // prediction works in whole units, so scale only once everything is decoded
  if (quantum !== 1) for (const H of out) for (let k = 0; k < H.length; k++) H[k] *= quantum;
  return out;
}

/** Height at (cx, cz) in cells from the tile's north-west corner, on exactly the triangles that are drawn. */
export function sampleTile(H: Float32Array, cx: number, cz: number): number {
  const x = Math.min(CELLS + 1, Math.max(-1, cx)) + 1, z = Math.min(CELLS + 1, Math.max(-1, cz)) + 1;
  const i = Math.min(SIDE - 2, Math.floor(x)), j = Math.min(SIDE - 2, Math.floor(z));
  const fx = x - i, fz = z - j, k = j * SIDE + i;
  const b = H[k + 1], c = H[k + SIDE];
  // the quad's diagonal runs from its north-east to its south-west corner
  if (fx + fz <= 1) return H[k] + (b - H[k]) * fx + (c - H[k]) * fz;
  const d = H[k + SIDE + 1];
  return d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
}
