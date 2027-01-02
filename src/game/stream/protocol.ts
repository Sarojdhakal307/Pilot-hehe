import type { Buildings } from "./features";
import type { Vec3Tuple } from "../terrain/protocol";
import type { RunwayWorld } from "../world/world";
import type { Woods } from "./woods";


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
  /** How many of them are the map file's own, the most visible first; the rest fill the gaps in a dense city. */
  main: number;
  /** Roof heights and colours from above (see drawTown), or null without buildings. */
  town: Uint8Array | null;
}

export type TileRequest =
  | { type: "setup"; runways: RunwayWorld[] }
  /** mask: pixels per side of the river and road pictures, town: of the roof pictures. x, z: the corner of the file's four tiles; size: the side of one. */
  | { type: "load"; id: number; url: string; quantum: number; x: number; z: number; size: number; zoom: number; mask: number; town: number;
      /** Files with the buildings the map has no room for, per tile (null: none). */
      extra: Array<string | null> }
  | { type: "cancel"; id: number }
  /** around: the parent tile first (when there is one), then coarser ancestors for shadows beyond the edge. */
  | { type: "build"; id: number; tile: PlacedTile; cover: Uint8Array; around: PlacedTile[]; hasParent: boolean; sun: Vec3Tuple }
  | { type: "plant"; id: number; tile: PlacedTile; cover: Uint8Array; mask: Uint8Array | null; town: Uint8Array | null };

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
      minY: number; maxY: number;
    }
  | { type: "planted"; id: number; woods: Woods | null };
