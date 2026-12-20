import * as THREE from "three";
import { hash2 } from "../core/math";

/** Tileable value noise, wrapping at `period` lattice cells. */
function tileNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const w = (a: number) => ((a % period) + period) % period;
  const h = (a: number, b: number) => hash2(w(a) + seed * 1013, w(b) - seed * 7919);
  const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

function fbm(x: number, y: number, period: number, seed: number, octaves: number): number {
  let s = 0, amp = 0.5, norm = 0, f = 1;
  for (let o = 0; o < octaves; o++) {
    s += tileNoise(x * f, y * f, period * f, seed + o) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return s / norm;
}

/** 256² RGBA tiling noise: R/G broad fbm (two seeds), B fine fbm, A cell-ish speckle. */
export function createNoiseTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * 8, v = (y / size) * 8;
      const i = (y * size + x) * 4;
      data[i] = fbm(u, v, 8, 1, 5) * 255;
      data[i + 1] = fbm(u + 3.1, v + 7.7, 8, 2, 5) * 255;
      data[i + 2] = fbm(u * 4, v * 4, 32, 3, 3) * 255;
      data[i + 3] = hash2(x, y) * 255;
    }
  }
  // stretch contrast so the shader can rely on the full 0..1 range
  for (let c = 0; c < 3; c++) {
    let lo = 255, hi = 0;
    for (let i = c; i < data.length; i += 4) { lo = Math.min(lo, data[i]); hi = Math.max(hi, data[i]); }
    const k = 255 / Math.max(1, hi - lo);
    for (let i = c; i < data.length; i += 4) data[i] = (data[i] - lo) * k;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
