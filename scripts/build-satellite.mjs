// Ground colour of the Kathmandu Valley from Sentinel-2 satellite pictures (10 m per pixel).
//
//   node scripts/build-satellite.mjs        → public/terrain/kathmandu-sat-v1-*.webp
//
// Several clear autumn scenes are read by HTTP range (Sentinel-2 L2A cloud-optimised GeoTIFFs, AWS Open
// Data, no key) and every pixel takes the middle of the dates, which drops clouds and their shadows.
// The result lies on the game's own projection, north up, and is stored as
//   light:  brightness at 10 m (and a half-size copy for phones), one channel
//   colour: the same picture at 40 m; the eye doesn't miss fine colour
// Values are ((reflectance - HAZE) * GAIN / 1.12) ^ (1 / 2.8): the square root of the terrain shader's palette scale.
// Needs Google Chrome for the WebP encoding. About 600 MB is downloaded once into scripts/.cache/sat.
//
// Contains modified Copernicus Sentinel data (2024, 2025, 2026).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CACHE = path.join(ROOT, "scripts", ".cache", "sat");
const OUT = path.join(ROOT, "public", "terrain");
const NAME = "kathmandu-sat-v1";
const SCENES = ["2025/10/S2C_45RUL_20251016_0", "2025/10/S2B_45RUL_20251021_0", "2025/11/S2B_45RUL_20251110_0", "2025/11/S2C_45RUL_20251125_0", "2024/12/S2B_45RUL_20241215_0", "2026/10/S2A_45RUL_20261023_1", "2026/10/S2B_45RUL_20261026_0"];
const BANDS = ["B04", "B03", "B02"];
/** Lifts reflectance to the brightness the game's own ground colours have. */
const GAIN = 2;
/** Haze the atmospheric correction left over shaded woods (reflectance of red, green, blue). */
const HAZE = [0, 0.004, 0.007];

// ---------- where: must match SATELLITE in src/game/world/satellite.ts ----------
const DEG = Math.PI / 180, A = 6378137;
const WIDTH = 4096, HEIGHT = 3072, PIXEL = 10; // world metres
const CENTRE = { lon: 85.36, lat: 27.7 };
// the "real" world's projection (REAL_PROJECTION in src/game/geo/worlds.ts)
const R = A * Math.cos(27.8 * DEG), mercY = (lat) => Math.asinh(Math.tan(lat * DEG));
const X0 = (CENTRE.lon - 84.2) * DEG * R - (WIDTH * PIXEL) / 2, Z0 = (mercY(28.4) - mercY(CENTRE.lat)) * R - (HEIGHT * PIXEL) / 2;
const toGeo = (x, z) => [84.2 + x / R / DEG, Math.atan(Math.sinh(mercY(28.4) - z / R)) / DEG];

/** WGS84 to UTM zone 45 north (EPSG:32645). */
function utm(lon, lat) {
  const e2 = 0.00669437999014, ep = e2 / (1 - e2), k0 = 0.9996, f = lat * DEG, s = Math.sin(f), c = Math.cos(f), t = Math.tan(f);
  const n = A / Math.sqrt(1 - e2 * s * s), T = t * t, C = ep * c * c, a = (lon - 87) * DEG * c;
  const m = A * ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * f - ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * f)
    + ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * f) - ((35 * e2 ** 3) / 3072) * Math.sin(6 * f));
  return [500000 + k0 * n * (a + ((1 - T + C) * a ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep) * a ** 5) / 120),
    k0 * (m + n * t * ((a * a) / 2 + ((5 - T + 9 * C + 4 * C * C) * a ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * ep) * a ** 6) / 720))];
}

// ---------- GeoTIFF (tiled, deflate, uint16, predictor 2) ----------
fs.mkdirSync(CACHE, { recursive: true });
async function range(file, from, to) {
  const cached = path.join(CACHE, `${file.replaceAll("/", "-")}-${from}-${to}`);
  if (fs.existsSync(cached)) return fs.readFileSync(cached);
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/45/R/UL/${file}`, { headers: { Range: `bytes=${from}-${to}` } });
      if (res.status !== 206) throw new Error(`HTTP ${res.status} for ${file}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(`${cached}.part`, buf);
      fs.renameSync(`${cached}.part`, cached);
      return buf;
    } catch (e) {
      if (attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
}

/** The part of a full-resolution band that covers a pixel box, as one array. */
async function readBand(file, box) {
  const head = await range(file, 0, 65535), ifd = head.readUInt32LE(4), tags = {};
  for (let i = 0; i < head.readUInt16LE(ifd); i++) {
    const o = ifd + 2 + i * 12, type = head.readUInt16LE(o + 2), n = head.readUInt32LE(o + 4);
    if (type !== 3 && type !== 4) continue;
    const size = type === 3 ? 2 : 4, p = n * size <= 4 ? o + 8 : head.readUInt32LE(o + 8);
    tags[head.readUInt16LE(o)] = Array.from({ length: n }, (_, k) => (type === 3 ? head.readUInt16LE(p + k * 2) : head.readUInt32LE(p + k * 4)));
  }
  const w = tags[256][0], t = tags[322][0], across = Math.ceil(w / t);
  if (w !== 10980 || tags[258][0] !== 16 || tags[259][0] !== 8 || tags[317][0] !== 2) throw new Error(`${file}: unexpected format`);
  const W = box.x1 - box.x0, out = new Uint16Array(W * (box.y1 - box.y0)), jobs = [];
  for (let by = Math.floor(box.y0 / t); by * t < box.y1; by++) for (let bx = Math.floor(box.x0 / t); bx * t < box.x1; bx++) jobs.push([bx, by]);
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let j; (j = jobs.shift()); ) {
      const [bx, by] = j, k = by * across + bx;
      const raw = zlib.inflateSync(await range(file, tags[324][k], tags[324][k] + tags[325][k] - 1));
      const px = new Uint16Array(new Uint8Array(raw).buffer);
      for (let y = 0; y < t; y++) {
        for (let x = 1; x < t; x++) px[y * t + x] += px[y * t + x - 1];
        const Y = by * t + y;
        if (Y < box.y0 || Y >= box.y1) continue;
        const a = Math.max(box.x0, bx * t), b = Math.min(box.x1, bx * t + t);
        out.set(px.subarray(y * t + a - bx * t, y * t + b - bx * t), (Y - box.y0) * W + a - box.x0);
      }
    }
  }));
  return out;
}

// ---------- resample and take the middle of the dates ----------
const t0 = Date.now(), log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);
// the map between the two grids is smooth: work it out every 64 pixels and interpolate
const STEP = 64, GW = WIDTH / STEP + 1, GH = HEIGHT / STEP + 1, gx = new Float64Array(GW * GH), gy = new Float64Array(GW * GH);
for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
  const [e, n] = utm(...toGeo(X0 + i * STEP * PIXEL, Z0 + j * STEP * PIXEL));
  gx[j * GW + i] = (e - 300000) / 10 - 0.5;
  gy[j * GW + i] = (3100020 - n) / 10 - 0.5;
}
const min = (a) => a.reduce((m, v) => Math.min(m, v), Infinity), max = (a) => a.reduce((m, v) => Math.max(m, v), -Infinity);
const box = { x0: Math.floor(min(gx)) - 3, x1: Math.ceil(max(gx)) + 4, y0: Math.floor(min(gy)) - 3, y1: Math.ceil(max(gy)) + 4 };
if (box.x0 < 0 || box.y0 < 0 || box.x1 > 10980 || box.y1 > 10980) throw new Error("the area leaves the satellite tile");
const BW = box.x1 - box.x0;
const cubic = (t) => [(((-t + 2) * t - 1) * t) / 2, ((3 * t - 5) * t * t + 2) / 2, (((-3 * t + 4) * t + 1) * t) / 2, ((t - 1) * t * t) / 2];

const loaded = [];
for (const s of SCENES) {
  loaded.push(await Promise.all(BANDS.map((b) => readBand(`${s}_L2A/${b}.tif`, box))));
  log(s);
}
// dates are ranked by brightness, so a pixel's three colours always belong together
const mid = loaded.length >> 1, order = loaded.map((_, i) => i), sum = new Float64Array(loaded.length);
const chosen = BANDS.map(() => new Float32Array(loaded[0][0].length));
for (let i = 0; i < chosen[0].length; i++) {
  loaded.forEach((s, k) => { sum[k] = s[0][i] ? s[0][i] + s[1][i] + s[2][i] : 1e9; });
  order.sort((a, b) => sum[a] - sum[b]);
  // the middle three averaged: less noise, still no clouds
  const [a, m, c] = [loaded[order[mid - 1]], loaded[order[mid]], loaded[order[mid + 1]]];
  for (let b = 0; b < 3; b++) chosen[b][i] = (a[b][i] + m[b][i] * 2 + c[b][i]) / 4;
}
const rgb = new Float32Array(WIDTH * HEIGHT * 3);
for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
  const u = (x + 0.5) / STEP, v = (y + 0.5) / STEP, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, g = j * GW + i;
  const at = (a) => (a[g] * (1 - fu) + a[g + 1] * fu) * (1 - fv) + (a[g + GW] * (1 - fu) + a[g + GW + 1] * fu) * fv;
  const sx = at(gx) - box.x0, sy = at(gy) - box.y0, ix = Math.floor(sx), iy = Math.floor(sy), wx = cubic(sx - ix), wy = cubic(sy - iy);
  for (let b = 0; b < 3; b++) {
    let s = 0;
    for (let n = 0; n < 4; n++) for (let m = 0; m < 4; m++) s += chosen[b][(iy + n - 1) * BW + ix + m - 1] * wx[m] * wy[n];
    rgb[(y * WIDTH + x) * 3 + b] = Math.max(s / 10000 - HAZE[b], 0.002); // the archive has already taken the sensor's offset out
  }
}
log("resampled");

// ---------- write ----------
const code = (v) => Math.min(255, Math.round(255 * ((v * GAIN) / 1.12) ** (1 / 2.8)));
/** Averages n x n pixels of reflectance. */
function shrink(n) {
  const w = WIDTH / n, h = HEIGHT / n, out = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let b = 0; b < 3; b++) {
    let s = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) s += rgb[((y * n + j) * WIDTH + x * n + i) * 3 + b];
    out[(y * w + x) * 3 + b] = s / (n * n);
  }
  return { w, h, rgb: out };
}
const colour = (p) => ({ ...p, channels: 3, data: Uint8Array.from(p.rgb, code) });
/** The brightness of the coded colours, weighed as the terrain shader does. */
function light(p) {
  const data = new Uint8Array(p.w * p.h);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(code(p.rgb[i * 3]) * 0.3 + code(p.rgb[i * 3 + 1]) * 0.59 + code(p.rgb[i * 3 + 2]) * 0.11);
  return { ...p, channels: 1, data };
}
const pictures = [["light", light({ w: WIDTH, h: HEIGHT, rgb }), 0.86], ["light-half", light(shrink(2)), 0.86], ["colour", colour(shrink(4)), 0.85]];
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage();
for (const [name, p, quality] of pictures) {
  const url = await page.evaluate(async ({ b64, w, h, channels, quality }) => {
    const src = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), canvas = new OffscreenCanvas(w, h), ctx = canvas.getContext("2d"), img = ctx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      for (let b = 0; b < 3; b++) img.data[i * 4 + b] = src[channels === 1 ? i : i * 3 + b];
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/webp", quality });
    return new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(blob); });
  }, { b64: Buffer.from(p.data).toString("base64"), w: p.w, h: p.h, channels: p.channels, quality });
  const file = path.join(OUT, `${NAME}-${name}.webp`);
  fs.writeFileSync(file, Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
  log(`${path.basename(file)}: ${p.w}x${p.h}, ${(fs.statSync(file).size / 1e6).toFixed(2)} MB`);
}
await browser.close();
