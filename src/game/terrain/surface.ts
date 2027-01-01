import type { Projection } from "../geo/projection";

/** What game rules need from any world's ground: where a place is, and how high it is there. */
export interface Ground {
  readonly projection: Projection;
  /** Terrain height (m) at a world position. */
  heightAt(x: number, z: number): number;
}

/** What physics needs on top: the surface normal for ground contact. */
export interface Surface extends Ground {
  /** Runways here can slope, so ground contact is judged against the slope. */
  readonly sloped?: boolean;
  /** Unit normal, written into out and returned. */
  normalAt<T extends { x: number; y: number; z: number }>(x: number, z: number, out: T, eps?: number): T;
}

/** A whole world's ground, as the engine uses it. */
export interface Landscape extends Surface {
  /** The area to fly in, in world metres. */
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
  /** Height without fine detail. */
  baseHeight(x: number, z: number): number;
  /** 0 (dry) .. 1 (lake). */
  waterAt(x: number, z: number): number;
  inBounds(x: number, z: number, margin?: number): boolean;
}
