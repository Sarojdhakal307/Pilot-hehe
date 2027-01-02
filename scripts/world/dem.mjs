// Copernicus GLO-30 elevation, read by HTTP range and kept in scripts/.cache/dem.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const CACHE = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), ".cache", "dem");

// ---------- Copernicus GLO-30 (cloud-optimised GeoTIFF: tiled, deflate, float32, predictor 3) ----------
fs.mkdirSync(CACHE, { recursive: true });
let downloaded = 0;
/** Megabytes fetched so far (nothing when it is all cached). */
export const demDownloaded = () => Math.round(downloaded / 1e6);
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
export async function demSampler(box, level) {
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
