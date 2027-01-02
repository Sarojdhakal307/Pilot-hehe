// Builds the true-scale "Real Nepal" map tiles: heights (Copernicus GLO-30), land cover (ESA WorldCover)
// and rivers, roads and buildings (OpenStreetMap).
//
//   node scripts/build-world.mjs [jobs]     → world-data/<VERSION>/ (git-ignored; copy it to the server)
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
// The full-detail area is built in strips of a few zoom-11 columns, each in its own process, so memory
// stays small (jobs = how many at once). The strips leave their heights and land classes at zoom 11
// behind, and the coarse levels are made from those.
//
// Elevation and land cover are read by HTTP range. The OpenStreetMap extract of Nepal (about 400 MB,
// Geofabrik) is downloaded once. Everything stays in scripts/.cache, so a second run needs no network.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { demDownloaded, demSampler } from "./world/dem.mjs";
import { landSampler } from "./world/landcover.mjs";
import { readOsm } from "./world/osm.mjs";
import { encodeBuildings, encodeCover, encodeFeatures } from "./world/encode.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const VERSION = "r6-1";
const OUT = path.join(ROOT, "world-data", VERSION);
const cacheOf = (d) => path.join(ROOT, "scripts", ".cache", d);
const OSM = path.join(cacheOf("osm"), "nepal.osm.pbf");

const CELLS = 64, N = CELLS + 3;
const ROOT_Z = 7, BASE_Z = 11, MAX_Z = 14;
/**
 * The full-detail area: for each zoom-11 row from DETAIL_Y down, the first and last tile. It is every
 * tile within 8 km of Nepal (the OpenStreetMap border and the outline drawn on the game's map), plus
 * the surroundings of Everest.
 */
const DETAIL_Y = 841;
const DETAIL_ROWS = [
  [1481, 1490], [1481, 1492], [1481, 1493], [1480, 1494], [1480, 1495], [1480, 1497], [1480, 1498], [1479, 1502], [1479, 1503], [1479, 1503],
  [1478, 1504], [1478, 1506], [1479, 1509], [1480, 1509], [1482, 1512], [1484, 1519], [1486, 1524], [1487, 1526], [1488, 1526], [1491, 1526],
  [1493, 1526], [1494, 1526], [1505, 1526], [1505, 1526], [1506, 1526], [1507, 1526], [1511, 1526], [1515, 1525],
];
const X0 = Math.min(...DETAIL_ROWS.map((r) => r[0])), X1 = Math.max(...DETAIL_ROWS.map((r) => r[1])), Y1 = DETAIL_Y + DETAIL_ROWS.length - 1;
const inDetail = (x, y) => { const r = DETAIL_ROWS[y - DETAIL_Y]; return !!r && x >= r[0] && x <= r[1]; };
const STRIP = 7;
/** The coarse surroundings seen on the horizon. */
const BASE = { w: 78.9, s: 25.3, e: 89.3, n: 31.3 };
const QUANTUM = (z) => (z >= 12 ? 0.5 : 1);

/** Published summit heights. GLO-30 reads sharp summits up to 250 m low, so each is raised to its true height. */
const PEAKS = [
  ["everest", 86.925, 27.9881, 8849], ["lhotse", 86.9333, 27.9617, 8516], ["makalu", 87.0889, 27.8897, 8485], ["chooyu", 86.6608, 28.0942, 8188],
  ["langtang", 85.5183, 28.2564, 7227], ["gaurishankar", 86.3361, 27.9533, 7134], ["amadablam", 86.8611, 27.8614, 6812],
  ["kanchenjunga", 88.1475, 27.7025, 8586], ["dhaulagiri", 83.4933, 28.6967, 8167], ["manaslu", 84.5597, 28.5497, 8163], ["annapurna", 83.8203, 28.5961, 8091],
  ["machapuchare", 83.9494, 28.495, 6993],
];
const PEAK_SEARCH = 500, PEAK_RADIUS = 450; // metres (wider for big lifts)

const DEG = Math.PI / 180;
const tileX = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const tileY = (lat, z) => ((1 - Math.asinh(Math.tan(lat * DEG)) / Math.PI) / 2) * 2 ** z;
const lonOf = (x, z) => (x / 2 ** z) * 360 - 180;
const latOf = (y, z) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / DEG;
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);
/** The most common class. */
const mode = (list) => { const n = new Uint8Array(8); let best = list[0]; for (const c of list) if (++n[c] > n[best]) best = c; return best; };
const AROUND = [[0, 0], [-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

const stripFile = (k) => path.join(cacheOf("strips"), `${VERSION}-${k}.bin`);
const arg = process.argv.indexOf("--strip");
if (arg > 0) await buildStrip(Number(process.argv[arg + 1]));
else await buildAll(Number(process.argv[2]) || 2);

// ---------- files ----------
/** Writes one file. vertex(z, gx, gy) and landAt(z, gx, gy) give the ground at a grid vertex; feats: its features. */
function writeTile(z, x, y, vertex, landAt, feats) {
  const bytes = [], cover = [];
  for (let c = 0; c < 4; c++) {
    const cx = x * 2 + (c & 1), cy = y * 2 + (c >> 1);
    encodeTile(z + 1, cx, cy, vertex, bytes);
    const classes = [];
    for (let j = 0; j <= CELLS; j++) for (let i = 0; i <= CELLS; i++) classes.push(landAt(z + 1, cx * CELLS + i, cy * CELLS + j));
    encodeCover(classes, cover);
  }
  const head = Buffer.alloc(8);
  head.writeUInt32LE(bytes.length, 0);
  head.writeUInt32LE(cover.length, 4);
  const gz = zlib.gzipSync(Buffer.concat([head, Uint8Array.from(bytes), Uint8Array.from(cover), Uint8Array.from(feats)]), { level: 9 });
  fs.mkdirSync(path.join(OUT, String(z), String(x)), { recursive: true });
  fs.writeFileSync(path.join(OUT, String(z), String(x), `${y}.bin`), gz);
  return gz.length;
}
function encodeTile(z, x, y, vertex, bytes) {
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

// ---------- one strip of the full-detail area ----------
async function buildStrip(strip) {
const sx0 = X0 + strip * STRIP, sx1 = Math.min(X1, sx0 + STRIP - 1), mine = [];
for (let y = DETAIL_Y; y <= Y1; y++) for (let x = sx0; x <= sx1; x++) if (inDetail(x, y)) mine.push([x, y]);
const sy0 = Math.min(...mine.map((t) => t[1])), sy1 = Math.max(...mine.map((t) => t[1]));
// wide enough that a summit near the edge is raised the same way by both strips
const PAD = 96;
const gx0 = sx0 * 8 * CELLS - PAD, gy0 = sy0 * 8 * CELLS - PAD;
const gw = (sx1 + 1 - sx0) * 8 * CELLS + 1 + 2 * PAD, gh = (sy1 + 1 - sy0) * 8 * CELLS + 1 + 2 * PAD;
const gLon = (i) => lonOf((gx0 + i) / CELLS, MAX_Z), gLat = (j) => latOf((gy0 + j) / CELLS, MAX_Z);
const box = { w: gLon(0), e: gLon(gw - 1), n: gLat(0), s: gLat(gh - 1) };
const fine = new Float32Array(gw * gh);
{
  const dem = await demSampler(box, 0);
  log(`30 m elevation ready (${demDownloaded()} MB downloaded)`);
  for (let j = 0; j < gh; j++) { const lat = gLat(j); for (let i = 0; i < gw; i++) fine[j * gw + i] = dem(gLon(i), lat); }
}

const peaks = {};
for (const [id, lon, lat, height] of PEAKS) {
  const ci = tileX(lon, MAX_Z) * CELLS - gx0, cj = tileY(lat, MAX_Z) * CELLS - gy0;
  const edge = 40; // samples: room for the search and the raised cone
  if (ci < edge || cj < edge || ci > gw - edge || cj > gh - edge) continue;
  const cell = (40075016.7 * Math.cos(lat * DEG)) / 2 ** MAX_Z / CELLS;
  const around = (r, fn) => {
    const n = Math.ceil(r / cell);
    return (oi, oj) => { for (let j = oj - n; j <= oj + n; j++) for (let i = oi - n; i <= oi + n; i++) fn(i, j, Math.hypot(i - oi, j - oj) * cell); };
  };
  let top = -1, pi = 0, pj = 0;
  around(PEAK_SEARCH, (i, j, d) => { const h = fine[j * gw + i]; if (d <= PEAK_SEARCH && h > top) { top = h; pi = i; pj = j; } })(Math.round(ci), Math.round(cj));
  const lift = height - top;
  const radius = Math.max(PEAK_RADIUS, lift * 3.5);
  around(radius, (i, j, d) => { const t = Math.max(0, 1 - d / radius); if (t > 0 && i >= 0 && j >= 0 && i < gw && j < gh) fine[j * gw + i] += lift * t * t; })(pi, pj);
  peaks[id] = { lon: +gLon(pi).toFixed(6), lat: +gLat(pj).toFixed(6), height, lifted: Math.round(lift) };
}
log(`summits raised: ${Object.entries(peaks).map(([k, p]) => `${k} +${p.lifted}`).join(", ") || "none"}`);


// land cover at 34 m
const land = new Uint8Array(gw * gh);
{
  const cover = await landSampler(box, 1, cacheOf("cover"), log);
  const c = [0, 0, 0, 0, 0];
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    let k = 0;
    for (const [a, b] of [[0, 0], [-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) c[k++] = cover(gLon(i + a), gLat(j + b));
    land[j * gw + i] = mode(c);
  }
}
const vertex = (z, gx, gy) => { const s = 2 ** (MAX_Z - z); return fine[(gy * s - gy0) * gw + gx * s - gx0]; };
/** Land class at a grid vertex of zoom z: the most common one around it. */
const landAt = (z, gx, gy) => {
  const s = 2 ** (MAX_Z - z), i = gx * s - gx0, j = gy * s - gy0, r = s / 3;
  return s === 1 ? land[j * gw + i] : mode(AROUND.map(([a, b]) => land[Math.round(j + b * r) * gw + Math.round(i + a * r)]));
};

// roads, rivers, buildings (with some room, so what crosses the edge is whole there)
const osm = readOsm(OSM, { w: box.w - 0.05, e: box.e + 0.05, n: box.n + 0.05, s: box.s - 0.05 }, log);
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

const count = {}, size = {};
for (const [tx, ty] of mine) for (let z = BASE_Z; z < MAX_Z; z++) {
  const n = 2 ** (z - BASE_Z);
  for (let x = tx * n; x < (tx + 1) * n; x++) for (let y = ty * n; y < (ty + 1) * n; y++) {
    const feats = [];
    if (z >= MAX_Z - 2) {
      const side = 2 ** (MAX_Z - z), fx = x * side, fy = y * side;
      encodeFeatures(linesNear(fx, fy), polysNear(fx, fy), fx, fy, side, TILE, feats);
      if (z === MAX_Z - 1) for (let c = 0; c < 4; c++) encodeBuildings(buildingsIn.get((fx + (c & 1)) * 16384 + fy + (c >> 1)) ?? [], TILE, feats);
    }
    size[z] = (size[z] ?? 0) + writeTile(z, x, y, vertex, landAt, feats);
    count[z] = (count[z] ?? 0) + 1;
  }
}
// what the coarse levels need: height and class at every zoom-11 vertex of these tiles
const V = CELLS + 1, heights = new Float32Array(mine.length * V * V), classes = new Uint8Array(mine.length * V * V);
mine.forEach(([x, y], t) => {
  for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
    heights[(t * V + j) * V + i] = vertex(BASE_Z, x * CELLS + i, y * CELLS + j);
    classes[(t * V + j) * V + i] = landAt(BASE_Z, x * CELLS + i, y * CELLS + j);
  }
});
const info = Buffer.from(JSON.stringify({ mine, peaks, count, size })), head = Buffer.alloc(4);
head.writeUInt32LE(info.length);
fs.writeFileSync(stripFile(strip), Buffer.concat([head, info, Buffer.from(heights.buffer), classes]));
log(`${mine.length} zoom-11 tiles, ${(Object.values(size).reduce((a, b) => a + b, 0) / 1e6).toFixed(1)} MB, ${Math.round(process.resourceUsage().maxRSS / 1024)} MB of memory`);
}

// ---------- everything ----------
async function buildAll(jobs) {
  if (!fs.existsSync(OSM)) {
    log("downloading the OpenStreetMap extract of Nepal (about 400 MB)");
    fs.mkdirSync(path.dirname(OSM), { recursive: true });
    const res = await fetch("https://download.geofabrik.de/asia/nepal-latest.osm.pbf");
    if (!res.ok) throw new Error(`HTTP ${res.status} for the OpenStreetMap extract`);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(`${OSM}.part`));
    fs.renameSync(`${OSM}.part`, OSM);
  }
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(cacheOf("strips"), { recursive: true });
  const strips = Array.from({ length: Math.ceil((X1 - X0 + 1) / STRIP) }, (_, k) => k), todo = [...strips];
  log(`${strips.length} strips, ${jobs} at a time`);
  await Promise.all(Array.from({ length: jobs }, async () => {
    for (let k; (k = todo.shift()) !== undefined; ) await new Promise((resolve, reject) => {
      const p = spawn(process.execPath, [fileURLToPath(import.meta.url), "--strip", String(k)], { stdio: ["ignore", "pipe", "inherit"] });
      p.stdout.on("data", (d) => process.stdout.write(String(d).replace(/^(?=.)/gm, `strip ${k} `)));
      p.on("error", reject);
      p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`strip ${k} failed`))));
    });
  }));

  // the strips' zoom-11 grids, side by side
  const gw = (X1 + 1 - X0) * CELLS + 1, gh = (Y1 + 1 - DETAIL_Y) * CELLS + 1, V = CELLS + 1;
  const H = new Float32Array(gw * gh).fill(NaN), L = new Uint8Array(gw * gh), peaks = {}, count = {}, size = {};
  for (const k of strips) {
    const b = fs.readFileSync(stripFile(k)), n = b.readUInt32LE(0), info = JSON.parse(b.subarray(4, 4 + n)), at = 4 + n, len = info.mine.length * V * V;
    Object.assign(peaks, info.peaks);
    for (const z in info.count) { count[z] = (count[z] ?? 0) + info.count[z]; size[z] = (size[z] ?? 0) + info.size[z]; }
    info.mine.forEach(([x, y], t) => {
      for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
        const from = (t * V + j) * V + i, to = ((y - DETAIL_Y) * CELLS + j) * gw + (x - X0) * CELLS + i;
        H[to] = b.readFloatLE(at + from * 4);
        L[to] = b[at + len * 4 + from];
      }
    });
  }

  const files = {};
  for (let z = ROOT_Z; z < BASE_Z; z++) files[z] = [Math.floor(tileX(BASE.w, z)), Math.floor(tileY(BASE.n, z)), Math.floor(tileX(BASE.e, z)), Math.floor(tileY(BASE.s, z))];
  const r = files[ROOT_Z], around = { w: lonOf(r[0], ROOT_Z) - 0.02, n: latOf(r[1], ROOT_Z) + 0.02, e: lonOf(r[2] + 1, ROOT_Z) + 0.02, s: latOf(r[3] + 1, ROOT_Z) - 0.02 };
  const dem = await demSampler(around, 3); // 8x overview, about 240 m
  const cover = await landSampler(around, 4, cacheOf("cover"), log);
  log(`surroundings ready (${demDownloaded()} MB downloaded)`);
  // coarse vertices over the detail area reuse the fine ones, so levels agree
  const at = (z, gx, gy) => {
    const s = 2 ** (BASE_Z - z), i = gx * s - X0 * CELLS, j = gy * s - DETAIL_Y * CELLS;
    return i >= 0 && j >= 0 && i < gw && j < gh && !Number.isNaN(H[j * gw + i]) ? j * gw + i : -1;
  };
  const vertex = (z, gx, gy) => { const k = at(z, gx, gy); return k >= 0 ? H[k] : dem(lonOf(gx / CELLS, z), latOf(gy / CELLS, z)); };
  const landAt = (z, gx, gy) => {
    const k = at(z, gx, gy);
    if (k >= 0 && z === BASE_Z) return L[k];
    const s = 2 ** (BASE_Z - z) / 3;
    return mode(AROUND.map(([a, b]) => {
      const x = gx + a / 3, y = gy + b / 3, n = k + Math.round(b * s) * gw + Math.round(a * s);
      return k >= 0 && !Number.isNaN(H[n] ?? NaN) ? L[n] : cover(lonOf(x / CELLS, z), latOf(y / CELLS, z));
    }));
  };
  for (let z = ROOT_Z; z < BASE_Z; z++) for (let x = files[z][0]; x <= files[z][2]; x++) for (let y = files[z][1]; y <= files[z][3]; y++) {
    size[z] = (size[z] ?? 0) + writeTile(z, x, y, vertex, landAt, []);
    count[z] = (count[z] ?? 0) + 1;
  }
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  for (const z in size) log(`z${z}: ${count[z]} files, ${(size[z] / 1e6).toFixed(1)} MB, ${(size[z] / count[z] / 1024).toFixed(1)} KB each`);
  const missing = PEAKS.filter((p) => !peaks[p[0]]);
  if (missing.length) throw new Error(`no strip holds ${missing.map((p) => p[0]).join(", ")}`);
  fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify({
    version: VERSION, format: 3, cells: CELLS, rootZ: ROOT_Z, maxZ: MAX_Z, files,
    quantum: Object.fromEntries(Array.from({ length: MAX_Z - ROOT_Z }, (_, k) => [ROOT_Z + 1 + k, QUANTUM(ROOT_Z + 1 + k)])),
    /** Where full detail exists, i.e. the area to fly in: for each row of tiles of zoom z, the first and last. */
    detail: { z: BASE_Z, y: DETAIL_Y, rows: DETAIL_ROWS },
    peaks,
    source: "Copernicus DEM GLO-30; ESA WorldCover 2021; OpenStreetMap contributors (ODbL)",
  }));
  for (const k of strips) fs.rmSync(stripFile(k));
  log(`wrote ${OUT}: ${sum(count)} files, ${(sum(size) / 1e6).toFixed(1)} MB`);
}
