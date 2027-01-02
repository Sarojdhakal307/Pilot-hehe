// What lies on the ground in a map file: land cover, rivers, lakes, roads and buildings. Pure
// TypeScript (worker and tests). Files are written by scripts/world/encode.mjs.
import { CELLS, sampleTile } from "./tiles";

/** Land classes, as stored per vertex. */
export const LAND = { grass: 0, forest: 1, crop: 2, built: 3, bare: 4, snow: 5, water: 6 } as const;
const V = CELLS + 1;
/** Feature positions per file side. */
const GRID = 8192;

/** Line kinds: roads 0-2, taxiway 3, river 4. Half widths in metres when the map doesn't say. */
const HALF_WIDTH = [6, 4, 2.6, 9, 9];
const RIVER = 4;

interface Line { kind: number; half: number; pts: Float32Array }
interface Area { paved: boolean; rings: Float32Array[] }
/** Lines and areas of a file (positions 0..1 across it), and where its buildings start. */
export interface Features { lines: Line[]; areas: Area[]; rest: number }

/** Splits an (ungzipped) map file. */
export function splitFile(buf: Uint8Array): { heights: Uint8Array; cover: Uint8Array; features: Uint8Array } {
  if (buf.length < 8) throw new Error("Map file is cut short");
  const v = new DataView(buf.buffer, buf.byteOffset, 8), a = 8 + v.getUint32(0, true), b = a + v.getUint32(4, true);
  if (b > buf.length) throw new Error("Map file is cut short");
  return { heights: buf.subarray(8, a), cover: buf.subarray(a, b), features: buf.subarray(b) };
}

/** Land classes of the file's four tiles, 65x65 each. */
export function decodeCover(buf: Uint8Array): Uint8Array[] {
  const all = new Uint8Array(V * V * 4);
  let p = 0;
  for (const c of buf) { const n = (c >> 3) + 1; all.fill(c & 7, p, p + n); p += n; }
  if (p !== all.length) throw new Error("Land cover has the wrong length");
  return [0, 1, 2, 3].map((k) => all.slice(k * V * V, (k + 1) * V * V));
}

class Bytes {
  constructor(private b: Uint8Array, public p = 0) {}
  byte(): number {
    if (this.p >= this.b.length) throw new Error("Map features are cut short");
    return this.b[this.p++];
  }
  int(): number {
    let v = 0, s = 0, c: number;
    do { c = this.byte(); v |= (c & 127) << s; s += 7; } while (c & 128);
    return v >>> 0;
  }
  signed(): number { const v = this.int(); return (v >>> 1) ^ -(v & 1); }
  points(): Float32Array {
    const out = new Float32Array(this.int() * 2);
    let x = 0, y = 0;
    for (let i = 0; i < out.length; i += 2) { x += this.signed(); y += this.signed(); out[i] = x / GRID; out[i + 1] = y / GRID; }
    return out;
  }
}

export function decodeFeatures(buf: Uint8Array): Features {
  const b = new Bytes(buf), f: Features = { lines: [], areas: [], rest: 0 };
  if (!buf.length) return f;
  for (let n = b.int(); n > 0; n--) { const kind = b.byte(), w = b.byte(); f.lines.push({ kind, half: w ? w / 2 : HALF_WIDTH[kind], pts: b.points() }); }
  for (let n = b.int(); n > 0; n--) { const paved = b.byte() === 1; f.areas.push({ paved, rings: Array.from({ length: b.int() }, () => b.points()) }); }
  f.rest = b.p;
  return f;
}

/** Pixels over which a mask value goes from 0 (outside) to 255 (inside); the edge is at half. */
const SOFT = 6;

/**
 * Draws one quarter of a file as a picture of distances: red for water, green for roads and other
 * paving. Edges stay sharp when the picture is enlarged. Null when there is nothing there.
 * metres: size of the quarter.
 */
export function drawMask(f: Features, quarter: number, size: number, metres: number): Uint8Array | null {
  const ox = quarter & 1, oy = quarter >> 1, k = size * 2, px = metres / size;
  const X = (v: number) => v * k - ox * size - 0.5, Y = (v: number) => v * k - oy * size - 0.5;
  const dist = [new Float32Array(size * size).fill(-99), new Float32Array(size * size).fill(-99)];
  let any = false;
  // keeps the largest (most inside) value of half - distance around one straight piece
  const stroke = (d: Float32Array, ax: number, ay: number, bx: number, by: number, half: number) => {
    const r = half + SOFT / 2 + 1;
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx) - r)), x1 = Math.min(size - 1, Math.floor(Math.max(ax, bx) + r));
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by) - r)), y1 = Math.min(size - 1, Math.floor(Math.max(ay, by) + r));
    if (x0 > x1 || y0 > y1) return;
    any = true;
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const t = l ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
      const v = half - Math.hypot(x - ax - t * dx, y - ay - t * dy), i = y * size + x;
      if (v > d[i]) d[i] = v;
    }
  };
  for (const l of f.lines) {
    // thinner than a pixel would break up
    const half = Math.max(0.75, l.half / px), d = dist[l.kind === RIVER ? 0 : 1];
    for (let i = 2; i < l.pts.length; i += 2) stroke(d, X(l.pts[i - 2]), Y(l.pts[i - 1]), X(l.pts[i]), Y(l.pts[i + 1]), half);
  }
  for (const a of f.areas) {
    const d = dist[a.paved ? 1 : 0], own = new Float32Array(size * size).fill(-99);
    const seen: boolean = any;
    any = false;
    let y0 = size, y1 = -1;
    for (const r of a.rings) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const ax = X(r[j]), ay = Y(r[j + 1]), bx = X(r[i]), by = Y(r[i + 1]);
      stroke(own, ax, ay, bx, by, 0);
      y0 = Math.min(y0, Math.max(0, Math.ceil(Math.min(ay, by)))); y1 = Math.max(y1, Math.min(size - 1, Math.floor(Math.max(ay, by))));
    }
    // inside (an odd number of edges to the left), the distance to the edge counts as positive
    for (let y = y0; y <= y1; y++) {
      const cuts: number[] = [];
      for (const r of a.rings) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const ay = Y(r[j + 1]), by = Y(r[i + 1]);
        if (ay <= y !== by <= y) cuts.push(X(r[j]) + ((y - ay) / (by - ay)) * (X(r[i]) - X(r[j])));
      }
      cuts.sort((p, q) => p - q);
      for (let c = 0; c + 1 < cuts.length; c += 2) for (let x = Math.max(0, Math.ceil(cuts[c])); x <= Math.min(size - 1, cuts[c + 1]); x++) {
        own[y * size + x] = Math.min(99, -own[y * size + x]);
        any = true;
      }
    }
    if (any) for (let i = 0; i < d.length; i++) if (own[i] > d[i]) d[i] = own[i];
    any ||= seen;
  }
  if (!any) return null;
  const out = new Uint8Array(size * size * 2);
  for (let i = 0; i < size * size; i++) for (let c = 0; c < 2; c++) out[i * 2 + c] = Math.max(0, Math.min(255, Math.round((0.5 + dist[c][i] / SOFT) * 255)));
  return out;
}

/** Height a full red value stands for in drawTown's picture (m). */
export const TOWN_TOP = 60;

/**
 * Draws a tile's buildings from above: red is the height (255: TOWN_TOP), green the colour number. The ground
 * shader makes roofs, and the shadows buildings cast, out of it. Null when there are none.
 * metres: size of the tile.
 */
export function drawTown(b: Buildings | null, size: number, metres: number): Uint8Array | null {
  if (!b) return null;
  const out = new Uint8Array(size * size * 2), px = metres / size;
  for (let i = 0; i < b.at.length; i += 4) {
    const x = b.at[i] / px - 0.5, y = b.at[i + 2] / px - 0.5, c = Math.cos(b.at[i + 3]), s = Math.sin(b.at[i + 3]);
    const hw = b.size[i] / 2 / px, hd = b.size[i + 1] / 2 / px, tall = Math.min(1, b.size[i + 2] / TOWN_TOP) * 255, colour = Math.round(b.size[i + 3] * 255);
    const rx = Math.abs(c) * hw + Math.abs(s) * hd + 1, ry = Math.abs(s) * hw + Math.abs(c) * hd + 1;
    for (let v = Math.max(0, Math.ceil(y - ry)); v <= Math.min(size - 1, y + ry); v++) for (let u = Math.max(0, Math.ceil(x - rx)); u <= Math.min(size - 1, x + rx); u++) {
      // the share of the pixel inside the walls
      const p = (u - x) * c + (v - y) * s, q = (v - y) * c - (u - x) * s;
      const fill = Math.max(0, Math.min(1, hw - Math.abs(p) + 0.5)) * Math.max(0, Math.min(1, hd - Math.abs(q) + 0.5)), o = (v * size + u) * 2, h = Math.round(tall * fill);
      if (h > 0 && h >= out[o]) { out[o] = h; out[o + 1] = colour; }
    }
  }
  return out;
}

/** Anything wider than this both ways (m) is the outline of a compound or a stadium, not one roof. */
const WIDEST = 95;

/** Buildings of one tile: [x, y, z, angle] from its north-west corner (y: lowest ground under it), and [width, depth, height] in metres with a colour number. */
export interface Buildings { at: Float32Array; size: Float32Array }

/** Two lists as one, the first list's buildings first. */
export function joinBuildings(a: Buildings | null, b: Buildings | null): Buildings | null {
  if (!a || !b) return a ?? b;
  const join = (p: Float32Array, q: Float32Array) => { const out = new Float32Array(p.length + q.length); out.set(p); out.set(q, p.length); return out; };
  return { at: join(a.at, b.at), size: join(a.size, b.size) };
}

/** heights and classes: the tile's; size: its side in metres. Heights the map doesn't know are estimated from the surroundings. */
export function placeBuildings(buf: Uint8Array, f: Features, quarter: number, heights: Float32Array, classes: Uint8Array, size: number): Buildings | null {
  if (f.rest >= buf.length) return null;
  const b = new Bytes(buf, f.rest);
  for (let q = 0; ; q++) {
    const n = b.int();
    if (q < quarter) { b.p += n * 7; continue; }
    if (!n) return null;
    if (b.p + n * 7 > buf.length) throw new Error("Map buildings are cut short");
    const at = new Float32Array(n * 4), dim = new Float32Array(n * 4);
    let kept = 0;
    for (let i = 0; i < n; i++) {
      const a = b.byte(), m = b.byte(), c = b.byte(), w = (b.byte() / 15) ** 2, d = (b.byte() / 15) ** 2, angle = (b.byte() / 255) * Math.PI, tall = b.byte() / 2;
      const u = (a | ((m & 15) << 8)) / 4096, v = ((m >> 4) | (c << 4)) / 4096, r = ((a * 73 + c * 151 + m * 31) % 97) / 97;
      if (Math.min(w, d) > WIDEST) continue;
      const reach = Math.max(w, d) / 2 / size;
      let low = Infinity;
      for (const [p, q2] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) low = Math.min(low, sampleTile(heights, (u + p * reach) * CELLS, (v + q2 * reach) * CELLS));
      const town = classes[Math.round(v * CELLS) * V + Math.round(u * CELLS)] === LAND.built, area = w * d;
      // mostly three and four storeys; sheds and huts are low, and a few on bigger plots stand out
      const r2 = ((a * 31 + c * 57 + m * 113) % 101) / 101;
      const floors = area > 1500 ? 2.5 : area < 32 ? 1 + Math.round(r2 * 0.9) : !town ? 1 + Math.round(r2 * 1.4)
        : Math.max(1, Math.round(1.7 + (r2 + ((r * 7) % 1)) * 1.5 + (area > 110 ? 0.5 : 0))) + (area > 170 && r2 > 0.9 ? 2 : 0);
      at.set([u * size, low, v * size, angle], kept * 4);
      dim.set([w, d, tall || floors * 3 + 0.5, r], kept * 4);
      kept++;
    }
    return kept ? { at: at.slice(0, kept * 4), size: dim.slice(0, kept * 4) } : null;
  }
}
