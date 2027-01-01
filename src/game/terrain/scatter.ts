// Deterministic tree placement, shared by the classic chunk worker and the streamed tile worker.
import { hash2, valueNoise } from "../core/math";
import { TREE_STRIDE } from "./protocol";

/** What tree placement asks of the ground. */
export interface TreeGround {
  baseHeight(x: number, z: number): number;
  heightAt(x: number, z: number): number;
  waterAt(x: number, z: number): number;
  flatness(x: number, z: number): number;
  /** Share of forest (0..1) where the map knows it; without it trees follow height and noise. */
  forest?(x: number, z: number): number;
}

/** cities: discs (x, z, radius) kept clear of trees. */
export function placeTrees(f: TreeGround, cities: Float32Array, ox: number, oz: number, size: number, budget: number): Float32Array {
  const spacing = 38;
  const cells = Math.floor(size / spacing);
  const out = new Float32Array(budget * TREE_STRIDE);
  let count = 0;
  // mapped forest is dense: thin it evenly, or the budget would run out before the far side of the tile
  let thin = 1;
  if (f.forest) {
    let sum = 0;
    for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) sum += f.forest(ox + ((i + 0.5) / 16) * size, oz + ((j + 0.5) / 16) * size);
    thin = Math.min(0.9, (budget * 0.95) / Math.max(1, (sum / 256) * cells * cells));
  }
  for (let j = 0; j < cells && count < budget; j++) {
    for (let i = 0; i < cells && count < budget; i++) {
      const gx = Math.floor(ox / spacing) + i, gz = Math.floor(oz / spacing) + j;
      const r1 = hash2(gx, gz), r2 = hash2(gx + 913, gz - 71), r3 = hash2(gx - 37, gz + 5101);
      const x = (gx + r1) * spacing, z = (gz + r2) * spacing;
      const h = f.baseHeight(x, z);
      if (h < 120 || h > 4100) continue;
      // forest density: patchy noise, peaks in the mid-hills, thinner in the farmed terai
      const patch = valueNoise(x / 1600, z / 1600) * 0.5 + 0.5;
      let dens = f.forest ? f.forest(x, z) * thin : h < 600 ? 0.25 : h < 3200 ? 0.85 : 0.85 * (1 - (h - 3200) / 900);
      if (!f.forest) dens *= patch * patch * 1.6;
      if (r3 > dens) continue;
      if (f.waterAt(x, z) > 0.12) continue;
      if (f.flatness(x, z) > 0) continue;
      let inCity = false;
      for (let c = 0; c < cities.length; c += 3) {
        const dx = x - cities[c], dz = z - cities[c + 1];
        if (dx * dx + dz * dz < cities[c + 2] * cities[c + 2]) { inCity = true; break; }
      }
      if (inCity) continue;
      const nx = f.heightAt(x - 10, z) - f.heightAt(x + 10, z), nz = f.heightAt(x, z - 10) - f.heightAt(x, z + 10);
      if (20 / Math.hypot(nx, 20, nz) < 0.78) continue;
      const y = f.heightAt(x, z);
      const o = count * TREE_STRIDE;
      out[o] = x; out[o + 1] = y; out[o + 2] = z;
      out[o + 3] = 0.7 + hash2(gx * 3, gz * 7) * 0.8;
      out[o + 4] = h > 2600 ? 1 : 0; // conifers up high, broadleaf below
      count++;
    }
  }
  return out.slice(0, count * TREE_STRIDE);
}
