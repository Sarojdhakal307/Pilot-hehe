import { describe, expect, it } from "vitest";
import { REAL_PROJECTION } from "../src/game/geo/worlds";
import { LAND } from "../src/game/stream/features";
import { CELLS, SIDE } from "../src/game/stream/tiles";
import { stopsOnGround } from "../src/game/traffic/schedule";
import { drawPavement, insideRing, kathmanduAirport, levelAprons, outlineCells, pavedAt, replaces, tidyCover, withoutOutlined } from "../src/game/world/airport";
import { gradeTile, realRunways, runwayLevel } from "../src/game/world/runway";

const a = kathmanduAirport(REAL_PROJECTION), pave = drawPavement(a), strip = realRunways(REAL_PROJECTION).find((r) => r.id === "kathmandu")!;
const at = (lon: number, lat: number) => REAL_PROJECTION.toWorld(lon, lat);

describe("Kathmandu airport", () => {
  it("has the terminals, the tower and hangars where the map has them", () => {
    const kinds = a.buildings.map((b) => b.kind);
    expect(kinds.filter((k) => k === "terminal")).toHaveLength(3);
    expect(kinds.filter((k) => k === "tower")).toHaveLength(1);
    expect(kinds.filter((k) => k === "hangar").length).toBeGreaterThanOrEqual(4);
    for (const b of a.buildings) expect(Math.hypot(b.x - strip.x, b.z - strip.z)).toBeLessThan(2000);
  });
  it("keeps buildings and parked aircraft off the runway", () => {
    const s = Math.sin(strip.heading), c = Math.cos(strip.heading), across = (x: number, z: number) => Math.abs((x - strip.x) * c + (z - strip.z) * s);
    for (const b of a.buildings) for (let i = 0; i < b.ring.length; i += 2) expect(across(b.ring[i], b.ring[i + 1])).toBeGreaterThan(70);
    for (const p of a.stands) expect(across(p.x, p.z)).toBeGreaterThan(100);
  });
  it("paves taxiways and aprons, and leaves the grass between them", () => {
    const apron = at(85.3580, 27.6990), grass = at(85.3590, 27.6925);
    expect(pavedAt(pave, apron.x, apron.z)).toBeGreaterThan(5);
    expect(pavedAt(pave, grass.x, grass.z)).toBeLessThan(-5);
    for (const t of a.taxiways) for (let i = 0; i < t.line.length; i += 2) expect(pavedAt(pave, t.line[i], t.line[i + 1])).toBeGreaterThan(0);
    expect(pavedAt(pave, pave.x - 100, pave.z)).toBeLessThan(0);
  });
  it("has pavement wherever the traffic parks in Kathmandu", () => {
    const here = stopsOnGround(REAL_PROJECTION).filter((p) => Math.hypot(p.x - strip.x, p.z - strip.z) < 3000);
    expect(here.length).toBeGreaterThan(0);
    for (const p of here) expect(pavedAt(pave, p.x, p.z)).toBeGreaterThan(0);
  });
  it("levels the aprons to the runway beside them and leaves ground far away alone", () => {
    const size = 2163, t = { x: strip.x - size / 2, z: strip.z - size / 2, size, heights: new Float32Array(SIDE * SIDE).fill(1290) };
    levelAprons(a, strip, t);
    gradeTile(t, [strip]);
    const cell = size / CELLS, main = a.aprons.find((r) => { const p = at(85.3580, 27.6990); return insideRing(r, p.x, p.z); })!;
    let inside = 0;
    for (let j = 1; j < SIDE - 1; j++) for (let i = 1; i < SIDE - 1; i++) {
      const x = t.x + (i - 1) * cell, z = t.z + (j - 1) * cell;
      if (!insideRing(main, x, z)) continue;
      inside++;
      const along = (x - strip.x) * Math.sin(strip.heading) - (z - strip.z) * Math.cos(strip.heading) + strip.length / 2;
      expect(t.heights[j * SIDE + i]).toBeCloseTo(runwayLevel(strip, along), 1);
    }
    expect(inside).toBeGreaterThan(40);
    const far = { x: strip.x + 9000, z: strip.z, size, heights: new Float32Array(SIDE * SIDE).fill(1290) };
    levelAprons(a, strip, far);
    expect(far.heights.every((h) => h === 1290)).toBe(true);
  });
  it("turns the airfield to grass, but not the town or the yards around buildings", () => {
    const size = 2163, t = { x: strip.x - size / 2, z: strip.z - size / 2, size }, cover = new Uint8Array((CELLS + 1) ** 2).fill(LAND.built);
    tidyCover(a, t, cover);
    const cls = (x: number, z: number) => cover[Math.round(((z - t.z) / size) * CELLS) * (CELLS + 1) + Math.round(((x - t.x) / size) * CELLS)];
    expect(cls(strip.x, strip.z)).toBe(LAND.grass);
    expect(cls(strip.x + 1000, strip.z + 900)).toBe(LAND.built);
  });
  it("draws each outlined building once: no box, but still a roof and shadow in the picture", () => {
    const b = a.buildings.find((k) => k.kind === "terminal")!, t = { x: b.x - 1000, z: b.z - 1000, size: 2000 };
    const boxes = { at: Float32Array.from([1000, 1330, 1000, 0, 200, 1330, 200, 0]), size: Float32Array.from([90, 60, 8, 0.5, 10, 10, 9, 0.2]) };
    expect(replaces(a, b.x, b.z)).toBe(true);
    const left = withoutOutlined(a, t, boxes)!;
    expect(left.at.length).toBe(4);
    expect(left.at[0]).toBe(200);
    expect(outlineCells(a, t, left)!.at.length).toBeGreaterThan(100);
    const away = { x: strip.x + 20000, z: strip.z, size: 2000 };
    expect(withoutOutlined(a, away, boxes)).toBe(boxes);
    expect(outlineCells(a, away, null)).toBeNull();
  });
});
