import type { Vec3Tuple } from "../terrain/protocol";

/** A tile's heights with its place in the world. */
export interface PlacedTile {
  heights: Float32Array;
  x: number;
  z: number;
  size: number;
}

export type TileRequest =
  | { type: "cities"; cities: Float32Array }
  | { type: "load"; id: number; url: string; quantum: number }
  | { type: "cancel"; id: number }
  /** around: the parent tile first (when there is one), then coarser ancestors for shadows beyond the edge. */
  | { type: "build"; id: number; tile: PlacedTile; around: PlacedTile[]; hasParent: boolean; sun: Vec3Tuple; trees: number };

export type TileResponse =
  | { type: "loaded"; id: number; tiles: Float32Array[] | null; bytes: number; aborted: boolean }
  | {
      type: "built"; id: number;
      /** Per vertex: height, and how far the parent tile's surface is above it (for blending between levels). */
      hm: Float32Array;
      normals: Int8Array;
      shade: Uint8Array;
      trees: Float32Array | null;
      minY: number; maxY: number;
    };
