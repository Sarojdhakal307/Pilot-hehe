// Reads what the Real Nepal map needs (roads, rivers, lakes, taxiways, buildings) from an
// OpenStreetMap extract (.osm.pbf). Streams the file, so memory stays small.
// Positions are returned in tile units at zoom 14 (x east, y south).
import fs from "node:fs";
import zlib from "node:zlib";

const DEG = Math.PI / 180, Z = 2 ** 14;
const mx = (lon) => ((lon + 180) / 360) * Z;
const my = (lat) => ((1 - Math.asinh(Math.tan(lat * DEG)) / Math.PI) / 2) * Z;

/** Line kinds in the map files. */
export const KIND = { major: 0, medium: 1, minor: 2, taxiway: 3, river: 4 };
const ROADS = {
  motorway: 0, trunk: 0, primary: 0, motorway_link: 0, trunk_link: 0, primary_link: 0,
  secondary: 1, tertiary: 1, secondary_link: 1, tertiary_link: 1, unclassified: 2, residential: 2,
};

// ---------- protobuf ----------
export class Reader {
  constructor(buf, pos = 0, end = buf.length) { this.b = buf; this.p = pos; this.e = end; }
  varint() {
    const b = this.b;
    let v = 0, m = 1, c;
    do { c = b[this.p++]; v += (c & 127) * m; m *= 128; } while (c & 128);
    return v;
  }
  /** Signed (zigzag); ids are larger than 32 bits, so no bit operations. */
  sint() { const v = this.varint(); return v % 2 ? -(v + 1) / 2 : v / 2; }
  /** Calls fn(field, this) for each field; fn returns true when it has read the value. */
  each(fn) {
    while (this.p < this.e) {
      const tag = this.varint(), field = tag >>> 3, type = tag & 7;
      if (type === 2) {
        const n = this.varint(), end = this.p + n;
        fn(field, new Reader(this.b, this.p, end));
        this.p = end;
      } else if (type === 0) fn(field, this.varint());
      else this.p += type === 1 ? 8 : 4;
    }
  }
  bytes() { return this.b.subarray(this.p, this.e); }
  all(signed, delta) {
    const out = [];
    let a = 0;
    while (this.p < this.e) { const v = signed ? this.sint() : this.varint(); a = delta ? a + v : v; out.push(a); }
    return out;
  }
}

/** Yields each data block of the file with its offset. from: skip blocks before this offset. */
export function* blocks(fd, from = 0) {
  const size = fs.fstatSync(fd).size, len = Buffer.alloc(4);
  for (let at = from; at < size; ) {
    const start = at;
    fs.readSync(fd, len, 0, 4, at);
    const hn = len.readUInt32BE(0), head = Buffer.alloc(hn);
    fs.readSync(fd, head, 0, hn, at + 4);
    let type = "", n = 0;
    new Reader(head).each((f, v) => { if (f === 1) type = v.bytes().toString(); else if (f === 3) n = v; });
    at += 4 + hn + n;
    if (type !== "OSMData") continue;
    const blob = Buffer.alloc(n);
    fs.readSync(fd, blob, 0, n, start + 4 + hn);
    let data = null;
    new Reader(blob).each((f, v) => { if (f === 1) data = v.bytes(); else if (f === 3) data = zlib.inflateSync(v.bytes()); });
    yield { start, data };
  }
}
export function parseBlock(data) {
  const b = { strings: null, groups: [], gran: 100, lat0: 0, lon0: 0 };
  new Reader(data).each((f, v) => {
    if (f === 1) b.strings = v;
    else if (f === 2) b.groups.push(v);
    else if (f === 17) b.gran = v;
    else if (f === 19) b.lat0 = v;
    else if (f === 20) b.lon0 = v;
  });
  return b;
}
export const stringTable = (r) => { const s = []; r.each((f, v) => { if (f === 1) s.push(v.bytes().toString()); }); return s; };
export function tagsOf(keys, vals, S) { const t = {}; for (let i = 0; i < keys.length; i++) t[S[keys[i]]] = S[vals[i]]; return t; }

const isWater = (t) => t.natural === "water" || t.waterway === "riverbank" || t.landuse === "reservoir" || t.water === "river";

/** box: lon/lat {w, s, e, n}. */
export function readOsm(file, box, log = () => {}) {
  const fd = fs.openSync(file, "r");
  // nodes inside the box, in id order as in the file
  let ids = new Float64Array(1 << 20), px = new Float64Array(1 << 20), py = new Float64Array(1 << 20), n = 0;
  const grow = (a) => { const b = new Float64Array(a.length * 2); b.set(a); return b; };
  const find = (id) => {
    let lo = 0, hi = n - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1, v = ids[m]; if (v === id) return m; if (v < id) lo = m + 1; else hi = m - 1; }
    return -1;
  };
  const lines = [], polys = [], rels = [], buildings = [];
  const wayRefs = new Map();
  let waysFrom = -1, wanted = null;

  const box4 = (pts, tags) => {
    // smallest rectangle along the longest wall
    let best = 0, ang = 0, cx = 0, cy = 0;
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1], l = dx * dx + dy * dy;
      if (l > best) { best = l; ang = Math.atan2(dy, dx); }
    }
    const c = Math.cos(ang), s = Math.sin(ang);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, y] of pts) { const a = x * c + y * s, b = y * c - x * s; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
    const a = (a0 + a1) / 2, b = (b0 + b1) / 2;
    cx = a * c - b * s; cy = a * s + b * c;
    const num = (v) => { const x = parseFloat(v); return x > 0 ? x : 0; };
    buildings.push(cx, cy, a1 - a0, b1 - b0, ang, num(tags.height) || num(tags["building:levels"]) * 3.1);
  };
  const way = (id, refs, tags) => {
    const road = tags.highway !== undefined && tags.area !== "yes" ? ROADS[tags.highway] : undefined;
    const taxi = tags.aeroway === "taxiway", river = tags.waterway === "river", closed = refs.length > 3 && refs[0] === refs[refs.length - 1];
    const water = closed && isWater(tags), apron = closed && tags.aeroway === "apron", building = closed && tags.building && tags.building !== "no";
    if (road === undefined && !taxi && !river && !water && !apron && !building) return;
    const pts = [];
    let inside = 0;
    for (const r of refs) { const k = find(r); if (k >= 0) { pts.push([px[k], py[k]]); inside++; } else pts.push(null); }
    if (inside < 2) return;
    if (building) { if (inside === refs.length) box4(pts, tags); return; }
    if (water || apron) { const p = pts.filter(Boolean); if (p.length > 3) polys.push({ kind: water ? 0 : 1, rings: [p] }); return; }
    const kind = taxi ? KIND.taxiway : river ? KIND.river : road, width = parseFloat(tags.width) || 0;
    // a line that leaves the box is cut there
    for (let i = 0; i < pts.length; ) {
      while (i < pts.length && !pts[i]) i++;
      const run = [];
      while (i < pts.length && pts[i]) run.push(pts[i++]);
      if (run.length > 1 && !tags.tunnel) lines.push({ kind, width, pts: run });
    }
  };
  const group = (r, b, S, start) => r.each((f, v) => {
    if (f === 2) { // dense nodes
      let id, lat, lon;
      v.each((g, w) => { if (g === 1) id = w; else if (g === 8) lat = w; else if (g === 9) lon = w; });
      let i = 0, la = 0, lo = 0;
      while (id.p < id.e) {
        i += id.sint(); la += lat.sint(); lo += lon.sint();
        const y = 1e-9 * (b.lat0 + b.gran * la), x = 1e-9 * (b.lon0 + b.gran * lo);
        if (x < box.w || x > box.e || y < box.s || y > box.n) continue;
        if (n === ids.length) { ids = grow(ids); px = grow(px); py = grow(py); }
        ids[n] = i; px[n] = mx(x); py[n++] = my(y);
      }
    } else if (f === 3) {
      if (waysFrom < 0) waysFrom = start;
      let id = 0, keys = [], vals = [], refs = null;
      v.each((g, w) => { if (g === 1) id = w; else if (g === 2) keys = w.all(); else if (g === 3) vals = w.all(); else if (g === 8) refs = w; });
      if (wanted) { if (wanted.has(id)) wayRefs.set(id, refs.all(true, true)); return; }
      if (keys.length && refs) way(id, refs.all(true, true), tagsOf(keys, vals, S()));
    } else if (f === 4 && !wanted) {
      let keys = [], vals = [], mem = [], types = [];
      v.each((g, w) => { if (g === 2) keys = w.all(); else if (g === 3) vals = w.all(); else if (g === 9) mem = w.all(true, true); else if (g === 10) types = w.all(); });
      const t = tagsOf(keys, vals, S());
      if (t.type === "multipolygon" && isWater(t)) rels.push(mem.filter((_, k) => types[k] === 1));
    }
  });
  const pass = (from) => {
    for (const { start, data } of blocks(fd, from)) {
      const b = parseBlock(data);
      let s = null;
      const S = () => (s ??= stringTable(b.strings));
      for (const g of b.groups) group(g, b, S, start);
    }
  };
  pass(0);
  log(`${(n / 1e6).toFixed(1)} M points, ${lines.length} lines, ${polys.length} areas, ${buildings.length / 6} buildings`);
  // lakes and wide rivers drawn as several ways: fetch those ways and join them into rings
  wanted = new Set(rels.flat());
  pass(waysFrom);
  for (const mem of rels) {
    const open = mem.map((id) => wayRefs.get(id)).filter(Boolean).map((r) => r.slice()), rings = [];
    while (open.length) {
      let ring = open.pop();
      for (let more = true; more && ring[0] !== ring[ring.length - 1]; ) {
        more = false;
        for (let k = 0; k < open.length; k++) {
          const o = open[k], end = ring[ring.length - 1];
          if (o[0] !== end && o[o.length - 1] !== end) continue;
          ring = ring.concat((o[0] === end ? o : o.reverse()).slice(1));
          open.splice(k, 1);
          more = true;
          break;
        }
      }
      const p = ring.map(find).filter((k) => k >= 0).map((k) => [px[k], py[k]]);
      if (p.length > 3) rings.push(p);
    }
    if (rings.length) polys.push({ kind: 0, rings });
  }
  fs.closeSync(fd);
  return { lines, polys, buildings: Float64Array.from(buildings) };
}
