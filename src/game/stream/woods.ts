// Where trees stand on a streamed tile. Pure TypeScript (worker and tests). The map knows which ground is
// wooded, not single trees: their places are made up, the same for every player.
import { hash2, valueNoise } from "../core/math";
import { LAND } from "./features";
import { CELLS, sampleTile } from "./tiles";
import type { PlacedTile } from "./protocol";

/** Blocks per tile side: each is drawn, thinned and culled on its own. */
export const WOOD_BLOCKS = 4;
/** One possible tree per square of this side (m). */
const SPACING = 11;
/** Share of those squares with a tree, per land class. */
const SHARE: Record<number, number> = { [LAND.forest]: 0.96, [LAND.grass]: 0.11, [LAND.crop]: 0.05, [LAND.built]: 0.16 };
const TREE_LINE = 4000;

export interface Woods {
  /** Per tree: x, y, z from the tile's corner, and size (0.4..1.2) plus 2 for a conifer. The first part of a block is an even sample of it. */
  at: Float32Array;
  /** First tree of each block, row by row, and the total. */
  start: Uint32Array;
}

export interface WoodGround {
  tile: PlacedTile;
  /** Land classes per vertex. */
  cover: Uint8Array;
  /** The pictures of drawMask and drawTown. */
  mask: Uint8Array | null;
  town: Uint8Array | null;
  /** Kept free of trees: runways and airfields, in world metres. */
  clear(x: number, z: number): boolean;
}

export function plantWoods(g: WoodGround): Woods | null {
  const { size, heights } = g.tile, n = Math.floor(size / SPACING), step = size / n, V = CELLS + 1, cell = size / CELLS;
  const blocks: number[][] = Array.from({ length: WOOD_BLOCKS ** 2 }, () => []);
  const maskSide = g.mask ? Math.sqrt(g.mask.length / 2) : 0, townSide = g.town ? Math.sqrt(g.town.length / 2) : 0;
  const ox = Math.round(g.tile.x / step), oz = Math.round(g.tile.z / step);
  const vertex = (v: number) => Math.min(CELLS, Math.max(0, Math.round(v)));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = ox + i, b = oz + j, r1 = hash2(a, b), r2 = hash2(a + 913, b - 71), r3 = hash2(a - 37, b + 5101);
    const u = (i + 0.08 + r1 * 0.84) / n, v = (j + 0.08 + r2 * 0.84) / n, wx = g.tile.x + u * size, wz = g.tile.z + v * size;
    // the class of a vertex nearby, so the edges of a wood are ragged instead of square
    const kind = g.cover[vertex(v * CELLS + (r1 - 0.5) * 0.9) * V + vertex(u * CELLS + (r2 - 0.5) * 0.9)];
    let share = SHARE[kind] ?? 0;
    // open ground has groves and hedges, and bare stretches between them
    if (share && kind !== LAND.forest) share *= 2.6 * Math.max(0, valueNoise(wx / 210, wz / 210) * 0.5 + 0.35);
    if (r3 >= share) continue;
    // not on roads, water or roofs (a mask value of 128 is the edge)
    if (g.mask) { const k = (Math.floor(v * maskSide) * maskSide + Math.floor(u * maskSide)) * 2; if (Math.max(g.mask[k], g.mask[k + 1]) > 104) continue; }
    if (g.town && g.town[(Math.floor(v * townSide) * townSide + Math.floor(u * townSide)) * 2] > 0) continue;
    const cx = u * CELLS, cz = v * CELLS, h = sampleTile(heights, cx, cz);
    if (h > TREE_LINE - r1 * 400) continue;
    const sx = sampleTile(heights, cx + 0.5, cz) - sampleTile(heights, cx - 0.5, cz), sz = sampleTile(heights, cx, cz + 0.5) - sampleTile(heights, cx, cz - 0.5);
    if (Math.hypot(sx, sz) > cell * 1.25) continue; // cliffs
    if (g.clear(wx, wz)) continue;
    const pine = h > 2500 + r1 * 500 || (h > 1000 && valueNoise(wx / 700 + 40, wz / 700) + (r2 - 0.5) * 0.5 > (kind === LAND.built ? 0.6 : 0.35));
    const big = 0.55 + hash2(a * 3 + 7, b * 7) * 0.65 - (kind === LAND.built ? 0.15 : 0);
    blocks[Math.floor(v * WOOD_BLOCKS) * WOOD_BLOCKS + Math.floor(u * WOOD_BLOCKS)].push(hash2(a + 77, b * 5 + 3), u * size, h - 0.4, v * size, big + (pine ? 2 : 0));
  }
  const total = blocks.reduce((s, b) => s + b.length / 5, 0);
  if (!total) return null;
  const at = new Float32Array(total * 4), start = new Uint32Array(blocks.length + 1);
  let k = 0;
  blocks.forEach((list, b) => {
    start[b] = k;
    const order = Array.from({ length: list.length / 5 }, (_, i) => i * 5).sort((p, q) => list[p] - list[q]);
    for (const o of order) {
      for (let c = 0; c < 4; c++) at[k * 4 + c] = list[o + 1 + c];
      k++;
    }
  });
  start[blocks.length] = k;
  return { at, start };
}
