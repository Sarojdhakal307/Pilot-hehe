// Builds public/terrain/nepal-v1.bin from public AWS Terrain Tiles (Terrarium encoding, SRTM-derived).
//
// Output (whole file gzipped, little-endian):
//   header   magic "HJT1", u32 version, u32 cols, u32 rows,
//            f32 cellWorld, f32 minX, f32 minZ, f32 lonW, f32 latN, f32 dLon, f32 dLat, f32 compression,
//            u32 heightBytes, u32 waterBytes
//   heights  planar-predicted residuals (zigzag varints), metres
//   water    u8 per cell: 0 = dry, 1..240 = river strength, 255 = lake
//
// The map is compressed horizontally (COMPRESSION) so a mission across Nepal takes minutes, not hours.
// Heights stay real. Run with `npm run terrain`; the result is committed so builds need no network.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CACHE = path.join(ROOT, "scripts", ".cache", "tiles");
const OUT = path.join(ROOT, "public", "terrain", "nepal-v1.bin");

const LON_W = 80.0, LON_E = 88.4, LAT_S = 26.3, LAT_N = 30.5, LAT0 = 28.4;
const CELL_REAL_KM = 0.45;
const COMPRESSION = 3;
const ZOOM = 9;

const KM_LON = 111.32 * Math.cos((LAT0 * Math.PI) / 180);
const KM_LAT = 110.9;
const cols = Math.round(((LON_E - LON_W) * KM_LON) / CELL_REAL_KM) + 1;
const rows = Math.round(((LAT_N - LAT_S) * KM_LAT) / CELL_REAL_KM) + 1;
const dLon = (LON_E - LON_W) / (cols - 1);
const dLat = (LAT_N - LAT_S) / (rows - 1);
const cellWorld = (CELL_REAL_KM * 1000) / COMPRESSION;
const minX = (-(cols - 1) / 2) * cellWorld;
const minZ = (-(rows - 1) / 2) * cellWorld;

// ---------- tiles ----------
const n = 2 ** ZOOM;
const lonToTx = (lon) => ((lon + 180) / 360) * n;
const latToTy = (lat) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n;
};
const tx0 = Math.floor(lonToTx(LON_W)), tx1 = Math.floor(lonToTx(LON_E));
const ty0 = Math.floor(latToTy(LAT_N)), ty1 = Math.floor(latToTy(LAT_S));

async function fetchTile(x, y) {
  const file = path.join(CACHE, `${ZOOM}-${x}-${y}.png`);
  if (!fs.existsSync(file)) {
    const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${ZOOM}/${x}/${y}.png`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const png = PNG.sync.read(fs.readFileSync(file));
  if (png.width !== 256 || png.height !== 256) throw new Error(`unexpected tile size ${file}`);
  const elev = new Float32Array(256 * 256);
  for (let i = 0; i < elev.length; i++) {
    const r = png.data[i * 4], g = png.data[i * 4 + 1], b = png.data[i * 4 + 2];
    elev[i] = r * 256 + g + b / 256 - 32768;
  }
  return elev;
}

fs.mkdirSync(CACHE, { recursive: true });
const tiles = new Map();
const jobs = [];
for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) jobs.push([tx, ty]);
console.log(`grid ${cols}x${rows}, cell ${cellWorld} m world, ${jobs.length} tiles`);
for (let i = 0; i < jobs.length; i += 8) {
  await Promise.all(
    jobs.slice(i, i + 8).map(async ([tx, ty]) => tiles.set(`${tx},${ty}`, await fetchTile(tx, ty))),
  );
}

function tilePixel(px, py) {
  const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
  const t = tiles.get(`${Math.min(Math.max(tx, tx0), tx1)},${Math.min(Math.max(ty, ty0), ty1)}`);
  const lx = Math.min(255, Math.max(0, px - tx * 256)), ly = Math.min(255, Math.max(0, py - ty * 256));
  return t[ly * 256 + lx];
}
function elevationAt(lon, lat) {
  const px = lonToTx(lon) * 256 - 0.5, py = latToTy(lat) * 256 - 0.5;
  const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
  const a = tilePixel(x0, y0), b = tilePixel(x0 + 1, y0), c = tilePixel(x0, y0 + 1), d = tilePixel(x0 + 1, y0 + 1);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

// ---------- heights ----------
const N = cols * rows;
const heights = new Int16Array(N);
for (let j = 0; j < rows; j++) {
  const lat = LAT_N - j * dLat;
  for (let i = 0; i < cols; i++) {
    const h = elevationAt(LON_W + i * dLon, lat);
    heights[j * cols + i] = Math.round(Math.min(9000, Math.max(0, h)));
  }
}

// ---------- lakes (approximate outlines; flattened to their surface level) ----------
const water = new Uint8Array(N);
const LAKES = [
  { name: "Phewa", lon: 83.945, lat: 28.2153, rx: 2.3, rz: 0.9, rot: -0.5, level: 742 },
  { name: "Begnas", lon: 84.098, lat: 28.172, rx: 1.3, rz: 0.5, rot: 0.6, level: 650 },
  { name: "Rara", lon: 82.088, lat: 29.527, rx: 2.6, rz: 1.4, rot: 0.2, level: 2990 },
  { name: "Tilicho", lon: 83.85, lat: 28.684, rx: 2.0, rz: 0.7, rot: 0.1, level: 4919 },
];
for (const lake of LAKES) {
  const ci = (lake.lon - LON_W) / dLon, cj = (LAT_N - lake.lat) / dLat;
  const r = Math.ceil((Math.max(lake.rx, lake.rz) / CELL_REAL_KM) * 1.5);
  const cs = Math.cos(lake.rot), sn = Math.sin(lake.rot);
  for (let j = Math.floor(cj - r); j <= cj + r; j++) {
    for (let i = Math.floor(ci - r); i <= ci + r; i++) {
      const dx = (i - ci) * CELL_REAL_KM, dz = (j - cj) * CELL_REAL_KM;
      const u = (dx * cs + dz * sn) / lake.rx, v = (-dx * sn + dz * cs) / lake.rz;
      if (u * u + v * v <= 1) {
        const k = j * cols + i;
        water[k] = 255;
        heights[k] = Math.min(heights[k], lake.level);
      }
    }
  }
}

// ---------- rivers: priority-flood depression filling + D8 flow accumulation ----------
const filled = new Float32Array(N);
const visited = new Uint8Array(N);
// binary min-heap of cell indices keyed by filled height
const heap = new Uint32Array(N);
let heapSize = 0;
const heapPush = (k) => {
  let c = heapSize++;
  heap[c] = k;
  while (c > 0) {
    const p = (c - 1) >> 1;
    if (filled[heap[p]] <= filled[heap[c]]) break;
    [heap[p], heap[c]] = [heap[c], heap[p]];
    c = p;
  }
};
const heapPop = () => {
  const top = heap[0];
  heap[0] = heap[--heapSize];
  let c = 0;
  for (;;) {
    const l = c * 2 + 1, r = l + 1;
    let m = c;
    if (l < heapSize && filled[heap[l]] < filled[heap[m]]) m = l;
    if (r < heapSize && filled[heap[r]] < filled[heap[m]]) m = r;
    if (m === c) break;
    [heap[m], heap[c]] = [heap[c], heap[m]];
    c = m;
  }
  return top;
};
for (let k = 0; k < N; k++) filled[k] = heights[k];
for (let i = 0; i < cols; i++) for (const j of [0, rows - 1]) { const k = j * cols + i; if (!visited[k]) { visited[k] = 1; heapPush(k); } }
for (let j = 0; j < rows; j++) for (const i of [0, cols - 1]) { const k = j * cols + i; if (!visited[k]) { visited[k] = 1; heapPush(k); } }
const DI = [-1, 0, 1, -1, 1, -1, 0, 1], DJ = [-1, -1, -1, 0, 0, 1, 1, 1];
const DD = DI.map((di, q) => Math.hypot(di, DJ[q]));
const order = new Uint32Array(N);
let orderLen = 0;
while (heapSize > 0) {
  const k = heapPop();
  order[orderLen++] = k;
  const i = k % cols, j = (k / cols) | 0;
  for (let q = 0; q < 8; q++) {
    const ni = i + DI[q], nj = j + DJ[q];
    if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
    const nk = nj * cols + ni;
    if (visited[nk]) continue;
    visited[nk] = 1;
    filled[nk] = Math.max(filled[nk], filled[k] + 0.01);
    heapPush(nk);
  }
}
// flow direction: steepest descent on the filled surface
const down = new Int32Array(N).fill(-1);
for (let k = 0; k < N; k++) {
  const i = k % cols, j = (k / cols) | 0;
  let best = 0, bk = -1;
  for (let q = 0; q < 8; q++) {
    const ni = i + DI[q], nj = j + DJ[q];
    if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
    const nk = nj * cols + ni;
    const s = (filled[k] - filled[nk]) / DD[q];
    if (s > best) { best = s; bk = nk; }
  }
  down[k] = bk;
}
// pop order is ascending in filled height, so walking it backwards visits every cell before its receiver
const accum = new Float32Array(N).fill(1);
for (let o = orderLen - 1; o >= 0; o--) {
  const k = order[o];
  if (down[k] >= 0) accum[down[k]] += accum[k];
}
const T = 160;
let maxAcc = 1;
for (let k = 0; k < N; k++) if (accum[k] > maxAcc) maxAcc = accum[k];
const river = new Float32Array(N);
for (let k = 0; k < N; k++) {
  if (accum[k] < T) continue;
  river[k] = Math.min(1, (Math.log(accum[k]) - Math.log(T)) / (Math.log(maxAcc * 0.5) - Math.log(T)));
}
// widen the big rivers so they read from the air
for (let k = 0; k < N; k++) {
  const s = river[k];
  if (s <= 0) continue;
  const v = 40 + Math.round(200 * s);
  if (water[k] !== 255) water[k] = Math.max(water[k], v);
  const radius = s > 0.8 ? 2 : s > 0.55 ? 1 : 0;
  if (!radius) continue;
  const i = k % cols, j = (k / cols) | 0;
  for (let dj = -radius; dj <= radius; dj++) for (let di = -radius; di <= radius; di++) {
    const ni = i + di, nj = j + dj;
    if (ni < 0 || nj < 0 || ni >= cols || nj >= rows || (di === 0 && dj === 0)) continue;
    if (di * di + dj * dj > radius * radius + 0.5) continue;
    const nk = nj * cols + ni;
    if (water[nk] !== 255) water[nk] = Math.max(water[nk], Math.round(v * 0.85));
  }
}

// ---------- encode ----------
const bytes = [];
const pushVarint = (r) => {
  let z = ((r << 1) ^ (r >> 31)) >>> 0;
  while (z >= 0x80) { bytes.push((z & 0x7f) | 0x80); z >>>= 7; }
  bytes.push(z);
};
for (let j = 0; j < rows; j++) {
  for (let i = 0; i < cols; i++) {
    const k = j * cols + i;
    let pred = 0;
    if (i > 0 && j > 0) {
      const a = heights[k - 1], b = heights[k - cols], c = heights[k - cols - 1];
      pred = a + b - c;
      const lo = Math.min(a, b), hi = Math.max(a, b);
      pred = Math.min(hi, Math.max(lo, pred));
    } else if (i > 0) pred = heights[k - 1];
    else if (j > 0) pred = heights[k - cols];
    pushVarint(heights[k] - pred);
  }
}
const heightBytes = Uint8Array.from(bytes);
const header = Buffer.alloc(56);
header.write("HJT1", 0, "ascii");
header.writeUInt32LE(1, 4);
header.writeUInt32LE(cols, 8);
header.writeUInt32LE(rows, 12);
[cellWorld, minX, minZ, LON_W, LAT_N, dLon, dLat, COMPRESSION].forEach((v, q) => header.writeFloatLE(v, 16 + q * 4));
header.writeUInt32LE(heightBytes.length, 48);
header.writeUInt32LE(water.length, 52);
const gz = zlib.gzipSync(Buffer.concat([header, heightBytes, water]), { level: 9 });
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, gz);

// ---------- report ----------
const peak = (lon, lat) => {
  const ci = Math.round((lon - LON_W) / dLon), cj = Math.round((LAT_N - lat) / dLat);
  let m = 0;
  for (let j = cj - 2; j <= cj + 2; j++) for (let i = ci - 2; i <= ci + 2; i++) m = Math.max(m, heights[j * cols + i]);
  return m;
};
let riverCells = 0;
for (let k = 0; k < N; k++) if (water[k] > 0 && water[k] < 255) riverCells++;
console.log(`Everest area max ${peak(86.925, 27.9881)} m, Annapurna ${peak(83.8203, 28.5961)} m, Kathmandu ${heights[Math.round((LAT_N - 27.7172) / dLat) * cols + Math.round((85.324 - LON_W) / dLon)]} m`);
console.log(`river cells ${riverCells}, world ${((cols - 1) * cellWorld / 1000).toFixed(1)} x ${((rows - 1) * cellWorld / 1000).toFixed(1)} km`);
console.log(`wrote ${OUT}: ${(gz.length / 1024).toFixed(0)} KiB (raw heights ${(heightBytes.length / 1024).toFixed(0)} KiB)`);
