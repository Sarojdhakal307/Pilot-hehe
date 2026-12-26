import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { decodeTerrain } from "../src/game/terrain/format";
import { HeightField, applyFlatZones } from "../src/game/terrain/heightfield";
import { runwayZones } from "../src/game/world/world";
import {
  FORMATION_LEVEL, FORMATION_TRACKS, ROUTE_MAX_SLOPE, buildRoute, leadPose, positionQuality, scoreFormation, slotError, slotPoint, type LeadPose,
} from "../src/game/challenge/formation";

const file = path.resolve(__dirname, "../public/terrain/nepal-v1.bin");
const data = decodeTerrain(new Uint8Array(zlib.gunzipSync(fs.readFileSync(file))));
applyFlatZones(data.header, data.heights, runwayZones(data.header));
const hf = new HeightField(data.header, data.heights, data.water, runwayZones(data.header));

describe("formation lead routes over the real terrain", () => {
  for (const [id, track] of Object.entries(FORMATION_TRACKS)) {
    it(`${id}: clear of the ground, gentle slopes, banks a jet can follow`, () => {
      const r = buildRoute(track, hf);
      expect(r.length).toBeGreaterThan(14_000);
      let minClr = Infinity, maxSlope = 0, maxBank = 0;
      const p: LeadPose = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, bank: 0 };
      const v = FORMATION_LEVEL.ace.speed + FORMATION_LEVEL.ace.surge;
      for (let s = 0; s < r.length; s += 10) {
        leadPose(r, s, v, p);
        minClr = Math.min(minClr, p.y - hf.heightAt(p.x, p.z));
        maxSlope = Math.max(maxSlope, Math.abs(Math.tan(p.pitch)));
        maxBank = Math.max(maxBank, Math.abs(p.bank));
      }
      console.log(`${id}: ${(r.length / 1000).toFixed(1)} km, clearance ${minClr.toFixed(0)} m, slope ${(Math.atan(maxSlope) * 57.3).toFixed(1)}°, bank ${(maxBank * 57.3).toFixed(0)}°`);
      expect(minClr).toBeGreaterThan(200);
      expect(maxSlope).toBeLessThanOrEqual(ROUTE_MAX_SLOPE + 1e-3);
      expect(maxBank * 57.3).toBeLessThan(55);
    });
  }
});

describe("formation slots and scoring", () => {
  const p: LeadPose = { x: 0, y: 1000, z: 0, heading: 0, pitch: 0, bank: 0 };
  it("puts the right wing behind and to the right of a lead heading north", () => {
    const s = slotPoint(p, "right", { x: 0, y: 0, z: 0 });
    expect(s.x).toBeCloseTo(26);
    expect(s.z).toBeCloseTo(22); // north is −z, so behind is +z
    expect(slotError(p, s, s.x, s.y, s.z)).toEqual([0, 0, 0]);
    const [ahead, right] = slotError(p, s, s.x, s.y, s.z - 10);
    expect(ahead).toBeCloseTo(10);
    expect(right).toBeCloseTo(0);
  });
  it("rates position and scores out of 10,000", () => {
    expect(positionQuality(10, 20)).toBe(1);
    expect(positionQuality(80, 20)).toBe(0);
    expect(scoreFormation({ time: 100, quality: 100, inPos: 100, breakaways: 0, nearMisses: 0 }, true).total).toBe(10_000);
    expect(scoreFormation({ time: 100, quality: 50, inPos: 40, breakaways: 1, nearMisses: 1 }, true).total).toBe(4000 + 1200);
  });
});
