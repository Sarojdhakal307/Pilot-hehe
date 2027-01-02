// ESA WorldCover 2021 (10 m land cover from Sentinel satellites), read by HTTP range at reduced size.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

/** Land classes in the map files. */
export const LAND = { grass: 0, forest: 1, crop: 2, built: 3, bare: 4, snow: 5, water: 6 };
const FROM = new Uint8Array(256);
for (const [k, v] of [[10, 1], [40, 2], [50, 3], [60, 4], [70, 5], [80, 6]]) FROM[k] = v;

/** Loads a lon/lat box at one overview (1 = 20 m, 4 = 150 m); returns class(lon, lat). */
export async function landSampler(box, level, cacheDir, log = () => {}) {
  fs.mkdirSync(cacheDir, { recursive: true });
  let fetched = 0;
  const range = async (name, from, to) => {
    const file = path.join(cacheDir, `${name}-${from}-${to}`);
    if (fs.existsSync(file)) return fs.readFileSync(file);
    const url = `https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_${name}_Map.tif`;
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, { headers: { Range: `bytes=${from}-${to}` } });
        if (res.status !== 206) throw new Error(`HTTP ${res.status} for ${url}`);
        const buf = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(`${file}.part`, buf);
        fs.renameSync(`${file}.part`, file);
        fetched += buf.length;
        return buf;
      } catch (e) {
        if (attempt >= 5) throw e;
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
      }
    }
  };
  const maps = new Map(), jobs = [];
  for (let la = Math.floor(box.s / 3) * 3; la <= box.n; la += 3) for (let lo = Math.floor(box.w / 3) * 3; lo <= box.e; lo += 3) {
    const name = `N${String(la).padStart(2, "0")}E${String(lo).padStart(3, "0")}`, head = await range(name, 0, 65535);
    let ifd = head.readUInt32LE(4);
    for (let l = 0; l < level; l++) ifd = head.readUInt32LE(ifd + 2 + head.readUInt16LE(ifd) * 12);
    const tag = {};
    for (let i = 0; i < head.readUInt16LE(ifd); i++) { const o = ifd + 2 + i * 12; tag[head.readUInt16LE(o)] = [head.readUInt16LE(o + 2), head.readUInt32LE(o + 4), o + 8]; }
    const one = (t) => (tag[t][0] === 3 ? head.readUInt16LE(tag[t][2]) : head.readUInt32LE(tag[t][2]));
    const list = (t, k) => head.readUInt32LE((tag[t][1] === 1 ? tag[t][2] : head.readUInt32LE(tag[t][2])) + (tag[t][1] === 1 ? 0 : k * 4));
    const m = { w: one(256), t: one(322), blocks: new Map(), la, lo };
    maps.set(la * 1000 + lo, m);
    const px = (lon) => Math.min(m.w - 1, Math.max(0, Math.floor(((lon - lo) / 3) * m.w))), py = (lat) => Math.min(m.w - 1, Math.max(0, Math.floor(((la + 3 - lat) / 3) * m.w)));
    const across = Math.ceil(m.w / m.t);
    for (let y = Math.floor(py(box.n) / m.t); y <= Math.floor(py(box.s) / m.t); y++) for (let x = Math.floor(px(box.w) / m.t); x <= Math.floor(px(box.e) / m.t); x++) {
      const k = y * across + x, off = list(324, k), len = list(325, k);
      jobs.push(async () => { m.blocks.set(k, zlib.inflateSync(await range(name, off, off + len - 1))); });
    }
  }
  await Promise.all(Array.from({ length: 6 }, async () => { for (let j; (j = jobs.shift()); ) await j(); }));
  log(`land cover at overview ${level} ready (${(fetched / 1e6).toFixed(0)} MB downloaded)`);
  return (lon, lat) => {
    const la = Math.floor(lat / 3) * 3, lo = Math.floor(lon / 3) * 3, m = maps.get(la * 1000 + lo);
    if (!m) return 0;
    const x = Math.min(m.w - 1, Math.floor(((lon - lo) / 3) * m.w)), y = Math.min(m.w - 1, Math.floor(((la + 3 - lat) / 3) * m.w));
    const b = m.blocks.get(Math.floor(y / m.t) * Math.ceil(m.w / m.t) + Math.floor(x / m.t));
    return b ? FROM[b[(y % m.t) * m.t + (x % m.t)]] : 0;
  };
}
