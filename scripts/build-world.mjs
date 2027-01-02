// Builds the true-scale "Real Nepal" map tiles: heights (Copernicus GLO-30), land cover (ESA WorldCover)
// and rivers, roads and buildings (OpenStreetMap).
//
//   node scripts/build-world.mjs            → world-data/<VERSION>/ (git-ignored; copy it to the server)
//
// Tiles are standard Web Mercator XYZ tiles of 64x64 cells, stored with a one-sample border (67x67).
// A file {z}/{x}/{y}.bin holds the four children of tile z/x/y, because they are always loaded
// together. Gzipped; inside are the byte lengths of the first two of three parts (two uint32), then
//   heights:  per child (NW, NE, SW, SE) planar-predicted residuals as zigzag varints, in units of
//             `quantum[z + 1]` metres
//   cover:    per child 65x65 land classes in runs
//   features: roads, rivers and areas (files of zoom 12 and 13), then buildings per child (zoom 13)
// manifest.json says which files exist.
//
// Elevation and land cover are read by HTTP range. The OpenStreetMap extract of Nepal (about 400 MB,
// Geofabrik) is downloaded once. Everything stays in scripts/.cache, so a second run needs no network.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { landSampler } from "./world/landcover.mjs";
import { readOsm } from "./world/osm.mjs";
import { encodeBuildings, encodeCover, encodeFeatures } from "./world/encode.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CACHE = path.join(ROOT, "scripts", ".cache", "dem");
const VERSION = "r4-1";
const OUT = path.join(ROOT, "world-data", VERSION);

const CELLS = 64, N = CELLS + 3;
const ROOT_Z = 7, BASE_Z = 11, MAX_Z = 14;
/** Full-detail area (Kathmandu to Everest), and the coarse surroundings seen on the horizon. */
const DETAIL = { w: 84.95, s: 27.38, e: 87.15, n: 28.28 };
const BASE = { w: 82.9, s: 25.9, e: 89.3, n: 29.8 };
const QUANTUM = (z) => (z >= 12 ? 0.5 : 1);

/** Published summit heights. GLO-30 reads sharp summits up to 250 m low, so each is raised to its true height. */
const PEAKS = [
  ["everest", 86.925, 27.9881, 8849], ["lhotse", 86.9333, 27.9617, 8516], ["makalu", 87.0889, 27.8897, 8485], ["chooyu", 86.6608, 28.0942, 8188],
  ["langtang", 85.5183, 28.2564, 7227], ["gaurishankar", 86.3361, 27.9533, 7134], ["amadablam", 86.8611, 27.8614, 6812],
];
const PEAK_SEARCH = 500, PEAK_RADIUS = 450; // metres (wider for big lifts)

const DEG = Math.PI / 180;
const tileX = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const tileY = (lat, z) => ((1 - Math.asinh(Math.tan(lat * DEG)) / Math.PI) / 2) * 2 ** z;
const lonOf = (x, z) => (x / 2 ** z) * 360 - 180;
const latOf = (y, z) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / DEG;

// ---------- Copernicus GLO-30 (cloud-optimised GeoTIFF: tiled, deflate, float32, predictor 3) ----------
fs.mkdirSync(CACHE, { recursive: true });
let downloaded = 0;
async function range(name, from, to) {
  const file = path.join(CACHE, `${name}-${from}-${to}`);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  const url = `https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`;
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { Range: `bytes=${from}-${to}` } });
      if (res.status === 404) return null; // open sea has no tile
      if (res.status !== 206) throw new Error(`HTTP ${res.status} for ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(`${file}.part`, buf);
      fs.renameSync(`${file}.part`, file);
      downloaded += buf.length;
      return buf;
    } catch (e) {
      if (attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
}

const TYPE_BYTES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 11: 4, 12: 8 };
async function openCog(lat, lon) {
  const name = `Copernicus_DSM_COG_10_N${lat}_00_E${String(lon).padStart(3, "0")}_00_DEM`;
  const head = await range(name, 0, 65535);
  if (!head) return null;
  const levels = [];
  for (let ifd = head.readUInt32LE(4); ifd; ) {
    const count = head.readUInt16LE(ifd), tags = {};
    for (let i = 0; i < count; i++) {
      const o = ifd + 2 + i * 12, type = head.readUInt16LE(o + 2), n = head.readUInt32LE(o + 4);
      if (type !== 3 && type !== 4) continue;
      const p = n * TYPE_BYTES[type] <= 4 ? o + 8 : head.readUInt32LE(o + 8);
      tags[head.readUInt16LE(o)] = Array.from({ length: n }, (_, k) => (type === 3 ? head.readUInt16LE(p + k * 2) : head.readUInt32LE(p + k * 4)));
    }
    if (tags[317]?.[0] !== 3) throw new Error(`${name}: unexpected predictor`);
    levels.push({ w: tags[256][0], h: tags[257][0], tw: tags[322][0], th: tags[323][0], off: tags[324], len: tags[325], blocks: new Map() });
    ifd = head.readUInt32LE(ifd + 2 + count * 12);
  }
  return { name, lat, lon, levels };
}
async function loadBlock(cog, L, bx, by) {
  const k = by * Math.ceil(L.w / L.tw) + bx;
  if (L.blocks.has(k)) return;
  const raw = zlib.inflateSync(await range(cog.name, L.off[k], L.off[k] + L.len[k] - 1));
  const { tw, th } = L, rb = tw * 4, out = new Float32Array(tw * th), px = new DataView(new ArrayBuffer(4));
  for (let y = 0; y < th; y++) {
    const row = raw.subarray(y * rb, (y + 1) * rb);
    for (let i = 1; i < rb; i++) row[i] = (row[i] + row[i - 1]) & 255;
    for (let x = 0; x < tw; x++) {
      for (let b = 0; b < 4; b++) px.setUint8(b, row[x + b * tw]);
      out[y * tw + x] = px.getFloat32(0);
    }
  }
  L.blocks.set(k, out);
}
/** Loads what a lon/lat box needs at one overview level (0 = 30 m) and returns a bilinear sampler. */
async function demSampler(box, level) {
  const cogs = new Map(), jobs = [];
  for (let la = Math.floor(box.s); la <= Math.floor(box.n); la++) for (let lo = Math.floor(box.w); lo <= Math.floor(box.e); lo++) {
    jobs.push(async () => {
      const cog = await openCog(la, lo);
      if (!cog) return;
      cogs.set(la * 1000 + lo, cog);
      const L = cog.levels[level];
      const bx = (lon) => Math.floor((Math.min(L.w - 1, Math.max(0, (lon - lo) * L.w))) / L.tw);
      const by = (lat) => Math.floor((Math.min(L.h - 1, Math.max(0, (la + 1 - lat) * L.h))) / L.th);
      for (let y = by(box.n); y <= by(box.s); y++) for (let x = bx(box.w); x <= bx(box.e); x++) await loadBlock(cog, L, x, y);
    });
  }
  await Promise.all(Array.from({ length: 8 }, async () => { for (let j; (j = jobs.shift()); ) await j(); }));
  const pixel = (cog, x, y) => {
    const L = cog.levels[level];
    x = x < 0 ? 0 : x >= L.w ? L.w - 1 : x;
    y = y < 0 ? 0 : y >= L.h ? L.h - 1 : y;
    const b = L.blocks.get(Math.floor(y / L.th) * Math.ceil(L.w / L.tw) + Math.floor(x / L.tw));
    if (!b) throw new Error(`${cog.name}: block not loaded`);
    return b[(y % L.th) * L.tw + (x % L.tw)];
  };
  return (lon, lat) => {
    const cog = cogs.get(Math.floor(lat) * 1000 + Math.floor(lon));
    if (!cog) return 0;
    const L = cog.levels[level];
    // pixel centres: GLO-30 samples sit on whole arc-seconds, starting at the north-west corner
    const fx = (lon - cog.lon) * L.w - (L.w === 3600 ? 0 : 0.5), fy = (cog.lat + 1 - lat) * L.h - (L.h === 3600 ? 0 : 0.5);
    const x = Math.floor(fx), y = Math.floor(fy), u = fx - x, v = fy - y;
    return (pixel(cog, x, y) * (1 - u) + pixel(cog, x + 1, y) * u) * (1 - v) + (pixel(cog, x, y + 1) * (1 - u) + pixel(cog, x + 1, y + 1) * u) * v;
  };
}

// ---------- areas, in whole tiles ----------
const rectOf = (box, z) => [Math.floor(tileX(box.w, z)), Math.floor(tileY(box.n, z)), Math.floor(tileX(box.e, z)), Math.floor(tileY(box.s, z))];
/** files[z] = [x0, y0, x1, y1]: the tiles (inclusive) whose children exist. */
const files = {};
for (let z = ROOT_Z; z < BASE_Z; z++) files[z] = rectOf(BASE, z);
const d11 = rectOf(DETAIL, BASE_Z);
for (let z = BASE_Z; z < MAX_Z; z++) {
  const s = 2 ** (z - BASE_Z);
  files[z] = [d11[0] * s, d11[1] * s, (d11[2] + 1) * s - 1, (d11[3] + 1) * s - 1];
}
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);
log(`detail ${lonOf(d11[0], 11).toFixed(2)}..${lonOf(d11[2] + 1, 11).toFixed(2)}E ${latOf(d11[3] + 1, 11).toFixed(2)}..${latOf(d11[1], 11).toFixed(2)}N`);

// ---------- the 34 m grid over the detail area ----------
const PAD = 16;
const gx0 = d11[0] * 8 * CELLS - PAD, gy0 = d11[1] * 8 * CELLS - PAD;
const gw = (d11[2] + 1 - d11[0]) * 8 * CELLS + 1 + 2 * PAD, gh = (d11[3] + 1 - d11[1]) * 8 * CELLS + 1 + 2 * PAD;
const gLon = (i) => lonOf((gx0 + i) / CELLS, MAX_Z), gLat = (j) => latOf((gy0 + j) / CELLS, MAX_Z);
const fineDem = await demSampler({ w: gLon(0), e: gLon(gw - 1), n: gLat(0), s: gLat(gh - 1) }, 0);
log(`30 m elevation ready (${(downloaded / 1e6).toFixed(0)} MB downloaded)`);
const fine = new Float32Array(gw * gh);
for (let j = 0; j < gh; j++) { const lat = gLat(j); for (let i = 0; i < gw; i++) fine[j * gw + i] = fineDem(gLon(i), lat); }

const peaks = {};
for (const [id, lon, lat, height] of PEAKS) {
  const ci = tileX(lon, MAX_Z) * CELLS - gx0, cj = tileY(lat, MAX_Z) * CELLS - gy0;
  const cell = (40075016.7 * Math.cos(lat * DEG)) / 2 ** MAX_Z / CELLS;
  const around = (r, fn) => {
    const n = Math.ceil(r / cell);
    return (oi, oj) => { for (let j = oj - n; j <= oj + n; j++) for (let i = oi - n; i <= oi + n; i++) fn(i, j, Math.hypot(i - oi, j - oj) * cell); };
  };
  let top = -1, pi = 0, pj = 0;
  around(PEAK_SEARCH, (i, j, d) => { const h = fine[j * gw + i]; if (d <= PEAK_SEARCH && h > top) { top = h; pi = i; pj = j; } })(Math.round(ci), Math.round(cj));
  const lift = height - top;
  const radius = Math.max(PEAK_RADIUS, lift * 3.5);
  around(radius, (i, j, d) => { const t = Math.max(0, 1 - d / radius); fine[j * gw + i] += lift * t * t; })(pi, pj);
  peaks[id] = { lon: +gLon(pi).toFixed(6), lat: +gLat(pj).toFixed(6), height, lifted: Math.round(lift) };
}
log(`summits raised: ${Object.entries(peaks).map(([k, p]) => `${k} +${p.lifted}`).join(", ")}`);

// ---------- coarse surroundings: 8x overview (about 240 m) ----------
const rootBox = { w: lonOf(files[7][0], 7), n: latOf(files[7][1], 7), e: lonOf(files[7][2] + 1, 7), s: latOf(files[7][3] + 1, 7) };
const before = downloaded;
const baseDem = await demSampler({ w: rootBox.w - 0.02, e: rootBox.e + 0.02, s: rootBox.s - 0.02, n: rootBox.n + 0.02 }, 3);
log(`surroundings ready (${((downloaded - before) / 1e6).toFixed(0)} MB downloaded)`);

/** Height at a grid vertex of zoom z. Coarse vertices over the detail area reuse the fine ones, so levels agree. */
function vertex(z, gx, gy) {
  const s = 2 ** (MAX_Z - z), i = gx * s - gx0, j = gy * s - gy0;
  if (i >= 0 && j >= 0 && i < gw && j < gh) return fine[j * gw + i];
  return baseDem(lonOf(gx / CELLS, z), latOf(gy / CELLS, z));
}

// ---------- land cover ----------
const cacheOf = (d) => path.join(ROOT, "scripts", ".cache", d);
const fineLand = await landSampler({ w: gLon(0), e: gLon(gw - 1), n: gLat(0), s: gLat(gh - 1) }, 1, cacheOf("cover"), log);
const baseLand = await landSampler({ w: rootBox.w, e: rootBox.e, s: rootBox.s, n: rootBox.n }, 4, cacheOf("cover"), log);
const mode = (list) => { const n = new Uint8Array(8); let best = list[0]; for (const c of list) if (++n[c] > n[best]) best = c; return best; };
const land = new Uint8Array(gw * gh);
for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
  const c = [];
  for (const [a, b] of [[0, 0], [-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) c.push(fineLand(gLon(i + a), gLat(j + b)));
  land[j * gw + i] = mode(c);
}
/** Land class at a grid vertex of zoom z: the most common one around it. */
function landAt(z, gx, gy) {
  const s = 2 ** (MAX_Z - z), i = gx * s - gx0, j = gy * s - gy0, r = s / 3, c = [];
  const fineHere = i >= r && j >= r && i < gw - r && j < gh - r;
  if (fineHere && s === 1) return land[j * gw + i];
  for (const [a, b] of [[0, 0], [-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) {
    c.push(fineHere ? land[Math.round(j + b * r) * gw + Math.round(i + a * r)] : baseLand(lonOf((gx + a / 3) / CELLS, z), latOf((gy + b / 3) / CELLS, z)));
  }
  return mode(c);
}

// ---------- roads, rivers, buildings ----------
const OSM = path.join(cacheOf("osm"), "nepal.osm.pbf");
if (!fs.existsSync(OSM)) {
  log("downloading the OpenStreetMap extract of Nepal (about 400 MB)");
  fs.mkdirSync(path.dirname(OSM), { recursive: true });
  const res = await fetch("https://download.geofabrik.de/asia/nepal-latest.osm.pbf");
  if (!res.ok) throw new Error(`HTTP ${res.status} for the OpenStreetMap extract`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(`${OSM}.part`));
  fs.renameSync(`${OSM}.part`, OSM);
}
const osm = readOsm(OSM, { w: gLon(0) - 0.01, e: gLon(gw - 1) + 0.01, n: gLat(0) + 0.01, s: gLat(gh - 1) - 0.01 }, log);
/** Size of a zoom-14 tile in the game world (true at 27.8 N, see src/game/geo/worlds.ts). */
const TILE = (40075016.7 * Math.cos(27.8 * DEG)) / 2 ** MAX_Z;
const bounds = (pts) => pts.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
for (const l of osm.lines) l.box = bounds(l.pts);
for (const p of osm.polys) p.box = bounds(p.rings.flat());
/** Things by the zoom-11 tile they touch, so each file only looks at its neighbourhood. */
const near = (list) => {
  const m = new Map();
  for (const o of list) for (let x = Math.floor(o.box[0] / 8 - 0.02); x <= o.box[2] / 8 + 0.02; x++) for (let y = Math.floor(o.box[1] / 8 - 0.02); y <= o.box[3] / 8 + 0.02; y++) {
    const k = x * 4096 + y;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(o);
  }
  return (x, y) => m.get(Math.floor(x / 8) * 4096 + Math.floor(y / 8)) ?? [];
};
const linesNear = near(osm.lines), polysNear = near(osm.polys), buildingsIn = new Map();
for (let i = 0; i < osm.buildings.length; i += 6) {
  const b = osm.buildings.subarray(i, i + 6), k = Math.floor(b[0]) * 16384 + Math.floor(b[1]);
  if (!buildingsIn.has(k)) buildingsIn.set(k, []);
  buildingsIn.get(k).push(b);
}

// ---------- encode ----------
function encodeTile(z, x, y, bytes) {
  const q = QUANTUM(z), H = new Int32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) H[j * N + i] = Math.round(vertex(z, x * CELLS + i - 1, y * CELLS + j - 1) / q);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i;
    let pred = 0;
    if (i && j) {
      const a = H[k - 1], b = H[k - N];
      pred = Math.min(Math.max(a, b), Math.max(Math.min(a, b), a + b - H[k - N - 1]));
    } else if (i) pred = H[k - 1];
    else if (j) pred = H[k - N];
    const r = H[k] - pred;
    let v = ((r << 1) ^ (r >> 31)) >>> 0;
    while (v >= 0x80) { bytes.push((v & 0x7f) | 0x80); v >>>= 7; }
    bytes.push(v);
  }
}
fs.rmSync(OUT, { recursive: true, force: true });
let total = 0, nFiles = 0;
for (let z = ROOT_Z; z < MAX_Z; z++) {
  const [x0, y0, x1, y1] = files[z];
  let size = 0;
  for (let x = x0; x <= x1; x++) {
    fs.mkdirSync(path.join(OUT, String(z), String(x)), { recursive: true });
    for (let y = y0; y <= y1; y++) {
      const bytes = [], cover = [], feats = [];
      for (let c = 0; c < 4; c++) {
        const cx = x * 2 + (c & 1), cy = y * 2 + (c >> 1);
        encodeTile(z + 1, cx, cy, bytes);
        const classes = [];
        for (let j = 0; j <= CELLS; j++) for (let i = 0; i <= CELLS; i++) classes.push(landAt(z + 1, cx * CELLS + i, cy * CELLS + j));
        encodeCover(classes, cover);
      }
      if (z >= MAX_Z - 2) {
        const side = 2 ** (MAX_Z - z), fx = x * side, fy = y * side;
        encodeFeatures(linesNear(fx, fy), polysNear(fx, fy), fx, fy, side, TILE, feats);
        if (z === MAX_Z - 1) for (let c = 0; c < 4; c++) encodeBuildings(buildingsIn.get((fx + (c & 1)) * 16384 + fy + (c >> 1)) ?? [], TILE, feats);
      }
      const head = Buffer.alloc(8);
      head.writeUInt32LE(bytes.length, 0);
      head.writeUInt32LE(cover.length, 4);
      const gz = zlib.gzipSync(Buffer.concat([head, Uint8Array.from(bytes), Uint8Array.from(cover), Uint8Array.from(feats)]), { level: 9 });
      fs.writeFileSync(path.join(OUT, String(z), String(x), `${y}.bin`), gz);
      size += gz.length;
      nFiles++;
    }
  }
  total += size;
  const n = (x1 - x0 + 1) * (y1 - y0 + 1);
  log(`z${z}: ${n} files, ${(size / 1e6).toFixed(1)} MB, ${(size / n / 1024).toFixed(1)} KB each`);
}
const manifest = {
  version: VERSION, format: 2, cells: CELLS, rootZ: ROOT_Z, maxZ: MAX_Z, files,
  quantum: Object.fromEntries(Array.from({ length: MAX_Z - ROOT_Z }, (_, k) => [ROOT_Z + 1 + k, QUANTUM(ROOT_Z + 1 + k)])),
  /** Where full detail exists (lon/lat), i.e. the area to fly in. */
  detail: { w: lonOf(d11[0], 11), n: latOf(d11[1], 11), e: lonOf(d11[2] + 1, 11), s: latOf(d11[3] + 1, 11) },
  peaks,
  source: "Copernicus DEM GLO-30; ESA WorldCover 2021; OpenStreetMap contributors (ODbL)",
};
fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest));
log(`wrote ${OUT}: ${nFiles} files, ${(total / 1e6).toFixed(1)} MB`);
