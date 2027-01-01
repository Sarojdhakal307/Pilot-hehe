import type { Projection } from "../geo/projection";

/** What game rules need from any world's ground: where a place is, and how high it is there. */
export interface Ground {
  readonly projection: Projection;
  /** Terrain height (m) at a world position. */
  heightAt(x: number, z: number): number;
}

/** What physics needs on top: the surface normal for ground contact. */
export interface Surface extends Ground {
  /** Unit normal, written into out and returned. */
  normalAt<T extends { x: number; y: number; z: number }>(x: number, z: number, out: T, eps?: number): T;
}
