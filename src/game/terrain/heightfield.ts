import { valueNoise, smoothstep } from "../core/math";
import { gridProjection, type Projection } from "../geo/projection";
import type { Landscape } from "./surface";

export interface TerrainHeader {
  cols: number;
  rows: number;
  /** Grid spacing in world metres. */
  cell: number;
  minX: number;
  minZ: number;
  lonW: number;
  latN: number;
  dLon: number;
  dLat: number;
  /** Horizontal map compression relative to the real world. */
  compression: number;
}

/** A rectangle the terrain is flattened to (runways). Angles in radians, 0 = north, clockwise. */
export interface FlatZone {
  x: number;
  z: number;
  heading: number;
  halfLength: number;
  halfWidth: number;
  level: number;
  margin: number;
}

/**
 * The terrain height function used by physics, mesh building (in the worker) and placement.
 * Catmull-Rom interpolation of the elevation grid plus deterministic detail noise, so the
 * surface the jet collides with is exactly the surface that is drawn.
 */
export class HeightField implements Landscape {
  readonly projection: Projection;
  readonly cols: number;
  readonly rows: number;
  readonly cell: number;
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;

  constructor(
    readonly header: TerrainHeader,
    readonly heights: Float32Array,
    readonly water: Uint8Array,
    readonly zones: FlatZone[] = [],
  ) {
    this.projection = gridProjection(header);
    this.cols = header.cols;
    this.rows = header.rows;
    this.cell = header.cell;
    this.minX = header.minX;
    this.minZ = header.minZ;
    this.maxX = header.minX + (header.cols - 1) * header.cell;
    this.maxZ = header.minZ + (header.rows - 1) * header.cell;
  }

  private raw(i: number, j: number): number {
    i = i < 0 ? 0 : i >= this.cols ? this.cols - 1 : i;
    j = j < 0 ? 0 : j >= this.rows ? this.rows - 1 : j;
    return this.heights[j * this.cols + i];
  }

  /** Smooth interpolated grid height (no detail). */
  baseHeight(x: number, z: number): number {
    const gx = (x - this.minX) / this.cell, gz = (z - this.minZ) / this.cell;
    const i = Math.floor(gx), j = Math.floor(gz);
    const tx = gx - i, tz = gz - j;
    // Catmull-Rom weights
    const tx2 = tx * tx, tx3 = tx2 * tx, tz2 = tz * tz, tz3 = tz2 * tz;
    const wx0 = -0.5 * tx3 + tx2 - 0.5 * tx, wx1 = 1.5 * tx3 - 2.5 * tx2 + 1;
    const wx2 = -1.5 * tx3 + 2 * tx2 + 0.5 * tx, wx3 = 0.5 * tx3 - 0.5 * tx2;
    const wz0 = -0.5 * tz3 + tz2 - 0.5 * tz, wz1 = 1.5 * tz3 - 2.5 * tz2 + 1;
    const wz2 = -1.5 * tz3 + 2 * tz2 + 0.5 * tz, wz3 = 0.5 * tz3 - 0.5 * tz2;
    let h = 0;
    for (let r = 0; r < 4; r++) {
      const jj = j - 1 + r;
      const row = wx0 * this.raw(i - 1, jj) + wx1 * this.raw(i, jj) + wx2 * this.raw(i + 1, jj) + wx3 * this.raw(i + 2, jj);
      h += row * (r === 0 ? wz0 : r === 1 ? wz1 : r === 2 ? wz2 : wz3);
    }
    return h;
  }

  /** 0 (dry) .. 1 (lake); rivers in between. Bilinear. */
  waterAt(x: number, z: number): number {
    const gx = (x - this.minX) / this.cell, gz = (z - this.minZ) / this.cell;
    const i = Math.floor(gx), j = Math.floor(gz);
    const fx = gx - i, fz = gz - j;
    if (i < 0 || j < 0 || i >= this.cols - 1 || j >= this.rows - 1) return 0;
    const k = j * this.cols + i, w = this.water;
    const a = w[k], b = w[k + 1], c = w[k + this.cols], d = w[k + this.cols + 1];
    return ((a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz) / 255;
  }

  /** 1 inside a flat zone, fading to 0 across its margin. */
  flatness(x: number, z: number): number {
    let f = 0;
    for (const zn of this.zones) {
      const dx = x - zn.x, dz = z - zn.z;
      const s = Math.sin(zn.heading), c = Math.cos(zn.heading);
      const along = Math.abs(dx * s - dz * c), across = Math.abs(dx * c + dz * s);
      const ea = along - zn.halfLength, ec = across - zn.halfWidth;
      const e = Math.max(ea, ec);
      if (e < zn.margin) f = Math.max(f, 1 - smoothstep(0, zn.margin, e));
    }
    return f;
  }

  /** Final terrain height at a world position. */
  heightAt(x: number, z: number): number {
    const base = this.baseHeight(x, z);
    let amp = smoothstep(120, 1100, base);
    if (amp <= 0) return base;
    const flat = this.zones.length ? this.flatness(x, z) : 0;
    if (flat >= 1) return base;
    const wtr = this.waterAt(x, z);
    amp *= (1 - flat) * (1 - Math.min(1, wtr * 1.6));
    if (amp <= 0) return base;
    const n = valueNoise(x / 430, z / 430) * 24 + valueNoise(x / 140 + 17.3, z / 140 - 9.1) * 7;
    return base + n * amp;
  }

  /** Unit normal via central differences. Writes into out and returns it. */
  normalAt<T extends { x: number; y: number; z: number }>(x: number, z: number, out: T, eps = 6): T {
    const hl = this.heightAt(x - eps, z), hr = this.heightAt(x + eps, z);
    const hd = this.heightAt(x, z - eps), hu = this.heightAt(x, z + eps);
    const nx = hl - hr, ny = 2 * eps, nz = hd - hu;
    const len = Math.hypot(nx, ny, nz);
    out.x = nx / len; out.y = ny / len; out.z = nz / len;
    return out;
  }

  inBounds(x: number, z: number, margin = 0): boolean {
    return x > this.minX + margin && x < this.maxX - margin && z > this.minZ + margin && z < this.maxZ - margin;
  }
}

/** Flattens grid cells under each zone (with a smooth margin). Mutates heights. */
export function applyFlatZones(header: TerrainHeader, heights: Float32Array, zones: FlatZone[]): void {
  const { cols, rows, cell, minX, minZ } = header;
  for (const zn of zones) {
    const reach = Math.hypot(zn.halfLength, zn.halfWidth) + zn.margin;
    const i0 = Math.max(0, Math.floor((zn.x - reach - minX) / cell)), i1 = Math.min(cols - 1, Math.ceil((zn.x + reach - minX) / cell));
    const j0 = Math.max(0, Math.floor((zn.z - reach - minZ) / cell)), j1 = Math.min(rows - 1, Math.ceil((zn.z + reach - minZ) / cell));
    const s = Math.sin(zn.heading), c = Math.cos(zn.heading);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = minX + i * cell - zn.x, dz = minZ + j * cell - zn.z;
        const along = Math.abs(dx * s - dz * c), across = Math.abs(dx * c + dz * s);
        // pad by two cells so the cubic interpolation is exactly flat on the zone itself
        const e = Math.max(along - zn.halfLength - cell * 2, across - zn.halfWidth - cell * 2);
        if (e >= zn.margin) continue;
        const w = 1 - smoothstep(0, zn.margin, e);
        const k = j * cols + i;
        heights[k] = heights[k] + (zn.level - heights[k]) * w;
      }
    }
  }
}
