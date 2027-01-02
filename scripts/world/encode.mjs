// Writes the land cover and feature sections of a map file. The reader is src/game/stream/features.ts.
import { KIND } from "./osm.mjs";

/** Feature positions per file side, and how far (in those units) features reach over the edge. */
export const GRID = 8192;
/** Most buildings kept per zoom-14 tile. */
export const MAX_BUILDINGS = 5000;

const varint = (out, v) => { while (v >= 128) { out.push((v & 127) | 128); v = Math.floor(v / 128); } out.push(v); };
const signed = (out, v) => varint(out, v < 0 ? -v * 2 - 1 : v * 2);

/** Runs of one class: class + (length - 1) * 8. */
export function encodeCover(classes, out) {
  for (let i = 0; i < classes.length; ) {
    let n = 1;
    while (n < 32 && i + n < classes.length && classes[i + n] === classes[i]) n++;
    out.push(classes[i] | ((n - 1) << 3));
    i += n;
  }
}

/** Douglas-Peucker. */
function simplify(p, tol) {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length), stack = [[0, p.length - 1]];
  keep[0] = keep[p.length - 1] = 1;
  while (stack.length) {
    const [a, b] = stack.pop(), dx = p[b][0] - p[a][0], dy = p[b][1] - p[a][1], l = dx * dx + dy * dy;
    let far = tol * tol, at = -1;
    for (let i = a + 1; i < b; i++) {
      const t = l ? Math.min(1, Math.max(0, ((p[i][0] - p[a][0]) * dx + (p[i][1] - p[a][1]) * dy) / l)) : 0;
      const d = (p[i][0] - p[a][0] - t * dx) ** 2 + (p[i][1] - p[a][1] - t * dy) ** 2;
      if (d > far) { far = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
/** Cuts a ring to a square (Sutherland-Hodgman). */
function clipRing(ring, lo, hi) {
  let p = ring;
  for (const [ax, sign, lim] of [[0, 1, lo], [0, -1, -hi], [1, 1, lo], [1, -1, -hi]]) {
    const q = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[(i + p.length - 1) % p.length], b = p[i], ia = a[ax] * sign >= lim, ib = b[ax] * sign >= lim;
      if (ia !== ib) { const t = (lim * sign - a[ax]) / (b[ax] - a[ax]); q.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
      if (ib) q.push(b);
    }
    p = q;
    if (!p.length) break;
  }
  return p;
}

/**
 * Lines and areas of one file. x, y: its corner in zoom-14 tiles; side: its side in them; metres: size
 * of a zoom-14 tile. lines and polys carry their bounds as box = [x0, y0, x1, y1].
 */
export function encodeFeatures(lines, polys, x, y, side, metres, out) {
  const margin = 60 / metres, scale = GRID / side, tol = ((side > 2 ? 9 : 2.5) / metres) * scale;
  const hits = (b) => b[0] < x + side + margin && b[2] > x - margin && b[1] < y + side + margin && b[3] > y - margin;
  const local = (p) => [(p[0] - x) * scale, (p[1] - y) * scale];
  const put = (pts) => {
    varint(out, pts.length);
    let px = 0, py = 0;
    for (const p of pts) { const ix = Math.round(p[0]), iy = Math.round(p[1]); signed(out, ix - px); signed(out, iy - py); px = ix; py = iy; }
  };
  const runs = [];
  for (const l of lines) {
    if ((side > 2 && l.kind === KIND.minor) || !hits(l.box)) continue;
    let run = [];
    for (let i = 1; i < l.pts.length; i++) {
      const a = l.pts[i - 1], b = l.pts[i];
      if (hits([Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])])) { if (!run.length) run.push(a); run.push(b); }
      else if (run.length) { runs.push([l, run]); run = []; }
    }
    if (run.length) runs.push([l, run]);
  }
  varint(out, runs.length);
  for (const [l, run] of runs) { out.push(l.kind, Math.min(255, Math.round(l.width))); put(simplify(run.map(local), tol)); }
  const areas = [];
  for (const a of polys) {
    if (!hits(a.box)) continue;
    const rings = a.rings.map((r) => simplify(clipRing(r.map(local), -margin * scale, GRID + margin * scale), tol)).filter((r) => r.length > 2);
    if (rings.length) areas.push([a.kind, rings]);
  }
  varint(out, areas.length);
  for (const [kind, rings] of areas) { out.push(kind); varint(out, rings.length); rings.forEach(put); }
}

/**
 * Buildings of one zoom-14 tile, seven bytes each, the most visible first. b: [x, y, w, d, angle, height] in tile units and metres.
 * from, to: which part of that order. Returns how many were written.
 */
export function encodeBuildings(list, metres, out, from = 0, to = MAX_BUILDINGS) {
  const hash = (b) => (Math.sin(b[0] * 127.1 + b[1] * 311.7) * 43758.5453) % 1;
  const size = (b) => b[2] * b[3] * metres * metres;
  const rank = new Map(list.map((b) => [b, size(b) > 500 ? size(b) : Math.abs(hash(b)) * 400 + (size(b) < 20 ? -400 : 0)]));
  const top = list.filter((b) => size(b) >= 12).sort((a, b) => rank.get(b) - rank.get(a)).slice(from, to);
  varint(out, top.length);
  for (const b of top) {
    const x = Math.min(4095, Math.floor((b[0] % 1) * 4096)), y = Math.min(4095, Math.floor((b[1] % 1) * 4096));
    const len = (v) => Math.min(255, Math.max(1, Math.round(Math.sqrt(v * metres) * 15)));
    out.push(x & 255, (x >> 8) | ((y & 15) << 4), y >> 4, len(b[2]), len(b[3]), Math.round((((b[4] % Math.PI) + Math.PI) % Math.PI) / Math.PI * 255), Math.min(255, Math.round(b[5] * 2)));
  }
  return top.length;
}
