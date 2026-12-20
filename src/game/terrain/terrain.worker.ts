/// <reference lib="webworker" />
// Builds terrain meshes off the main thread: heights, normals, baked sun shadows, AO and tree placement.

import { HeightField } from "./heightfield";
import type { WorkerRequest, WorkerResponse, Vec3Tuple } from "./protocol";
import { TREE_STRIDE } from "./protocol";
import { hash2, valueNoise } from "../core/math";

let hf: HeightField | null = null;
let cities: Float32Array = new Float32Array(0);

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  if (msg.type === "init") {
    hf = new HeightField(msg.header, msg.heights, msg.water, msg.zones);
    cities = msg.cities;
    return;
  }
  if (!hf) return;
  if (msg.type === "chunk") buildChunk(hf, msg.id, msg.cx, msg.cz, msg.size, msg.res, msg.sun, msg.trees);
  else if (msg.type === "far") buildFar(hf, msg.id, msg.step, msg.pad, msg.sun);
};

// March toward the light over the coarse surface; soft edge from the closest miss angle.
const SHADOW_STEPS = 12;
function sunVisibility(f: HeightField, x: number, y: number, z: number, sun: Vec3Tuple): number {
  const horiz = Math.hypot(sun[0], sun[2]);
  if (sun[1] <= 0.01) return 0;
  if (horiz < 1e-3) return 1;
  const dx = sun[0] / horiz, dz = sun[2] / horiz, tanE = sun[1] / horiz;
  let minS = 1;
  let d = 45;
  for (let k = 0; k < SHADOW_STEPS; k++) {
    const h = f.baseHeight(x + dx * d, z + dz * d);
    const s = (y + 6 + d * tanE - h) / d;
    if (s < minS) minS = s;
    if (minS < -0.06) return 0;
    d *= 1.55;
  }
  const t = Math.min(1, Math.max(0, (minS + 0.04) / 0.08));
  return t * t * (3 - 2 * t);
}

function ambientOcclusion(f: HeightField, x: number, y: number, z: number): number {
  let sum = 0;
  const r1 = 260, r2 = 900;
  sum += f.baseHeight(x + r1, z) + f.baseHeight(x - r1, z) + f.baseHeight(x, z + r1) + f.baseHeight(x, z - r1);
  sum += f.baseHeight(x + r2, z + r2) + f.baseHeight(x - r2, z - r2) + f.baseHeight(x - r2, z + r2) + f.baseHeight(x + r2, z - r2);
  const avg = sum / 8;
  return Math.min(1, Math.max(0.35, 0.86 + (y - avg) / 900));
}

function buildChunk(f: HeightField, id: number, cx: number, cz: number, size: number, res: number, sun: Vec3Tuple, treeBudget: number) {
  const step = size / res;
  const ox = cx * size, oz = cz * size;
  const n = res + 1, g = res + 3; // g includes a one-vertex border for normals
  const hs = new Float32Array(g * g);
  let minY = Infinity, maxY = -Infinity;
  for (let j = 0; j < g; j++) {
    for (let i = 0; i < g; i++) {
      const h = f.heightAt(ox + (i - 1) * step, oz + (j - 1) * step);
      hs[j * g + i] = h;
    }
  }
  const skirtCount = 4 * n;
  const vcount = n * n + skirtCount;
  const positions = new Float32Array(vcount * 3);
  const normals = new Int8Array(vcount * 3);
  const shade = new Uint8Array(vcount * 2);
  const doShade = res >= 16; // coarse far rings share the lighting of the far mesh resolution
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const v = j * n + i;
      const gi = (j + 1) * g + (i + 1);
      const h = hs[gi];
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;
      positions[v * 3] = i * step;
      positions[v * 3 + 1] = h;
      positions[v * 3 + 2] = j * step;
      const nx = hs[gi - 1] - hs[gi + 1], ny = 2 * step, nz = hs[gi - g] - hs[gi + g];
      const len = Math.hypot(nx, ny, nz);
      normals[v * 3] = Math.round((nx / len) * 127);
      normals[v * 3 + 1] = Math.round((ny / len) * 127);
      normals[v * 3 + 2] = Math.round((nz / len) * 127);
      const wx = ox + i * step, wz = oz + j * step;
      if (doShade || (i % 2 === 0 && j % 2 === 0)) {
        shade[v * 2] = Math.round(ambientOcclusion(f, wx, h, wz) * 255);
        shade[v * 2 + 1] = Math.round(sunVisibility(f, wx, h, wz, sun) * 255);
      } else {
        shade[v * 2] = 255;
        shade[v * 2 + 1] = 255;
      }
    }
  }
  if (!doShade) {
    // fill odd vertices from even neighbours (cheap bilinear in index space)
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      if (i % 2 === 0 && j % 2 === 0) continue;
      const i0 = i - (i % 2), j0 = j - (j % 2), i1 = Math.min(res, i0 + 2), j1 = Math.min(res, j0 + 2);
      for (let c = 0; c < 2; c++) {
        const a = shade[(j0 * n + i0) * 2 + c], b = shade[(j0 * n + i1) * 2 + c];
        const d = shade[(j1 * n + i0) * 2 + c], e2 = shade[(j1 * n + i1) * 2 + c];
        const fx = (i % 2) * 0.5, fz = (j % 2) * 0.5;
        shade[(j * n + i) * 2 + c] = Math.round((a * (1 - fx) + b * fx) * (1 - fz) + (d * (1 - fx) + e2 * fx) * fz);
      }
    }
  }
  // skirts: duplicate the edge ring, pushed down to hide LOD cracks
  const depth = step * 1.5 + 25;
  let s = n * n;
  const edge = (i: number, j: number) => {
    const v = j * n + i;
    positions[s * 3] = positions[v * 3];
    positions[s * 3 + 1] = positions[v * 3 + 1] - depth;
    positions[s * 3 + 2] = positions[v * 3 + 2];
    normals.copyWithin(s * 3, v * 3, v * 3 + 3);
    shade.copyWithin(s * 2, v * 2, v * 2 + 2);
    s++;
  };
  for (let i = 0; i < n; i++) edge(i, 0);
  for (let i = 0; i < n; i++) edge(i, res);
  for (let j = 0; j < n; j++) edge(0, j);
  for (let j = 0; j < n; j++) edge(res, j);

  const trees = treeBudget > 0 ? placeTrees(f, ox, oz, size, treeBudget) : null;
  const out: WorkerResponse = { type: "chunk", id, positions, normals, shade, trees, minY, maxY };
  const transfer: Transferable[] = [positions.buffer, normals.buffer, shade.buffer];
  if (trees) transfer.push(trees.buffer);
  ctx.postMessage(out, transfer);
}

function placeTrees(f: HeightField, ox: number, oz: number, size: number, budget: number): Float32Array {
  const spacing = 38;
  const cells = Math.floor(size / spacing);
  const out = new Float32Array(budget * TREE_STRIDE);
  let count = 0;
  const nrm = { x: 0, y: 1, z: 0 };
  for (let j = 0; j < cells && count < budget; j++) {
    for (let i = 0; i < cells && count < budget; i++) {
      const gx = Math.floor(ox / spacing) + i, gz = Math.floor(oz / spacing) + j;
      const r1 = hash2(gx, gz), r2 = hash2(gx + 913, gz - 71), r3 = hash2(gx - 37, gz + 5101);
      const x = (gx + r1) * spacing, z = (gz + r2) * spacing;
      const h = f.baseHeight(x, z);
      if (h < 120 || h > 4100) continue;
      // forest density: patchy noise, peaks in the mid-hills, thinner in the farmed terai
      const patch = valueNoise(x / 1600, z / 1600) * 0.5 + 0.5;
      let dens = h < 600 ? 0.25 : h < 3200 ? 0.85 : 0.85 * (1 - (h - 3200) / 900);
      dens *= patch * patch * 1.6;
      if (r3 > dens) continue;
      if (f.waterAt(x, z) > 0.12) continue;
      if (f.zones.length && f.flatness(x, z) > 0) continue;
      let inCity = false;
      for (let c = 0; c < cities.length; c += 3) {
        const dx = x - cities[c], dz = z - cities[c + 1];
        if (dx * dx + dz * dz < cities[c + 2] * cities[c + 2]) { inCity = true; break; }
      }
      if (inCity) continue;
      f.normalAt(x, z, nrm, 10);
      if (nrm.y < 0.78) continue;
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

function buildFar(f: HeightField, id: number, step: number, pad: number, sun: Vec3Tuple) {
  const x0 = f.minX - pad, z0 = f.minZ - pad;
  const cols = Math.ceil((f.maxX - f.minX + pad * 2) / step) + 1;
  const rows = Math.ceil((f.maxZ - f.minZ + pad * 2) / step) + 1;
  const vcount = cols * rows;
  const positions = new Float32Array(vcount * 3);
  const normals = new Int8Array(vcount * 3);
  const shade = new Uint8Array(vcount * 2);
  const hs = new Float32Array(vcount);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) hs[j * cols + i] = f.baseHeight(x0 + i * step, z0 + j * step);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const v = j * cols + i;
      const x = x0 + i * step, z = z0 + j * step, h = hs[v];
      positions[v * 3] = x - x0; positions[v * 3 + 1] = h; positions[v * 3 + 2] = z - z0;
      const hl = hs[j * cols + Math.max(0, i - 1)], hr = hs[j * cols + Math.min(cols - 1, i + 1)];
      const hd = hs[Math.max(0, j - 1) * cols + i], hu = hs[Math.min(rows - 1, j + 1) * cols + i];
      const nx = hl - hr, ny = 2 * step, nz = hd - hu, len = Math.hypot(nx, ny, nz);
      normals[v * 3] = Math.round((nx / len) * 127);
      normals[v * 3 + 1] = Math.round((ny / len) * 127);
      normals[v * 3 + 2] = Math.round((nz / len) * 127);
      shade[v * 2] = Math.round(ambientOcclusion(f, x, h, z) * 255);
      shade[v * 2 + 1] = Math.round(sunVisibility(f, x, h, z, sun) * 255);
    }
  }
  const out: WorkerResponse = { type: "far", id, positions, normals, shade, cols, rows, originX: x0, originZ: z0 };
  ctx.postMessage(out, [positions.buffer, normals.buffer, shade.buffer]);
}
