import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { REAL_PROJECTION, WORLDS } from "../src/game/geo/worlds";
import { StreamedWorld } from "../src/game/stream/streamed";
import { CELLS, MAP_FORMAT, SIDE, decodeTiles, hasFile, sampleTile, tileDistance, tileFrame, tileKey, tileSize, type WorldManifest } from "../src/game/stream/tiles";
import { decodeCover, decodeFeatures, drawMask, TOWN_TOP, drawTown, placeBuildings, splitFile } from "../src/game/stream/features";
import { TILE_VERTICES, buildTile } from "../src/game/stream/build";
import type { PlacedTile } from "../src/game/stream/protocol";
// @ts-expect-error plain JavaScript, shared with the map build script
import { encodeBuildings, encodeCover, encodeFeatures } from "../scripts/world/encode.mjs";
import { REAL_RUNWAYS } from "../src/game/world/runway";
import { worldFile } from "../src/server/world";

/** The format's encoder, written from its description, to check the decoder against. */
function encode(tiles: Int32Array[]): Uint8Array {
  const out: number[] = [];
  for (const H of tiles) for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
    const k = j * SIDE + i;
    let p = 0;
    if (i && j) {
      const a = H[k - 1], c = H[k - SIDE];
      p = Math.min(Math.max(a, c), Math.max(Math.min(a, c), a + c - H[k - SIDE - 1]));
    } else if (i) p = H[k - 1];
    else if (j) p = H[k - SIDE];
    const r = H[k] - p;
    let v = (r << 1) ^ (r >> 31);
    while (v > 127) { out.push((v & 127) | 128); v >>>= 7; }
    out.push(v);
  }
  return Uint8Array.from(out);
}

const rough = (seed: number) => Int32Array.from({ length: SIDE * SIDE }, (_, k) => Math.round(9000 + 8000 * Math.sin(k * 12.9898 + seed)));
const surface = (x: number, z: number) => 3000 + 900 * Math.sin(x / 700) + 700 * Math.cos(z / 500);
function placed(x: number, z: number, size: number): PlacedTile {
  const heights = new Float32Array(SIDE * SIDE), c = size / CELLS;
  for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) heights[j * SIDE + i] = surface(x + (i - 1) * c, z + (j - 1) * c);
  return { heights, x, z, size };
}

describe("terrain tiles", () => {
  it("decode to exactly what was encoded, in metres", () => {
    const src = [rough(1), rough(2), rough(3), rough(4)];
    const got = decodeTiles(encode(src), 0.5);
    got.forEach((H, t) => expect(Array.from(H)).toEqual(Array.from(src[t], (v) => v / 2)));
  });
  it("refuse a damaged file", () => {
    const b = encode([rough(1), rough(2), rough(3), rough(4)]);
    expect(() => decodeTiles(b.subarray(0, b.length - 3), 1)).toThrow();
    expect(() => decodeTiles(Uint8Array.from([...b, 0]), 1)).toThrow();
  });
  it("sample their own corners exactly and stay between them inside a cell", () => {
    const t = placed(0, 0, 2000);
    expect(sampleTile(t.heights, 0, 0)).toBe(t.heights[SIDE + 1]);
    expect(sampleTile(t.heights, CELLS, CELLS)).toBe(t.heights[(CELLS + 1) * SIDE + CELLS + 1]);
    const q = [[3, 5], [4, 5], [3, 6], [4, 6]].map(([i, j]) => sampleTile(t.heights, i, j)), mid = sampleTile(t.heights, 3.4, 5.7);
    expect(mid).toBeGreaterThanOrEqual(Math.min(...q));
    expect(mid).toBeLessThanOrEqual(Math.max(...q));
  });
  it("have unique keys, and a distance of only height when overhead", () => {
    expect(new Set([tileKey(13, 6028, 3424), tileKey(14, 6028, 3424), tileKey(13, 3424, 6028), tileKey(13, 6028, 3425)]).size).toBe(4);
    const f = tileFrame(REAL_PROJECTION), s = tileSize(f, 14);
    const x = f.x0 + 12100.5 * s, z = f.z0 + 6870.5 * s;
    expect(tileDistance(f, 14, 12100, 6870, x, z, 400)).toBe(400);
    expect(tileDistance(f, 14, 12100, 6870, x + 1.5 * s, z, 0)).toBeCloseTo(s, 3);
  });
});

describe("tile meshes", () => {
  it("blend to the parent's surface, so a change of detail never jumps", () => {
    const parent = placed(0, 0, 4000), child = placed(2000, 0, 2000);
    const m = buildTile(child, [parent], true, [0.4, 0.8, 0.4]);
    expect(m.hm.length).toBe(TILE_VERTICES * 2);
    const V = CELLS + 1;
    let moved = 0;
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
      const v = (j * V + i) * 2, up = sampleTile(parent.heights, 32 + i / 2, j / 2);
      expect(Math.abs(m.hm[v] + m.hm[v + 1] - up)).toBeLessThan(0.01);
      moved = Math.max(moved, Math.abs(m.hm[v + 1]));
      // shared vertices are the same point in both levels
      if (!(i % 2) && !(j % 2)) expect(Math.abs(m.hm[v + 1])).toBeLessThan(0.01);
    }
    expect(moved).toBeGreaterThan(0.1);
  });
  it("match their neighbour along the shared edge", () => {
    const V = CELLS + 1, sun: [number, number, number] = [0.4, 0.8, 0.4];
    const a = buildTile(placed(0, 0, 2000), [], false, sun), b = buildTile(placed(2000, 0, 2000), [], false, sun);
    for (let j = 0; j < V; j++) expect(a.hm[(j * V + CELLS) * 2]).toBeCloseTo(b.hm[j * V * 2], 2);
  });
});

describe("what lies on the ground", () => {
  // one file with a river down the middle, a road across, a square lake with an island, and two buildings
  const out: number[] = [];
  const line = (kind: number, width: number, pts: number[][]) => ({ kind, width, pts, box: [0, 0, 2, 2] });
  const ring = (a: number, b: number) => [[a, a], [b, a], [b, b], [a, b], [a, a]];
  const M = 2164;
  encodeFeatures([line(4, 40, [[0.5, 0], [0.5, 2]]), line(0, 0, [[0, 0.25], [2, 0.25]])], [{ kind: 0, rings: [ring(1.2, 1.8), ring(1.4, 1.6)], box: [1.2, 1.2, 1.8, 1.8] }], 0, 0, 2, M, out);
  encodeBuildings([[0.25, 0.75, 20 / M, 10 / M, 0.5, 12]], M, out);
  for (let k = 0; k < 2; k++) encodeBuildings([], M, out);
  encodeBuildings([[1.5, 1.5, 120 / M, 60 / M, 0, 0]], M, out);
  const buf = Uint8Array.from(out), f = decodeFeatures(buf), N = 256;
  const px = (m: Uint8Array, u: number, v: number, c: number) => m[(Math.floor(v * N) * N + Math.floor(u * N)) * 2 + c];

  it("keeps land classes through the file", () => {
    const cls = Uint8Array.from({ length: 65 * 65 * 4 }, (_, i) => Math.floor(i / 50) % 7), enc: number[] = [];
    encodeCover(cls, enc);
    expect(decodeCover(Uint8Array.from(enc)).flatMap((t) => Array.from(t))).toEqual(Array.from(cls));
    expect(() => decodeCover(Uint8Array.from(enc.slice(1)))).toThrow();
  });
  it("draws rivers, roads, and lakes with their islands", () => {
    const nw = drawMask(f, 0, N, M)!, se = drawMask(f, 3, N, M)!;
    expect(px(nw, 0.5, 0.6, 0)).toBeGreaterThan(200); // river
    expect(px(nw, 0.3, 0.6, 0)).toBe(0);
    expect(px(nw, 0.1, 0.25, 1)).toBeGreaterThan(127); // road
    expect(px(nw, 0.1, 0.35, 1)).toBe(0);
    expect(px(se, 0.3, 0.5, 0)).toBe(255); // lake
    expect(px(se, 0.5, 0.5, 0)).toBe(0); // its island
    expect(drawMask(decodeFeatures(Uint8Array.from([0, 0])), 0, N, M)).toBeNull();
  });
  it("puts buildings on their lowest ground, and estimates heights the map doesn't know", () => {
    const H = new Float32Array(SIDE * SIDE).map((_, i) => 1000 + (i % SIDE) * 10), cls = new Uint8Array(65 * 65).fill(3);
    const a = placeBuildings(buf, f, 0, H, cls, M)!, b = placeBuildings(buf, f, 3, H, cls, M)!;
    expect(a.at[0]).toBeCloseTo(0.25 * M, -1);
    expect(a.at[2]).toBeCloseTo(0.75 * M, -1);
    expect(a.at[1]).toBeLessThan(sampleTile(H, 16, 48));
    expect(a.size[0]).toBeCloseTo(20, 0);
    expect(a.size[2]).toBe(12);
    expect(b.size[0]).toBeCloseTo(120, -1);
    expect(b.size[2]).toBeGreaterThan(3);
    expect(placeBuildings(buf, f, 1, H, cls, M)).toBeNull();
    expect(() => placeBuildings(buf.subarray(0, buf.length - 3), f, 3, H, cls, M)).toThrow();
  });
  it("draws roofs from above: height where the building stands, nothing beside it", () => {
    const N = 512, at = Float32Array.from([1000, 1300, 500, Math.PI / 2, 2000, 1300, 2000, 0]), size = Float32Array.from([40, 12, 30, 0.5, 20, 20, 300, 1]);
    const t = drawTown({ at, size }, N, M)!, px = (x: number, z: number, c = 0) => t[(Math.floor((z / M) * N) * N + Math.floor((x / M) * N)) * 2 + c];
    expect(px(1000, 500)).toBeCloseTo((30 / TOWN_TOP) * 255, -1);
    expect(px(1000, 500, 1)).toBe(128);
    expect(px(1000, 515)).toBeGreaterThan(100); // turned a quarter: the long side runs north to south
    expect(px(1015, 500)).toBe(0);
    expect(px(2000, 2000)).toBe(255); // taller than the picture can say
    expect(drawTown(null, N, M)).toBeNull();
  });
});

describe("the flying area", () => {
  // three rows of zoom-11 tiles, each further east than the one above
  const rows: Array<[number, number]> = [[1500, 1502], [1501, 1504], [1503, 1505]];
  const m: WorldManifest = { version: "t", format: MAP_FORMAT, cells: CELLS, rootZ: 7, maxZ: 14, files: { 7: [93, 53, 94, 53], 10: [750, 428, 752, 429] }, quantum: {}, detail: { z: 11, y: 856, rows }, peaks: {} };
  const w = new StreamedWorld(m, "", REAL_PROJECTION), s = tileSize(w.frame, 11);
  const inside = (x: number, y: number, margin = 0) => w.inBounds(w.frame.x0 + x * s, w.frame.z0 + y * s, margin);
  it("follows the rows of tiles, not the rectangle around them", () => {
    expect([inside(1500.5, 856.5), inside(1504.5, 856.5), inside(1500.5, 858.5), inside(1505.5, 858.5), inside(1501.5, 859.5)]).toEqual([true, false, false, true, false]);
    expect((w.maxX - w.minX) / s).toBeCloseTo(6);
    expect((w.maxZ - w.minZ) / s).toBeCloseTo(3);
    expect([inside(1502.5, 857.5, 0.4 * s), inside(1502.5, 857.5, 0.6 * s), inside(1501.1, 857.5, 0.3 * s)]).toEqual([true, false, false]);
  });
  it("knows which files exist", () => {
    expect([hasFile(m, 13, 6003, 3427), hasFile(m, 13, 6012, 3427), hasFile(m, 13, 6012, 3428), hasFile(m, 14, 12006, 6854), hasFile(m, 10, 752, 428), hasFile(m, 10, 753, 428)]).toEqual([true, false, true, false, true, false]);
  });
});

describe("map files on the server", () => {
  it("serve the manifest and tiles, and nothing outside the folder", () => {
    expect(worldFile("/world/r2-1/manifest.json?x=1")).toBe("r2-1/manifest.json");
    expect(worldFile("/world/r2-1/13/6028/3424.bin")).toBe("r2-1/13/6028/3424.bin");
    for (const bad of ["/world/", "/world/../.env", "/world/r2-1/../../.env", "/world/r2-1/%2e%2e/x.bin", "/world/r2-1/13/6028/3424.bin/..", "/world//etc/passwd", "/world/r2-1/13\\6028\\3424.bin", undefined]) {
      expect(worldFile(bad)).toBeNull();
    }
  });
});

// the tiles themselves are not in Git: build them with `pnpm world`
const dir = path.join(__dirname, "..", "world-data", WORLDS.real.terrainUrl.split("/")[2]);
describe.skipIf(!fs.existsSync(path.join(dir, "manifest.json")))("the built map", () => {
  const m = fs.existsSync(path.join(dir, "manifest.json")) ? JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")) as WorldManifest : null!;
  const f = tileFrame(REAL_PROJECTION);
  const at = (lon: number, lat: number, z: number) => {
    const w = REAL_PROJECTION.toWorld(lon, lat), s = tileSize(f, z), u = (w.x - f.x0) / s, v = (w.z - f.z0) / s, x = Math.floor(u), y = Math.floor(v);
    const file = zlib.gunzipSync(fs.readFileSync(path.join(dir, `${z - 1}/${x >> 1}/${y >> 1}.bin`)));
    return sampleTile(decodeTiles(splitFile(file).heights, m.quantum[z])[(x & 1) + 2 * (y & 1)], (u - x) * CELLS, (v - y) * CELLS);
  };
  it("has exactly the files its manifest lists", () => {
    const count: Record<number, number> = {};
    for (const z of fs.readdirSync(dir).filter((n) => /^\d+$/.test(n)).map(Number)) for (const x of fs.readdirSync(path.join(dir, String(z)))) for (const y of fs.readdirSync(path.join(dir, String(z), x))) {
      if (!hasFile(m, z, Number(x), parseInt(y))) throw new Error(`unexpected ${z}/${x}/${y}`);
      count[z] = (count[z] ?? 0) + 1;
    }
    const tiles = m.detail.rows.reduce((n, [a, b]) => n + b - a + 1, 0);
    for (let z = m.rootZ; z < m.maxZ; z++) {
      const r = m.files[z];
      expect(count[z]).toBe(z < m.detail.z ? (r[2] - r[0] + 1) * (r[3] - r[1] + 1) : tiles * 4 ** (z - m.detail.z));
    }
  });
  it("joins without steps across the whole country", () => {
    const s = tileSize(f, 11), row = 14, [x0, x1] = m.detail.rows[row];
    for (let x = x0 + 1; x <= x1; x++) for (const k of [0.25, 0.5, 0.75]) {
      const edge = f.x0 + x * s, z = f.z0 + (m.detail.y + row + k) * s, [a, b] = [-0.01, 0.01].map((d) => { const g = REAL_PROJECTION.toGeo(edge + d, z); return at(g.lon, g.lat, 14); });
      expect(Math.abs(a - b)).toBeLessThan(0.1);
    }
  });
  it("reaches every airport with full detail, at the runway's height", () => {
    for (const r of REAL_RUNWAYS) for (const [lon, lat, h] of [[...r.from, r.profile[0][1]], [...r.to, r.profile.at(-1)![1]]] as const) expect(Math.abs(at(lon, lat, 14) - h), r.id).toBeLessThan(r.id === "lukla" ? 40 : 15);
  });
  it("puts the great summits within 15 m of their height", () => {
    for (const p of Object.values(m.peaks)) expect(Math.abs(at(p.lon, p.lat, m.maxZ) - p.height)).toBeLessThan(15);
  });
  it("has Kathmandu and Lukla at their real elevation", () => {
    expect(Math.abs(at(85.3591, 27.6966, 14) - 1336)).toBeLessThan(15);
    expect(Math.abs(at(86.7295, 27.6868, 14) - 2848)).toBeLessThan(40);
  });
});
