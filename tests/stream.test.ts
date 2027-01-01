import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { REAL_PROJECTION, WORLDS } from "../src/game/geo/worlds";
import { CELLS, SIDE, decodeTiles, hasFile, sampleTile, tileDistance, tileFrame, tileKey, tileSize, type WorldManifest } from "../src/game/stream/tiles";
import { TILE_VERTICES, buildTile } from "../src/game/stream/build";
import type { PlacedTile } from "../src/game/stream/protocol";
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
    return sampleTile(decodeTiles(file, m.quantum[z])[(x & 1) + 2 * (y & 1)], (u - x) * CELLS, (v - y) * CELLS);
  };
  it("has every file its manifest lists", () => {
    for (const [z, [x0, y0, x1, y1]] of Object.entries(m.files)) for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      expect(hasFile(m, +z, x, y)).toBe(true);
      if (!fs.existsSync(path.join(dir, `${z}/${x}/${y}.bin`))) throw new Error(`missing ${z}/${x}/${y}`);
    }
  });
  it("puts the great summits within 15 m of their height", () => {
    for (const p of Object.values(m.peaks)) expect(Math.abs(at(p.lon, p.lat, m.maxZ) - p.height)).toBeLessThan(15);
  });
  it("has Kathmandu and Lukla at their real elevation", () => {
    expect(Math.abs(at(85.3591, 27.6966, 14) - 1336)).toBeLessThan(15);
    expect(Math.abs(at(86.7295, 27.6868, 14) - 2848)).toBeLessThan(40);
  });
});
