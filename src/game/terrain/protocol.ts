import type { FlatZone, TerrainHeader } from "./heightfield";

export type Vec3Tuple = [number, number, number];

export type WorkerRequest =
  | {
      type: "init";
      header: TerrainHeader;
      heights: Float32Array;
      water: Uint8Array;
      zones: FlatZone[];
      /** City discs (x, z, radius) where no trees are placed. */
      cities: Float32Array;
    }
  | { type: "chunk"; id: number; cx: number; cz: number; size: number; res: number; sun: Vec3Tuple; trees: number }
  | { type: "far"; id: number; step: number; pad: number; sun: Vec3Tuple };

export interface MeshPayload {
  id: number;
  /** Local positions (chunk) or world positions (far mesh). Grid vertices first, then skirt vertices. */
  positions: Float32Array;
  normals: Int8Array;
  /** Per vertex: ambient occlusion, sun visibility (0..255). */
  shade: Uint8Array;
}

export type WorkerResponse =
  | ({ type: "chunk"; trees: Float32Array | null; minY: number; maxY: number } & MeshPayload)
  | ({ type: "far"; cols: number; rows: number; originX: number; originZ: number } & MeshPayload);

/** Floats per tree instance: x, y, z, scale, variant. */
export const TREE_STRIDE = 5;
