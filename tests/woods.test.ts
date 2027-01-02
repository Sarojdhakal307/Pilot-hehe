import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { LAND, joinBuildings, placeBuildings, type Buildings } from "../src/game/stream/features";
import { CELLS, SIDE } from "../src/game/stream/tiles";
import { treeShare } from "../src/game/stream/trees";
import { WOOD_BLOCKS, plantWoods, type WoodGround } from "../src/game/stream/woods";
import DENSE from "../src/game/world/houses.json";
// @ts-expect-error plain JavaScript, shared with the map build script
import { encodeBuildings } from "../scripts/world/encode.mjs";

const M = 2163, V = CELLS + 1;
const ground = (kind: number, height = 1400, more: Partial<WoodGround> = {}): WoodGround => ({
  tile: { heights: new Float32Array(SIDE * SIDE).fill(height), x: 0, z: 0, size: M }, cover: new Uint8Array(V * V).fill(kind), mask: null, town: null, clear: () => false, ...more,
});
const count = (g: WoodGround) => (plantWoods(g)?.at.length ?? 0) / 4;

describe("woods", () => {
  it("fills mapped forest, and leaves open ground mostly open", () => {
    const forest = count(ground(LAND.forest));
    expect(forest).toBeGreaterThan(30000);
    expect(count(ground(LAND.grass))).toBeLessThan(forest * 0.25);
    expect(count(ground(LAND.crop))).toBeLessThan(forest * 0.12);
    expect(plantWoods(ground(LAND.water))).toBeNull();
    expect(plantWoods(ground(LAND.forest, 4300))).toBeNull(); // above the tree line
  });

  it("is the same every time, and sorted into blocks", () => {
    const a = plantWoods(ground(LAND.forest))!, b = plantWoods(ground(LAND.forest))!, side = M / WOOD_BLOCKS;
    expect(a.at).toEqual(b.at);
    expect(a.start[WOOD_BLOCKS ** 2]).toBe(a.at.length / 4);
    for (let k = 0; k < WOOD_BLOCKS ** 2; k++) {
      let wrong = 0, east = 0;
      const n = a.start[k + 1] - a.start[k];
      for (let i = a.start[k]; i < a.start[k + 1]; i++) if (Math.floor(a.at[i * 4] / side) !== k % WOOD_BLOCKS || Math.floor(a.at[i * 4 + 2] / side) !== Math.floor(k / WOOD_BLOCKS)) wrong++;
      expect(wrong).toBe(0);
      // the first tenth already covers the block evenly
      for (let i = a.start[k]; i < a.start[k] + n / 10; i++) if ((a.at[i * 4] / side) % 1 > 0.5) east++;
      expect(east / (n / 10)).toBeGreaterThan(0.35);
      expect(east / (n / 10)).toBeLessThan(0.65);
    }
  });

  it("keeps off roads, roofs and runways", () => {
    const N = 64, half = new Uint8Array(N * N * 2).map((_, i) => ((i >> 1) % N < N / 2 ? 255 : 0)); // the west half
    for (const more of [{ mask: half }, { town: half }, { clear: (x: number) => x < M / 2 }]) {
      const w = plantWoods(ground(LAND.forest, 1400, more))!;
      let west = Infinity;
      for (let i = 0; i < w.at.length; i += 4) west = Math.min(west, w.at[i]);
      expect(west).toBeGreaterThanOrEqual(M / 2);
    }
  });

  it("draws every tree nearby and none at the range", () => {
    expect([treeShare(0, 2400), treeShare(500, 2400), treeShare(2400, 2400), treeShare(9000, 2400)]).toEqual([1, 1, 0, 0]);
  });
});

describe("the valley's other buildings", () => {
  const H = new Float32Array(SIDE * SIDE).fill(1300), cls = new Uint8Array(V * V).fill(LAND.built), bare = { lines: [], areas: [], rest: 0 };
  const place = (b: Uint8Array) => placeBuildings(b, bare, 0, H, cls, M);

  it("continue the map's list where it stops", () => {
    const list = Array.from({ length: 12 }, (_, i) => [5 + i / 16, 7 + i / 20, (5 + i) / M, 8 / M, 0, 0]);
    const all: number[] = [], first: number[] = [], rest: number[] = [];
    encodeBuildings(list, M, all);
    expect([encodeBuildings(list, M, first, 0, 5), encodeBuildings(list, M, rest, 5, Infinity)]).toEqual([5, 7]);
    expect(joinBuildings(place(Uint8Array.from(first)), place(Uint8Array.from(rest)))).toEqual(place(Uint8Array.from(all)));
    const one = place(Uint8Array.from(all)) as Buildings;
    expect(joinBuildings(one, null)).toBe(one);
    expect(joinBuildings(null, null)).toBeNull();
  });

  it("are all there, small, and readable", () => {
    const dir = path.resolve(__dirname, "../public/terrain/houses-v1");
    expect(fs.readdirSync(dir).sort()).toEqual(DENSE.map((n) => `${n}.bin`).sort());
    let bytes = 0, n = 0;
    for (const name of DENSE) { const gz = fs.readFileSync(path.join(dir, `${name}.bin`)); bytes += gz.length; n += place(zlib.gunzipSync(gz))!.at.length / 4; }
    expect(n).toBeGreaterThan(138000);
    expect(bytes).toBeLessThan(1e6);
  });
});
