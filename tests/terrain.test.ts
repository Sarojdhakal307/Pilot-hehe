import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { decodeTerrain } from "../src/game/terrain/format";
import { HeightField, applyFlatZones } from "../src/game/terrain/heightfield";
import { runwayZones, runwaysWorld, geoToWorld } from "../src/game/world/world";

const file = path.resolve(__dirname, "../public/terrain/nepal-v1.bin");
const decoded = decodeTerrain(new Uint8Array(zlib.gunzipSync(fs.readFileSync(file))));

describe("terrain data", () => {
  it("decodes the shipped heightmap", () => {
    const { header, heights, water } = decoded;
    expect(header.cols * header.rows).toBe(heights.length);
    expect(water.length).toBe(heights.length);
    expect(header.cell).toBe(150);
  });
  it("puts Everest and the Terai where they belong", () => {
    const hf = new HeightField(decoded.header, decoded.heights, decoded.water);
    const e = geoToWorld(decoded.header, 86.925, 27.9881);
    let peak = 0;
    for (let dz = -1500; dz <= 1500; dz += 150) for (let dx = -1500; dx <= 1500; dx += 150) peak = Math.max(peak, hf.heightAt(e.x + dx, e.z + dz));
    expect(peak).toBeGreaterThan(8300);
    const terai = geoToWorld(decoded.header, 85.0, 26.9);
    expect(hf.heightAt(terai.x, terai.z)).toBeLessThan(400);
  });
  it("flattens runways exactly to their level", () => {
    const heights = decoded.heights.slice();
    const zones = runwayZones(decoded.header);
    applyFlatZones(decoded.header, heights, zones);
    const hf = new HeightField(decoded.header, heights, decoded.water, zones);
    for (const r of runwaysWorld(decoded.header)) {
      const dx = Math.sin(r.heading), dz = -Math.cos(r.heading);
      for (const along of [-r.length / 2, 0, r.length / 2]) {
        expect(hf.heightAt(r.x + dx * along, r.z + dz * along)).toBeCloseTo(r.level, 1);
      }
    }
  });
});
