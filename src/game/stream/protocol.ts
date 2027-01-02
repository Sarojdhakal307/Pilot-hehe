import type { Buildings } from "./features";
import type { Vec3Tuple } from "../terrain/protocol";
import type { RunwayWorld } from "../world/world";


/** A tile's heights with its place in the world. */
export interface PlacedTile {
  heights: Float32Array;
  x: number;
  z: number;
  size: number;
}

/** One of a file's four tiles. */
export interface LoadedTile {
  heights: Float32Array;
  /** Land class per vertex, 65x65. */
  cover: Uint8Array;
  /** Distances to water (red) and paving (green), or null when the tile has neither. */
  mask: Uint8Array | null;
  buildings: Buildings | null;
  /** Roof heights and colours from above (see drawTown), or null without buildings. */
  town: Uint8Array | null;
}

export type TileRequest =
  | { type: "setup"; cities: Float32Array; runways: RunwayWorld[] }
  /** mask: pixels per side of the river and road pictures, town: of the roof pictures. x, z: the corner of the file's four tiles; size: the side of one. */
  | { type: "load"; id: number; url: string; quantum: number; x: number; z: number; size: number; zoom: number; mask: number; town: number }
  | { type: "cancel"; id: number }
  /** around: the parent tile first (when there is one), then coarser ancestors for shadows beyond the edge. */
  | { type: "build"; id: number; tile: PlacedTile; cover: Uint8Array; around: PlacedTile[]; hasParent: boolean; sun: Vec3Tuple; trees: number };

export type TileResponse =
  | { type: "loaded"; id: number; tiles: LoadedTile[] | null; bytes: number; aborted: boolean }
  | {
      type: "built"; id: number;
      /** Per vertex: height, and how far the parent tile's surface is above it (for blending between levels). */
      hm: Float32Array;
      normals: Int8Array;
      /** Per vertex: open sky, sunlight, permanent snow, water. */
      shade: Uint8Array;
      /** Per vertex: forest, crops, built-up, bare. */
      cover: Uint8Array;
      trees: Float32Array | null;
      minY: number; maxY: number;
    };
